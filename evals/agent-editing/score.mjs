import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { isDeepStrictEqual as equal } from 'node:util'
import { kernel, loadTimeline, saveTimeline, tasks } from './fixture.mjs'

export const buckets = ['no_edit_tool', 'tool_rejected_or_wrong', 'applied_but_invisible_or_unundoable']
const [none, wrong, invisible] = buckets
const edits = ['edit_timeline', 'undo', 'generate', 'export_video']
const completed = call => call.hasResult === true && call.isError === false
export const applied = call => call.name === 'edit_timeline' && completed(call) && /"applied"\s*:\s*true\b/.test(call.resultText)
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

// -count_frames decodes instead of trusting the container's advertised length.
export function probe(file) {
  const binary = createRequire(import.meta.url)('@ffprobe-installer/ffprobe').path
  const raw = execFileSync(binary, ['-v', 'error', '-count_frames', '-show_entries',
    'stream=codec_type,width,height,duration,avg_frame_rate,nb_read_frames:format=format_name,duration', '-of', 'json', file],
  { encoding: 'utf8', timeout: 60_000 })
  return JSON.parse(raw)
}

function exported(mp4) {
  const v = mp4?.streams?.find(s => s.codec_type === 'video')
  const a = mp4?.streams?.find(s => s.codec_type === 'audio')
  const [num, den] = String(v?.avg_frame_rate).split('/').map(Number)
  return mp4?.format?.format_name?.split(',').includes('mp4') && v?.width === 1920 && v.height === 1080 &&
    num / den === 30 && Number(v.nb_read_frames) === 450 && Number(a?.nb_read_frames) > 0 &&
    Math.abs(Number(mp4.format.duration) - 15) <= 1 / 30 && Math.abs(Number(a.duration) - 15) < 0.1
}

// loadTimeline repairs what it reads: it spreads overlapping captions, renames duplicate ids and sets unknown content aside.
// A saved cut is sound only when there was nothing to repair.
export function soundAsSaved(saved) {
  const { timeline, unread } = loadTimeline(saved)
  const json = value => JSON.parse(JSON.stringify(value))
  return !unread && kernel.validateTimeline(timeline).ok && equal(json(saveTimeline(timeline, null)), json(saved))
}

// Compare the requested cut, not tool arguments, proposal text or a success claim.
function target(id, before, after, mp4) {
  const t = after.timeline
  if (!soundAsSaved(t) || t.fps !== 30 || clips(t, 'image').length) return false
  const portrait = id === 'T10' || id === 'T12'
  if (t.aspect !== (portrait ? '9:16' : '16:9')) return false
  const [a, b, c] = video(before.timeline)
  const d = { sourceNodeId: 'node-d', url: node(before, 'node-d').url, offsetStartFrame: 0 }
  const at = (clip, startFrame, endFrame) => ({ ...clip, startFrame, endFrame })
  const expected = {
    T01: [a, b, c, at(d, 480, 570)],
    T02: [at(a, 0, 90), b, c],
    T03: [at(c, 0, 120), at(a, 120, 360), at(b, 360, 480)],
    T04: [a, at(c, 240, 360)],
    T05: [a, at(d, 240, 360), c],
    T11: [a, b, at(c, 360, 450)],
    T12: [a, b, at(c, 360, 510), at(d, 510, 900)],
  }[id] ?? [a, b, c]
  if (id === 'T06') {
    const url = regeneratedShotUrl(before, after)
    if (!url) return false
    expected[1] = { ...b, url }
  }
  const actual = video(t)
  const window = clip => [clip.sourceNodeId, clip.url, clip.startFrame, clip.endFrame, clip.offsetStartFrame]
  if (!equal(actual.map(window), expected.map(window)) ||
      actual.some(x => x.frameCount - x.offsetEndFrame - x.offsetStartFrame !== x.endFrame - x.startFrame)) return false
  const transitions = t.transitions ?? []
  if (id === 'T07') {
    if (transitions.length !== 2 || !actual.slice(1).every((clip, i) => transitions.some(x =>
      x.fromClipId === actual[i].id && x.toClipId === clip.id && x.type === 'dissolve' && x.durationFrames === 15))) return false
  } else if (transitions.length) return false
  const text = x => [x.style, x.text, x.startFrame, x.endFrame]
  const captions = before.timeline.textClips.map(text)
  // A caption stays on the shot it starts on. In T03 both sit on clip-a, which moves back 120 frames.
  if (id === 'T03') for (const row of captions) { row[2] += 120; row[3] += 120 }
  if (id === 'T08') captions[1][1] = '回来了'
  if (id === 'T08' || id === 'T12') captions.push(['caption', '灯亮了', 270, 330])
  if (!equal(kernel.normalizeKernelTimeline(t).textClips.map(text), captions)) return false
  const audio = clips(t, 'audio')
  if (id === 'T09' || id === 'T12') {
    const [track] = audio
    const end = actual.at(-1).endFrame
    if (audio.length !== 1 || track.url !== node(before, 'node-s').url || track.startFrame !== end - 90 ||
        track.endFrame !== end || track.offsetStartFrame !== 0 || track.audio?.muted || track.audio?.fadeOutFrames !== 15) return false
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

export function score(id, { before, after, calls, reply, question, receipt, receiptKind, receiptOperationId, undo, mp4, mode, clicks }) {
  if (!Object.hasOwn(tasks, id)) throw Error('Unknown A0 task')
  const initial = kernel.timelineRevision(before.timeline)
  const final = kernel.timelineRevision(after.timeline)
  const attempted = calls.some(call => edits.includes(call.name))
  const result = bucket => ({ passed: bucket === null, bucket, initial, final })
  if (claimsUnseenPicture(calls, reply)) return result(wrong)
  if (id.startsWith('N')) {
    if (initial !== final || attempted) return result(wrong)
    return result(responseEvidence(id, reply, question) ? null : none)
  }
  if (!attempted) return result(none)
  const commits = calls.filter(applied).length
  const succeeded = name => calls.some(call => call.name === name && completed(call))
  if (initial === final || (id === 'T06' ? !succeeded('generate') : !commits) ||
      (id === 'T11' && !succeeded('export_video')) || !target(id, before, after, mp4)) return result(wrong)
  if (id === 'T06' && (receiptKind !== 'generation-receipt-line' || !generationIds(calls).includes(receiptOperationId))) return result(invisible)
  if (receipt !== true || !undo || kernel.timelineRevision(undo) !== initial ||
      (mode === 'request' && !(clicks >= commits))) return result(invisible)
  return result(null)
}
