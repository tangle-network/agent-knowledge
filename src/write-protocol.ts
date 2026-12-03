import type { KnowledgeWriteParseResult } from './types'

const OPENER_LINE = /^---\s*FILE:\s*(.+?)\s*---\s*$/i
const DELETE_LINE = /^---\s*DELETE:\s*(.+?)\s*---\s*$/i
const CLOSER_LINE = /^---\s*END\s+FILE\s*---\s*$/i
const FENCE_LINE = /^\s{0,3}(```+|~~~+)/

/** Knowledge persists a final newline for every FILE block. */
export function knowledgeWriteContent(content: string): string {
  return content.endsWith('\n') ? content : `${content}\n`
}

export function isSafeKnowledgePath(path: string, allowedPrefixes = ['knowledge/']): boolean {
  if (typeof path !== 'string' || path.trim() === '') return false
  // Path-safety validation must reject any control character that could be used
  // in path-traversal / encoding attacks. Built via String.fromCharCode rather
  // than inline `\xNN` escapes to keep biome's regex-control-char rule happy.
  const controlRangeRegex = new RegExp(`[${String.fromCharCode(0)}-${String.fromCharCode(0x1f)}]`)
  if (controlRangeRegex.test(path)) return false
  if (path.startsWith('/') || path.startsWith('\\')) return false
  if (/^[a-zA-Z]:/.test(path)) return false
  const normalized = path.replace(/\\/g, '/')
  if (normalized.split('/').some((part) => part === '..')) return false
  return allowedPrefixes.some((prefix) => normalized.startsWith(prefix))
}

export function parseKnowledgeWriteBlocks(
  text: string,
  allowedPrefixes = ['knowledge/'],
): KnowledgeWriteParseResult {
  const { blocks, warnings } = parseKnowledgeProposal(text, allowedPrefixes)
  return { blocks, warnings }
}

/** FILE blocks plus the paths of single-line `---DELETE: <path>---` blocks. */
export function parseKnowledgeProposal(
  proposal: string | { path: string; content: string },
  allowedPrefixes = ['knowledge/'],
): KnowledgeWriteParseResult & { deletes: string[] } {
  if (typeof proposal !== 'string') {
    if (!isSafeKnowledgePath(proposal.path, allowedPrefixes)) {
      return { blocks: [], deletes: [], warnings: [`Unsafe page path "${proposal.path}".`] }
    }
    return { blocks: [proposal], deletes: [], warnings: [] }
  }
  const lines = proposal.replace(/\r\n/g, '\n').split('\n')
  const blocks: KnowledgeWriteParseResult['blocks'] = []
  const deletes: string[] = []
  const warnings: string[] = []
  let i = 0

  while (i < lines.length) {
    const removal = DELETE_LINE.exec(lines[i]!)
    if (removal) {
      const path = removal[1]!.trim()
      if (isSafeKnowledgePath(path, allowedPrefixes)) deletes.push(path)
      else warnings.push(`DELETE block with unsafe path "${path}" rejected.`)
      i++
      continue
    }
    const opener = OPENER_LINE.exec(lines[i]!)
    if (!opener) {
      i++
      continue
    }
    const path = opener[1]!.trim()
    i++
    const contentLines: string[] = []
    let fenceMarker: string | null = null
    let fenceLen = 0
    let closed = false

    while (i < lines.length) {
      const line = lines[i]!
      const fence = FENCE_LINE.exec(line)
      if (fence) {
        const run = fence[1]!
        const char = run[0]!
        if (fenceMarker === null) {
          fenceMarker = char
          fenceLen = run.length
        } else if (char === fenceMarker && run.length >= fenceLen) {
          fenceMarker = null
          fenceLen = 0
        }
        contentLines.push(line)
        i++
        continue
      }
      if (fenceMarker === null && CLOSER_LINE.test(line)) {
        closed = true
        i++
        break
      }
      // A later page must not become content in an unterminated earlier page.
      if (fenceMarker === null && OPENER_LINE.test(line)) break
      contentLines.push(line)
      i++
    }

    if (!closed) {
      const boundary = i < lines.length ? 'next FILE block' : 'end of stream'
      warnings.push(
        `FILE block "${path || '(empty)'}" was not closed before ${boundary}. Expected ---END FILE--- on its own line.`,
      )
      continue
    }
    if (!isSafeKnowledgePath(path, allowedPrefixes)) {
      warnings.push(`FILE block with unsafe path "${path}" rejected.`)
      continue
    }
    blocks.push({ path, content: contentLines.join('\n') })
  }

  return { blocks, deletes: [...new Set(deletes)], warnings }
}
