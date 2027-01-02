import assert from 'node:assert/strict'
import fs from 'node:fs'
import { createServer, request } from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { after, test } from 'node:test'
import { openPaidWalk } from '../../tests/ux/_paidRun.mjs'
import { budget, normalizeUsage, quote } from './budget.mjs'
import { chatRelay, classifyPaidRequest, vendorOrigin } from './chat.mjs'
import { models } from './fixture.mjs'
import { accountOf, prepare } from './paid.mjs'

const key = 'relay-test-key-0123456789'
const model = models[0]
const rates = { date: new Date().toISOString().slice(0, 10), [model.provider + '/' + model.modelKey]: { input: 1, output: 1 } }
const servers = []
after(() => servers.forEach(server => { server.closeAllConnections(); server.close() }))

async function vendor(answer) {
  const seen = []
  const server = createServer(async (req, res) => {
    let body = ''
    for await (const chunk of req) body += chunk
    seen.push({ method: req.method, url: req.url, key: req.headers.authorization, googKey: req.headers['x-goog-api-key'], body })
    answer(res)
  })
  servers.push(server)
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  return { origin: 'http://127.0.0.1:' + server.address().port, seen }
}
const good = res => res.writeHead(200, { 'content-type': 'application/json' })
  .end(JSON.stringify({ choices: [{ finish_reason: 'stop' }], usage: { prompt_tokens: 20, completion_tokens: 5 } }))

// A real upstream object from the real paid entry, in its no-key rehearsal, with the stand-in vendor swapped for `origin`.
async function upstreamAt(origin) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'relay-upstream-'))
  const walk = { report: { tempRoot: path.join(root, 'isolated') }, outputDir: path.join(root, 'evidence'), settingsDir: root, userDataDir: root,
    fixture: { close: async () => {} }, appProcessTrees: [], stopApp: async () => {}, start: async () => ({}), newProject: async () => ({}), finish: async () => {} }
  fs.mkdirSync(walk.outputDir)
  const paid = await openPaidWalk('x.paid.mjs', 'x', [{ vendorKey: 'apimart', modelKey: model.modelKey }], {
    env: { NOMI_PAID_REHEARSAL: 'no-key', CI: '', NOMI_REAL_PROFILE_USER_DATA: path.join(root, 'no-profile') },
    createWalk: async () => walk, assertBuild: () => ({ tree: 'test' }), argv: [], entry: 'tests/ux/x.paid.mjs',
    isNomiRunning: () => false, writeReceipt: receipt => receipt,
    startStandIn: async options => ({ origin, redirect: { from: options.origin, to: origin }, close: async () => {} }),
  })
  const upstream = paid.vendorUpstream()
  // Ending the walk early marks it failed and sets the exit code. That verdict is about no app, so put the code back.
  after(async () => {
    const before = process.exitCode
    await paid.finish(Error('test over')).catch(() => {})
    process.exitCode = before
    fs.rmSync(root, { recursive: true, force: true })
  })
  return upstream
}

async function relay(target, ledger = budget('smoke')) {
  const trial = { spent: 0, usage: [], finishReasons: [] }, saved = []
  const it = await chatRelay({ upstream: await upstreamAt(target), model, rates, ledger, trial, persist: () => saved.push(JSON.stringify({ ledger, trial })) })
  servers.push({ closeAllConnections() {}, close: () => it.close() })
  // Raw requests: fetch would tidy the hostile addresses before they reach the relay.
  const send = (path, { method = 'POST', headers = {} } = {}) => new Promise((resolve, reject) => {
    const body = method === 'POST' ? JSON.stringify({ model: model.modelKey, messages: [{ role: 'user', content: '剪短' }] }) : undefined
    const req = request(it.origin, { path, method, headers: { authorization: 'Bearer ' + key, 'content-type': 'application/json', ...headers } }, res => {
      let text = ''
      res.setEncoding('utf8').on('data', chunk => { text += chunk }).on('end', () => resolve({ status: res.statusCode, text }))
    })
    req.on('error', reject).end(body)
  })
  return { it, trial, ledger, saved, send }
}

test('A zero cap refuses before a relay exists', async () => {
  const real = await vendor(good)
  for (const cap of [['0'], [undefined, '0']]) await assert.rejects(relay(real.origin, budget('smoke', ...cap)), /zero cap/)
  assert.equal(real.seen.length, 0)
})

test('A rehearsal reaches only this machine and a real run only https, never the other way round', async () => {
  const vendorUrl = 'https://api.apimart.ai', local = 'http://127.0.0.1:4010'
  assert.equal(vendorOrigin({ target: local, rehearsal: true }), local)
  assert.equal(vendorOrigin({ target: vendorUrl, rehearsal: false }), vendorUrl)
  assert.throws(() => vendorOrigin({ target: vendorUrl, rehearsal: true }), /only to this machine/)
  for (const target of [local, 'https://127.0.0.1:4010', 'http://api.apimart.ai']) {
    assert.throws(() => vendorOrigin({ target, rehearsal: false }), /only to an https vendor/)
  }
  assert.throws(() => vendorOrigin({ target: 'http://api.apimart.ai', rehearsal: true }), /only to this machine/)
  assert.throws(() => vendorOrigin({ target: null, rehearsal: true }), /No vendor address/)
  // The same refusal through the relay itself: a rehearsal whose upstream was written as a real vendor.
  await assert.rejects(relay(vendorUrl), /only to this machine/)
})

test('The relay cannot spend on its own: an address typed in or copied is refused', async () => {
  const real = await vendor(good), issued = await upstreamAt(real.origin)
  const trial = { spent: 0, usage: [], finishReasons: [] }
  for (const upstream of [undefined, real.origin, 'https://api.apimart.ai', { target: real.origin }, { ...issued }]) {
    // A relay that starts anyway is closed, so the failure reads as a failure instead of a hang.
    await assert.rejects(chatRelay({ upstream, model, rates, ledger: budget('smoke'), trial, persist() {} }).then(it => it.close()), /from the paid entry only/)
  }
  // Editing the object after it was handed out changes nothing.
  issued.target = 'https://api.apimart.ai'
  const it = await chatRelay({ upstream: issued, model, rates, ledger: budget('smoke'), trial, persist() {} })
  await it.close()
  assert.equal(real.seen.length, 0)
})

test('The signature goes on unchanged and the ledger settles to reported usage', async () => {
  const real = await vendor(good), r = await relay(real.origin)
  assert.equal((await r.send('/v1/chat/completions')).status, 403, 'closed before the turn starts')
  r.it.start()
  assert.equal((await r.send('/v1/chat/completions')).status, 200)
  assert.equal((await r.send('/v1/balance', { method: 'GET' })).status, 200)
  assert.deepEqual(real.seen.map(x => [x.method, x.url, x.key]),
    [['POST', '/v1/chat/completions', 'Bearer ' + key], ['GET', '/v1/balance', 'Bearer ' + key]])
  assert.deepEqual(r.trial.reads, ['/v1/balance'])
  assert.equal(r.ledger.spent, 25)
  assert.equal(r.ledger.calls, 1)
  r.it.stop()
  assert.deepEqual([...r.it.keys], [key])
})

test('A read outside the listed ones is not passed on and fails the run before anything is spent', async () => {
  const real = await vendor(good), r = await relay(real.origin)
  const listed = ['/v1/user/balance', '/v1/balance', '/models', '/v1/models']
  for (const path of listed) assert.equal((await r.send(path + '?x=1', { method: 'GET' })).status, 200)
  r.it.check()
  for (const path of ['/v1/files', '/v1/organizations']) assert.equal((await r.send(path, { method: 'GET' })).status, 403)
  assert.equal(real.seen.length, listed.length)
  const all = /Unexpected read: \/v1\/files, \/v1\/organizations\. All reads: \/v1\/user\/balance, \/v1\/balance, \/models, \/v1\/models, \/v1\/files, \/v1\/organizations$/
  assert.throws(() => r.it.start(), all)
  assert.equal((await r.send('/v1/chat/completions')).status, 403)
  assert.throws(() => r.it.stop(), all)
  assert.equal(r.ledger.spent, 0)
})

test('A cap reached in the middle of a turn stops the next request before it leaves', async () => {
  const real = await vendor(good), r = await relay(real.origin, budget('smoke', '0.000100'))
  r.it.start()
  assert.equal((await r.send('/v1/chat/completions')).status, 403)
  assert.throws(() => r.it.check(), /^Error: single_cap_exceeded$/)
  assert.equal(real.seen.length, 0)
})

test('No request reaches another host, whatever the address looks like', async () => {
  const other = await vendor(good), { host } = new URL(other.origin)
  const moved = await vendor(res => res.writeHead(307, { location: other.origin + '/v1/chat/completions' }).end())
  for (const method of ['POST', 'GET']) {
    for (const [path, headers] of [['//' + host + '/v1/chat/completions'], ['/v1/chat/completions', { host }], ['/v1/images/generations']]) {
      const r = await relay(moved.origin)
      r.it.start()
      assert.notEqual((await r.send(path, { method, headers })).status, 200)
    }
    const r = await relay(moved.origin)
    r.it.start()
    assert.equal((await r.send(other.origin + '/v1/chat/completions', { method })).status, 403)
  }
  const rMoved = await relay(moved.origin)
  rMoved.it.start()
  assert.equal((await rMoved.send('/v1/chat/completions')).status, 403)
  assert.equal(other.seen.length, 0)
  assert.ok(moved.seen.length > 0, 'the vendor itself was reached')
})

test('A paid route without a price stops the run', async () => {
  const real = await vendor(good), r = await relay(real.origin)
  r.it.start()
  assert.equal((await r.send('/v1/images/generations')).status, 403)
  assert.throws(() => r.it.stop(), /Unpriced request POST \/v1\/images\/generations/)
  assert.equal(real.seen.length, 0)
})

test('A vendor that echoes the key back cannot get it into errors, the ledger or the screen', async t => {
  const said = []
  for (const name of ['log', 'warn', 'error']) t.mock.method(console, name, (...parts) => said.push(parts.join(' ')))
  const real = await vendor(res => res.writeHead(401).end('bad key ' + key + ', header Bearer ' + key))
  const r = await relay(real.origin)
  r.it.start()
  const { text } = await r.send('/v1/chat/completions')
  let error
  try { r.it.check() } catch (e) { error = e }
  assert.match(error.message, /Chat HTTP 401 bad key \[REDACTED\]/)
  assert.ok(r.saved.length)
  assert.doesNotMatch([text, error.stack, ...r.saved, ...said].join('\n'), new RegExp(key))
})

test('Every slot needs its own saved account, found without opening the key', () => {
  const locked = { enc: 'safeStorage', value: 'x' }
  const catalog = { vendors: [{ key: 'apimart' }, { key: 'my-deepseek', baseUrlHint: 'https://api.deepseek.com/v1' }, { key: 'deepseek', baseUrlHint: 'https://elsewhere.example' }],
    apiKeysByVendor: { apimart: locked, 'my-deepseek': locked, deepseek: locked } }
  assert.deepEqual(models.map(m => accountOf(m, catalog)), ['apimart', 'my-deepseek', 'apimart', 'apimart'])
  assert.equal(accountOf(model, { ...catalog, apiKeysByVendor: { apimart: { enc: 'plain', value: 'x' } } }), null)
  assert.equal(accountOf(models[1], { ...catalog, vendors: catalog.vendors.slice(0, 1) }), null)
  assert.throws(() => prepare(models, true), /Paid runs start from/)
})

const geminiModel = models[3] // apimart/gemini-3.8-flash
const geminiRates = {
  date: new Date().toISOString().slice(0, 10),
  [geminiModel.provider + '/' + geminiModel.modelKey]: { input: 2, output: 10, cacheRead: 0.5 },
}
const geminiPath = '/v1beta/models/' + geminiModel.modelKey + ':streamGenerateContent'
const geminiBody = (extra = {}) => ({ contents: [{ role: 'user', parts: [{ text: '剪短' }] }], ...extra })
const geminiSse = (...chunks) => chunks.map(chunk => 'data: ' + JSON.stringify(chunk) + '\n\n').join('')

async function geminiRelay(target, ledger = budget('smoke')) {
  const trial = { spent: 0, usage: [], finishReasons: [] }, saved = []
  const it = await chatRelay({
    upstream: await upstreamAt(target),
    model: geminiModel,
    rates: geminiRates,
    ledger,
    trial,
    persist: () => saved.push(JSON.stringify({ ledger, trial })),
  })
  servers.push({ closeAllConnections() {}, close: () => it.close() })
  const send = (reqPath, { method = 'POST', headers = {}, body = geminiBody() } = {}) => new Promise((resolve, reject) => {
    const payload = method === 'GET' || method === 'DELETE' || method === 'PUT' ? undefined : JSON.stringify(body)
    const req = request(it.origin, {
      path: reqPath,
      method,
      headers: { 'x-goog-api-key': key, 'content-type': 'application/json', ...headers },
    }, res => {
      let text = ''
      res.setEncoding('utf8').on('data', chunk => { text += chunk }).on('end', () => resolve({ status: res.statusCode, text }))
    })
    req.on('error', reject).end(payload)
  })
  return { it, trial, ledger, saved, send }
}

test('Gemini native /v1beta SSE and JSON-array responses forward x-goog-api-key and bill cached, thinking and toolUse tokens accurately', async () => {
  const usage1 = {
    promptTokenCount: 100,
    cachedContentTokenCount: 40,
    toolUsePromptTokenCount: 15,
    candidatesTokenCount: 20,
    thoughtsTokenCount: 10,
    totalTokenCount: 145,
  }
  const usage2 = {
    promptTokenCount: 100,
    candidatesTokenCount: 50,
    thoughtsTokenCount: 30,
    totalTokenCount: 150, // LiteLLM inclusive case: 100 + 50 === 150 and 50 >= 30 -> output = 50 (no double count)
  }
  const replies = [
    ['text/event-stream', geminiSse(
      { candidates: [{ content: { role: 'model', parts: [{ text: 'thinking', thought: true }] } }] },
      { candidates: [{ content: { role: 'model', parts: [{ text: 'done' }] }, finishReason: 'STOP' }], usageMetadata: usage1 },
    )],
    ['application/json', JSON.stringify([
      { candidates: [{ content: { role: 'model', parts: [{ text: 'hi' }] }, finishReason: 'MAX_TOKENS' }], usageMetadata: usage2 },
    ])],
  ]
  const real = await vendor(res => {
    const [ct, body] = replies.shift()
    res.writeHead(200, { 'content-type': ct }).end(body)
  })
  const r = await geminiRelay(real.origin)
  assert.equal((await r.send(geminiPath + '?alt=sse')).status, 403, 'closed before the turn starts')
  r.it.start()
  assert.equal((await r.send(geminiPath + '?alt=sse', { body: geminiBody({ generationConfig: { maxOutputTokens: 65536 } }) })).status, 200)
  assert.equal((await r.send(geminiPath)).status, 200)
  assert.deepEqual(real.seen.map(x => [x.method, x.url, x.googKey, x.key]), [
    ['POST', geminiPath + '?alt=sse', key, undefined],
    ['POST', geminiPath, key, undefined],
  ])
  assert.equal(JSON.parse(real.seen[0].body).generationConfig.maxOutputTokens, 4096)
  // Call 1: uncached (100 - 40 + 15 = 75) * 2 + cached 40 * 0.5 + output (20 + 10) * 10 = 150 + 20 + 300 = 470
  // Call 2: uncached 100 * 2 + inclusive output 50 * 10 = 200 + 500 = 700
  assert.equal(r.ledger.spent, 1170)
  assert.equal(r.trial.spent, 1170)
  assert.equal(r.ledger.calls, 2)
  assert.deepEqual(r.trial.finishReasons, ['STOP', 'MAX_TOKENS'])
  assert.deepEqual(r.trial.usage, [
    { prompt: 115, completion: 30, cached: 40, reasoning: 10 },
    { prompt: 100, completion: 50, cached: 0, reasoning: 30 },
  ])
  assert.deepEqual([...r.it.keys], [key])
  r.it.stop()
})

test('Gemini native allowlist rejects wrong path, wrong model, non-POST, query leaks, wrong host and redirects without leaking x-goog-api-key', async () => {
  const other = await vendor(good)
  const real = await vendor(res => res.writeHead(200, { 'content-type': 'text/event-stream' }).end(geminiSse({
    candidates: [{ finishReason: 'STOP' }],
    usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 2, totalTokenCount: 12 },
  })))
  const badRoutes = [
    ['POST', '/v1beta/models/' + geminiModel.modelKey + ':generateContent'],
    ['POST', '/v1/models/' + geminiModel.modelKey + ':streamGenerateContent?alt=sse'],
    ['POST', '/v1beta/models/other-model:streamGenerateContent?alt=sse'],
    ['POST', '/v1beta/models/gemini-3X8-flash:streamGenerateContent?alt=sse'], // regex-dot guard
    ['POST', geminiPath + '/extra'],
    ['POST', '/v1beta/models/../models/' + geminiModel.modelKey + ':streamGenerateContent'],
    ['POST', '/v1beta/models/' + geminiModel.modelKey + '%2Fother:streamGenerateContent'],
    ['POST', geminiPath + '?alt=sse&key=' + key],
    ['POST', geminiPath + '?alt=json'],
    ['POST', geminiPath + '?alt=sse#frag'],
    ['GET', geminiPath + '?alt=sse'],
    ['PUT', geminiPath + '?alt=sse'],
    ['DELETE', geminiPath + '?alt=sse'],
  ]
  for (const [method, badPath] of badRoutes) {
    assert.equal(classifyPaidRequest(badPath, method, geminiModel), null, method + ' ' + badPath)
    const r = await geminiRelay(real.origin)
    r.it.start()
    assert.equal((await r.send(badPath, { method })).status, 403, method + ' ' + badPath)
    assert.throws(() => r.it.check(), method === 'GET' ? /Unexpected read/ : /Unpriced request/)
  }
  const { host: otherHost } = new URL(other.origin)
  for (const [badPath, headers] of [['//' + otherHost + geminiPath], [other.origin + geminiPath], [geminiPath, { host: otherHost }]]) {
    const r = await geminiRelay(real.origin)
    r.it.start()
    assert.equal((await r.send(badPath, { headers })).status, 403)
  }
  assert.equal(real.seen.length, 0)
  assert.equal(other.seen.length, 0)

  // Both 302 and 307 redirects must abort without forwarding x-goog-api-key to the target origin.
  for (const status of [302, 307]) {
    const moved = await vendor(res => res.writeHead(status, { location: other.origin + geminiPath + '?alt=sse' }).end())
    const r = await geminiRelay(moved.origin)
    r.it.start()
    assert.equal((await r.send(geminiPath + '?alt=sse')).status, 403)
    assert.throws(() => r.it.check())
    assert.equal(moved.seen.length, 1)
    assert.equal(other.seen.length, 0, 'redirect target must never receive request or x-goog-api-key on ' + status)
  }
})

test('Gemini missing or malformed usageMetadata charges full reservation and stops, never billing zero', async () => {
  const cases = [
    geminiSse({ candidates: [{ finishReason: 'STOP' }] }), // missing usageMetadata
    geminiSse(
      { candidates: [{ finishReason: 'STOP' }], usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 2, totalTokenCount: 12 } },
      { usageMetadata: null }, // trailing explicit null must override earlier chunk
    ),
    geminiSse({ candidates: [{ finishReason: 'STOP' }], usageMetadata: {} }),
    geminiSse({ candidates: [{ finishReason: 'STOP' }], usageMetadata: { promptTokenCount: 10 } }), // missing candidatesTokenCount
    geminiSse({ candidates: [{ finishReason: 'STOP' }], usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 2, thoughtsTokenCount: -1 } }),
    geminiSse({ candidates: [{ finishReason: 'STOP' }], usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 20, thoughtsTokenCount: 30, totalTokenCount: 120 } }), // under-reported total
    geminiSse({ error: { code: 500, message: 'stream failed' } }),
    'data: {"candidates":[{"finishReason":"STOP"}],"usageMetadata":{"promptTokenCount":10', // truncated JSON
  ]
  for (const badResponse of cases) {
    const real = await vendor(res => res.writeHead(200, { 'content-type': 'text/event-stream' }).end(badResponse))
    const r = await geminiRelay(real.origin)
    const body = geminiBody()
    const expectedUpper = quote(geminiRates, geminiModel, structuredClone(body), 'gemini').upper
    r.it.start()
    assert.equal((await r.send(geminiPath + '?alt=sse', { body })).status, 403)
    assert.equal(r.ledger.spent, expectedUpper, 'reservation must remain charged')
    assert.equal(r.trial.spent, expectedUpper)
    assert.equal(r.trial.usage.length, 0)
    assert.throws(() => r.it.check())
    // Stopped: a follow-up request must not reach the vendor.
    assert.equal((await r.send(geminiPath + '?alt=sse', { body })).status, 403)
    assert.equal(real.seen.length, 1)
  }
})

test('meter stops Gemini tool media before the upstream sees it', async () => {
  const upstream = await vendor(res => res.writeHead(200, { 'content-type': 'text/event-stream' }).end(geminiSse({
    candidates: [{ finishReason: 'STOP' }],
    usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 2, totalTokenCount: 12 },
  })))
  const run = await geminiRelay(upstream.origin, budget('full', '.30', '.90'))
  const tool = { name: 'inspect', response: { output: 'ok' } }
  const body = fn => geminiBody({ contents: [
    { role: 'user', parts: [{ text: 'inspect the clip' }] },
    { role: 'model', parts: [{ functionCall: { name: 'inspect', args: {} } }] },
    { role: 'user', parts: [{ functionResponse: fn }] },
  ] })
  const send = fn => run.send(geminiPath + '?alt=sse', { body: body(fn) })
  assert.ok(quote(geminiRates, geminiModel, body({ ...tool, parts: [] }), 'gemini').upper > 0)
  run.it.start()
  assert.equal((await send(tool)).status, 200)
  assert.deepEqual([upstream.seen.length, run.ledger.calls], [1, 1])
  const before = run.ledger.spent
  const data = fs.readFileSync(new URL('../../tests/ux/fixtures/test-upload.png', import.meta.url)).toString('base64')
  const reply = await send({ ...tool, parts: [{ inlineData: { mimeType: 'image/png', data } }] })
  assert.deepEqual([reply.status, upstream.seen.length, run.ledger.calls, run.ledger.spent], [403, 1, 1, before])
  assert.throws(() => run.it.check(), /Unquoted request/)
})

test('Gemini enforces text-only quoting, invalid cache counts, redaction, and shared single-owner budget caps', async t => {
  assert.throws(() => normalizeUsage('gemini', { promptTokenCount: 0, candidatesTokenCount: 1 }), /Missing usage/)
  const badCache = normalizeUsage('gemini', { promptTokenCount: 100, cachedContentTokenCount: 150, candidatesTokenCount: 5, totalTokenCount: 105 })
  assert.deepEqual(badCache, { prompt: 100, completion: 5, cached: 0, reasoning: 0, badCache: true })
  const nullCache = normalizeUsage('gemini', { promptTokenCount: 100, cachedContentTokenCount: null, candidatesTokenCount: 5, totalTokenCount: 105 })
  assert.deepEqual(nullCache, { prompt: 100, completion: 5, cached: 0, reasoning: 0, badCache: true })

  // Non-text media part and cross-protocol body mismatch are rejected before reserving.
  const real = await vendor(res => res.writeHead(200, { 'content-type': 'text/event-stream' }).end(geminiSse({
    candidates: [{ finishReason: 'STOP' }],
    usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 2, cachedContentTokenCount: 20, totalTokenCount: 12 },
  })))
  const r = await geminiRelay(real.origin)
  r.it.start()
  assert.equal((await r.send(geminiPath + '?alt=sse', { body: geminiBody({ contents: [{ role: 'user', parts: [{ inlineData: { mimeType: 'image/png', data: 'abc' } }] }] }) })).status, 403)
  assert.throws(() => r.it.check(), /Unquoted request/)
  assert.equal(real.seen.length, 0)
  assert.equal(r.ledger.spent, 0)

  const rCross = await geminiRelay(real.origin)
  rCross.it.start()
  assert.equal((await rCross.send(geminiPath + '?alt=sse', { body: { model: geminiModel.modelKey, messages: [{ role: 'user', content: 'hi' }] } })).status, 403)
  assert.throws(() => rCross.it.check(), /Unquoted request/)
  assert.equal(real.seen.length, 0)

  // Invalid cache hit bills at full input rate and increments badCacheCounts.
  const rBadCache = await geminiRelay(real.origin)
  rBadCache.it.start()
  assert.equal((await rBadCache.send(geminiPath + '?alt=sse')).status, 200)
  assert.equal(rBadCache.trial.badCacheCounts, 1)
  assert.equal(rBadCache.ledger.spent, 10 * 2 + 2 * 10) // no cache discount

  // Shared single-owner cap enforcement stops Gemini before sending.
  const rCapped = await geminiRelay(real.origin, budget('smoke', '0.000100'))
  rCapped.it.start()
  assert.equal((await rCapped.send(geminiPath + '?alt=sse')).status, 403)
  assert.throws(() => rCapped.it.check(), /^Error: single_cap_exceeded$/)
  assert.equal(real.seen.length, 1)

  // Redacts echoed x-goog-api-key in error messages and persisted snapshots.
  const said = []
  for (const name of ['log', 'warn', 'error']) t.mock.method(console, name, (...parts) => said.push(parts.join(' ')))
  const leaky = await vendor(res => res.writeHead(401).end('bad key ' + key))
  const rLeak = await geminiRelay(leaky.origin)
  rLeak.it.start()
  const { text } = await rLeak.send(geminiPath + '?alt=sse')
  let err
  try { rLeak.it.check() } catch (e) { err = e }
  assert.match(err.message, /Chat HTTP 401 bad key \[REDACTED\]/)
  assert.doesNotMatch([text, err.stack, ...rLeak.saved, ...said].join('\n'), new RegExp(key))
})

test('Gemini rejects cachedContent, validates/clamps thinkingConfig, and parses multi-line SSE data events', async () => {
  const multiLineSse = [
    ': keep-alive',
    'event: message\ndata: {"candidates":[{"content":{"role":"model","parts":[{"text":"ok"}]}\ndata: ,"finishReason":"STOP"}],"usageMetadata":{"promptTokenCount":30,"candidatesTokenCount":5,"thoughtsTokenCount":3,"totalTokenCount":38}}',
    'data: [DONE]',
  ].join('\n\n')
  const real = await vendor(res => res.writeHead(200, { 'content-type': 'text/event-stream' }).end(multiLineSse))

  // (a) cachedContent handle must be rejected before reserving or forwarding.
  const rCached = await geminiRelay(real.origin)
  rCached.it.start()
  assert.equal((await rCached.send(geminiPath + '?alt=sse', { body: geminiBody({ cachedContent: 'cachedContents/abc123' }) })).status, 403)
  assert.throws(() => rCached.it.check(), /Unquoted request/)
  assert.equal(real.seen.length, 0)
  assert.equal(rCached.ledger.spent, 0)

  // (b) thinkingConfig validation & clamping (keep -1, 0, and thinkingLevel strings).
  for (const badThinking of [null, [], 'LOW']) {
    assert.throws(() => quote(geminiRates, geminiModel, geminiBody({ generationConfig: { thinkingConfig: badThinking } }), 'gemini'), /Unquoted request/)
  }
  for (const badBudget of [-2, 1.5, '1024', null]) {
    assert.throws(() => quote(geminiRates, geminiModel, geminiBody({ generationConfig: { thinkingConfig: { thinkingBudget: badBudget } } }), 'gemini'), /Invalid output limit/)
  }

  const rThink = await geminiRelay(real.origin)
  rThink.it.start()
  // Clamps thinkingBudget 16000 -> 4096 when maxOutputTokens is clamped to 4096.
  assert.equal((await rThink.send(geminiPath + '?alt=sse', {
    body: geminiBody({ generationConfig: { maxOutputTokens: 16000, thinkingConfig: { thinkingBudget: 16000, includeThoughts: true } } }),
  })).status, 200)
  // Clamps thinkingBudget 2048 -> 1024 when maxOutputTokens is 1024.
  assert.equal((await rThink.send(geminiPath + '?alt=sse', {
    body: geminiBody({ generationConfig: { maxOutputTokens: 1024, thinkingConfig: { thinkingBudget: 2048 } } }),
  })).status, 200)
  // Preserves dynamic thinkingBudget: -1 and thinkingLevel: 'LOW'.
  assert.equal((await rThink.send(geminiPath + '?alt=sse', {
    body: geminiBody({ generationConfig: { thinkingConfig: { thinkingBudget: -1 } } }),
  })).status, 200)
  assert.equal((await rThink.send(geminiPath + '?alt=sse', {
    body: geminiBody({ generationConfig: { thinkingConfig: { thinkingLevel: 'LOW' } } }),
  })).status, 200)
  assert.equal((await rThink.send(geminiPath + '?alt=sse', {
    body: geminiBody({ generationConfig: { thinkingConfig: { thinkingBudget: 0 } } }),
  })).status, 200)

  const forwarded = real.seen.map(entry => JSON.parse(entry.body).generationConfig)
  assert.deepEqual(forwarded, [
    { maxOutputTokens: 4096, thinkingConfig: { thinkingBudget: 4096, includeThoughts: true } },
    { maxOutputTokens: 1024, thinkingConfig: { thinkingBudget: 1024 } },
    { maxOutputTokens: 4096, thinkingConfig: { thinkingBudget: -1 } },
    { maxOutputTokens: 4096, thinkingConfig: { thinkingLevel: 'LOW' } },
    { maxOutputTokens: 4096, thinkingConfig: { thinkingBudget: 0 } },
  ])
  // (c) Multi-line SSE event billed accurately for all 5 calls: 30 * 2 + (5 + 3) * 10 = 140 each.
  assert.equal(rThink.ledger.spent, 5 * 140)
  assert.deepEqual(rThink.trial.finishReasons, ['STOP', 'STOP', 'STOP', 'STOP', 'STOP'])
  assert.deepEqual(rThink.trial.usage[0], { prompt: 30, completion: 8, cached: 0, reasoning: 3 })
  rThink.it.stop()
})

test('A refused write during a slow chat body cancels the earlier not-yet-forwarded request', async () => {
  const real = await vendor(good), upstream = await upstreamAt(real.origin)
  const ledger = budget('smoke'), trial = { spent: 0, usage: [], finishReasons: [] }
  const gate = await chatRelay({ upstream, model, rates, ledger, trial, persist() {}, strictText: true })
  try {
    gate.start()
    const payload = JSON.stringify({ model: model.modelKey, stream: true, messages: [{ role: 'user', content: '文字' }] })
    let continueBody
    const firstResponse = new Promise((resolve, reject) => {
      const req = request(gate.origin + '/v1/chat/completions', { method: 'POST', headers: { Expect: '100-continue', 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) } }, res => {
        res.resume(); res.once('end', () => resolve(res.statusCode))
      })
      req.once('error', reject)
      req.once('continue', () => {
        req.write(payload.slice(0, 1))
        continueBody = () => req.end(payload.slice(1))
        bodyStarted()
      })
      req.flushHeaders()
    })
    let bodyStarted
    const bodyInProgress = new Promise(resolve => { bodyStarted = resolve })
    await bodyInProgress
    const denied = await fetch(gate.origin + '/v1/images/generations', { method: 'POST', body: '{}' })
    assert.equal(denied.status, 403)
    assert.throws(() => gate.check())
    continueBody()
    assert.equal(await firstResponse, 403)
    assert.equal(real.seen.length, 0, 'A failed turn must not forward an earlier unfinished request')
    assert.equal(ledger.calls, 0, 'A failed turn must not reserve a new request')
  } finally { await gate.close() }
})
