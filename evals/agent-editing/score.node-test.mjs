import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { after, test } from 'node:test'
import { budget, quote, reserve } from './budget.mjs'
import { allowReuse, kernel, models, seed, tasks, workMode } from './fixture.mjs'
import { loopback, rehearse } from './rehearsal.mjs'
import { probe, score } from './score.mjs'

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

test('Kernel plans, seeded copies and loopback revision binding', () => {
  for (const id of ['T03', 'T04', 'T07', 'T08']) check(id, rehearse(id, before, mode), null)
  const copy = seed(dir, 'copy')
  assert.notEqual(video(copy.timeline)[0].url, video(before.timeline)[0].url)
  assert.equal(copy.generationCanvas.nodes.length, 5)
  const revision = kernel.timelineRevision(copy.timeline)
  const message = { role: 'tool', tool_call_id: 'read', content: JSON.stringify({ revision }) }
  assert.equal(loopback('T02', { messages: [message] }).args.baseRevision, revision)
})

test('T01/T05/T06/T09/T10/T12 require correct sources, duration, mix and aspect', () => {
  for (const id of ['T01', 'T05', 'T06', 'T09', 'T10', 'T12']) {
    const e = { ...rehearse(id, before, mode), calls: [...valid.calls], receipt: true, clicks: 1, undo: before.timeline }
    const t = e.after.timeline
    assert.notStrictEqual(video(t)[0], video(before.timeline)[0])
    const v = video(t)
    const nodes = e.after.generationCanvas.nodes
    const spare = (startFrame, endFrame) => ({ ...v[0], id: 'new', sourceNodeId: 'node-d', url: nodes[3].result.url,
      startFrame, endFrame, offsetEndFrame: 450 - endFrame + startFrame })
    if (id === 'T01') v.push(spare(480, 570))
    if (id === 'T05') v[1] = spare(240, 360)
    if (id === 'T06') {
      nodes[1].result = { type: 'video', url: 'new.mp4', id: 'new' }
      v[1].url = 'new.mp4'
      e.calls.push({ name: 'generate', hasResult: true, isError: false })
    }
    if (id === 'T10' || id === 'T12') t.aspect = '9:16'
    if (id === 'T12') {
      Object.assign(v[2], { endFrame: 510, offsetEndFrame: 0 })
      v.push(spare(510, 900))
      t.textClips.push({ id: 'new-caption', style: 'caption', text: '灯亮了', startFrame: 270, endFrame: 330 })
    }
    if (id === 'T09' || id === 'T12') {
      const endFrame = v.at(-1).endFrame
      t.tracks[2].clips.push({ id: 'music', type: 'audio', sourceNodeId: 'node-s', url: nodes[4].result.url,
        startFrame: endFrame - 90, endFrame, frameCount: 99, offsetStartFrame: 0, offsetEndFrame: 9, audio: { fadeOutFrames: 15 } })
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
