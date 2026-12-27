import { createHash } from 'node:crypto'
import { setTimeout as pause } from 'node:timers/promises'
import { require as load } from 'tsx/cjs/api'
import { resolveProductionDefaultAssistants } from '../../scripts/check-default-assistant-completeness.mjs'
import { budget, quote, reserve } from './budget.mjs'
import { median } from './summary.mjs'

// pi 1.10 ships the same implementation used by /usage, but doesn't re-export it.
// Resolve from the installed entry. Failing to load it must fail the measurement.
const { computeCacheWaste } = await import(new URL('./core/cache-stats.js', import.meta.resolve('@earendil-works/pi-coding-agent')))
const { APIMART_TEXT_MODELS } = load('../../electron/catalog/apimartTexts.ts', import.meta.url)
// Use the same in-memory fresh catalog and candidate ranking as the desktop default check.
// It never opens a user catalog. Upgraded installations can have a different default.
const defaults = await resolveProductionDefaultAssistants()
const fresh = defaults.find(target => target.role.split('+').includes('fresh-install'))
if (fresh?.vendorKey !== 'apimart' || !fresh.modelKey) throw Error('No supported fresh-install assistant for rehearsal')
export const defaultModel = fresh.modelKey
export const digest = data => createHash('sha256').update(data).digest('hex')

export function priceOf(modelKey) {
  const row = APIMART_TEXT_MODELS.find(model => model.modelKey === modelKey)
  const p = row?.tokenPricing
  if (!p?.inputPerMTokUsd || !p.outputPerMTokUsd || !Number.isFinite(p.cacheReadPerMTokUsd)) throw Error('Need model cache pricing')
  return { input: p.inputPerMTokUsd, output: p.outputPerMTokUsd, cacheRead: p.cacheReadPerMTokUsd,
    cacheWrite: p.cacheWritePerMTokUsd ?? p.inputPerMTokUsd }
}

export const prompts = [
  '做一条 15 秒竖屏带货片',
  '第二段剪短一秒，节奏快一点，字幕跟着对上',
  '结尾那句大字再大一点，往下放一些，别贴着顶',
]

export const photoPrompts = Object.freeze([
  '给护手霜换成清晨浴室大理石台面背景，旁边放一小束干花，保留瓶子和字。',
  '背景的干花减到两三枝，光暖一点，其他都别动。',
  '再把背景换成浅木色洗手台，保留刚才的暖光和干花，瓶子和字别改。',
])

// Compare decoded prompt fields in order. Only the outer message sequence can grow.
// Tool argument order, whitespace, old images and truncations are all significant.
const headers = ['systemInstruction', 'system_instruction', 'system', 'instructions', 'tools', 'toolConfig', 'tool_choice']
const sequences = ['messages', 'contents', 'input']
// Paths must not expose user-defined keys in tool schemas, arguments or results.
const publicFields = new Set(['role', 'content', 'parts', 'text', 'type', 'name', 'description', 'functionResponse',
  'response', 'functionCall', 'functionDeclarations', 'function', 'arguments', 'args', 'parameters', 'properties',
  'inlineData', 'mimeType', 'data', 'image_url', 'url', 'tool_calls', 'tool_call_id'])
const dynamicFields = new Set(['args', 'arguments', 'properties', 'response'])
export function firstDifference(previous, current) {
  function diff(a, b, field, append = false, privateKeys = false) {
    if (a === b) return null
    if (a && b && typeof a === 'object' && typeof b === 'object' && Array.isArray(a) === Array.isArray(b)) {
      const left = Object.keys(a), right = Object.keys(b)
      for (let i = 0; i < left.length; i++) {
        const key = left[i]
        if (key !== right[i]) break
        const hidden = privateKeys || (!Array.isArray(a) && !publicFields.has(key))
        const child = Array.isArray(a) ? field + '[' + i + ']' : field + '.' + (hidden ? '#' + i : key)
        const changed = diff(a[key], b[key], child, false, hidden || dynamicFields.has(key))
        if (changed) return changed
      }
      if ((left.length === right.length || (append && Array.isArray(a) && left.length < right.length)) &&
          left.every((key, i) => key === right[i])) return null
    }
    const utf = x => typeof x === 'string' ? x : JSON.stringify(x) ?? ''
    const old = utf(a), next = utf(b)
    let char = 0, index = 0
    while (index < old.length && old.codePointAt(index) === next.codePointAt(index)) {
      char++
      index += old.codePointAt(index) > 65535 ? 2 : 1
    }
    return { field, char, before: digest(old), after: digest(next) }
  }
  for (const name of [...headers, ...sequences]) {
    const change = diff(previous[name], current[name], name, sequences.includes(name))
    if (change) return change
  }
  return null
}

const sum = (rows, f) => rows.reduce((n, row) => n + f(row), 0)
const nonNegative = n => Number.isFinite(n) && n >= 0
function checkedUsage(call) {
  const m = call.assistant, u = (call.summary ?? m)?.usage
  if (call.body.model !== undefined && call.body.model !== defaultModel) throw Error('Unexpected wire model')
  if (!call.summary) {
    if (m?.provider !== 'apimart' || m.model !== defaultModel || (m.responseModel !== undefined && m.responseModel !== defaultModel)) {
      throw Error('Default model changed, rerun the complete series')
    }
    if (m.role !== 'assistant' || !nonNegative(m.timestamp) || ['error', 'aborted'].includes(m.stopReason)) throw Error('Incomplete assistant response')
  }
  if (!u || ![u.input, u.output, u.cacheRead, u.cacheWrite].every(n => Number.isSafeInteger(n) && n >= 0) ||
      !(u.input + u.cacheRead + u.cacheWrite > 0)) throw Error('Missing or invalid pi usage')
  if (![u.cost?.input, u.cost?.output, u.cost?.cacheRead, u.cost?.cacheWrite, u.cost?.total].every(nonNegative) || !u.cost.total) {
    throw Error('Missing usage cost')
  }
  // Reconcile the existing pi breakdown without looking up a second price.
  const cost = u.cost
  if (cost.totalFromProvider === true) {
    if (call.providerTotal !== cost.total) throw Error('Unconfirmed provider cost')
  } else {
    const components = cost.input + cost.output + cost.cacheRead + cost.cacheWrite
    if (!Number.isFinite(components) || Math.abs(components - cost.total) > Number.EPSILON * 8 * Math.max(components, cost.total)) {
      throw Error('Inconsistent pi cost')
    }
  }
  return u
}

function stats(turns, waste) {
  const calls = turns.flatMap(t => t.requests)
  const summaries = calls.filter(c => c.summary)
  const usage = calls.map(checkedUsage)
  const hits = sum(usage, u => u.cacheRead)
  const promptTokens = sum(usage, u => u.input + u.cacheWrite) + hits
  const known = calls.every(call => call.cacheReported === true)
  const first = turns[0], end = turns.at(-1)
  return {
    firstTextMs: first.firstVisibleAt === null ? null : first.firstVisibleAt - first.sentAt,
    ...('firstCardAt' in first ? { firstCardMs: first.firstCardAt === null ? null : first.firstCardAt - first.sentAt } : {}),
    wallMs: end.endedAt - first.sentAt,
    persistedMs: !('firstCardAt' in first) && nonNegative(end.savedAt) ? end.savedAt - first.sentAt : null,
    waitingMs: sum(turns, turn => turn.endedAt - turn.sentAt),
    requests: calls.length, summaryRequests: summaries.length,
    summaryUsd: sum(summaries, c => c.summary.usage.cost.total),
    usageUsd: sum(usage, u => u.cost.total),
    billedUsd: turns.every(t => nonNegative(t.billedUsd)) ? sum(turns, t => t.billedUsd) : null,
    promptTokens, cacheRead: known ? hits : null, cacheHitRatio: known ? hits / promptTokens : null,
    waste: known ? waste : null,
    ...(calls.every(c => c.piOnly) ? { piCacheRead: hits, piCacheHitRatio: hits / promptTokens, piWaste: waste } : {}),
  }
}

export const photoSample = run => sample(run, photoPrompts)

function sample(run, script = prompts) {
  const { turns } = run
  if (turns.length !== script.length) throw Error(script === prompts ? 'Expected three separate turns' : 'Expected the opening photo task and both background edits')
  const breaks = [], entries = [], waste = [], rows = [], posts = []
  const protocol = turns[0].requests?.[0]?.protocol
  const prices = { getModel: () => ({ cost: priceOf(defaultModel) }) }
  const since = from => Object.fromEntries(Object.entries(waste.at(-1)).map(([k, n]) => [k, n - (from?.[k] ?? 0)]))
  let prev, count = 0, compacted = false, cacheKnown = true
  for (const [i, turn] of turns.entries()) {
    if (turn.prompt !== script[i] || !turn.requests?.length || turn.sentAt < (turns[i - 1]?.savedAt ?? turns[i - 1]?.endedAt ?? 0) ||
      ![turn.sentAt, turn.endedAt].every(nonNegative) || turn.endedAt < turn.sentAt ||
      (!(script === photoPrompts && turn.firstVisibleAt === null) && (!nonNegative(turn.firstVisibleAt) ||
        turn.firstVisibleAt < turn.sentAt || turn.firstVisibleAt > turn.endedAt))) throw Error('Missing visible text, request or turn timing')
    let firstDialogue = true
    for (const request of turn.requests) {
      const usage = checkedUsage(request)
      if (!['gemini', 'openai'].includes(protocol) || request.protocol !== protocol) throw Error('Changed wire protocol')
      const body = request.body
      const delta = prev && firstDifference(prev, body)
      if (delta) breaks.push({ request: count + 1, afterCompaction: Boolean(request.afterCompaction), ...delta })
      const promptTokens = usage.input + usage.cacheRead + usage.cacheWrite
      if (request.startedAt !== undefined) posts.push({ turn: i + 1, kind: request.summary?.type ?? 'dialogue',
        sentOffsetMs: turn.sentAt - turns[0].sentAt, prefixChanged: Boolean(delta),
        startedMs: request.startedAt - turn.sentAt, endedMs: request.endedAt === null ? null : request.endedAt - turn.sentAt,
        ...(script === photoPrompts ? request.upload : {}),
        promptTokens, cacheRead: request.cacheReported ? usage.cacheRead : null,
        cacheHitRatio: request.cacheReported ? usage.cacheRead / promptTokens : null,
        usageUsd: usage.cost.total, costSource: usage.cost.totalFromProvider === true ? 'provider' : 'pi' })
      const sequence = body.messages ?? body.contents ?? body.input
      if (!Array.isArray(sequence) || !sequence.length) throw Error('Missing request history')
      if (count === 0) {
        const initial = sequence.filter(m => !['system', 'developer'].includes(m.role))
        if (initial.length !== 1 || initial[0].role !== 'user' || request.summary) throw Error('Unexpected history before opening turn')
      }
      cacheKnown &&= request.cacheReported === true || request.piOnly === true
      if (request.summary) {
        entries.push(request.summary)
        compacted = true
      } else {
        if (request.afterCompaction) entries.push({ type: 'compaction' })
        entries.push({ type: 'message', message: request.assistant })
        const text = sequence.filter(m => m.role === 'user').flatMap(m => {
          const content = m.content ?? m.parts
          return Array.isArray(content) ? content.map(part => part.text) : [content]
        }).join('\n')
        compacted ||= Boolean(request.afterCompaction)
        if ((!compacted && script.some((p, j) => text.split(p).length - 1 !== Number(j <= i))) ||
          (firstDialogue && !text.includes(turn.prompt))) throw Error('Wrong, combined or repeated user history')
        firstDialogue = false
      }
      prev = body
      count++
    }
    if (firstDialogue) throw Error('Missing assistant reply')
    // Compute cumulative pi totals first. The start of a user turn does not reset the cache.
    waste.push(computeCacheWaste(entries, prices))
    rows.push(stats([turn], cacheKnown ? since(waste[i - 1]) : null))
  }
  const start = turns[0].requests[0].body
  const system = start.systemInstruction ?? start.system_instruction ?? start.instructions ?? start.system ??
    start.messages?.filter(m => ['system', 'developer'].includes(m.role))
  const firstReply = turns[0].requests[0].assistant
  const thinking = digest(JSON.stringify([firstReply.thinkingLevel, firstReply.providerThinkingLevel,
    start.generationConfig?.thinkingConfig, start.generation_config?.thinking_config,
    start.thinking, start.reasoning, start.reasoning_effort, start.enable_thinking, start.chat_template_kwargs]))
  return { session: run.session, protocol, thinking, posts, system: digest(JSON.stringify(system ?? null)), tools: digest(JSON.stringify(start.tools ?? null)),
    breaks, turns: rows, edits: stats(turns.slice(1), cacheKnown ? since(waste[0]) : null), all: stats(turns, waste.at(-1)) }
}

// A projected stand-in request has the same URL and body as a fetch. Preserve
// the source recorded by the host, independently of the operator's label.
export function transportOf(records) {
  const via = records[0]?.via
  if (records.some(row => row.via !== via || (row.kind === 'allowed-request' && !via)) ||
      (via !== undefined && !['fetch', 'rehearsal-vendor'].includes(via))) throw Error('Missing or mixed request transport')
  return via
}

// Imported files cannot attest that a metered host completed its checks.
export function summarizeRuns(trials) {
  if (!Array.isArray(trials) || trials.length < 3) throw Error('Need at least three trials')
  const { mode, media, revision } = trials[0]
  const via = transportOf(trials)
  if (!['rehearsal', 'unverified-import'].includes(mode) || trials.some(t => t.mode !== mode)) throw Error('Unknown or mixed measurement modes')
  if (!/^[0-9a-f]{40}$/.test(revision) || trials.some(t => t.revision !== revision)) throw Error('Missing or changed build revision')
  if (trials.some(t => !/^[0-9a-f]{64}$/.test(t.session)) || new Set(trials.map(t => t.session)).size !== trials.length) throw Error('Missing or duplicate trial session')
  if (via === 'rehearsal-vendor' && mode !== 'rehearsal') throw Error('Mislabeled rehearsal transport')
  if (media?.length !== 4 || new Set(media).size !== 4 || !media.every(s => /^[0-9a-f]{64}$/.test(s)) ||
    trials.some(t => JSON.stringify(t.media) !== JSON.stringify(media))) throw Error('Expected same product image and three distinct media')
  const samples = trials.map(run => sample(run))
  const guard = trials[0].turns[0].requests[0].piOnly === true
  if (trials.some(t => t.turns.some(turn => turn.requests.some(r => Boolean(r.piOnly) !== guard)))) throw Error('Mixed capture sources')
  if (samples.some(s => s.system !== samples[0].system || s.tools !== samples[0].tools)) throw Error('Different initial system prompt or tools')
  if (samples.some(s => s.protocol !== samples[0].protocol || s.thinking !== samples[0].thinking)) {
    throw Error('Different initial protocol or thinking configuration')
  }
  return { mode, revision, model: defaultModel, media, samples, ...(guard ? {
    source: 'guard', missing: ['raw provider usage', ...(samples.some(s => s.all.summaryRequests) ? ['summary end time'] : [])],
  } : {}), medians: {
    turns: prompts.map((_, i) => middle(samples.map(s => s.turns[i]))),
    edits: middle(samples.map(s => s.edits)), all: middle(samples.map(s => s.all)),
  } }
}

export function middle(rows) {
  return Object.fromEntries(Object.keys(rows[0]).map(k => {
    const values = rows.map(row => row[k])
    return [k, ['waste', 'piWaste'].includes(k) && values.every(Boolean) ? middle(values) : values.every(Number.isFinite) ? median(values.sort((a, b) => a - b)) : null]
  }))
}

// The offline clock and ledger can consume a local fixture or prior receipts.
// Neither path grants permission to issue a model request.
export function probeInput(modelKey = defaultModel, protocol = 'openai') {
  const model = { provider: 'apimart', modelKey }
  const text = (prompts.join('\n') + '\n').repeat(80) + '只答好。'
  const body = protocol === 'gemini'
    ? { contents: [{ role: 'user', parts: [{ text }] }], generationConfig: { maxOutputTokens: 16 } }
    : { model: modelKey, messages: [{ role: 'user', content: text }], max_tokens: 16 }
  return { model, protocol, body }
}

const delays = [0, 500, 1000, 2000, 5000]
export async function probeDelays({ model, body, send, rehearsal = false, protocol = 'openai', now = () => performance.now(), sleep = pause }) {
  if (!rehearsal) throw Error('No authorized live transport in the offline benchmark')
  const rates = { date: new Date().toISOString().slice(0, 10), ['apimart/' + model.modelKey]: priceOf(model.modelKey) }
  const ledger = budget('smoke', '.30', '.30'), trial = { spent: 0 }
  const request = structuredClone(body)
  const price = quote(rates, model, request, protocol)
  const payload = JSON.stringify(request)
  async function once() {
    const settle = reserve(ledger, trial, price.upper)
    const started = now()
    const usage = await send(payload)
    const ended = now()
    settle(price.actual(usage))
    const { prompt, cached, badCache } = price.normalize(usage)
    if (badCache) throw Error('Invalid cache usage')
    const reported = protocol === 'gemini' ? usage.cachedContentTokenCount :
      usage.prompt_tokens_details?.cached_tokens ?? usage.prompt_cache_hit_tokens ?? usage.cached_tokens
    return { started, ended, prompt, cacheRead: reported == null ? null : cached, cacheHitRatio: reported == null ? null : cached / prompt }
  }
  const pairs = []
  for (const delayMs of delays) {
    const first = await once()
    if (delayMs) await sleep(delayMs)
    const second = await once()
    pairs.push({ delayMs, gapMs: second.started - first.ended, first, second })
  }
  return { mode: 'rehearsal', model: model.modelKey, protocol, fingerprint: digest(payload), pairs, estimatedMicroUsd: ledger.spent }
}

export async function replayProbe(records) {
  if (!Array.isArray(records) || records.length !== 10) throw Error('Expected ten probe receipts')
  const via = transportOf(records)
  const { model, protocol, requestBody } = records[0]
  if (typeof model !== 'string' || !model.trim() || !['gemini', 'openai'].includes(protocol)) throw Error('Missing probe model or protocol')
  if (records.some((r, i) => r.model !== model || (r.responseModel !== undefined && r.responseModel !== model) ||
      r.provider !== 'apimart' || r.protocol !== protocol ||
      r.requestBody !== requestBody || r.truncated || !nonNegative(r.startedAt) || !nonNegative(r.endedAt) ||
      r.startedAt > r.endedAt || (i && r.startedAt < records[i - 1].endedAt))) throw Error('Inconsistent probe model, payload or timestamps')
  // Disjoint windows: half the smallest spacing, excluding ambiguous ties.
  const tolerance = Math.min(...delays.slice(1).map((d, i) => d - delays[i])) / 2
  if (delays.some((delay, i) => Math.abs(records[i * 2 + 1].startedAt - records[i * 2].endedAt - delay) >= tolerance)) {
    throw Error('Probe gap outside its delay window')
  }
  const clock = records.flatMap(r => [r.startedAt, r.endedAt])
  let i = 0
  const result = await probeDelays({ ...probeInput(model, protocol), rehearsal: true, now: () => clock.shift(), sleep: async () => {},
    send: async payload => {
      if (requestBody !== payload) throw Error('Probe content differs from the fixed script')
      const row = records[i++]
      return protocol === 'gemini' ? row.usageMetadata : row.usage
    } })
  return { ...result, mode: via === 'rehearsal-vendor' ? 'rehearsal' : 'unverified-import' }
}
