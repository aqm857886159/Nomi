import assert from 'node:assert/strict'
import test from 'node:test'
import { compareShortFilmReports, createShortFilmCap, readBalancePair } from './short-film-cap.mjs'

const identity = { provider: 'apimart', model: 'fixture-chat', protocol: 'gemini', via: 'rehearsal-vendor' }
const create = () => createShortFilmCap({ ...identity, modelKey: identity.model })
const request = upperMicroUsd => ({ ...identity, upperMicroUsd })

test('three sequential trials stop at both ceilings and keep estimates separate from all reservations', () => {
  const cap = create()
  const initial = cap.snapshot()
  const sequences = []
  for (let n = 1; n <= 3; n++) {
    const trial = cap.startTrial(n)
    for (const amount of [125_000, 100_000, 75_000]) {
      const hold = trial.reserve(request(amount))
      sequences.push(hold.seq)
      const beforeSend = cap.snapshot()
      assert.equal(beforeSend.trials.at(-1).attempts.at(-1).status, 'held')
      assert.equal(beforeSend.trials.at(-1).attempts.at(-1).upperMicroUsd, amount)
      hold.settle({ estimatedMicroUsd: 200 })
      assert.equal(beforeSend.trials.at(-1).attempts.at(-1).status, 'held')
    }
    assert.equal(trial.finish().reservedMicroUsd, 300_000)
  }
  const report = cap.snapshot()
  assert.deepEqual(sequences, [1, 2, 3, 4, 5, 6, 7, 8, 9])
  assert.equal(report.status, 'complete')
  assert.equal(report.reservedMicroUsd, 900_000)
  assert.equal(report.estimatedMicroUsd, 1_800)
  assert.equal(report.billedUsd, null)
  assert.equal(initial.trials.length, 0)
  assert.throws(() => { report.trials[0].attempts[0].upperMicroUsd = 1 }, TypeError)
  assert.throws(() => report.trials.pop(), TypeError)
  assert.throws(() => cap.startTrial(4))
  assert.equal(cap.snapshot().reservedMicroUsd, 900_000)
})

test('a retry one micro-dollar above the remainder never reaches the simulated sender', () => {
  const cap = create()
  const trial = cap.startTrial(1)
  let sends = 0
  function send(amount) {
    const hold = trial.reserve(request(amount))
    sends++
    hold.settle({ estimatedMicroUsd: 1 })
  }
  send(250_000)
  assert.throws(() => send(50_001), /single_cap_exceeded/)
  assert.throws(() => send(1))
  assert.equal(sends, 1)
  assert.equal(cap.snapshot().reservedMicroUsd, 250_000)
  assert.equal(cap.snapshot().status, 'stopped')
  assert.throws(() => cap.startTrial(2))
})

test('unknown or invalid upper price and a changed route are rejected before dispatch', () => {
  for (const patch of [
    ...[undefined, null, 0, -1, 0.5, '1', Infinity, NaN, 300_001, Number.MAX_SAFE_INTEGER + 1].map(upperMicroUsd => ({ upperMicroUsd })),
    { provider: 'other' }, { model: 'other' }, { protocol: 'openai' }, { via: 'fetch' },
  ]) {
    const cap = create()
    const trial = cap.startTrial(1)
    assert.throws(() => trial.reserve({ ...request(100), ...patch }))
    assert.equal(cap.snapshot().reservedMicroUsd, 0)
    assert.equal(cap.snapshot().status, 'stopped')
  }
  assert.throws(() => createShortFilmCap({ ...identity, modelKey: '' }))
  assert.throws(() => createShortFilmCap({ ...identity, modelKey: identity.model, protocol: 'image' }))
})

test('no parallel trial, overlapping call, replay or outstanding receipt can be counted complete', () => {
  const cap = create()
  assert.throws(() => cap.startTrial(2))
  const trial = cap.startTrial(1)
  assert.throws(() => cap.startTrial(1))
  assert.throws(() => cap.startTrial(2))
  const hold = trial.reserve(request(11))
  assert.throws(() => trial.reserve(request(1)))
  assert.throws(() => trial.finish())
  hold.settle({ estimatedMicroUsd: 10 })
  assert.throws(() => hold.settle({ estimatedMicroUsd: 1 }))
  trial.finish()
  assert.throws(() => trial.reserve(request(1)))
  assert.throws(() => cap.startTrial(1))
  assert.equal(cap.snapshot().reservedMicroUsd, 11)
})

test('missing, failed and inconsistent receipts retain the whole reservation and stop later sends', () => {
  for (const value of [null, undefined, 0, 3.5, '1', NaN, 71]) {
    const cap = create()
    const trial = cap.startTrial(1)
    const hold = trial.reserve(request(70))
    if (value === null) hold.fail()
    else assert.throws(() => hold.settle({ estimatedMicroUsd: value }))
    assert.throws(() => trial.reserve(request(1)))
    assert.throws(() => cap.startTrial(2))
    const state = cap.snapshot()
    assert.equal(state.status, 'stopped')
    assert.equal(state.reservedMicroUsd, 70)
    assert.equal(state.estimatedMicroUsd, null)
    assert.equal(state.trials[0].attempts[0].status, 'failed')
    assert.equal(state.billedUsd, null)
  }
})

test('two synthetic balances are sampled a full minute apart even if a timer returns early', async t => {
  let now = 0
  const reads = [], delays = []
  t.mock.method(performance, 'now', () => now)
  t.mock.method(globalThis, 'setTimeout', (callback, ms) => {
    delays.push(ms)
    now += delays.length === 1 ? ms - 200 : ms
    queueMicrotask(callback)
  })
  const snapshot = await readBalancePair(async () => {
    reads.push(now)
    now += 25
    return { remainUsd: reads.length === 1 ? 2.1 : 2.4, fetchedAt: now, unlimited: false, topUpUrl: 'private' }
  })
  assert.deepEqual(reads, [0, 60_025])
  assert.deepEqual(delays, [60_000, 200])
  assert.deepEqual(snapshot, { firstUsd: 2.1, secondUsd: 2.4, elapsedMs: 60_000, billedUsd: null })
  await assert.rejects(readBalancePair(() => ({ remainUsd: 2, fetchedAt: 1, unlimited: false })), /stale_balance/)
  await assert.rejects(readBalancePair(() => null), /missing_balance/)
  await assert.rejects(readBalancePair(() => { throw Error('private') }), { message: 'missing_balance' })
  const zero = await readBalancePair(() => 0)
  assert.equal(zero.secondUsd, 0)
})

const fingerprint = id => id.toString(16).padStart(64, '0')
function report(seed, task = 'short-film') {
  const photo = task === 'phone-photo'
  const rounds = task === 'short-film' ? 3 : 2
  const cap = create()
  for (let i = 0; i < 3; i++) {
    const trial = cap.startTrial(i + 1, fingerprint(seed * 10 + i))
    for (let j = 0; j < rounds; j++) trial.reserve(request(1)).settle({ estimatedMicroUsd: 1 })
    trial.finish()
  }
  const stats = n => ({ firstTextMs: 56, wallMs: 99 * n, requests: n, usageUsd: n * 0.02,
    promptTokens: 20 * n, cacheRead: 5 * n, cacheHitRatio: 0.25, billedUsd: null })
  const options = photo ? { arm: 'photo' } : { startingCut: fingerprint(17) }
  return {
    task, synthetic: true, source: 'wire', budget: cap.snapshot(), ...identity, mode: 'rehearsal', revision: seed.toString(16).padStart(40, '0'),
    ...options, ...(task === 'mid-chat' ? { historyDigest: fingerprint(18) } : {}),
    medians: { turns: Array.from({ length: rounds }, () => stats(1)), all: stats(rounds) },
    media: photo ? [fingerprint(20)] : [20, 21, 22, 23].map(fingerprint),
    promptDigests: Array.from({ length: rounds }, (_, i) => fingerprint(30 + i)),
    samples: Array.from({ length: 3 }, (_, j) => ({
      session: fingerprint(seed * 10 + j), protocol: 'gemini', system: fingerprint(1),
      tools: fingerprint(2), thinking: fingerprint(3),
      turns: Array.from({ length: rounds }, () => stats(1)),
      all: stats(rounds),
      mode: 'rehearsal', via: identity.via, ...(photo ? { arm: 'photo' } : {}),
      posts: Array.from({ length: rounds }, (_, i) => ({ turn: i + 1, seq: j * rounds + i + 1,
        startedMs: 1, endedMs: 90, requestBytes: 100, costSource: 'pi',
        ...(photo ? { sameOpeningImage: i ? true : null, imageBytes: 10, openingImageBytes: 10,
          promptTokens: 20, cacheRead: 5, cacheHitRatio: 0.25 } : {}) })),
    })),
  }
}

test('comparison keeps qualified like-for-like data and explicitly rejects mismatches without reporting a gain', () => {
  for (const task of ['short-film', 'mid-chat', 'phone-photo']) {
    assert.deepEqual(compareShortFilmReports(report(7, task), report(8, task)), { comparable: true, label: '可比' })
  }
  for (const [task, change] of [
    ['short-film', r => { r.task = 'mid-chat' }],
    ['short-film', r => { r.model = 'another' }],
    ['short-film', r => { r.media.reverse() }],
    ['short-film', r => { r.provider = 'another' }],
    ['short-film', r => { r.samples[0].via = 'fetch' }],
    ['short-film', r => { r.samples[1].posts[1].turn = 1 }],
    ['short-film', r => { r.samples.pop() }],
    ['short-film', r => { r.samples[0].session = r.samples[1].session }],
    ['short-film', r => { r.samples[0].session = fingerprint(70) }],
    ['short-film', r => { r.samples[1].turns[1].firstTextMs = null }],
    ['short-film', r => { r.samples[1].all.cacheHitRatio = null }],
    ['short-film', r => { r.samples[1].thinking = fingerprint(100) }],
    ['short-film', r => { r.samples[1].protocol = 'openai' }],
    ['short-film', r => { r.samples[0].posts[0].costSource = 'provider' }],
    ['short-film', r => { r.missing = ['raw provider usage'] }],
    ['short-film', r => { r.promptDigests.reverse() }],
    ['mid-chat', r => { delete r.historyDigest }],
    ['mid-chat', r => { r.historyDigest = fingerprint(51) }],
    ['mid-chat', r => { r.startingCut = fingerprint(52) }],
    ['phone-photo', r => { r.arm = 'text' }],
    ['phone-photo', r => { r.samples[0].posts[0].requestBytes = null }],
    ['phone-photo', r => { r.samples[0].posts[1].cacheRead = null }],
  ]) {
    const changed = structuredClone(report(8, task))
    change(changed)
    const result = compareShortFilmReports(report(7, task), changed)
    assert.equal(result.label, '不可比')
    assert.equal(result.comparable, false)
    assert.ok(result.reason)
  }
})
