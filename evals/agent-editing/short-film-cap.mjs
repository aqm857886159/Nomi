import { isDeepStrictEqual } from 'node:util'
import { defaultModel, digest, middle, photoPrompts, prompts } from './short-film-metrics.mjs'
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
const count = n => Number.isSafeInteger(n) && n >= 0
function usageMatches(row, posts) {
  const summaries = posts.filter(p => p.kind !== 'dialogue')
  const waste = row?.waste
  // Same order as stats(): the pi amounts already include each tool follow-up
  // and summary. Neither the synthetic tariff nor the balance is a token price.
  return cache(row) && row.billedUsd === null && row.requests === posts.length &&
    row.summaryRequests === summaries.length && row.summaryUsd === sum(summaries, 'usageUsd') &&
    nonNegative(row.usageUsd) && row.usageUsd === sum(posts, 'usageUsd') &&
    row.promptTokens === sum(posts, 'promptTokens') && row.cacheRead === sum(posts, 'cacheRead') &&
    count(waste?.missedTokens) && waste.missedTokens <= row.promptTokens && nonNegative(waste.missedCost) &&
    count(waste.missCount) && waste.missCount <= posts.length - summaries.length &&
    (waste.missCount ? waste.missedTokens > 0 : !waste.missedTokens && !waste.missedCost)
}

function matchesRange(row, turns, posts) {
  const first = turns[0], last = turns.at(-1)
  const offset = posts.at(-1).sentOffsetMs - posts[0].sentOffsetMs
  const waste = turns.map(t => t.waste)
  // pi waste per turn is a difference of cumulative totals, so adding the
  // differences can round at the final digit.
  const missedCost = sum(waste, 'missedCost')
  return usageMatches(row, posts) && row.firstTextMs === first.firstTextMs && row.firstCardMs === first.firstCardMs &&
    row.waitingMs === sum(turns, 'wallMs') && row.wallMs === offset + last.wallMs &&
    row.persistedMs === (last.persistedMs === null ? null : offset + last.persistedMs) &&
    row.waste.missCount === sum(waste, 'missCount') && row.waste.missedTokens === sum(waste, 'missedTokens') &&
    Math.abs(row.waste.missedCost - missedCost) <= Number.EPSILON * 8 * Math.max(missedCost, row.waste.missedCost)
}

function uploadMatches(post, arm, first) {
  // The metered photo fixture uses one four-million-byte photo. Inline images
  // require at least this many base64 bytes before the JSON envelope.
  if (!count(post.imageBytes) || !count(post.openingImageBytes) || post.openingImageBytes > post.imageBytes ||
      post.requestBytes <= 4 * Math.ceil(post.imageBytes / 3)) return false
  if (arm === 'text') return post.openingImageBytes === 0 && post.sameOpeningImage === null && (!first || !post.imageBytes)
  return post.openingImageBytes === 4_000_000 && post.sameOpeningImage === (first ? null : true)
}

function checkPosts({ posts, breaks, turns }, { arm, task }) {
  if (!Array.isArray(breaks) || !posts.length) return false
  if (task !== 'mid-chat' && (posts[0].prefixChanged || posts[0].sentOffsetMs !== 0 || posts[0].kind !== 'dialogue')) return false
  let changes = 0
  for (const [i, post] of posts.entries()) {
    if (!positive(post.turn)) return false
    const prev = posts[i - 1], turn = turns[post.turn - 1]
    const limit = post.kind === 'dialogue' ? turn?.wallMs : turn?.persistedMs ?? turn?.wallMs
    if (!nonNegative(limit) || !['dialogue', 'compaction', 'branch_summary'].includes(post.kind) ||
        post.costSource !== 'pi' || !nonNegative(post.usageUsd) || !post.usageUsd || !cache(post) ||
        ![post.sentOffsetMs, post.startedMs, post.endedMs].every(nonNegative) || post.startedMs > post.endedMs ||
        post.endedMs > limit ||
        (arm && !uploadMatches(post, arm, !i)) || typeof post.prefixChanged !== 'boolean') return false
    if (prev && (prev.turn > post.turn || (prev.turn === post.turn
      ? post.sentOffsetMs !== prev.sentOffsetMs || post.startedMs < prev.endedMs
      : post.sentOffsetMs - prev.sentOffsetMs < (turns[prev.turn - 1].persistedMs ?? turns[prev.turn - 1].wallMs)))) return false
    if (post.prefixChanged) {
      const delta = breaks[changes++]
      if (delta?.request !== i + 1 || !named(delta.field) || !count(delta.char) || typeof delta.afterCompaction !== 'boolean' ||
          (!arm && (!fingerprint(delta.before) || !fingerprint(delta.after)))) return false
    }
  }
  return changes === breaks.length
}

function checkSample(sample, report) {
  const { task, arm, promptDigests } = report
  const { turns, posts } = sample
  if (!fingerprint(sample.session) || sample.protocol !== 'gemini' || sample.arm !== arm ||
      ![sample.system, sample.thinking, sample.tools].every(fingerprint) ||
      (sample.model !== undefined && sample.model !== report.model) || (sample.provider !== undefined && sample.provider !== report.provider) ||
      !Array.isArray(turns) || turns.length !== promptDigests.length || !checkPosts(sample, report)) return false
  for (const [i, turn] of turns.entries()) {
    const group = posts.filter(p => p.turn === i + 1)
    const reply = group.find(p => p.kind === 'dialogue')
    if (!reply || !usageMatches(turn, group) || !nonNegative(turn.wallMs) || turn.wallMs !== turn.waitingMs ||
        !nonNegative(turn.firstTextMs) || reply.startedMs > turn.firstTextMs || turn.firstTextMs > turn.wallMs) return false
    if (arm) {
      if (turn.persistedMs !== null || (turn.firstCardMs !== null && (!nonNegative(turn.firstCardMs) ||
          reply.startedMs > turn.firstCardMs || turn.firstCardMs > turn.wallMs))) return false
    } else if (!nonNegative(turn.persistedMs) || turn.persistedMs < turn.wallMs) return false
  }
  // A mid-chat sample has already excluded the opening turn. Its original
  // timestamps are relative to that opening, so compare only the interval.
  const skip = task === 'mid-chat' ? 0 : 1
  return matchesRange(sample.all, turns, posts) &&
    matchesRange(sample.edits, turns.slice(skip), posts.filter(p => p.turn > skip))
}

function balanceMatches(balance, seq) {
  return balance?.synthetic === true && balance.billedUsd === null && positive(seq) && balance.afterSeq === seq &&
    nonNegative(balance.firstUsd) && nonNegative(balance.secondUsd) && nonNegative(balance.elapsedMs) && balance.elapsedMs >= 60_000 &&
    list(balance.fetchedAt, positive) && balance.fetchedAt.length === 2 && balance.fetchedAt[1] - balance.fetchedAt[0] >= 60_000
}

// A diagnostic import cannot prove that a hold preceded each POST.
// Reconcile the local rehearsal's receipts before considering comparison.
export function completeReport(report) {
  const ledger = report?.budget, limits = batchBudget()
  if (report?.mode !== 'rehearsal' || report.synthetic !== true || report.source !== 'wire' ||
      report.via !== 'rehearsal-vendor' || report.provider !== 'apimart' || report.model !== defaultModel ||
      report.status === 'stopped' || report.failure !== undefined || report.comparable === false ||
      ledger?.status !== 'complete' || ledger.reason !== null || ledger.billedUsd !== null ||
      ledger.model !== report.model || ledger.provider !== report.provider || ledger.via !== report.via ||
      ledger.singleCapMicroUsd !== limits.single || ledger.totalCapMicroUsd !== limits.stage ||
      !Array.isArray(ledger.trials) || ledger.trials.length !== 3 ||
      !Array.isArray(report.samples) || report.samples.length !== ledger.trials.length) return false
  const { task, media, samples, promptDigests, revision } = report
  const photo = task === 'phone-photo'
  const script = photo ? photoPrompts : task === 'mid-chat' ? prompts.slice(1) : prompts
  if (!['short-film', 'mid-chat', 'phone-photo'].includes(task) ||
      (report.missing !== undefined && (!Array.isArray(report.missing) || report.missing.length)) ||
      typeof revision !== 'string' || !/^[a-f0-9]{40}$/.test(revision) ||
      !list(media, fingerprint) || !isDeepStrictEqual(promptDigests, script.map(digest)) ||
      (task === 'mid-chat' && !fingerprint(report.historyDigest)) ||
      (photo ? media.length !== 1 || !['photo', 'text'].includes(report.arm)
        : report.arm !== undefined || media.length !== 4 || new Set(media).size !== 4 || !fingerprint(report.startingCut))) return false
  let seq = 0
  for (const [i, row] of ledger.trials.entries()) {
    const sample = samples[i]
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
    if (!checkSample(sample, report)) return false
  }
  if (ledger.reservedMicroUsd !== seq || ledger.estimatedMicroUsd !== seq || seq > limits.stage ||
      !balanceMatches(report.balance, seq) || new Set(samples.map(s => s.session)).size !== samples.length) return false
  return isDeepStrictEqual(report.medians, {
    turns: script.map((_, i) => middle(samples.map(s => s.turns[i]))),
    all: middle(samples.map(s => s.all)), edits: middle(samples.map(s => s.edits)),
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
