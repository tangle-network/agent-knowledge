/**
 * Retrieval briefing.
 *
 * A brief turns "retrieved" from something a run claims into something the
 * infrastructure can prove. It ranks the knowledge visible to a question,
 * renders it with the ids a later write must cite, and returns the ranked
 * results in the shape a retrieval receipt takes, so what an actor was given
 * is recorded rather than asserted.
 *
 * Pure: no clock, no filesystem, no network.
 */
import { canonicalCandidateDigest, type Sha256Digest } from '@tangle-network/agent-interface'
import {
  assertKnowledgeCitationsResolved,
  formatKnowledgeCitationReference,
  parseKnowledgeCitationReference,
  resolveKnowledgeCitation,
} from './citation-resolution'
import type { OriginatedKnowledgeSearchResult } from './knowledge-use-receipts'
import { immutablePageDigest } from './knowledge-visibility'
import { tokenizeText } from './lexical-index'
import {
  assembleLexicalIndex,
  DEFAULT_FIELD_BOOSTS,
  type LexicalPageTerms,
  lexicalPageTerms,
} from './lexical-postings'
import type { OriginatedPage } from './run-scoped'
import {
  KNOWLEDGE_SEARCH_RETRIEVER_ID,
  type KnowledgeSearchHit,
  searchKnowledgePages,
} from './search'
import type { KnowledgeId, KnowledgePage } from './types'

/** Pages in a brief when the caller names no limit. */
export const DEFAULT_KNOWLEDGE_BRIEF_LIMIT = 5

export interface KnowledgeBriefOptions {
  /** Maximum pages in the brief. Defaults to 5. */
  limit?: number
  /**
   * Drop pages whose own evidence refuted them. Defaults to true, the opposite
   * of `searchKnowledge`: a brief is injected before a run's first token and
   * offers every page it names with an id ready to cite, so a refuted page in
   * it is an invitation to build on a dead claim.
   */
  excludeInvalidated?: boolean
  /** Match pages carrying at least one of these tags. */
  tags?: readonly string[]
  /** Match the exact string stored in `frontmatter.kind`. */
  kinds?: readonly string[]
  /**
   * Bound on the rendered brief. A page whose line does not fit is left out of
   * the whole brief, so `text`, `hits`, `citationIds`, and `results` always
   * describe one identical set of pages.
   */
  maxChars?: number
}

export interface KnowledgeBrief {
  readonly question: string
  /** Retriever id to declare in a receipt minted from `results`. */
  readonly retrieverId: typeof KNOWLEDGE_SEARCH_RETRIEVER_ID
  /**
   * Digest of the retrieval settings this brief used. Pass it as the
   * `configDigest` of the receipt's retriever identity. The running package
   * version is the caller's to declare, because a bundled build cannot read it.
   */
  readonly retrieverConfigDigest: Sha256Digest
  readonly hits: readonly KnowledgeSearchHit[]
  /** The ids a write should persist in `cites`, in rank order. */
  readonly citationIds: readonly KnowledgeId[]
  /** Ranked results in the shape `createKnowledgeRetrievalReceipt` takes. */
  readonly results: readonly OriginatedKnowledgeSearchResult[]
  /** Deterministic Markdown: one `- [id] title — snippet` line per page, in rank order. */
  readonly text: string
}

/**
 * Rank the knowledge one question can see and render it for injection.
 *
 * The same page set produces the same brief on every run: ranking, ordering,
 * and rendering are deterministic, and no field carries a timestamp.
 */
export function buildKnowledgeBrief(
  visiblePages: readonly OriginatedPage[],
  question: string,
  options: KnowledgeBriefOptions = {},
): KnowledgeBrief {
  return prepareKnowledgeBrief(visiblePages)(question, options)
}

/** Internal prepared view, shared by tools only while their immutable page view is current. */
const immutablePageTerms = new WeakMap<KnowledgePage, LexicalPageTerms>()

/** Default-tokenizer terms of a frozen page, computed once per page object across views. */
function defaultPageTerms(page: KnowledgePage): LexicalPageTerms {
  let terms = immutablePageTerms.get(page)
  if (terms === undefined) {
    terms = lexicalPageTerms(page, tokenizeText, DEFAULT_FIELD_BOOSTS)
    if (Object.isFrozen(page)) immutablePageTerms.set(page, terms)
  }
  return terms
}

/** Internal identity for one visible page revision, including its origin. */
export function feedVersionKey(origin: string, pageDigest: string): string {
  return JSON.stringify([origin, pageDigest])
}

/** Prepare an authorized, fixed page set once and rank multiple questions against it. */
export function prepareKnowledgeBrief(visiblePages: readonly OriginatedPage[]) {
  return indexKnowledgePages(visiblePages).brief
}

/** The same exact-id candidates serve direct reads and search. A read needs no lexical index. */
export function indexKnowledgePages(visiblePages: readonly OriginatedPage[]) {
  if (!Array.isArray(visiblePages)) {
    throw new TypeError('knowledge brief requires the visible pages')
  }
  // Resolve citation addresses with the same owner used by read/write validation.
  // Keep a small candidate list per id so resolving links does not rescan the corpus.
  const byId = new Map<KnowledgeId, OriginatedPage[]>()
  for (const entry of visiblePages) {
    const matches = byId.get(entry.page.id) ?? []
    matches.push(entry)
    byId.set(entry.page.id, matches)
  }
  let rank: ReturnType<typeof prepareRanking> | undefined
  return {
    byId,
    get brief() {
      return (rank ??= prepareRanking(visiblePages, byId))
    },
  }
}

function prepareRanking(
  visiblePages: readonly OriginatedPage[],
  byId: ReadonlyMap<KnowledgeId, OriginatedPage[]>,
) {
  const qualified = (entry: OriginatedPage) =>
    formatKnowledgeCitationReference({ pageId: entry.page.id, origin: entry.origin })
  const originals = new Map<KnowledgePage, OriginatedPage>()
  const pages = visiblePages.map((entry) => {
    const page: KnowledgePage = {
      ...entry.page,
      id: qualified(entry),
      outLinks: entry.page.outLinks.flatMap((link: string) => {
        // A malformed link is not a ranking edge; retain the page unchanged so
        // citation audit can still diagnose it without making retrieval unavailable.
        try {
          const reference = parseKnowledgeCitationReference(link)
          const resolution = resolveKnowledgeCitation(byId.get(reference.pageId) ?? [], reference)
          return resolution.resolved ? [qualified(resolution.resolved)] : []
        } catch (error) {
          if (error instanceof TypeError) return []
          throw error
        }
      }),
    }
    originals.set(page, entry)
    return page
  })
  // Ranking reads only title, path and text, which the qualified copy shares with its original.
  const lexicalIndex = assembleLexicalIndex(
    pages,
    visiblePages.map((entry) => defaultPageTerms(entry.page)),
    tokenizeText,
    DEFAULT_FIELD_BOOSTS,
  )
  return (
    question: string,
    options: KnowledgeBriefOptions = {},
    seenVersions?: ReadonlySet<string>,
  ): KnowledgeBrief => {
    if (typeof question !== 'string' || question.trim().length === 0) {
      throw new TypeError('knowledge brief question must be a non-empty string')
    }
    const limit = options.limit ?? DEFAULT_KNOWLEDGE_BRIEF_LIMIT
    const excludeInvalidated = options.excludeInvalidated ?? true
    const maxChars = options.maxChars
    if (maxChars !== undefined && (!Number.isInteger(maxChars) || maxChars < 0)) {
      throw new Error(`knowledge brief maxChars must be a non-negative integer, got ${maxChars}`)
    }

    const ranked = searchKnowledgePages(pages, question, {
      lexicalIndex,
      limit,
      excludeInvalidated,
      ...(seenVersions === undefined
        ? {}
        : {
            predicate: (page: KnowledgePage) => {
              const entry = originals.get(page)!
              return !seenVersions.has(
                feedVersionKey(entry.origin, immutablePageDigest(entry.page)),
              )
            },
          }),
      ...(options.tags === undefined ? {} : { tags: options.tags }),
      ...(options.kinds === undefined ? {} : { kinds: options.kinds }),
    }).map((hit) => {
      const entry = originals.get(hit.page)!
      const candidates = byId.get(entry.page.id)!
      const reference = {
        pageId: entry.page.id,
        ...(candidates.length === 1 &&
        formatKnowledgeCitationReference({ pageId: entry.page.id }) === entry.page.id
          ? {}
          : { origin: entry.origin }),
      }
      // The whole visible chain determines ambiguity, not just this query's filtered hits.
      // Reusing one id within the SAME origin cannot be repaired with a qualifier.
      assertKnowledgeCitationsResolved(candidates, [reference])
      return {
        ...hit,
        page: entry.page,
        origin: entry.origin,
        citationId: formatKnowledgeCitationReference(reference),
      }
    })

    const hits: (KnowledgeSearchHit & OriginatedKnowledgeSearchResult)[] = []
    const lines: string[] = []
    let length = 0
    for (const hit of ranked) {
      const line = briefLine(hit)
      const next = length === 0 ? line.length : length + 1 + line.length
      if (maxChars !== undefined && next > maxChars) break
      hits.push(hit)
      lines.push(line)
      length = next
    }

    return Object.freeze({
      question: question.trim(),
      retrieverId: KNOWLEDGE_SEARCH_RETRIEVER_ID,
      retrieverConfigDigest: canonicalCandidateDigest({
        limit,
        excludeInvalidated,
        tags: options.tags === undefined ? null : [...options.tags],
        kinds: options.kinds === undefined ? null : [...options.kinds],
        maxChars: maxChars ?? null,
        ...(seenVersions === undefined ? {} : { feedSeenVersions: [...seenVersions].sort() }),
      }),
      hits: Object.freeze(hits),
      citationIds: Object.freeze(hits.map((hit) => hit.citationId)),
      results: Object.freeze(hits.map((hit) => Object.freeze(hit))),
      text: lines.join('\n'),
    })
  }
}

function briefLine(hit: KnowledgeSearchHit): string {
  const snippet = hit.snippet.replace(/\s+/g, ' ').trim()
  return snippet === ''
    ? `- [${hit.citationId}] ${hit.page.title}`
    : `- [${hit.citationId}] ${hit.page.title} — ${snippet}`
}
