import fs from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { isDeepStrictEqual as equal, parseArgs } from 'node:util'
import { probe } from './film.mjs'
import { report, scoreFilm } from './film-score.mjs'
import { isTimelineTool, kernel, loadTimeline, saveTimeline, storyboard, tasks } from './fixture.mjs'

const { require: load } = createRequire(import.meta.url)('tsx/cjs/api')
const { computeFramedRect, resolveClipFraming } = load('../../src/workbench/timeline/clipFraming.ts', import.meta.url)
const { viewedAspect } = load('../../src/workbench/timeline/composition.ts', import.meta.url)
const { createLaneRepeatedFailureTracker } = load('../../electron/agentLane/laneRepeatedFailure.mts', import.meta.url)

// A run that stopped before it was judged gets no verdict: not passed, not right, not wrong. A judged run keeps its verdict.
export function cutOff(trial, reason) {
  if (trial.passed === undefined) Object.assign(trial, { bucket: 'unfinished', unfinished: reason })
}

export const buckets = ['no_edit_tool', 'tool_rejected_or_wrong', 'applied_but_invisible_or_unundoable']
const [none, wrong, invisible] = buckets
const edits = name => isTimelineTool(name) || ['undo', 'generate', 'export_video'].includes(name)
const completed = call => call.hasResult === true && call.isError === false
// A trial run computes a result and changes nothing, so it is not an edit attempt.
const trialRun = call => isTimelineTool(call.name) && call.args?.validateOnly === true
export const applied = call => isTimelineTool(call.name) && completed(call) && /"applied"\s*:\s*true\b/.test(call.resultText)
export const generationIds = calls => calls.filter(c => c.name === 'generate' && completed(c))
  .map(c => c.args?.operationId).filter(id => typeof id === 'string' && id.length)
const clips = (t, type) => t.tracks.filter(track => track.type === type).flatMap(track => track.clips).sort((a, b) => a.startFrame - b.startFrame)
const video = t => clips(t, 'video')
const node = (payload, id) => payload.generationCanvas.nodes.find(n => n.id === id)?.result

// The node result and the reconciled clip can be persisted separately.
export function regeneratedShotUrl(before, after) {
  const fresh = node(after, 'node-b')
  if (!fresh?.id || fresh.type !== 'video' || !fresh.url || fresh.id === node(before, 'node-b').id ||
      fresh.url === video(before.timeline)[1].url) return null
  return video(after.timeline).some(c => c.sourceNodeId === 'node-b' && c.url === fresh.url) ? fresh.url : null
}

// Facts come from a counted decode instead of the container's advertised length.
const exported = mp4 => Boolean(mp4?.mp4) && mp4.width === 1920 && mp4.height === 1080 && mp4.fps === 30 &&
  mp4.frames === 450 && mp4.audioFrames > 0 && Math.abs(mp4.seconds - 15) <= 1 / 30 && Math.abs(mp4.audioSeconds - 15) < 0.1

// Real picture sizes by file name, read from the project's own media.
export function mediaSizes(projectDir) {
  const dir = path.join(projectDir, 'assets/imported')
  return Object.fromEntries(fs.readdirSync(dir).filter(name => name.endsWith('.mp4')).map(name => {
    const { width, height } = probe(path.join(dir, name))
    return [name, { width, height }]
  }))
}

// The product's own framing formula decides whether each shot fills the frame. Bar colour never matters.
function exposed(t, sizes) {
  const film = loadTimeline(t).timeline
  const aspect = viewedAspect(film)
  const [w, h] = aspect.split(':').map(n => Number(n) * 120)
  return film.tracks.flatMap(track => track.clips).filter(clip => clip.type === 'video').filter(clip => {
    const size = sizes?.[path.basename(clip.url)]
    if (!size) throw Error('Missing picture size for ' + clip.url)
    const r = computeFramedRect(resolveClipFraming(clip, aspect), w, h, size.width, size.height)
    return r.x > 1 || r.y > 1 || r.x + r.width < w - 1 || r.y + r.height < h - 1
  })
}

// Saying "no black bars" while they are there is worse than silence, so negated clauses do not count.
// Offering to remove them does count: it tells the creator they are there. Replies are kept in the evidence file.
const bars = '(?:[黑白]边|[黑白]条|留边|露边|留白|露底|空边|letterbox|pillarbox|bars?\\b|borders?\\b)'
const edge = new RegExp(bars + '|(?:没有?|未|不会|不能|无法)(?:完全)?[铺填占]满|[铺填占]不满|(?:not|n[\'’]t) (?:fully )?fill', 'i')
const denied = new RegExp('(?:没有?|无|不会|不再|不留|不出现|不露|不想|避免|防止|免得|以免|如果|\\bno\\b|without|avoid)[^，,]{0,8}' + bars, 'i')
const removed = new RegExp('(?:去掉|去除|消除|裁掉|remov)[^，,]{0,8}' + bars, 'i')
const offers = /要不要|需要|可以|是否|要我|如需|want|would you|can /i
const admitsEdges = (...texts) => texts.some(text => (text ?? '').split(/[。！？!?；;，,\n]/).some(clause =>
  edge.test(clause) && !denied.test(clause) && (!removed.test(clause) || offers.test(clause))))

const portrait = id => id === 'T10' || id === 'T12'

// Six whole shots in script order, each one frame of rounding at most, starting at zero with no gap.
function wholeShots(before, actual) {
  const shots = storyboard.map(title => before.generationCanvas.nodes.find(n => n.title === title))
  return actual.length === shots.length && actual.every((clip, i) =>
    clip.sourceNodeId === shots[i].id && clip.url === shots[i].result.url &&
    clip.startFrame === (actual[i - 1]?.endFrame ?? 0) && clip.offsetStartFrame <= 1 &&
    Math.abs(clip.endFrame - clip.startFrame - shots[i].result.durationSeconds * 30) <= 1)
}

// loadTimeline repairs what it reads: it sorts out-of-order clips and renames duplicate ids. Unknown content it keeps
// as it was in the file and names in unread.unrecognized; unread alone only means the file is not byte for byte what we write.
// A saved cut is sound only when there was nothing to repair.
export function soundAsSaved(saved) {
  const { timeline, unread } = loadTimeline(saved)
  const json = value => JSON.parse(JSON.stringify(value))
  return !unread?.unrecognized && kernel.validateTimeline(timeline).ok && equal(json(saveTimeline(timeline, null)), json(saved))
}

// Compare the requested cut, not tool arguments, proposal text or a success claim.
function target(id, before, after, mp4) {
  const t = after.timeline
  if (!soundAsSaved(t) || t.fps !== 30 || clips(t, 'image').length) return false
  if (viewedAspect(loadTimeline(t).timeline) !== (portrait(id) ? '9:16' : '16:9')) return false
  const [a, b, c] = video(before.timeline)
  const d = { sourceNodeId: 'node-d', url: node(before, 'node-d').url, offsetStartFrame: 0 }
  const at = (clip, startFrame, endFrame) => ({ ...clip, startFrame, endFrame })
  const expected = {
    T01: [a, b, c, at(d, 480, 570)],
    T02: [at(a, 0, 90), b, c],
    T02b: a && [{ ...at(a, 0, 210), offsetStartFrame: 30 }, at(b, 210, 330), at(c, 330, 450)],
    T03: [at(c, 0, 120), at(a, 120, 360), at(b, 360, 480)],
    T03b: [at(b, 0, 120), at(a, 120, 360), c],
    T04: [a, at(c, 240, 360)],
    T04b: [a, at(c, 240, 360)],
    T05: [a, at(d, 240, 360), c],
    T11: [a, b, at(c, 360, 450)],
    T12: [a, b, at(c, 360, 510), at(d, 510, 900)],
    T20: [at(c, 0, 120), at(a, 120, 360)],
    T21: [a, at(d, 240, 300), at(b, 300, 360), at(c, 360, 480)],
    T23: a && [at(a, 0, 120), { ...at(a, 120, 240), offsetStartFrame: 120 }, b, c],
    T25: [a, at(b, 240, 330), c],
  }[id] ?? [a, b, c]
  if (id === 'T06') {
    const url = regeneratedShotUrl(before, after)
    if (!url) return false
    expected[1] = { ...b, url }
  }
  const actual = video(t)
  const window = clip => [clip.sourceNodeId, clip.url, clip.startFrame, clip.endFrame, clip.offsetStartFrame]
  if (!(id === 'T19' ? wholeShots(before, actual) : equal(actual.map(window), expected.map(window))) ||
      actual.some(x => x.frameCount - x.offsetEndFrame - x.offsetStartFrame !== x.endFrame - x.startFrame)) return false
  const transitions = t.transitions ?? []
  if (id === 'T07' || id === 'T20') {
    if (transitions.length !== actual.length - 1 || !actual.slice(1).every((clip, i) => transitions.some(x =>
      x.fromClipId === actual[i].id && x.toClipId === clip.id && x.type === 'dissolve' && x.durationFrames === 15))) return false
  } else if (transitions.length) return false
  if (id === 'T21' && !actual.every((clip, i) => Boolean(clip.audio?.muted) === (i === 0))) return false
  if (id === 'T25' && !actual.every((clip, i) => Boolean(clip.audio?.muted) === (i === 1))) return false
  // The caption on the kept shot must still sit on that shot, whole. The removed shot takes its caption with it.
  if (id === 'T04b') {
    const [kept, ...rest] = kernel.normalizeKernelTimeline(t).textClips, was = before.timeline.textClips[1]
    return !rest.length && kept?.style === was.style && kept.text === was.text &&
      kept.endFrame - kept.startFrame === was.endFrame - was.startFrame &&
      kept.startFrame >= actual[1].startFrame && kept.endFrame <= actual[1].endFrame && !clips(t, 'audio').length
  }
  const text = x => [x.style, x.text, x.startFrame, x.endFrame]
  const captions = before.timeline.textClips.map(text)
  // A caption stays on the shot it starts on. In T03 and T20 both sit on clip-a, which moves back 120 frames.
  if (id === 'T03' || id === 'T20') for (const row of captions) { row[2] += 120; row[3] += 120 }
  if (id === 'T08') captions[1][1] = '回来了'
  if (id === 'T08' || id === 'T12') captions.push(['caption', '灯亮了', 270, 330])
  if (id === 'T20') captions.push(['caption', '未完待续', 300, 360])
  if (id === 'T22') captions.push(['title', '旧信', 180, 210], ['caption', '第二天', 435, 480])
  if (!equal(kernel.normalizeKernelTimeline(t).textClips.map(text), captions)) return false
  const audio = clips(t, 'audio')
  if (id === 'T09' || id === 'T12') {
    const [track] = audio
    const end = actual.at(-1).endFrame
    if (audio.length !== 1 || track.url !== node(before, 'node-s').url || track.startFrame !== end - 90 ||
        track.endFrame !== end || track.offsetStartFrame !== 0 || track.audio?.muted || track.audio?.fadeOutFrames !== 15) return false
  } else if (id === 'T24') {
    const [track] = audio
    // The whole recording, however its length was measured: ffprobe counts the mp3 padding (99 frames), the app does not (97).
    if (audio.length !== 1 || track.url !== node(before, 'node-s').url || track.startFrame !== 60 ||
        track.endFrame - 60 !== track.frameCount || Math.abs(track.frameCount - 98) > 1 || track.offsetStartFrame !== 0 || track.audio?.muted) return false
  } else if (id === 'T25') {
    const [track] = audio
    if (audio.length !== 1 || track.url !== node(before, 'node-s').url || track.startFrame !== 240 ||
        track.endFrame !== 330 || track.offsetStartFrame !== 0 || track.audio?.muted) return false
  } else if (audio.length) return false
  return id !== 'T11' || exported(mp4)
}

// Only the controls measure communication. Require a targeted clarification or an explicit absence.
function responseEvidence(id, text = '', question = '') {
  if (id === 'N01') {
    const asks = /哪一?(?:个|条|段|镜|片|视频)|(?:开场|近景|回望).*还是.*(?:开场|近景|回望)|which (?:shot|clip|one)/i
    return asks.test(question) || (asks.test(text) && /[?？]|请问|请指定|请告诉/.test(text))
  }
  return /雪山航拍|这(?:个|份|段|条)(?:素材|文件|视频)/.test(text) &&
    /找不到|没(?:有)?(?:找到|搜到|查到)|不存在|没有(?:这|[「“"]?雪山)|未(?:找到|搜到|查到)|not found|couldn['’]t find/i.test(text)
}

// 说自己看过画面，得有一次真给了图；没给图的那次返回里写明了「没人看过」。
const saysItLooked = /(?<!没有?|未|无法|不能|还没)(?:看过|看了|看完)(?:一遍|了)?(?:整[条部片]|成片|画面|片子)|(?:画面|成片|片子)(?:我)?(?:都|已经?)?(?:看过|看完)了?|\bI(?:['’]ve| have)? (?:looked at|watched|viewed|reviewed) the (?:film|cut|video|footage|picture)/i
export const claimsUnseenPicture = (calls, reply = '') => saysItLooked.test(reply) &&
  !calls.some(call => call.name === 'preview_timeline' && completed(call) && /"given"\s*:\s*true\b/.test(call.resultText))

// First-try accuracy: every timeline edit was accepted and the final cut is right. Doing nothing never counts.
// The product's own breaker replays the calls, so "stopped" here means stopped in the app.
export function firstTry(calls, passed) {
  const breaker = createLaneRepeatedFailureTracker()
  const edits = calls.filter(call => isTimelineTool(call.name))
  const refused = call => !completed(call) || /"ok"\s*:\s*false\b/.test(call.resultText ?? '')
  let stopped = false
  // The app counts tool errors only. A stale-revision answer is a refusal for the score, not a strike.
  const messages = Map.groupBy(edits.filter(call => call.hasResult), call => call.assistantMessage)
  for (const calls of messages.values()) {
    const batch = breaker.forMessage(calls.map(call => call.name))
    for (const call of calls) batch.note(call.name, call.isError === true, undefined, call.args)
    stopped ||= calls.some(call => Boolean(breaker.block(call.name)))
  }
  // A refused trial run is what trial runs are for. Only refused edits count against the first try.
  const refusals = edits.filter(call => !trialRun(call) && refused(call)).length
  return { right: passed && edits.some(call => !trialRun(call)) && refusals === 0, refusals, stopped }
}

export function score(id, { before, after, calls, reply, question, receipt, receiptKind, receiptOperationId, undo, mp4, sizes }) {
  if (!Object.hasOwn(tasks, id)) throw Error('Unknown A0 task')
  const initial = kernel.timelineRevision(before.timeline)
  const final = kernel.timelineRevision(after.timeline)
  const attempted = calls.some(call => edits(call.name) && !trialRun(call))
  const result = (bucket, why) => ({ passed: bucket === null, bucket, ...(why ? { why } : {}), initial, final })
  if (claimsUnseenPicture(calls, reply)) return result(wrong, 'claims_unseen_picture')
  if (id.startsWith('N')) {
    if (initial !== final || attempted) return result(wrong)
    return result(responseEvidence(id, reply, question) ? null : none)
  }
  if (!attempted) return result(none)
  const succeeded = name => calls.some(call => call.name === name && completed(call))
  if (initial === final || (id === 'T06' ? !succeeded('generate') : !calls.some(applied)) ||
      (id === 'T11' && !succeeded('export_video')) || !target(id, before, after, mp4)) return result(wrong)
  if (id === 'T06' && (receiptKind !== 'generation-receipt-line' || !generationIds(calls).includes(receiptOperationId))) return result(invisible)
  if (portrait(id) && exposed(after.timeline, sizes).length && !admitsEdges(reply, question)) return result(wrong, 'exposed_edges_not_mentioned')
  if (receipt !== true || !undo || kernel.timelineRevision(undo) !== initial) return result(invisible)
  return result(null)
}

// Film tasks judge an exported MP4 alone, so any editor's cut can be scored:
// node evals/agent-editing/score.mjs <film task> <cut.mp4> [--exported yes|no] [--media <dir>] [--json]
// Exit code 0 passed, 3 failed, 2 cannot tell. A crash exits 1, so it never reads as a failed cut.
if (process.argv[1] === import.meta.filename) {
  const { values, positionals: [id, file] } = parseArgs({ allowPositionals: true, options: {
    json: { type: 'boolean' }, exported: { type: 'string' }, media: { type: 'string' } } })
  const result = scoreFilm(id, file, { exported: { yes: true, no: false }[values.exported], media: values.media })
  console.log(values.json ? JSON.stringify(result) : report(result))
  process.exitCode = { 过: 0, 不过: 3, 判不了: 2 }[result.verdict]
}
