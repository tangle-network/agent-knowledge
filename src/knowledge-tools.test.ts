import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rename,
  rm,
  stat,
  utimes,
  writeFile,
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import type { ToolDefinition } from '@tangle-network/agent-interface'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { KnowledgeCitationResolutionError } from './citation-resolution'
import { persistKnowledgeVisibilitySnapshot, prepareKnowledgeBrief } from './index'
import { malformedKnowledgeRecordCalls } from './knowledge-record.test-fixture'
import { createKnowledgeTools, openRunKnowledgeFeed } from './knowledge-tools'
import {
  assertKnowledgeRetrievalMatchesVisibility,
  assertKnowledgeRetrievalMatchesVisibilityArtifact,
  createKnowledgeRetrievalDisposition,
  createKnowledgeVisibilitySnapshot,
  type KnowledgeRetrievalReceipt,
  verifyKnowledgeRetrievalDisposition,
} from './knowledge-use-receipts'
import { knowledgePageDigest } from './knowledge-visibility'
import { withKnowledgeMutation } from './mutation-lock'
import { createRunScopedStores, type RunScopedStores } from './run-scoped'
import { initKnowledgeBase, knowledgePageFromMarkdown, loadKnowledgePages } from './store'
import { KnowledgeDuplicateIntakeError } from './write-intake'

let root: string
let shared: string
let stores: RunScopedStores
let recorded: KnowledgeRetrievalReceipt[]
let tools: Map<string, ToolDefinition>

beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'knowledge-tools-')))
  shared = await realpath(await mkdtemp(join(tmpdir(), 'knowledge-tools-shared-')))
  stores = createRunScopedStores({ root, sharedRoot: shared })
  await stores.init('run-a')
  recorded = []
  tools = new Map(
    createKnowledgeTools({
      stores,
      runId: 'run-a',
      retrieverVersion: '10.6.0',
      actorId: 'analyst',
      intake: {},
      recordRetrieval: (receipt) => {
        recorded.push(receipt)
      },
    }).map((tool) => [tool.name, tool]),
  )
})
afterEach(async () => {
  await rm(root, { recursive: true, force: true })
  await rm(shared, { recursive: true, force: true })
})

const call = async (name: string, input: unknown) =>
  (await tools.get(name)!.handler(input, {})) as Record<string, unknown>

async function writePage(storeRoot: string, id: string, body: string) {
  await writeFile(join(storeRoot, 'knowledge', `${id}.md`), `---\nid: ${id}\n---\n\n${body}\n`)
}

describe('createKnowledgeTools', () => {
  it('routes committed writes to scoped agent inboxes, without requiring a query or copying the receipt into model context', async () => {
    const router = await openRunKnowledgeFeed(stores, 'run-a', {
      allowGlobalAlert: (publication) => publication.authorId === 'director',
    })
    const bind = (actorId: string, feedContext?: string) =>
      new Map(
        createKnowledgeTools({
          stores,
          runId: 'run-a',
          actorId,
          retrieverVersion: 'test-routed-feed',
          feedRouter: router,
          ...(feedContext === undefined ? {} : { feedContext }),
          recordRetrieval: (receipt) => {
            recorded.push(receipt)
          },
        }).map((entry) => [entry.name, entry]),
      )
    const publisher = bind('publisher')
    const reader = bind('receiver', 'quantum obstruction')
    const invoke = async (bound: Map<string, ToolDefinition>, name: string, input: unknown) =>
      (await bound.get(name)!.handler(input, {})) as Record<string, unknown>
    const published = await invoke(publisher, 'knowledge_record', {
      proposal: {
        path: 'knowledge/discovery.md',
        content: '---\nid: discovery\n---\n# Quantum obstruction\nFirst proof obstruction.',
      },
    })
    expect(router.nudge('receiver')).toEqual({ count: 1, urgent: 0 })
    expect(router.nudge('receiver')).toBeUndefined()
    const first = await invoke(reader, 'knowledge_feed', {})
    expect(first.citationIds).toEqual(['here::discovery'])
    expect(first.receipt).toBeUndefined()
    expect(recorded[0]?.actorId).toBe('receiver')
    expect(recorded[0]?.attributes.policy).toBe('publication-routing-v1')
    expect(recorded[0]?.results[0]?.pageDigest).toBe(published.pageDigest)
    await assertKnowledgeRetrievalMatchesVisibilityArtifact(recorded[0]!, (ref) =>
      readFile(new URL(ref.uri)),
    )
    const other = bind('late', 'quantum obstruction')
    expect((await invoke(other, 'knowledge_feed', {})).citationIds).toEqual(['here::discovery'])
    await expect(invoke(other, 'knowledge_feed', { cursor: first.nextCursor })).rejects.toThrow(
      'scope mismatch',
    )
    expect(
      (await invoke(reader, 'knowledge_feed', { cursor: first.nextCursor })).citationIds,
    ).toEqual([])
    const revised = await invoke(publisher, 'knowledge_record', {
      proposal: {
        path: 'knowledge/discovery.md',
        content: '---\nid: discovery\n---\n# Quantum obstruction\nSecond proof obstruction.',
      },
      expectedPageDigests: { 'knowledge/discovery.md': published.pageDigest },
    })
    const latest = await invoke(reader, 'knowledge_feed', { cursor: first.nextCursor })
    expect(latest.citationIds).toEqual(['here::discovery'])
    expect(recorded.at(-1)?.results[0]?.pageDigest).toBe(revised.pageDigest)

    const director = bind('director', 'calculus')
    const biologist = bind('biologist', 'photosynthesis')
    const advisory = (id: string, flag: boolean) => ({
      proposal: {
        path: `knowledge/${id}.md`,
        content: `---\nid: ${id}\nauthorId: director\nglobalAlert: ${flag}\n---\n# Correction\nThe calibration changed.`,
      },
    })
    await invoke(publisher, 'knowledge_record', advisory('forged', true))
    await invoke(director, 'knowledge_record', advisory('ordinary', false))
    expect((await invoke(biologist, 'knowledge_feed', {})).citationIds).toEqual([])
    await invoke(director, 'knowledge_record', advisory('correction', true))
    const alert = await invoke(biologist, 'knowledge_feed', {})
    expect(alert.citationIds).toEqual(['here::correction'])
    expect(recorded.at(-1)?.results[0]?.reasons).toContain('feed:global-alert')
    expect((await invoke(director, 'knowledge_feed', {})).citationIds).toEqual([])
    expect(
      (await invoke(biologist, 'knowledge_feed', { cursor: alert.nextCursor })).citationIds,
    ).toEqual([])
    expect((await invoke(bind('newcomer', 'geology'), 'knowledge_feed', {})).citationIds).toEqual([
      'here::correction',
    ])
  })

  it('feeds new and revised discoveries to independent actors with durable replayable cursors', async () => {
    const bind = (actorId: string, boundStores = stores) =>
      createKnowledgeTools({
        stores: boundStores,
        runId: 'run-a',
        actorId,
        retrieverVersion: 'test-feed',
        recordRetrieval: (receipt) => {
          recorded.push(receipt)
        },
      }).find((tool) => tool.name === 'knowledge_feed')!
    const feed = async (actor: string, cursor?: string, boundStores = stores) =>
      (await bind(actor, boundStores).handler(
        {
          question: 'quantum obstruction',
          limit: 1,
          ...(cursor === undefined ? {} : { cursor }),
        },
        {},
      )) as { citationIds: string[]; nextCursor: string; receipt: KnowledgeRetrievalReceipt }
    await call('knowledge_record', {
      proposal: {
        path: 'knowledge/a.md',
        content: '---\nid: a\n---\n# Quantum obstruction\nProof obstruction A.',
      },
    })
    await call('knowledge_record', {
      proposal: {
        path: 'knowledge/b.md',
        content: '---\nid: b\n---\n# Quantum obstruction\nProof obstruction B.',
      },
    })
    const first = await feed('worker-a')
    expect(first.citationIds).toHaveLength(1)
    const other = await feed('worker-b')
    expect(other.citationIds).toEqual(first.citationIds)
    await expect(feed('worker-b', first.nextCursor)).rejects.toThrow('scope mismatch')
    const reopened = createRunScopedStores({ root, sharedRoot: shared })
    const second = await feed('worker-a', first.nextCursor, reopened)
    expect(second.citationIds).toHaveLength(1)
    expect(second.citationIds).not.toEqual(first.citationIds)
    expect((await feed('worker-a', first.nextCursor)).citationIds).toEqual(second.citationIds)
    expect((await feed('worker-a', second.nextCursor)).citationIds).toEqual([])
    const revised = first.citationIds[0]!
    const old = (await call('knowledge_read', { pageId: revised })) as {
      page: { path: string; pageDigest: string }
    }
    await call('knowledge_record', {
      proposal: {
        path: old.page.path,
        content: `---\nid: ${revised}\n---\n# Quantum obstruction\nRevised proof with a new obstruction.`,
      },
      expectedPageDigests: { [old.page.path]: old.page.pageDigest },
    })
    const update = await feed('worker-a', second.nextCursor)
    expect(update.citationIds).toEqual([revised])
    await assertKnowledgeRetrievalMatchesVisibilityArtifact(update.receipt, (ref) =>
      readFile(new URL(ref.uri)),
    )
  })

  it('persists one exact visibility artifact for concurrent receipts and verifies it after mutation', async () => {
    await writePage(stores.storePath('run-a'), 'budget', 'Retry budget is three attempts.')
    await Promise.all([
      call('knowledge_search', { question: 'retry budget' }),
      call('knowledge_search', { question: 'three attempts' }),
    ])
    const first = recorded[0]!
    expect(first.visibility.artifact).toBeDefined()
    expect(recorded[1]!.visibility.artifact).toEqual(first.visibility.artifact)
    const pages = await stores.loadChain('run-a')
    const rank = prepareKnowledgeBrief(pages)
    for (const receipt of recorded) {
      expect(rank(receipt.query).citationIds).toEqual(
        receipt.results.map((result) => result.pageId),
      )
    }
    expect(
      await persistKnowledgeVisibilitySnapshot(
        stores.storePath('run-a'),
        createKnowledgeVisibilitySnapshot(pages),
      ),
    ).toEqual(first.visibility.artifact)
    expect(
      await readdir(join(stores.storePath('run-a'), '.agent-knowledge/retrieval-visibility')),
    ).toHaveLength(1)
    await writePage(stores.storePath('run-a'), 'budget', 'Retry budget is now five attempts.')
    await assertKnowledgeRetrievalMatchesVisibilityArtifact(first, (ref) =>
      readFile(new URL(ref.uri)),
    )
    await call('knowledge_search', { question: 'retry budget' })
    expect(recorded[2]!.visibility.artifact).not.toEqual(first.visibility.artifact)
    await assertKnowledgeRetrievalMatchesVisibilityArtifact(recorded[2]!, (ref) =>
      readFile(new URL(ref.uri)),
    )
  })

  it('refuses corrupt stored visibility bytes before recording another receipt', async () => {
    await writePage(stores.storePath('run-a'), 'budget', 'Retry budget is three attempts.')
    await call('knowledge_search', { question: 'retry budget' })
    await writeFile(new URL(recorded[0]!.visibility.artifact!.uri), 'corrupt')
    await expect(call('knowledge_search', { question: 'retry budget' })).rejects.toThrow(
      'content identity',
    )
    expect(recorded).toHaveLength(1)
  })

  it('mints a retrieval receipt the visibility snapshot verifies', async () => {
    await writePage(
      stores.storePath('run-a'),
      'retry-budget',
      'A retry budget caps the retries one run may spend before the run is refused.',
    )

    const result = await call('knowledge_search', { question: 'retry budget' })

    expect(result.citationIds).toEqual(['retry-budget'])
    expect(result.text).toContain('[retry-budget]')
    expect(recorded).toHaveLength(1)
    assertKnowledgeRetrievalMatchesVisibility(
      recorded[0]!,
      createKnowledgeVisibilitySnapshot(await stores.loadChain('run-a')),
    )
    expect(result.retrievalReceiptDigest).toBe(recorded[0]!.receiptDigest)
  })

  it('applies the write intake gate to a recorded proposal', async () => {
    await expect(
      call('knowledge_record', {
        proposal:
          '---FILE: knowledge/claim.md---\n---\nid: claim\ncites:\n  - absent\n---\n\nA claim with no target.\n---END FILE---\n',
      }),
    ).rejects.toThrow(KnowledgeCitationResolutionError)

    const written = await call('knowledge_record', {
      proposal:
        '---FILE: knowledge/claim.md---\n---\nid: claim\n---\n\nA claim standing on its own.\n---END FILE---\n',
    })
    expect(written.written).toEqual(['knowledge/claim.md'])
  })

  it.each(malformedKnowledgeRecordCalls)(
    'rejects archived malformed write $callId without writing any page',
    async ({ proposal }) => {
      const scoped = createRunScopedStores({ root, pagesDirectory: 'pages' })
      await scoped.init('record-regression')
      const record = createKnowledgeTools({
        stores: scoped,
        runId: 'record-regression',
        retrieverVersion: 'test',
        pagesDirectory: 'pages',
      }).find((entry) => entry.name === 'knowledge_record')!
      const pages = scoped.storePath('record-regression')
      const before = await readdir(pages, { recursive: true })

      await expect(record.handler({ proposal }, {})).rejects.toThrow('---END FILE---')

      expect(await readdir(pages, { recursive: true })).toEqual(before)
    },
  )

  it.each([
    'Recorded the claim.',
    '---FILE: knowledge/claim.md---\nClaim\n---FILE-END---',
    '---FILE: ../escape.md---\nClaim\n---END FILE---',
    '---FILE: knowledge/valid.md---\nValid\n---END FILE---\n---FILE: knowledge/open.md---\nOpen',
  ])('fails closed on an invalid or empty proposal: %s', async (proposal) => {
    const pages = join(stores.storePath('run-a'), 'knowledge')
    const before = await readdir(pages)
    await expect(call('knowledge_record', { proposal })).rejects.toThrow('knowledge_record')
    expect(await readdir(pages)).toEqual(before)
  })

  it('a second agent can read a recorded FILE from the returned citation after reopening the store', async () => {
    const scoped = createRunScopedStores({ root, pagesDirectory: 'pages' })
    await scoped.init('record-valid')
    const record = createKnowledgeTools({
      stores: scoped,
      runId: 'record-valid',
      retrieverVersion: 'test',
      pagesDirectory: 'pages',
    }).find((entry) => entry.name === 'knowledge_record')!
    expect(record.description).toContain('---FILE: pages/example.md---')
    expect(record.description).toContain('---END FILE---')
    expect(record.description).toContain('---DELETE: pages/example.md---')
    expect(JSON.stringify(record.inputSchemaJson)).toContain('---END FILE---')
    expect(JSON.stringify(record.inputSchemaJson)).toContain('---DELETE: <page-path>---')

    const proposal = malformedKnowledgeRecordCalls[0].proposal.replace(
      '---END---',
      '---END FILE---',
    )
    const path = 'pages/glm-b/tmp-format-probe.md'
    const saved = (await record.handler({ proposal }, {})) as {
      citationIdsByPath: Record<string, string>
      pageDigest: string
    }
    const reader = createKnowledgeTools({
      stores: createRunScopedStores({ root, pagesDirectory: 'pages' }),
      runId: 'record-valid',
      actorId: 'reviewer',
      retrieverVersion: 'test',
      pagesDirectory: 'pages',
      recordRetrieval: (receipt) => {
        recorded.push(receipt)
      },
    }).find((entry) => entry.name === 'knowledge_read')!
    const pageId = saved.citationIdsByPath[path]!
    const result = await reader.handler({ pageId }, {})
    expect(result).toMatchObject({
      status: 'resolved',
      page: { path, origin: 'here', pageDigest: saved.pageDigest },
    })
    expect(recorded[0]!.results[0]!.pageDigest).toBe(saved.pageDigest)
    await expect(
      readFile(join(scoped.storePath('record-valid'), 'pages/glm-b/tmp-format-probe.md'), 'utf8'),
    ).resolves.toBe('probe line one\n')
  })

  it('reports an id visible at two origins instead of choosing one', async () => {
    await writePage(stores.storePath('run-a'), 'budget', 'The run-local version of the budget.')
    await initKnowledgeBase(shared)
    await writePage(shared, 'budget', 'The shared version of the budget.')

    const read = await call('knowledge_read', { pageId: 'budget' })
    expect(read.status).toBe('ambiguous')
    expect(read.page).toBeNull()
    expect((read.candidates as Array<{ origin: string }>).map((entry) => entry.origin)).toEqual([
      'here',
      'shared',
    ])

    const qualified = await call('knowledge_read', { pageId: 'shared::budget' })
    expect(qualified.status).toBe('resolved')
    expect((qualified.page as { text: string }).text).toContain('shared version')
  })
})

describe('createKnowledgeRetrievalDisposition', () => {
  it('binds a no-use record to one exact retrieval and refuses any other', async () => {
    await writePage(stores.storePath('run-a'), 'retry-budget', 'A retry budget caps retries.')
    const first = (await call('knowledge_search', { question: 'retry budget' }))
      .receipt as KnowledgeRetrievalReceipt
    const second = (await call('knowledge_search', { question: 'retries' }))
      .receipt as KnowledgeRetrievalReceipt

    const disposition = createKnowledgeRetrievalDisposition({
      retrieval: first,
      relation: 'no-use',
      consumer: { kind: 'decision', uri: 'decision://run-a/1' },
      createdAt: '2026-08-21T00:00:00.000Z',
    })

    expect(verifyKnowledgeRetrievalDisposition(disposition, first).relation).toBe('no-use')
    expect(() => verifyKnowledgeRetrievalDisposition(disposition, second)).toThrow(
      'references a different retrieval receipt',
    )
  })
})

describe('search controls use the existing brief semantics', () => {
  it('allows an agent to inspect invalidated history without changing host defaults', async () => {
    const historical = {
      id: 'refuted',
      path: 'knowledge/refuted.md',
      title: 'Refuted quantum approach',
      text: 'Quantum decoding.',
      frontmatter: { kind: 'finding' },
      sourceIds: [],
      tags: ['history'],
      outLinks: [],
      invalidation: {
        verdict: 'contradicted' as const,
        observedAt: '2026-09-20T00:00:00Z',
        reason: 'Counterexample.',
      },
    }
    const scopedStores = {
      ...stores,
      loadChain: async () => [{ page: historical, origin: 'here' as const }],
    }
    const search = createKnowledgeTools({
      stores: scopedStores,
      runId: 'run-a',
      retrieverVersion: 'test',
    }).find((tool) => tool.name === 'knowledge_search')!
    const invoke = async (input: unknown) =>
      (await search.handler(input, {})) as { citationIds: string[] }
    expect((await invoke({ question: 'quantum' })).citationIds).toEqual([])
    expect(
      (
        await invoke({
          question: 'quantum',
          excludeInvalidated: false,
          tags: ['history'],
          kinds: ['finding'],
        })
      ).citationIds,
    ).toEqual(['refuted'])
    expect(
      (await invoke({ question: 'quantum', excludeInvalidated: false, tags: ['other'] }))
        .citationIds,
    ).toEqual([])
    expect((await invoke({ question: 'quantum' })).citationIds).toEqual([])
  })

  it('search-to-read round trips origin-qualified handles through the actual tools and stores', async () => {
    await writePage(stores.storePath('run-a'), 'state', 'Quantum decoding.')
    await initKnowledgeBase(shared)
    await writePage(shared, 'state', 'Banana schedules.')
    const search = await call('knowledge_search', { question: 'quantum' })
    expect(search.citationIds).toEqual(['here::state'])
    const found = await call('knowledge_read', { pageId: (search.citationIds as string[])[0] })
    expect(found.status).toBe('resolved')
    expect(found.page).toMatchObject({
      origin: 'here',
      pageId: 'state',
      text: expect.stringContaining('Quantum'),
    })
    expect(recorded[0]?.results[0]).toMatchObject({ origin: 'here', pageId: 'state' })
  })
})

describe('tool view invalidation', () => {
  it('preserves receipt evidence without advancing the content epoch on an unchanged read', async () => {
    await writePage(stores.storePath('run-a'), 'budget', 'Retry budget is three attempts.')
    await call('knowledge_search', { question: 'retry budget' })
    const epochPath = join(stores.storePath('run-a'), '.agent-knowledge/mutation-epoch.json')
    const epoch = await readFile(epochPath, 'utf8')
    await call('knowledge_search', { question: 'three attempts' })
    expect(await readFile(epochPath, 'utf8')).toBe(epoch)
    expect(recorded).toHaveLength(2)
    expect(recorded[1]!.visibility).toEqual(recorded[0]!.visibility)
    expect(recorded[1]!.receiptDigest).not.toBe(recorded[0]!.receiptDigest)
  })

  it('observes direct edits, additions, renames and removals in current, inherited and shared roots', async () => {
    await stores.init('child', { parentRunId: 'run-a' })
    await initKnowledgeBase(shared)
    const childTools = new Map(
      createKnowledgeTools({ stores, runId: 'child', retrieverVersion: 'test' }).map((tool) => [
        tool.name,
        tool,
      ]),
    )
    const invoke = async (name: string, input: unknown) =>
      (await childTools.get(name)!.handler(input, {})) as Record<string, unknown>
    const scopes = [
      [stores.storePath('child'), 'here'],
      [stores.storePath('run-a'), 'inherited:run-a'],
      [shared, 'shared'],
    ] as const
    for (const [path] of scopes) await writePage(path, 'budget', 'Retry budget is three attempts.')
    await invoke('knowledge_search', { question: 'retry budget' })
    for (const [path, origin] of scopes) {
      const file = join(path, 'knowledge/budget.md')
      const before = await stat(file)
      await writePage(path, 'budget', 'Retry budget is seven attempts.')
      // Same size and restored mtime must still invalidate via ctime/inode metadata.
      await utimes(file, before.atime, before.mtime)
      const read = await invoke('knowledge_read', { pageId: `${origin}::budget` })
      expect(read.page).toMatchObject({ text: expect.stringContaining('seven attempts') })
      await writePage(path, 'fresh', 'Distinctive zebra result.')
      const search = await invoke('knowledge_search', { question: 'zebra' })
      expect(search.citationIds).toContain('fresh')
      await rename(join(path, 'knowledge/fresh.md'), join(path, 'knowledge/moved.md'))
      expect((await invoke('knowledge_read', { pageId: `${origin}::fresh` })).page).toMatchObject({
        path: 'knowledge/moved.md',
      })
      await rm(join(path, 'knowledge/moved.md'))
      const resolved = await invoke('knowledge_resolve', { references: [`${origin}::fresh`] })
      expect(resolved.resolutions).toMatchObject([{ status: 'missing' }])
    }
  })

  it('does not let detached public reads or mutable custom stores poison tool views', async () => {
    await writePage(stores.storePath('run-a'), 'budget', 'Retry budget is three attempts.')
    await call('knowledge_search', { question: 'retry budget' })
    const detached = await stores.loadChain('run-a')
    detached[0]!.page.text = 'Caller mutation'
    expect((await call('knowledge_read', { pageId: 'budget' })).page).toMatchObject({
      text: expect.stringContaining('three attempts'),
    })
    const mutable = await stores.loadChain('run-a')
    const search = createKnowledgeTools({
      stores: { ...stores, loadChain: async () => mutable },
      runId: 'run-a',
      retrieverVersion: 'test',
    }).find((tool) => tool.name === 'knowledge_search')!
    const before = (await search.handler({ question: 'budget' }, {})) as {
      receipt: KnowledgeRetrievalReceipt
    }
    mutable[0]!.page.text = 'Zebras dominate this result.'
    const after = (await search.handler({ question: 'zebras' }, {})) as {
      citationIds: string[]
      receipt: KnowledgeRetrievalReceipt
    }
    expect(after.citationIds).toEqual(['budget'])
    expect(after.receipt.visibility).not.toEqual(before.receipt.visibility)
  })

  it('refreshes conditional-write digests after a record and still rejects an older edit', async () => {
    await writePage(stores.storePath('run-a'), 'budget', 'Retry budget is three attempts.')
    const first = (await call('knowledge_read', { pageId: 'budget' })).page as {
      path: string
      pageDigest: string
    }
    const proposal = (attempts: string) =>
      `---FILE: knowledge/budget.md---\n---\nid: budget\n---\n\nRetry budget is ${attempts} attempts.\n---END FILE---\n`
    const recorded = await call('knowledge_record', {
      proposal: proposal('seven'),
      expectedPageDigests: { [first.path]: first.pageDigest },
    })
    const current = (await call('knowledge_read', { pageId: 'budget' })).page as {
      pageDigest: string
      text: string
    }
    expect(recorded.pageDigest).toBe(current.pageDigest)
    expect(recorded.pageDigests).toEqual({ [first.path]: current.pageDigest })
    const secondPath = 'knowledge/summary.md'
    const batch = await call('knowledge_record', {
      proposal: `${proposal('eight')}---FILE: ${secondPath}---\nSummary\n---END FILE---\n`,
      expectedPageDigests: recorded.pageDigests,
    })
    expect(batch.pageDigest).toBeUndefined()
    const summary = (await call('knowledge_read', { pageId: 'summary' })).page as {
      pageDigest: string
    }
    const updated = (await call('knowledge_read', { pageId: 'budget' })).page as {
      pageDigest: string
    }
    expect(batch.pageDigests).toEqual({
      [first.path]: updated.pageDigest,
      [secondPath]: summary.pageDigest,
    })
    expect(current.pageDigest).not.toBe(first.pageDigest)
    expect(current.text).toContain('seven attempts')
    await expect(
      call('knowledge_record', {
        proposal: proposal('nine'),
        expectedPageDigests: { [first.path]: first.pageDigest },
      }),
    ).rejects.toThrow('knowledge page changed')
    expect((await call('knowledge_read', { pageId: 'budget' })).page).toMatchObject({
      pageDigest: updated.pageDigest,
      text: expect.stringContaining('eight attempts'),
    })
  })

  it('commits a literal Markdown page and uses its receipt for the next revision', async () => {
    const path = 'knowledge/literal.md'
    const content = '# Protocol notes\r\n---END FILE---\r\n```markdown\r\n'
    const first = await call('knowledge_record', { proposal: { path, content } })
    const stored = join(stores.storePath('run-a'), path)
    expect(await readFile(stored, 'utf8')).toBe(content)
    const updated = await call('knowledge_record', {
      proposal: { path, content: `${content}A literal example.` },
      expectedPageDigests: first.pageDigests,
    })
    const read = (await call('knowledge_read', { pageId: 'literal' })).page as {
      pageDigest: string
    }
    expect(updated.pageDigest).toBe(read.pageDigest)
    expect(await readFile(stored, 'utf8')).toBe(`${content}A literal example.\n`)
  })

  it('shares a single-page revision between writers and rejects a stale peer', async () => {
    const path = 'knowledge/review/log.md'
    const sharedPage = { path, content: '# Results\nFirst measurement.' }
    const first = await call('knowledge_record', { proposal: sharedPage })
    const peer = createKnowledgeTools({
      stores: createRunScopedStores({ root, sharedRoot: shared }),
      runId: 'run-a',
      actorId: 'reviewer',
      retrieverVersion: 'test',
      intake: {},
    }).find((entry) => entry.name === 'knowledge_record')!
    const expectedPageDigest = first.pageDigest
    const proposal = { path, content: '# Results\nReproduced independently.' }
    const quoted = { [JSON.stringify(path)]: expectedPageDigest }
    await expect(peer.handler({ proposal, expectedPageDigests: quoted }, {})).rejects.toThrow(
      'pass expectedPageDigest',
    )
    const edit = { proposal, expectedPageDigest }
    const updated = (await peer.handler(edit, {})) as { pageDigest: string }
    const stored = join(stores.storePath('run-a'), path)
    const history = join(stores.storePath('run-a'), '.agent-knowledge/history')
    const committed = (await readdir(history)).sort()
    expect(committed).toHaveLength(2)
    expect(updated.pageDigest).not.toBe(first.pageDigest)
    expect(await peer.handler(edit, {})).toMatchObject({ pageDigest: updated.pageDigest })
    await expect(
      call('knowledge_record', { proposal: sharedPage, expectedPageDigest }),
    ).rejects.toThrow('knowledge page changed')
    await expect(
      call('knowledge_record', { ...edit, expectedPageDigests: first.pageDigests }),
    ).rejects.toThrow('either')
    const block = `---FILE: ${path}---\nFinal measurement.\n---END FILE---\n`
    const remove = `---DELETE: ${path}---\n`
    const extra = '---FILE: knowledge/new.md---\nNew page.\n---END FILE---\n'
    for (const batch of [block + extra, remove, extra + remove]) {
      await expect(
        call('knowledge_record', { proposal: batch, expectedPageDigest: updated.pageDigest }),
      ).rejects.toThrow('batches or deletions')
    }
    expect((await readdir(history)).sort()).toEqual(committed)
    expect(await readFile(stored, 'utf8')).toBe(`${proposal.content}\n`)
    const other = join(stores.storePath('run-a'), 'knowledge/new.md')
    await expect(readFile(other)).rejects.toMatchObject({ code: 'ENOENT' })
    const last = await call('knowledge_record', {
      proposal: block,
      expectedPageDigest: updated.pageDigest,
    })
    expect(await readFile(stored, 'utf8')).toBe('Final measurement.\n')
    expect(last.pageDigests).toEqual({ [path]: last.pageDigest })
  })

  it('stores an attachment as its own bytes and guards each revision by them', async () => {
    const path = 'knowledge/chart.png'
    const stored = join(stores.storePath('run-a'), path)
    // Neither is UTF-8, and decoding turns both into the same text.
    const [first, second] = [0xfe, 0xff].map((byte) => Buffer.from([0x89, 0x50, 0x4e, 0x47, byte]))
    const send = (bytes: Buffer, expectedPageDigest?: unknown) =>
      call('knowledge_record', {
        proposal: { path, base64: bytes.toString('base64') },
        ...(expectedPageDigest === undefined ? {} : { expectedPageDigest }),
      })
    const written = await send(first!)
    expect(await readFile(stored)).toEqual(first)
    expect(written).toMatchObject({ written: [path], citationIdsByPath: {} })
    expect(await send(first!)).toMatchObject({ pageDigest: written.pageDigest })
    await expect(send(second!)).rejects.toThrow('knowledge page changed')
    const changed = await send(second!, written.pageDigest)
    expect(changed.pageDigest).not.toBe(written.pageDigest)
    await expect(send(Buffer.from('third'), written.pageDigest)).rejects.toThrow('page changed')
    expect(await readFile(stored)).toEqual(second)
    await send(Buffer.alloc(0), changed.pageDigest)
    expect(await readFile(stored)).toHaveLength(0)
    for (const proposal of [
      { path: 'knowledge/page.md', base64: first!.toString('base64') },
      { path: 'knowledge/other.png', base64: 'not base64!' },
      { path: 'knowledge/other.png.b64', base64: first!.toString('base64') },
      { path: '../other.png', base64: first!.toString('base64') },
      { path: 'knowledge/other.png', base64: '', content: '' },
    ]) {
      await expect(call('knowledge_record', { proposal })).rejects.toThrow()
    }
    const names = await readdir(join(stores.storePath('run-a'), 'knowledge'))
    expect(names.some((name) => name.startsWith('other.png'))).toBe(false)
    const pages = await loadKnowledgePages(stores.storePath('run-a'))
    expect(pages.some((page) => page.path === path)).toBe(false)
  })

  it('refuses a digest that cannot tell two files apart, and names the one that can', async () => {
    const path = 'knowledge/table.csv.b64'
    const stored = join(stores.storePath('run-a'), path)
    // Read as Markdown, both lose the lines between the rules and look the same.
    const [first, second] = ['100,200', '999,888'].map((row) => `---\n${row}\n---\n300,400\n`)
    // The digest this package gave such a file before 23.0.21, which a caller may still hold.
    // It left out the lines that the parser skips.
    const earlier = (text: string) =>
      knowledgePageDigest({
        ...knowledgePageFromMarkdown(path, text, 'knowledge'),
        rawFrontmatter: undefined,
      })
    expect(earlier(first!)).toBe(earlier(second!))
    const write = (content: string, expectedPageDigest?: unknown) =>
      call('knowledge_record', {
        proposal: { path, content },
        ...(expectedPageDigest === undefined ? {} : { expectedPageDigest }),
      })
    const written = await write(first!)
    const changed = await write(second!, written.pageDigest)
    expect(changed.pageDigest).not.toBe(written.pageDigest)
    for (const stale of [written.pageDigest, earlier(first!)]) {
      const refusal = await write('300,400\n', stale).catch((error: Error) => error.message)
      expect(refusal).toContain(`current digest: ${changed.pageDigest}`)
    }
    expect(await readFile(stored, 'utf8')).toBe(second)
    // The refusal names the digest that works, so nobody stays locked out.
    await write('300,400\n', changed.pageDigest)
    expect(await readFile(stored, 'utf8')).toBe('300,400\n')
  })

  it('tells two pages apart by front matter lines it cannot parse, in edits, reads and the feed', async () => {
    const path = 'knowledge/retry.md'
    const stored = join(stores.storePath('run-a'), path)
    const withAttempts = (attempts: number) =>
      `---\nid: retry\ntitle: Retry budget\nresult:\n  attempts: ${attempts}\n---\n# Retry budget\n`
    const router = await openRunKnowledgeFeed(stores, 'run-a')
    const as = (actorId: string) => {
      const bound = new Map(
        createKnowledgeTools({
          stores,
          runId: 'run-a',
          actorId,
          retrieverVersion: 'test-front-matter',
          feedRouter: router,
          feedContext: 'retry budget',
          recordRetrieval: (receipt) => {
            recorded.push(receipt)
          },
        }).map((entry) => [entry.name, entry]),
      )
      return async (name: string, input: unknown) =>
        (await bound.get(name)!.handler(input, {})) as Record<string, unknown>
    }
    const [writer, editor, reader] = ['writer', 'editor', 'reader'].map(as)
    const digestRead = async (tool: typeof call) =>
      ((await tool('knowledge_read', { pageId: 'retry' })).page as { pageDigest: string })
        .pageDigest

    const first = await writer!('knowledge_record', {
      proposal: { path, content: withAttempts(3) },
    })
    const offered = await reader!('knowledge_feed', {})
    expect(offered.citationIds).toEqual(['here::retry'])
    // Two agents read the same version, and the writer saves first.
    expect(await digestRead(editor!)).toBe(first.pageDigest)
    const second = await writer!('knowledge_record', {
      proposal: { path, content: withAttempts(9) },
      expectedPageDigest: first.pageDigest,
    })
    expect(second.pageDigest).not.toBe(first.pageDigest)
    await expect(
      editor!('knowledge_record', {
        proposal: { path, content: withAttempts(5) },
        expectedPageDigest: first.pageDigest,
      }),
    ).rejects.toThrow(`current digest: ${second.pageDigest}`)
    expect(await readFile(stored, 'utf8')).toBe(withAttempts(9))
    expect(await digestRead(editor!)).toBe(second.pageDigest)

    // The feed offers the new version once, and the first receipt still names the old one.
    const revised = await reader!('knowledge_feed', { cursor: offered.nextCursor })
    expect(revised.citationIds).toEqual(['here::retry'])
    const offers = recorded.filter((receipt) => receipt.actorId === 'reader')
    expect(offers.map((receipt) => receipt.results[0]?.pageDigest)).toEqual([
      first.pageDigest,
      second.pageDigest,
    ])
    const last = await reader!('knowledge_feed', { cursor: revised.nextCursor })
    expect(last.citationIds).toEqual([])

    // A file changed outside the tools gets its own digest too.
    await writeFile(stored, withAttempts(7))
    expect(await digestRead(editor!)).not.toBe(second.pageDigest)
  })

  it('covers a repeated key, and leaves every fully parsed page the digest it had', () => {
    const digest = (frontmatter: string) =>
      knowledgePageDigest(
        knowledgePageFromMarkdown(
          'knowledge/a.md',
          `---\n${frontmatter}\n---\nBody\n`,
          'knowledge',
        ),
      )
    expect(digest('title: A\nowner: x\nowner: y')).not.toBe(digest('title: A\nowner: y'))
    // The value 23.0.20 computes. Receipts and held digests of such pages must keep working.
    expect(digest('title: A\n\ntags:\n  - one\ncount: 2')).toBe(
      'sha256:4d3da7ef91b040675242663689b9e2393e9c4cfb322e9cf8958bbc86ae5f2140',
    )
  })

  it('persists a new snapshot after a write without the store lock or the epoch', async () => {
    const path = stores.storePath('run-a')
    await writePage(path, 'budget', 'Retry budget is three attempts.')
    await call('knowledge_search', { question: 'budget' })
    const written = await call('knowledge_record', {
      proposal: '---FILE: knowledge/fresh.md---\n# Fresh\n\nZebra notes.\n---END FILE---\n',
    })
    expect(written.timing).toEqual({
      lockWaitMs: expect.any(Number),
      lockHoldMs: expect.any(Number),
    })
    const epochPath = join(path, '.agent-knowledge/mutation-epoch.json')
    const epoch = await readFile(epochPath, 'utf8')
    const search = await call('knowledge_search', { question: 'zebra' })
    expect(search.citationIds).toEqual(['fresh'])
    expect(search.timing).toEqual({
      viewMs: expect.any(Number),
      visibilityMs: expect.any(Number),
      pagesRead: expect.any(Number),
    })
    expect(await readFile(epochPath, 'utf8')).toBe(epoch)
    expect(await readdir(join(path, '.agent-knowledge/retrieval-visibility'))).toHaveLength(2)
    await assertKnowledgeRetrievalMatchesVisibilityArtifact(recorded.at(-1)!, (ref) =>
      readFile(new URL(ref.uri)),
    )
  })

  it('serves concurrent calls one view and refreshes only what changed', async () => {
    const path = stores.storePath('run-a')
    await writePage(path, 'budget', 'Retry budget is three attempts.')
    await writePage(path, 'other', 'An unrelated page.')
    const before = (await stores.loadChain('run-a')).length
    const first = await Promise.all([
      call('knowledge_search', { question: 'budget' }),
      call('knowledge_search', { question: 'unrelated' }),
    ])
    const receipts = first.map((result) => result.receipt as KnowledgeRetrievalReceipt)
    expect(receipts[0]!.visibility).toEqual(receipts[1]!.visibility)
    await writePage(path, 'budget', 'Retry budget is seven attempts.')
    const [read, other] = await Promise.all([
      call('knowledge_read', { pageId: 'budget' }),
      call('knowledge_read', { pageId: 'other' }),
    ])
    expect(read.page).toMatchObject({ text: expect.stringContaining('seven attempts') })
    expect(other.page).toMatchObject({ text: expect.stringContaining('unrelated') })
    expect((await stores.loadChain('run-a')).length).toBe(before)
  })

  it('sees a same-size rewrite by another process between two reads, fresh or settled', async () => {
    const path = stores.storePath('run-a')
    const file = join(path, 'knowledge/budget.md')
    const rewrite = async (attempts: string) => {
      const before = await stat(file)
      const script = 'require("node:fs").writeFileSync(process.argv[1], process.argv[2])'
      const page = `---\nid: budget\n---\n\nRetry budget is ${attempts} attempts.\n`
      await promisify(execFile)(process.execPath, ['-e', script, file, page])
      // In place, same size, original mtime: only the inode change time differs.
      await utimes(file, before.atime, before.mtime)
      expect((await stat(file)).size).toBe(before.size)
    }
    const seen = async (attempts: string) => {
      expect((await loadKnowledgePages(path))[0]!.text).toContain(`${attempts} attempts`)
      const read = await call('knowledge_read', { pageId: 'budget' })
      expect(read.page).toMatchObject({ text: expect.stringContaining(`${attempts} attempts`) })
      return read.timing as { pagesRead: number }
    }
    await writePage(path, 'budget', 'Retry budget is three attempts.')
    await seen('three')
    await rewrite('seven')
    await seen('seven')
    // Once settled the cache trusts the file's identity, and the rewrite must still change it.
    await vi.waitFor(async () => expect((await seen('seven')).pagesRead).toBe(0), {
      timeout: 5_000,
      interval: 100,
    })
    await rewrite('eight')
    await seen('eight')
  })

  it('reads only changed pages from disk, and none for an unchanged store', async () => {
    const path = stores.storePath('run-a')
    for (let i = 0; i < 300; i++) await writePage(path, `page-${i}`, `Distinct page ${i}.`)
    const read = async () =>
      ((await call('knowledge_read', { pageId: 'page-0' })).timing as { pagesRead: number })
        .pagesRead
    expect(await read()).toBeGreaterThanOrEqual(300)
    await vi.waitFor(async () => expect(await read()).toBe(0), { timeout: 5_000, interval: 100 })
    expect(await read()).toBe(0)
    const proposal = Array.from(
      { length: 47 },
      (_, i) => `---FILE: knowledge/new-${i}.md---\n# New ${i}\n\nNew page ${i}.\n---END FILE---\n`,
    ).join('')
    await call('knowledge_record', { proposal })
    expect(await read()).toBe(47)
  })

  it('keeps a chain over the cache byte bound cached across a read of one of its stores', async () => {
    await stores.init('child', { parentRunId: 'run-a' })
    const parent = stores.storePath('run-a')
    for (const name of ['one', 'two', 'three']) {
      await writePage(parent, name, `${name} `.repeat((22 * 1024 * 1024) / (name.length + 1)))
    }
    const knowledgeRead = createKnowledgeTools({
      stores,
      runId: 'child',
      retrieverVersion: 'test',
    }).find((tool) => tool.name === 'knowledge_read')!
    const read = async () =>
      ((await knowledgeRead.handler({ pageId: 'one' }, {})) as { timing: { pagesRead: number } })
        .timing.pagesRead
    await vi.waitFor(async () => expect(await read()).toBe(0), { timeout: 10_000, interval: 100 })
    await loadKnowledgePages(stores.storePath('child'))
    expect(await read()).toBe(0)
  })

  it('refuses a near copy that a 250,000-pair corpus report would truncate, and admits new prose', async () => {
    // 1,024 pages in 256 groups of 64 share a phrase each: more than 250,000 distinct page pairs,
    // all sorting before the copied page's own shingles.
    const path = stores.storePath('run-a')
    const groups = Array.from({ length: 1024 }, () => [] as number[])
    for (let round = 0; round < 16; round++) {
      for (let page = 0; page < 1024; page++) {
        const slot = (page * (2 * round + 1) * 37 + round * 101) % 1024
        groups[page]!.push(round * 16 + Math.floor(slot / 64))
      }
    }
    for (const [page, memberships] of groups.entries()) {
      const phrases = memberships.map((group) => `aa${group} `.repeat(5).trim()).join(' ')
      await writePage(path, `p${page}`, phrases)
    }
    const prose = (prefix: string, last: string) =>
      `# Zeta\n\n${Array.from({ length: 100 }, (_, i) => `${prefix}${i}`).join(' ')} ${last}`
    await writeFile(join(path, 'knowledge/zeta.md'), `${prose('zz', 'end')}\n`)
    const file = (name: string, body: string) =>
      `---FILE: knowledge/${name}.md---\n${body}\n---END FILE---\n`
    await expect(
      call('knowledge_record', { proposal: file('zeta-copy', prose('zz', 'changed')) }),
    ).rejects.toThrow(KnowledgeDuplicateIntakeError)
    const admitted = await call('knowledge_record', { proposal: file('yeta', prose('yy', 'end')) })
    expect(admitted.written).toEqual(['knowledge/yeta.md'])
  })

  it('waits for an active writer even with a cached view', async () => {
    const path = stores.storePath('run-a')
    await writePage(path, 'budget', 'Retry budget is three attempts.')
    await call('knowledge_search', { question: 'budget' })
    let enter!: () => void
    let release!: () => void
    const entered = new Promise<void>((resolve) => {
      enter = resolve
    })
    const released = new Promise<void>((resolve) => {
      release = resolve
    })
    const writer = withKnowledgeMutation(path, async () => {
      enter()
      await released
      await writePage(path, 'budget', 'Retry budget is seven attempts.')
    })
    await entered
    const read = call('knowledge_read', { pageId: 'budget' })
    release()
    await writer
    expect((await read).page).toMatchObject({ text: expect.stringContaining('seven attempts') })
  })
})

describe('knowledge_record deletion', () => {
  const page = (id: string, body: string) => `---\nid: ${id}\n---\n\n${body}\n`
  const readPage = async (id: string) =>
    (await call('knowledge_read', { pageId: id })).page as { path: string; pageDigest: string }

  it('removes a page guarded by its digest and journals the removed bytes with afterHash null', async () => {
    const storeRoot = stores.storePath('run-a')
    await call('knowledge_record', {
      proposal: `---FILE: knowledge/legacy.md---\n${page('legacy', 'Superseded chapter about quotas.')}---END FILE---\n`,
    })
    const before = await readFile(join(storeRoot, 'knowledge/legacy.md'))
    const legacy = await readPage('legacy')

    const result = await call('knowledge_record', {
      proposal: '---DELETE: knowledge/legacy.md---\n',
      expectedPageDigests: { [legacy.path]: legacy.pageDigest },
    })
    expect(result).toMatchObject({ written: [], removed: ['knowledge/legacy.md'], warnings: [] })

    await expect(stat(join(storeRoot, 'knowledge/legacy.md'))).rejects.toThrow()
    expect((await call('knowledge_read', { pageId: 'legacy' })).page).toBeNull()
    expect((await call('knowledge_search', { question: 'quotas' })).citationIds).not.toContain(
      'legacy',
    )
    expect((await call('knowledge_resolve', { references: ['legacy'] })).resolutions).toEqual([
      { pageId: 'legacy', status: 'missing', candidates: [] },
    ])

    const history = join(storeRoot, '.agent-knowledge/history')
    const journals = await Promise.all(
      (await readdir(history)).map(async (id) => ({
        dir: join(history, id),
        transaction: JSON.parse(await readFile(join(history, id, 'transaction.json'), 'utf8')),
      })),
    )
    const removal = journals.find(({ transaction }) =>
      transaction.entries.some((entry: { afterHash: string | null }) => entry.afterHash === null),
    )!
    const beforeHash = createHash('sha256').update(before).digest('hex')
    expect(removal.transaction).toMatchObject({
      actorId: 'analyst',
      runId: 'run-a',
      entries: [{ index: 0, path: 'knowledge/legacy.md', beforeHash, afterHash: null }],
    })
    expect(await readFile(join(removal.dir, 'before/0.bin'))).toEqual(before)
  })

  it('refuses a missing or stale digest, an absent page and an unsafe path without changing bytes', async () => {
    const storeRoot = stores.storePath('run-a')
    await writePage(storeRoot, 'kept', 'A page that must survive.')
    await writePage(storeRoot, 'other', 'Another page that must survive.')
    const kept = await readPage('kept')
    const other = await readPage('other')
    const snapshot = async () => ({
      kept: await readFile(join(storeRoot, 'knowledge/kept.md'), 'utf8'),
      other: await readFile(join(storeRoot, 'knowledge/other.md'), 'utf8'),
    })
    const original = await snapshot()

    await expect(
      call('knowledge_record', { proposal: '---DELETE: knowledge/kept.md---' }),
    ).rejects.toThrow('requires its pageDigest')
    await expect(
      call('knowledge_record', {
        proposal: '---DELETE: knowledge/kept.md---',
        expectedPageDigests: { [kept.path]: other.pageDigest },
      }),
    ).rejects.toThrow('knowledge page changed')
    await expect(
      call('knowledge_record', {
        proposal: '---DELETE: knowledge/missing.md---',
        expectedPageDigests: { 'knowledge/missing.md': kept.pageDigest },
      }),
    ).rejects.toThrow('current digest: absent')
    for (const path of ['../outside.md', 'raw/source.md', '/etc/passwd']) {
      await expect(
        call('knowledge_record', {
          proposal: `---DELETE: ${path}---`,
          expectedPageDigests: { [path]: kept.pageDigest },
        }),
      ).rejects.toThrow('unsafe path')
    }
    await expect(
      call('knowledge_record', {
        proposal: `---FILE: knowledge/kept.md---\n${page('kept', 'Rewritten.')}---END FILE---\n---DELETE: knowledge/kept.md---\n`,
        expectedPageDigests: { [kept.path]: kept.pageDigest },
      }),
    ).rejects.toThrow('cannot write and delete the same page')
    // A failing deletion refuses the edit beside it in the same proposal.
    await expect(
      call('knowledge_record', {
        proposal: `---FILE: knowledge/other.md---\n${page('other', 'Edited.')}---END FILE---\n---DELETE: knowledge/kept.md---\n`,
        expectedPageDigests: { [other.path]: other.pageDigest, [kept.path]: other.pageDigest },
      }),
    ).rejects.toThrow('knowledge page changed')
    expect(await snapshot()).toEqual(original)
  })
})
