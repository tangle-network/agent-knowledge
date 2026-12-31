# @tangle-network/agent-knowledge

Build, search, test, and improve source-backed knowledge bases in TypeScript.

The package manages source records, Markdown knowledge, indexes, retrieval tests, candidate workspaces, and memory adapters.
It does not browse, call models, or run agents.
Supply application callbacks for those decisions, or use `@tangle-network/agent-runtime` to run them with agents.

## Install

```bash
pnpm add @tangle-network/agent-knowledge @tangle-network/agent-eval @tangle-network/agent-interface@5
```

Requires Node.js 22.12 or later and Interface 5.

Install an Eval release that the `@tangle-network/agent-eval` peer range in [package.json](package.json) admits.
Package and official optimizer checks exercise each major's floor and the development pin ([compatibility](docs/compatibility.md)).
Knowledge 22 remains the release line for Eval 0.218 through 0.222.
Knowledge 21 remains the release line for Interface 4 and Eval 0.212.
Knowledge 20 remains the release line for Interface 3 and Eval 0.209 through 0.211.
Use Knowledge 19 with Interface 2 and Eval 0.201 through 0.208, and Knowledge 17 with older Eval releases.

## Choose an API

| Goal | Start with | Import |
|---|---|---|
| Create a file-backed knowledge base | `initKnowledgeBase`, `addSourceText`, `applyKnowledgeWriteBlocks` | package root |
| Search an existing package knowledge base | `createFileSystemSearchProvider` | package root |
| Isolate knowledge per run and inherit only declared ancestry | `createRunScopedStores` | package root |
| Prove what knowledge was visible, retrieved, and selected for use | `createKnowledgeRetrievalReceipt`, `createKnowledgeUseReceipt` | package root |
| Improve a live knowledge base without editing it in place | `improveKnowledgeBase` | package root |
| Optimize retrieval or a complete RAG configuration | `runRetrievalImprovementLoop`, `runRagOptimization` | package root |
| Run retrieval, research, answer checks, and promotion as one process | `runRagKnowledgeImprovementLoop` | package root |
| Connect a memory provider or branch its state | `AgentMemoryAdapter`, `createAgentMemoryBranch` | `/memory` |
| Use live research or coding agents | `runKnowledgeImprovementJob` | `@tangle-network/agent-runtime` |

## Create and search a knowledge base

This example stores one source, writes one cited page, validates the result, and searches it.

```ts
import {
  addSourceText,
  applyKnowledgeWriteBlocks,
  createFileSystemSearchProvider,
  initKnowledgeBase,
  validateKnowledgeIndex,
  writeKnowledgeIndex,
} from '@tangle-network/agent-knowledge'

const root = './support-kb'
await initKnowledgeBase(root)

const source = await addSourceText(root, {
  uri: 'inline://refund-policy',
  title: 'Refund policy',
  text: 'Customers may request a refund within 30 days of purchase.',
})

await applyKnowledgeWriteBlocks(
  root,
  [
    '---FILE: knowledge/refunds.md---',
    '---',
    'id: refunds',
    'title: Refunds',
    'sources:',
    `  - ${source.id}`,
    '---',
    '# Refunds',
    `The refund window is 30 days.[^${source.id}#all]`,
    '---END FILE---',
  ].join('\n'),
)

const index = await writeKnowledgeIndex(root)
const validation = validateKnowledgeIndex(index, { strict: true })
if (!validation.ok) throw new Error(JSON.stringify(validation.findings))

const search = createFileSystemSearchProvider({ root, index })
console.log(await search.search('How long is the refund window?', { limit: 3 }))
```

The provider ranks with BM25 over title, path, and body, keeps exact-title and phrase matches ahead of bag-of-words matches, and fuses that list with link and shared-source structure by reciprocal rank fusion.
It builds the lexical index once per page index and drops both together on `refresh` or `invalidate()`.
Declare `KNOWLEDGE_SEARCH_RETRIEVER_ID` (`bm25-rrf-v1`) as the retriever id when minting a retrieval receipt from these results.
Pass `refresh: 'always'` to rebuild its index before every query, or call `invalidate()` after changing files.
Use `asRetrievalEvalRetriever()` to send the same search path into retrieval tests.

`knowledgePageRelations(pages)` lists the labeled relations between pages (`wikilink`, `citation`, `shared-source`, `contradicts`), and `buildKnowledgeGraph` collapses them into the weighted page graph stored in the index.

Pages live under `knowledge/` unless you name another root-relative directory.
`loadKnowledgePages`, `buildKnowledgeIndex`, `writeKnowledgeIndex`, `applyKnowledgeWriteBlocks`, `createFileSystemSearchProvider`, and `createRunScopedStores` all take one `pagesDirectory` option (`KnowledgePagesOptions`), so a store laid out as `kb/pages/<line>/` is read, indexed, searched, chained, and written through the same value.
The write protocol and the file transaction refuse a `FILE` block outside `<pagesDirectory>/`, and `normalizePagesDirectory` refuses `..`, absolute paths, drive letters, and the package-owned `.agent-knowledge` and `raw` trees.

## Prove what the agent saw and used

Receipts record which pages a run could see, which pages search returned, and which page the agent recorded as used: see [receipts in code](docs/provenance.md).

## Use the CLI

The `agent-knowledge` command creates, fills, indexes, searches and validates a knowledge base from a shell: see [the commands](docs/cli.md).

## Gate a write before it lands

A store degrades in two ways no later report reverses: a page restates knowledge already in the store without relating itself to it, and a page cites an id that exists nowhere.
`assertKnowledgeWriteIntake(candidates, { visiblePages })` refuses both, and `applyKnowledgeWriteBlocks(root, text, { intake })` runs it inside the write lock, so a refused proposal writes nothing.

```bash
pnpm exec agent-knowledge apply-write-blocks ./proposal.txt --root ./support-kb --intake
```

A duplicate is cleared by one authoring action, each of which turns the duplication into structure: cite the matched page, name it in `contradicts`, or give the candidate that page's id so the write updates it.
The candidates are part of the corpus both checks see, so a proposal may cite a page it writes in the same call.
`--intake-threshold` sets the duplicate similarity; the near-duplicate detector's own default applies when it is absent.
The duplicate check compares only the candidates against the corpus, through each page's hashed shingles kept for the life of the process, so its cost follows the candidates and the corpus pages that share a shingle with them; the corpus report's pair caps never apply to it.

The default layout is:

```text
support-kb/
  raw/sources/                 # immutable imported content
  knowledge/                   # editable Markdown pages
  .agent-knowledge/
    sources.json               # source registry
    index.json                 # generated search index
```

## Give an agent the tools

`createKnowledgeTools` gives an agent tools to search, read, record and resolve knowledge, and a feed of discoveries in its run: see [agent tools](docs/agent-tools.md).

## Promote a run's knowledge into the shared store

A run writes only its own store. Knowledge reaches the curated shared store through one call, and every promotion leaves a record:

```ts
const record = await promoteRunScopedPages(stores, runId, {
  pageIds: ['latency-budget'],
  sharedRoot,
  actor: 'maintainer',
  reason: 'The measurement replicated twice.',
})
```

A claim's cited support travels with it. Promoting a claim and leaving the run-local pages it cites behind is what turns a resolved citation into a dangling one, so the closure of cited pages is carried, each keeping its own evidence fields exactly as written — a promoted claim cannot inherit a confidence its support does not carry.
The promotion is refused when any citation would not resolve in the shared store, including a citation qualified with `here::` or `inherited:`, whose scope does not exist there.
Pages travel as the bytes their store holds, so a promoted page has one digest in both scopes.
Promotion freezes each source page and its cited support before transfer.
If either page's parsed identity changed after the visibility snapshot, promotion refuses with `path-conflict` before writing shared pages.
Later source edits do not replace the captured version during promotion.
The record lands at `<shared>/.agent-knowledge/promotions/<digest>.json` with the source run, every page digest, which pages were requested and which were carried support, the actor, the reason, and the time. Re-running the same promotion writes the same record at the same path.

## Brief a run before its first token

"Search the store first" is an instruction an agent may or may not follow. A brief is infrastructure: it retrieves the settled knowledge a question can reach and hands it over with the ids a later write must cite.

```ts
const brief = buildKnowledgeBrief(originatedPages(await loadKnowledgePages(root)), question)
const receipt = createKnowledgeRetrievalReceipt({
  runId,
  query: brief.question,
  retriever: { id: brief.retrieverId, version, configDigest: brief.retrieverConfigDigest },
  visibility: createKnowledgeVisibilitySnapshot(visiblePages),
  results: brief.results,
})
```

`brief.text` is deterministic Markdown, one `- [id] title — snippet` line per page in rank order.
`brief.results` is the exact shape `createKnowledgeRetrievalReceipt` takes, so what an actor was given is recorded rather than asserted.
`excludeInvalidated` defaults to **true** here, the opposite of `searchKnowledge`: a brief offers every page it names with an id ready to cite, so a refuted page in it invites a run to build on a dead claim.
`maxChars` bounds the brief, and a page whose line does not fit is left out of `text`, `hits`, `citationIds`, and `results` alike, so all four always describe one identical set.

## Invalidated pages

A page whose own evidence refuted it carries an `invalidation`.
`agent-knowledge lint` reports a `cites-invalidated` warning for every live citation into a refuted page, and `searchKnowledge(index, query, { excludeInvalidated: true })` drops the refuted pages from a result set.
The default stays `false`: a caller reading history needs them.

## Improve a live knowledge base

`improveKnowledgeBase` changes and measures a copy, and leaves the live knowledge base alone until you promote the result: see [improvement runs](docs/improvement.md).

## Evaluate and improve RAG

Tune retrieval alone or a complete RAG configuration, and score the result on cases kept out of the tuning: see [RAG evaluation](docs/rag-evaluation.md).

## Integrate memory systems

`/memory` connects Mem0, Graphiti, Neo4j Agent Memory or Hindsight; it is not a database itself: see [memory adapters](docs/memory.md).

## Package boundaries

| What you store | Where it belongs |
|---|---|
| Documents and member memory that people and agents keep changing | The [workspace store](https://github.com/tangle-network/agent-runtime#shared-workspace-memory-and-files) in `@tangle-network/agent-runtime`, which checks every write against the revision it replaces |
| Sources with a content hash, cited pages, indexes, retrieval receipts, and correction candidates | This package |
| Memories kept by a service such as Mem0 or Graphiti | That service, connected through the `/memory` adapters |

A page under `/knowledge/**` in the workspace store has no source record and no citation check until you add its source and the page here, as in [the first example](#create-and-search-a-knowledge-base).
A citation shows where a claim came from, not that the claim is true or current.

| Import | Contents |
|---|---|
| `@tangle-network/agent-knowledge` | KB files, indexes, search, validation, research callbacks, RAG evaluation, and candidate improvement |
| `@tangle-network/agent-knowledge/memory` | Memory contracts, provider adapters, branches, holdout, and play memory tools |
| `@tangle-network/agent-knowledge/benchmarks` | In-memory and no-op memory adapters for benchmark harnesses |
| `@tangle-network/agent-knowledge/viz` | Dependency-free graph analysis helpers |

Use the `agent-knowledge` binary for CLI commands rather than importing its CLI module.

The package intentionally does not own model selection, prompts, browser access, agent scheduling, or a vector database.
Those choices stay in the application or in `@tangle-network/agent-runtime`.

## More detail

- [Architecture and data model](docs/architecture.md)
- [Run-scoped citations](docs/run-scoped-citations.md)
- [Knowledge retrieval and use receipts](docs/knowledge-use-receipts.md)
- [QMD source snapshots](docs/qmd-retrieval.md)
- [Play-scoped Hindsight memory](docs/hindsight-memory.md)
- [Verified research comparison (historical; the research drivers were removed in 20.0.0)](docs/verified-research-ab.md)
- [Changelog](CHANGELOG.md)

## License

MIT
