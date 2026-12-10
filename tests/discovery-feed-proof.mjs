// Direct, no-inference proof of the committed routing core. Run with:
// node --experimental-strip-types tests/discovery-feed-proof.mjs
import assert from 'node:assert/strict'
import { performance } from 'node:perf_hooks'
import { KnowledgeFeedRouter } from '../src/discovery-feed.ts'

const tokenize = (text) =>
  text
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length > 1)
const token = (n) => 'topic' + n.toString(36).padStart(5, '0')
const actor = (n) => 'a' + n
const post = (key, revision, text, authorId, extra = {}) => ({
  key,
  revision,
  text,
  authorId,
  ...extra,
})
const quantile = (xs, p) =>
  xs.slice().sort((a, b) => a - b)[Math.min(xs.length - 1, Math.ceil(p * xs.length) - 1)]

for (const n of [128, 256, 512, 1000]) {
  const router = new KnowledgeFeedRouter({ tokenize })
  for (let i = 0; i < n; i++)
    router.register(
      actor(i),
      'shared project research ' + token(Math.floor(i / 8)) + ' individual' + i,
    )
  const times = []
  const started = performance.now()
  for (let i = 0; i < n; i++)
    for (let j = 0; j < 4; j++) {
      const t = performance.now()
      router.publish(
        post(
          i + '/' + j,
          'v:' + i + ':' + j,
          'shared project research new finding ' + token(Math.floor(i / 8)),
          actor(i),
        ),
      )
      times.push(performance.now() - t)
    }
  const publicationMs = performance.now() - started
  let tp = 0,
    fp = 0,
    fn = 0
  const readStart = performance.now()
  await Promise.all(
    Array.from({ length: n }, async (_, i) => {
      const expected = new Set(
        Array.from({ length: 8 }, (_, j) => Math.floor(i / 8) * 8 + j)
          .filter((k) => k < n && k !== i)
          .flatMap((k) => Array.from({ length: 4 }, (_, j) => k + '/' + j)),
      )
      for (const item of router.peek(actor(i), 64)) {
        if (expected.delete(item.key)) tp++
        else fp++
      }
      fn += expected.size
    }),
  )
  assert.equal(fp, 0)
  assert.equal(fn, 0)
  const stats = router.stats()
  console.log(
    JSON.stringify({
      n,
      publications: n * 4,
      publicationMs,
      p95RouteMs: quantile(times, 0.95),
      p99RouteMs: quantile(times, 0.99),
      allReadMs: performance.now() - readStart,
      tp,
      fp,
      fn,
      allToAll: n * 4 * (n - 1),
      ...stats,
    }),
  )
}

// Lifecycle, late join, duplicate revision, ack, retraction, bounded queue and reconciliation.
{
  const r = new KnowledgeFeedRouter({ tokenize, now: () => 0, queueLimit: 2 })
  r.publish(post('old', 'old1', 'modular inverse', 'publisher'))
  r.register('late', 'modular inverse')
  assert.equal(r.peek('late')[0].revision, 'old1')
  assert.deepEqual(r.nudge('late'), { count: 1, urgent: 0 })
  assert.equal(r.nudge('late'), undefined)
  r.acknowledge('late', new Set(['old1']))
  assert.deepEqual(r.peek('late'), [])
  r.register('late', 'other work')
  r.publish(
    post('old', 'old2', 'refutation no overlapping terms', 'publisher', { invalidated: true }),
  )
  assert.equal(r.peek('late')[0].reason, 'addressed')
  r.publish(
    post('old', 'old2', 'refutation no overlapping terms', 'publisher', { invalidated: true }),
  )
  assert.equal(r.peek('late').length, 1)
  r.remove('old')
  assert.equal(r.peek('late').length, 0)
  for (const k of ['a', 'b', 'c']) r.publish(post(k, k + '1', 'other work', 'publisher'))
  assert.equal(r.peek('late').length, 2)
  assert.equal(r.stats().evictions, 1)
  r.reconcile([post('b', 'b2', 'other work', 'publisher')])
  assert.deepEqual(
    r.peek('late').map((x) => x.revision),
    ['b2'],
  )
}

// The original 32-recipient cap lost 16 of these 48 valid destinations.
{
  const r = new KnowledgeFeedRouter({ tokenize, classifierBatchSize: 32 })
  for (let i = 0; i < 256; i++)
    r.register(actor(i), 'project ' + (i < 48 ? 'specialized' : 'other'))
  r.publish(post('narrow', 'n1', 'specialized finding', 'publisher'))
  assert.equal(Array.from({ length: 256 }, (_, i) => r.peek(actor(i))).flat().length, 48)
}

// Explicit alerts require a host-authorized writer. Read each outcome through the same inbox.
{
  const readers = Array.from({ length: 128 }, (_, i) => actor(i))
  const r = new KnowledgeFeedRouter({
    tokenize,
    allowGlobalAlert: (p) => p.authorId === 'director',
  })
  for (const id of readers)
    r.register(id, 'shared project ' + (Number(id.slice(1)) < 64 ? 'storage' : 'network'))
  r.register('director', 'shared project')
  r.publish(post('common', 'common1', 'shared project', 'director'))
  r.publish(post('forged', 'forged1', 'opaque', 'peer', { globalAlert: true }))
  r.publish(post('global', 'global1', 'opaque', 'director', { globalAlert: true }))
  r.publish(post('broad', 'broad1', 'storage', 'peer'))
  const detected = (key) =>
    readers.filter((id) => r.peek(id).some((item) => item.key === key)).length
  assert.equal(detected('common'), 0)
  assert.equal(detected('forged'), 0)
  assert.equal(detected('broad'), 64)
  assert.equal(detected('global'), 128)
  assert.equal(
    r.peek('director').some((item) => item.key === 'global'),
    false,
  )
  r.register('late', 'orthogonal')
  assert.equal(r.nudge('late').urgent, 1)
  const [item] = r.peek('late')
  assert.equal(item.reason, 'global-alert')
  r.acknowledge('late', new Set([item.revision]))
  assert.deepEqual(r.peek('late'), [])
  r.remove('global')
  assert.equal(detected('global'), 0)
  console.log(
    JSON.stringify({
      globalAlert: {
        eligible: 128,
        delivered: 128,
        misses: 0,
        forgedOffers: 0,
        unflaggedOffers: 0,
      },
      lexicalAudience: { eligible: 64, delivered: 64 },
    }),
  )
}

// Gold relevance uses an independently supplied synonym label. Each new report explores at most
// two recipients. Count every omitted positive in the denominator, including plausible misses.
{
  const labelled = new Set(['a0', 'a3', 'a4', 'a7'])
  const readers = Array.from({ length: 8 }, (_, i) => actor(i))
  const batches = []
  const lexical = new KnowledgeFeedRouter({ tokenize })
  const routed = new KnowledgeFeedRouter({
    tokenize,
    classify: async (p, candidates) => {
      batches.push(candidates.map((c) => c.actorId))
      return Object.fromEntries(
        candidates.map((c) => [
          c.actorId,
          p.text.includes('platter') && c.context.includes('database') ? 1 : 0,
        ]),
      )
    },
  })
  for (const r of [lexical, routed]) {
    for (const id of readers)
      r.register(id, labelled.has(id) ? 'database persistence' : 'observational astronomy')
    for (let i = 0; i < 4; i++)
      r.publish(post('field' + i, 'field-v' + i, 'platter journal corruption', 'publisher'))
  }
  await new Promise((resolve) => setImmediate(resolve))
  const counts = (router) => {
    let tp = 0,
      fp = 0,
      fn = 0,
      tn = 0
    for (const id of readers)
      for (let i = 0; i < 4; i++) {
        const offered = router.peek(id).some((item) => item.key === 'field' + i)
        if (labelled.has(id)) {
          if (offered) tp++
          else fn++
        } else if (offered) fp++
        else tn++
      }
    return { tp, fp, fn, tn }
  }
  assert.deepEqual(counts(lexical), { tp: 0, fp: 0, fn: 16, tn: 16 })
  assert.deepEqual(counts(routed), { tp: 4, fp: 0, fn: 12, tn: 16 })
  assert.ok(batches.every((batch) => batch.length <= 2))
  assert.deepEqual(new Set(batches.flat()), new Set(readers))
  console.log(
    JSON.stringify({
      semanticOnly: {
        opportunities: 32,
        lexical: counts(lexical),
        withClassifier: counts(routed),
        sampledPairs: batches.flat().length,
      },
    }),
  )
}

// Bounded async classifier: classify all plausible candidates in chunks, never
// turn a timeout into unbounded physical provider concurrency.
{
  const batches = []
  const r = new KnowledgeFeedRouter({
    tokenize,
    classifierBatchSize: 16,
    classifierConcurrency: 2,
    classify: async (_, candidates) => {
      batches.push(candidates.length)
      return Object.fromEntries(candidates.map((x) => [x.actorId, x.score > 0 ? 1 : 0]))
    },
  })
  for (let i = 0; i < 256; i++)
    r.register(actor(i), 'project ' + (i < 48 ? 'specialized' : 'other'))
  r.publish(post('narrow', 'n1', 'specialized finding', 'publisher'))
  await new Promise((resolve) => setTimeout(resolve, 20))
  assert.equal(Array.from({ length: 256 }, (_, i) => r.peek(actor(i))).flat().length, 48)
  assert.ok(batches.every((n) => n <= 16))
  assert.equal(r.stats().activeClassifications, 0)
}
{
  let active = 0,
    peak = 0
  const r = new KnowledgeFeedRouter({
    tokenize,
    classifierConcurrency: 1,
    classifierBacklog: 1,
    classifierTimeoutMs: 15,
    classify: async (_, candidates, signal) => {
      active++
      peak = Math.max(peak, active)
      try {
        return await new Promise((resolve, reject) => {
          if (signal.aborted) reject(new Error('timeout'))
          else signal.addEventListener('abort', () => reject(new Error('timeout')), { once: true })
        })
      } finally {
        active--
      }
    },
  })
  r.register('receiver', 'topic one')
  r.publish(post('x', 'x1', 'topic one', 'p'))
  r.publish(post('x', 'x2', 'topic one', 'p'))
  r.publish(post('y', 'y1', 'topic one', 'p'))
  await new Promise((resolve) => setTimeout(resolve, 60))
  assert.equal(peak, 1)
  assert.deepEqual(new Set(r.peek('receiver').map((x) => x.revision)), new Set(['x2', 'y1']))
  assert.ok(r.stats().fallbackCalls >= 2)
  assert.equal(r.stats().activeClassifications, 0)
}
{
  const releases = []
  const r = new KnowledgeFeedRouter({
    tokenize,
    classifierConcurrency: 2,
    classifierTimeoutMs: 1000,
    classify: async (_, candidates) =>
      await new Promise((resolve) =>
        releases.push(() => resolve(Object.fromEntries(candidates.map((x) => [x.actorId, 2])))),
      ),
  })
  r.register('recipient', 'old interest')
  r.publish(post('p', 'rev1', 'old interest', 'source'))
  await Promise.resolve()
  r.register('recipient', 'different assignment')
  r.publish(post('p', 'rev2', 'different assignment', 'source'))
  await Promise.resolve()
  releases[0]()
  releases[1]()
  await new Promise((resolve) => setTimeout(resolve, 5))
  assert.deepEqual(
    r.peek('recipient').map((x) => x.revision),
    ['rev2'],
  )
}

// A publication racing receipt persistence must not disappear from the next nudge.
{
  const r = new KnowledgeFeedRouter({ tokenize, now: () => 100000 })
  r.register('r', 'modular inverse')
  r.publish(post('old', 'old1', 'modular inverse', 'p'))
  const old = r.peek('r')
  r.publish(post('fresh', 'new1', 'modular inverse', 'p'))
  r.offered('r', old)
  assert.ok(r.nudge('r'))
  r.publish(post('old', 'old2', 'unrelated refutation', 'p', { invalidated: true }))
  assert.equal(r.peek('r')[0].revision, 'old2')
  assert.equal(r.peek('r')[0].reason, 'addressed')
}
console.log(
  'PASS: deterministic routing, bounded classifier, stale-result fencing, late join and exposure-retraction lifecycle.',
)

{
  const router = new KnowledgeFeedRouter({ tokenize, broadcast: true })
  router.register('reader', 'independent assignment')
  router.publish(post('science', 'version-one', 'disjoint vocabulary', 'writer'))
  router.register('late', 'different terms')
  for (const actorId of ['reader', 'late']) {
    assert.equal(router.peek(actorId)[0]?.reason, 'broadcast')
    router.acknowledge(actorId, new Set(['version-one']))
    assert.deepEqual(router.peek(actorId), [])
  }
}
