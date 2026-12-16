import { randomUUID } from 'node:crypto'
import { constants, lstatSync } from 'node:fs'
import {
  type FileHandle,
  lstat,
  mkdir,
  open,
  readdir,
  realpath,
  rename,
  rm,
} from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { mapFileIo } from './bounded-file-io'

const OPEN_DIRECTORY = constants.O_RDONLY | constants.O_DIRECTORY
const DIRECTORY_FLAGS = OPEN_DIRECTORY | constants.O_NOFOLLOW
const CREATE_FILE_FLAGS =
  constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW
// A replaced FIFO must reach the file-type check without waiting for a writer.
const READ_FILE_FLAGS = constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK

export interface RegularFileSnapshot {
  bytes: Buffer
  mode: number
}

export async function writeFileDurable(
  path: string,
  data: string | Buffer,
  options: { encoding?: BufferEncoding; mode?: number } = {},
): Promise<void> {
  const directory = dirname(path)
  if (!isOpenDirectory(directory)) await mkdir(directory, { recursive: true })
  await withDirectoryHandle(directory, (handle, parent) =>
    replaceFile(handle, resolve(parent, basename(path)), data, options),
  )
}

async function replaceFile(
  handle: FileHandle,
  target: string,
  data: string | Buffer,
  options: { encoding?: BufferEncoding; mode?: number },
): Promise<void> {
  const existingMode = await regularFileModeOrUndefined(target)
  const requestedMode = options.mode ?? existingMode
  const temporary = resolve(dirname(target), `.${basename(target)}.${randomUUID()}.tmp`)
  const temporaryHandle = await open(temporary, CREATE_FILE_FLAGS, requestedMode ?? 0o666)
  try {
    try {
      await temporaryHandle.writeFile(data, options.encoding)
      if (requestedMode !== undefined) await temporaryHandle.chmod(requestedMode)
      await temporaryHandle.sync()
    } finally {
      await temporaryHandle.close()
    }
    await rename(temporary, target)
  } catch (error) {
    await rm(temporary, { force: true }).catch(() => undefined)
    throw error
  }
  await syncDirectoryHandle(handle)
}

export async function writeJsonDurable(path: string, value: unknown): Promise<void> {
  await writeFileDurable(path, `${JSON.stringify(value, null, 2)}\n`, { encoding: 'utf8' })
}

export async function writeFileDurableWithinRoot(
  root: string,
  relativePath: string,
  data: string | Buffer,
  options: { encoding?: BufferEncoding; mode?: number } = {},
): Promise<void> {
  await withFileParent(root, relativePath, true, (target, handle) =>
    replaceFile(handle, target, data, options),
  )
}

export async function writeJsonDurableWithinRoot(
  root: string,
  relativePath: string,
  value: unknown,
): Promise<void> {
  await writeFileDurableWithinRoot(root, relativePath, `${JSON.stringify(value, null, 2)}\n`, {
    encoding: 'utf8',
  })
}

export async function renameDurable(source: string, target: string): Promise<void> {
  const sourceDir = dirname(source)
  const targetDir = dirname(target)
  await withDirectoryHandle(sourceDir, async (sourceHandle, anchoredSourceDir) => {
    await withDirectoryHandle(targetDir, async (targetHandle, anchoredTargetDir) => {
      await rename(
        resolve(anchoredSourceDir, basename(source)),
        resolve(anchoredTargetDir, basename(target)),
      )
      await Promise.all([
        syncDirectoryHandle(sourceHandle),
        targetDir === sourceDir ? undefined : syncDirectoryHandle(targetHandle),
      ])
    })
  })
}

export async function removeDurable(path: string): Promise<void> {
  await withDirectoryHandle(dirname(path), async (handle, anchoredDirectory) => {
    await rm(resolve(anchoredDirectory, basename(path)), { force: true })
    await syncDirectoryHandle(handle)
  })
}

export async function syncDirectory(path: string): Promise<void> {
  await withDirectoryHandle(path, syncDirectoryHandle)
}

/**
 * Keeps the target's parent directory open while the operation runs. On Linux,
 * `/proc/self/fd` anchors every lookup to that directory even if an ancestor is
 * renamed concurrently.
 */
export async function withSafeDescendant<T>(
  root: string,
  relativePath: string,
  use: (path: string) => Promise<T> | T,
): Promise<T> {
  return withFileParent(root, relativePath, true, async (target) => {
    await regularFileModeOrUndefined(target)
    return use(target)
  })
}

function fileLocation(relativePath: string) {
  const parts = normalizeRelativePath(relativePath).split('/')
  const filename = parts.pop()!
  return { parent: parts.join('/'), filename }
}

async function withFileParent<T>(
  root: string,
  relativePath: string,
  create: boolean,
  use: (target: string, handle: FileHandle) => Promise<T> | T,
): Promise<T> {
  const { parent, filename } = fileLocation(relativePath)
  const { handle, path } = await openSafeDirectoryTree(root, parent, create)
  try {
    return await use(resolve(anchoredDirectoryPath(handle, path), filename), handle)
  } finally {
    await handle.close()
  }
}

export async function withSafeDirectory<T>(
  root: string,
  relativePath: string,
  create: boolean,
  use: (path: string) => Promise<T> | T,
): Promise<T> {
  const directory = await openSafeDirectoryTree(root, relativePath, create)
  try {
    return await use(anchoredDirectoryPath(directory.handle, directory.path))
  } finally {
    await directory.handle.close()
  }
}

export async function readRegularFileNoFollow(path: string): Promise<RegularFileSnapshot> {
  let handle: FileHandle | undefined
  try {
    handle = await open(path, READ_FILE_FLAGS)
    const entry = await handle.stat()
    if (!entry.isFile()) throw new Error(`knowledge path is not a regular file: ${path}`)
    return { bytes: await handle.readFile(), mode: entry.mode & 0o777 }
  } catch (error) {
    const code = (error as NodeJS.ErrnoException | null)?.code
    if (code === 'ELOOP' || code === 'ENOTDIR') {
      throw new Error(`knowledge path is not a regular file: ${path}`, { cause: error })
    }
    throw error
  } finally {
    await handle?.close().catch(() => undefined)
  }
}

export async function readRegularFileWithinRoot(
  root: string,
  relativePath: string,
): Promise<RegularFileSnapshot> {
  return withFileParent(root, relativePath, false, readRegularFileNoFollow)
}

/**
 * Project selected files in input order without walking unrelated entries. Adjacent
 * siblings share their open parent. Projections may overlap within a bounded batch.
 * A failed batch settles before its directory closes. No file contents are cached.
 */
export async function mapRegularFilesWithinRoot<T, R>(
  root: string,
  items: readonly T[],
  pathOf: (item: T) => string,
  project: (item: T, file: RegularFileSnapshot) => R | Promise<R>,
): Promise<R[]> {
  const targets = items.map((item) => ({ item, ...fileLocation(pathOf(item)) }))
  const results: R[] = []
  for (let start = 0; start < targets.length; ) {
    const { parent } = targets[start]!
    let end = start + 1
    while (targets[end]?.parent === parent) end++
    const values = await withSafeDirectory(root, parent, false, (directory) =>
      mapFileIo(targets.slice(start, end), async ({ item, filename }) =>
        project(item, await readRegularFileNoFollow(resolve(directory, filename))),
      ),
    )
    for (const value of values) results.push(value)
    start = end
  }
  return results
}

export async function listRegularFilesWithinRoot(
  root: string,
  relativeDirectory: string,
): Promise<Array<RegularFileSnapshot & { path: string }>> {
  const normalized = normalizeRelativePath(relativeDirectory)
  return withSafeDirectory(root, normalized, false, (directory) =>
    listRegularFilesFromOpenDirectory(directory, normalized),
  )
}

export type FileIdentity = { path: string; bytes: number; generation: string; changedNs: bigint }

/** Metadata-only inventory, retaining the same directory anchoring and special-file refusal as reads. */
export async function listRegularFileMetadataWithinRoot(
  root: string,
  relativeDirectory: string,
): Promise<FileIdentity[]> {
  const normalized = normalizeRelativePath(relativeDirectory)
  const walk = async (directory: string, relative: string) => {
    const out: FileIdentity[] = []
    const entries = await readdir(directory, { withFileTypes: true })
    // Open sibling directories a few at a time: each anchored open is a threadpool round trip.
    const directories = entries.filter((entry) => entry.isDirectory())
    for (let start = 0; start < directories.length; start += 8) {
      const children = await Promise.all(
        directories
          .slice(start, start + 8)
          .map((entry) =>
            withSafeDirectory(directory, entry.name, false, (child) =>
              walk(child, `${relative}/${entry.name}`),
            ),
          ),
      )
      for (const child of children) out.push(...child)
    }
    const files = entries.filter((entry) => !entry.isDirectory())
    // Synchronous stats in short slices: a metadata stat costs microseconds, while queueing one
    // per file behind the four libuv threads costs milliseconds whenever fsyncs occupy them.
    for (let start = 0; start < files.length; start += 256) {
      if (start > 0) await new Promise((resume) => setImmediate(resume))
      for (const entry of files.slice(start, start + 256)) {
        const path = `${relative}/${entry.name}`
        if (!entry.isFile()) {
          throw new Error(`knowledge tree contains an unsupported filesystem entry: ${path}`)
        }
        const stat = lstatSync(resolve(directory, entry.name), { bigint: true })
        if (!stat.isFile()) throw new Error(`knowledge path is not a regular file: ${path}`)
        out.push({
          path,
          bytes: Number(stat.size),
          generation: [stat.dev, stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs].join(':'),
          changedNs: stat.ctimeNs,
        })
      }
    }
    return out.sort((left, right) => left.path.localeCompare(right.path))
  }
  return withSafeDirectory(root, normalized, false, (directory) => walk(directory, normalized))
}

export function isMissingFile(error: unknown): boolean {
  return (error as NodeJS.ErrnoException | null)?.code === 'ENOENT'
}

async function withDirectoryHandle<T>(
  path: string,
  use: (handle: FileHandle, anchoredPath: string) => Promise<T> | T,
): Promise<T> {
  const handle = await openDirectory(path)
  try {
    return await use(handle, anchoredDirectoryPath(handle, path))
  } finally {
    await handle.close()
  }
}

async function listRegularFilesFromOpenDirectory(
  directory: string,
  relativeDirectory: string,
): Promise<Array<RegularFileSnapshot & { path: string }>> {
  const out: Array<RegularFileSnapshot & { path: string }> = []
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const relativePath = `${relativeDirectory}/${entry.name}`
    if (entry.isDirectory()) {
      out.push(
        ...(await withSafeDirectory(directory, entry.name, false, (child) =>
          listRegularFilesFromOpenDirectory(child, relativePath),
        )),
      )
    } else if (entry.isFile()) {
      out.push({
        path: relativePath,
        ...(await readRegularFileNoFollow(resolve(directory, entry.name))),
      })
    } else {
      throw new Error(`knowledge tree contains an unsupported filesystem entry: ${relativePath}`)
    }
  }
  return out
}

async function openSafeDirectoryTree(
  root: string,
  relativePath: string,
  create: boolean,
): Promise<{ handle: FileHandle; path: string }> {
  const normalized = relativePath === '' ? '' : normalizeRelativePath(relativePath)
  // An existing direct child of a live Linux directory descriptor needs only
  // the child's no-follow open. Creation below still holds and syncs its parent.
  if (normalized && !normalized.includes('/') && isOpenDirectory(root)) {
    const path = resolve(root, normalized)
    try {
      return { handle: await openDirectory(path), path }
    } catch (error) {
      if (!create || !isMissingFile(error)) throw error
    }
  }
  let currentPath = root
  if (!isKernelAnchoredPath(root)) {
    currentPath = await realpath(root).catch(async (error: unknown) => {
      if (!create || !isMissingFile(error)) throw error
      await mkdir(root, { recursive: true })
      return realpath(root)
    })
  } else if (create && !isOpenDirectory(root)) await mkdir(root, { recursive: true })
  let currentHandle = await openDirectory(currentPath)
  try {
    for (const part of normalized.split('/').filter(Boolean)) {
      const anchoredParent = anchoredDirectoryPath(currentHandle, currentPath)
      const childPath = resolve(anchoredParent, part)
      let childHandle: FileHandle
      try {
        childHandle = await openDirectory(childPath)
      } catch (error) {
        if (!create || !isMissingFile(error)) throw error
        await mkdir(childPath).then(
          () => syncDirectoryHandle(currentHandle),
          (mkdirError: unknown) => {
            if ((mkdirError as NodeJS.ErrnoException | null)?.code !== 'EEXIST') throw mkdirError
          },
        )
        childHandle = await openDirectory(childPath)
      }
      await currentHandle.close()
      currentHandle = childHandle
      currentPath = resolve(currentPath, part)
    }
    return { handle: currentHandle, path: currentPath }
  } catch (error) {
    await currentHandle.close().catch(() => undefined)
    throw error
  }
}

function isOpenDirectory(path: string): boolean {
  return process.platform === 'linux' && /^\/proc\/self\/fd\/\d+$/.test(path)
}

async function openDirectory(path: string): Promise<FileHandle> {
  // Linux enforces both checks on the open itself. Follow only an exact descriptor,
  // never the child component of a path anchored to a descriptor.
  const portable = process.platform !== 'linux'
  if (portable && !(await lstat(path)).isDirectory()) {
    throw new Error(`knowledge path has an unsafe directory: ${path}`)
  }
  const handle = await open(path, isOpenDirectory(path) ? OPEN_DIRECTORY : DIRECTORY_FLAGS).catch(
    (error: unknown) => {
      throw unsafeDirectoryError(path, error)
    },
  )
  if (portable && !(await handle.stat()).isDirectory()) {
    await handle.close()
    throw new Error(`knowledge path has an unsafe directory: ${path}`)
  }
  return handle
}

export function isKernelAnchoredPath(path: string): boolean {
  return process.platform === 'linux' && /^\/proc\/self\/fd\/\d+(?:\/|$)/.test(path)
}

/**
 * The path from `root` down to `candidate`, or undefined when `candidate` is not
 * strictly inside `root`.
 *
 * The comparison is lexical, so both arguments must already share one
 * canonicalization basis. Use `canonicalRelativeWithinRoot` when either side can
 * carry a different basis.
 *
 * An empty result means the two paths are equal. A root is not inside itself,
 * and a caller that treats it as a descendant would hand its own root to
 * machinery that may remove the directory it is given.
 */
export function relativeWithinRoot(root: string, candidate: string): string | undefined {
  const value = relative(resolve(root), resolve(candidate)).replace(/\\/g, '/')
  if (value === '' || value === '..' || value.startsWith('../') || isAbsolute(value)) {
    return undefined
  }
  return value
}

/**
 * The path from `root` down to `candidate`, with both sides canonicalized before
 * they are compared.
 *
 * `resolve` is lexical: it cannot read a symbolic link, so a path that has been
 * through `realpath` and one that has not describe the same directory with
 * different strings, and comparing the two rejects a directory that genuinely
 * sits inside the root. `openSafeDirectoryTree` canonicalizes the root it opens,
 * so any path that reaches a caller through `withSafeDirectory` carries the
 * canonical form while a path the caller built itself does not.
 *
 * Canonicalizing both sides also tightens the boundary: a candidate that leaves
 * the root through a symbolic link is rejected here, where a lexical comparison
 * admits it.
 *
 * Neither path has to exist. The deepest existing ancestor of each is
 * canonicalized and the remaining segments are appended, so a directory that is
 * about to be created is measured against the same root as one that already is.
 */
export async function canonicalRelativeWithinRoot(
  root: string,
  candidate: string,
): Promise<string | undefined> {
  const canonicalRoot = isKernelAnchoredPath(root) ? root : await canonicalizeThroughMissing(root)
  const canonicalCandidate = isKernelAnchoredPath(candidate)
    ? candidate
    : await canonicalizeThroughMissing(candidate)
  return relativeWithinRoot(canonicalRoot, canonicalCandidate)
}

/**
 * Whether two paths name the same location, with both sides canonicalized first.
 *
 * A path stored by one caller and a path supplied by another reach this
 * comparison through different routes, so the same location can arrive under two
 * spellings. Comparing the resolved strings reports a mismatch that does not
 * exist.
 */
export async function canonicalPathsEqual(left: string, right: string): Promise<boolean> {
  const [canonicalLeft, canonicalRight] = await Promise.all([
    isKernelAnchoredPath(left) ? left : canonicalizeThroughMissing(left),
    isKernelAnchoredPath(right) ? right : canonicalizeThroughMissing(right),
  ])
  return canonicalLeft === canonicalRight
}

/** The canonical form of a path whose trailing segments may not exist yet. */
async function canonicalizeThroughMissing(path: string): Promise<string> {
  const missing: string[] = []
  let current = resolve(path)
  for (;;) {
    try {
      const existing = await realpath(current)
      return missing.length === 0 ? existing : join(existing, ...missing.reverse())
    } catch (error) {
      if (!isMissingFile(error)) throw error
      const parent = dirname(current)
      if (parent === current) throw error
      missing.push(basename(current))
      current = parent
    }
  }
}

function anchoredDirectoryPath(handle: FileHandle, fallback: string): string {
  return process.platform === 'linux' ? `/proc/self/fd/${handle.fd}` : fallback
}

async function regularFileModeOrUndefined(path: string): Promise<number | undefined> {
  try {
    const entry = await lstat(path)
    if (entry.isSymbolicLink() || !entry.isFile()) {
      throw new Error(`knowledge path is not a regular file: ${path}`)
    }
    return entry.mode & 0o777
  } catch (error) {
    if (isMissingFile(error)) return undefined
    throw error
  }
}

async function syncDirectoryHandle(handle: FileHandle): Promise<void> {
  if (process.platform === 'win32') return
  await handle.sync()
}

function unsafeDirectoryError(path: string, cause: unknown): Error {
  const code = (cause as NodeJS.ErrnoException | null)?.code
  if (code === 'ELOOP' || code === 'ENOTDIR') {
    return new Error(`knowledge path has an unsafe directory: ${path}`, { cause })
  }
  return cause instanceof Error ? cause : new Error(`could not open knowledge directory: ${path}`)
}

function normalizeRelativePath(path: string): string {
  if (path.length === 0 || isAbsolute(path)) {
    throw new Error(`knowledge path must be a non-empty relative path: ${path}`)
  }
  const normalized = path.replace(/\\/g, '/')
  if (normalized.split('/').some((part) => part === '' || part === '.' || part === '..')) {
    throw new Error(`knowledge path contains an unsafe segment: ${path}`)
  }
  return normalized
}
