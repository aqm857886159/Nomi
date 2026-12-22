import { createServer } from 'node:http'
import { once } from 'node:events'
import { redact } from '../../tests/ux/_paidEnvKey.mjs'
import { issuedUpstream } from '../../tests/ux/_paidRun.mjs'
import { cacheHit, quote, reserve } from './budget.mjs'

// quote permits one choice. Its terminal reason can precede a usage-only SSE
// frame. Keep one entry per response, including null for a missing reason.
export function recordChatResponse(trial, raw, price, settle) {
  const json = raw.trimStart().startsWith('{')
  const packets = json ? [JSON.parse(raw)] : raw.split(/\r?\n/)
    .filter(line => /^data:\s*\{/.test(line)).map(line => JSON.parse(line.slice(5)))
  const reason = packets.map(p => p.choices?.[0]?.finish_reason).findLast(value => typeof value === 'string')
  trial.finishReasons.push(reason ?? null)
  const usage = packets.findLast(p => p.usage)?.usage
  settle(price.actual(usage))
  const hit = cacheHit(usage)
  if (hit.invalid) trial.badCacheCounts = (trial.badCacheCounts ?? 0) + 1
  trial.usage.push({ prompt: usage.prompt_tokens, completion: usage.completion_tokens, cached: hit.tokens })
  return json ? 'application/json' : 'text/event-stream'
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
//   /v1/user/balance, /v1/balance: the account balance the app shows.
//   /models, /v1/models: the app's model-list check, once at startup and then daily (electron/ai/onboarding/catalogReconciliation.ts).
//   Listing models runs no model, so nothing is billed. A bare vendor address is tried at /models first, then /v1/models.
export const allowedReads = ['/v1/user/balance', '/v1/balance', '/models', '/v1/models']

// Stands between the app and one vendor. The app signs its own requests, so nobody types a key and none is configured here.
// The Authorization header goes on unchanged, stays in memory for the final leak check, and is never printed or saved.
// The listed reads pass through. The chat route passes only during the measured turn, priced before it leaves. Nothing else does.
// It cannot be started on its own: the vendor address comes only from an upstream the paid entry handed out.
export async function chatRelay({ upstream, model, rates, ledger, trial, persist }) {
  if (!ledger.single || !ledger.stage) throw Error('A zero cap sends nothing')
  const issued = issuedUpstream(upstream)
  if (!issued) throw Error('The relay takes its vendor address from the paid entry only')
  const origin = vendorOrigin(issued)
  const keys = new Set(), unexpected = new Set(), closing = new AbortController()
  let active = false, busy = false, failure
  // If the app reads its balance both before and after the priced requests, only the difference is recorded, never a balance.
  // It is what the whole account spent in between, to hold against the settled amount.
  const balances = new Map()
  const reconcile = (path, raw) => {
    let left, currency
    try { ({ remain_balance: left, currency } = JSON.parse(raw)) } catch { return }
    // The settled amount is in US dollars. A balance that does not say it is in dollars is not held against it, and nothing is converted.
    if (currency !== 'USD') return
    if (!Number.isFinite(left) || left < 0) return
    const before = balances.get(path)
    if (!trial.usage.length) balances.set(path, left)
    else if (before !== undefined) trial.balanceDelta = Math.round((before - left) * 1e6)
  }
  const forward = (url, { method, headers }, body) => {
    const signature = headers.authorization
    if (signature) keys.add(signature.replace(/^Bearer\s+/i, ''))
    return fetch(url, {
      method, body, redirect: 'error', signal: AbortSignal.any([closing.signal, AbortSignal.timeout(90_000)]),
      headers: { accept: headers.accept ?? '*/*', ...(signature && { authorization: signature }), ...(body && { 'content-type': 'application/json' }) },
    })
  }
  const server = createServer(async (req, res) => {
    const refuse = () => res.writeHead(403).end()
    // A path starting with a slash cannot change the host in front of it. Anything else could.
    if (!req.url.startsWith('/')) return refuse()
    const url = origin + req.url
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
        const text = await upstream.text()
        if (upstream.ok && read.endsWith('/balance')) reconcile(read, text)
        res.writeHead(upstream.status, { 'Content-Type': upstream.headers.get('content-type') ?? 'application/json' }).end(text)
      } catch { res.writeHead(502).end() }
      return
    }
    if (!active || failure || busy) return refuse()
    if (req.method !== 'POST' || !/^(?:\/v1)?\/chat\/completions$/.test(req.url)) {
      failure = Error('Unpriced request ' + req.method + ' ' + req.url.split('?')[0])
      return refuse()
    }
    busy = true
    try {
      let raw = ''
      for await (const chunk of req.setEncoding('utf8')) raw += chunk
      const body = JSON.parse(raw)
      const price = quote(rates, model, body)
      if (!active) throw Error('Turn closed')
      const settle = reserve(ledger, trial, price.upper)
      persist()
      const upstream = await forward(url, req, JSON.stringify(body))
      // Settle before delivering [DONE], so a tool continuation cannot outrun its charge.
      const response = await upstream.text()
      if (!upstream.ok) throw Error('Chat HTTP ' + upstream.status + ' ' + response)
      const contentType = recordChatResponse(trial, response, price, settle)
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
