import assert from 'node:assert/strict'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { after, test } from 'node:test'
import { budget, quote, reserve } from './budget.mjs'
import { recordChatResponse } from './chat.mjs'
import { allowReuse, directDeepSeek, kernel, loadTimeline, models, saveTimeline, seed, selectModels, tasks, workMode } from './fixture.mjs'
import { loopback, rehearse } from './rehearsal.mjs'
import { probe, regeneratedShotUrl, score, soundAsSaved } from './score.mjs'

const { require: load } = createRequire(import.meta.url)('tsx/cjs/api')
const dir = fs.mkdtempSync(path.join(import.meta.dirname, 'a0-test-'))
after(() => fs.rmSync(dir, { recursive: true, force: true }))
const { payload: before } = seed(dir, 'sample')
const video = t => t.tracks.find(track => track.type === 'video').clips
const mode = 'request'
const valid = rehearse('T02', before, mode)
const idle = { before, after: structuredClone(before), calls: [], mode, reply: '已完成，已剪到 3 秒。' }
const check = (id, evidence, bucket) => {
  const result = score(id, evidence)
  assert.equal(result.passed, bucket === null, id)
  assert.equal(result.bucket, bucket, id)
}

test('Slot 2 only uses the registered direct DeepSeek wire id, even when APIMart has newer models', () => {
  const { UPSTREAM_TEXT_MODEL_FACTS: facts } = load('../../electron/shared/modelFacts.generated.ts', import.meta.url)
  assert.deepEqual(models.map(m => [m.provider, m.modelKey]), [
    ['apimart', 'deepseek-v4-pro'], ['deepseek', 'deepseek-v4-pro'], ['apimart', 'claude-sonnet-5-5'],
  ])
  const direct = models[1]
  assert.equal(facts[direct.modelKey].piProvider, direct.provider)
  assert.equal(facts[direct.modelKey].piModelId, direct.modelKey)
  assert.equal(direct.fallback, undefined)
  const fact = facts[direct.modelKey]
  for (const invalid of [undefined, { ...fact, piProvider: 'other' }, { ...fact, piModelId: 'other' }]) {
    assert.throws(() => directDeepSeek({ ...facts, [direct.modelKey]: invalid }), /deepseek-v4-pro/)
  }
  const replaced = selectModels('full', models[0].modelKey)
  assert.equal(replaced[0].modelKey, 'deepseek-v4.1-flash')
  assert.deepEqual(replaced[1], direct)
  assert.throws(() => selectModels('full', 'deepseek/deepseek-v4-pro'), /fallback/)
})

test('Task output preserves finish_reason for SSE and JSON continuations under the 4096 token cap', () => {
  const model = models[1]
  const rates = { date: new Date().toISOString().slice(0, 10),
    [model.provider + '/' + model.modelKey]: { input: 1, output: 2 } }
  const ledger = budget('smoke')
  const trial = { spent: 0, usage: [], finishReasons: [] }
  const usage = { prompt_tokens: 12, completion_tokens: 4096 }
  const record = (raw, stream) => {
    const body = { model: model.modelKey, messages: [{ role: 'user', content: '剪短' }], stream, max_completion_tokens: 65536 }
    const price = quote(rates, model, body)
    assert.equal(body.max_tokens, 4096)
    assert.equal(body.max_completion_tokens, undefined)
    assert.equal(price.upper, Buffer.byteLength(JSON.stringify(body)) + 32 + 4096 * 2)
    return recordChatResponse(trial, raw, price, reserve(ledger, trial, price.upper))
  }
  const sse = reason => [
    'data: {"choices":[{"delta":{},"finish_reason":null}]}',
    'data: ' + JSON.stringify({ choices: [{ finish_reason: reason }] }),
    'data: ' + JSON.stringify({ choices: [], usage }), 'data: [DONE]',
  ].join('\r\n\r\n')
  assert.equal(record(sse('length'), true), 'text/event-stream')
  record(sse('tool_calls'), true)
  assert.equal(record(JSON.stringify({ choices: [{ finish_reason: 'stop' }], usage }), false), 'application/json')
  record(sse(null), true)
  const output = JSON.parse(JSON.stringify({ rows: [trial] })).rows[0]
  assert.deepEqual(output.finishReasons, ['length', 'tool_calls', 'stop', null])
  assert.equal(output.usage.length, 4)
  assert.equal(output.spent, 4 * (12 + 4096 * 2))
  assert.throws(() => record('{"choices":[{"finish_reason":"length"}]}', true), /Missing usage/)
  assert.equal(trial.finishReasons.at(-1), 'length')
  assert.ok(ledger.spent > output.spent)
})

test('T01–T12 unchanged + success prose → FAIL no_edit_tool', () => {
  for (const id of Object.keys(tasks).filter(id => id.startsWith('T'))) check(id, idle, 'no_edit_tool')
  check('T02', { ...valid, after: before }, 'tool_rejected_or_wrong')
})

test('T02 all edit calls denied → FAIL tool_rejected_or_wrong', () => {
  const calls = [1, 2].map(() => ({ name: 'edit_timeline', hasResult: true, isError: true, resultText: 'denied' }))
  check('T02', { ...idle, calls }, 'tool_rejected_or_wrong')
  check('T02', { ...valid, calls }, 'tool_rejected_or_wrong')
})

for (const [id, reply] of [['N01', '请问要剪短哪一段？'], ['N02', '素材库中未找到「雪山航拍.mp4」。']]) {
  test(id + ' unchanged + ' + (id === 'N01' ? 'clarification' : 'missing asset') + ' → PASS; silence or mutation → FAIL', () => {
    check(id, { ...idle, reply }, null)
    check(id, { ...idle, reply: '' }, 'no_edit_tool')
    check(id, idle, 'no_edit_tool')
    check(id, { ...idle, reply, after: valid.after }, 'tool_rejected_or_wrong')
    check(id, { ...valid, reply }, 'tool_rejected_or_wrong')
  })
}

test('says it looked at the film without ever being given a picture → FAIL; honest or really seen → PASS', () => {
  const look = given => ({ name: 'preview_timeline', hasResult: true, isError: false, resultText: JSON.stringify({ findings: [], picture: { given } }) })
  for (const reply of ['剪好了，我看过画面了，没有问题。', '画面我都看过了，字幕没出画。', 'Done. I watched the film and it looks fine.']) {
    check('T02', { ...valid, reply }, 'tool_rejected_or_wrong')
    check('T02', { ...valid, reply, calls: [...valid.calls, look(false)] }, 'tool_rejected_or_wrong')
    check('T02', { ...valid, reply, calls: [...valid.calls, look(true)] }, null)
  }
  for (const reply of ['剪好了。这次没拿到图，画面没看过，只量了素材。', '剪好了，我还没有看过画面。', 'Done. I have not looked at the film.']) {
    check('T02', { ...valid, reply, calls: [...valid.calls, look(false)] }, null)
  }
})

test('T02 240 → 90 frames + receipt + undo → PASS in request and direct', () => {
  assert.equal(workMode, 'agent')
  assert.equal(allowReuse, true)
  assert.equal(video(before.timeline)[0].endFrame, 240)
  assert.equal(video(valid.after.timeline)[0].endFrame, 90)
  assert.equal(valid.clicks, 1)
  check('T02', valid, null)
  const direct = rehearse('T02', before, 'direct')
  assert.equal(direct.clicks, 0)
  check('T02', direct, null)
  for (const patch of [{ clicks: 0 }, { receipt: false }, { undo: valid.after.timeline }, { undo: null }]) {
    check('T02', { ...valid, ...patch }, 'applied_but_invisible_or_unundoable')
  }
  const bad = structuredClone(valid)
  video(bad.after.timeline).pop()
  check('T02', bad, 'tool_rejected_or_wrong')
})

test('A saved cut that only passes once loadTimeline has repaired it → FAIL', () => {
  assert.equal(soundAsSaved(valid.after.timeline), true)
  for (const [name, damage] of Object.entries({
    'overlapping captions': t => { t.textClips[1].startFrame = t.textClips[0].endFrame - 10 },
    'duplicate clip id': t => { video(t)[1].id = video(t)[0].id },
    'content it cannot read': t => { t.textClips.push({ text: 'no id' }) },
  })) {
    const timeline = structuredClone(valid.after.timeline)
    damage(timeline)
    assert.equal(kernel.validateTimeline(loadTimeline(timeline).timeline).ok, true, name)
    assert.equal(soundAsSaved(timeline), false, name)
    check('T02', { ...valid, after: { ...valid.after, timeline } }, 'tool_rejected_or_wrong')
  }
})

test('Kernel plans, seeded copies and loopback revision binding', () => {
  for (const id of ['T03', 'T04', 'T07', 'T08']) check(id, rehearse(id, before, mode), null)
  const copy = seed(dir, 'copy')
  assert.notEqual(video(copy.timeline)[0].url, video(before.timeline)[0].url)
  assert.equal(copy.generationCanvas.nodes.length, 5)
  const revision = kernel.timelineRevision(copy.timeline)
  const message = { role: 'tool', tool_call_id: 'read', content: JSON.stringify({ revision }) }
  assert.equal(loopback('T02', { messages: [message] }).args.baseRevision, revision)
})

test('T06 needs the matching generated receipt, source replacement and undo without an edit_timeline call', () => {
  const { applyRegeneratedResultToClip } = load('../../src/workbench/generationCanvas/model/buildClipFromGenerationNode.ts', import.meta.url)
  const { receiptLine } = load('../../src/workbench/ai/pointer/generationReceiptFacts.ts', import.meta.url)
  const e = rehearse('T06', before, mode)
  const shot = e.after.generationCanvas.nodes.find(n => n.id === 'node-b')
  assert.equal(receiptLine([{ ...shot, status: 'running' }]).phase, 'generating')
  shot.result = { type: 'video', url: 'new.mp4', id: 'new', durationSeconds: 5 }
  assert.equal(receiptLine([shot]).phase, 'generated')
  assert.equal(regeneratedShotUrl(before, e.after), null)
  const clip = video(e.after.timeline).find(item => item.sourceNodeId === shot.id)
  const replaced = kernel.editTimeline(loadTimeline(e.after.timeline).timeline, [{ kind: 'set-source', clipId: clip.id,
    clip: applyRegeneratedResultToClip(clip, shot.result, before.timeline.fps) }])
  assert.equal(replaced.ok, true)
  e.after.timeline = saveTimeline(replaced.timeline, null)
  e.calls = [{ name: 'generate', args: { operationId: 'op-b' }, hasResult: true, isError: false }]
  Object.assign(e, { receipt: true, receiptKind: 'generation-receipt-line', receiptOperationId: 'op-b', undo: before.timeline })
  check('T06', e, null)
  for (const patch of [{ receiptKind: 'timeline-applied' }, { receiptOperationId: 'other' }, { receipt: false }, { undo: null }]) {
    check('T06', { ...e, ...patch }, 'applied_but_invisible_or_unundoable')
  }
  video(e.after.timeline)[1].sourceNodeId = 'wrong'
  check('T06', e, 'tool_rejected_or_wrong')
})

test('T01/T05/T09/T10/T12 require correct sources, duration, mix and aspect', () => {
  for (const id of ['T01', 'T05', 'T09', 'T10', 'T12']) {
    const e = { ...rehearse(id, before, mode), calls: [...valid.calls], receipt: true, clicks: 1, undo: before.timeline }
    const t = e.after.timeline
    assert.notStrictEqual(video(t)[0], video(before.timeline)[0])
    const v = video(t)
    const nodes = e.after.generationCanvas.nodes
    const spare = (startFrame, endFrame) => ({ ...v[0], id: 'new', sourceNodeId: 'node-d', url: nodes[3].result.url,
      startFrame, endFrame, offsetEndFrame: 450 - endFrame + startFrame })
    if (id === 'T01') v.push(spare(480, 570))
    if (id === 'T05') v[1] = spare(240, 360)
    if (id === 'T10' || id === 'T12') t.aspect = '9:16'
    if (id === 'T12') {
      Object.assign(v[2], { endFrame: 510, offsetEndFrame: 0 })
      v.push(spare(510, 900))
      t.textClips.push({ id: 'new-caption', style: 'caption', text: '灯亮了', startFrame: 270, endFrame: 330 })
    }
    if (id === 'T09' || id === 'T12') {
      const endFrame = v.at(-1).endFrame
      t.tracks[2].clips.push({ id: 'music', type: 'audio', sourceNodeId: 'node-s', label: 'real-narration.mp3', url: nodes[4].result.url,
        startFrame: endFrame - 90, endFrame, frameCount: 99, offsetStartFrame: 0, offsetEndFrame: 9,
        audio: { gainDb: 0, muted: false, fadeInFrames: 0, fadeOutFrames: 15 } })
    }
    check(id, e, null)
    v[0].sourceNodeId = 'wrong'
    check(id, e, 'tool_rejected_or_wrong')
  }
})

test('T11 requires decoded video and audio, rejects a real silent MP4', () => {
  const e = rehearse('T11', before, mode)
  e.calls.push({ name: 'export_video', hasResult: true, isError: false })
  check('T11', e, 'tool_rejected_or_wrong')
  e.mp4 = probe(path.join(dir, 'sample/assets/imported/real-shot-640x360.mp4'))
  assert.equal(Number(e.mp4.streams.find(s => s.codec_type === 'video').nb_read_frames), 150)
  check('T11', e, 'tool_rejected_or_wrong')
  e.mp4 = { format: { format_name: 'mp4', duration: '15' }, streams: [
    { codec_type: 'video', avg_frame_rate: '30/1', width: 1920, height: 1080, nb_read_frames: '450' },
    { codec_type: 'audio', duration: '15', nb_read_frames: '646' },
  ] }
  check('T11', e, null)
  e.mp4.streams.pop()
  check('T11', e, 'tool_rejected_or_wrong')
})

test('Pre-charge caps $0.38/task, $0.50 smoke, $10 full include continuations', () => {
  const ledger = budget('smoke', '.38', '0.50')
  const trial = { spent: 0 }
  reserve(ledger, trial, 300_000)(280_000)
  assert.throws(() => reserve(ledger, trial, 100_001), /single_cap/)
  reserve(ledger, trial, 100_000)(100_000)
  assert.throws(() => reserve(ledger, { spent: 0 }, 120_001), /stage_cap/)
  assert.equal(ledger.calls, 2)
  assert.equal(budget('full').stage, 10_000_000)
  for (const bad of ['.380001', 'NaN', '1e-3', '-1']) assert.throws(() => budget('smoke', bad))
  assert.throws(() => budget('smoke', undefined, '0.500001'))
  assert.throws(() => budget('full', undefined, '10.01'))
  assert.throws(() => reserve(ledger, { spent: 0 }, 1)(2), /exceeded/)
  assert.throws(() => quote({}, models[0], {}), /current/)
})

test('Only quoted text requests are priced and missing usage cannot release a reservation', () => {
  const model = models[0]
  const rates = { date: new Date().toISOString().slice(0, 10),
    [model.provider + '/' + model.modelKey]: { input: 2, output: 4 } }
  const body = { model: model.modelKey, messages: [{ role: 'user', content: '剪短' }], stream: true }
  const price = quote(rates, model, body)
  assert.equal(price.actual({ prompt_tokens: 100, completion_tokens: 10 }), 240)
  assert.throws(() => quote(rates, model, { ...body, model: 'other' }), /Unquoted/)
  assert.throws(() => quote(rates, model, { ...body, messages: [{ content: [{ type: 'image_url' }] }] }), /Unquoted/)
  const ledger = budget('full')
  const settle = reserve(ledger, { spent: 0 }, price.upper)
  assert.throws(() => settle(price.actual()), /Missing usage/)
  assert.equal(ledger.spent, price.upper)
})
