# Give an agent the tools

> Extracted from the README — see the [README](../README.md) for the package overview.

## Give an agent the tools

`createKnowledgeTools` returns provider-neutral `ToolDefinition[]` for search, feed, read, record, and resolve. Knowledge owns what each tool does; a runtime only transports the definitions and the calls.

```ts
const tools = createKnowledgeTools({
  stores,
  runId,
  retrieverVersion,
  actorId,
  intake: {},
  recordRetrieval: (receipt) => ledger.append(receipt),
})
```

`knowledge_search` builds a brief and mints a retrieval receipt on every call, so retrieval is recorded by the infrastructure rather than claimed by the run.
`knowledge_feed` ranks the same live, scoped pages against an agent's current question. Existing `knowledge_record` writes fill it automatically; no second publish is needed. Pass `nextCursor` back as `cursor` after reviewing a batch to exclude those exact page revisions. New or revised pages can surface on the next poll. The opaque, durable cursor is bound to the host-provided run and actor, not an identity chosen by the model. Omit it for a fresh or late-join feed; retry the preceding cursor after a lost response. Feed calls mint the same retrieval receipts as search; reviewing a batch is not proof of downstream use. The feed is pull-based and does not interrupt inference. Cursor files are immutable derived records under `.agent-knowledge/feed-cursors/`; retain them with the run. A cursor stores only versions still visible when advanced; it is not a general history of knowledge use.
`knowledge_read` reports an id visible at two origins as `ambiguous` with both candidates, and never chooses one.
`knowledge_record` writes into this run's store through the intake gate.
Pass `proposal: { path, content }` to record a single page with literal Markdown. A text proposal uses complete `---FILE: <page-path>---` / `---END FILE---` blocks, with delimiters on separate lines.
The tool rejects malformed, unsafe, or empty proposals before writing any pages.
Each write returns `pageDigests` keyed by written path and `pageDigest` when it writes one page.
Pass the digest from your last write or `knowledge_read` in `expectedPageDigests[path]` when editing or deleting an existing page.
The write checks each digest under the store lock.
A stale edit refuses the whole proposal and names the current digest.
A `---DELETE: <page-path>---` line removes a page and requires its pageDigest in expectedPageDigests.
The removal is journaled with `afterHash: null`, so retained history keeps the removed bytes, actor and run.
New pages need no digest; an explicit null requires the path to be absent.
Retrying an identical completed write is safe.
It does not report a partial write as tool success.
The lower-level `applyKnowledgeWriteBlocks` API retains its explicit `written` and `warnings` result for callers that inspect partial proposals.
`knowledge_resolve` returns the resolution status of each reference.
Every tool result carries `timing` in milliseconds: `viewMs` to obtain the current page view for search, read and resolve, `visibilityMs` to persist a search's snapshot, and `lockWaitMs` and `lockHoldMs` for a record.
Search, read and resolve also count `pagesRead`, the files read from disk to refresh the view, when the stores come from `createRunScopedStores`.
Every page read in a process, including `loadKnowledgePages` and the write intake, re-reads only the page files whose identity (device, inode, size, mtime, ctime) changed since the previous read, and concurrent calls share one refresh.
A file changed within the last second is re-read until it settles, because a rewrite within one filesystem timestamp tick can keep its identity.

Knowledge tools retain write history by default.
Each transaction records the host actorId, runId, and exact prior and new bytes.
An absent author remains explicitly null.
An application can disable history with retainHistory: false.
Lower-level writers opt into history with retainHistory: true and conditional edits with expectedPageDigests.
Completed write transactions then retain their existing manifest and before/after snapshots under `.agent-knowledge/history/<transactionId>`.
The move is atomic and a repeated finish after a lost acknowledgement is idempotent.
The default remains cleanup after completion, so callers choose retention deliberately and account for its unbounded storage growth.
Retained bytes inherit the store's access boundary; this option does not publish or merge them.
Use the existing transaction and candidate-snapshot readers to inspect or restore them.

Supply `retrieverVersion` yourself: a bundled build cannot read its own manifest, and a receipt that guessed the version would be a receipt that lies about what ranked the results.

When a retrieval influences nothing, record that too:

```ts
createKnowledgeRetrievalDisposition({
  retrieval: receipt,
  relation: 'no-use',
  consumer: { kind: 'decision', uri },
})
```

A use receipt requires a selected rank, so without this record a retrieval that influenced nothing is indistinguishable from a retrieval nobody bothered to record. `irrelevant` means the results did not bear on the question; `no-use` means they did and the consumer still used none of them.