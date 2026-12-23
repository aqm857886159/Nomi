import { createServer } from 'node:http'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { quote, reserve } from './budget.mjs'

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
  trial.usage.push({ prompt: usage.prompt_tokens, completion: usage.completion_tokens })
  return json ? 'application/json' : 'text/event-stream'
}

// Electron gets only loopback addresses and fixture credentials. Only the exact
// selected chat route can leave this process, and only during the measured turn.
export async function chatRelay({ model, rates, ledger, trial, persist }) {
  if (process.env.NOMI_SPEND_OK !== '1' || process.env.CI || process.env.NOMI_PAID_REHEARSAL) throw Error('Live run not authorized')
  const deepseek = model.provider === 'deepseek'
  const key = deepseek ? process.env.DEEPSEEK_API_KEY : process.env.APIMART_API_KEY
  if (!key?.trim()) throw Error('Missing ' + model.provider + ' credential')
  const endpoint = deepseek ? 'https://api.deepseek.com/v1/chat/completions' : 'https://api.apimart.ai/v1/chat/completions'
  const route = '/' + randomUUID() + '/v1'
  let active = false, busy = false, failure
  const server = createServer(async (req, res) => {
    if (!active || failure || busy || req.method !== 'POST' || req.url !== route + '/chat/completions') {
      res.writeHead(403).end()
      return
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
      const upstream = await fetch(endpoint, {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(90_000), body: JSON.stringify(body),
        headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
      })
      if (!upstream.ok) throw Error('Chat HTTP ' + upstream.status)
      // Settle before delivering [DONE], so a tool continuation cannot outrun its charge.
      const response = await upstream.text()
      const contentType = recordChatResponse(trial, response, price, settle)
      persist()
      res.writeHead(200, { 'Content-Type': contentType }).end(response)
    } catch (error) {
      failure = error instanceof SyntaxError ? Error('Invalid chat response') : error
      res.writeHead(403).end()
    } finally {
      busy = false
    }
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return {
    baseURL: 'http://127.0.0.1:' + server.address().port + route,
    start() { active = true },
    check() { if (failure) throw failure },
    async close() {
      active = false
      await new Promise(resolve => server.close(resolve))
      if (failure) throw failure
      if (!trial.usage.length) throw Error('No metered dialogue')
    },
  }
}
