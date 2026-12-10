/** Derived, run-local discovery routing. Knowledge pages remain the record owner. */
export interface FeedPublication {
  readonly key: string
  readonly revision: string
  readonly text: string
  readonly authorId?: string
  /** Explicit addressing is advisory, never supervisor authority. */
  readonly recipients?: readonly string[]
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
    | 'broadcast'
    | 'interest'
    | 'classified'
    | 'fallback'
    | 'addressed'
    | 'dependency'
    | 'counterevidence'
  readonly sequence: number
}

export type FeedEdge = Pick<RoutedFeedItem, 'key' | 'revision'>
export type FeedLedgerChange =
  | { kind: 'context'; actorId: string; context: string }
  | { kind: 'offline'; actorId: string; sequence: number }
  | { kind: 'publication'; key: string; revision: string; sequence: number }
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
  /** Immutable policy identity retained by the consumer's retrieval receipts. */
  readonly policyId?: string
  readonly ledger?: KnowledgeFeedLedger
  /** Resolve exact canonical input only when replaying interrupted classifications. */
  readonly loadPublication?: (edge: FeedEdge) => Promise<FeedPublication | undefined>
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
  lastNudge: number
  reviewedKeys: Set<string>
  acknowledged: Set<string>
}

interface PublicationState {
  publication: Omit<FeedPublication, 'text' | 'dependencies' | 'contradictions'>
  terms: readonly string[]
  sequence: number
  queuedFor: Set<string>
  priorities: Map<string, { score: number; reason: RoutedFeedItem['reason'] }>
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
    if (options.classify && options.ledger && !options.loadPublication) {
      throw new Error('Durable classification requires an exact publication reader')
    }
    this.#options = options
    this.#sequence = options.ledger?.sequence ?? 0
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
      for (const key of previous.queue.keys()) this.#posts.get(key)?.queuedFor.delete(actorId)
    }
    const actor: Recipient = {
      context: compact,
      generation: ++this.#sequence,
      terms: this.#tokens(compact),
      queue: new Map(),
      arrivals: new Set(),
      lastNudge: -Infinity,
      reviewedKeys: previous?.reviewedKeys ?? new Set(),
      acknowledged: previous?.acknowledged ?? new Set(),
    }
    this.#recipients.set(actorId, actor)
    for (const term of actor.terms) add(this.#interests, term, actorId)
    // Preserve previously admitted semantic-only routes across a controller restart.
    for (const item of retained?.items ?? []) {
      const post = this.#posts.get(item.key)
      if (post?.publication.revision === item.revision)
        this.#enqueue(actorId, post, item.score, item.reason)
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
          const post = this.#posts.get(item.key)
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
    // Seed from the current board, without replaying every historical event.
    for (const key of seed) {
      const post = this.#posts.get(key)!
      if (
        post.publication.authorId === actorId ||
        (retained && post.sequence <= retained.after && !post.priorities.has(actorId))
      )
        continue
      const priority = post.priorities.get(actorId)
      const score = priority?.score ?? (this.#options.broadcast ? 1 : this.#score(post, actor))
      if (score >= NORMAL)
        this.#enqueue(
          actorId,
          post,
          score,
          priority?.reason ?? (this.#options.broadcast ? 'broadcast' : 'interest'),
        )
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
    for (const key of actor.queue.keys()) this.#posts.get(key)?.queuedFor.delete(actorId)
    for (const key of actor.reviewedKeys) remove(this.#reviewers, key, actorId)
    this.#recipients.delete(actorId)
    this.#record({ kind: 'offline', actorId, sequence: this.#sequence })
  }

  remove(key: string): void {
    this.#batch(() => this.#remove(key))
  }

  #remove(key: string): void {
    const post = this.#posts.get(key)
    if (!post) {
      this.#record({ kind: 'remove', key })
      return
    }
    for (const actorId of post.queuedFor) {
      const actor = this.#recipients.get(actorId)
      actor?.queue.delete(key)
      actor?.arrivals.delete(post.publication.revision)
    }
    for (const term of post.terms) remove(this.#terms, term, key)
    for (const actorId of post.publication.recipients ?? []) remove(this.#addressed, actorId, key)
    this.#posts.delete(key)
    this.#record({ kind: 'remove', key })
  }

  /** Reconstruct a projection from authoritative current pages; never resurrect removed revisions. */
  reconcile(publications: readonly FeedPublication[]): void {
    this.#batch(() => this.#reconcile(publications))
  }

  #reconcile(publications: readonly FeedPublication[]): void {
    const keys = new Set(publications.map((post) => post.key))
    for (const key of new Set([
      ...this.#posts.keys(),
      ...(this.#options.ledger?.publications() ?? []),
    ]))
      if (!keys.has(key)) this.remove(key)
    for (const post of publications) this.publish(post)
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

  #publish(publication: FeedPublication): void {
    const previous = this.#posts.get(publication.key)
    if (previous?.publication.revision === publication.revision) return
    const retainedSequence = this.#options.ledger?.publicationSequence(
      publication.key,
      publication.revision,
    )
    if (previous || retainedSequence === undefined) this.remove(publication.key)
    const sequence = retainedSequence ?? ++this.#sequence
    this.#record({
      kind: 'publication',
      key: publication.key,
      revision: publication.revision,
      sequence,
    })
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
    const recipients = new Set(priorities.keys())
    const compact = {
      ...publication,
      text: publication.text.slice(0, 4000),
      recipients: [...recipients],
    }
    // Only outstanding classifier jobs need text. Keep one bounded token list and exact
    // references in the long-lived index, never a second copy of the knowledge page.
    const reference = {
      key: compact.key,
      revision: compact.revision,
      authorId: compact.authorId,
      recipients: compact.recipients,
      subjects: compact.subjects,
      invalidated: compact.invalidated,
    }
    const post: PublicationState = {
      publication: reference,
      terms: [...this.#tokens(compact.text)],
      sequence,
      queuedFor: new Set(),
      priorities,
    }
    this.#posts.set(publication.key, post)
    this.#stats.published++
    for (const term of post.terms) add(this.#terms, term, publication.key)
    const addressed = recipients
    for (const actorId of addressed) {
      add(this.#addressed, actorId, publication.key)
      const priority = priorities.get(actorId)!
      if (actorId !== publication.authorId)
        this.#enqueue(actorId, post, priority.score, priority.reason)
    }
    if (this.#options.broadcast) {
      for (const actorId of this.#recipients.keys()) {
        if (actorId !== publication.authorId && !addressed.has(actorId))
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
      if (actorId === publication.authorId || addressed.has(actorId)) continue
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
    if (this.#options.classify && this.#recipients.size > 1) {
      const selectedIds = new Set(selected.map((candidate) => candidate.actorId))
      for (let i = 0; i < Math.min(2, this.#recipients.size); i++) {
        this.#exploration ??= this.#recipients.keys()
        let next = this.#exploration.next()
        if (next.done) {
          this.#exploration = this.#recipients.keys()
          next = this.#exploration.next()
        }
        if (next.done) break
        const actorId = next.value
        if (actorId === publication.authorId || addressed.has(actorId) || selectedIds.has(actorId))
          continue
        const actor = this.#recipients.get(actorId)!
        selected.push({ actorId, context: actor.context, generation: actor.generation, score: 0 })
        selectedIds.add(actorId)
      }
    }
    this.#stats.shortlistedPairs += selected.length
    if (selected.length === 0) return
    if (!this.#options.classify)
      this.#apply({ post, publication: compact, candidates: selected }, undefined, 'interest')
    else
      for (let offset = 0; offset < selected.length; offset += this.#classifierBatchSize) {
        const batch = selected.slice(offset, offset + this.#classifierBatchSize)
        for (const candidate of batch) {
          this.#record({
            kind: 'classify',
            actorId: candidate.actorId,
            item: {
              key: compact.key,
              revision: compact.revision,
              score: candidate.score,
              reason: 'interest',
              sequence,
            },
          })
        }
        this.#schedule({ post, publication: compact, candidates: batch })
      }
  }

  #schedule(job: RouteJob): void {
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
    if (this.#posts.get(job.post.publication.key) !== job.post) return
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
      if (this.#posts.get(job.post.publication.key) !== job.post) continue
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
            job.publication ?? (await this.#options.loadPublication?.(job.post.publication))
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
            this.#posts.get(publication.key) !== job.post
          )
            throw new Error('Stale classifier job')
          return classify(publication, job.candidates, controller.signal)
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

  #enqueue(
    actorId: string,
    post: PublicationState,
    score: number,
    reason: RoutedFeedItem['reason'],
  ): void {
    const actor = this.#recipients.get(actorId)
    if (
      !actor ||
      actor.acknowledged.has(post.publication.revision) ||
      this.#options.ledger?.acknowledged(actorId, post.publication.revision)
    )
      return
    const item = {
      key: post.publication.key,
      revision: post.publication.revision,
      score,
      reason,
      sequence: post.sequence,
    }
    const existing = actor.queue.get(item.key)
    if (existing?.revision === item.revision && existing.score >= score) return
    this.#record({ kind: 'queue', actorId, item })
    actor.queue.set(item.key, item)
    post.queuedFor.add(actorId)
    if (actor.queue.size > this.#queueLimit) {
      // Only the worst item is needed. Avoid sorting and allocating the entire inbox
      // on every admitted publication once the queue is saturated.
      let worst = item
      for (const candidate of actor.queue.values())
        if (compare(candidate, worst) > 0) worst = candidate
      actor.queue.delete(worst.key)
      actor.arrivals.delete(worst.revision)
      this.#posts.get(worst.key)?.queuedFor.delete(actorId)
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
          this.#posts.get(key)?.queuedFor.delete(actorId)
          this.#record({ kind: 'drop', actorId, key, revision: item.revision })
          this.#rememberExposure(actorId, actor, key)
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
    return [...actor.queue.values()].sort(compare).slice(0, count)
  }

  #rememberExposure(actorId: string, actor: Recipient, key: string): void {
    this.#record({ kind: 'expose', actorId, subject: key })
    for (const subject of this.#posts.get(key)?.publication.subjects ?? [])
      this.#record({ kind: 'expose', actorId, subject })
    actor.reviewedKeys.delete(key)
    actor.reviewedKeys.add(key)
    add(this.#reviewers, key, actorId)
    for (const subject of this.#posts.get(key)?.publication.subjects ?? []) {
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
      this.#rememberExposure(actorId, actor, item.key)
      const current = this.#posts.get(item.key)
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
      for (const item of items) this.#rememberExposure(actorId, actor, item.key)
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
      this.#record({ kind: 'offer', actorId, cursor, items })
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
    if (!actor || !actor.arrivals.size || !actor.queue.size) return undefined
    const now = this.#options.now?.() ?? Date.now()
    const urgent = [...actor.queue.values()].filter((item) => item.score >= URGENT).length
    if (now - actor.lastNudge < (urgent ? 15_000 : 60_000)) return undefined
    actor.lastNudge = now
    actor.arrivals.clear()
    this.#stats.nudges++
    return { count: actor.queue.size, urgent }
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
