import { middle } from './short-film-metrics.mjs'
import { reserve as reserveUpper, budget } from './budget.mjs'

// One in-memory owner for the whole batch. This grants no network or payment
// permission. Only the metered host can prove an upper price for the exact
// outgoing request, including any images, tools, thinking and extra outputs.
const batchBudget = () => budget('full', '.30', '.90')
const protocols = ['gemini', 'openai']
const positive = n => Number.isSafeInteger(n) && n > 0
const nonNegative = n => Number.isFinite(n) && n >= 0
const named = value => typeof value === 'string' && value.length > 0 && value.trim() === value
const sum = (rows, key) => rows.reduce((total, row) => total + row[key], 0)
const estimate = rows => rows.length && rows.every(row => positive(row.estimatedMicroUsd))
  ? sum(rows, 'estimatedMicroUsd') : null

export function createShortFilmCap({ provider, modelKey, protocol, via }) {
  // A scalar supplied by the caller cannot prove a provider's maximum charge.
  if (via !== 'rehearsal-vendor') throw Error('unproven_upper_bound')
  if (provider !== 'apimart' || !named(modelKey) || !protocols.includes(protocol)) {
    throw Error('invalid_assistant_route')
  }
  const ledger = batchBudget()
  const trials = []
  let active, inFlight, stopped
  function snapshotTrial(row) {
    return Object.freeze({
      trial: row.trial, session: row.session, status: row.status, reservedMicroUsd: row.spent,
      estimatedMicroUsd: estimate(row.attempts), billedUsd: null,
      attempts: Object.freeze(row.attempts.map(a => Object.freeze({ ...a }))),
    })
  }
  function snapshot() {
    const rows = trials.map(snapshotTrial)
    return Object.freeze({
      provider, model: modelKey, protocol, via,
      status: stopped ? 'stopped' : active ? 'running' : trials.length === 3 ? 'complete' : 'ready',
      reason: stopped ?? null, singleCapMicroUsd: ledger.single, totalCapMicroUsd: ledger.stage,
      reservedMicroUsd: ledger.spent, estimatedMicroUsd: estimate(rows), billedUsd: null,
      trials: Object.freeze(rows),
    })
  }
  function stop(reason) {
    stopped = reason
    active.status = 'stopped'
    if (inFlight) inFlight.status = 'failed'
    inFlight = undefined
  }
  function reject(reason) {
    stop(reason)
    throw Error(reason)
  }
  function startTrial(n, session) {
    if (stopped) throw Error(stopped)
    if (active || n !== trials.length + 1 || n > 3) throw Error('invalid_trial_order')
    const row = { trial: n, session, status: 'open', spent: 0, attempts: [] }
    trials.push(row)
    active = row
    function ready() {
      if (stopped) throw Error(stopped)
      if (active !== row || inFlight) throw Error('trial_not_ready')
    }
    // Call synchronously before EVERY transport attempt, including a retry
    // or compaction. An estimate is not a debit and never frees any headroom.
    function reserve(request) {
      ready()
      if (request?.model !== modelKey || request.provider !== provider || request.protocol !== protocol || request.via !== via) {
        reject('changed_assistant_route')
      }
      const { upperMicroUsd } = request
      if (!positive(upperMicroUsd)) reject('unproven_upper_bound')
      try {
        // Intentionally discard the refund callback: no final charge receipt.
        reserveUpper(ledger, row, upperMicroUsd)
      } catch (error) {
        reject(error.message)
      }
      const attempt = { seq: ledger.calls, upperMicroUsd, estimatedMicroUsd: null, status: 'held' }
      row.attempts.push(attempt)
      inFlight = attempt
      return Object.freeze({
        seq: attempt.seq,
        settle(receipt) {
          if (inFlight !== attempt) throw Error('reservation_not_active')
          const amount = receipt?.estimatedMicroUsd
          if (!positive(amount)) reject('missing_usage')
          if (amount > upperMicroUsd) reject('usage_above_reservation')
          attempt.estimatedMicroUsd = amount
          attempt.status = 'settled'
          inFlight = undefined
        },
        fail() {
          if (inFlight === attempt) stop('missing_receipt')
        },
      })
    }
    function finish() {
      ready()
      if (!row.attempts.length) throw Error('empty_trial')
      row.status = 'complete'
      active = undefined
      return snapshotTrial(row)
    }
    return Object.freeze({ reserve, finish })
  }
  return Object.freeze({ startTrial, snapshot })
}

// The existing Mac reader returns remainUsd directly. A host with a full
// snapshot must also supply a fresh timestamp. Never log its URL or errors.
async function observation(read) {
  try {
    const result = await read()
    if (nonNegative(result)) return { usd: result }
    if (result?.unlimited === false && nonNegative(result.remainUsd) && positive(result.fetchedAt)) {
      return { usd: result.remainUsd, at: result.fetchedAt }
    }
  } catch {
    throw Error('missing_balance')
  }
  throw Error('missing_balance')
}

export async function readBalancePair(read) {
  const first = await observation(read)
  const start = performance.now()
  let elapsedMs = 0
  while (elapsedMs < 60_000) {
    await new Promise(resolve => setTimeout(resolve, Math.ceil(60_000 - elapsedMs)))
    elapsedMs = performance.now() - start
  }
  const second = await observation(read)
  if ((first.at === undefined) !== (second.at === undefined) ||
      (first.at !== undefined && second.at - first.at < 60_000)) throw Error('stale_balance')
  return Object.freeze({ firstUsd: first.usd, secondUsd: second.usd, elapsedMs, billedUsd: null })
}

const fingerprint = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)
const list = (rows, valid) => Array.isArray(rows) && rows.length > 0 && Array.from(rows).every(valid)
const cache = row => positive(row?.promptTokens) && Number.isSafeInteger(row.cacheRead) &&
  row.cacheRead >= 0 && row.cacheRead <= row.promptTokens && nonNegative(row.cacheHitRatio) &&
  row.cacheHitRatio === row.cacheRead / row.promptTokens
const measured = row => cache(row) && nonNegative(row.firstTextMs) && nonNegative(row.wallMs) &&
  row.firstTextMs <= row.wallMs && positive(row.requests) && nonNegative(row.usageUsd) && row.usageUsd > 0 && row.billedUsd === null

function matchesMedian(rows, expected) {
  if (expected?.billedUsd !== null || !rows.every(measured)) return false
  const keys = ['firstTextMs', 'wallMs', 'requests', 'usageUsd', 'cacheRead', 'promptTokens', 'cacheHitRatio']
  const result = middle(rows.map(row => Object.fromEntries(keys.map(key => [key, row[key]]))))
  return keys.every(key => result[key] === expected[key])
}

// A diagnostic import cannot prove that a hold preceded each POST.
// Reconcile the local rehearsal's receipts before considering comparison.
export function completeReport(report) {
  const ledger = report?.budget, limits = batchBudget()
  if (report?.mode !== 'rehearsal' || report.synthetic !== true || report.source !== 'wire' ||
      report.via !== 'rehearsal-vendor' || report.provider !== 'apimart' ||
      ledger?.status !== 'complete' || ledger.reason !== null || ledger.billedUsd !== null ||
      ledger.model !== report.model || ledger.provider !== report.provider || ledger.via !== report.via ||
      ledger.singleCapMicroUsd !== limits.single || ledger.totalCapMicroUsd !== limits.stage ||
      !Array.isArray(ledger.trials) || ledger.trials.length !== 3 ||
      !Array.isArray(report.samples) || report.samples.length !== ledger.trials.length) return false
  let seq = 0
  for (const [i, row] of ledger.trials.entries()) {
    const sample = report.samples[i]
    if (row?.status !== 'complete' || row.trial !== i + 1 || row.session !== sample?.session ||
        row.billedUsd !== null || sample?.protocol !== ledger.protocol || sample?.all?.billedUsd !== null ||
        sample.via !== report.via || sample.mode !== report.mode || !Array.isArray(sample.posts) ||
        !Array.isArray(row.attempts) || sample.posts.length !== row.attempts.length ||
        row.reservedMicroUsd !== row.attempts.length || row.estimatedMicroUsd !== row.reservedMicroUsd ||
        row.reservedMicroUsd > limits.single) return false
    for (const [j, attempt] of row.attempts.entries()) {
      const post = sample.posts[j]
      if (attempt?.status !== 'settled' || attempt.upperMicroUsd !== 1 || attempt.estimatedMicroUsd !== 1 ||
          attempt.seq !== ++seq || post?.seq !== seq || !positive(post.requestBytes)) return false
    }
  }
  if (ledger.reservedMicroUsd !== seq || ledger.estimatedMicroUsd !== seq ||
      seq > limits.stage) return false
  const { task, media, samples, promptDigests, revision } = report
  const photo = task === 'phone-photo'
  if (!['short-film', 'mid-chat', 'phone-photo'].includes(task) || !named(report.model) ||
      (report.missing !== undefined && (!Array.isArray(report.missing) || report.missing.length)) ||
      typeof revision !== 'string' || !/^[a-f0-9]{40}$/.test(revision) ||
      !list(media, fingerprint) || !list(promptDigests, fingerprint) ||
      (task === 'short-film' && (media.length !== 4 || new Set(media).size !== 4 || promptDigests.length !== 3)) ||
      (task === 'mid-chat' && (media.length !== 4 || new Set(media).size !== 4 || promptDigests.length !== 2 || !fingerprint(report.historyDigest))) ||
      (photo ? media.length !== 1 || promptDigests.length !== 2 || !['photo', 'text'].includes(report.arm)
        : !fingerprint(report.startingCut))) return false
  if (!matchesMedian(samples.map(s => s.all), report.medians?.all) || !Array.isArray(report.medians.turns) ||
      report.medians.turns.length !== promptDigests.length ||
      !promptDigests.every((_, i) => matchesMedian(samples.map(s => s.turns?.[i]), report.medians.turns[i])) ||
      new Set(samples.map(s => s.session)).size !== samples.length) return false
  return list(samples, sample => {
    if (!fingerprint(sample?.session) || !protocols.includes(sample.protocol) ||
        ![sample.system, sample.thinking, sample.tools].every(fingerprint) ||
        (sample.model !== undefined && sample.model !== report.model) || (sample.provider !== undefined && sample.provider !== 'apimart') ||
        !Array.isArray(sample.turns) || sample.turns.length !== promptDigests.length ||
        ['requests', 'promptTokens', 'cacheRead'].some(key => sum(sample.turns, key) !== sample.all[key])) return false
    if (sample.protocol !== 'gemini' || sample.arm !== report.arm) return false
    if (sample.posts.length !== sample.all.requests) return false
    if (photo && sample.turns.some((turn, i) => {
      const posts = sample.posts.filter(p => p.turn === i + 1)
      return ['cacheRead', 'promptTokens'].some(key => sum(posts, key) !== turn[key])
    })) return false
    const counts = sample.turns.map(() => 0)
    for (const post of sample.posts) {
      if (!positive(post?.turn) || post.turn > counts.length) return false
      counts[post.turn - 1]++
    }
    return counts.every((n, i) => n === sample.turns[i].requests) && list(sample.posts, (post, index) =>
      post.costSource === 'pi' && nonNegative(post.startedMs) && nonNegative(post.endedMs) && post.startedMs <= post.endedMs &&
      (!index || post.turn > sample.posts[index - 1].turn ||
        (post.turn === sample.posts[index - 1].turn && post.startedMs >= sample.posts[index - 1].endedMs)) &&
      (!photo || (Number.isSafeInteger(post.imageBytes) &&
        Number.isSafeInteger(post.openingImageBytes) && post.openingImageBytes >= 0 &&
        post.openingImageBytes <= post.imageBytes && post.imageBytes <= post.requestBytes && cache(post) &&
        (report.arm === 'photo' ? post.openingImageBytes > 0 && post.openingImageBytes === sample.posts[0].openingImageBytes && (!index || post.sameOpeningImage === true)
          : post.openingImageBytes === 0))))
  })
}

// Evaluate the same data the existing film and photo readers have already
// reconciled. Do not infer a price paid, an improvement or a causal effect.
export function compareShortFilmReports(a, b) {
  const no = reason => ({ comparable: false, label: '不可比', reason })
  if (!a || !b) return no('missing_data')
  if (a.task !== b.task || a.arm !== b.arm) return no('different_task')
  if (a.model !== b.model) return no('different_model')
  if (!completeReport(a) || !completeReport(b)) return no('missing_data')
  if (a.revision === b.revision) return no('same_build')
  if (a.startingCut !== b.startingCut || a.historyDigest !== b.historyDigest ||
      a.media.join() !== b.media.join() || a.promptDigests.join() !== b.promptDigests.join()) return no('different_task')
  const samples = [...a.samples, ...b.samples]
  if (new Set(samples.map(row => row.session)).size !== samples.length) return no('reused_session')
  for (const key of ['system', 'thinking', 'tools', 'protocol']) {
    if (samples.some(row => row[key] !== samples[0][key])) return no('different_setup')
  }
  return { comparable: true, label: '可比' }
}
