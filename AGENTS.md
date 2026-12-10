# Agent Knowledge

## Source delivery

Work on a feature branch and run relevant checks while developing. Land authorized PRs into `main` with `gh pr merge <PR> --merge --match-head-commit <INTENDED_HEAD_SHA>`. Capture the intended head first; read back `mergedAt` and `mergeCommit` before reporting completion. No additional merge wrapper or host installation is required.

Ordinary internal source PRs do not wait for CI, local signoff, version bumps or publication. Release PRs and external contributions retain verification. Drafts, explicit holds, conflicts and native repository restrictions still apply; do not use administrator bypasses or fabricate test results. A skipped job is not a test pass.

Package publication is a separate authorized operation with its existing artifact, compatibility, provenance and credential checks. Knowledge-data promotion below is product behavior, not a Git merge gate; its validation remains mandatory.

## Read for the task

- For package usage, CLI commands, write proposals, or evaluation adapters, read [README.md](README.md).
- Before changing storage, locks, research persistence, or package ownership, read [architecture](docs/architecture.md).
- For run isolation and promotion, read [run-scoped citations](docs/run-scoped-citations.md).
- For retrieval evidence, read [knowledge-use receipts](docs/knowledge-use-receipts.md).
- Resolve current exports and signatures from [src/index.ts](src/index.ts), the installed declarations, and nearby tests.

## Ownership

Imports flow from `agent-runtime` to this package, then to `agent-eval` and `agent-interface`.
This package must not import `agent-runtime`; agent execution enters through callbacks.
`agent-eval` must not import this package.
Keep knowledge-domain storage, sources, retrieval, freshness, and candidates here.
Portable contracts belong to `agent-interface`; shared evaluation and improvement machinery belongs to `agent-eval`.
Applications own tenant roots, lineage authority, effect authorization, runtime wiring, and promotion decisions.

## Evidence and mutation

- Register sources before citing them; preserve raw evidence unchanged.
- Validate write proposals with intake before changing any bytes.
  Writers and readers must use the same pages directory.
- Build retrieval briefs before execution and mint receipts from their actual results.
- Reindex page changes and propagate invalidation to citers.
- Write into run scope; promote through the maintained promotion API after lint and validation pass.
  Missing sources block use and promotion.
- Source `verifiable` means a fetch and extraction passed configured checks.
  It does not authenticate the publisher.
  Refuse citations to unverifiable fragments.

## Storage and outcomes

Use `KbStore` as the record owner and durable filesystem helpers for crash-sensitive writes.
Every writer to one store root shares its mutation lock, including consumer lock wrappers.
Use the reentrant mutation scope when a caller already holds that root lock.
Concurrent claim-ledger writers use `mergeClaimLedger`; a whole-record replacement can erase another writer's evidence.
Keep the live Set-based claim API separate from its serialized records.
Checkpoint research state before publishing a round event so interrupted work can resume without fabricated progress.

Use the maintained claim graders.
Self-supplied expectations, timeouts, and checks that never reach their input do not refute a claim.
Repeated copies of one check are not independent evidence.
External failures remain typed outcomes; callers inspect success before using values.
Do not replace missing evidence with zero or an implicit fallback.

## Validation

Run checks relevant to changed behavior from [package.json](package.json).
For code qualification, merge `origin/main` and use the canonical local gate (the launcher performs the frozen install): `beelink-gate auto https://github.com/tangle-network/agent-knowledge.git <full-sha> -- bash -lc 'pnpm lint && pnpm typecheck && pnpm build && pnpm run verify:package && pnpm exec vitest run <touched-integration-files>'`. Supply the touched integration test files; build finishes before tests. `verify:package` is the publication check, run here so a cohort range drift (agent-core needing a newer agent-interface than the development pin) fails the PR, not the tag. Workflow and documentation changes use YAML and content checks.

Runtime owns the [release rules and archive checks](https://github.com/tangle-network/agent-runtime/blob/af2a1f3162a00eefd07424d5e1e491dd25477b71/docs/release-versioning.md). A refused tag can reserve an unpublished version above the next patch. The source gate admits a corrected archive only against the published registry predecessor. The version and API checker integration fixtures live with Runtime.

The [publication qualifier](.github/workflows/qualify-publication.yml) retains packed-package and official GEPA/SkillOpt checks for every supported Eval minor with its declared Python runtime. These remain package qualification under Source delivery.
For public package or skill changes, include the corresponding package and skill checks in development and publication qualification, not an additional source-merge ceremony.
Keep development cases separate from final comparisons, and activate only the exact candidate that passed the decision.
