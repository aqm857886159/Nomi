#!/usr/bin/env node
// Agent 一次改时间轴，在最坏规模下主线程停多久（设计文档 docs/plan/2026-12-22-agent-edit-verbs.md ★7）。
// 真函数：src/workbench/timeline/kernel/timelineKernel.ts#applyTimelineOperations 改完，agent/timelineReceipt.ts#timelineReceipt 写回执。
// 不起模型、不连网、不读写文件。
//
// 量什么（成片 152 个镜头，每镜一条字幕；批上限 128 个操作）：
//   · editBatchMs（主指标）：开头插入 48 段，再做 127 个别的操作（裁短合拢、挪到某镜前、转场、音量、画面、字幕），合计毫秒；
//   · captionBatchMs：200 个镜头，一批加 120 条字幕（按台词加字幕的规模）；
//   · autoCaptionsMs：200 个说话的镜头，一次上齐 600 条自动字幕（分行、找空位、落到时间轴）；
//   · trimWithCaptionsMs：上齐以后拖着裁第 1 镜，每动一下重算 600 条字幕跟到哪。
// 接口同 tests/perf/node-json-bench.mjs 的约定：--runs N --out 文件 → { runs, noisy, metrics: { 名字: number[] } }。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { performance } from 'node:perf_hooks'
import { require as tsxRequire } from 'tsx/cjs/api'
import { currentPerfMachine } from '../../scripts/perf-scenarios-lib.mjs'

const arg = (name, fallback) => { const i = process.argv.indexOf(name); return i < 0 ? fallback : process.argv[i + 1] }
const runs = Number(arg('--runs', 5))
const output = arg('--out', '')
if (!output || !Number.isInteger(runs) || runs < 1) throw new Error('Use --out <result.json> and a positive --runs')

const { applyTimelineOperations } = tsxRequire('../../src/workbench/timeline/kernel/timelineKernel.ts', import.meta.url)
const { spokenLines } = tsxRequire('../../src/workbench/timeline/spokenCaptions.ts', import.meta.url)
const { timelineReceipt } = tsxRequire('../../src/workbench/timeline/agent/timelineReceipt.ts', import.meta.url)

const LENGTH = 90
const shot = (id, startFrame) => ({ id, type: 'video', sourceNodeId: `node-${id}`, label: id, url: `nomi-local://asset/p/${id}.mp4`, startFrame, endFrame: startFrame + LENGTH, frameCount: LENGTH + 30, offsetStartFrame: 0, offsetEndFrame: 30 })
const film = (shots, captions) => ({
  version: 1, fps: 30, scale: 1, playheadFrame: 0, transitions: [],
  tracks: [
    { id: 'imageTrack', type: 'visual', label: 'image', clips: [] },
    { id: 'videoTrack', type: 'visual', label: 'video', clips: Array.from({ length: shots }, (_, n) => shot(`c${n}`, n * LENGTH)) },
    { id: 'audioTrack', type: 'audio', label: 'audio', clips: [] },
  ],
  textClips: Array.from({ length: captions }, (_, n) => ({ id: `t${n}`, text: `第 ${n} 句`, style: 'caption', startFrame: n * LENGTH + 10, endFrame: n * LENGTH + 70 })),
})

const OTHERS = 127
const kinds = [
  (n) => ({ kind: 'trim', clipId: `c${n}`, edge: 'right', deltaFrame: -6, ripple: true }),
  (n) => ({ kind: 'move', clipId: `c${n}`, beforeClipId: `c${n - 1}` }),
  (n) => ({ kind: 'transition', action: 'set', fromClipId: `c${n}`, toClipId: `c${n + 1}`, type: 'dissolve', durationFrames: 10 }),
  (n) => ({ kind: 'clip-audio', clipId: `c${n}`, audio: { gainDb: -6, fadeOutFrames: 15 } }),
  (n) => ({ kind: 'clip-framing', clipId: `c${n}`, framing: { fit: 'cover', scale: 1.2 } }),
  (n) => ({ kind: 'text', action: 'edit', clipId: `t${n}`, text: `改成第 ${n} 句` }),
]
const editBatch = [
  { kind: 'place', beforeClipId: 'c0', sequence: Array.from({ length: 48 }, (_, n) => ({ clip: shot(`new${n}`, 0) })) },
  ...Array.from({ length: OTHERS }, (_, n) => kinds[n % kinds.length](n + 1)),
]
const captionBatch = Array.from({ length: 120 }, (_, n) => ({ kind: 'text', action: 'add', id: `line${n}`, text: `台词 ${n}`, style: 'caption', startFrame: n * LENGTH, endFrame: n * LENGTH + 60 }))

function timed(before, operations, landed) {
  const started = performance.now()
  const result = applyTimelineOperations(before, operations)
  const receipt = result.ok ? timelineReceipt(before, result.timeline, operations, result, []) : undefined
  const elapsed = performance.now() - started
  if (!receipt || !landed(result.timeline)) throw new Error(`batch did not land: ${JSON.stringify(result.diagnostics[0])}`)
  return Number(elapsed.toFixed(2))
}
const editRound = () => timed(film(152, 152), editBatch, (after) => after.tracks[1].clips.length === 200)
const captionRound = () => timed(film(200, 0), captionBatch, (after) => after.textClips.length === 120)

/** 每镜三句，一句七个词。 */
const spoken = Array.from({ length: 3 }, (_, n) => {
  const words = ['今天', '先', '说', '剪辑', '再', '说', '字幕'].map((text, at) => ({ text, start: n + at * 0.12, end: n + at * 0.12 + 0.12 }))
  return { start: n, end: n + 0.84, text: words.map(({ text }) => text).join(''), words }
})
const heard = new Map(film(200, 0).tracks[1].clips.map(({ url }) => [url, spoken]))
function land(before, operation, landed) {
  const started = performance.now()
  const result = applyTimelineOperations(before, [operation()])
  const elapsed = performance.now() - started
  if (!result.ok || !landed(result.timeline)) throw new Error(`edit did not land: ${JSON.stringify(result.diagnostics)}`)
  return { timeline: result.timeline, ms: Number(elapsed.toFixed(2)) }
}
function autoCaptionsRound() {
  const before = film(200, 0)
  const added = land(before, () => ({ kind: 'spoken-captions', lines: spokenLines(before, heard) }), (after) => after.textClips.length === 600)
  const trimmed = land(added.timeline, () => ({ kind: 'trim', clipId: 'c0', edge: 'right', deltaFrame: -40, ripple: true }), (after) => after.textClips.length === 599)
  metrics.autoCaptionsMs.push(added.ms)
  metrics.trimWithCaptionsMs.push(trimmed.ms)
}

const load = () => os.loadavg()[1]
let noisy = load() >= 10
const metrics = { editBatchMs: [], captionBatchMs: [], autoCaptionsMs: [], trimWithCaptionsMs: [] }
let failure
try {
  for (let i = 0; i < 3; i += 1) { editRound(); captionRound(); autoCaptionsRound() }
  metrics.autoCaptionsMs.length = metrics.trimWithCaptionsMs.length = 0
  for (let i = 0; i < runs; i += 1) {
    metrics.editBatchMs.push(editRound())
    metrics.captionBatchMs.push(captionRound())
    autoCaptionsRound()
  }
  noisy = noisy || load() >= 10
} catch (error) {
  failure = error
}

fs.mkdirSync(path.dirname(path.resolve(output)), { recursive: true })
fs.writeFileSync(output, JSON.stringify({
  scope: `one batch of ${editBatch.length} operations on a 200 shot film, one batch of ${captionBatch.length} captions, and 600 spoken captions landed at once then trimmed; real kernel and receipt, no model, no files`,
  date: new Date().toISOString(), machine: currentPerfMachine(), node: process.version, noisy, runs, metrics,
  ...(failure ? { failure: failure.message } : {}),
}, null, 2))
console.log(JSON.stringify({ ...metrics, noisy }))
if (failure) { console.error(failure.message); process.exit(1) }
