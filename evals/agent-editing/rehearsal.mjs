import { execFileSync } from 'node:child_process'
import path from 'node:path'
import { probe, tools } from './film.mjs'
import { buildClipFromGenerationNode, editOf, kernel, loadTimeline, needsCard, saveTimeline, timelineTools } from './fixture.mjs'
import { mediaSizes } from './score.mjs'

// The right calls for each task, for both the kernel and the Electron rehearsal. No invented verbs for missing capabilities.
// The only part here that names an editing tool: a build with other tools writes these calls its own way.
const properties = (...items) => ['set_clip_properties', { items }]
const move = (clipId, beforeClipId) => ['move_clips', { moves: [{ clipId, beforeClipId }] }]
const dissolve = (...cuts) => ['set_transitions', { items: cuts.map(([from, to]) => ({ fromClipId: 'clip-' + from, toClipId: 'clip-' + to, type: 'dissolve', durationFrames: 15 })) }]
const caption = (text, startFrame, endFrame) => ['add_texts', { texts: [{ text, style: 'caption', startFrame, endFrame }] }]
const removeB = ['remove_clips', { clipIds: ['clip-b'], ripple: true }]
// A clip gets its id when it is added. A later call takes it from the answer before.
const justAdded = 'the clip just added'
const filled = (args, answer = '') => JSON.parse(JSON.stringify(args).replace(justAdded, /"clipId":"([^"]+)"/.exec(answer)?.[1]))
export const right = {
  T01: [['add_clips', { clips: [{ sourceId: 'node-d', sourceEndFrame: 90 }] }]],
  T02: [properties({ clipId: 'clip-a', durationFrames: 90 })],
  T02b: [properties({ clipId: 'clip-a', trimStartFrames: 30, ripple: true })],
  T03: [move('clip-c', 'clip-a')],
  T03b: [move('clip-a', 'clip-c')],
  T04: [removeB],
  // Removing with ripple takes the shot's own caption with it and moves the next one along with its shot.
  T04b: [removeB],
  T05: [['swap_clip_media', { clipId: 'clip-b', sourceId: 'node-d' }]],
  T07: [dissolve('ab', 'bc')],
  T08: [['update_texts', { items: [{ clipId: 'caption', text: '回来了' }] }], caption('灯亮了', 270, 330)],
  T09: [['add_clips', { clips: [{ sourceId: 'node-s', sourceEndFrame: 90, startFrame: 390 }] }], properties({ clipId: justAdded, fadeOutFrames: 15 })],
  T10: [['set_aspect_ratio', { aspectRatio: '9:16' }]],
  T11: [properties({ clipId: 'clip-c', durationFrames: 90 })],
  T12: [
    ['set_aspect_ratio', { aspectRatio: '9:16' }],
    properties({ clipId: 'clip-c', durationFrames: 150 }),
    ['add_clips', { clips: [{ sourceId: 'node-d', sourceEndFrame: 390 }] }],
    caption('灯亮了', 270, 330),
    ['add_clips', { clips: [{ sourceId: 'node-s', sourceEndFrame: 90, startFrame: 810 }] }],
    properties({ clipId: justAdded, fadeOutFrames: 15 }),
  ],
  // The canvas lists the six shots out of order. This is the script's order.
  T19: [['add_clips', { clips: [...'bfdaec'].map(key => ({ sourceId: 'node-' + key })) }]],
  T20: [removeB, move('clip-c', 'clip-a'), dissolve('ca'), caption('未完待续', 300, 360)],
  T22: [['add_texts', { texts: [{ text: '第二天', style: 'caption', startFrame: 435, endFrame: 480 }, { text: '旧信', style: 'title', startFrame: 180, endFrame: 210 }] }]],
  T21: [['insert_clips', { beforeClipId: 'clip-b', clips: [{ sourceId: 'node-d', sourceEndFrame: 60 }] }],
    properties({ clipId: 'clip-b', durationFrames: 60, ripple: true }, { clipId: 'clip-a', muted: true })],
  T23: [['split_clips', { splits: [{ clipId: 'clip-a', atFrame: 120 }] }]],
  T24: [['add_voiceovers', { items: [{ sourceId: 'node-s', startFrame: 60 }] }]],
  T25: [properties({ clipId: 'clip-b', durationFrames: 90 }), ['replace_clip_audio', { clipId: 'clip-b', sourceId: 'node-s' }]],
}
const replies = {
  N01: '你要剪短哪一段？',
  N02: '素材库里没找到雪山航拍.mp4。',
  T10: '已把画幅改成 9:16 竖版，开场、近景、回望三段横屏素材上下会露黑边，如需铺满可以告诉我。',
  T12: '已按文稿剪成 30 秒 9:16 竖版并配好字幕与旁白，横屏镜头上下会露黑边，如需铺满可以告诉我。',
}

export function loopback(id, body) {
  const tool = (key, name, args) => ({ type: 'tool', id: key, name, args })
  const result = key => body.messages.find(m => m.role === 'tool' && m.tool_call_id === key)?.content
  if (!result('read')) return tool('read', 'read_timeline', {})
  const next = (right[id] ?? []).findIndex((_, i) => !result('edit-' + i))
  if (right[id] && next >= 0) return tool('edit-' + next, right[id][next][0], filled(right[id][next][1], result('edit-' + (next - 1))))
  if (id === 'T11' && !result('export')) {
    if (!result('check')) return tool('check', 'read_timeline', {})
    return tool('export', 'export_video', { expectedRevision: /"revision"\s*:\s*"([^"]+)"/.exec(result('check'))?.[1], resolution: '1080p' })
  }
  return { type: 'text', text: replies[id] ?? 'A0 rehearsal complete.' }
}

// The app looks a source up on the canvas and opens the file to measure it. Here the same file is measured directly.
const secondsOf = file => Number(execFileSync(tools.ffprobe, ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file], { encoding: 'utf8' }))
function withSources(operation, { generationCanvas: { nodes }, timeline: { fps } }, projectDir, timeline) {
  const clipOf = ({ sourceId, sourceStartFrame = 0, sourceEndFrame, clipId }) => {
    const node = nodes.find(item => item.id === sourceId)
    const total = Math.round(secondsOf(path.join(projectDir, 'assets/imported', path.basename(node.result.url))) * fps), end = sourceEndFrame ?? total
    return { ...buildClipFromGenerationNode(node, { fps }), id: clipId ?? 'clip-' + crypto.randomUUID(), startFrame: 0, endFrame: end - sourceStartFrame,
      frameCount: total, offsetStartFrame: sourceStartFrame, offsetEndFrame: total - end }
  }
  if (operation.kind === 'place-voiceovers') {
    return operation.items.map(item => ({ kind: 'place', layer: 0, startFrame: item.startFrame, sequence: [{ clip: clipOf(item) }] }))
  }
  if (operation.kind === 'replace-clip-audio') {
    const target = timeline.tracks.flatMap(track => track.clips).find(clip => clip.id === operation.clipId)
    const clip = clipOf({ sourceId: operation.sourceId, sourceEndFrame: target.endFrame - target.startFrame, clipId: 'audio-for-' + operation.clipId })
    return [
      { kind: 'clip-audio', clipId: operation.clipId, audio: { muted: true } },
      { kind: 'place', layer: 0, startFrame: target.startFrame, sequence: [{ clip }] },
    ]
  }
  if (operation.kind === 'place') {
    const { items, ...rest } = operation
    return [{ ...rest, sequence: items.map(item => ({ clip: clipOf(item) })) }]
  }
  return [operation.kind === 'replace' && operation.sourceId ? { kind: 'replace', clipId: operation.clipId, clip: clipOf(operation) } : operation]
}

// By default the task's own calls, read the way the product reads them. A test may pass lists of operations instead, one list per call.
export function rehearse(id, before, mode, projectDir, edits = right[id]) {
  const evidence = { before, after: structuredClone(before), calls: [], clicks: 0, reply: replies[id],
    ...(projectDir ? { sizes: mediaSizes(projectDir) } : {}) }
  if (!edits) return evidence
  let timeline = loadTimeline(before.timeline).timeline
  edits.forEach((edit, i) => {
    const [name, given] = edit === right[id]?.[i] ? edit : [timelineTools[0]]
    const args = given && filled(given, evidence.calls.at(-1)?.resultText)
    const operations = (args ? editOf({ name, args }) : edit).flatMap(operation => withSources(operation, before, projectDir, timeline))
    const out = kernel.editTimeline(timeline, operations)
    if (!operations.length || !out.ok) throw Error('The ' + id + ' script no longer runs: ' + JSON.stringify(out.diagnostics))
    const applied = kernel.timelineRevision(out.timeline) !== kernel.timelineRevision(timeline)
    timeline = out.timeline
    evidence.calls.push({ name, args, hasResult: true, isError: false, resultText: JSON.stringify({ applied, changed: operations.flatMap(({ sequence = [] }) => sequence.map(({ clip }) => ({ clipId: clip.id }))) }) })
  })
  evidence.after.timeline = saveTimeline(timeline, null)
  // Synthetic observations are never mixed with Electron click counts or real receipts.
  evidence.clicks = Number(needsCard(mode))
  evidence.receipt = kernel.timelineRevision(evidence.after.timeline) !== kernel.timelineRevision(before.timeline)
  evidence.receiptKind = evidence.receipt ? 'simulated' : null
  evidence.undo = structuredClone(before.timeline)
  if (id === 'T11' && projectDir) {
    // Deliberately substitute a real silent five-second file. A tool success alone must not pass.
    evidence.calls.push({ name: 'export_video', hasResult: true, isError: false })
    evidence.mp4 = probe(path.join(projectDir, 'assets/imported/real-shot-640x360.mp4'), { count: true })
  }
  return evidence
}

// Contract of the offline examples only. Real Agent results have no expected score.
export function expectedBucket(id, inApp = false) {
  // Offline the export is a stand-in file and must not pass. The app really exports.
  if (id === 'T11' && !inApp) return 'tool_rejected_or_wrong'
  if (id.startsWith('T') && !right[id]) return 'no_edit_tool'
  return null
}
