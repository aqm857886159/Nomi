import assert from 'node:assert/strict'
import test from 'node:test'
import { compareShortFilmReports, createShortFilmCap, readBalancePair } from './short-film-cap.mjs'
import { meteredModel, digest, prompts, summarizeRuns } from './short-film-metrics.mjs'
import { meterRehearsal } from './short-film-wire.mjs'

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
// Exercise the real in-memory collector and its metered stand-in. The third
// turn varies between an ordinary reply, compaction and a branch summary.
function project(n) {
  const contents = []
  const turns = prompts.map((prompt, i) => {
    const sentAt = 1000 * i
    const usage = { input: 90, cacheRead: 10, cacheWrite: 0, output: 1,
      cost: { input: 0.001, output: 0, cacheWrite: 0, cacheRead: 0, total: 0.001 } }
    contents.push({ role: 'user', parts: [{ text: prompt }] })
    const requests = []
    function add(summary) {
      const startedAt = sentAt + 10 + requests.length * 20
      const body = { contents: summary ? [{ role: 'user', parts: [{ text: 'summary' }] }] : structuredClone(contents) }
      requests.push({ startedAt, endedAt: startedAt + 10, body, protocol: 'gemini', cacheReported: true,
        ...(summary ? { summary: { type: summary, usage } }
          : { assistant: { role: 'assistant', model: meteredModel, provider: 'apimart', timestamp: startedAt, usage } }) })
    }
    if (i === 2 && n !== 1) add(n ? 'branch_summary' : 'compaction')
    add()
    if (!i) {
      contents.push({ role: 'user', parts: [{ functionResponse: { name: 'look', response: { ok: true } } }] })
      add()
      contents.pop() // Continuation starts after the tool response was removed from the old prefix.
    }
    contents.push({ role: 'model', parts: [{ text: 'reply' }] })
    return { prompt, requests, sentAt, firstVisibleAt: sentAt + 60 + n, endedAt: sentAt + 100, savedAt: sentAt + 120 }
  })
  return { mode: 'rehearsal', via: identity.via, revision: 'a'.repeat(40), session: digest('run' + n),
    media: [20, 21, 22, 23].map(fingerprint), turns }
}

let fixtures
async function collect() {
  const runs = [0, 1, 2].map(project)
  const base = { ...summarizeRuns(runs), startingCut: fingerprint(17) }
  const reports = new Map()
  for (const task of ['short-film', 'mid-chat', 'phone-photo', 'photo-control']) {
    reports.set(task, await meterRehearsal(task, base, runs))
  }
  return { report(seed, task) {
    const result = structuredClone(reports.get(task))
    result.revision = seed.toString(16).padStart(40, '0')
    result.samples.forEach((s, i) => {
      s.session = result.budget.trials[i].session = fingerprint(seed * 10 + i)
    })
    return result
  } }
}
const comparisons = () => (fixtures ??= collect())

test('comparison rejects missing receipts and contradictory individual measurements', async () => {
  const { report } = await comparisons()
  const accepted = []
  function reject(task, change) {
    const a = report(7, task), b = report(8, task)
    change(b, b.samples[0])
    if (compareShortFilmReports(a, b).comparable) accepted.push(String(change))
  }
  for (const change of [
    (_, s) => { delete s.posts[3].kind },
    (_, s) => { s.posts[3].kind = 'dialogue' },
    (_, s) => { s.posts[0].kind = 'retry' },
    (_, s) => { delete s.breaks },
    (_, s) => { s.breaks = [] },
    (_, s) => { s.breaks.pop() },
    (_, s) => { delete s.posts[1].prefixChanged },
    (_, s) => { delete s.breaks[0].field },
    (_, s) => { s.breaks[0].request = 99 },
    (_, s) => { delete s.all.waste },
    (_, s) => { s.turns[0].waste.missedCost++ },
    (_, s) => { s.posts[1].endedMs = s.turns[0].wallMs + 1 },
    (_, s) => { s.turns[1].firstTextMs = 1 },
    (_, s) => { s.posts[2].sentOffsetMs = 1 },
    (_, s) => { s.posts[3].sentOffsetMs++ },
    (_, s) => { s.turns[2].persistedMs = 1 },
    (_, s) => { s.posts[4].endedMs = Infinity },
    (_, s) => { delete s.turns[0].waitingMs },
    (_, s) => { s.turns[1].usageUsd++ },
    (_, s) => { s.edits.cacheRead++ },
    (_, s) => { s.all.waitingMs++ },
    (_, s) => { s.all.wallMs++ },
    (_, s) => { s.edits.persistedMs++ },
    (_, s) => { s.all.usageUsd++ },
    (_, s) => { s.turns[2].summaryRequests-- },
    (_, s) => { s.turns[2].summaryUsd = 0 },
    (_, s) => { s.posts[3].usageUsd = 1e-12 },
    (_, s) => { delete s.posts[4].usageUsd },
    (_, s) => { s.posts[2].cacheRead = 11 },
    (_, s) => { delete s.posts[1].cacheHitRatio },
    r => { delete r.medians.edits },
    r => { r.medians.turns[1].waste.missCount++ },
    r => { r.medians.all.summaryUsd++ },
    r => { delete r.medians.all.persistedMs },
    r => { delete r.balance },
    r => { r.balance.synthetic = false },
    r => { r.balance.afterSeq-- },
    r => { r.balance.fetchedAt[1] = r.balance.fetchedAt[0] + 59_999 },
    r => { r.balance.elapsedMs = 59_999 },
    r => { r.balance.firstUsd = -1 },
    r => { r.balance.secondUsd = Infinity },
    r => { r.balance.billedUsd = 0 },
    r => { r.status = 'stopped' },
  ]) reject('short-film', change)
  reject('mid-chat', (_, s) => { s.edits.usageUsd++ })
  reject('phone-photo', (_, s) => { s.posts[0].requestBytes = 4_000_000 })
  reject('phone-photo', (_, s) => { s.posts[0].sameOpeningImage = true })
  reject('phone-photo', (_, s) => { s.posts[0].usageUsd = 1e-12 })
  reject('phone-photo', (_, s) => { for (const p of s.posts) p.imageBytes = p.openingImageBytes = 10 })
  reject('photo-control', (_, s) => { s.posts[0].imageBytes = 2 })
  const old = [report(7, 'short-film'), report(8, 'short-film')]
  for (const r of old) r.model = r.budget.model = 'old'
  assert.deepEqual(compareShortFilmReports(...old), { comparable: false, label: '不可比', reason: 'metered_model_changed' })
  assert.deepEqual(accepted, [])
})

test('comparison keeps qualified like-for-like data and explicitly rejects mismatches without reporting a gain', async () => {
  const { report } = await comparisons()
  for (const task of ['short-film', 'mid-chat', 'phone-photo', 'photo-control']) {
    assert.deepEqual(compareShortFilmReports(report(7, task), report(8, task)), { comparable: true, label: '可比' })
  }
  for (const [task, change] of [
    ['short-film', r => { r.task = 'mid-chat' }],
    ['short-film', r => { r.model = 'another' }],
    ['short-film', r => { r.media.reverse() }],
    ['short-film', r => { r.provider = 'another' }],
    ['short-film', r => { r.samples[0].via = 'fetch' }],
    ['short-film', r => { r.samples[1].posts.find(p => p.turn === 2).turn = 1 }],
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
