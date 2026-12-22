import assert from 'node:assert/strict'
import fs from 'node:fs'
import { createServer, request } from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { after, test } from 'node:test'
import { openPaidWalk } from '../../tests/ux/_paidRun.mjs'
import { budget } from './budget.mjs'
import { chatRelay, vendorOrigin } from './chat.mjs'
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
    seen.push({ method: req.method, url: req.url, key: req.headers.authorization, body })
    answer(res, req)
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

test('Only the difference between a balance read before and after the priced requests is recorded', async () => {
  let left = 12.5, currency = 'USD'
  const real = await vendor((res, req) => req.method === 'GET'
    ? res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ remain_balance: left, currency })) : good(res)), r = await relay(real.origin)
  const read = () => r.send('/v1/balance', { method: 'GET' })
  await read()
  r.it.start()
  await r.send('/v1/chat/completions')
  assert.equal(r.trial.balanceDelta, undefined)
  left = 12.25
  await read()
  assert.equal(r.trial.balanceDelta, 250_000)
  assert.doesNotMatch(JSON.stringify(r.trial), /12\.[25]/)
  for (const other of ['CNY', undefined]) {
    currency = other
    delete r.trial.balanceDelta
    left = 12
    await read()
    assert.equal(r.trial.balanceDelta, undefined, String(other))
  }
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
  assert.deepEqual(models.map(m => accountOf(m, catalog)), ['apimart', 'my-deepseek', 'apimart'])
  assert.equal(accountOf(model, { ...catalog, apiKeysByVendor: { apimart: { enc: 'plain', value: 'x' } } }), null)
  assert.equal(accountOf(models[1], { ...catalog, vendors: catalog.vendors.slice(0, 1) }), null)
  assert.throws(() => prepare(models, true), /Paid runs start from/)
})
