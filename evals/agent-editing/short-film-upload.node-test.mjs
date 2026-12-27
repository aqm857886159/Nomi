import assert from 'node:assert/strict'
import test from 'node:test'
import { openPhotoUpload } from './short-film-upload.mjs'
import { photoPrompts } from './short-film-metrics.mjs'

const id = { provider: 'apimart', modelKey: 'gemini-4-neon', protocol: 'gemini', via: 'rehearsal-vendor' }
const path = '/v1beta/models/gemini-4-neon:streamGenerateContent?alt=sse'
const enc = text => new TextEncoder().encode(text)
const start = enc('data: {"candidates":[{"content":{"parts":[{"text":"早"}]}}]}\r\n\r\n')
const end = enc('data: {"candidates":[{"finishReason":"STOP"}]}\n\ndata: {"usageMetadata":{"promptTokenCount":80,"cachedContentTokenCount":0,"candidatesTokenCount":1}}\n\n')
const req = (turn = 1, arm = 'photo') => {
  const contents = photoPrompts.slice(0, turn).map(text => ({ role: 'user', parts: [{ text }] }))
  if (arm === 'photo') contents[0].parts.push({ inlineData: { mimeType: 'image/jpeg', data: 'AQI=' } })
  return { turn, method: 'POST', path, bytes: enc('  ' + JSON.stringify({ contents, generationConfig: { maxOutputTokens: 8192 } }) + '\n') }
}
// Spy on the contract only. No budget implementation or paid entry.
function setup(arm = 'photo') {
  const calls = []
  const trial = { reserve(row) {
    calls.push(['reserve', row])
    return { settle(value) { calls.push(['settle', value]) }, fail() { calls.push(['fail']) } }
  } }
  return { calls, trial, client: openPhotoUpload({ ...id, trial, arm }) }
}
async function transfer(exchange, terminal = end) {
  const writer = exchange.fixtureReply.getWriter()
  const body = exchange.response.arrayBuffer()
  await writer.write(start)
  await writer.write(terminal)
  await writer.close()
  return body
}

test('offline upload: unproved real price, media, redirects, edited model and missing reserve all refuse', () => {
  const { trial, calls } = setup()
  for (const extra of [{ via: 'fetch', upperMicroUsd: 1 }, { protocol: 'openai' }, { modelKey: 'other' }]) {
    assert.throws(() => openPhotoUpload({ ...id, trial, arm: 'photo', ...extra }))
  }
  for (const bad of [{ method: 'GET' }, { path: '/v1/images/generations' }, { path: 'https://invalid.example' + path },
    { path: path + '&x=y' }, { turn: 2 }, { bytes: Uint8Array.of(255) }, { bytes: enc('{"model":"other","contents":[{}]}') }]) {
    const client = openPhotoUpload({ ...id, trial, arm: 'photo' })
    assert.throws(() => client.post({ ...req(), ...bad }))
  }
  assert.equal(calls.length, 0)
  assert.throws(() => openPhotoUpload({ ...id, trial: { reserve() {} }, arm: 'photo' }).post(req()), /Rejected/)
  const client = openPhotoUpload({ ...id, arm: 'text', trial: { reserve() { throw Error('denied') } } })
  assert.throws(() => client.post(req(1, 'text')), /Rejected/)
})

test('offline upload: byte identity, split SSE first chunk before terminal, one hold per POST, opening and both background edits', async () => {
  for (const arm of ['photo', 'text']) {
    const { calls, client } = setup(arm)
    const events = [], entries = [], lengths = []
    for (const turn of [1, 2, 3]) {
      const sent = Date.now()
      const request = req(turn, arm)
      lengths.push(request.bytes.byteLength)
      const original = request.bytes.slice()
      const { response, fixtureReply, fixtureBytes } = client.post(request)
      request.bytes.fill(0)
      assert.deepEqual(fixtureBytes, original)
      assert.deepEqual(calls.at(-1), ['reserve', { provider: id.provider, model: id.modelKey, protocol: id.protocol, via: id.via, upperMicroUsd: 1 }])
      assert.throws(() => client.post(req()), /busy/)
      const writer = fixtureReply.getWriter(), reader = response.body.getReader()
      const split = start.indexOf(0xe6) + 1
      for (const chunk of [start.slice(0, split), start.slice(split), end]) {
        const reading = reader.read()
        await writer.write(chunk)
        assert.deepEqual((await reading).value, chunk)
        assert.equal(calls.at(-1)[0], 'reserve')
      }
      const done = reader.read()
      await writer.close()
      assert.equal((await done).done, true)
      assert.deepEqual(calls.at(-1), ['settle', { estimatedMicroUsd: 1 }])
      // Synthetic panel clock only; never use network chunk times as UI evidence.
      for (const type of ['send', 'visible-text', 'idle', 'observed-end']) events.push({ turn, type, at: type === 'send' ? sent : Date.now() })
      entries.push({ type: 'message', message: { role: 'user', content: photoPrompts[turn - 1] } },
        { type: 'message', message: { role: 'assistant', model: id.modelKey, provider: id.provider, timestamp: sent,
          usage: { input: 80, output: 1, cacheRead: 0, cacheWrite: 0, cost: { total: 1, input: 1, output: 0, cacheRead: 0, cacheWrite: 0 } } } })
    }
    const result = client.read({ events, transcript: { entries, sessionId: 'synthetic', bytes: 'fixture\n' } })
    assert.equal(result.mode, 'rehearsal')
    assert.deepEqual(result.posts.map(r => r.requestBytes), lengths)
    assert.deepEqual(result.posts.map(r => r.imageBytes), arm === 'photo' ? [2, 2, 2] : [0, 0, 0])
    assert.equal(result.all.cacheHitRatio, 0)
    assert.equal(result.all.billedUsd, null)
    assert.doesNotMatch(JSON.stringify(result), /AQI=|护手霜|requestBody/)
    assert.deepEqual(calls.map(c => c[0]), ['reserve', 'settle', 'reserve', 'settle', 'reserve', 'settle'])
    assert.throws(() => client.read({}), /already read/)
  }
})

test('offline upload: cancel, stop, abort, corrupt/truncated or missing usage fail once and block continuation', async () => {
  for (const variant of ['cancel', 'stop', 'abort', 'bad', 'truncated', 'missing']) {
    const { client, calls } = setup()
    const controller = new AbortController()
    const exchange = client.post({ ...req(), signal: controller.signal })
    if (variant === 'cancel') await exchange.response.body.cancel()
    else if (variant === 'stop') client.stop()
    else if (variant === 'abort') controller.abort()
    else await assert.rejects(transfer(exchange, variant === 'bad' ? enc('data: PRIVATE\n\n') :
      variant === 'truncated' ? end.slice(0, -1) : enc('data: {"candidates":[{"finishReason":"STOP"}]}\n\n')), /Incomplete photo stream/)
    client.stop()
    assert.deepEqual(calls.map(c => c[0]), ['reserve', 'fail'])
    assert.throws(() => client.post(req()), /Closed/)
  }
})
