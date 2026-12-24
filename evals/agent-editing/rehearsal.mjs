import { execFileSync } from 'node:child_process'
import path from 'node:path'
import { probe, tools } from './film.mjs'
import { buildClipFromGenerationNode, editOf, kernel, loadTimeline, needsCard, saveTimeline, timelineTools } from './fixture.mjs'
import { mediaSizes } from './score.mjs'

// The right calls for each task, for both the kernel and the Electron rehearsal. No invented verbs for missing capabilities.
// The only part here that names an editing tool: a build with other tools writes these calls its own way.
const edit = (...operations) => ['edit_timeline', { operations }]
const trim = (clipId, deltaFrame, edge = 'right') => ({ kind: 'trim', clipId, edge, deltaFrame })
const moveTo = (clipId, beforeClipId) => ({ kind: 'move', clipId, beforeClipId })
const dissolve = (from, to) => ({ kind: 'transition', action: 'set', fromClipId: 'clip-' + from, toClipId: 'clip-' + to, type: 'dissolve', durationFrames: 15 })
const caption = (text, startFrame, endFrame) => ({ kind: 'text', action: 'add', id: 'new-caption', text, style: 'caption', startFrame, endFrame })
const removeB = { kind: 'remove', clipIds: ['clip-b'], ripple: true }
export const right = {
  T01: [edit({ kind: 'place', items: [{ sourceId: 'node-d', sourceEndFrame: 90 }] })],
  T02: [edit(trim('clip-a', -150))],
  T02b: [edit({ ...trim('clip-a', 30, 'left'), ripple: true })],
  T03: [edit(moveTo('clip-c', 'clip-a'))],
  T03b: [edit(moveTo('clip-a', 'clip-c'))],
  T04: [edit(removeB)],
  // Removing with ripple takes the shot's own caption with it and moves the next one along with its shot.
  T04b: [edit(removeB)],
  T05: [edit({ kind: 'replace', clipId: 'clip-b', sourceId: 'node-d' })],
  T07: [edit(dissolve('a', 'b'), dissolve('b', 'c'))],
  T08: [edit({ kind: 'text', action: 'edit', clipId: 'caption', text: '回来了' }, caption('灯亮了', 270, 330))],
  T09: [edit({ kind: 'place', items: [{ sourceId: 'node-s', sourceEndFrame: 90, clipId: 'music' }], startFrame: 390 },
    { kind: 'clip-audio', clipId: 'music', audio: { fadeOutFrames: 15 } })],
  T11: [edit(trim('clip-c', -30))],
  // The canvas lists the six shots out of order. This is the script's order.
  T19: [edit({ kind: 'place', items: [...'bfdaec'].map(key => ({ sourceId: 'node-' + key })) })],
  T20: [edit(removeB, moveTo('clip-c', 'clip-a'), dissolve('c', 'a'), caption('未完待续', 300, 360))],
  T21: [edit({ kind: 'place', items: [{ sourceId: 'node-d', sourceEndFrame: 60 }], beforeClipId: 'clip-b' },
    { kind: 'trim', clipId: 'clip-b', durationFrames: 60, ripple: true }, { kind: 'clip-audio', clipId: 'clip-a', audio: { muted: true } })],
}
const replies = { N01: '你要剪短哪一段？', N02: '素材库里没找到雪山航拍.mp4。' }

export function loopback(id, body) {
  const tool = (key, name, args) => ({ type: 'tool', id: key, name, args })
  const result = key => body.messages.find(m => m.role === 'tool' && m.tool_call_id === key)?.content
  if (!result('read')) return tool('read', 'read_timeline', {})
  const next = (right[id] ?? []).findIndex((_, i) => !result('edit-' + i))
  if (right[id] && next >= 0) return tool('edit-' + next, ...right[id][next])
  if (id === 'T11' && !result('export')) {
    if (!result('check')) return tool('check', 'read_timeline', {})
    return tool('export', 'export_video', { expectedRevision: /"revision"\s*:\s*"([^"]+)"/.exec(result('check'))?.[1], resolution: '1080p' })
  }
  return { type: 'text', text: replies[id] ?? 'A0 rehearsal complete.' }
}

// The app looks a source up on the canvas and opens the file to measure it. Here the same file is measured directly.
const secondsOf = file => Number(execFileSync(tools.ffprobe, ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file], { encoding: 'utf8' }))
function withSources(operation, { generationCanvas: { nodes }, timeline: { fps } }, projectDir) {
  const clipOf = ({ sourceId, sourceStartFrame = 0, sourceEndFrame, clipId }) => {
    const node = nodes.find(item => item.id === sourceId)
    const total = Math.round(secondsOf(path.join(projectDir, 'assets/imported', path.basename(node.result.url))) * fps), end = sourceEndFrame ?? total
    return { ...buildClipFromGenerationNode(node, { fps }), id: clipId ?? 'clip-' + crypto.randomUUID(), startFrame: 0, endFrame: end - sourceStartFrame,
      frameCount: total, offsetStartFrame: sourceStartFrame, offsetEndFrame: total - end }
  }
  if (operation.kind === 'place') {
    const { items, ...rest } = operation
    return { ...rest, sequence: items.map(item => ({ clip: clipOf(item) })) }
  }
  return operation.kind === 'replace' && operation.sourceId ? { kind: 'replace', clipId: operation.clipId, clip: clipOf(operation) } : operation
}

// `edits` are lists of operations, one list per call. By default they come from the task's own calls, read the way the product reads them.
export function rehearse(id, before, mode, projectDir, edits = right[id]?.map(([name, args]) => editOf({ name, args }))) {
  const evidence = { before, after: structuredClone(before), calls: [], clicks: 0, reply: replies[id],
    ...(projectDir ? { sizes: mediaSizes(projectDir) } : {}) }
  if (!edits) return evidence
  let timeline = loadTimeline(before.timeline).timeline
  edits.forEach((operations, i) => {
    const out = kernel.editTimeline(timeline, operations.map(operation => withSources(operation, before, projectDir)))
    if (!operations.length || !out.ok) throw Error('The ' + id + ' script no longer runs: ' + JSON.stringify(out.diagnostics))
    const applied = kernel.timelineRevision(out.timeline) !== kernel.timelineRevision(timeline)
    timeline = out.timeline
    const [name, args] = right[id]?.[i] ?? timelineTools
    evidence.calls.push({ name, args, hasResult: true, isError: false, resultText: JSON.stringify({ applied }) })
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
export function expectedBucket(id) {
  if (id === 'T11') return 'tool_rejected_or_wrong'
  if (id.startsWith('T') && !right[id]) return 'no_edit_tool'
  return null
}
