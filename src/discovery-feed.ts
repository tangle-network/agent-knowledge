/** Derived, run-local discovery routing. Knowledge pages remain the record owner. */
export interface FeedPublication {
  readonly key: string
  readonly revision: string
  readonly text: string
  readonly authorId?: string
  /** Explicit addressing is advisory, never supervisor authority. */
  readonly recipients?: readonly string[]
  readonly invalidated?: boolean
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
  readonly reason: 'interest' | 'classified' | 'fallback' | 'addressed'
  readonly sequence: number
}

export interface KnowledgeFeedRouterOptions {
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
}

interface PublicationState {
  publication: FeedPublication
  terms: Set<string>
  sequence: number
  queuedFor: Set<string>
}

interface ScoredCandidate extends FeedCandidate {
  generation: number
}

type RouteJob = { post: PublicationState; candidates: ScoredCandidate[]; timer?: ReturnType<typeof setTimeout> }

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
  #sequence = 0
  #active = 0
  #exploration: IterableIterator<string> | undefined
  #stats = { published: 0, candidatePairs: 0, shortlistedPairs: 0, skippedCommonTerms: 0, classifierCalls: 0, fallbackCalls: 0, evictions: 0, nudges: 0 }

  constructor(options: KnowledgeFeedRouterOptions) {
    this.#options = options
    this.#classifierBatchSize = bounded(options.classifierBatchSize, 32, 1024)
    this.#queueLimit = bounded(options.queueLimit, 64, 1024)
    this.#concurrency = bounded(options.classifierConcurrency, 4, 64)
    this.#backlog = bounded(options.classifierBacklog, 16, 1024)
    this.#timeout = bounded(options.classifierTimeoutMs, 5000, 120_000)
  }

  #tokens(text: string): Set<string> {
    return new Set([...new Set(this.#options.tokenize(text.slice(0, 4000)))].slice(0, 128))
  }

  /** The host binds the actual task. Re-registration with the same task is a no-op. */
  register(actorId: string, context: string): void {
    const previous = this.#recipients.get(actorId)
    const compact = context.slice(0, 4000)
    if (previous?.context === compact) return
    if (previous) {
      for (const term of previous.terms) remove(this.#interests, term, actorId)
      for (const key of previous.queue.keys()) this.#posts.get(key)?.queuedFor.delete(actorId)
    }
    const actor: Recipient = { context: compact, generation: ++this.#sequence, terms: this.#tokens(compact), queue: new Map(), arrivals: new Set(), lastNudge: -Infinity, reviewedKeys: previous?.reviewedKeys ?? new Set() }
    this.#recipients.set(actorId, actor)
    for (const term of actor.terms) add(this.#interests, term, actorId)
    const seed = new Set(this.#addressed.get(actorId) ?? [])
    for (const term of actor.terms) for (const key of this.#terms.get(term) ?? []) seed.add(key)
    // Seed from the current board, without replaying every historical event.
    for (const key of seed) {
      const post = this.#posts.get(key)!
      if (post.publication.authorId === actorId) continue
      const addressed = post.publication.recipients?.includes(actorId) === true
      const score = addressed ? 2 : this.#score(post, actor)
      if (score >= NORMAL) this.#enqueue(actorId, post, score, addressed ? 'addressed' : 'interest')
    }
  }

  unregister(actorId: string): void {
    const actor = this.#recipients.get(actorId)
    if (!actor) return
    for (const term of actor.terms) remove(this.#interests, term, actorId)
    for (const key of actor.queue.keys()) this.#posts.get(key)?.queuedFor.delete(actorId)
    for (const key of actor.reviewedKeys) remove(this.#reviewers, key, actorId)
    this.#recipients.delete(actorId)
  }

  remove(key: string): void {
    const post = this.#posts.get(key)
    if (!post) return
    for (const actorId of post.queuedFor) {
      const actor = this.#recipients.get(actorId)
      actor?.queue.delete(key)
      actor?.arrivals.delete(post.publication.revision)
    }
    for (const term of post.terms) remove(this.#terms, term, key)
    for (const actorId of post.publication.recipients ?? []) remove(this.#addressed, actorId, key)
    this.#posts.delete(key)
  }

  /** Reconstruct a projection from authoritative current pages; never resurrect removed revisions. */
  reconcile(publications: readonly FeedPublication[]): void {
    const keys = new Set(publications.map((post) => post.key))
    for (const key of this.#posts.keys()) if (!keys.has(key)) this.remove(key)
    for (const post of publications) this.publish(post)
  }

  publish(publication: FeedPublication): void {
    const previous = this.#posts.get(publication.key)
    if (previous?.publication.revision === publication.revision) return
    this.remove(publication.key)
    const recipients = new Set(publication.recipients ?? [])
    if (publication.invalidated) for (const actorId of this.#reviewers.get(publication.key) ?? []) recipients.add(actorId)
    const compact = { ...publication, text: publication.text.slice(0, 4000), recipients: [...recipients] }
    const post: PublicationState = { publication: compact, terms: this.#tokens(compact.text), sequence: ++this.#sequence, queuedFor: new Set() }
    this.#posts.set(publication.key, post)
    this.#stats.published++
    for (const term of post.terms) add(this.#terms, term, publication.key)
    const addressed = recipients
    for (const actorId of addressed) {
      add(this.#addressed, actorId, publication.key)
      if (actorId !== publication.authorId) this.#enqueue(actorId, post, 2, 'addressed')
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
      candidates.push({ actorId, context: actor.context, generation: actor.generation, score: 1 - Math.exp(-weight) })
    }
    this.#stats.candidatePairs += candidates.length
    candidates.sort((a, b) => b.score - a.score || a.actorId.localeCompare(b.actorId))
    const selected = candidates
    // A small semantic exploration lane can catch disjoint-vocabulary matches.
    if (this.#options.classify && this.#recipients.size > 1) {
      const selectedIds = new Set(selected.map((candidate) => candidate.actorId))
      for (let i = 0; i < Math.min(2, this.#recipients.size); i++) {
        this.#exploration ??= this.#recipients.keys()
        let next = this.#exploration.next()
        if (next.done) { this.#exploration = this.#recipients.keys(); next = this.#exploration.next() }
        if (next.done) break
        const actorId = next.value
        if (actorId === publication.authorId || addressed.has(actorId) || selectedIds.has(actorId)) continue
        const actor = this.#recipients.get(actorId)!
        selected.push({ actorId, context: actor.context, generation: actor.generation, score: 0 })
        selectedIds.add(actorId)
      }
    }
    this.#stats.shortlistedPairs += selected.length
    if (selected.length === 0) return
    if (!this.#options.classify) this.#apply({ post, candidates: selected }, undefined, 'interest')
    else for (let offset = 0; offset < selected.length; offset += this.#classifierBatchSize) {
      this.#schedule({ post, candidates: selected.slice(offset, offset + this.#classifierBatchSize) })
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
        this.#apply(queued, undefined, 'fallback')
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
    for (const term of post.terms) if (actor.terms.has(term)) {
      const frequency = this.#interests.get(term)?.size ?? 0
      if (!this.#common(frequency)) weight += this.#weight(frequency)
    }
    return 1 - Math.exp(-weight)
  }

  #apply(job: RouteJob, scores: Readonly<Record<string, number>> | undefined, reason: RoutedFeedItem['reason']): void {
    if (this.#posts.get(job.post.publication.key) !== job.post) return
    for (const candidate of job.candidates) {
      if (this.#recipients.get(candidate.actorId)?.generation !== candidate.generation) continue
      const score = scores?.[candidate.actorId]
      const valid = typeof score === 'number' && Number.isFinite(score) && score >= 0 && score <= 2
      const selected = valid ? score : candidate.score
      if (selected >= NORMAL) this.#enqueue(candidate.actorId, job.post, selected, valid ? 'classified' : reason === 'classified' ? 'fallback' : reason)
    }
  }

  #pump(): void {
    const classify = this.#options.classify
    if (!classify) return
    while (this.#active < this.#concurrency && this.#jobs.length) {
      const job = this.#jobs.shift()!
      clearTimeout(job.timer)
      if (this.#posts.get(job.post.publication.key) !== job.post) continue
      this.#active++
      this.#stats.classifierCalls++
      const controller = new AbortController()
      let decided = false
      const fallback = () => {
        if (decided) return
        decided = true
        this.#stats.fallbackCalls++
        this.#apply(job, undefined, 'fallback')
      }
      const timer = setTimeout(() => { controller.abort(); fallback() }, this.#timeout)
      // A timed-out provider retains its physical slot until settlement; a hung provider cannot
      // cause unbounded fan-out. Further publications use the bounded backlog/fallback.
      void Promise.resolve().then(() => classify(job.post.publication, job.candidates, controller.signal)).then((scores) => {
        if (decided) return
        decided = true
        this.#apply(job, scores, 'classified')
      }, fallback).finally(() => {
        clearTimeout(timer)
        this.#active--
        this.#pump()
      })
    }
  }

  #enqueue(actorId: string, post: PublicationState, score: number, reason: RoutedFeedItem['reason']): void {
    const actor = this.#recipients.get(actorId)
    if (!actor) return
    const item = { key: post.publication.key, revision: post.publication.revision, score, reason, sequence: post.sequence }
    const existing = actor.queue.get(item.key)
    if (existing?.revision === item.revision && existing.score >= score) return
    actor.queue.set(item.key, item)
    post.queuedFor.add(actorId)
    if (actor.queue.size > this.#queueLimit) {
      const worst = [...actor.queue.values()].sort(compare).at(-1)!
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
    const actor = this.#recipients.get(actorId)
    if (!actor) return
    for (const [key, item] of actor.queue) if (revisions.has(item.revision)) {
      actor.queue.delete(key)
      actor.arrivals.delete(item.revision)
      this.#posts.get(key)?.queuedFor.delete(actorId)
      this.#rememberExposure(actorId, actor, key)
    }
  }

  peek(actorId: string, limit = 8): readonly RoutedFeedItem[] {
    const actor = this.#recipients.get(actorId)
    if (!actor) return []
    return [...actor.queue.values()].sort(compare).slice(0, limit)
  }

  #rememberExposure(actorId: string, actor: Recipient, key: string): void {
    actor.reviewedKeys.delete(key)
    actor.reviewedKeys.add(key)
    add(this.#reviewers, key, actorId)
    if (actor.reviewedKeys.size > 256) {
      const oldest = actor.reviewedKeys.values().next().value!
      actor.reviewedKeys.delete(oldest)
      remove(this.#reviewers, oldest, actorId)
    }
  }

  offered(actorId: string, items: readonly Pick<RoutedFeedItem, 'key' | 'revision'>[]): void {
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

  /** Arrival-gated advisory. Idle polling does not repeatedly nag the agent. */
  nudge(actorId: string): { count: number; urgent: number } | undefined {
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
    return { ...this.#stats, agents: this.#recipients.size, posts: this.#posts.size, activeClassifications: this.#active, queuedClassifications: this.#jobs.length }
  }
}
