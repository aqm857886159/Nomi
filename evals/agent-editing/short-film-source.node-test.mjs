import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { cleanupTestTemp, makeTempDir } from '../../scripts/_test-temp.mjs'
import * as capture from './short-film-capture.mjs'
import { meterRehearsal } from './short-film-wire.mjs'
import * as film from './short-film.mjs'
import { defaultModel, prompts } from './short-film-metrics.mjs'
import * as metrics from './short-film-metrics.mjs'

const message = (usage, timestamp) => ({ type: 'message', message: { role: 'assistant', model: defaultModel, provider: 'apimart', usage, timestamp } })
const usage = (total, cacheRead = 0) => ({ input: 4000 - cacheRead, output: 10, cacheRead, cacheWrite: 0,
  cost: { input: total, cacheRead: 0, cacheWrite: 0, output: 0, total } })

test('paired capture needs ten sequential identical request bodies and rejects retries, missing fields or changed models', async () => {
  const input = metrics.probeInput(defaultModel, 'gemini')
  const base = { model: defaultModel, provider: 'apimart', protocol: 'gemini', requestBody: JSON.stringify(input.body),
    usageMetadata: { promptTokenCount: 3000, candidatesTokenCount: 1 } }
  const rows = [0, 500, 1000, 2000, 5000].flatMap((gap, i) => [
    { ...base, startedAt: i * 10000, endedAt: i * 10000 + 100 },
    { ...base, startedAt: i * 10000 + 100 + gap, endedAt: i * 10000 + 200 + gap },
  ])
  const result = await metrics.replayProbe(rows)
  assert.equal(result.mode, 'unverified-import')
  assert.deepEqual(result.pairs.map(p => p.gapMs), [0, 500, 1000, 2000, 5000])
  assert.equal(result.pairs[3].second.cacheRead, null)
  await assert.rejects(metrics.replayProbe([...rows, rows[0]]), /ten/)
  for (const override of [{ requestBody: '{}' }, { model: 'unknown' }, { startedAt: -1 }, { usageMetadata: undefined }]) {
    await assert.rejects(metrics.replayProbe([{ ...rows[0], ...override }, ...rows.slice(1)]))
  }
})

test('paid compaction and branch summaries consume their POST and reset pi cache only after the previous receipt', () => {
  const plain = { model: defaultModel, messages: [{ role: 'user', content: prompts[0] }] }
  for (const type of ['compaction', 'branch_summary']) {
    const entries = [message(usage(0.01, 3000), 1), { type, usage: usage(0.02) }, message(usage(0.03), 3)]
    const calls = capture.joinReceipts(entries, [plain, plain, plain])
    assert.equal(calls[1].summary.type, type)
    assert.equal(calls[2].afterCompaction, true)
    assert.deepEqual(calls.map(c => (c.summary ?? c.assistant).usage.cost.total), [0.01, 0.02, 0.03])
    assert.throws(() => capture.joinReceipts(entries, [plain, plain]), /receipt|request/)
  }
})

test('visible prose follows send, excludes thought/tool events and preserves later disk settlement', () => {
  const events = [
    { type: 'send', at: 10 }, { type: 'thinking_delta', at: 20 }, { type: 'toolcall_delta', at: 40 },
    { type: 'tool-end', at: 71 }, { type: 'visible-text', at: 100 }, { type: 'idle', at: 101 }, { type: 'saved', at: 135 },
  ]
  assert.deepEqual(capture.turnTimes(events), { sentAt: 10, firstVisibleAt: 100, endedAt: 101, savedAt: 135 })
  assert.throws(() => capture.turnTimes(events.filter(e => e.type !== 'visible-text')), /visible-text/)
  assert.throws(() => capture.turnTimes(events.concat({ type: 'send', at: 136 })), /send/)
  assert.throws(() => capture.turnTimes(events.map(e => e.type === 'idle' ? { ...e, at: 50 } : e)), /order/)
  assert.throws(() => capture.turnTimes(events.map(e => e.type === 'tool-end' ? { ...e, at: 120 } : e)), /order/)
})

test('same local evidence path replays pi JSONL, a tool continuation, raw Gemini usage, paid summary and three cuts', () => {
  const root = makeTempDir('short-film-source-')
  try {
    film.writeRehearsal(root)
    const read = () => film.captureSeries(root)
    const result = read()
    assert.equal(result.mode, 'rehearsal')
    assert.equal(result.samples.length, 3)
    const full = result.medians.all
    assert.equal(full.requests, 5)
    assert.equal(full.summaryRequests, 1)
    assert.ok(full.summaryUsd > 0)
    assert.ok(Math.abs(full.usageUsd - result.medians.turns.reduce((n, t) => n + t.usageUsd, 0)) < 1e-12)
    assert.equal(full.waste.missCount, result.medians.turns.reduce((n, t) => n + t.waste.missCount, 0))
    assert.ok(full.waste.missCount > 0)
    assert.ok(full.persistedMs > full.wallMs)
    assert.doesNotMatch(JSON.stringify(result), /base64|assets\/|做一条|PRIVATE|credential|visible-text/)
    const altered = capture.captureFilm(root)
    altered.forEach(t => { t.mode = 'measured' })
    assert.throws(() => film.summarizeFilm(altered), /modes/)
    altered.forEach(t => { t.mode = 'unverified-import' })
    altered[1].session = altered[0].session
    assert.throws(() => film.summarizeFilm(altered), /duplicate/)
    const dir = path.join(root, 'trial-2')
    const mutate = (name, change, verify) => {
      const file = path.join(dir, name)
      const old = fs.readFileSync(file, 'utf8')
      try { fs.writeFileSync(file, change(old)); verify() } finally { fs.writeFileSync(file, old) }
    }
    mutate('events.jsonl', text => text.split('\n').filter(l => !l.includes('visible-text')).join('\n'), () => assert.throws(read, /visible-text/))
    mutate('wire.jsonl', text => text.replace(/"cachedContentTokenCount":\d+,/, ''), () => {
      const sample = read().samples[1].all
      assert.equal(sample.cacheHitRatio, null)
      assert.equal(sample.waste, null)
    })
    mutate('wire.jsonl', text => text.replaceAll(defaultModel, 'unexpected-model'), () => assert.throws(read, /model/))
    mutate('wire.jsonl', text => text.replace(/^[^\n]+/, line => {
      const first = JSON.parse(line), body = JSON.parse(first.requestBody)
      body.tools.push({ name: 'PRIVATE' })
      return JSON.stringify({ ...first, requestBody: JSON.stringify(body) })
    }), () => assert.throws(read, /tools/))
    mutate('before.json', () => fs.readFileSync(path.join(dir, 'turn-1.json'), 'utf8'), () => assert.throws(read, /empty/))
    mutate('turn-1.json', text => {
      const project = JSON.parse(text)
      project.payload.timeline.tracks.find(t => t.type === 'video').clips[0].endFrame--
      return JSON.stringify(project)
    }, () => assert.throws(read, /shot/))
    mutate('turn-2.json', text => {
      const project = JSON.parse(text)
      const clips = project.payload.timeline.tracks.find(t => t.type === 'video').clips
      clips[1].url = clips[0].url
      return JSON.stringify(project)
    }, () => assert.throws(read, /media/))
  } finally { cleanupTestTemp(root) }
})

test('integrity of protocol paths and paired delay measurements', async t => {
  await t.test('dynamic fields stay private even if they resemble protocol keys', () => {
    const body = value => ({ contents: [{ parts: [{ functionResponse: { response: { ClientAlice: { text: value } } } }] }] })
    const delta = metrics.firstDifference(body(1), body(2))
    assert.equal(delta.field, 'contents[0].parts[0].functionResponse.response.#0.#0')
    assert.doesNotMatch(JSON.stringify(delta), /ClientAlice/)
  })
  const base = { model: defaultModel, provider: 'apimart', protocol: 'gemini',
    requestBody: JSON.stringify(metrics.probeInput(defaultModel, 'gemini').body),
    usageMetadata: { promptTokenCount: 3000, candidatesTokenCount: 1 } }
  const rows = [0, 500, 1000, 2000, 5000].flatMap((delay, i) => [
    { ...base, startedAt: i * 10000, endedAt: i * 10000 + 100 },
    { ...base, startedAt: i * 10000 + 100 + delay, endedAt: i * 10000 + 200 + delay },
  ])
  await t.test('native model is explicit', () => assert.rejects(metrics.replayProbe(rows.map(r => ({ ...r, model: undefined }))), /model/))
  await t.test('response model agrees', () => assert.rejects(metrics.replayProbe([{ ...base, startedAt: 0, endedAt: 100,
    responseModel: 'different' }, ...rows.slice(1)]), /model/))
  await t.test('five zero intervals cannot stand for five different delays', () => assert.rejects(metrics.replayProbe(
    rows.map((r, i) => ({ ...r, startedAt: i * 100, endedAt: i * 100 + 100 }))), /gap/))
})

test('integrity of a local private export', async t => {
  const root = makeTempDir('film 中文 审查-')
  try {
    film.writeRehearsal(root)
    const dir = path.join(root, 'trial-1')
    const read = () => film.captureSeries(root)
    const rewrite = (file, change, verify) => {
      const original = fs.readFileSync(file, 'utf8')
      try { fs.writeFileSync(file, change(original)); verify() } finally { fs.writeFileSync(file, original) }
    }
    const lines = (file, change, verify) => rewrite(path.join(dir, file), text => {
      const rows = text.trim().split('\n').map(line => JSON.parse(line))
      change(rows)
      return rows.map(r => JSON.stringify(r)).join('\n') + '\n'
    }, verify)
    const session = '.nomi/agent-sessions/film/session.jsonl'
    for (const [file, change, reason, label] of [
      ['events.jsonl', rows => { rows.find(r => r.type === 'visible-text').at = 1 }, /visible/, 'text before first POST'],
      ['wire.jsonl', rows => { rows[1].endedAt = 1020 }, /idle/, 'dialogue after idle but before save'],
      ['wire.jsonl', rows => { rows[0].startedAt = '50' }, /turn|time/, 'string POST timestamp'],
      ['events.jsonl', rows => { rows.find(r => r.type === 'tool-end').at = null }, /order/, 'null tool timestamp'],
      [session, rows => { rows.find(r => r.type === 'compaction').usage.cost.total /= 10000 }, /cost/, 'inconsistent compaction cost'],
      [session, rows => {
        const cost = rows.find(r => r.message?.usage).message.usage.cost
        cost.totalFromProvider = true
        cost.total /= 10000
      }, /cost/, 'unsubstantiated provider cost'],
      ['wire.jsonl', rows => {
        const body = JSON.parse(rows[0].requestBody)
        body.generationConfig = { thinkingConfig: { thinkingLevel: 'HIGH' } }
        rows[0].requestBody = JSON.stringify(body)
      }, /thinking/, 'changed initial thinking'],
    ]) await t.test(label, () => lines(file, change, () => assert.throws(read, reason)))
    for (const data of [{ status: 'aborted' }, { status: 'failed' }, { status: 'completed', pricing: 'unpriced' },
      { status: 'completed', stopped: true }, { status: 'completed', error: 'failure' }]) {
      await t.test('incomplete lane trace ' + JSON.stringify(data), () => lines(session,
        rows => rows.push({ id: 'trace', type: 'custom', customType: 'nomi.ui.trace', data }), () => assert.throws(read, /trace/)))
    }
    const trials = capture.captureFilm(root)
    await t.test('report the current checkout with three offline short-film trials', async t => {
      const report = film.summarizeFilm(trials)
      const { usage } = fs.readFileSync(path.join(dir, session), 'utf8').trim().split('\n')
        .map(line => JSON.parse(line)).find(row => row.type === 'compaction')
      assert.deepEqual(report.samples[0].posts[3], {
        turn: 3, kind: 'compaction', startedMs: 50, endedMs: 170, sentOffsetMs: 4000, prefixChanged: true,
        promptTokens: usage.input + usage.cacheRead + usage.cacheWrite, cacheRead: 0, cacheHitRatio: 0,
        usageUsd: usage.cost.total, costSource: 'pi',
      })
      assert.equal(report.samples[0].protocol, 'gemini')
      assert.match(report.samples[0].thinking, /^[0-9a-f]{64}$/)
      // Reuse the three projects already replayed through the editing kernel.
      const current = await meterRehearsal('short-film', report, trials)
      assert.equal(current.model, defaultModel)
      assert.equal(current.budget.status, 'complete')
      assert.equal(current.samples.length, 3)
      assert.equal(current.medians.all.billedUsd, null)
      const { firstTextMs, wallMs, requests, usageUsd, cacheHitRatio, waste } = current.medians.all
      t.diagnostic(JSON.stringify({
        task: current.task, revision: current.revision, model: current.model, mode: current.mode,
        synthetic: current.synthetic, trials: current.samples.length, billedUsd: null,
        medians: { firstTextMs, wallMs, requests, usageUsd, cacheHitRatio, waste },
        prefixChanges: current.samples.map(sample => sample.breaks.length),
      }))
    })
    await t.test('different protocols cannot share the same median', () => {
      const other = structuredClone(trials)
      for (const turn of other[1].turns) for (const request of turn.requests) request.protocol = 'openai'
      assert.throws(() => film.summarizeFilm(other), /protocol/)
    })
    for (const [name, change] of [
      ['project owner', c => { c.url = c.url.replace('/film/', '/other/') }],
      ['query string', c => { c.url += '?stale=1' }],
      ['framing', c => { c.framing = { scale: 2 } }],
      ['source range', c => { c.offsetStartFrame = 10 }],
    ]) await t.test(name, () => {
      const changeCut = text => {
        const project = JSON.parse(text)
        change(project.payload.timeline.tracks.find(track => track.type === 'video').clips[0])
        return JSON.stringify(project)
      }
      const verify = () => assert.throws(read, /media|framing|source/)
      const cut = i => path.join(dir, 'turn-' + i + '.json')
      if (name === 'framing' || name === 'source range') rewrite(cut(2), changeCut, verify)
      else rewrite(cut(1), changeCut, () => rewrite(cut(2), changeCut, () => rewrite(cut(3), changeCut, verify)))
    })
    for (const link of ['.nomi', '.nomi/agent-sessions']) await t.test('outside ' + link, () => {
      const name = 'linked-' + path.basename(link)
      const copy = path.join(root, name)
      fs.cpSync(dir, copy, { recursive: true, filter: file => file !== path.join(dir, link) })
      fs.symlinkSync(path.join(dir, link), path.join(copy, link), process.platform === 'win32' ? 'junction' : 'dir')
      rewrite(path.join(root, 'manifest.json'), text => text.replace('trial-1', name), () => assert.throws(read, /outside export/))
    })
  } finally { cleanupTestTemp(root) }
})

function makeGuardTrial(root) {
  film.writeRehearsal(root)
  const guards = []
  const lines = file => fs.readFileSync(file, 'utf8').trim().split('\n').map(line => JSON.parse(line))
  const write = (file, rows) => fs.writeFileSync(file, rows.map(row => JSON.stringify(row)).join('\n') + '\n')
  for (const name of ['trial-1', 'trial-2', 'trial-3']) {
    const dir = path.join(root, name)
    const wire = lines(path.join(dir, 'wire.jsonl'))
    const bodies = wire.map((row, i) => ({ kind: 'allowed-request', via: 'fetch', method: 'POST', host: 'api.apimart.ai',
      at: new Date(row.startedAt).toISOString(), pid: 1, seq: i + 1, url: 'https://api.apimart.ai/v1beta/models/' + defaultModel +
        ':streamGenerateContent?<redacted>', body: { text: row.requestBody, truncated: false } }))
    const file = path.join(dir, 'bodies.json')
    fs.writeFileSync(file, JSON.stringify(bodies))
    guards.push({ file, bodies })
    const session = path.join(dir, '.nomi/agent-sessions/film/session.jsonl')
    const entries = lines(session)
    const charged = entries.filter(e => e.message?.role === 'assistant' || e.type === 'compaction')
    for (const [i, entry] of charged.entries()) {
      if (entry.message) Object.assign(entry.message, { timestamp: wire[i].startedAt - 5, durationMs: 125, thinkingLevel: 'low' })
    }
    write(session, entries)
  }
  return { guards, lines, write }
}

test('Mac source pairs native request logs with pi durations and separately charged compaction', async t => {
  const root = makeTempDir('film-mac-')
  try {
    const { guards, lines, write } = makeGuardTrial(root)
    const read = () => film.captureSeries(root, { source: 'guard' })
    await t.test('reported cache is distinct from pi counts and missing summary time stays null', () => {
      const result = read()
      assert.equal(result.source, 'guard')
      assert.equal(result.samples[0].posts[0].endedMs, 170)
      assert.equal(result.samples[0].posts[3].endedMs, null)
      assert.equal(result.medians.all.cacheHitRatio, null)
      assert.ok(result.medians.all.piCacheRead > 0)
      assert.ok(result.medians.all.piWaste.missCount > 0)
      assert.ok(result.medians.all.summaryUsd > 0)
      assert.doesNotMatch(JSON.stringify(result), /apimart\.ai|PRIVATE|base64|\.json|做一条/)
    })
    const { file, bodies } = guards[0]
    for (const [label, change, reason] of [
      ['truncated request', row => { row.body.truncated = true }, /truncated/],
      ['unexpected model', row => { row.url = row.url.replace(defaultModel, 'unexpected') }, /model|POST/],
      ['late request', row => { row.at = new Date(1800).toISOString() }, /turn|order/],
      ['guard error', row => { row.kind = 'allowed-response'; row.status = 500 }, /response/],
    ]) await t.test(label, () => {
      const changed = structuredClone(bodies)
      change(changed[0])
      fs.writeFileSync(file, JSON.stringify(changed))
      try { assert.throws(read, reason) } finally { fs.writeFileSync(file, JSON.stringify(bodies)) }
    })
    const session = path.join(root, 'trial-2/.nomi/agent-sessions/film/session.jsonl')
    const original = lines(session)
    for (const [field, value, reason] of [['durationMs', undefined, /duration/], ['durationMs', 2000, /idle|turn/],
      ['thinkingLevel', 'high', /thinking/]]) await t.test(field + ' ' + value, () => {
      const entries = structuredClone(original)
      entries.find(e => e.message?.role === 'assistant').message[field] = value
      write(session, entries)
      try { assert.throws(read, reason) } finally { write(session, original) }
    })
  } finally { cleanupTestTemp(root) }
})

test('evidence integrity prevents paired rehearsal receipts entering a fetch series', async () => {
  const base = { model: defaultModel, provider: 'apimart', protocol: 'gemini',
    requestBody: JSON.stringify(metrics.probeInput(defaultModel, 'gemini').body),
    usageMetadata: { promptTokenCount: 3000, candidatesTokenCount: 1 } }
  const rows = [0, 500, 1000, 2000, 5000].flatMap((delay, i) => [
    { ...base, startedAt: i * 10000, endedAt: i * 10000 + 100 },
    { ...base, startedAt: i * 10000 + 100 + delay, endedAt: i * 10000 + 200 + delay },
  ])
  const marked = rows.map(row => ({ ...row, via: 'rehearsal-vendor' }))
  assert.equal((await metrics.replayProbe(marked)).mode, 'rehearsal')
  marked[0].via = 'fetch'
  await assert.rejects(metrics.replayProbe(marked), /transport/)
})

test('evidence integrity requires one transport and complete pi transcripts', async t => {
  const root = makeTempDir('film-source-identity-')
  try {
    const { guards } = makeGuardTrial(root)
    const read = () => film.captureSeries(root, { source: 'guard' })
    const manifest = path.join(root, 'manifest.json')
    const input = JSON.parse(fs.readFileSync(manifest, 'utf8'))
    delete input.mode
    fs.writeFileSync(manifest, JSON.stringify(input))
    assert.equal(read().mode, 'unverified-import')
    const via = change => guards.forEach(({ file, bodies }, trial) => {
      fs.writeFileSync(file, JSON.stringify(bodies.map((row, i) => ({ ...row, via: change(trial, i) }))))
    })
    await t.test('a single stand-in POST cannot enter a fetch trial', () => {
      via((trial, i) => !trial && !i ? 'rehearsal-vendor' : 'fetch')
      assert.throws(read, /transport/)
    })
    await t.test('all stand-ins force rehearsal without a manifest label', () => {
      via(() => 'rehearsal-vendor')
      assert.equal(read().mode, 'rehearsal')
    })
    await t.test('a rehearsal label cannot hide mixed trials', () => {
      fs.writeFileSync(manifest, JSON.stringify({ ...input, mode: 'rehearsal' }))
      via(trial => trial ? 'rehearsal-vendor' : 'fetch')
      assert.throws(read, /transport/)
    })
    await t.test('missing transport is not a fetch', () => {
      via(() => undefined)
      assert.throws(read, /transport/)
    })
    await t.test('the last failed trace cannot disappear at an incomplete archive boundary', () => {
      via(() => 'fetch')
      const file = path.join(root, 'trial-1/.nomi/agent-sessions/film/session.jsonl')
      fs.appendFileSync(file, JSON.stringify({ type: 'custom', id: 'last', customType: 'nomi.ui.trace', data: { status: 'failed' } }))
      assert.throws(read, /incomplete|newline/i)
    })
  } finally { cleanupTestTemp(root) }
})

test('evidence integrity keeps other captions and ripple timing', async t => {
  const runs = film.dryTrials()
  for (const run of runs) for (const [i, { timeline }] of run.turns.entries()) {
    const caption = timeline.textClips.find(c => c.style === 'caption')
    const start = (i ? 9 : 10) * timeline.fps
    timeline.textClips.push({ ...caption, id: 'first', startFrame: 0, endFrame: 60 },
      { ...caption, id: 'last', startFrame: start, endFrame: start + 60 })
  }
  assert.equal(film.summarizeFilm(runs).samples.length, 3)
  for (const [label, change] of [
    ['deleted caption', clips => clips.pop()],
    ['rewritten caption', clips => { clips.at(-2).text = 'different' }],
    ['moved caption', clips => { clips.at(-1).startFrame++ }],
    ['new caption', clips => clips.push({ ...clips.at(-1), id: 'other' })],
    ['reformatted caption', clips => { clips.at(-1).scale = 2 }],
  ]) await t.test(label, () => {
    const changed = structuredClone(runs)
    change(changed[1].turns[1].timeline.textClips)
    assert.throws(() => film.summarizeFilm(changed), /caption|text/)
  })
})

test('Mac source observes only the current foreground text inside the scrolled viewport', async t => {
  const { JSDOM } = await import('jsdom')
  for (const scenario of ['scroll', 'background', 'hidden', 'obscured']) await t.test(scenario, () => {
    const { window } = new JSDOM('<section><button data-v4-send-intent="send"></button><div id="composer"></div>' +
      '<main><article><div data-v4-markdown>old</div></article></main></section>', { pretendToBeVisual: true })
    const doc = window.document, panel = doc.querySelector('section'), flow = doc.querySelector('main')
    const selectors = { send: 'button', composer: '#composer', user: 'aside', assistant: 'article', flow: 'main' }
    let tick, top = 120, bottom = 100, foreground = true, covering = false
    window.setInterval = fn => { tick = fn; return 1 }
    doc.hasFocus = () => foreground
    const rect = (y, height) => new window.DOMRect(10, y, 100, height)
    flow.getBoundingClientRect = () => rect(0, bottom)
    window.HTMLElement.prototype.getClientRects = () => [rect(0, 100)]
    window.Range.prototype.getClientRects = () => [rect(top, 20)]
    doc.elementFromPoint = () => covering ? panel : flow.querySelector('article:last-child div')
    try {
      const state = capture.watchPanel(panel, selectors)
      panel.querySelector('button').click()
      panel.querySelector('#composer').dataset.mode = 'running'
      flow.insertAdjacentHTML('beforeend', '<aside></aside><div data-v4-markdown>tool</div><article><div data-v4-markdown> </div></article>')
      tick()
      assert.deepEqual(state.rows.map(row => row.type), ['send'])
      flow.querySelector('article:last-child div').textContent = 'PRIVATE'
      if (scenario === 'scroll') {
        tick()
        assert.equal(state.rows.length, 1)
        bottom = 2000
        top = window.innerHeight + 20
        tick()
        assert.equal(state.rows.length, 1)
      }
      top = 25
      if (scenario === 'background') foreground = false
      if (scenario === 'hidden') Object.defineProperty(doc, 'visibilityState', { value: 'hidden' })
      if (scenario === 'obscured') covering = true
      tick()
      panel.querySelector('#composer').dataset.mode = 'idle'
      tick()
      if (scenario === 'scroll') assert.deepEqual(state.rows.map(r => r.type), ['send', 'visible-text', 'idle'])
      else assert.throws(() => capture.turnTimes([...state.rows, { type: 'saved', at: Date.now() }]), /background|visible-text/i)
      assert.doesNotMatch(JSON.stringify(state.rows), /PRIVATE/)
    } finally { window.close() }
  })
})
