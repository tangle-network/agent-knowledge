# Changelog

## 23.0.22

Two Markdown pages that differ only in front matter lines this package cannot parse, such as nested YAML, comments or a repeated key, now have different `pageDigest`s. Before, they shared one, so an edit that passed the digest of an older version could overwrite a newer one, and the feed never offered the newer one. Pages whose front matter is parsed completely keep their digests.

A page with such lines gets a new digest once. An edit that still holds the earlier digest is refused with nothing changed, and the error names the current digest. Stored receipts keep the digest they were written with and verify as before. Code that computes a digest again from such a page and looks for it in older receipts finds no match. `parseFrontmatter` and `KnowledgePage` carry the front matter as written in `rawFrontmatter`, only when some of its lines are missing from `frontmatter`.

## 23.0.21

`knowledge_record` takes a picture or another binary file as `proposal { path, base64 }` and stores the decoded bytes under that name. Before, a proposal could only hold text, so agents saved pictures as base64 text in `.b64` files. Markdown pages still take `content`, and existing `.b64` files read as before.

The `pageDigest` of a file that is not a `.md` page is now the SHA-256 of its exact bytes. Before, it was read as Markdown, so two different files could share a digest and an edit could overwrite a newer one. A caller that still holds such a file's earlier digest is refused once, with nothing changed. The error names the current digest, and an edit that passes it goes through. Digests of Markdown pages do not change, so two Markdown pages that differ only in front matter lines this package cannot parse still share one. `knowledgeFileDigest` is exported for a host that computes the digest itself.

## 23.0.20

Knowledge supports agent-eval 4 alongside agent-eval 1, 2 and 3. Nothing this package uses changed in agent-eval 4.0.0.

## 23.0.19

On Linux, journal writes reuse a directory handle that Knowledge already holds while opening an existing child directory. This reduces repeated filesystem operations. Creation and recovery retain the same syncs and on-disk format.

## 23.0.18

An agent editing one page can pass the `pageDigest` from its last read or write as `expectedPageDigest`. Batches and deletions still take `expectedPageDigests` keyed by path. A write checks for an unfinished transaction when preparing the journal, without opening the directory twice before preparation.

## 23.0.17

Selected files can share their open parent directory through `mapRegularFilesWithinRoot`. Event reads and promotion use it to verify the same bytes in bounded batches. Source imports now check each prior ID once while preserving registry order.

## 23.0.16

An agent joining a busy run can discover earlier matching pages even when no one has polled the feed since they were written. The feed uses the latest committed page references for history search and checks the exact visible revisions on retrieval.

## 23.0.15

Visibility verification returns an immutable snapshot and rejects later edits to caller-owned input. Receipt replay can reuse a decoded snapshot after each reader loads and verifies the exact bytes. Durable writes reuse the open parent directory and preserve file and directory syncs.

## 23.0.14

`knowledge_record` now returns `citationIdsByPath` for written pages. A worker can pass the exact local citation to a peer or read it directly, including when the page has an explicit ID or shadows a shared page.

## 23.0.13

With receipt capture enabled, direct page reads now return a retrieval digest that can support a later use declaration. Reads share the search index for exact IDs and reuse the verified visibility artifact across calls.

## 23.0.12

Classified feeds with an exact publication reader now rank existing discoveries for newcomers. A durable feed records this work at registration, so a restart before the first read preserves outstanding decisions. Waiting readers of one revision can share a bounded classifier call. Direct alerts and dependencies retain priority.

## 23.0.11

Hosts restoring an older feed ledger can recover the exact revisions of a presented durable cursor and follow acknowledged input cursors through retained actor-scoped retrieval receipts. New feed receipts identify the cursor mode.

## 23.0.10

Committed discoveries can route to scoped agent inboxes with retained offers, acknowledgements and bounded classifier work. Hosts can reuse prepared retrieval and persist exact visibility artifacts for additional authorized page sets. A recovered alert request without its original host decision is identified in the publication ledger for coverage reporting.

## 23.0.9

Knowledge supports agent-eval 3 alongside agent-eval 1 and 2. The packed-consumer and official optimizer checks exercise all three majors.

## 23.0.8

A successful `knowledge_record` call returns the written page digests. A caller can use the receipt for its next conditional edit. The tool also accepts a single `proposal: { path, content }` so literal Markdown can use the same validated transaction as a FILE block.

`knowledge_record` can delete a page with a `---DELETE: <page-path>---` line. A deletion requires the page's current `pageDigest` from `knowledge_read` in `expectedPageDigests`; a missing or stale digest, an absent page, an unsafe path, or a page both written and deleted refuses the whole proposal. Writes and deletions commit in one file transaction, and a deletion is journaled with `afterHash: null`, so retained history keeps the removed bytes with the actor and run. The result lists the deleted paths in `removed`.

## 23.0.7

The agent-eval peer range is `^1.0.0 || ^2.0.0`. Nothing this package uses changed in agent-eval 2.0.0, so it runs unchanged on either major, and an application can install agent-eval 2.0.0 beside it without a peer conflict. Package qualification runs at each major's floor and at the development pin.

Development uses agent-interface 5.10.28. agent-eval 2.0.0 depends on agent-interface `^5.10.26`, and the packed-package check installs the development pin beside each Eval version it qualifies, so with the earlier 5.10.25 pin the check refused the agent-eval 2.0.0 install and publication would have failed. The agent-interface peer range is unchanged at `^5.2.0`. The README and the compatibility guide now state Eval 1 or Eval 2.

Local retrieval reports its cost as a known $0. From agent-eval 1.0.39 a campaign cell whose dispatch records no paid call has unknown cost, and a final comparison with unknown cost cannot promote. The built-in index search (`buildRetrievalEvalDispatch` with `index`) and `FileSystemSearchProvider.asRetrievalEvalRetriever()` recorded no call, so every retrieval tuning over them was held for incomplete accounting under agent-eval 1.0.39 and later. Each search now records one $0 call on the cell's ledger. A caller-supplied retriever records its own spend through `context.cost.runPaidCall`; a free one records `actualCostUsd: 0`, as the RAG loop test now shows.

## 23.0.6

23.1.0 passed package qualification but was not published: release admission requires nonbreaking additions in established version lines to move the patch. 23.0.6 carries the same qualified changes under the admitted version.

Runs can freeze an execution baseline through `snapshotKnowledgeBase`, using the same exact-copy and integrity checks as measured Knowledge candidates. Applications keep the returned root and hash in their admitted run record; later project publications do not change an earlier run's knowledge.

`promoteRunScopedPages` now carries the registered raw source bytes and anchors required by selected pages and their citation closure. It validates the resulting corpus, rejects missing or changed evidence, and commits pages, raw evidence, the source registry and its promotion receipt in one recoverable transaction. An optional `expectedSharedHash` prevents stale runs from replacing newer project knowledge. An optional host-owned `operationId` makes an identical publication retry return its original receipt and refuses reuse with different bytes or attribution.

Hosted owners can use `prepareKnowledgePromotion` to select the same exact page and source closure before their own authorized generation compare-and-swap. `carrySharedSupport` includes cited shared pages missing from that target without copying unrelated research. Tenant authorization, run admission, retention and the decision to publish remain application responsibilities. Publication records evidence provenance; it does not establish publisher authenticity or prove that the new corpus improves task quality.

## 23.0.5

23.0.4 was tagged but not published; 23.0.5 carries its changes. Its publish check `verify-package.mjs` refused the clean install: that install resolves agent-core 1.0.4, which requires agent-interface `^5.10.22`, while development pinned agent-interface 5.10.20. Development now uses agent-interface 5.10.25. The peer ranges are unchanged: agent-eval `^1.0.0` and agent-interface `^5.2.0`.

## 23.0.4

Search no longer keeps sentence punctuation on the word before it. The tokenizer that indexing and querying share split on whitespace, commas, CJK punctuation, quotes, parentheses and `-_/\`, but not on ASCII `.`, `:`, `?`, `!` or `;`. The question "When is checkout?" produced the term `checkout?`, and the page "Checkout is at noon." stored `noon.`, so `searchKnowledge`, `searchKnowledgePages` and `knowledge_search` did not return that page for that question. A `.`, `:`, `?`, `!` or `;` now ends a token when no letter or digit follows it. One that a letter or digit follows stays inside its token, so `v1.2`, `file.ts`, `example.com`, `.env` and `12:30` remain single terms and match exactly as before: a query for `example` still does not match `example.com`. Only a term holding one of these characters at its end or before another symbol changes: `v1.2.` at the end of a sentence now matches `v1.2`, and the page text `noon.[^source#all]` now yields `noon`.

Search fusion keeps lexical order among pages its link and shared-source list scores equally. That list ordered equal scores by path, and every lexical hit with a source scores at least 1 there because it shares that source with itself. Once `days.` became `days`, the query "refunds thirty days" therefore tied "Delivery takes five days." with "Refunds are available within thirty days." and returned the delivery page first. Pages with equal structure scores now follow their lexical rank, and path still orders pages that no term matched.

## 23.0.3

Development uses the refreshed Eval and Interface releases. Their supported peer ranges are preserved.

Package qualification runs the packed-consumer and official GEPA/SkillOpt checks at the exact Eval peer floor and development pin. Previously, each input selected the newest patch in its minor, so a newer patch replaced the declared floor during qualification.

## 23.0.2

A read of one store no longer evicts the rest of its run chain from the page cache. In 23.0.1, a chain over the 64 MiB cache bound, such as a 57 MiB run store with a 38 MiB inherited store, lost its other roots whenever `loadKnowledgePages` or the write intake read one store, so the next tool read re-read the inherited store whole. A root is now evicted only when it was not last read together with one of the roots being read.

## 23.0.1

Page reads stop re-reading unchanged stores. One in-process cache per store root and pages directory now serves `loadKnowledgePages`, `RunScopedStores.loadChain`, the knowledge tools and the write intake: a page file is read and parsed again only when its identity (device, inode, size, mtime, ctime) changed, a file changed within the last second is re-read until it settles, and a write followed by a read re-reads only the written files. Before, `loadKnowledgePages`, `loadChain` and the intake read every page on every call, and the tools re-read the whole store after any write of more than 64 pages. Search, read and resolve report `timing.pagesRead`, the files read from disk to refresh the view.

The write intake's duplicate check compares only the candidates against the corpus, through hashed shingles kept per cached page, with no pair cap. Before, it shingled the whole corpus under the write lock and compared at most 250,000 candidate pairs and 1,000 reported pairs, so a duplicate in a large store could be admitted silently. `detectNearDuplicatePages` reports the same pairs as before and no longer grows its groups quadratically.

## 23.0.0

Peer `@tangle-network/agent-eval` `^1.0.0`. Eval 1.0.0 ships the 0.223.0 API and promises that a minor is additive, so this range admits every later 1.x release and an app no longer waits for a Knowledge release to adopt an Eval minor. The peer no longer admits Eval 0.221 or 0.222; stay on Knowledge 22 with those. Development uses agent-eval 1.0.0, and package qualification runs at the range's floor and at the development pin instead of once per Eval minor.

## 22.0.18

Depend on zod `^4.6.6` instead of an exact version, so an app installs one zod copy. 22.0.17 was tagged but never published: its package check requires a single zod in a clean install, and this package pinned zod 4.6.7 while agent-eval 0.221.x pins 4.6.6. agent-core 0.13.3 and agent-interface 5.8.1 (agent-sdk#573) take the same range, and development uses agent-interface 5.8.1. This release ships the 22.0.17 changes.

## 22.0.17

Admit agent-eval 0.222.x (`>=0.221.1 <0.223.0`). The 0.222.0 release was held out of every app that installs this package, because this peer range ended at 0.222.0. Development uses agent-eval 0.222.0, which pins zod 4.6.7 like this package. agent-eval 0.222.0 requires hono ^4.13.14, so that exact hono release is admitted before the three-day release age, as agent-eval admits it.

## 22.0.16

First published release since 22.0.13. It carries the 22.0.14 and 22.0.15 changes: zod 4.6.6 (GHSA-mrhx-c7xc-m3w5) and the agent-eval peer floor 0.221.1. Neither 22.0.14 nor 22.0.15 reached npm. 22.0.15 failed qualification when 2 tests timed out on a contended shared runner. Package verification now runs on GitHub-hosted runners.

## 22.0.15

The agent-eval peer floor rises to 0.221.1 (`>=0.221.1 <0.222.0`), the first agent-eval release that pins zod 4.6.6. agent-eval 0.218.x–0.220.x pin zod 4.6.5 exactly. Installed next to this package, they put a second zod on the tree, and that copy still has GHSA-mrhx-c7xc-m3w5. The publish check `verify-package.mjs` correctly refused that for 22.0.14, which was tagged but never published. This release ships the 22.0.14 changes.

## 22.0.14

Pin zod 4.6.6, which fixes GHSA-mrhx-c7xc-m3w5 (memory exhaustion when an array schema without a length limit validates a large failing input). Admit agent-eval 0.221.x while keeping the 0.218.1 floor (`>=0.218.1 <0.222.0`). Development uses agent-eval 0.221.1 and agent-interface 5.7.1, which both pin zod 4.6.6, and vite 8.3.4 (GHSA-587h-7wmj-h5pm).

## 22.0.13

Admit agent-eval 0.220.x while retaining the 0.218.1 floor. Development uses the published agent-eval 0.220.0.

## 22.0.12

A dead lock holder is now decided by agent-eval's one dead-owner rule, `lockHolderVerdict` from `@tangle-network/agent-eval/lock-holder`, instead of this package's own copy; the store lock and the knowledge-improvement run lease take over exactly the holders they did before (pid gone, pid reused with a different start token, or host rebooted) and the on-disk holder record is unchanged. The agent-eval peer floor rises to 0.218.1, the first release with that export (`>=0.218.1 <0.219.0`).

## 22.0.11

The release check verifies each supported agent-eval minor at its newest published patch, not at x.y.0. agent-eval 0.217.0 was never published, so the publish of 22.0.10 failed while installing it. The package contents are those of 22.0.10, which admits agent-eval 0.218.

## 22.0.10

The agent-eval peer range admits 0.218 (`>=0.213.0 <0.219.0`). agent-eval 0.218.1 moved to agent-core `^0.13.1`, the version agent-runtime needs, so a consumer of agent-knowledge, agent-eval and agent-runtime installs one agent-core. Development runs on agent-eval 0.218.1.

## 22.0.9

A dead knowledge-improvement run no longer locks out its resume. An operator SIGKILLed inside `promoteKnowledgeCandidate` or `restoreKnowledgeCandidateBaseline` used to hold `run.lock.durable` for the 15-minute lease, so every re-run failed at once with `ELOCKED` until it expired; the run lease now records its holder the way the store lock does (#275), and the next run, promotion or restore takes it over at once when that record proves the holder dead, emitting an `AGENT_KNOWLEDGE_LOCK_TAKEOVER` warning. A re-run with the same candidate and the same activation then resumes the transaction and returns `recovered: true`. A live holder, or one that cannot be proven dead, still makes the next caller fail fast.

## 22.0.8

A dead writer's store lock and its unowned transaction no longer wedge a restarted supervisor. A writer SIGKILLed mid-write (the OOM killer, `systemctl kill`, power loss) used to hold `mutation.lock.durable` for the 15-minute stale window, so the next read failed after 2 minutes with `could not observe a stable mutation epoch`; the next reader or writer now takes the lock over at once when the holder's record proves it dead (same host, pid namespace and lock directory, and its pid gone, reused or from before a reboot), and emits an `AGENT_KNOWLEDGE_LOCK_TAKEOVER` warning. A live holder, or one that cannot be proven dead, keeps its lease. Any abandoned transaction without a recovery owner, not only `knowledge-proposal:*`, now rolls back with an `AGENT_KNOWLEDGE_TRANSACTION_ROLLBACK` warning, so an interrupted `event-put:*`, `source-import:*` or `knowledge-promotion:<runId>` write no longer refuses every later reader and writer. A transaction with a recovery owner still refuses, and the refusal now names its owner, transaction id, creation time and the call that resumes it. A writer that rolls back an abandoned transaction no longer reports it through `lock.recovery`, which 22.0.4 did for proposals; `lock.recovery` now describes only the transaction the caller itself resumed.

## 22.0.7

Admit Eval 0.217: the Eval peer range is `>=0.213.0 <0.218.0` and the package develops against Eval 0.217.1 (#273). 22.0.6 declared `<0.217.0`, which excluded Eval 0.217.1 and turned three app mains red at the peer-floor check.

## 22.0.6

The supported Eval minors and the Eval peer range come from `package.json` alone (#270), so an adopted Eval release publishes without a hand edit. 22.0.5 was tagged but never published: its packed-package check still held the old minor list. This release carries everything 22.0.5 would have: Eval 0.216 admitted (`>=0.213.0 <0.217.0`, #268) and the adopt-stack workflow (#267).

## 22.0.5

Admit Eval 0.216: the Eval peer range widens to `>=0.213.0 <0.217.0`, and the package develops against Eval 0.216.1 and Interface 5.7.0 (#268). agent-knowledge now adopts each new Tangle stack release on its own, through agent-eval's reusable adopt-stack workflow (#267).

## 22.0.4

A write proposal whose process died mid-write no longer wedges the store. The next reader or writer rolls the abandoned `knowledge-proposal:*` transaction back; before this, every read and write refused with "requires its owner to resume" until the byte-identical proposal was replayed, so a killed run could never resume.

## 22.0.3

Admit Eval 0.215 with the existing Interface 5 contract and exercise all three supported Eval minors in the packed package and official optimizer checks.

## 22.0.2

Qualify Eval 0.214 for packed consumers and official GEPA/SkillOpt integration.
Retain Eval 0.213 and develop against 0.214.0; both releases use Core 0.12, Interface 5 and Trace Contract 2.
Require Interface 5.2 or later (#257).
Eval knowledge bundles carry `validUntil` and `lastVerifiedAt` as typed requirement fields and build one lexical index per bundle (#260).

## 22.0.1

A write that meets the store lock now waits for it instead of failing (#251).
Writers wait up to 15 minutes, the default stale window, across this process's queue and another process's hold; readers wait up to 2 minutes.
They used to give up after 60 s in-process, about 100 file-lock attempts across processes, and 2.5 s for a read.
On Discovery's archive disk a write held the lock a median 30.4 s and up to 92.6 s, so a root's `knowledge_record` failed terminally and lost `handoff.md`, and 21.8% of `knowledge_read` calls in run f-c1 failed with `could not observe a stable mutation epoch`.
A timeout now names the holder: its label (`knowledge_record by <actor> of <paths>`), pid, host, and how long it has held the store.
Callers that pass `retries` keep that attempt budget.

`knowledge_search` after a write no longer rebuilds every BM25 posting list (#203).
Lists are built per looked-up term, so on a 910-page run store the search after a write fell from 556 ms to 55 ms (p50), and reads under concurrent writes from 1,221 ms to 221 ms, because the rebuild no longer stalls the coordination process.
The same fix ships for the Knowledge 20 line as 20.0.2.

## 22.0.0

Require Interface 5 and Eval 0.213 so packed consumers install one Interface copy alongside Core 0.12.
Knowledge 21 remains the release line for Interface 4 and Eval 0.212.
Verify transaction results in batches of eight and drain each batch before releasing directory handles. Preserve journal write order, hash and mode checks, and recovery behavior. The 1,000-event migration keeps its existing descriptor limit and deadline; subprocess failures now report child output. Storage formats are unchanged.

## 21.0.0

Require Interface 4 and Eval 0.212 so packed consumers install one Interface copy alongside Core 0.11.
Knowledge 20 remains the release line for Interface 3 and Eval 0.209 through 0.211.

**Breaking storage change:** version 21 replaces the legacy event array with immutable payload segments and bounded metadata buckets under `event-log/`. Older packages cannot read migrated roots and may report an empty event history. Do not downgrade in place.

Before upgrading an existing store, stop its readers and writers and take a backup. Read-only access to an unmigrated `events.json` remains supported; the first event write migrates and removes that array atomically. Do not run older writers against the migrated root. For rollback, keep the source quiescent and export the visible events and other authoritative content into a separate, fresh legacy root; preserve the migrated root as a backup. Follow the [event persistence and rollback instructions](docs/architecture.md#event-persistence), including the layout-specific export paths. No migration or rollback is performed by installing the package alone.

Event upserts no longer rewrite prior payload history. Repeated ids replace their visible values while retaining old payload segments; limited reads still scan event metadata before reading selected payloads. Automatic history compaction is not provided.

Expose `/search`, a pure lexical retrieval entry point for Worker/browser hosts over caller-authorized KnowledgePage records. Reuse the existing BM25/RRF ranking and optional prebuilt lexical index without loading filesystem, locks, or runtime modules. The planned 20.1.0 search release was not published; this entry point first ships in 21.0.0.

Add `HubVectorSearchProvider` for retrieval over Hub-connected Pinecone, Qdrant, and Weaviate databases. Queries use the host's Hub execution path, host-owned embeddings, and per-hit provenance.

## 20.0.1

Qualify Eval 0.210 and 0.211 for packed consumers and official GEPA/SkillOpt integration.
Retain Eval 0.209 and develop against 0.211.2, the first Eval release that prices `gpt-6-luna`.

## 20.0.0

Require Interface 3 and Eval 0.209, the first Eval release on Interface 3, so a consumer installs one Interface copy alongside Core 0.10.3.
Knowledge 19 remains the release for Interface 2 and Eval 0.201 through 0.208.
Remove the web research drivers, which no consumer imported, and the TCloud dependency only they used.
Knowledge no longer browses or calls models itself; supply research through `runKnowledgeResearchLoop` callbacks or `@tangle-network/agent-runtime`.
Removed: `runVerifiedResearchLoop`, `createWebResearchWorker`, `createVerifyingResearchDriver`, `createTangleRouterClient`, `RouterError`, `createAdaptiveResearchDriver`, `createCollectionResearchDriver`, `createResearchDrivingDriver`, `createPersistentResearchDrivingDriver`, `createClaimGroundingVerifier`, `createClaimDecorator`, the cited-claim helpers, the investment-thesis set, task, and material-facts metric, and their types.
`groundClaimInText`, claim ledgers, `TrackedClaim`, store formats, and every other public operation are unchanged.
The verified-research paper and its results remain as a historical record linked to the last commit with that code.
Remove the memory experiment, memory improvement, and benchmark-suite runners, which no consumer imported: `runAgentMemoryExperiment`, `runAgentMemoryLearningExperiment`, `runAgentMemoryImprovement`, `runKnowledgeBenchmarkSuite`, `runMemoryAdapterBenchmark`, the industry benchmark catalogs, qrels import, benchmark scoring, and their run-lease, cost, and comparison types.
Compare memory providers on product tasks with Agent Eval.
Memory adapters, branches, holdout, lifecycle bounds, play memory tools, and the `/benchmarks` in-memory and no-op adapters are unchanged.
Remove the `/sources` entry point and the unused authority adapters behind it (Cornell LII, IRS publications, state Secretary of State, polite HTTP fetch, HTML extraction), plus `detectChanges` and the freshness stores. No consumer imported them.
The source registry (`addSourceText`, `addSourcePath`, `loadSourceRegistry`), source adapters such as `textSourceAdapter`, and readiness freshness scoring are unchanged.
Remove unused root APIs: `optimizeKnowledgeBasePolicy`, `improveSelectedKnowledgeCandidate`, `buildKnowledgeRelationGraph` with its queries and schemas, `knowledgeCitationAuditFindings`, `planInvalidationPropagation`, `formatKnowledgeInvalidationProposal`, `calibrateRagAnswerJudge`, and `createRagAnswerQualityHook`.
`improveKnowledgeBase`, `buildKnowledgeGraph`, citation resolution and audit, the lint `cites-invalidated` warning, and RAG answer scoring are unchanged.

## 19.1.5

Publish the Eval 0.208 qualification. The play-memory tests gave their fixture Hindsight a 10 ms ingestion deadline on every path; on a loaded self-hosted runner a write that completes at once missed it and the 19.1.4 publish failed. Success paths now get 10 s; only the unresolved-path test keeps 10 ms.

## 19.1.4

Publish 19.1.3's Eval 0.208 qualification. The version-bump check no longer compares a tag push in CI against the `origin/main` a reused self-hosted workspace kept from an earlier job, which refused the 19.1.3 publish (`origin/main shares no history with HEAD`).

## 19.1.3

Qualify Eval 0.208 for packed consumers and official GEPA/SkillOpt integration, and develop against 0.208.2.
Eval 0.208.1 gives the optimizer bridge its interpreter's loader path, which a shared-library Python needs.

## 19.1.2

Make knowledge tools fast when many directors share one process and one store.
Same-process writers queue in arrival order in front of the cross-process file lock, and reads share that admission, so a same-process write never restarts a read and no writer polls with backoff.
Searches persist content-addressed visibility snapshots without the mutation lock and without moving the epoch.
Tool views re-read and re-hash only page files whose identity changed, concurrent calls share one refresh, and the stores of the current view stay cached regardless of size.
Transactions sync independent files concurrently and drop a repeated directory sync.
Every tool result reports `timing`: `viewMs`, `visibilityMs`, `lockWaitMs` and `lockHoldMs`.
A mutation started inside a read of the same store now fails instead of livelocking the read.
Tool names, inputs, receipts, snapshot bytes, transactions and storage formats are unchanged.

## 19.1.1

Qualify Eval 0.206 and 0.207 for packed consumers and official GEPA/SkillOpt integration.
Retain the supported Eval 0.201 through 0.205 minors and develop against 0.207.0.

## 19.1.0

Add explicit play memory tools with actor-attributed retrieval receipts and durable accepted-write checkpoint callbacks.
Add a Hindsight 0.10.2 adapter for asynchronous ingestion with stable operation IDs, complete scope isolation, bounded waits, and source-journal resume/fork semantics.
Add optional QMD search and source reads bound to immutable manifests, with pre-execution source admission and no implicit model-backed retrieval.

## 19.0.2

Reuse immutable page, lexical and visibility views for repeated knowledge tool reads.
Check filesystem generations under the existing mutation epoch guard, including direct Markdown edits, ancestors and shared roots.
Bound retained roots and source bytes; keep public and custom store reads mutable.
Verify retained visibility artifacts without advancing the content epoch for an unchanged read.
Preserve retrieval results, receipts, snapshot evidence and storage formats.

## 19.0.1

Allow Eval 0.204 and 0.205 alongside Knowledge after packed-package and official optimizer qualification.
Keep supported Eval 0.201 through 0.203 releases; develop against 0.205.1.
Require Interface 2.16 or later within v2, matching the Sandbox dependency.
Knowledge APIs, conditional writes, history, and storage contracts remain unchanged.

## 19.0.0

Knowledge tools require the digest from knowledge_read when updating an existing page.
Stale writes refuse the complete proposal under the shared mutation lock.
An identical retry preserves the completed write.
Write transactions retain the host actor and run identity, with unknown authors explicitly null.
Knowledge tools retain prior and new page bytes by default; applications can explicitly disable history.
Lower-level proposal writers can select the same conditional-write contract.

## 18.0.0 — 2026-09-29

Require Eval 0.201 through 0.203, Interface 2.15, and TCloud 0.8.
Require Node.js 22.12 to match TCloud's supported runtime.
Use Zod 4.6.5 with the Core 0.10 and Trace Contract 2 dependency cohort.
Knowledge 17 remains the release for older Eval contracts.
Run packed-package and official optimizer checks against every supported Eval minor.
Keep knowledge records, source formats, and public knowledge operations unchanged.

## 17.1.12 — 2026-09-28

Allow consumers to install public Eval 0.200 alongside Knowledge after packed-package checks. Keep the previously supported Eval 0.182 through 0.199 releases; the 0.200.1 development pin replaces 0.199.0.
Eval 0.201 is not admitted yet: it requires Core 0.10 and Zod 4.6.5, while the Sandbox release TCloud installs still requires Core 0.9 and Zod 4.5.4, so a consumer would hold two copies of each.
Build with tsdown 0.23 and pnpm 12. The exported symbols and their shapes are unchanged.

## 17.1.11 — 2026-09-28

Use published TCloud 0.6 for research chat and search.
Require Interface 2.13 to match the installed Sandbox dependency.
Keep the public `RouterError`, retry options, and injectable `RouterClient` contract.
Forward cancellation into HTTP and attribute cost from each response.
Pass run cancellation through default worker and verifier requests, including claim extraction.
Stop research after cancellation before fallback queries, source writes, or round events.
Set `usage().usd` to NaN if a successful response omits its cost receipt.
Reject search results without URLs and retain the caller-controlled reasoning timeout.

## 17.1.10 — 2026-09-27

Allow consumers to install public Eval 0.199 alongside Knowledge after packed-package checks. Keep the previously supported Eval 0.182 through 0.198 releases; the 0.199.0 development pin replaces 0.198.0.

## 17.1.9 — 2026-09-27

Allow consumers to install public Eval 0.198 alongside Knowledge after packed-package checks. Keep the previously supported Eval 0.182 through 0.197 releases; the 0.198.0 development pin replaces 0.197.0.

## 17.1.8 — 2026-09-26

Allow consumers to install public Eval 0.196 and 0.197 alongside Knowledge after packed-package checks. Keep the previously supported Eval 0.182 through 0.195 releases; the 0.197.0 development pin replaces 0.195.1.

## 17.1.7 — 2026-09-25

Allow consumers to install public Eval 0.194 and 0.195 alongside Knowledge after packed-package checks. Keep the previously supported Eval 0.182 through 0.193 releases; the 0.195.1 development pin replaces 0.193.2.

## 17.1.6 — 2026-09-25

Allow consumers to install public Eval 0.191 through 0.193 alongside Knowledge after packed-package and official optimizer checks. Keep the previously supported Eval 0.182 through 0.190 releases; the 0.193 development pin replaces 0.190.

## 17.1.5 — 2026-09-25

Allow consumers to install public Eval 0.190 alongside Knowledge after packed-package and official optimizer checks.
Keep the previously supported Eval 0.182 through 0.189 releases; the 0.190 development pin replaces 0.182.

## 17.1.4 — 2026-09-25

Allow consumers to install public Eval 0.188 and 0.189 alongside Knowledge after packed-package and official optimizer checks.
Keep the 0.182 development pin and the previously supported Eval 0.182 through 0.187 releases.

## 17.1.3 — 2026-09-24

Allow consumers to install public Eval 0.187 alongside Knowledge after packed-package and official optimizer checks.
Keep the 0.182 development pin and the previously supported Eval 0.182 through 0.186 releases.

## 17.1.2 — 2026-09-23

Allow consumers to install Eval 0.185 and 0.186 alongside Knowledge after packed-package and official optimizer checks.
Keep the existing 0.182 development pin and the previously supported 0.183 and 0.184 ranges.
Eval 0.186 adds the paired-promotion power exports that Runtime 0.256 develops against.

## 17.1.1 — 2026-09-22

Allow consumers to install Eval 0.184 alongside Knowledge after packed-package and official optimizer checks.
Keep the existing 0.182 development pin and the previously supported 0.183 range.

## 17.1.0

- Preserve document identity through reciprocal-rank fusion; same-id pages from different origins can no longer replace matching bytes.
- Build run-scoped citation handles and graph edges through the existing citation resolver. Unique ids remain unchanged; ambiguous origins are explicit and every returned handle resolves to the page actually ranked.
- Expose existing invalidation, tag and kind filters to `knowledge_search` without changing its defaults, write intake, or access scope.
- Share one typed reciprocal-rank fusion implementation between document ranking and the unchanged public string-key helper.


## 17.0.3 — 2026-09-20

Allow consumers to install Eval 0.182 or 0.183 alongside Knowledge.
Run packed-package and official optimizer checks against both releases.
The development dependency remains 0.182.0.

## 17.0.2 — 2026-09-16

`knowledge_record` documents the complete FILE block grammar and rejects malformed, unsafe, or empty proposals before writing.
The parser no longer absorbs a later page into an unterminated earlier block.
Delimiters inside code fences remain page content.
Direct `applyKnowledgeWriteBlocks` callers retain the explicit partial-result contract and must inspect `written` and `warnings`.

## 17.0.1 — 2026-09-15

Requires Eval `>=0.182.0 <0.183.0` and tests against 0.182.0.
This keeps Knowledge on the current supervisor-run and evaluation contracts without installing an older Eval copy.

## 17.0.0 — 2026-09-14

Requires Eval `>=0.181.0 <0.182.0` and uses its explicit held-out release decision type.
Memory activation checks the deciding safety interval and refuses insufficient or indeterminate evidence.
RAG promotion also requires Eval's complete final decision; a positive diagnostic bound cannot override an inconclusive result.
Source-unit mappings are captured before execution and bound to resume identity; repetitions retain their measured coverage.
Retrieval, RAG, and KB-policy optimization inherit Eval's optional source-unit claims and durable final-evidence controls.
Long finite run lineages remain readable; callers can set `maxAncestors` when they need a bound.

## 16.0.1 — 2026-09-12

Run-scoped promotion verifies and freezes source pages, including cited support, before writing the shared store.
A source with changed parsed identity after the visibility snapshot produces a `path-conflict` refusal instead of copying uninspected content under an outdated digest.

## 16.0.0 — 2026-09-09

Completed Knowledge write transactions may opt into durable before/after history with `retainHistory: true`.
The archive reuses the existing transaction manifest and snapshots, moves atomically under `.agent-knowledge/history/<transactionId>`, and is safe to finish again after a lost acknowledgement.
The default remains unchanged; retained history has no automatic garbage collection.

## 15.0.3 — 2026-09-09

The Eval peer range admits 0.180 while retaining support for 0.174 through 0.179.
The development pin and packed-consumer checks use Eval 0.180.0.

## 15.0.2 — 2026-09-08

The Eval peer range admits 0.179 while retaining support for 0.174 through 0.178.
Development and default package verification use Eval 0.179; the compatibility check retains the 0.174 floor.

## 15.0.1 — 2026-09-08

The Eval peer range admits 0.177 and 0.178 while retaining support for 0.174 through 0.176.
Development and default package verification use Eval 0.178; the package compatibility check also covers the 0.174 floor.

## 15.0.0 — 2026-09-07

KB improvement can declare a pages directory and include canonical claim ledgers and research events in candidate state.
Snapshots, hashes, resume, selected changes, promotion, and restoration use the same declared scope.
`normalizeKnowledgeStateScope` lets consumers carry the canonical scope without duplicating its defaults or validation.
Existing calls retain the default page, raw-source, and source-registry scope.
Configured tool receipt capture now persists exact visibility artifacts in the run store before recording receipts.
The Eval peer range also admits 0.176 for complete optimization history and final measurement receipts.
The major version follows the package gate for changed exported contract shapes.

## 14.0.3 — 2026-09-07

The Eval peer range admits both 0.174 and 0.175, restoring compatibility with Eval 0.174 consumers.
Runtime integration examples use the maintained package root import.

## 14.0.2 — 2026-09-07

### Changed

- Requires Eval `>=0.175.0 <0.176.0`.
Eval 0.175.0 reads Runtime's `result.json` and `failure.json` as a run's terminal record; Knowledge's own behavior is unchanged.

## 14.0.1 — 2026-09-07

### Fixed

- `gradeFor` no longer refutes a claim whose promised observation is in the output because the check exited nonzero.
A refusal control that exits nonzero and prints the refusal it promised now grades `verified`.
An unreached-input signature in the output still grades `unrunnable`, and an expectation that itself names a signature keeps the existing rule.

## 14.0.0 — 2026-09-05

### Changed

- `ResearchDriver` gains optional `isComplete()`.
The research loop requires this result and storage readiness before it reports ready.
An unfinished driver receives steering rounds even when storage requirements pass.
Drivers without this method retain their storage readiness behavior.
The exported interface shape requires a major release under the package compatibility check.
- Requires `agent-eval` `>=0.174.0 <0.175.0` and tests against `0.174.0`.
This cohort uses Eval's corrected complete-method result and cost accounting contracts.
- Default knowledge evaluator version `2` averages only measured dimensions.
It omits `answer_quality` without answer evaluation, `promotion_decision` without a decision, and `blocking_readiness` without blocking requirements.
Consumers must handle absent dimension keys and compare scores using their evaluator version.
Structural-only results state that no task outcome evaluation occurred.
`candidate-ready` still leaves the candidate detached from the live knowledge base.

### Fixed

- Knowledge diagnosis runs before acquisition and updates.
One lifecycle carries findings, acquisition, and update results into final answer checks and the promotion decision.
Diagnosis alone does not consume final evaluation cases.
Disabling a required phase fails before candidate work starts.
Final measurement still uses frozen candidate bytes and cannot feed another adaptive update.

## 13.0.1 — 2026-09-01

### Changed

- The `agent-eval` peer moves to `>=0.173.0 <0.174.0` and the development dependency to 0.173.0, so a consumer on eval 0.173.x installs one coherent cohort.
No code change; the suite runs against 0.173.0.

## 13.0.0 — 2026-09-01

### Changed

- `verifyGradeableEvidence` runs a claim's check through agent-eval's `runBoundedProcess` instead of this package's own `execFile` wrapper.
The private wrapper spawned the check in the GRADER's process group, so a deadline killed the shell alone.
A check that starts its real work in the background — `solver & wait` — left that work running, holding the stdout and stderr pipes open, and the grader observed no result either.
Three solver processes outlived their grading parent by five days, and a grading loop hung twice on the same cause, for 8 hours and for 1.9 hours.
The shared runner gives the check its own process group and kills the group, so a deadline reaches the whole tree.
- The check body reaches bash as an argument vector and never as shell text, so no quoting stands between an author's check and the interpreter that reads it.
This needed `args` on `runBoundedProcess`, added in agent-eval 0.172.1.
- Grading is unchanged for a check that runs and finishes.
A deadline now reports exit status 124, this package's own `DEADLINE_EXIT_CODE`, where the old wrapper reported 127.

### Fixed

- A `bash -n` parse that the executor stopped is no longer reported as a check that does not parse.
`verifyGradeableEvidence` raised `UncheckableClaimError` on any non-zero status from the parse pass, so a parse killed at its deadline, or by the caller's own signal, blamed the author for a command bash never finished reading.
Measured on the pinned runner: a signal already aborted at call time produced "the recorded check does not parse under bash".
A stopped parse now grades `unrunnable` and raises nothing; a parse that really ran and failed still raises, because a command that cannot run anywhere is a record-time defect the author must fix.

### Added

- `CheckExecution` gains `killedBySignal` and `outputTruncated`, and `gradeFor` grades both `unrunnable` before it reads the exit status.
**This is why the release is a major.** Reading a `CheckExecution` needs no change, because both fields are optional. Producing one does: an executor that kills a check on a caller's signal, or that stops keeping the check's output, must now say so, or `gradeFor` will grade a fragment as if it were the whole reading. Every executor in this package is updated; a consumer with its own executor sets the two fields.
Neither is an observation of the claim: the first says the caller withdrew the run, the second says the executor stopped keeping the output before the check stopped printing, so the comparison would answer about a fragment.
`UNRUNNABLE_SIGNATURES` stays what it was calibrated for — reading a failure out of what the CHECK printed — and no longer has to recognise the executor's own conditions from the words an error object happened to use.
The old `execFile` wrapper reported both as `Error` text appended to stderr, which is why the signature list carried `AbortError` and `ERR_CHILD_PROCESS_STDIO_MAXBUFFER`; an executor that caused a condition now states it.

## 12.0.2 — 2026-09-01

### Changed

- The `agent-eval` peer moves to `>=0.172.1 <0.173.0`, so a consumer installs one coherent cohort on eval 0.172.x.
No code change; the development dependency moves to 0.172.1 and the suite runs against it.

## 12.0.1 — 2026-09-01

### Fixed

- `parseFrontmatter` no longer strips a lone leading or trailing quote from a bare scalar, so a value that legitimately ends in a quote keeps its last character.
The old rule treated the two quote sides independently; a bare scalar ending in `'` lost its final byte on read.
Measured on the discovery-lab corpus before the fix: 1,378 of 3,655 shared pages and 290 of 979 run-scoped pages carried a value truncated this way, 1,376 of them `check` commands left with an unterminated shell quote that graded unrunnable.
The writer already refused to emit that shape; the parser now round-trips it.

## 12.0.0 — 2026-09-01

### Fixed

- A check whose output says it never reached its input is graded `unrunnable` whatever its exit status.
The signature list was consulted only after a nonzero exit.
A shell pipeline exits with the status of its last stage, so `sha256sum <missing path> | cut -d' ' -f1` prints "No such file or directory" and exits 0, and `gradeFor` then compared that error text to the expectation and returned `contradicted` — a refutation of research that was never run.
Swept over 272 grade files, 29 of 61 recorded refutations were this shape: 7 a malformed check body, 7 a shell that could not parse the check, 6 a solver that could not open its problem file, 5 `Permission denied`, 4 `cannot create directory`.
The list now also matches case-insensitively, because a tool that prints its own diagnostic chooses its own case, and it covers `Permission denied`, `EACCES`, `cannot create directory`, `cannot open`, `SyntaxError` and the two bash parse errors.
- The list only ever downgrades `contradicted` to `unrunnable`, so it can turn a measurement that did not happen into an honest "not measured" and can never turn a real failure into a pass.
It consults the expectation first: a claim that predicted the error is genuinely contradicted when the error does not appear, so an expectation naming a signature switches the guard off for that claim.
- A check killed at its deadline is graded `unrunnable`, not `contradicted`.
A deadline is a budget, not a verdict, and the rule fires before the expectation is compared, so a slow solver that printed nothing is no longer recorded as refuted.
- A passing check is no longer refused for naming several values at once.
`expectationRefusalNote` returned `uncheckable` when the expectation carried three or more `key=value` tokens, after the check had exited 0 and immediately above the comparison that would have passed.
The rule inverted its own intent: `expect: OK` is one token and is satisfied by any output containing those two letters, while `GRID OK cells=8 WIN=1 PARETO=6` needs four independent numbers to coincide before it can pass falsely.
Measured, 173 of 1,001 claims carrying an expectation at rung 4 or above — 17.3% — were discarded this way after their check exited 0, including one whose output matched its expectation byte for byte.
Multiline expectations are still refused, because the comparison is one contiguous substring.

### Added

- `gradeFor` and `assertGradeableEvidence` refuse a check whose text contains its own expected value.
Such a check prints a value the claim's subject never had to produce, so the comparison tests the author's typing rather than the artifact.
The test is the whole trimmed expectation appearing verbatim in the command, which is narrow on purpose: it costs an author a rewrite of the command, and it catches the shape `isConstantEmitter` cannot, where a real command's arguments already spell the answer.
- `gradeClaims(claims)` grades one pass and flags the repeats inside it, with `claimCheckKey` for a grader that keeps its own map.
`gradeFor` judges one claim and cannot see a second claim carrying the same check, so a run that recorded one verification under several titles reported as several independent verifications.
A later claim sharing check, expectation, normalized title and verdict now carries `duplicateOf` naming the first.
The verdict and the count do not change: the flag is for a reader deciding how much evidence a run really produced.
Only a full match is a duplicate, so one check shared by claims that say different things is one instrument used several times.
- `DEADLINE_EXIT_CODE` and `CheckExecution.timedOut`, the two ways an executor reports a deadline kill.
A grader that knows it killed the process sets `timedOut`; a grader holding only an exit status reports 124, which is `timeout(1)`'s status.
`verifyGradeableEvidence` now sets `timedOut` when its own budget killed the check, so the deadline rule fires on this package's own execution path rather than only on a caller's.
A killed process reports no exit status of its own, so it read as 127 and was compared to the expectation like any other failure.
- `isKnowledgeMutationHeld(root)` and `runInKnowledgeMutationScope(root, hold, body)`, with the `KnowledgeMutationHold` type.
`withKnowledgeMutation` is reentrant per async context, but the `AsyncLocalStorage` behind that was module-private, so a consumer holding the store lock through its own wrapper could not enter or observe the scope and calling any lock-taking function from this package inside its wrapper self-blocked against a lock it already held.
The scope is now joinable: inside `runInKnowledgeMutationScope` every lock-taking function in this package sees the root as held and runs inline.
The caller owns acquiring and releasing its lock and supplies the hold, which is asked `assertOwned()` at the same points a lock this package acquired is asked, so an externally held lock carries the same guarantee and not a weaker one.
- `KnowledgeMutationOptions.staleMs` documents what the window costs.
The holder heartbeats at a third of it, so the window also bounds how long a crashed holder wedges every other writer.
The 15-minute default is sized for a knowledge-improvement run that holds the lock across agent turns; measured holds are 9 ms for one page, 586 ms for a 50-page batch, and about 390 ms for the longest promotion in the largest store.

### Changed

- **This is a major bump because two exported shapes moved.**
`CheckExecution` gains optional `timedOut` and `ClaimGrade` gains optional `duplicateOf`.
Both are optional, so a consumer that constructs neither field compiles unchanged, and a consumer that switches exhaustively over `ClaimGrade`'s fields does not.
- **A claim whose check contains its expected value is now refused where it was recorded before.**
`assertGradeableEvidence` throws `UncheckableClaimError` for it, and `gradeFor` returns `uncheckable`.
Record time and grade time read one detector and one set of notes, so a shape the recorder admits is never one the grader refuses.

## 11.0.0 — 2026-08-31

### Changed

- Require Agent Eval 0.171.0 and Agent Interface 2.0.0 across every public knowledge contract.
  Consumers now resolve one canonical profile, candidate, and tool-definition type.
- Pin Zod 4.5.4 to match Interface 2 and keep one schema implementation in the dependency cohort.
- Refresh direct dependencies to their latest releases.

## 10.8.0 — 2026-08-22

### Fixed

- A knowledge root that canonicalizes to a different path than the caller holds now opens its file transactions instead of failing with `knowledge transaction directory escaped its root`.
`withTransactionRoot` compared the transaction root against the knowledge root with `resolve` on both sides.
`resolve` is lexical and cannot read a symbolic link, while the transaction root arrives already canonical from `withSafeDirectory`, so the two described one directory with two strings and the containment test rejected a directory that was inside the root.
On macOS this happened on every run that placed a knowledge base under `os.tmpdir()`, because `/var/folders/...` is a link to `/private/var/folders/...`.
It also happened on any platform when a caller passed a root reached through a symbolic link.
- `loadRunState` and `assertStateIdentity` compared a persisted root against a supplied root the same way, and reported a mismatch between two spellings of one directory.

### Added

- `relativeWithinRoot(root, candidate)`, `canonicalRelativeWithinRoot(root, candidate)`, and `canonicalPathsEqual(left, right)`.
`src/durable-fs.ts` now owns every comparison between two filesystem paths.
`canonicalRelativeWithinRoot` and `canonicalPathsEqual` canonicalize both sides first, and neither path has to exist: the deepest existing ancestor is canonicalized and the remaining segments are appended, so a directory that is about to be created is measured against the same root as one that already is.
Canonicalizing both sides also tightens the boundary, because a candidate that leaves the root through a symbolic link is rejected where a lexical comparison admits it.
- `pnpm run check:path-containment`, which fails a path comparison written inline instead of through those owners.
It runs inside `verify:package`, so both workflows enforce it.
A lexical comparison looks correct on Linux, where `/tmp` is a real directory and the two forms coincide, so this class of defect cannot be caught by running the suite on the machine that gates the merge.

## 10.7.1 — 2026-08-22

### Changed

- Accept Eval `>=0.170.0 <0.171.0`, replacing Eval `>=0.163.2 <0.164.0`, and Interface `^1.6.0`, replacing Interface `^1.4.0`.
The old Eval range admitted exactly one published version while Eval `latest` was 0.170.0, so a consumer installing the cohort got an unmet peer on this package and could not complete the install.
- **A consumer must move Eval and Interface with this package.**
Interface moves because Eval 0.170.0 depends on agent-core 0.9.5, which requires Interface `^1.5.0`.
Interface 1.4.0 leaves a second physical copy of the contract package in the tree, and one contract package must resolve to one copy.
Move Eval to 0.170.x and Interface to 1.6.x in the same change.
- The new Eval ceiling is measured, not assumed.
This package imports 79 distinct symbols from Eval across five entry points: `.` (37), `/campaign` (35), `/rl` (4), `/experiment` (2), and `/analyst` (1), plus one dynamic `import()` of `/campaign`.
A compiler probe over every symbol gives the same result against 0.163.2 and against 0.170.0: 78 resolve, and `JsonValue` resolves in neither, because two test files import it from `/campaign` where it has never been exported.
Eval 0.170.0 removes six `/analyst` exports, which are `createJudgeAdapter`, `createRunCriticAdapter`, `createVerifierAdapter`, and their three option types.
This package imports none of the six.
All 15 symbols this package imports from Interface resolve at 1.6.0 exactly as they do at 1.4.0.
- A pre-1.0 dependency earns a single-minor range, so `<0.171.0` is the boundary the evidence covers.
An Eval minor above 0.170.x must be verified before the range admits it.

## 10.7.0 — 2026-08-21

### Added

- `createKnowledgeControlLoopAdapter` now returns `stopPolicies.stateFingerprint`. `observe` hands the caller's `AbortSignal` to `act` through the loop state, and Eval's control runtime fingerprints that state with RFC 8785 canonical JSON, which refuses a class instance. Eval's contract names this exact case: a caller whose state is not plain JSON supplies its own fingerprint. The adapter fingerprints the observable knowledge and leaves the signal out, so a caller spreading `...adapter` needs to know none of this.

### Fixed

- Nothing this package writes encodes an absent optional as `undefined` any more. `createKnowledgeEvent` (`actor`, `target`, `metadata`), the research-loop step (`notes`, `applied`, `readiness`, `metadata`), its event metadata (`written`), and readiness requirement metadata (`validUntil`, `lastVerifiedAt`) all omit the key instead. A key present with no value and an absent key are the same JSON, so the canonical encoder refuses to guess between them — and every control-loop run through `createKnowledgeControlLoopAdapter` aborted at step 0 because of it. `createKnowledgeEvent` is the single owner of every event this package emits, so the fix there covers all of them.

### Changed

- Accept Eval `>=0.163.2 <0.164.0` and Interface `^1.4.0`, replacing Eval `>=0.149.0 <0.150.0` and Interface `^1.1.0`. Eval 0.150.0 through 0.163.2 removed the paid model transports, deleted 86 unused exports, and changed the raw-finding codec, the GEPA bridge output, and the GEPA engine seed; this package builds and tests against 0.163.2, so the peer range now states that.
- **A consumer must move Eval and Interface with this package.** Installing 10.7.0 beside Eval 0.149.x is an unmet peer, not a warning to ignore: the GEPA bridge output shape differs between the two. Move Eval to 0.163.2 and Interface to 1.4.0 in the same change.

## 10.6.0 — 2026-08-21

### Added

- Add `createKnowledgeTools({ stores, runId, retrieverVersion, ... })`, returning provider-neutral `ToolDefinition[]` for `knowledge_search`, `knowledge_read`, `knowledge_record`, and `knowledge_resolve`. This package owns every handler; a runtime transports the definitions and the calls and runs no knowledge loop. `knowledge_search` mints a retrieval receipt on every call and hands it to the optional `recordRetrieval` sink, so retrieval is recorded rather than claimed. `knowledge_record` applies the write intake gate. `knowledge_read` reports an id visible at two origins as `ambiguous` with both candidates and never chooses one.
- Add `createKnowledgeRetrievalDisposition` and `verifyKnowledgeRetrievalDisposition`, the record for a retrieval that influenced nothing. A use receipt requires a selected rank, so a retrieval with no use previously left no record at all and "no evidence of use" was indistinguishable from "evidence of no use". The disposition binds to one `retrievalReceiptDigest`, carries `relation: 'irrelevant' | 'no-use'`, and has no rank.

## 10.5.0 — 2026-08-21

### Added

- Add `promoteRunScopedPages(stores, runId, { pageIds, sharedRoot, actor, reason })`, the only path from run scope into the curated shared store. It carries the closure of the run-local pages a promoted page cites, each keeping its own evidence fields exactly as written, and refuses the promotion when any citation would not resolve in the target — including one qualified with `here::` or `inherited:`, whose scope does not exist in shared. Pages travel as the bytes their store holds, so a promoted page has one digest in both scopes.
- Every promotion writes a record at `<shared>/.agent-knowledge/promotions/<digest>.json` naming the source run, each page digest, which pages were requested and which were carried support, the actor, the reason, and the time. The record is content-addressed, so re-running one promotion writes the same bytes at the same path. Read it back with `loadKnowledgePromotionRecord(sharedRoot, digest)`.
- Add `RunScopedStores.storePath(runId)`. Promotion carries a page unchanged, which needs the store root a chain read hides.

## 10.4.0 — 2026-08-21

### Added

- Add `buildKnowledgeBrief(visiblePages, question, options)`. It ranks the knowledge one question can see, renders a deterministic `- [id] title — snippet` line per page, and returns `results` in exactly the shape `createKnowledgeRetrievalReceipt` takes, so a retrieval is recorded rather than claimed. It is pure: no clock, no filesystem, no network. `excludeInvalidated` defaults to `true`, the opposite of `searchKnowledge`, because a brief offers every page it names with an id ready to cite.
- The brief also returns `retrieverId` and `retrieverConfigDigest`, the retriever identity a receipt needs, so a caller declares only the running package version.
- Add `searchKnowledgePages(pages, query, options)`, the ranking over a page set that is not a built index, such as the chain a run can see. `searchKnowledge(index, ...)` is now this function over `index.pages`, so the two entry points cannot drift.

## 10.3.0 — 2026-08-21

### Added

- Add `planInvalidationPropagation(visiblePages)` and `formatKnowledgeInvalidationProposal(plan)`. Every page authored in the target store that cites a page carrying an `invalidation` is stamped with `citesInvalidated: [ids]`; a citation whose target was revalidated has the stamp removed. The plan is a diff, so a second pass over an already stamped store produces no mutation. Only `here` pages are stamped, because a run does not write the stores it inherits or shares.
- Add the `cites-invalidated` lint finding, a warning naming every live citation from a page into a page its own evidence refuted.
- Add `SearchKnowledgeOptions.excludeInvalidated`, which drops refuted pages from a result set. It defaults to `false`, so what search returns does not change for an existing caller.
- Add `originatedPages(pages, origin?)`, which presents plain pages as a visibility chain of one origin, so citation resolution, the write intake gate, and invalidation propagation take one page shape whether or not the caller runs run-scoped stores.

## 10.2.0 — 2026-08-21

### Added

- Add `assertKnowledgeWriteIntake(candidates, { visiblePages, nearDuplicates?, citations? })`, a write-time gate that refuses a page which restates visible knowledge without relating itself to it, and a page whose citation resolves to no visible page. A duplicate is cleared by citing the matched page, naming it in `contradicts`, or reusing its id so the write updates it. The candidates are part of the corpus both checks see, so a batch may cite a page it writes in the same call.
- Add the `intake` option to `applyKnowledgeWriteBlocks` and `applyKnowledgeWriteBlocksFile`, and `--intake` / `--intake-threshold` to `agent-knowledge apply-write-blocks`. The gate runs inside the write lock and refuses the whole proposal, so a refused write leaves nothing on disk.
- Add `knowledgePageFromMarkdown(path, content, pagesDirectory?)` and `isKnowledgePagePath(path)`. The reader and the intake gate build pages through this one constructor, so a gate judges exactly what the store loads back.

## 10.1.0 — 2026-08-21

### Changed

- `searchKnowledge` ranks its lexical list with Okapi BM25 instead of the hand-weighted substring scorer. A term that occurs in most pages is discounted by inverse document frequency, term frequency saturates, and a long page no longer outranks a short one by repetition. An exact title or path match, a title that contains the query, and a body that contains the query stay ahead of a bag-of-words match, so exact lookups keep their order. The hit shape, `normalizedScore`, `snippet`, `reasons`, the reciprocal-rank fusion with the link graph, and the path tie-break are unchanged. There is no option to select the previous scorer.
- The retrieval-eval retriever, the CLI `search` command, and `FileSystemSearchProvider` inherit the new ranking. The provider builds one lexical index per page index and drops both together on `refresh` or `invalidate()`.

### Added

- Add `buildKnowledgeLexicalIndex(pages, { tokenize, fieldBoosts })` and `scoreBm25(index, tokens, { k1, b })` in `src/lexical-index.ts`: a pure inverted index with field-boosted term frequencies, document lengths, average document length, and document count. No dependency and no native module, so the package stays importable at the edge.
- Add `tokenizeText`, the token stream that indexing and querying share; `tokenizeQuery` is its distinct-token form and moves to the same module, so one tokenizer serves both sides and the vocabularies cannot drift.
- Add `KNOWLEDGE_SEARCH_RETRIEVER_ID` (`bm25-rrf-v1`), the retriever identity to declare in a retrieval receipt minted from `searchKnowledge` results.
- `SearchKnowledgeOptions.lexicalIndex` accepts an index built from exactly the searched pages, for a caller that queries one page index repeatedly. A mismatched index is refused.

## 10.0.0 — 2026-08-20

### Breaking Changes

- **A retrieval receipt now references the visibility snapshot instead of embedding it.** `KnowledgeRetrievalReceipt.visibility` becomes `KnowledgeVisibilityRef { snapshotDigest, pageCount, artifact?: { uri, digest, byteLength } }`, and `KNOWLEDGE_USE_RECEIPT_SCHEMA_VERSION` becomes `2.0.0`. Every verifier refuses a `1.0.0` record, which has no reader. A receipt is now bounded by its results rather than by the visible page count.
- **`createKnowledgeRetrievalReceipt` takes `visibility: KnowledgeVisibilitySnapshot` instead of `visiblePages`.** Create the snapshot once with `createKnowledgeVisibilitySnapshot` and reuse it for every retrieval over that view. Results still join against the snapshot entries, so a result absent from the view is refused as before. Repeated retrievals over one snapshot no longer re-serialize or re-hash the page inventory.
- **The verification claim is split, so a check cannot overstate what it proved.** `verifyKnowledgeRetrievalReceipt(receipt)` proves receipt shape, canonical digest, rank continuity, finite scores, and a well-formed reference, and makes no result-to-snapshot claim. `assertKnowledgeRetrievalMatchesVisibility(receipt, snapshot | visiblePages)` recomputes the snapshot digest and page count and joins every returned result.

### Added

- Add `assertKnowledgeRetrievalMatchesVisibilityArtifact(receipt, loadArtifact)`, which loads the referenced snapshot artifact, checks its stored-byte digest and byte length, decodes and verifies the snapshot, and then proves the same join. A snapshot that cannot be obtained raises `KnowledgeVisibilityUnavailableError` with an explicit reason; it is never treated as an empty snapshot.
- Add `verifyKnowledgeVisibilitySnapshot`, `encodeKnowledgeVisibilitySnapshot`, `decodeKnowledgeVisibilitySnapshot`, and `knowledgeVisibilityArtifactRef({ uri, bytes })` so an adapter persists and reloads a snapshot without inventing its serialization.

## 9.0.0 — 2026-08-20

### Breaking Changes

- Rename `LoadKnowledgePagesOptions` to `KnowledgePagesOptions`. The same `{ pagesDirectory }` option now drives the write path as well as the reader, so the `Load` name no longer described it. Replace the type name; the option field is unchanged.

**What to do:** import `KnowledgePagesOptions` where `LoadKnowledgePagesOptions` was imported. No runtime behavior changes for a caller that names no directory.

### Added

- `applyKnowledgeWriteBlocks(root, text, { pagesDirectory })` and `applyKnowledgeWriteBlocksFile` accept the pages directory the reader accepts. The parser allows only `FILE` blocks under `<pagesDirectory>/`, and the file transaction enforces the same bound, so a store laid out as `kb/pages/<line>/` can use the safe-write protocol.
- `buildKnowledgeIndex`, `writeKnowledgeIndex`, `FileSystemSearchProviderOptions`, and `RunScopedStoresOptions` take `pagesDirectory`, so the custom directory is indexed, searched, and read through the lineage chain. The CLI takes `--pages-dir <dir>` on `apply-write-blocks`, `index`, `search`, and every other index-reading command.
- `normalizePagesDirectory` and `DEFAULT_PAGES_DIRECTORY` are exported. The normalizer refuses `..`, `.` and empty segments, absolute paths, drive letters, control characters, and the package-owned `.agent-knowledge` and `raw` trees, because the value is a write allowlist prefix as well as a read location.
- A knowledge file transaction journals the pages directory it was prepared under (`pagesDirectory`, absent for the default), so recovery and replay enforce the same allowlist as the prepare step. The default journal is byte-identical to before.

## 8.1.0 — 2026-08-20

### Added

- Add `buildKnowledgeRelationGraph({ nodes, relations })`, which builds a labeled multi-edge graph from `KnowledgeRelation[]` and caller-declared nodes with a `kind`, `label`, and `metadata`. The graph keeps one edge per `(sourceId, targetId, predicate)`; a repeated triple is accepted only when it is byte-identical, and an endpoint outside the declared nodes is refused.
- Add `neighbors`, `walk`, and `isReachable` over that graph, filtered by predicate and direction (`out`, `in`, `both`), with a cycle-safe breadth-first walk.
- Add `KnowledgeRelationSchema`, `KnowledgeRelationNodeSchema`, and `KnowledgeRelationGraphSchema`, with an explicit `metadata` field so a persisted graph round-trips. `KnowledgeBaseCandidateSchema` uses the same relation schema.
- Add `knowledgePageRelations(pages)`, the labeled page relations (`wikilink`, `citation`, `shared-source`, `contradicts`) that `buildKnowledgeGraph` now collapses into its weighted edges; the collapsed graph bytes are unchanged.

## 8.0.10 — 2026-08-19

### Changed

- Require Eval `0.149.0`, so the peer range becomes `>=0.149.0 <0.150.0`.
  Eval 0.149.0 preserves every published entry point and declaration used by this package.
  The previous window rejected the current Eval release because Eval is pre-1.0 and npm locks a 0.x range to its minor.

## 8.0.9 — 2026-08-18

### Changed

- Require Eval `0.148.0`, so the peer range becomes `>=0.148.0 <0.149.0`. Eval 0.148.0 adds the evidence-receipt surface on `/experiment` and the search-history surface on `/campaign`, and removes no export this package consumes. The previous window stopped at 0.148.0 because Eval is pre-1.0, and npm locks a 0.x range to its minor. That window refused an additive release, and every consumer that adopts Eval 0.148.0 was blocked behind this declaration.
- Require Interface `1.1.0`, so the peer range becomes `^1.1.0`. Eval 0.148.0 depends on Interface `^1.1.0`, and the cohort holds one installed copy, so the floor moves with it.

### Added

- Add content-addressed knowledge visibility, retrieval, and downstream-use receipts. Retrieval receipts bind the exact ordered current/ancestor/shared page snapshot, query, retriever configuration, ranked results, actor/profile/execution identities, and Eval evidence references. Use receipts bind one returned rank to a decision, artifact, experiment, candidate, message, or other consumer with an explicit `supports`, `contradicts`, `extends`, `rederives`, or `background` relation. Verification fails on changed page bytes, visibility, query, rank, consumer, relation, or retrieval identity; the receipts provide provenance without claiming correctness, novelty, or causal lift.

## 8.0.6 — 2026-08-16

### Changed

- Require Eval `0.146.0`, so the peer range becomes `>=0.146.0 <0.147.0`. Eval 0.146.0 adds the `multishot/golden` subpath and removes no export: measured against 0.145.21, the published type surface loses no entry point, no top-level export, and no interface member. The previous window stopped at 0.146.0 because Eval is pre-1.0, and npm locks a 0.x range to its minor. That window refused an additive release, and every consumer that needs `multishot/golden` was blocked behind this declaration.

## 8.0.5 — 2026-08-16

### Changed

- Declare the Interface peer as `^1.0.0` instead of the one-generation window `>=0.56.0 <0.57.0`. Interface 1.0.0 publishes the surface of 0.56.0 unchanged and states a compatibility promise: a minor is additive, a patch is a fix, and only a major removes or narrows. A later additive minor now needs no release here.
- Require Eval `0.145.21`, the release that declares the Interface caret range.
- `scripts/verify-package.mjs` compares a cohort dependency by admission, not by string equality. A caret range and the single version it resolves to are different strings, so the old check refused the declaration it should accept. The one-installed-copy assertion it guards is unchanged.

## 8.0.4 — 2026-08-16

### Changed

- Require Interface `0.56.0` and Eval `0.145.18` as one compatible contract cohort.

## 8.0.3 — 2026-08-16

### Changed

- Require Interface `0.55.0` and Eval `0.145.17` as one compatible contract cohort.

## 8.0.2 — 2026-08-16

### Changed

- Require Eval `0.145.16` and Interface `0.54.0` as one compatible contract cohort.

## 8.0.1 — 2026-08-15

### Changed

- Require Eval `0.145.14` and Interface `0.53.0` as one compatible contract cohort.

## 8.0.0 — 2026-08-15

### Breaking Changes

- **`assertGradeableEvidence` now throws for the two shapes `verdictFor` refuses.** At rung 4 and
  above it used to require only that some check exists. It now also throws `UncheckableClaimError`
  for a check recorded without an `expect` value, and for a constant-emitter check. Recording is
  the boundary where these shapes are still cheap to fix; by grading, the ungradeable claim has
  already circulated as verified. This change needs a major release.
- Both boundaries use one detector and one set of messages, so record time refuses exactly what
  grade time grades `uncheckable`, in the same order and in the same words. A constant emitter
  keeps its narrow definition: the whole command is `true` or `:`, or the whole command is one
  `echo` or `printf` whose arguments hold no command substitution, no pipe, no command separator,
  no redirection from a file, and no variable reference.
- `UncheckableClaimError` takes a second `note` argument and carries `rung` and `note` as readable
  fields. The note names the refused shape and the value the check must print, so an author reads
  one message wherever the claim is stopped.
- Behaviour below rung 4 does not change. A check that reads a value, such as
  `echo "n=$(grep -c x out.txt)"`, is still recordable at every rung.

**What to do:** a rung 4 or 5 claim must record a command that reads the artifact the claim is
about, plus the `expect` value that command prints. A claim that cannot carry one is a rung 3
claim, and recording it at rung 3 is accepted unchanged.

## 7.2.7 — 2026-08-15

### Changed

- **`verdictFor` refuses a check that cannot fail.** At rung 4 and above, two evidence shapes that
  used to grade `verified` now grade `uncheckable`: a check recorded without an `expect` value, and
  a constant-emitter check. An exit code alone does not reproduce a value, and a command that
  prints its own expectation cannot refute the claim it is attached to.
- A constant emitter is defined narrowly and mechanically: the whole command is `true` or `:`, or
  the whole command is one `echo` or `printf` whose arguments hold no command substitution, no
  pipe, no command separator, no redirection from a file, and no variable reference. A check that
  reads a value, such as `echo "n=$(grep -c x out.txt)"`, still verifies.
- Behaviour below rung 4 does not change. An execution that decided the claim still outranks these
  refusals: a missing input stays `unrunnable`, and a nonzero exit stays `contradicted`.

### Added

- `gradeFor(evidence, execution)` returns `{ verdict, note }`. The note names the refused shape and
  tells the author what to record. `verdictFor` keeps its signature and returns the verdict alone.

## 7.2.6

### Changed

- Require Eval `0.145.11` and Interface `0.52.0` as the current shared contract cohort.
- Bump the exact Eval and Interface development pins to `0.145.11` and `0.52.0`.
- Packed-consumer verification now installs the new cohort and checks one copy of Eval, Core, and Interface.

## 7.2.5

### Changed

- Require Eval `0.145.10` and Interface `0.49.0` as the current shared contract cohort.
- Bump the exact Eval and Interface development pins to `0.145.10` and `0.49.0`.

## 7.2.4

### Changed

- Require Eval `0.145.2` and Interface `0.47.0` as the current shared contract cohort.
- Bump the exact Eval and Interface development pins to `0.145.2` and `0.47.0`.

## 7.2.3

### Changed

- Align the required Eval peer and exact development pin with Eval `0.145.0`.
- Keep the published Knowledge package on one Eval copy after Eval's tiered root-barrel release.

## 7.2.2

### Fixed

- Import `pairArms` from Eval's `experiment` subpath so the published package works with Eval `0.144.13`.

## 7.2.1

### Changed

- Updated the required Eval peer and exact development pin to `0.144.11` so consumers install one current shared cohort.

## 7.2.0

### Changed

- Changed `@tangle-network/agent-eval` and `@tangle-network/agent-interface` to required compatible peers.
- Kept exact development pins at Eval `0.144.10` and Interface `0.46.1`.
- Consumers now select one shared Eval and Interface cohort instead of nested package copies.

## 7.1.3

### Changed

- Updated `@tangle-network/agent-eval` to `0.144.8` so Knowledge and Runtime install the duplicate-safe candidate contract without an older Eval copy.

## 7.1.2

### Changed

- Updated `@tangle-network/agent-eval` to `0.144.6` and `@tangle-network/agent-interface` to `0.46.1`, so Knowledge consumers resolve one canonical interaction-binding contract through Eval, Core, and Interface.

## 7.1.1

### Changed

- Updated `@tangle-network/agent-eval` to `0.144.5` and `@tangle-network/agent-interface` to `0.46.0`, so Knowledge consumes the current profile contract through one exact dependency set.

## 7.0.11

### Changed

- Updated `@tangle-network/agent-eval` to `0.144.4` and `@tangle-network/agent-interface` to `0.43.1`, so Knowledge consumes prompt-cache accounting through one exact Core, Interface, and Eval dependency set.

## 7.0.10

### Changed

- Updated `@tangle-network/agent-eval` to `0.144.3` so Knowledge consumers use exact profile-matrix evidence validation and concurrent profile comparison without installing an older Eval copy.

## 7.0.9

### Changed

- Updated `@tangle-network/agent-eval` to `0.144.1` so Knowledge and Runtime install the same official-optimizer callback contract.

## 7.0.8

### Changed

- Updated `@tangle-network/agent-eval` to `0.143.0` so Knowledge preserves exact observed, estimated, and uncaptured evaluation costs without installing an older Eval copy.

## 7.0.7

### Changed

- Updated `@tangle-network/agent-eval` to `0.142.2` and `@tangle-network/agent-interface` to `0.43.0` so Knowledge, Runtime, and Sandbox use one current canonical profile contract.

## 7.0.6

### Changed

- Updated `@tangle-network/agent-eval` to `0.142.1` and `@tangle-network/agent-interface` to `0.42.1` so one installed stack uses the current shared contracts without nested older copies.

## 7.0.5

### Added

- Added `runAgentMemoryLearningExperiment` for matched stateful-versus-stateless memory measurement under one shared cost limit.
- Added exact paired gain, explicitly labeled transfer probes, and repeated-probe forgetting reports.
- Limited learning gain to post-first-step probes, averaged repetitions within independent sequences, and added per-candidate intervals.
- Added recorded arm order for counterbalanced runs and exact sequence references for safe crash recovery.
- Added abort and resume support, content-addressed comparison and probe evidence, and exact cell artifact hashes.

### Changed

- Memory experiment artifacts and cache identities now record `memoryMode` and a full `comparisonRef`; non-equivalent arms fail comparison.
- Updated `@tangle-network/agent-eval` to `0.142.0` and `@tangle-network/agent-interface` to `0.42.0` so one installed stack uses the same exact evaluation, profile, and interface contracts without older nested copies.
- Extended packed-package verification to reject stack dependency overrides, mismatched transitive versions, and multiple installed copies of Eval, Core, or Interface.

## 7.0.1

### Changed

- Updated `@tangle-network/agent-eval` to `0.135.4` and `@tangle-network/agent-interface` to `0.37.0` so one installed stack uses the same exact trace-ingestion, source-identity, and interface contracts without older nested copies.

## 7.0.0

### Breaking Changes

- Changed research source confirmation from URI strings to exact `SourceRecord` values and versioned the durable claim ledger schema so every observation is bound to its registry id, original URI, and full SHA-256 content hash.
- URI-only 6.2 ledgers now fail with `ClaimLedgerMigrationRequiredError` and remain untouched for explicit archive-and-reverify migration; they are never guessed into the exact-source schema.

### Fixed

- Prevented registering one version of a URI from activating claims extracted from different bytes at that URI, including concurrent writers and crash recovery.
- Snapshotted source proposals before asynchronous work, preserved the exact submitted raw bytes, and used full content hashes in raw-source paths.
- Kept one-sided contradiction observations pending until both claims have exact registered support, preventing a missing counterpart from satisfying completion.

## 6.2.0

### Added

- Added durable, merge-safe research claim ledgers and `createPersistentResearchDrivingDriver`, preserving corroboration, contradictions, deep questions, and round state across crashes, resumes, and concurrent workers.
- Exported the durable filesystem write primitives used by the reference store so other journaled consumers can reuse the same atomic, symlink-safe writes.

### Fixed

- Kept extracted claim evidence pending until its exact source registration is confirmed, and reconciled interrupted registrations on restart so absent sources cannot satisfy completion while registered sources are not lost.
- Routed knowledge indexes, research iteration events, and claim ledgers through the canonical store layout and one mutation-lock domain.

## 6.1.11

### Changed

- Updated `@tangle-network/agent-eval` to `0.135.2` so knowledge improvement uses the corrected paired promotion decisions without installing an older Eval copy.
- Updated the installation example to pin the matching Knowledge and Eval releases.

## 6.1.10

### Fixed

- Extended packed-package verification to reject bare side-effect imports of packages that patch Node builtins while continuing to allow dynamic imports.

### Changed

- Updated `@tangle-network/agent-eval` to `0.135.1` for strict rollout-record validation and stable estimated-cost receipt validation.
- Updated the installation example to pin the matching Knowledge and Eval releases.

## 6.1.9

### Fixed

- Load `proper-lockfile` with a dynamic import inside the functions that take a lock, instead of at module scope.
  It pulls in `graceful-fs`, which patches Node's `fs` at import time (`fs.close = ...`).
  workerd exposes those as getter-only accessors, so the assignment threw while Cloudflare validated an uploaded Worker (`Cannot set property close of #<Object> which has only a getter [code: 10021]`), rejecting the whole Worker, including consumers that never take a lock.
  `verify:package` now fails on any static import of a module that patches a Node builtin, because `wrangler deploy --dry-run` bundles without executing and cannot see this class of failure.

## 6.1.8

### Changed

- Updated `@tangle-network/agent-eval` to `0.134.2` so knowledge evaluation resolves complete multishot judge cost accounting without installing an older Eval copy.

## 6.1.7

### Changed

- Updated `@tangle-network/agent-eval` to `0.134.1` so Knowledge consumers resolve the corrected Eval implementation without installing an older copy.

## 6.1.6

### Changed

- Updated `@tangle-network/agent-eval` to `0.134.0` so Knowledge and Runtime share one explicit proposal-finding contract without installing an older Eval copy.

## 6.1.5

### Changed

- Updated `@tangle-network/agent-eval` to `0.133.3` so knowledge evaluation and promotion use the corrected exact, Student-t, rank-test, and Welch implementations.

## 6.1.4

### Changed

- Updated `@tangle-network/agent-eval` to `0.133.2` for final-evaluation data isolation, lazy OpenCode SQLite loading, and fail-closed paired comparisons.
- Increased the official optimizer check's pip timeout and retries so slow package downloads do not fail an otherwise valid release.

## 6.1.3

### Changed

- Updated `@tangle-network/agent-eval` to `0.133.1` for corrected normal-approximation statistics.

## 6.1.2

### Changed

- Updated `@tangle-network/agent-eval` to `0.133.0` and `@tangle-network/agent-interface` to `0.36.0`.

## 6.1.1

### Changed

- Updated `@tangle-network/agent-eval` to `0.131.0` while retaining the exact `@tangle-network/agent-interface` `0.35.0` contract.
- Extended packed-package verification to confirm both installed agent stack dependencies match the package manifest.

## 6.1.0

### Changed

- Updated `@tangle-network/agent-eval` to `0.130.1`, `@tangle-network/agent-interface` to `0.35.0`, Mem0 to `3.1.2`, and the maintained build toolchain.
- Replaced tsup with tsdown so declaration builds support TypeScript 7.
- Added package export validation with publint and Are the Types Wrong to every release.
- Split Mem0 hosted and OSS client contracts, compile them against Mem0 3.1.2, and exercise the OSS SQLite lifecycle locally.
- Updated GitHub Actions to their current stable releases.

## 6.0.0

### Breaking Changes

- Renamed the verified research entry point to `runVerifiedResearchLoop` and removed the old two-agent function, option, result, round, and module names.
- Updated `@tangle-network/agent-eval` to `0.129.0` and `@tangle-network/agent-interface` to `0.34.0`.

## 5.0.4

### Changed

- Updated `@tangle-network/agent-eval` to `0.128.2` for canonical task-failure imports, reports, validation, and the exact Core 0.4.21 and Interface 0.33 dependencies.
- Updated `@tangle-network/agent-interface` to `0.33.0` so Knowledge and Runtime share the current certified context contract.

## 5.0.3

### Changed

- Updated `@tangle-network/agent-eval` to `0.127.0` and adopted its explicit run outcome, cost provenance, and scenario identity contract.
- Allowed filesystem-heavy lifecycle tests enough time to complete under shared-runner load.

## 5.0.2

### Changed

- Updated the maintained Neo4j Agent Memory and Mem0 adapters plus compatible build and formatting dependencies.
- Aligned the official optimizer bridge with `@tangle-network/agent-eval@0.126.7`.
- Forced patched Hono, Node server, WebSocket, Vite, and esbuild releases so the installed graph has no known npm advisories.

## 5.0.1

### Changed

- Updated `@tangle-network/agent-eval` to `0.126.6` so Knowledge and Runtime use the same optimizer provenance contract.

## 5.0.0

### Breaking Changes

- Retrieval improvement now requires independent train, selection, and final scenarios plus an explicit complete `OptimizationMethod`.
- Serialized retrieval and RAG optimization now requires an immutable `executionRef` covering candidate execution and scoring behavior.
- Memory configuration improvement now requires a baseline configuration, a complete `OptimizationMethod`, and independent train, selection, and final histories.
- The RAG lifecycle promotion callback is now `decidePromotion` and runs only after final evidence passes regression, provenance, and cost checks.
- Knowledge improvement requires an immutable `implementationRef`, separates repeatable development evaluation from single-use final evaluation, and refuses to resume after interrupted final scoring.
- Memory candidate factories no longer receive scenario, repetition, or seed identity and must report observed external charges through `recordExternalCost()`.
- Answer-quality hooks require immutable evaluator identity, final scenario identity, and complete cost evidence.
- Removed the public retrieval and memory proposer-search options; candidate generation and selection now belong to `agent-eval` methods.

### Added

- Added a shared serialized-candidate adapter for running complete `agent-eval` optimization methods with canonical candidate identity and untouched final comparison.
- Added full RAG configuration optimization and KB maintenance policy optimization.
- Added direct support for official GEPA and SkillOpt methods through the shared `OptimizationMethod` contract.
- Added durable per-configuration memory candidate identities to prevent stale result reuse.
- Added live activation verification so resumed memory runs reject configuration drift.
- Added private execution contexts that expose memory operations, cancellation, and cost metering without evaluation labels.

### Changed

- Updated `@tangle-network/agent-eval` to `0.126.5` and `@tangle-network/agent-interface` to `0.32.0`.
- Kept memory provider evaluations resumable and branch-isolated while moving search ownership to the supplied method.
- Restricted immutable references to lowercase SHA-256 and full Git commit identities.

## 4.1.0

### Added

- Added optional scenario input to `knowledgeReleaseReport()` so a required holdout can prove both scenario and run coverage.

### Changed

- Split knowledge-base improvement and RAG evaluation internals into focused modules while preserving public exports and implementation behavior.
- Split the knowledge improvement tests into candidate, promotion, activation, and integrity suites with shared setup in one support module.
- Removed unused development dependencies and internal-only exports.
- Updated the test runner to Vitest 4 and Node type definitions to 26; TypeScript remains on 5.9 because tsup's declaration bundler does not yet support TypeScript 7.
- Declared Node types explicitly in TypeScript configuration instead of relying on ambient type discovery.
- Corrected the package dependency guide and RAG roadmap to reflect runtime-owned agent execution through `runKnowledgeImprovementJob()`.
- Removed historical commentary and em dashes from repository documentation.

### Fixed

- Replaced the stale versioned HTTP user agent with a stable package identity and added request-header coverage.

## 4.0.1

### Changed

- Split benchmark, memory experiment, and memory improvement internals into focused modules while preserving every public export and signature.
- Split memory and benchmark tests by behavior, with shared controller and adapter fixtures kept in one test-support module.
- Moved retrieval holdout contracts into the memory type layer to remove the holdout/types import cycle.

### Fixed

- Made the Mem0 deletion-convergence test deterministic under file-level parallel execution.

## 4.0.0

### Breaking Changes

- `runAgentMemoryImprovement()` now activates a measured winner through `activation.readCurrent()` and atomic `activation.compareAndSet()` instead of `onPromote`.
- `AgentMemoryActivation.receiptPath` is now `journalPath` because the file is an append-only activation record.
- `mem0MemoryAdapterIdentity()` and `graphitiMemoryAdapterIdentity()` require a stable, non-secret `backendRef` so two deployments cannot share a cache identity.
- Mem0 hosted mode now follows the synchronous array response from `mem0ai` 3.x; the unsupported queued-event options were removed.
- Paid benchmark and improvement work now defaults to a zero dollar limit and requires an explicit `costCeiling` or `maxTotalCostUsd`.
- In-flight run directories from releases before 4.0 are not migrated; archive or clear them before upgrading because 4.0 rejects older attempt records.

### Added

- Official-client adapters for Mem0 hosted and open-source deployments, Graphiti MCP, and Neo4j Agent Memory.
- Isolated memory branches with snapshots, replayable forks, private, team, and shared visibility, and ordered writes per agent.
- Parallel multi-track memory experiments and configuration search on `agent-eval`, with fresh-history comparison before activation.
- Durable controller ownership, interrupted-attempt cleanup, retired-candidate recovery, bounded cleanup work, and conservative recovery cost reconciliation.
- Complete candidate cost attribution across interrupted retries, plus explicit unranked recovery spend for retired benchmark candidates.
- Exact scoped Mem0 deletion with list and search convergence checks.

### Fixed

- Mem0 and direct Neo4j operations reject provider scopes they cannot enforce before any provider call.
- Hosted Mem0 `appId` is an additional filter and cannot authorize an unscoped whole-application read or delete.
- Mem0 cleanup tracks fresh writes until they become visible and confirms deletion from both list and search indexes.
- Broader Mem0 cleanup scopes wait for delayed writes created under matching narrower scopes.
- Mem0 pending-write probes expire after the configured visibility window instead of accumulating for the adapter lifetime.
- Direct Neo4j reasoning writes reject combined session and run scopes because the SDK can enforce only one conversation identifier.
- Timed-out provider work blocks close or reuse of the same adapter until the original operation settles.
- Recovery retries are reserved durably before provider work and stop after three failures per attempt by default.
- Direct memory benchmarks account for billable adapter provisioning and reconnects in the shared dollar limit.
- Fully cached benchmark resumes skip adapter creation and add no provider charge.
- Execute and recovery adapter factories receive abort signals and are bounded by the configured timeout.
- Adapters returned after a timed-out factory call are closed, and experiment adapters also run their configured disposal callback.
- Reported dollar totals are normalized to twelve decimal places instead of exposing binary floating-point artifacts.
