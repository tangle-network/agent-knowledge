# Knowledge retrieval and use receipts

A knowledge page appearing in a prompt, a final answer resembling a prior result, and a citation in a generated document are three different facts. None of them alone proves that a particular agent retrieved a particular page and used it in a downstream decision.

This module records two immutable links:

```text
exact visible knowledge snapshot
        ↓
retrieval receipt (references the snapshot by digest)
        ↓
selected returned result
        ↓
knowledge-use receipt
        ↓
decision / artifact / experiment / candidate / message
```

The receipts establish provenance. They do not decide whether using the knowledge was wise, whether the downstream result is correct, or whether it is novel. Those are Eval questions over the retained evidence.

## Visibility snapshot

`createKnowledgeVisibilitySnapshot()` binds the ordered set of pages visible to one retrieval operation. Every entry records:

- position;
- stable page id;
- origin (`here`, `inherited:<runId>`, or `shared`);
- path;
- canonical page digest;
- source ids;
- whether the page was invalidated.

Order is identity-bearing because retrieval algorithms may use order as a tie break or candidate window. Page text, frontmatter, citations, contradictions, invalidation state, path, and source joins are included in each page digest.

```ts
import { createKnowledgeVisibilitySnapshot } from '@tangle-network/agent-knowledge'

const visibility = createKnowledgeVisibilitySnapshot(await stores.loadChain(runId))
console.log(visibility.snapshotDigest)
```

A repeated path at the same origin is refused. The same stable page id may remain visible at different origins; ambiguity-safe citation resolution is handled separately.

Create the snapshot once per knowledge view and reuse it for every retrieval over that view. Snapshot creation hashes every visible page; each retrieval receipt over a reused snapshot then costs only its own results. `verifyKnowledgeVisibilitySnapshot()` checks the schema and canonical digest. Keep its immutable return value to reuse the verified index. The verifier checks a caller-owned JSON object afresh on every call, even if it saw that object earlier.

## Durable snapshot storage

The snapshot is the evidence a compact receipt points at, so a production adapter persists it once per view:

```ts
import {
  encodeKnowledgeVisibilitySnapshot,
  knowledgeVisibilityArtifactRef,
} from '@tangle-network/agent-knowledge'

const bytes = encodeKnowledgeVisibilitySnapshot(visibility)
await store.put('artifact://run/visibility.json', bytes)
const artifact = knowledgeVisibilityArtifactRef({ uri: 'artifact://run/visibility.json', bytes })
```

`encodeKnowledgeVisibilitySnapshot()` returns the snapshot's canonical bytes; `decodeKnowledgeVisibilitySnapshot()` parses stored bytes and verifies their digest. `knowledgeVisibilityArtifactRef()` binds the storage uri to the exact stored bytes: their sha256 digest and byte length. Pass the reference as `visibilityArtifact` when creating receipts so a later verifier can locate the snapshot.

The artifact reference is optional at this contract layer: a caller that retains the snapshot in another durable record may omit it. A production adapter should require a durable locator.

When `createKnowledgeTools` has a `recordRetrieval` sink, it persists canonical visibility bytes before calling that sink.
It stores artifacts under the run's `.agent-knowledge/retrieval-visibility/` directory and attaches a `file:` artifact locator to each receipt.
Searches, feed polls and direct reads over the same view reuse that artifact, including concurrent requests.

A captured `knowledge_read` returns `retrievalReceiptDigest`. Its receipt identifies the requested citation, the actor supplied by the host and the visible revisions. The `knowledge_read` surface records `resolved`, `ambiguous` or `missing` in `attributes.status`. A resolved read has one exact result at rank 1, with match score 1 and no reciprocal rank contribution. A missing or ambiguous lookup has zero results. A direct read neither advances an inbox cursor nor acknowledges an offer. To verify subsequent use, join the digest and result rank to the ordinary use receipt.

Artifacts are written without the store's mutation lock and without moving its epoch, so a search never blocks a writer or restarts a reader.
Changed views receive different artifacts.
A persistence failure or conflicting stored bytes prevents receipt delivery.
The host must retain these artifacts with its receipts and make the locator accessible to later verification.
Searches without a receipt sink still return an in-memory receipt without creating durable evidence.
These artifacts record visibility; they do not promote observations into sourced claims or prove downstream utility.


## Retrieval receipt

`createKnowledgeRetrievalReceipt()` binds:

- run id;
- optional actor, profile, and execution identities;
- exact query;
- retriever id, version, and configuration digest;
- a compact visibility reference: the snapshot digest, the visible page count, and the optional artifact locator;
- every ranked returned page, origin, path, digest, score, snippet, and reason;
- trace or artifact evidence references;
- bounded scalar attributes;
- creation timestamp.

The input takes the precomputed `visibility` snapshot. A result is accepted only when its exact page bytes, path, id, and origin occur in that snapshot. Ranks must be unique and contiguous from one. Scores must be finite, and normalized scores must lie in `[0, 1]`. The receipt stores the snapshot's reference, not its entries, so a receipt's size is bounded by its results.

```ts
import { canonicalCandidateDigest } from '@tangle-network/agent-interface'
import {
  createKnowledgeRetrievalReceipt,
  KNOWLEDGE_SEARCH_RETRIEVER_ID,
} from '@tangle-network/agent-knowledge'

const receipt = createKnowledgeRetrievalReceipt({
  runId,
  actorId: 'root:s0',
  profileDigest,
  executionRef,
  query: 'prior obstruction calibrated verifier',
  retriever: {
    id: KNOWLEDGE_SEARCH_RETRIEVER_ID,
    version: '1.0.0',
    configDigest: canonicalCandidateDigest({ k1: 1.2, b: 0.75, limit: 5 }),
  },
  visibility,
  visibilityArtifact: artifact,
  results,
  evidenceRefs: [{ kind: 'event', uri: `event://${runId}/retrieval-1` }],
})
```

## Verification split

Three checks make three different claims. The names say which:

- `verifyKnowledgeRetrievalReceipt(receipt)` recomputes the receipt digest and checks rank continuity, finite scores, and a well-formed visibility reference. It proves the receipt is internally consistent and unmutated. It does **not** prove that the results occur in the referenced snapshot, because the receipt does not carry the snapshot.
- `assertKnowledgeRetrievalMatchesVisibility(receipt, snapshot | visiblePages)` recomputes the snapshot digest and page count and proves every returned result occurs in that exact snapshot with the same page id and bytes.
- `assertKnowledgeRetrievalMatchesVisibilityArtifact(receipt, loadArtifact)` loads the referenced artifact, proves the stored bytes match the reference (digest and byte length), decodes and verifies the snapshot, and then proves the same join. A snapshot that cannot be obtained — no artifact reference, nothing stored at the uri, or a failing loader — raises `KnowledgeVisibilityUnavailableError` with the reason; it is never treated as an empty snapshot.

Each artifact check calls the supplied loader and verifies the byte length and SHA-256 in the caller’s scope. Checks over identical bytes can reuse a decoded, immutable snapshot. An unavailable artifact fails verification even if another run loaded the same bytes.

Schema version `1.0.0` receipts embedded the snapshot and are refused by every verifier.

## Use receipt

`createKnowledgeUseReceipt()` selects one exact rank returned by a verified retrieval and binds it to a downstream consumer:

```ts
const use = createKnowledgeUseReceipt({
  retrieval: receipt,
  selectedRank: 1,
  relation: 'extends',
  consumer: {
    kind: 'artifact',
    uri: `artifact://${runId}/DECISION.md`,
    digest: decisionArtifactDigest,
  },
  evidenceRefs: [{ kind: 'span', uri: `trace://${runId}/span/knowledge-use-1` }],
})
```

Relations are descriptive:

- `supports`
- `contradicts`
- `extends`
- `rederives`
- `background`

Consumer kinds are:

- `decision`
- `artifact`
- `experiment`
- `candidate`
- `message`
- `other`

The use receipt copies the selected result's rank, page id, origin, path, and digest. It references the retrieval receipt digest. `verifyKnowledgeUseReceipt()` refuses verification against a different retrieval, a result that was not returned, a changed selected page, or any mutation of the relation or consumer identity.

## Canonical serialization

Optional actor, profile, execution, consumer-digest, artifact, and evidence-excerpt fields are omitted when absent. They are never emitted with a JavaScript `undefined` value. Empty evidence and attribute collections remain explicit empty arrays or objects because they are part of the receipt contract.

Attribute values are deliberately limited to strings, finite numbers, booleans, and `null`. Nested arbitrary objects are refused rather than passed through a language-specific serializer. More structured evidence belongs in an artifact or a versioned contract referenced by digest.

The receipt digest covers the complete canonical material except the digest field itself, including the visibility reference's snapshot digest and page count. Copying a digest onto modified content does not verify, and a truncated snapshot cannot satisfy a reference whose page count it no longer matches.

## What a receipt proves

A verified retrieval receipt alone proves:

> Under this exact run/actor/profile/execution identity, this exact retriever configuration searched the knowledge snapshot with this exact digest and page count, using this exact query, and returned these exact ranked page versions.

A retrieval receipt joined against its snapshot — through `assertKnowledgeRetrievalMatchesVisibility` or the artifact verifier — additionally proves:

> Every returned page version occurred, byte for byte, in that exact ordered snapshot.

A valid use receipt additionally proves:

> The consumer selected this exact returned page version and declared this exact relation while producing this exact downstream consumer identity.

It does **not** prove:

- that the page's claim is true;
- that the declared relation is semantically correct;
- that the consumer complied with the page;
- that the downstream artifact passed its verifier;
- that the result is novel rather than a re-derivation;
- that knowledge improved the outcome.

Those claims require Eval findings, artifact checks, paired experiments, novelty/reuse adjudication, and downstream outcome evidence.

## Restoring a presented feed cursor

After restoring a feed ledger from an older backup, a host can recover a missing cursor presented by its authenticated actor. Load the retained receipt by digest from that run's own store, then call `verifyKnowledgeFeedCursorReceipt(receipt, { runId, actorId, cursor, policyId })`. The host supplies the admitted scope and routing policy. The helper verifies the retrieval digest and scope, and returns the same ordered edges used in the live offer, including their citation subjects. It does not mutate the ledger. A host must distinguish a missing offer from a read failure or an existing offer outside the actor's scope before attempting recovery.

Reissue the verified edges through the existing router and acknowledge them on presentation. A non-null `inputCursor` identifies an earlier batch that this actor acknowledged before the verified retrieval was recorded. Follow that link only through retained receipts that pass the same checks. Other receipts can exist before the offer reached its actor and leave delivery unknown. Receipts predating the cursor-mode field require `legacyDurable: true` and host evidence that the run used durable routed feeds exclusively.

## Trace integration

Both receipts accept canonical Eval `EvidenceRef` values. A Runtime or product adapter should emit a trace event/span containing the receipt digest and retain the receipt itself as an artifact or durable record. The trace is an index into the receipt; it is not a second copy of its truth.

Recommended event attributes:

```text
knowledge.receipt.kind
knowledge.receipt.digest
knowledge.visibility.digest
knowledge.visibility.artifact_uri
knowledge.retriever.id
knowledge.retriever.version
knowledge.result.count
knowledge.used.page_id
knowledge.used.origin
knowledge.consumer.kind
knowledge.consumer.uri
knowledge.relation
```

Do not encode absent token, cost, model, status, or artifact state as zero or success while attaching these receipts. Knowledge provenance cannot repair incomplete execution evidence.

## Experiment use

For a knowledge-compounding comparison, record separately:

1. knowledge available to the arm;
2. knowledge retrieved;
3. knowledge selected for use;
4. the downstream decision or artifact;
5. the verifier outcome;
6. whether the contribution duplicated, verified, extended, corrected, newly applied, or independently discovered the prior result.

This separation prevents final-prose similarity or citation count from masquerading as causal evidence that accumulated knowledge improved research.

## Assignments that arrive after publication

Opening a run feed gives its ranker the same scoped revision reader for new and existing discoveries. A new assignment can enter a waiting batch for the same revision. Explicit recipients, dependencies, counterevidence, admitted global alerts and broadcast retain their direct paths. A classifier may still be in flight when the first read returns. Inspect the next advisory or read again at a later safe boundary.

With a ledger, registration records outstanding decisions in the same transaction as the assignment. A reopened host resolves them from the exact current page and rechecks assignment and revision before delivery. Without a ledger, a standalone router needs a publication reader to rank earlier discoveries. The in-memory posting index does not retain their bodies.
