import test from 'node:test'
import assert from 'node:assert/strict'
import { JSDOM } from 'jsdom'
import { meteredModel, photoPrompts } from './short-film-metrics.mjs'
import * as capture from './short-film-capture.mjs'

// Only synthetic bytes. No account, network, files from a walk, or real photo.
const image = data => ({ inlineData: { mimeType: 'image/jpeg', data } })
function fixture(arm = 'photo') {
  const events = [], wire = [], entries = []
  const contents = []
  for (const [i, prompt] of photoPrompts.entries()) {
    const turn = i + 1, sent = turn * 1000
    entries.push({ type: 'message', message: { role: 'user', content: prompt } })
    contents.push({ role: 'user', parts: [{ text: prompt }, ...(!i && arm === 'photo' ? [image('AQI=')] : [])] })
    for (const [type, delta] of [['send', 0], ['visible-card', 40], ['visible-text', 60], ['idle', 100], ['observed-end', 120]]) {
      events.push({ type, turn, at: sent + delta })
    }
    for (let index = 0; index < (i ? 1 : 2); index++) {
      const promptTokens = index ? 300 : 100, hit = index ? 200 : 0
      const startedAt = sent + 10 + 35 * index
      wire.push({ turn, index, via: 'rehearsal-vendor', model: meteredModel, provider: 'apimart', protocol: 'gemini',
        bodySource: 'raw-utf8', redacted: false, truncated: false, startedAt, endedAt: startedAt + 25,
        requestBody: '  ' + JSON.stringify({ contents, systemInstruction: { parts: [{ text: 'PRIVATE' }] } }) + '\n',
        usageMetadata: { promptTokenCount: promptTokens, cachedContentTokenCount: hit, candidatesTokenCount: 1 } })
      entries.push({ type: 'message', message: { role: 'assistant', model: meteredModel, provider: 'apimart', timestamp: startedAt,
        usage: { input: promptTokens - hit, output: 1, cacheWrite: 0, cacheRead: hit,
          cost: { input: 1, output: 0, cacheRead: 0, cacheWrite: 0, total: 1 } } } })
      if (!i && !index) contents.push({ role: 'user', parts: [{ functionResponse: { name: 'preview', parts: [image('Aw==')] } }] })
    }
  }
  const transcript = { entries, sessionId: 'PRIVATE', bytes: 'synthetic\n' }
  return { arm, events, wire, transcript }
}
function alter(row, change) {
  const body = JSON.parse(row.requestBody)
  change(body.contents)
  row.requestBody = JSON.stringify(body)
}
const read = input => capture.photoTrial(input)

test('photo: raw UTF-8, original and tool images, raw weighted cache, no secret or charge', () => {
  const input = fixture(), result = read(input)
  assert.equal(result.mode, 'rehearsal')
  assert.equal(result.posts[0].requestBytes, Buffer.byteLength(input.wire[0].requestBody))
  assert.ok(result.posts[0].requestBytes > input.wire[0].requestBody.length)
  assert.deepEqual(result.posts.map(x => [x.imageBytes, x.openingImageBytes, x.cacheHitRatio]), [[2, 2, 0], [3, 2, 2 / 3], [3, 2, 0], [3, 2, 0]])
  assert.deepEqual(result.turns.map(x => [x.firstTextMs, x.firstCardMs]), [[60, 40], [60, 40], [60, 40]])
  assert.equal(result.turns[0].cacheHitRatio, 0.5)
  assert.equal(result.all.cacheHitRatio, 200 / 600)
  assert.equal(result.all.billedUsd, null)
  assert.doesNotMatch(JSON.stringify(result), /PRIVATE|AQI=|护手霜/)
  const control = read(fixture('text'))
  assert.deepEqual(control.posts.map(x => x.openingImageBytes), [0, 0, 0, 0])
  assert.equal(control.posts[1].imageBytes, 1)
})
test('photo: missing evidence stays unknown, equal size replacement is visible', () => {
  const a = fixture()
  delete a.wire[0].usageMetadata.cachedContentTokenCount
  a.events = a.events.filter(e => !(e.turn === 1 && e.type === 'visible-text') && !(e.turn === 2 && e.type === 'visible-card'))
  alter(a.wire[2], rows => { rows[0].parts[1] = image('AgE=') })
  const result = read(a)
  assert.equal(result.all.cacheHitRatio, null)
  assert.equal(result.posts[0].cacheRead, null)
  assert.equal(result.turns[0].firstTextMs, null)
  assert.equal(result.turns[0].firstCardMs, 40)
  assert.equal(result.turns[1].firstCardMs, null)
  assert.equal(result.posts[2].sameOpeningImage, false)
  assert.equal(result.breaks[0].request, 3)
})
test('photo: large synthetic wire and change beyond guard prefix', () => {
  const a = fixture()
  const bytes = Buffer.alloc(4_000_000, 1)
  for (const [i, row] of a.wire.entries()) {
    if (i === 2) bytes[bytes.length - 1]++
    alter(row, rows => { rows[0].parts[1] = image(bytes.toString('base64')) })
  }
  const result = read(a)
  assert.equal(result.posts[0].imageBytes, bytes.length)
  assert.ok(result.posts[0].requestBytes > 5_333_336)
  assert.equal(result.posts[2].sameOpeningImage, false)
  assert.ok(result.breaks[0].char > 65536)
})
test('photo: reject bad evidence at input', () => {
  assert.equal(typeof capture.photoTrial, 'function')
  for (const mutate of [
    a => { a.arm = 'text' }, a => alter(a.wire[0], rows => rows[0].parts.pop()),
    a => alter(a.wire[0], rows => rows[0].parts.push(image('Aw=='))),
    a => alter(a.wire[2], rows => rows.at(-1).parts.push(image('Ag=='))),
    a => alter(a.wire.at(-1), rows => rows.at(-1).parts.push(image('Ag=='))),
    a => alter(a.wire[0], rows => { rows[0].parts[1] = image('AQI$') }),
    a => alter(a.wire[0], rows => { rows[0].parts[1] = { fileData: { fileUri: 'PRIVATE' } } }),
    a => { a.wire[0].kind = 'allowed-request' }, a => { a.wire[0].redacted = true },
    a => { a.wire[0].truncated = true }, a => { delete a.wire[0].bodySource },
    a => { a.wire[0].via = 'fetch' }, a => { a.wire[0].usageMetadata.cachedContentTokenCount = 8 },
    a => { a.events[1].at = 1001 }, a => { a.wire[1].startedAt = 1010 },
    a => { a.transcript.bytes = 'unfinished' }, a => { a.wire[1].model = 'unknown' },
  ]) {
    const a = fixture()
    mutate(a)
    assert.throws(() => read(a), err => err instanceof Error && !err.message.includes('PRIVATE'))
  }
})
test('photo: spend slot outside scroll area, separate from prose and stale or covered cards', () => {
  const { window } = new JSDOM('<section><button data-v4-send-intent="send"></button><label data-mode="running"></label><main></main><div id="slot">old</div></section>', { pretendToBeVisual: true })
  try {
    const doc = window.document, panel = doc.querySelector('section'), flow = doc.querySelector('main')
    const selectors = { send: 'button', composer: 'label', user: 'aside', assistant: 'article', flow: 'main', spend: '#slot' }
    let tick, target = panel
    window.setInterval = fn => { tick = fn; return 1 }
    doc.hasFocus = () => true
    window.HTMLElement.prototype.getBoundingClientRect = () => new window.DOMRect(0, 0, 100, 100)
    window.Range.prototype.getClientRects = () => [new window.DOMRect(0, 10, 100, 20)]
    doc.elementFromPoint = () => target
    assert.throws(() => capture.watchPanel(panel, selectors), /pending|existing/i)
    doc.querySelector('#slot').remove()
    const state = capture.watchPanel(panel, selectors)
    panel.querySelector('button').click()
    flow.innerHTML = '<aside></aside>'
    panel.insertAdjacentHTML('beforeend', '<div id="slot">PRIVATE</div>')
    tick()
    assert.deepEqual(state.rows.map(e => e.type), ['send'])
    target = doc.querySelector('#slot')
    tick()
    tick()
    flow.insertAdjacentHTML('beforeend', '<article><div data-v4-markdown>PRIVATE</div></article>')
    target = flow.querySelector('div')
    tick()
    target = panel
    doc.querySelector('#slot').remove()
    panel.querySelector('label').dataset.mode = 'idle'
    tick()
    assert.deepEqual(state.rows.map(e => e.type), ['send', 'visible-card', 'visible-text', 'idle'])
    assert.doesNotMatch(JSON.stringify(state.rows), /PRIVATE/)
  } finally { window.close() }
})
