import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { afterEach, beforeEach, expect, it } from 'vitest'
import {
  addSourceText,
  applyKnowledgeWriteBlocks,
  createKnowledgeUseReceipt,
  initKnowledgeBase,
  type KnowledgePromotionRecord,
  type KnowledgeRetrievalReceipt,
  loadSourceRegistry,
  sha256,
  textSourceId,
  verifyKnowledgeRetrievalReceipt,
} from '../src/index'

const PROCESS = fileURLToPath(new URL('./support/knowledge-process.mjs', import.meta.url))
const SOURCE = fileURLToPath(new URL('../src', import.meta.url))
const QUESTION = 'How many days is the refund window?'
const POLICY = {
  uri: 'https://example.org/policy-2027',
  title: 'Refund policy 2027',
  text: 'From January 2027 customers may request a refund within 30 days of purchase.\n',
}

interface Session {
  results: Array<Record<string, unknown>>
  receipts: KnowledgeRetrievalReceipt[]
  promotion?: KnowledgePromotionRecord
}

let root: string
let shared: string

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'knowledge-correction-'))
  shared = join(root, 'shared')
  await initKnowledgeBase(shared)
  const source = await addSourceText(shared, {
    uri: 'https://example.org/policy-2025',
    text: 'Customers may request a refund within 14 days of purchase.\n',
  })
  await applyKnowledgeWriteBlocks(
    shared,
    `---FILE: knowledge/refund-window.md---\n${refundPage(14, source.id)}\n---END FILE---`,
  )
})

afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

function refundPage(days: number, sourceId: string): string {
  return [
    '---',
    'id: refund-window',
    'title: Refund window',
    `sources: [${sourceId}]`,
    '---',
    `The refund window is ${days} days.`,
  ].join('\n')
}

/** One runtime: an OS process with its own run stores. Only the shared store connects two of them. */
async function runtime(name: string, session: Record<string, unknown>): Promise<Session> {
  const { stdout } = await promisify(execFile)(process.execPath, [
    '--experimental-transform-types',
    '--no-warnings',
    PROCESS,
    SOURCE,
    JSON.stringify({
      root: join(root, name),
      runId: name,
      actorId: `${name}-agent`,
      session: { sharedRoot: shared, ...session },
    }),
  ])
  const line = stdout.split('\n').find((entry) => entry.startsWith('session '))
  if (!line) throw new Error(`runtime ${name} printed no session: ${stdout}`)
  return JSON.parse(line.slice('session '.length)) as Session
}

/** Answer from whatever the store ranks first, so a right answer can only come from the page. */
function answerFrom(session: Session): string | undefined {
  return /(\d+) days/.exec(String(session.results[0]?.text))?.[1]
}

it('a correction one runtime learned is found and used by another, source intact', async () => {
  const ask = [['knowledge_search', { question: QUESTION }]]
  expect(answerFrom(await runtime('before', { calls: ask }))).toBe('14')

  const capturedId = textSourceId(POLICY.uri, sha256(POLICY.text))
  const content = refundPage(30, capturedId)
  await runtime('writer', {
    source: POLICY,
    calls: [['knowledge_record', { proposal: { path: 'knowledge/refund-window.md', content } }]],
  })
  // A correction stays with its author until it is promoted.
  expect(answerFrom(await runtime('unpromoted', { calls: ask }))).toBe('14')

  const { promotion } = await runtime('writer', {
    calls: [],
    promote: {
      pageIds: ['refund-window'],
      sharedRoot: shared,
      actor: 'writer-agent',
      reason: 'The 2027 policy replaces the 14 day window',
    },
  })
  await rm(join(root, 'writer'), { recursive: true })

  const reader = await runtime('reader', {
    calls: [
      ...ask,
      [
        'knowledge_record',
        {
          proposal: {
            path: 'knowledge/answer.md',
            content: [
              '---',
              'id: customer-answer',
              'title: Answer to the customer',
              'cites: ["shared::refund-window"]',
              '---',
              'You can still return it: day 20 is inside the window.',
            ].join('\n'),
          },
        },
      ],
    ],
  })
  expect(answerFrom(reader)).toBe('30')
  expect(reader.results[1]).toMatchObject({ written: ['knowledge/answer.md'], warnings: [] })

  // The page the reader used is byte for byte the page the writer promoted.
  const corrected = promotion!.entries.find((entry) => entry.pageId === 'refund-window')
  const use = createKnowledgeUseReceipt({
    retrieval: verifyKnowledgeRetrievalReceipt(reader.receipts[0]),
    selectedRank: 1,
    relation: 'supports',
    consumer: { kind: 'decision', uri: 'inline://customer-answer' },
  })
  expect(use.runId).toBe('reader')
  expect(use.used).toMatchObject({
    pageId: 'refund-window',
    origin: 'shared',
    pageDigest: corrected!.pageDigest,
  })

  // And its evidence is the captured source, not only an id.
  const source = (await loadSourceRegistry(shared)).sources.find(({ id }) => id === capturedId)
  expect(promotion!.sources).toEqual([{ sourceId: capturedId, contentHash: source!.contentHash }])
  const bytes = await readFile(join(shared, source!.uri), 'utf8')
  expect(bytes).toBe(POLICY.text)
  expect(source!.contentHash).toBe(sha256(bytes))
}, 60_000)
