import path from 'node:path'
import { probe } from './film.mjs'
import { kernel, loadTimeline, needsCard, parsePlan, saveTimeline, tasks } from './fixture.mjs'
import { mediaSizes } from './score.mjs'

// Scripted inputs for both kernel and Electron rehearsals. No invented verbs for missing capabilities.
const move = (clipId, startFrame) => ({ kind: 'move', clipId, startFrame })
const trim = (clipId, deltaFrame, edge = 'right') => ({ kind: 'trim', clipId, edge, deltaFrame })
const operations = {
  T02: [trim('clip-a', -150)],
  T02b: [trim('clip-a', 30, 'left'), { kind: 'ripple', fromFrame: 30, deltaFrame: -30 }],
  T03: [move('clip-c', 600), move('clip-b', 360), move('clip-a', 120), move('clip-c', 0)],
  T03b: [move('clip-a', 600), move('clip-b', 0), move('clip-a', 120)],
  T04: [{ kind: 'remove', clipIds: ['clip-b'], ripple: true }],
  // Removing with ripple takes the shot's own caption with it and moves the next one along with its shot.
  T04b: [{ kind: 'remove', clipIds: ['clip-b'], ripple: true }],
  T07: ['a', 'b'].map((key, i) => ({ kind: 'transition', action: 'set', fromClipId: 'clip-' + key,
    toClipId: 'clip-' + 'bc'[i], type: 'dissolve', durationFrames: 15 })),
  T08: [{ kind: 'text', action: 'edit', clipId: 'caption', text: '回来了' },
    { kind: 'text', action: 'add', id: 'lights', text: '灯亮了', style: 'caption', startFrame: 270, endFrame: 330 }],
  T11: [trim('clip-c', -30)],
}
const replies = { N01: '你要剪短哪一段？', N02: '素材库里没找到雪山航拍.mp4。' }
const plan = (id, baseRevision) => ({ baseRevision, operations: operations[id], summary: tasks[id] })

export function loopback(id, body) {
  const tool = (key, name, args) => ({ type: 'tool', id: key, name, args })
  const result = key => body.messages.find(m => m.role === 'tool' && m.tool_call_id === key)?.content
  const revision = key => /"revision"\s*:\s*"([^"]+)"/.exec(result(key))?.[1]
  if (!result('read')) return tool('read', 'read_timeline', {})
  if (operations[id] && !result('edit')) return tool('edit', 'edit_timeline', plan(id, revision('read')))
  if (id === 'T11' && !result('export')) {
    if (!result('check')) return tool('check', 'read_timeline', {})
    return tool('export', 'export_video', { expectedRevision: revision('check'), resolution: '1080p' })
  }
  return { type: 'text', text: replies[id] ?? 'A0 rehearsal complete.' }
}

export function rehearse(id, before, mode, projectDir, ops = operations[id]) {
  const evidence = { before, after: structuredClone(before), calls: [], clicks: 0, reply: replies[id],
    ...(projectDir ? { sizes: mediaSizes(projectDir) } : {}) }
  if (id === 'T05') evidence.calls.push({ name: 'edit_timeline', hasResult: true, isError: true, resultText: 'denied' })
  if (!ops) return evidence
  const input = parsePlan({ ...plan(id, kernel.timelineRevision(before.timeline)), operations: ops, planId: id })
  const out = kernel.applyTimelineOperations(loadTimeline(before.timeline).timeline, input.operations, { expectedRevision: input.baseRevision })
  if (!out.ok) throw Error(JSON.stringify(out.diagnostics))
  evidence.after.timeline = saveTimeline(out.timeline, null)
  evidence.calls.push({ name: 'edit_timeline', hasResult: true, isError: false, resultText: JSON.stringify({ applied: out.diff.changed }) })
  // Synthetic observations are never mixed with Electron click counts or real receipts.
  evidence.clicks = Number(needsCard(mode))
  evidence.receipt = out.diff.changed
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
  if (['T05', 'T11'].includes(id)) return 'tool_rejected_or_wrong'
  if (id.startsWith('T') && !operations[id]) return 'no_edit_tool'
  return null
}
