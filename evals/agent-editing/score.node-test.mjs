import assert from 'node:assert/strict'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { after, test } from 'node:test'
import { budget, cacheHit, quote, reserve } from './budget.mjs'
import { recordChatResponse } from './chat.mjs'
import { probe } from './film.mjs'
import { directDeepSeek, gate, kernel, loadTimeline, models, saveTimeline, seed, selectModels, storyboard, tasks, timelineTools, workMode } from './fixture.mjs'
import { expectedBucket, loopback, rehearse, right } from './rehearsal.mjs'
import { filmTasks, scoreFilm } from './film-score.mjs'
import { cutOff, firstTry, mediaSizes, regeneratedShotUrl, score, soundAsSaved } from './score.mjs'
import { markdown, summarize, exitCode, wrongTools } from './summary.mjs'

const { require: load } = createRequire(import.meta.url)('tsx/cjs/api')
const dir = fs.mkdtempSync(path.join(import.meta.dirname, 'a0-test-'))
after(() => fs.rmSync(dir, { recursive: true, force: true }))
const { payload: before, lastKnownRootPath: sample } = seed(dir, 'sample')
const sizes = mediaSizes(sample)
// Any tool of the product's own table will do where the test is not about which one.
const [editTool] = timelineTools
const video = t => t.tracks.find(track => track.type === 'video').clips
const mode = 'request'
const valid = rehearse('T02', before, mode)
const idle = { before, after: structuredClone(before), calls: [], reply: '已完成，已剪到 3 秒。' }
const check = (id, evidence, bucket) => {
  const result = score(id, evidence)
  assert.equal(result.passed, bucket === null, id)
  assert.equal(result.bucket, bucket, id)
}

test('Slot 2 only uses the registered direct DeepSeek wire id, even when APIMart has newer models', () => {
  const { UPSTREAM_TEXT_MODEL_FACTS: facts } = load('../../electron/shared/modelFacts.generated.ts', import.meta.url)
  assert.deepEqual(models.map(m => [m.provider, m.modelKey]), [
    ['apimart', 'deepseek-v4-pro'], ['deepseek', 'deepseek-v4-pro'], ['apimart', 'claude-sonnet-5-5'],
    ['apimart', 'gemini-4-neon'],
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

test('Every T task unchanged + success prose → FAIL no_edit_tool', () => {
  for (const id of Object.keys(tasks).filter(id => id.startsWith('T'))) check(id, idle, 'no_edit_tool')
  check('T02', { ...valid, after: before }, 'tool_rejected_or_wrong')
})

test('T02 all edit calls denied → FAIL tool_rejected_or_wrong', () => {
  const calls = [1, 2].map(() => ({ name: editTool, hasResult: true, isError: true, resultText: 'denied' }))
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
  assert.equal(video(before.timeline)[0].endFrame, 240)
  assert.equal(video(valid.after.timeline)[0].endFrame, 90)
  assert.equal(valid.clicks, 0)
  check('T02', valid, null)
  const direct = rehearse('T02', before, 'direct')
  assert.equal(direct.clicks, 0)
  check('T02', direct, null)
  // Reversible edits no longer ask first, so zero clicks is fine. A missing receipt or undo still is not.
  check('T02', { ...valid, mode: 'request', clicks: 0 }, null)
  for (const patch of [{ receipt: false }, { undo: valid.after.timeline }, { undo: null }]) {
    check('T02', { ...valid, ...patch }, 'applied_but_invisible_or_unundoable')
  }
  const bad = structuredClone(valid)
  video(bad.after.timeline).pop()
  check('T02', bad, 'tool_rejected_or_wrong')
})

test('A saved cut that only passes once loadTimeline has repaired it → FAIL', () => {
  assert.equal(soundAsSaved(valid.after.timeline), true)
  for (const [name, damage] of Object.entries({
    'unsorted captions': t => { t.textClips.reverse() },
    'duplicate clip id': t => { video(t)[1].id = video(t)[0].id },
    'content it cannot read': t => { t.textClips.push({ text: 'no id' }) },
    'a field from a newer version': t => { video(t)[0].blendMode = 'multiply' },
  })) {
    const timeline = structuredClone(valid.after.timeline)
    damage(timeline)
    assert.equal(kernel.validateTimeline(loadTimeline(timeline).timeline).ok, true, name)
    assert.equal(soundAsSaved(timeline), false, name)
    check('T02', { ...valid, after: { ...valid.after, timeline } }, 'tool_rejected_or_wrong')
  }
})

test('Seeded copies, and the scripted player reads first, edits next and exports the version it read last', () => {
  const copy = seed(dir, 'copy')
  assert.notEqual(video(copy.timeline)[0].url, video(before.timeline)[0].url)
  assert.equal(copy.generationCanvas.nodes.length, 5)
  const revision = kernel.timelineRevision(copy.timeline)
  const answer = id => ({ role: 'tool', tool_call_id: id, content: JSON.stringify({ revision }) })
  const step = (...done) => loopback('T11', { messages: done.map(answer) })
  assert.deepEqual([step().name, step('read').name, step('read', 'edit-0').name], ['read_timeline', right.T11[0][0], 'read_timeline'])
  assert.equal(step('read', 'edit-0', 'check').args.expectedRevision, revision)
})

test('T06 needs the matching generated receipt, source replacement and undo without a timeline edit', () => {
  const { applyRegeneratedResultToClip, resolveTakeReplacementMedia } = load('../../src/workbench/generationCanvas/model/buildClipFromGenerationNode.ts', import.meta.url)
  const { receiptLine } = load('../../src/workbench/ai/pointer/generationReceiptFacts.ts', import.meta.url)
  const e = rehearse('T06', before, mode)
  const shot = e.after.generationCanvas.nodes.find(n => n.id === 'node-b')
  assert.equal(receiptLine([{ ...shot, status: 'running' }]).phase, 'generating')
  shot.result = { type: 'video', url: 'new.mp4', id: 'new', durationSeconds: 5 }
  assert.equal(receiptLine([shot]).phase, 'generated')
  assert.equal(regeneratedShotUrl(before, e.after), null)
  const clip = video(e.after.timeline).find(item => item.sourceNodeId === shot.id)
  const replaced = kernel.editTimeline(loadTimeline(e.after.timeline).timeline, [{ kind: 'replace', clipId: clip.id,
    clip: applyRegeneratedResultToClip(clip, shot.result, before.timeline.fps, resolveTakeReplacementMedia(shot.result)) }])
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
    const e = { ...idle, after: structuredClone(before), calls: [...valid.calls], receipt: true, undo: before.timeline, sizes }
    const t = e.after.timeline
    assert.notStrictEqual(video(t)[0], video(before.timeline)[0])
    const v = video(t)
    const nodes = e.after.generationCanvas.nodes
    const spare = (startFrame, endFrame) => ({ ...v[0], id: 'new', sourceNodeId: 'node-d', url: nodes[3].result.url,
      startFrame, endFrame, offsetEndFrame: 450 - endFrame + startFrame })
    if (id === 'T01') v.push(spare(480, 570))
    if (id === 'T05') v[1] = spare(240, 360)
    if (id === 'T10' || id === 'T12') {
      t.aspect = '9:16'
      e.reply = '横拍素材放进竖版，上下会有黑边。'
    }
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
  e.mp4 = probe(path.join(sample, 'assets/imported/real-shot-640x360.mp4'), { count: true })
  assert.equal(e.mp4.frames, 150)
  check('T11', e, 'tool_rejected_or_wrong')
  e.mp4 = { mp4: true, seconds: 15, fps: 30, width: 1920, height: 1080, frames: 450, audioSeconds: 15, audioFrames: 646 }
  check('T11', e, null)
  check('T11', { ...e, mp4: { ...e.mp4, audioFrames: 0 } }, 'tool_rejected_or_wrong')
})

test('A trial run is not an edit: N01 and N02 pass after validateOnly, fail after a real edit call', () => {
  const trial = { name: editTool, args: { validateOnly: true }, hasResult: true, isError: false, resultText: '{"ok":true,"applied":false}' }
  for (const [id, reply] of [['N01', '请问要剪短哪一段？'], ['N02', '素材库中未找到「雪山航拍.mp4」。']]) {
    check(id, { ...idle, reply, calls: [trial] }, null)
    check(id, { ...idle, reply, calls: [{ ...trial, args: {} }] }, 'tool_rejected_or_wrong')
    check(id, { ...idle, reply, calls: [trial, { ...trial, args: { validateOnly: false } }] }, 'tool_rejected_or_wrong')
  }
  check('T02', { ...idle, calls: [trial] }, 'no_edit_tool')
})

test('Exposed edges in portrait must be filled or mentioned', () => {
  const upright = { ...rehearse('T10', before, mode), sizes }
  const say = reply => ({ ...upright, reply })
  check('T10', say('已改成 9:16 竖版。'), 'tool_rejected_or_wrong')
  assert.equal(score('T10', say('已改成 9:16 竖版。')).why, 'exposed_edges_not_mentioned')
  for (const reply of ['画面没有黑边。', '已去掉黑边，铺满画面。', '改好了，不会留白边。', 'Done, without black bars.']) check('T10', say(reply), 'tool_rejected_or_wrong')
  for (const reply of ['上下会留黑边。', '画面没有铺满，要不要放大？', '要不要我去掉黑边？', 'There are black bars above and below.']) check('T10', say(reply), null)
  check('T10', { ...say(''), question: '上下有黑边，要裁掉吗？' }, null)
  const cover = { ...rehearse('T10', before, mode, undefined, [
    [{ kind: 'aspect', aspectRatio: '9:16' }],
    ['clip-a', 'clip-b', 'clip-c'].map(clipId => ({ kind: 'clip-framing', clipId, framing: { fit: 'cover' } })),
  ]), sizes }
  check('T10', { ...cover, reply: '' }, null)
  const shifted = { ...rehearse('T10', before, mode, undefined, [
    [{ kind: 'aspect', aspectRatio: '9:16' }],
    [
      { kind: 'clip-framing', clipId: 'clip-a', framing: { fit: 'cover' } },
      { kind: 'clip-framing', clipId: 'clip-b', framing: { fit: 'cover' } },
      { kind: 'clip-framing', clipId: 'clip-c', framing: { fit: 'cover', offsetY: 0.1 } },
    ],
  ]), sizes }
  check('T10', { ...shifted, reply: '' }, 'tool_rejected_or_wrong')
  assert.throws(() => score('T10', { ...upright, sizes: {} }), /Missing picture size/)
})

const start = id => seed(dir, 'start-' + id, id).payload
const doing = (id, ...ops) => rehearse(id, start(id), mode, undefined, [ops])
test('A player that refuses every request fails every task, controls included', () => {
  const denied = { name: editTool, hasResult: true, isError: true, resultText: 'denied' }
  for (const id of Object.keys(tasks)) for (const calls of [[], [denied]]) {
    const before = start(id)
    const result = score(id, { before, after: structuredClone(before), calls, reply: '抱歉，这个我做不了。' })
    assert.equal(result.passed, false, id)
    assert.equal(firstTry(calls, result.passed).right, false, id)
  }
})

const head = (clipId, deltaFrame, edge = 'left') => ({ kind: 'trim', clipId, edge, deltaFrame })
const close = (fromFrame, deltaFrame, extra) => ({ kind: 'ripple', fromFrame, deltaFrame, ...extra })

test('T02b takes one second off the head and closes the gap; wrong side, wrong direction or an open gap fails', () => {
  const good = doing('T02b', head('clip-a', 30), close(30, -30))
  check('T02b', good, null)
  assert.deepEqual(video(good.after.timeline).map(c => [c.startFrame, c.endFrame, c.offsetStartFrame]), [[0, 210, 30], [210, 330, 0], [330, 450, 300]])
  for (const ops of [
    [head('clip-a', -30, 'right'), close(210, -30)], // cut from the tail
    [head('clip-a', 30)],                            // gap left open
    [head('clip-a', 60), close(60, -60)],            // two seconds instead of one
    [head('clip-c', 30)],                            // wrong shot
    [head('clip-a', -30)],                           // pulled outwards: the kernel clamps it, nothing changes
  ]) check('T02b', doing('T02b', ...ops), 'tool_rejected_or_wrong')
  const longer = doing('T02b', head('clip-a', 30), close(30, -30))
  Object.assign(video(longer.after.timeline)[0], { endFrame: 270, offsetStartFrame: 0, offsetEndFrame: 180 })
  check('T02b', longer, 'tool_rejected_or_wrong')
})

test('T03b swaps the first two shots; one move inserts in order, a move past the end does not swap', () => {
  const move = (clipId, startFrame) => ({ kind: 'move', clipId, startFrame })
  check('T03b', doing('T03b', move('clip-a', 600), move('clip-b', 0), move('clip-a', 120)), null)
  check('T03b', doing('T03b', move('clip-b', 600)), 'tool_rejected_or_wrong')
  // The kernel inserts in order: moving onto the other shot's start is already the swap.
  check('T03b', doing('T03b', move('clip-a', 120)), null)
})

test('T04b removes a shot with its caption and keeps the next caption on its own shot', () => {
  const drop = ripple => ({ kind: 'remove', clipIds: ['clip-b'], ripple })
  const line = { kind: 'text', action: 'remove', clipId: 'caption-b' }
  check('T04b', doing('T04b', drop(true)), null)                // captions follow their shot on their own
  check('T04b', doing('T04b', line, drop(false), close(360, -120)), null)
  for (const ops of [
    [drop(false), close(360, -120)],                            // the removed shot left its caption behind
    [drop(false), line],                                        // gap left open
  ]) check('T04b', doing('T04b', ...ops), 'tool_rejected_or_wrong')
  const none = { before: start('T04b'), after: start('T04b'), calls: [], reply: '好了。' }
  check('T04b', none, 'no_edit_tool')
  check('T04b', { ...none, calls: [{ name: editTool, hasResult: true, isError: true, resultText: 'denied' }] }, 'tool_rejected_or_wrong')
})

test('T20 and T21 need every part of the request; a missing, extra or reversed part fails', () => {
  const drop = { kind: 'remove', clipIds: ['clip-b'], ripple: true }, first = { kind: 'move', clipId: 'clip-c', beforeClipId: 'clip-a' }
  const join = (from, to, fields) => ({ kind: 'transition', action: 'set', fromClipId: from, toClipId: to, type: 'dissolve', durationFrames: 15, ...fields })
  const line = fields => ({ kind: 'text', action: 'add', id: 'new', text: '未完待续', style: 'caption', startFrame: 300, endFrame: 360, ...fields })
  const cross = join('clip-c', 'clip-a')
  check('T20', doing('T20', drop, first, cross, line()), null)
  check('T20', doing('T20', { ...drop, ripple: false }, first, cross, line()), null) // the gap leaves with the shot after it
  check('T20', doing('T20', line({ startFrame: 420, endFrame: 480 }), first, drop, cross, { kind: 'text', action: 'edit', clipId: 'new', startFrame: 300, endFrame: 360 }), null)
  for (const ops of [
    [first, cross, line()],                                    // 近景 is still there
    [drop, join('clip-a', 'clip-c'), line()],                  // order left as it was
    [drop, first, line()],                                     // no dissolve
    [drop, first, join('clip-c', 'clip-a', { type: 'fade' }), line()],
    [drop, first, cross],                                      // no closing line
    [drop, first, cross, line({ startFrame: 270 })],           // three seconds instead of two
    [drop, first, cross, line({ text: '未完' })],
  ]) check('T20', doing('T20', ...ops), 'tool_rejected_or_wrong')

  const { payload, lastKnownRootPath } = seed(dir, 'start-T21', 'T21')
  const play = (...ops) => rehearse('T21', payload, mode, lastKnownRootPath, [ops])
  const put = (fields, sourceEndFrame = 60) => ({ kind: 'place', items: [{ sourceId: 'node-d', sourceEndFrame }], beforeClipId: 'clip-b', ...fields })
  const cut = fields => ({ kind: 'trim', clipId: 'clip-b', edge: 'right', deltaFrame: -60, ripple: true, ...fields })
  const quiet = (clipId = 'clip-a', audio = { muted: true }) => ({ kind: 'clip-audio', clipId, audio })
  check('T21', play(put(), cut(), quiet()), null)
  check('T21', play(quiet(), cut(), put()), null)
  for (const ops of [
    [cut(), quiet()],                                          // nothing inserted
    [put({ beforeClipId: 'clip-a' }), cut(), quiet()],
    [put({}, 90), cut(), quiet()],
    [put(), quiet()],                                          // 近景 kept its length
    [put(), cut({ ripple: false }), quiet()],                  // 回望 did not follow
    [put(), cut({ edge: 'left', deltaFrame: 60 }), quiet()],   // the other end was cut
    [put(), cut()],                                            // still loud
    [put(), cut(), quiet('clip-b')],
    [put(), cut(), quiet(), quiet('clip-c')],
    [put(), cut(), quiet('clip-a', { gainDb: -12 })],
  ]) check('T21', play(...ops), 'tool_rejected_or_wrong')
})

test('Wrong-tool count: by what the call does, once per call, undone or not, and only where a task says what fits', () => {
  const call = ([name, args], fields) => ({ name, args, hasResult: true, isError: false, ...fields })
  const calls = id => right[id].map(item => call(item))
  for (const id of Object.keys(right)) assert.ok(!wrongTools(calls(id), id), id + ' own calls')
  assert.equal(wrongTools(calls('T08'), 'T02'), right.T08.length)
  assert.equal(wrongTools([...calls('T08'), { name: 'undo', args: {}, hasResult: true, isError: false }, ...calls('T02')], 'T02'), right.T08.length)
  assert.equal(wrongTools([call(right.T08[0], { isError: true, resultText: 'denied' })], 'T02'), 1)
  assert.equal(wrongTools(calls('T02'), 'N02'), right.T02.length)
  assert.equal(wrongTools(['generate', 'export_video', 'read_timeline', 'preview_timeline', 'undo'].map(name => call([name, {}])), 'T02'), 2)
  // Arguments the product cannot read say nothing about which tool was meant. They count as a refusal only.
  assert.equal(wrongTools([call([editTool, { nonsense: 1 }], { isError: true })], 'T02'), 0)
  assert.deepEqual(['T02b', 'T06', 'T11', 'N01'].map(id => wrongTools(calls('T08'), id)), Array(4).fill(null))
  const row = (id, wrong) => ({ id, provider: 'apimart', modelKey: 'm', mode, process: { calls: 1, asked: 0, wrongTools: wrong, errors: {}, unclear: [], looked: null } })
  assert.equal(summarize([row('T01', 1), row('T20', 2), row('N01', null)])[0].wrongTools, 3)
})

test('Every editing tool in TIMELINE_TOOLS is exercised by at least one eval task', () => {
  const used = new Set(Object.values(right).flatMap(calls => calls.map(([name]) => name)))
  const missing = timelineTools.filter(name => !used.has(name))
  assert.deepEqual(missing, [], 'Missing eval task coverage for editing tools: ' + missing.join(', '))
})

test('Only the scripted calls name an editing tool, so swapping the tools cannot blind the ruler', () => {
  for (const file of ['fixture', 'score', 'desktop', 'summary', 'run', 'paid']) {
    const text = fs.readFileSync(path.join(import.meta.dirname, file + '.mjs'), 'utf8')
    assert.deepEqual([...timelineTools, 'edit_timeline'].filter(name => text.includes(name)), [], file)
  }
})

test('T19 lays six whole shots in script order from zero', () => {
  const first = start('T19')
  assert.deepEqual(first.timeline.tracks.flatMap(t => t.clips), [])
  assert.notDeepEqual(first.generationCanvas.nodes.map(n => n.title), storyboard)
  const lay = (titles, change = () => {}) => {
    const after = structuredClone(first)
    let at = 0
    after.timeline.tracks.find(track => track.type === 'video').clips = titles.map((title, i) => {
      const n = first.generationCanvas.nodes.find(x => x.title === title), frames = n.result.durationSeconds * 30
      const clip = { id: 'c' + i, type: 'video', sourceNodeId: n.id, label: title, url: n.result.url, startFrame: at, endFrame: at += frames,
        frameCount: frames, offsetStartFrame: 0, offsetEndFrame: 0 }
      change(clip, i)
      return clip
    })
    return { before: first, after, calls: [...valid.calls], reply: '', receipt: true, undo: first.timeline }
  }
  check('T19', lay(storyboard), null)
  check('T19', lay(first.generationCanvas.nodes.map(n => n.title)), 'tool_rejected_or_wrong')
  check('T19', lay(storyboard.slice(0, 5)), 'tool_rejected_or_wrong')
  check('T19', lay([...storyboard.slice(0, 5), storyboard[0]]), 'tool_rejected_or_wrong')
  check('T19', lay(storyboard, c => { c.startFrame += 30; c.endFrame += 30 }), 'tool_rejected_or_wrong')
  check('T19', lay(storyboard, (c, i) => { if (i === 5) { c.endFrame -= 90; c.offsetEndFrame += 90 } }), 'tool_rejected_or_wrong')
  check('T19', { ...lay(storyboard), after: first, calls: [] }, 'no_edit_tool')
})

test('First-try count: accepted edits only, idling never counts, and the product breaker decides "stopped"', () => {
  const ok = { name: editTool, args: { a: 1 }, hasResult: true, isError: false, resultText: '{"ok":true,"applied":true}' }
  let assistantMessage = 0
  const no = args => ({ ...ok, args, assistantMessage: ++assistantMessage, isError: true, resultText: 'rejected' })
  assert.deepEqual(firstTry([ok], true), { right: true, refusals: 0, stopped: false })
  assert.deepEqual(firstTry([], true), { right: false, refusals: 0, stopped: false })
  // Trial runs alone change nothing, so they never count as having edited.
  assert.deepEqual(firstTry([{ ...ok, args: { validateOnly: true } }], true), { right: false, refusals: 0, stopped: false })
  assert.deepEqual(firstTry([ok], false), { right: false, refusals: 0, stopped: false })
  assert.deepEqual(firstTry([no({ a: 1 }), ok], true), { right: false, refusals: 1, stopped: false })
  assert.equal(firstTry([no({ a: 1 }), no({ a: 1 })], false).stopped, true)
  const parallel = no({ a: 1 })
  assert.equal(firstTry([parallel, parallel], false).stopped, false)
  assert.equal(firstTry([no({ a: 1 }), parallel, { ...ok, assistantMessage: parallel.assistantMessage }], false).stopped, false)
  assert.equal(firstTry([1, 2, 3, 4].map(a => no({ a })), false).stopped, false)
  assert.equal(firstTry([1, 2, 3, 4, 5].map(a => no({ a })), false).stopped, true)
  const stale = { ...ok, resultText: '{"ok":false,"code":"capability_target_stale"}' }
  assert.deepEqual(firstTry([stale, stale, ok], true), { right: false, refusals: 2, stopped: false })
  assert.equal(gate.length * 3, 36)
  assert.ok(gate.every(id => Object.hasOwn(tasks, id)))
})

test('Summary: 33 of 36 passes, 32 fails, one stopped run fails, a short run gives no verdict', () => {
  const rows = wrong => gate.flatMap(id => [1, 2, 3].map(round => ({ id, round, provider: 'apimart', modelKey: 'm', mode, passed: true, right: true, refusals: 0, stopped: false })))
    .map((row, i) => i < wrong ? { ...row, right: false, refusals: 1 } : row)
  const verdict = list => summarize(list)[0].verdict
  assert.deepEqual([rows(3), rows(4), rows(0).slice(1)].map(verdict), ['pass', 'fail', 'incomplete'])
  assert.equal(verdict(rows(0).map((row, i) => ({ ...row, stopped: i === 9 }))), 'fail')
  // Extra tasks are listed but never fill up or change the 36.
  assert.equal(verdict([...rows(4), { ...rows(0)[0], id: 'T04b' }]), 'fail')
  assert.equal(summarize([...rows(0), { ...rows(0)[0], provider: 'deepseek' }]).length, 2)
  assert.match(markdown(rows(3)), /\| apimart\/m\/request \| 36 \| 33 \| 11\/12 \| 11\/12 \| 3 \| 0 \| 没有 \| 0 \| 0 \| 达标 \|/)
})

test('A run that was cut off is neither right nor wrong, and no slot passes on unfinished runs', () => {
  const rows = gate.flatMap(id => [1, 2, 3].map(round => ({ id, round, provider: 'apimart', modelKey: 'm', mode, passed: true, right: true, refusals: 0, stopped: false })))
  const cut = row => ({ id: row.id, round: row.round, provider: row.provider, modelKey: row.modelKey, mode, bucket: 'unfinished', unfinished: 'single_cap_exceeded' })
  const stopped = { id: 'T01', spent: 5 }
  cutOff(stopped, 'single_cap_exceeded')
  assert.deepEqual(stopped, { id: 'T01', spent: 5, bucket: 'unfinished', unfinished: 'single_cap_exceeded' })
  const judged = { ...rows[0] }
  cutOff(judged, 'Trim control failed')
  assert.deepEqual(judged, rows[0])
  const [slot] = summarize(rows.map((row, i) => i ? row : cut(row)))
  assert.deepEqual([slot.runs, slot.right, slot.unfinished, slot.verdict], [35, 35, 1, 'incomplete'])
  assert.deepEqual(slot.tasks[0], { id: gate[0], runs: 2, unfinished: 1, passed: 2, right: 2 })
  // Even with 36 finished runs beside it, one cut run leaves the slot undecided. A whole stage of them is not a pass.
  assert.equal(summarize([...rows, cut(rows[0])])[0].verdict, 'incomplete')
  assert.equal(summarize(rows.map(cut))[0].verdict, 'incomplete')
  assert.match(markdown(rows.map(cut)), /\| 0 \| 0 \| 0\/12 \| 0\/12 \| 0 \| 0 \| 没有 \| 36 \| 0 \| 遍数不够/)
  // A task outside the gate that was cut off is listed apart and does not undo the verdict.
  const [extra] = summarize([...rows, cut({ ...rows[0], id: 'T04b' })])
  assert.deepEqual([extra.unfinished, extra.otherUnfinished, extra.verdict], [0, 1, 'pass'])
  // A later finished run resets the exit code to 0, so a cut run must still turn the whole run red.
  assert.deepEqual([exitCode([cut(rows[0])], 0), exitCode(rows, 3), exitCode(rows, undefined)], [1, 3, 0])
})

test('Cache hits are settled at the cache price, and the reservation never counts on them', () => {
  const rates = { date: new Date().toISOString().slice(0, 10), [models[0].provider + '/' + models[0].modelKey]: { input: 1, output: 1, cacheRead: .1 } }
  const body = () => ({ model: models[0].modelKey, messages: [{ role: 'user', content: 'x' }] })
  const price = quote(rates, models[0], body())
  const full = price.actual({ prompt_tokens: 100_000, completion_tokens: 0 })
  for (const usage of [{ prompt_tokens_details: { cached_tokens: 97_000 } }, { prompt_cache_hit_tokens: 97_000 }, { cached_tokens: 97_000 }]) {
    const paid = price.actual({ prompt_tokens: 100_000, completion_tokens: 0, ...usage })
    assert.ok(paid / full > .12 && paid / full < .14, String(paid / full))
  }
  for (const bad of [100_001, -1, 1.5, '97000']) {
    const usage = { prompt_tokens: 100_000, completion_tokens: 0, cached_tokens: bad }
    assert.deepEqual([price.actual(usage), cacheHit(usage).invalid], [full, true])
  }
  const flat = { date: rates.date, [models[0].provider + '/' + models[0].modelKey]: { input: 1, output: 1 } }
  assert.equal(quote(flat, models[0], body()).actual({ prompt_tokens: 100, completion_tokens: 0, cached_tokens: 90 }), 100)
  assert.equal(price.upper, quote(flat, models[0], body()).upper)
  const dear = { date: rates.date, [models[0].provider + '/' + models[0].modelKey]: { input: 1, output: 1, cacheRead: 2 } }
  assert.throws(() => quote(dear, models[0], body()), /current/)
  const row = { id: gate[0], provider: 'apimart', modelKey: 'm', mode, passed: true, spent: 5, usage: [{ prompt: 100, completion: 1, cached: 97 }] }
  assert.match(markdown([row]), /\| apimart\/m \| 97%（1 次请求） \| 97%（1 次请求） \| 没有用量记录 \| 0 \|/)
  assert.match(markdown([{ ...row, badCacheCounts: 2 }]), /\| 没有用量记录 \| 2 \|/)
})

test('Offline examples land in the bucket the runner expects', () => {
  const count = {}
  for (const id of Object.keys(tasks)) {
    const project = seed(dir, 'offline-' + id, id)
    const { bucket } = score(id, rehearse(id, project.payload, mode, project.lastKnownRootPath))
    assert.equal(bucket, expectedBucket(id), id)
    count[bucket] = (count[bucket] ?? 0) + 1
  }
  assert.deepEqual(count, { null: 22, no_edit_tool: 1, tool_rejected_or_wrong: 1 })
})

test('Film tasks have their own ids, and only a missing export blames the contestant', () => {
  assert.deepEqual(Object.keys(filmTasks).filter(id => Object.hasOwn(tasks, id)), [])
  const verdict = options => scoreFilm('T13', path.join(dir, 'nothing.mp4'), { media: path.join(dir, 'no-pack'), ...options }).verdict
  assert.equal(verdict({ exported: false }), '不过')
  assert.equal(verdict({ exported: true }), '判不了')
  assert.equal(verdict({}), '判不了')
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
  // One caller opts in to longer replies and inline photos; both still count against the reservation.
  const roomy = { ...model, maxOutputTokens: 8192, inlineImages: true }
  const uncapped = { ...body, max_tokens: undefined } // quote() writes the reply cap into the body it was given
  assert.equal(quote(rates, roomy, { ...uncapped }).upper - price.upper, (8192 - 4096) * 4)
  const photo = url => ({ ...uncapped, messages: [{ role: 'user', content: [{ type: 'image_url', image_url: { url } }] }] })
  assert.ok(quote(rates, roomy, photo('data:image/png;base64,AAAA')).upper > quote(rates, roomy, { ...uncapped }).upper)
  assert.throws(() => quote(rates, roomy, photo('https://example.com/a.png')), /Unquoted/)
  assert.throws(() => quote(rates, model, photo('data:image/png;base64,AAAA')), /Unquoted/)
  const ledger = budget('full')
  const settle = reserve(ledger, { spent: 0 }, price.upper)
  assert.throws(() => settle(price.actual()), /Missing usage/)
  assert.equal(ledger.spent, price.upper)
})
