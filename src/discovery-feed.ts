/** Derived, run-local discovery routing. Knowledge pages remain the record owner. */
export interface FeedPublication {
  readonly key: string
  readonly revision: string
  readonly text: string
  readonly authorId?: string
  /** Explicit addressing is advisory, never supervisor authority. */
  readonly recipients?: readonly string[]
  /** Requested by the source; only a host policy can admit a team-wide alert. */
  readonly globalAlert?: boolean
  readonly invalidated?: boolean
  /** Exact evidence subjects, and subjects cited or challenged by this revision. */
  readonly subjects?: readonly string[]
  readonly dependencies?: readonly string[]
  readonly contradictions?: readonly string[]
}

export interface FeedCandidate {
  readonly actorId: string
  readonly context: string
  readonly score: number
}

export interface RoutedFeedItem {
  readonly key: string
  readonly revision: string
  readonly score: number
  readonly reason:
    | 'global-alert'
    | 'broadcast'
    | 'interest'
    | 'classified'
    | 'fallback'
    | 'addressed'
    | 'dependency'
    | 'counterevidence'
  readonly sequence: number
}

export type FeedEdge = Pick<RoutedFeedItem, 'key' | 'revision'> & Pick<FeedPublication, 'subjects'>
export type FeedLedgerChange =
  | { kind: 'context'; actorId: string; context: string }
  | { kind: 'offline'; actorId: string; sequence: number }
  | {
      kind: 'publication'
      key: string
      revision: string
      sequence: number
      globalAlert?: true
      /** A marked revision was recovered before the host had retained its admission decision. */
      globalAlertUnverified?: true
      authorId?: string
    }
  | { kind: 'queue' | 'classify'; actorId: string; item: RoutedFeedItem }
  | { kind: 'classified'; actorId: string; key: string; revision: string }
  | { kind: 'drop'; actorId: string; key: string; revision: string }
  | { kind: 'remove'; key: string }
  | { kind: 'expose'; actorId: string; subject: string }
  | { kind: 'ack'; actorId: string; revision: string }
  | { kind: 'offer'; actorId: string; cursor: string; items: readonly FeedEdge[] }

/** Sparse durable metadata, not a second knowledge store. One controller owns the projection. */
export interface KnowledgeFeedLedger {
  readonly sequence: number
  publicationSequence(key: string, revision: string): number | undefined
  publications(): readonly string[]
  unresolved(
    actorId: string,
    context: string,
    afterKey: string | null,
    limit: number,
  ): readonly RoutedFeedItem[]
  pending(
    actorId: string,
    context: string,
    limit: number,
  ): { items: readonly RoutedFeedItem[]; after: number } | undefined
  acknowledged(actorId: string, revision: string): boolean
  exposedTo(subject: string): readonly string[]
  offer(actorId: string, cursor: string): readonly FeedEdge[]
  apply(changes: readonly FeedLedgerChange[]): void
}

export interface KnowledgeFeedRouterOptions {
  /** Explicit comparison control using the same publication, cursor and acknowledgement path. */
  readonly broadcast?: boolean
  /** Applied only at the committing host, to an explicit request from its bound writer. */
  readonly allowGlobalAlert?: (publication: FeedPublication) => boolean
  /** Immutable policy identity retained by the consumer's retrieval receipts. */
  readonly policyId?: string
  readonly ledger?: KnowledgeFeedLedger
  /** Resolve exact canonical input only when replaying interrupted classifications. */
  readonly loadPublication?: (edge: FeedEdge) => Promise<FeedPublication | undefined>
  /** Existing scoped board access enables bounded in-memory posting metadata. */
  readonly history?: {
    find(key: string): FeedPublication | undefined
    candidates(context: string, limit: number): Iterable<FeedPublication>
  }
  readonly tokenize: (text: string) => readonly string[]
  /** Optional, off-agent decision model. 0=ignore, 1=queue, 2=urgent. */
  readonly classify?: (
    publication: FeedPublication,
    candidates: readonly FeedCandidate[],
    signal: AbortSignal,
  ) => Promise<Readonly<Record<string, number>>>
  readonly classifierBatchSize?: number
  readonly queueLimit?: number
  readonly classifierConcurrency?: number
  readonly classifierBacklog?: number
  readonly classifierTimeoutMs?: number
  readonly now?: () => number
}

interface Recipient {
  context: string
  generation: number
  terms: Set<string>
  queue: Map<string, RoutedFeedItem>
  arrivals: Set<string>
  lastGlobal: number
  lastNudge: number
  reviewedKeys: Set<string>
  acknowledged: Set<string>
}

interface PublicationState {
  publication: Omit<FeedPublication, 'text' | 'dependencies' | 'contradictions'>
  terms: readonly string[]
  sequence: number
  queuedFor?: Set<string>
  priorities?: Map<string, { score: number; reason: RoutedFeedItem['reason'] }>
}

interface ScoredCandidate extends FeedCandidate {
  generation: number
}

type RouteJob = {
  post: PublicationState
  publication?: FeedPublication
  candidates: ScoredCandidate[]
  timer?: ReturnType<typeof setTimeout>
}

const NORMAL = 0.65
const URGENT = 1.55

/** A score is an ordering/routing decision, not a calibrated probability. */
function compare(a: RoutedFeedItem, b: RoutedFeedItem): number {
  return b.score - a.score || b.sequence - a.sequence || a.key.localeCompare(b.key)
}

function bounded(value: number | undefined, fallback: number, maximum: number): number {
  const resolved = value ?? fallback
  if (!Number.isSafeInteger(resolved) || resolved < 1 || resolved > maximum) {
    throw new TypeError('invalid discovery feed bound')
  }
  return resolved
}

function add(index: Map<string, Set<string>>, key: string, value: string): void {
  const values = index.get(key) ?? new Set<string>()
  values.add(value)
  index.set(key, values)
}

function remove(index: Map<string, Set<string>>, key: string, value: string): void {
  const values = index.get(key)
  values?.delete(value)
  if (values?.size === 0) index.delete(key)
}

/** Publication-time candidate selection; bounded queues hold references, never copied page bodies. */
export class KnowledgeFeedRouter {
  readonly #options: KnowledgeFeedRouterOptions
  readonly #recipients = new Map<string, Recipient>()
  // With a ledger, its indexed publication row owns each global alert. The in-memory
  // board keeps the same single reference per alert rather than one per actor.
  readonly #globalItems = new Map<string, RoutedFeedItem>()
  #lastGlobal = 0
  readonly #posts = new Map<string, PublicationState>()
  readonly #interests = new Map<string, Set<string>>()
  readonly #terms = new Map<string, Set<string>>()
  readonly #addressed = new Map<string, Set<string>>()
  readonly #reviewers = new Map<string, Set<string>>()
  readonly #jobs: RouteJob[] = []
  readonly #classifierBatchSize: number
  readonly #queueLimit: number
  readonly #concurrency: number
  readonly #backlog: number
  readonly #timeout: number
  #changes: FeedLedgerChange[] | undefined
  #failure: Error | undefined
  #closed = false
  #coldThrough = 0
  readonly #controllers = new Set<AbortController>()
  #sequence = 0
  #active = 0
  #exploration: IterableIterator<string> | undefined
  #stats = {
    published: 0,
    candidatePairs: 0,
    shortlistedPairs: 0,
    skippedCommonTerms: 0,
    classifierCalls: 0,
    fallbackCalls: 0,
    evictions: 0,
    nudges: 0,
  }

  constructor(options: KnowledgeFeedRouterOptions) {
    if (options.history && !options.ledger)
      throw new Error('Cold feed history requires a durable ledger')
    if (options.classify && options.ledger && !options.loadPublication && !options.history) {
      throw new Error('Durable classification requires an exact publication reader')
    }
    this.#options = options
    this.#sequence = options.ledger?.sequence ?? 0
    // Check the retained alert index on each actor's first safe boundary after restart.
    this.#lastGlobal = this.#sequence
    this.#classifierBatchSize = bounded(options.classifierBatchSize, 32, 1024)
    this.#queueLimit = bounded(options.queueLimit, 64, 1024)
    this.#concurrency = bounded(options.classifierConcurrency, 4, 64)
    this.#backlog = bounded(options.classifierBacklog, 16, 1024)
    this.#timeout = bounded(options.classifierTimeoutMs, 5000, 120_000)
  }

  #healthy(): void {
    if (this.#closed) throw new Error('discovery feed is closed')
    if (this.#failure) throw this.#failure
  }

  #batch<T>(fn: () => T): T {
    this.#healthy()
    if (!this.#options.ledger || this.#changes) return fn()
    this.#changes = []
    try {
      const result = fn()
      if (this.#changes.length) this.#options.ledger.apply(this.#changes)
      return result
    } catch (error) {
      this.#failure = new Error(
        'durable discovery feed projection failed; reopen from retained evidence',
        { cause: error },
      )
      throw this.#failure
    } finally {
      this.#changes = undefined
    }
  }

  #record(change: FeedLedgerChange): void {
    this.#changes?.push(change)
  }

  #exposedTo(subject: string): Set<string> {
    return new Set([
      ...(this.#reviewers.get(subject) ?? []),
      ...(this.#options.ledger?.exposedTo(subject) ?? []),
    ])
  }

  #tokens(text: string): Set<string> {
    return new Set([...new Set(this.#options.tokenize(text.slice(0, 4000)))].slice(0, 128))
  }

  /** The host binds the actual task. Re-registration with the same task is a no-op. */
  register(actorId: string, context: string): void {
    this.#batch(() => this.#register(actorId, context))
  }

  #register(actorId: string, context: string): void {
    const previous = this.#recipients.get(actorId)
    const compact = context.slice(0, 4000)
    if (previous?.context === compact) return
    const retained = this.#options.ledger?.pending(actorId, compact, this.#queueLimit)
    this.#record({ kind: 'context', actorId, context: compact })
    if (previous) {
      for (const term of previous.terms) remove(this.#interests, term, actorId)
      for (const key of previous.queue.keys()) this.#unqueue(key, actorId)
    }
    const actor: Recipient = {
      context: compact,
      generation: ++this.#sequence,
      terms: this.#tokens(compact),
      queue: new Map(),
      arrivals: new Set(),
      lastNudge: -Infinity,
      lastGlobal: 0,
      reviewedKeys: previous?.reviewedKeys ?? new Set(),
      acknowledged: previous?.acknowledged ?? new Set(),
    }
    this.#recipients.set(actorId, actor)
    for (const term of actor.terms) add(this.#interests, term, actorId)
    // Preserve previously admitted semantic-only routes across a controller restart.
    for (const item of retained?.items ?? []) {
      if (item.reason === 'global-alert') {
        actor.arrivals.add(item.revision)
        continue
      }
      if (this.#options.ledger?.publicationSequence(item.key, item.revision) !== undefined)
        this.#admit(actorId, item)
      else this.#record({ kind: 'drop', actorId, key: item.key, revision: item.revision })
    }
    if (retained && this.#options.ledger && this.#options.classify) {
      let after: string | null = null
      for (;;) {
        const unresolved = this.#options.ledger.unresolved(
          actorId,
          compact,
          after,
          this.#classifierBatchSize,
        )
        if (!unresolved.length) break
        for (const item of unresolved) {
          const hot = this.#posts.get(item.key)
          const source = hot ? undefined : this.#options.history?.find(item.key)
          const post =
            hot ??
            (source && {
              publication: source,
              sequence: item.sequence,
              terms: [],
            })
          if (post?.publication.revision === item.revision) {
            this.#schedule({
              post,
              candidates: [
                { actorId, context: compact, generation: actor.generation, score: item.score },
              ],
            })
          } else {
            this.#record({ kind: 'classified', actorId, key: item.key, revision: item.revision })
          }
        }
        after = unresolved[unresolved.length - 1]!.key
      }
    }
    const seed = new Set(
      this.#options.broadcast ? this.#posts.keys() : (this.#addressed.get(actorId) ?? []),
    )
    for (const term of actor.terms) {
      const keys = this.#terms.get(term)
      if (!keys || (this.#posts.size >= 64 && keys.size > this.#posts.size * 0.9)) continue
      for (const key of keys) seed.add(key)
    }
    const after = retained?.after ?? 0
    const { history, ledger, broadcast, classify, loadPublication } = this.#options
    const ranked = classify && !broadcast && (history || loadPublication)
    const consider = (post: PublicationState, score: number) => {
      const { revision } = post.publication
      if (ranked) {
        if (actor.acknowledged.has(revision) || ledger?.acknowledged(actorId, revision)) return
        if (score > 0) this.#stats.candidatePairs++
        this.#route(post, [{ actorId, context: compact, generation: actor.generation, score }])
      } else if (score >= NORMAL) {
        this.#enqueue(actorId, post, score, broadcast ? 'broadcast' : 'interest')
      }
    }
    // Bound vocabulary-disjoint exploration just as for a new publication.
    if (ranked) {
      let inspected = 0
      let sampled = 0
      for (const { publication, sequence } of this.#posts.values()) {
        if (++inspected > 8 || sampled === 2) break
        if (sequence <= after || publication.globalAlert || publication.authorId === actorId)
          continue
        if (seed.has(publication.key)) continue
        seed.add(publication.key)
        sampled++
      }
    }
    for (const key of seed) {
      const post = this.#posts.get(key)!
      if (
        post.publication.globalAlert ||
        post.publication.authorId === actorId ||
        (retained && post.sequence <= retained.after && !post.priorities?.has(actorId))
      )
        continue
      const priority = post.priorities?.get(actorId)
      if (priority) this.#enqueue(actorId, post, priority.score, priority.reason)
      else consider(post, broadcast ? 1 : this.#score(post, actor))
    }
    // Commit backfill with the context watermark. A restart before the first
    // read must not turn an unexamined assignment into a completed one.
    if (history && ledger && after < this.#coldThrough) {
      for (const publication of history.candidates(compact, this.#queueLimit)) {
        if (this.#posts.has(publication.key) || publication.authorId === actorId) continue
        const sequence = ledger.publicationSequence(publication.key, publication.revision)
        if (sequence !== undefined && sequence > after)
          consider({ publication, sequence, terms: [] }, 1)
      }
    }
  }

  unregister(actorId: string): void {
    if (this.#closed || this.#failure) return
    this.#batch(() => this.#unregister(actorId))
  }

  #unregister(actorId: string): void {
    const actor = this.#recipients.get(actorId)
    if (!actor) return
    for (const term of actor.terms) remove(this.#interests, term, actorId)
    for (const key of actor.queue.keys()) this.#unqueue(key, actorId)
    for (const key of actor.reviewedKeys) remove(this.#reviewers, key, actorId)
    this.#recipients.delete(actorId)
    this.#record({ kind: 'offline', actorId, sequence: this.#sequence })
  }

  remove(key: string): void {
    this.#batch(() => this.#remove(key))
  }

  #remove(key: string): void {
    this.#globalItems.delete(key)
    const post = this.#posts.get(key)
    if (!post) {
      this.#record({ kind: 'remove', key })
      return
    }
    for (const actorId of post.queuedFor ?? []) {
      const actor = this.#recipients.get(actorId)
      actor?.queue.delete(key)
      actor?.arrivals.delete(post.publication.revision)
    }
    this.#forget(post)
    this.#record({ kind: 'remove', key })
  }

  #forget(post: PublicationState): void {
    const key = post.publication.key
    for (const term of post.terms) remove(this.#terms, term, key)
    for (const actorId of post.priorities?.keys() ?? []) remove(this.#addressed, actorId, key)
    this.#posts.delete(key)
  }

  /** Reconstruct a projection from authoritative current pages; never resurrect removed revisions. */
  reconcile(publications: Iterable<FeedPublication>): void {
    const absent = new Set(this.#options.ledger?.publications() ?? this.#posts.keys())
    for (const publication of publications) {
      absent.delete(publication.key)
      this.#batch(() => this.#publish(publication, true))
    }
    for (const key of absent) this.remove(key)
  }

  publish(publication: FeedPublication): void {
    this.#batch(() => this.#publish(publication))
  }

  /** A committed batch shares one ledger transaction; never batch unrelated run scopes. */
  publishMany(publications: readonly FeedPublication[]): void {
    this.#batch(() => {
      for (const publication of publications) this.#publish(publication)
    })
  }

  #publish(publication: FeedPublication, recovered = false): void {
    const previous = this.#posts.get(publication.key)
    if (previous?.publication.revision === publication.revision) return
    const retainedSequence = this.#options.ledger?.publicationSequence(
      publication.key,
      publication.revision,
    )
    if (this.#options.history && retainedSequence !== undefined && !previous) {
      this.#coldThrough = Math.max(this.#coldThrough, retainedSequence)
      return
    }
    if (previous || retainedSequence === undefined) this.remove(publication.key)
    const sequence = retainedSequence ?? ++this.#sequence
    const global =
      retainedSequence === undefined &&
      publication.globalAlert === true &&
      !recovered &&
      !!publication.authorId?.trim() &&
      this.#options.allowGlobalAlert?.(publication) === true
    if (retainedSequence === undefined) {
      this.#record({
        kind: 'publication',
        key: publication.key,
        revision: publication.revision,
        sequence,
        ...(publication.authorId ? { authorId: publication.authorId } : {}),
        ...(global ? { globalAlert: true } : {}),
        ...(recovered && publication.globalAlert === true && this.#options.allowGlobalAlert
          ? { globalAlertUnverified: true }
          : {}),
      })
    }
    if (global) {
      this.#lastGlobal = sequence
      if (!this.#options.ledger)
        this.#globalItems.set(publication.key, {
          key: publication.key,
          revision: publication.revision,
          score: 2,
          reason: 'global-alert',
          sequence,
        })
    }
    const priorities = new Map<string, { score: number; reason: RoutedFeedItem['reason'] }>()
    for (const actorId of publication.recipients ?? [])
      priorities.set(actorId, { score: 2, reason: 'addressed' })
    for (const subject of new Set(publication.dependencies ?? [])) {
      for (const actorId of this.#exposedTo(subject))
        if (!priorities.has(actorId)) priorities.set(actorId, { score: 1.3, reason: 'dependency' })
    }
    for (const subject of new Set(publication.contradictions ?? [])) {
      for (const actorId of this.#exposedTo(subject))
        priorities.set(actorId, { score: 2, reason: 'counterevidence' })
    }
    if (publication.invalidated)
      for (const subject of new Set([publication.key, ...(publication.subjects ?? [])])) {
        for (const actorId of this.#exposedTo(subject))
          priorities.set(actorId, { score: 2, reason: 'addressed' })
      }
    const compact = {
      ...publication,
      text: publication.text.slice(0, 4000),
      recipients: priorities.size ? [...priorities.keys()] : undefined,
    }
    // Only outstanding classifier jobs need text. Keep one bounded token list and exact
    // references in the long-lived index, never a second copy of the knowledge page.
    const reference = {
      key: compact.key,
      revision: compact.revision,
      authorId: compact.authorId,
      subjects: compact.subjects,
      invalidated: compact.invalidated,
      globalAlert: global,
    }
    const post: PublicationState = {
      publication: reference,
      terms: [...this.#tokens(compact.text)],
      sequence,
      priorities: priorities.size ? priorities : undefined,
    }
    if (this.#options.history && this.#posts.size >= 4096) {
      const oldest = this.#posts.values().next().value!
      this.#coldThrough = Math.max(this.#coldThrough, oldest.sequence)
      this.#forget(oldest)
    }
    this.#posts.set(publication.key, post)
    this.#stats.published++
    if (global) return
    for (const term of post.terms) add(this.#terms, term, publication.key)
    for (const [actorId, priority] of priorities) {
      add(this.#addressed, actorId, publication.key)
      if (actorId !== publication.authorId)
        this.#enqueue(actorId, post, priority.score, priority.reason)
    }
    if (this.#options.broadcast) {
      for (const actorId of this.#recipients.keys()) {
        if (actorId !== publication.authorId && !priorities.has(actorId))
          this.#enqueue(actorId, post, 1, 'broadcast')
      }
      return
    }
    const possible = new Map<string, number>()
    for (const term of post.terms) {
      const actors = this.#interests.get(term)
      if (!actors) continue
      // Ubiquitous interests do not select recipients on their own in a wide swarm.
      if (this.#common(actors.size)) {
        this.#stats.skippedCommonTerms++
        continue
      }
      const weight = this.#weight(actors.size)
      for (const actorId of actors) possible.set(actorId, (possible.get(actorId) ?? 0) + weight)
    }
    const candidates: ScoredCandidate[] = []
    for (const [actorId, weight] of possible) {
      if (actorId === publication.authorId || priorities.has(actorId)) continue
      const actor = this.#recipients.get(actorId)!
      candidates.push({
        actorId,
        context: actor.context,
        generation: actor.generation,
        score: 1 - Math.exp(-weight),
      })
    }
    this.#stats.candidatePairs += candidates.length
    const selected = candidates
    // A small semantic exploration lane can catch disjoint-vocabulary matches.
    if (this.#options.classify && this.#recipients.size) {
      const selectedIds = new Set(selected.map((candidate) => candidate.actorId))
      let sampled = 0
      // Overlap with the lexical shortlist and the publisher should not consume our two
      // exploration slots. Bound lookup as well as inference even in a dense audience.
      for (let i = 0; sampled < 2 && i < Math.min(8, this.#recipients.size); i++) {
        this.#exploration ??= this.#recipients.keys()
        let next = this.#exploration.next()
        if (next.done) {
          this.#exploration = this.#recipients.keys()
          next = this.#exploration.next()
        }
        if (next.done) break
        const actorId = next.value
        if (actorId === publication.authorId || priorities.has(actorId) || selectedIds.has(actorId))
          continue
        const actor = this.#recipients.get(actorId)!
        selected.push({ actorId, context: actor.context, generation: actor.generation, score: 0 })
        selectedIds.add(actorId)
        sampled++
      }
    }
    this.#route(post, selected, compact)
  }

  #route(post: PublicationState, selected: ScoredCandidate[], publication?: FeedPublication): void {
    this.#stats.shortlistedPairs += selected.length
    if (selected.length === 0) return
    if (!this.#options.classify)
      this.#apply({ post, publication, candidates: selected }, undefined, 'interest')
    else
      for (let offset = 0; offset < selected.length; offset += this.#classifierBatchSize) {
        const batch = selected.slice(offset, offset + this.#classifierBatchSize)
        for (const candidate of batch) {
          this.#record({
            kind: 'classify',
            actorId: candidate.actorId,
            item: {
              key: post.publication.key,
              revision: post.publication.revision,
              score: candidate.score,
              reason: 'interest',
              sequence: post.sequence,
            },
          })
        }
        this.#schedule({ post, publication, candidates: batch })
      }
  }

  #schedule(job: RouteJob): void {
    // Workers often arrive together. Only extend a waiting batch for the same
    // exact input, never one already submitted to the decision provider.
    if (job.candidates.length === 1) {
      const candidate = job.candidates[0]!
      const waiting = this.#jobs.find(
        (queued) =>
          queued.post.sequence === job.post.sequence &&
          queued.post.publication.key === job.post.publication.key &&
          queued.post.publication.revision === job.post.publication.revision &&
          queued.candidates.length < this.#classifierBatchSize &&
          !queued.candidates.some((c) => c.actorId === candidate.actorId),
      )
      if (waiting) {
        waiting.candidates.push(candidate)
        return
      }
    }
    if (this.#jobs.length >= this.#backlog) {
      this.#stats.fallbackCalls++
      this.#apply(job, undefined, 'fallback')
    } else {
      const queued: RouteJob = job
      queued.timer = setTimeout(() => {
        const index = this.#jobs.indexOf(queued)
        if (index < 0) return
        this.#jobs.splice(index, 1)
        this.#stats.fallbackCalls++
        try {
          this.#apply(queued, undefined, 'fallback')
        } catch {
          /* failure retained by #batch */
        }
      }, this.#timeout)
      this.#jobs.push(queued)
      this.#pump()
    }
  }

  #common(frequency: number): boolean {
    return this.#recipients.size >= 64 && frequency > Math.max(32, this.#recipients.size * 0.9)
  }

  #weight(frequency: number): number {
    if (this.#recipients.size < 8) return 1.1
    return 0.4 + Math.log((this.#recipients.size + 1) / (frequency + 1))
  }

  #score(post: PublicationState, actor: Recipient): number {
    let weight = 0
    for (const term of post.terms)
      if (actor.terms.has(term)) {
        if (this.#posts.size >= 64 && (this.#terms.get(term)?.size ?? 0) > this.#posts.size * 0.9)
          continue
        const frequency = this.#interests.get(term)?.size ?? 0
        if (!this.#common(frequency)) weight += this.#weight(frequency)
      }
    return 1 - Math.exp(-weight)
  }

  #current(post: PublicationState): boolean {
    const hot = this.#posts.get(post.publication.key)
    if (hot) return hot === post
    return (
      this.#options.ledger?.publicationSequence(post.publication.key, post.publication.revision) ===
      post.sequence
    )
  }

  #apply(
    job: RouteJob,
    scores: Readonly<Record<string, number>> | undefined,
    reason: RoutedFeedItem['reason'],
  ): void {
    if (this.#closed || this.#failure) return
    this.#batch(() => this.#applyBatch(job, scores, reason))
  }

  #applyBatch(
    job: RouteJob,
    scores: Readonly<Record<string, number>> | undefined,
    reason: RoutedFeedItem['reason'],
  ): void {
    if (!this.#current(job.post)) return
    for (const candidate of job.candidates) {
      if (this.#recipients.get(candidate.actorId)?.generation !== candidate.generation) continue
      if (reason !== 'interest')
        this.#record({
          kind: 'classified',
          actorId: candidate.actorId,
          key: job.post.publication.key,
          revision: job.post.publication.revision,
        })
      const score = scores?.[candidate.actorId]
      const valid = typeof score === 'number' && Number.isFinite(score) && score >= 0 && score <= 2
      const selected = valid ? score : candidate.score
      if (selected >= NORMAL)
        this.#enqueue(
          candidate.actorId,
          job.post,
          selected,
          valid ? 'classified' : reason === 'classified' ? 'fallback' : reason,
        )
    }
  }

  #pump(): void {
    const classify = this.#options.classify
    if (!classify || this.#closed || this.#failure) return
    while (this.#active < this.#concurrency && this.#jobs.length) {
      const job = this.#jobs.shift()!
      clearTimeout(job.timer)
      if (!this.#current(job.post)) continue
      this.#active++
      this.#stats.classifierCalls++
      const controller = new AbortController()
      this.#controllers.add(controller)
      let decided = false
      const fallback = () => {
        if (decided) return
        decided = true
        this.#stats.fallbackCalls++
        try {
          this.#apply(job, undefined, 'fallback')
        } catch {
          /* failure retained by #batch */
        }
      }
      const timer = setTimeout(() => {
        controller.abort()
        fallback()
      }, this.#timeout)
      // A timed-out provider retains its physical slot until settlement; a hung provider cannot
      // cause unbounded fan-out. Further publications use the bounded backlog/fallback.
      void Promise.resolve()
        .then(async () => {
          const publication =
            job.publication ??
            this.#options.history?.find(job.post.publication.key) ??
            (await this.#options.loadPublication?.(job.post.publication))
          if (
            !publication ||
            publication.key !== job.post.publication.key ||
            publication.revision !== job.post.publication.revision
          )
            throw new Error('Exact classifier input unavailable')
          if (
            this.#closed ||
            this.#failure ||
            controller.signal.aborted ||
            !this.#current(job.post)
          )
            throw new Error('Stale classifier job')
          const current = job.candidates.filter(
            (candidate) =>
              this.#recipients.get(candidate.actorId)?.generation === candidate.generation,
          )
          return current.length ? classify(publication, current, controller.signal) : {}
        })
        .then((scores) => {
          if (decided) return
          decided = true
          try {
            this.#apply(job, scores, 'classified')
          } catch {
            /* failure retained by #batch */
          }
        }, fallback)
        .finally(() => {
          this.#controllers.delete(controller)
          clearTimeout(timer)
          this.#active--
          this.#pump()
        })
    }
  }

  #unqueue(key: string, actorId: string): void {
    const post = this.#posts.get(key)
    if (post?.queuedFor?.delete(actorId) && !post.queuedFor.size) post.queuedFor = undefined
  }

  #enqueue(
    actorId: string,
    post: PublicationState,
    score: number,
    reason: RoutedFeedItem['reason'],
  ): void {
    this.#admit(actorId, {
      key: post.publication.key,
      revision: post.publication.revision,
      score,
      reason,
      sequence: post.sequence,
    })
  }

  #admit(actorId: string, item: RoutedFeedItem): void {
    const actor = this.#recipients.get(actorId)
    if (
      actor?.acknowledged.has(item.revision) ||
      this.#options.ledger?.acknowledged(actorId, item.revision)
    )
      return
    if (!actor) {
      this.#record({ kind: 'queue', actorId, item })
      return
    }
    const existing = actor.queue.get(item.key)
    if (existing?.revision === item.revision && existing.score >= item.score) return
    this.#record({ kind: 'queue', actorId, item })
    actor.queue.set(item.key, item)
    const post = this.#posts.get(item.key)
    if (post) (post.queuedFor ??= new Set()).add(actorId)
    if (actor.queue.size > this.#queueLimit) {
      // Only the worst item is needed. Avoid sorting and allocating the entire inbox
      // on every admitted publication once the queue is saturated.
      let worst = item
      for (const candidate of actor.queue.values())
        if (compare(candidate, worst) > 0) worst = candidate
      actor.queue.delete(worst.key)
      actor.arrivals.delete(worst.revision)
      this.#unqueue(worst.key, actorId)
      this.#stats.evictions++
      if (worst === item) return
    }
    actor.arrivals.add(item.revision)
  }

  /** Acknowledgement is explicit; an offered result is not evidence of use. */
  acknowledge(actorId: string, revisions: ReadonlySet<string>): void {
    this.#batch(() => {
      const actor = this.#recipients.get(actorId)
      if (!actor) return
      for (const revision of revisions) {
        if (!this.#options.ledger) actor.acknowledged.add(revision)
        this.#record({ kind: 'ack', actorId, revision })
      }
      for (const [key, item] of actor.queue)
        if (revisions.has(item.revision)) {
          actor.queue.delete(key)
          actor.arrivals.delete(item.revision)
          this.#unqueue(key, actorId)
          this.#record({ kind: 'drop', actorId, key, revision: item.revision })
          this.#rememberExposure(actorId, actor, key, item.revision)
        }
    })
  }

  peek(actorId: string, limit = 8): readonly RoutedFeedItem[] {
    this.#healthy()
    const actor = this.#recipients.get(actorId)
    if (!actor) return []
    if (!Number.isInteger(limit) || limit < 1) return []
    const count = Math.min(limit, this.#queueLimit)
    if (this.#options.ledger) {
      return this.#options.ledger.pending(actorId, actor.context, count)?.items ?? []
    }
    const candidates = [...actor.queue.values()]
    for (const item of this.#globalItems.values()) {
      if (
        !actor.acknowledged.has(item.revision) &&
        this.#posts.get(item.key)?.publication.authorId !== actorId
      )
        candidates.push(item)
    }
    return candidates.sort(compare).slice(0, count)
  }

  #rememberExposure(
    actorId: string,
    actor: Recipient,
    key: string,
    revision: string,
    subjects?: readonly string[],
  ): void {
    const source = this.#posts.get(key)?.publication ?? this.#options.history?.find(key)
    for (const subject of [
      key,
      ...(subjects ?? (source?.revision === revision ? source.subjects : undefined) ?? []),
    ]) {
      if (this.#options.ledger) {
        this.#record({ kind: 'expose', actorId, subject })
        continue
      }
      actor.reviewedKeys.delete(subject)
      actor.reviewedKeys.add(subject)
      add(this.#reviewers, subject, actorId)
    }
    while (actor.reviewedKeys.size > 256) {
      const oldest = actor.reviewedKeys.values().next().value!
      actor.reviewedKeys.delete(oldest)
      remove(this.#reviewers, oldest, actorId)
    }
  }

  offered(actorId: string, items: readonly FeedEdge[]): void {
    this.#batch(() => this.#offered(actorId, items))
  }

  #offered(actorId: string, items: readonly FeedEdge[]): void {
    const actor = this.#recipients.get(actorId)
    if (!actor) return
    for (const item of items) {
      actor.arrivals.delete(item.revision)
      this.#rememberExposure(actorId, actor, item.key, item.revision, item.subjects)
      const current = this.#posts.get(item.key)
      if (current?.sequence === this.#lastGlobal && current.publication.revision === item.revision)
        actor.lastGlobal = this.#lastGlobal
      if (current?.publication.invalidated && current.publication.revision !== item.revision) {
        this.#enqueue(actorId, current, 2, 'addressed')
      }
    }
  }

  /** Observe a source read or retrieval without claiming the agent used it. */
  observe(actorId: string, items: readonly FeedEdge[]): void {
    this.#batch(() => {
      const actor = this.#recipients.get(actorId)
      if (!actor) return
      for (const item of items)
        this.#rememberExposure(actorId, actor, item.key, item.revision, item.subjects)
    })
  }

  get policyId(): string {
    return (
      this.#options.policyId ??
      (this.#options.broadcast ? 'broadcast-v1' : 'publication-routing-v1')
    )
  }

  get durableCursors(): boolean {
    return this.#options.ledger !== undefined
  }

  /** The receipt digest is an opaque, actor-bound cursor; store only this batch. */
  offerCursor(actorId: string, cursor: string, items: readonly FeedEdge[]): void {
    if (!this.#options.ledger) throw new Error('durable feed ledger required')
    this.#batch(() => {
      this.#offered(actorId, items)
      this.#record({
        kind: 'offer',
        actorId,
        cursor,
        items: items.map(({ key, revision }) => ({ key, revision })),
      })
    })
  }

  acknowledgeCursor(actorId: string, cursor: string): void {
    this.#healthy()
    const ledger = this.#options.ledger
    if (!ledger) throw new Error('durable feed ledger required')
    this.acknowledge(actorId, new Set(ledger.offer(actorId, cursor).map((item) => item.revision)))
  }

  close(): void {
    this.#closed = true
    for (const job of this.#jobs.splice(0)) clearTimeout(job.timer)
    for (const controller of this.#controllers) controller.abort()
  }

  /** Arrival-gated advisory. Idle polling does not repeatedly nag the agent. */
  nudge(actorId: string): { count: number; urgent: number } | undefined {
    this.#healthy()
    const actor = this.#recipients.get(actorId)
    if (!actor || (!actor.arrivals.size && actor.lastGlobal >= this.#lastGlobal)) return undefined
    const pending = this.peek(actorId, this.#queueLimit)
    if (
      !pending.some(
        (item) =>
          actor.arrivals.has(item.revision) ||
          (item.reason === 'global-alert' && item.sequence > actor.lastGlobal),
      )
    ) {
      actor.lastGlobal = this.#lastGlobal
      actor.arrivals.clear()
      return undefined
    }
    const now = this.#options.now?.() ?? Date.now()
    const urgent = pending.filter((item) => item.score >= URGENT).length
    if (now - actor.lastNudge < (urgent ? 15_000 : 60_000)) return undefined
    actor.lastNudge = now
    actor.lastGlobal = this.#lastGlobal
    actor.arrivals.clear()
    this.#stats.nudges++
    return { count: pending.length, urgent }
  }

  stats() {
    return {
      ...this.#stats,
      agents: this.#recipients.size,
      posts: this.#posts.size,
      activeClassifications: this.#active,
      queuedClassifications: this.#jobs.length,
    }
  }
}
