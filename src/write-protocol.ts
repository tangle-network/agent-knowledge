import type { KnowledgeProposalBlock, KnowledgeWriteParseResult } from './types'

const OPENER_LINE = /^---\s*FILE:\s*(.+?)\s*---\s*$/i
const DELETE_LINE = /^---\s*DELETE:\s*(.+?)\s*---\s*$/i
const CLOSER_LINE = /^---\s*END\s+FILE\s*---\s*$/i
const FENCE_LINE = /^\s{0,3}(```+|~~~+)/

/** Knowledge persists a final newline for every text file. Bytes are kept exactly as they came. */
export function knowledgeWriteContent(content: string): string
export function knowledgeWriteContent(content: string | Buffer): string | Buffer
export function knowledgeWriteContent(content: string | Buffer): string | Buffer {
  if (typeof content !== 'string') return content
  return content.endsWith('\n') ? content : `${content}\n`
}

/** One file of a proposal: literal text, or an attachment's bytes in base64. */
export type KnowledgeProposalFile =
  | { path: string; content: string }
  | { path: string; base64: string }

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
  const { blocks, warnings } = parseKnowledgeProposalText(text, allowedPrefixes)
  return { blocks, warnings }
}

export interface ParsedKnowledgeProposal {
  blocks: KnowledgeProposalBlock[]
  deletes: string[]
  warnings: string[]
}

/** A proposal's files, and the paths it deletes. */
export function parseKnowledgeProposal(
  proposal: string | KnowledgeProposalFile,
  allowedPrefixes = ['knowledge/'],
): ParsedKnowledgeProposal {
  if (typeof proposal === 'string') return parseKnowledgeProposalText(proposal, allowedPrefixes)
  const { path } = proposal
  const refuse = (warning: string) => ({ blocks: [], deletes: [], warnings: [warning] })
  if (!isSafeKnowledgePath(path, allowedPrefixes)) {
    return refuse(`Unsafe page path "${path}". Start it with ${allowedPrefixes.join(' or ')}.`)
  }
  if ('content' in proposal) {
    return { blocks: [{ path, content: proposal.content }], deletes: [], warnings: [] }
  }
  // A page is read, searched and cited as text, so its bytes would bypass every check on text.
  if (path.toLowerCase().endsWith('.md')) {
    return refuse(`"${path}" is a Markdown page. Pass its text as content.`)
  }
  // Every reader decodes a .b64 file, so decoded bytes under that name would come out broken.
  if (path.toLowerCase().endsWith('.b64')) {
    return refuse(`base64 is stored decoded. Name the file itself: "${path.slice(0, -4)}".`)
  }
  const content = Buffer.from(proposal.base64, 'base64')
  // Node skips what is not base64, which would store other bytes than the caller sent.
  if (content.toString('base64') !== proposal.base64) {
    return refuse(`The bytes of "${path}" are not standard padded base64.`)
  }
  return { blocks: [{ path, content }], deletes: [], warnings: [] }
}

/** FILE blocks plus the paths of single-line `---DELETE: <path>---` blocks. */
function parseKnowledgeProposalText(
  proposal: string,
  allowedPrefixes: string[],
): KnowledgeWriteParseResult & { deletes: string[] } {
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
