import { createServer } from 'node:http'
import { once } from 'node:events'
import { redact } from '../../tests/ux/_paidEnvKey.mjs'
import { issuedUpstream } from '../../tests/ux/_paidRun.mjs'
import { normalizeUsage, quote, reserve } from './budget.mjs'

// Allowlist the exact metered routes: OpenAI-compatible chat completions or Gemini native /v1beta streamGenerateContent
// for the configured model only. Reject path smuggling, encoded separators, unexpected query params (including ?key=).
export function classifyPaidRequest(rawUrl, method, model) {
  if (method !== 'POST' || typeof rawUrl !== 'string' || !rawUrl.startsWith('/') || rawUrl.startsWith('//')) return null
  const pathPart = rawUrl.split('?', 1)[0]
  if (/[\\#]|%(?:2e|2f|3a|5c)/i.test(pathPart) || pathPart.includes('..') || pathPart.includes('//')) return null
  if (/^(?:\/v1)?\/chat\/completions$/.test(rawUrl)) return { protocol: 'openai', path: pathPart }
  const expectedGeminiPath = `/v1beta/models/${model.modelKey}:streamGenerateContent`
  if (pathPart === expectedGeminiPath) {
    const queryIndex = rawUrl.indexOf('?')
    if (queryIndex !== -1 && rawUrl.slice(queryIndex + 1) !== 'alt=sse') return null
    return { protocol: 'gemini', path: pathPart }
  }
  return null
}

// quote permits one choice/candidate. Its terminal reason can precede a usage-only SSE
// frame. Keep one entry per response, including null for a missing reason.
export function recordChatResponse(trial, raw, price, settle, { strictText = false } = {}) {
  const protocol = price?.protocol ?? 'openai'
  const trimmed = raw.trimStart()
  const jsonObject = trimmed.startsWith('{')
  const jsonArray = protocol === 'gemini' && trimmed.startsWith('[')
  let packets
  if (jsonObject || jsonArray) {
    const parsed = JSON.parse(raw)
    packets = jsonArray ? parsed : [parsed]
    if (!Array.isArray(packets) || packets.some(p => !p || typeof p !== 'object' || Array.isArray(p))) {
      throw Error('Invalid chat response')
    }
  } else {
    packets = []
    for (const block of raw.split(/\r?\n\r?\n/)) {
      const dataLines = block.split(/\r?\n/).filter(line => line.startsWith('data:'))
      if (!dataLines.length) continue
      const payload = dataLines.map(line => line.slice(line.startsWith('data: ') ? 6 : 5)).join('\n').trim()
      if (!payload || payload === '[DONE]') continue
      packets.push(JSON.parse(payload))
    }
    if (packets.some(p => !p || typeof p !== 'object' || Array.isArray(p))) {
      throw Error('Invalid chat response')
    }
  }
  if (packets.some(p => p.error)) throw Error('Invalid usage')
  if (strictText) {
    const terminal = packets.flatMap(packet => (packet.choices ?? []).filter(choice => choice.finish_reason != null))
    const usage = packets.filter(packet => packet.usage != null)
    if (protocol !== 'openai' || jsonObject || jsonArray || !/data: \[DONE\]\s*$/.test(raw) ||
        packets.some(packet => !Array.isArray(packet.choices) || packet.choices.length > 1 || packet.choices.some(choice => choice.index !== 0)) ||
        terminal.length !== 1 || !['stop', 'tool_calls'].includes(terminal[0].finish_reason) || usage.length !== 1) {
      throw Error('Incomplete or abnormal text chat stream')
    }
  }
  const isGemini = protocol === 'gemini'
  const reason = packets.map(p => isGemini ? p.candidates?.[0]?.finishReason : p.choices?.[0]?.finish_reason)
    .findLast(value => typeof value === 'string')
  trial.finishReasons.push(reason ?? null)
  const usageKey = isGemini ? 'usageMetadata' : 'usage'
  const rawUsage = packets.findLast(p => Object.hasOwn(p, usageKey))?.[usageKey]
  settle(price.actual(rawUsage))
  const normalized = price.normalize ? price.normalize(rawUsage) : normalizeUsage(protocol, rawUsage)
  if (normalized.badCache) trial.badCacheCounts = (trial.badCacheCounts ?? 0) + 1
  trial.usage.push({
    prompt: normalized.prompt,
    completion: normalized.completion,
    cached: normalized.cached,
    ...(normalized.reasoning !== undefined ? { reasoning: normalized.reasoning } : {}),
  })
  return jsonObject || jsonArray ? 'application/json' : 'text/event-stream'
}

// A rehearsal may only reach a stand-in on this machine, a real run only https. Either one the wrong way round sends nothing.
const loopbackHosts = new Set(['127.0.0.1', 'localhost', '[::1]'])
export function vendorOrigin({ target, rehearsal }) {
  if (!target) throw Error('No vendor address to forward to')
  const url = new URL(target)
  if (rehearsal) {
    if (url.protocol !== 'http:' || !loopbackHosts.has(url.hostname)) throw Error('A rehearsal forwards only to this machine')
  } else if (url.protocol !== 'https:' || loopbackHosts.has(url.hostname)) throw Error('A real run forwards only to an https vendor')
  return url.origin
}

// The only reads the app makes during a trial, all free and read-only. Anything else is not passed on and fails the run.
//   /v1/user/balance, /v1/balance: read by the app's account balance (electron/ai/onboarding/vendorAccountBalance.ts);
//   /v1/balance is also the key check when an account is connected (credentialProbe in electron/catalog/apimartVendor.ts).
//   /models, /v1/models: the app's model-list check, once at startup and then daily (electron/ai/onboarding/catalogReconciliation.ts).
//   Listing models runs no model, so nothing is billed. A bare vendor address is tried at /models first, then /v1/models.
export const allowedReads = ['/v1/user/balance', '/v1/balance', '/models', '/v1/models']

// Stands between the app and one vendor. The app signs its own requests, so nobody types a key and none is configured here.
// Auth headers (Authorization, x-goog-api-key) go on unchanged to the issued origin only, stay in memory for the final leak check,
// and are never printed or saved. The listed reads pass through. The metered chat/Gemini routes pass only during the measured turn,
// priced before leaving via the single quote/reserve owner. Nothing else does.
// It cannot be started on its own: the vendor address comes only from an upstream the paid entry handed out.
export function assertTextOnlyChat(body, route) {
  const fields = ['model', 'messages', 'stream', 'stream_options', 'store', 'tools', 'tool_choice', 'parallel_tool_calls',
    'max_tokens', 'max_completion_tokens', 'temperature', 'top_p', 'frequency_penalty', 'presence_penalty', 'stop', 'reasoning_effort', 'n', 'thinking']
  if (route.protocol !== 'openai' || body.stream !== true || Object.keys(body).some(key => !fields.includes(key)) ||
      !Array.isArray(body.messages) || !body.messages.length || body.messages.some(message => {
        const content = message.content
        return content != null && typeof content !== 'string' && (!Array.isArray(content) || content.some(part => part?.type !== 'text' || typeof part.text !== 'string'))
      }) || (body.tools !== undefined && (!Array.isArray(body.tools) || body.tools.some(tool => tool?.type !== 'function')))) {
    throw Error('Only text chat is allowed')
  }
}

export async function chatRelay({ upstream, model, rates, ledger, trial, persist, strictText = false }) {
  if (!ledger.single || !ledger.stage) throw Error('A zero cap sends nothing')
  const issued = issuedUpstream(upstream)
  if (!issued) throw Error('The relay takes its vendor address from the paid entry only')
  const origin = vendorOrigin(issued)
  const keys = new Set(), unexpected = new Set(), closing = new AbortController()
  let active = false, busy = false, failure, relayHost = ''
  const forward = (url, { method, headers }, body) => {
    if (new URL(url).origin !== origin) throw Error('Refused cross-origin request')
    const authorization = headers.authorization
    const googApiKey = headers['x-goog-api-key']
    if (authorization) keys.add(authorization.replace(/^Bearer\s+/i, ''))
    if (googApiKey) keys.add(googApiKey)
    return fetch(url, {
      method, body, redirect: 'error', signal: AbortSignal.any([closing.signal, AbortSignal.timeout(model.replyTimeoutMs ?? 90_000)]),
      headers: {
        accept: headers.accept ?? '*/*',
        ...(authorization && { authorization }),
        ...(googApiKey && { 'x-goog-api-key': googApiKey }),
        ...(body && { 'content-type': 'application/json' }),
      },
    })
  }
  const server = createServer(async (req, res) => {
    const refuse = () => res.writeHead(403).end()
    // A path starting with a single slash and matching Host cannot change the host in front of it. Anything else could.
    if (!req.url.startsWith('/') || req.url.startsWith('//') || (req.headers.host && req.headers.host !== relayHost)) return refuse()
    let url
    try {
      const target = new URL(req.url, origin)
      if (target.origin !== origin) return refuse()
      url = target.href
    } catch { return refuse() }
    if (req.method === 'GET') {
      const read = req.url.split('?')[0]
      ;(trial.reads ??= []).push(read)
      if (!allowedReads.includes(read)) {
        unexpected.add(read)
        failure ??= Error('Unexpected read')
        return refuse()
      }
      try {
        const upstream = await forward(url, req)
        res.writeHead(upstream.status, { 'Content-Type': upstream.headers.get('content-type') ?? 'application/json' }).end(await upstream.text())
      } catch { res.writeHead(502).end() }
      return
    }
    if (!active || failure || busy) {
      if (strictText) failure ??= Error('Unexpected write outside the authorized text turn')
      return refuse()
    }
    const route = classifyPaidRequest(req.url, req.method, model)
    if (!route) {
      failure = Error('Unpriced request ' + req.method + ' ' + req.url.split('?')[0])
      return refuse()
    }
    busy = true
    try {
      let raw = ''
      for await (const chunk of req.setEncoding('utf8')) raw += chunk
      const body = JSON.parse(raw)
      if (strictText) assertTextOnlyChat(body, route)
      const price = quote(rates, model, body, route.protocol)
      if (!active) throw Error('Turn closed')
      const settle = reserve(ledger, trial, price.upper)
      persist()
      const upstream = await forward(url, req, JSON.stringify(body))
      // Settle before delivering the reply, so a tool continuation cannot outrun its charge.
      const response = await upstream.text()
      if (!upstream.ok) throw Error('Chat HTTP ' + upstream.status + ' ' + response)
      const contentType = recordChatResponse(trial, response, price, settle, { strictText })
      persist()
      res.writeHead(200, { 'Content-Type': contentType }).end(response)
    } catch (error) {
      failure = Error(error instanceof SyntaxError ? 'Invalid chat response' : redact(error.message, [...keys]).slice(0, 300))
      refuse()
    } finally {
      busy = false
    }
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  relayHost = '127.0.0.1:' + server.address().port
  // Names every unlisted read and everything read so far, so one run is enough to see them all.
  const check = () => {
    if (unexpected.size) throw Error('Unexpected read: ' + [...unexpected].join(', ') + '. All reads: ' + [...new Set(trial.reads)].join(', '))
    if (failure) throw failure
  }
  return {
    origin: 'http://127.0.0.1:' + server.address().port,
    keys,
    // An unexpected read before the turn stops the run here, before anything is spent.
    start() { check(); active = true },
    check,
    stop() {
      active = false
      check()
      if (!trial.usage.length) throw Error('No metered dialogue')
    },
    async close() {
      active = false
      closing.abort()
      server.closeAllConnections()
      await new Promise(resolve => server.close(resolve))
    },
  }
}
