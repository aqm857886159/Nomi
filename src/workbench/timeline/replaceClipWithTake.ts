// 时间轴与剪辑节点换版唯一入口：画布切主图、属性栏选另一版、重新生成后自动换全部汇流到这里。
// 同步阶段立即写入已知的新版比例与时长（保一步撤销与画布撤销配对）；
// 若新版缺实测比例或时长，复用「放进时间轴」的 measureClip 在换版那一刻量好再无痕回填；
// 量不出来时保持现状并记一行日志，不写 0、不卡住换版。
import { logRendererWarn } from '../../desktop/rendererLog'
import {
  applyRegeneratedResultToClip,
  resolveTakeReplacementMedia,
  type TakeReplacementMedia,
} from '../generationCanvas/model/buildClipFromGenerationNode'
import type { GenerationNodeResult } from '../generationCanvas/model/generationCanvasTypes'
import { readClipNodeMeta } from '../generationCanvas/nodes/clipNodeModel'
import { applyClipNodeOperations, clipNodeTimelineFromMeta } from '../generationCanvas/nodes/clipNodeSequence'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import { measureClip } from './buildGenerationNodeTimelineClip'
import { hasMeasuredRatio } from './clipFraming'
import { commitTimelineEdit, refusedWhileLookingBack, type TimelineHost } from './timelineCommit'
import type { TimelineClip, TimelineClipType, TimelineState } from './timelineTypes'

export type TakeMediaOverride = Partial<TakeReplacementMedia> & {
  dimensions?: { width: number; height: number } | null
}

type ProbeTask = {
  probeKey: string
  clipId: string
  url: string
  type: TimelineClipType
  fps: number
  candidate: TimelineClip
  result: GenerationNodeResult
  known: TakeReplacementMedia
}

// 防连着换两版时，先量完或晚回来的旧那一版盖掉后换的（含避免旧版失败再冒警告日志）。
const probeSeqByKey = new Map<string, number>()

function hasPositiveNumber(value: number | undefined): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
}

function buildTakeReplacementOperations(params: {
  timeline: TimelineState
  selectTargets: (timeline: TimelineState) => readonly TimelineClip[]
  result: GenerationNodeResult
  known: TakeReplacementMedia
  keyPrefix: string
  probeAspect: boolean
}) {
  const { timeline, selectTargets, result, known, keyPrefix, probeAspect } = params
  const fps = timeline.fps
  const replacedKeys: string[] = []
  const toProbe: ProbeTask[] = []
  const operations = selectTargets(timeline).flatMap((current) => {
    const clip = applyRegeneratedResultToClip(current, result, fps, known)
    if (clip === current) return []
    const probeKey = `${keyPrefix}${current.id}`
    replacedKeys.push(probeKey)
    const needsAspect = probeAspect && clip.type !== 'audio' && !hasMeasuredRatio(known.sourceAspectRatio)
    const needsDuration = clip.type !== 'image' && !hasPositiveNumber(known.durationSeconds)
    if ((needsAspect || needsDuration) && clip.url) {
      toProbe.push({ probeKey, clipId: current.id, url: clip.url, type: clip.type, fps, candidate: clip, result, known })
    }
    return [{ kind: 'replace' as const, clipId: current.id, clip, regenerated: true as const }]
  })
  return { operations, replacedKeys, toProbe }
}

function runTakeProbes(
  replacedKeys: readonly string[],
  toProbe: readonly ProbeTask[],
  onMeasured: (task: ProbeTask, measured: TimelineClip) => void,
): void {
  // 每次换版（无论新版要不要量）都推进该片段的先后号，让之前在路上的旧测量立刻作废。
  const seqByKey = new Map<string, number>()
  for (const key of replacedKeys) {
    const seq = (probeSeqByKey.get(key) ?? 0) + 1
    probeSeqByKey.set(key, seq)
    seqByKey.set(key, seq)
  }

  if (toProbe.length === 0) return

  // 同一轮对相同 url+type 只量一次，直接复用放进时间轴的 measureClip；量不出则保持原状并留一行日志。
  const probeByMediaKey = new Map<string, Promise<TimelineClip | null>>()
  for (const task of toProbe) {
    const seq = seqByKey.get(task.probeKey)!
    const mediaKey = `${task.type}:${task.url}:${task.fps}`
    const probe = probeByMediaKey.get(mediaKey) ?? measureClip(task.candidate, task.fps).catch(() => null)
    probeByMediaKey.set(mediaKey, probe)
    void probe.then((measured) => {
      if (probeSeqByKey.get(task.probeKey) !== seq) return
      if (!measured) {
        logRendererWarn('timeline-take-measure-failed', { clipId: task.clipId, clipType: task.type })
        return
      }
      onMeasured(task, measured)
    }).finally(() => {
      if (probeSeqByKey.get(task.probeKey) === seq) probeSeqByKey.delete(task.probeKey)
    })
  }
}

export function replaceClipsWithTake(params: {
  set: (updater: (state: TimelineHost) => Partial<TimelineHost>) => void
  selectTargets: (timeline: TimelineState) => readonly TimelineClip[]
  result: GenerationNodeResult | null
  byHand: boolean
  media?: TakeMediaOverride
}): void {
  const { set, selectTargets, result, byHand, media } = params
  if (!result) return
  const known = resolveTakeReplacementMedia(result, media)
  let replacedKeys: string[] = []
  let toProbe: ProbeTask[] = []

  set((state) => {
    if (byHand && refusedWhileLookingBack(state)) return state
    const built = buildTakeReplacementOperations({
      timeline: state.timeline,
      selectTargets,
      result,
      known,
      keyPrefix: 'main:',
      probeAspect: true,
    })
    replacedKeys = built.replacedKeys
    toProbe = built.toProbe
    if (built.operations.length === 0) return state
    return commitTimelineEdit(state, built.operations, { byHand }) ?? state
  })

  runTakeProbes(replacedKeys, toProbe, (task, measured) => {
    set((state) => {
      if (refusedWhileLookingBack(state)) return state
      const live = state.timeline.tracks.flatMap((track) => track.clips).find((entry) => entry.id === task.clipId)
      if (!live || live.url !== task.url || live.type !== task.type) return state
      const measuredDurationSeconds = task.type !== 'image' && measured.frameCount > 0
        ? measured.frameCount / Math.max(1, task.fps)
        : undefined
      const merged: TakeReplacementMedia = {
        sourceAspectRatio: measured.sourceAspectRatio ?? live.sourceAspectRatio ?? task.known.sourceAspectRatio,
        durationSeconds: task.known.durationSeconds ?? measuredDurationSeconds,
      }
      const patched = applyRegeneratedResultToClip(live, task.result, state.timeline.fps, merged)
      if (patched === live) return state
      if (patched.sourceAspectRatio === live.sourceAspectRatio && patched.frameCount === live.frameCount) return state
      return commitTimelineEdit(
        state,
        [{ kind: 'replace', clipId: live.id, clip: patched, regenerated: true }],
        { undoable: false, byHand: false },
      ) ?? state
    })
  })
}

/**
 * 画布上游换版同步到所有引用该节点的剪辑节点：走与主时间轴同一套换版运算、内核 RULES.replace 与异步量测。
 * 位置与露出长度不变，不增删存盘字段。
 */
export function replaceClipNodeClipsWithTake(params: {
  nodeId: string
  result: GenerationNodeResult | null
  media?: TakeMediaOverride
}): void {
  const { nodeId, result, media } = params
  if (!nodeId || !result) return
  const known = resolveTakeReplacementMedia(result, media)
  const canvas = useGenerationCanvasStore.getState()
  const probeTargets = new Map<string, string>()
  const replacedKeys: string[] = []
  const toProbe: ProbeTask[] = []

  for (const candidate of canvas.nodes) {
    if (candidate.kind !== 'clip' && !(candidate.meta?.clip && typeof candidate.meta.clip === 'object')) continue
    const meta = readClipNodeMeta(candidate.meta)
    if (!meta.clips.some((clip) => (clip.sourceNodeId ?? clip.id) === nodeId)) continue
    const timeline = clipNodeTimelineFromMeta(meta)
    const built = buildTakeReplacementOperations({
      timeline,
      selectTargets: (current) => current.tracks.flatMap((track) => track.clips).filter((clip) => clip.sourceNodeId === nodeId),
      result,
      known,
      keyPrefix: `clip-node:${candidate.id}:`,
      probeAspect: false,
    })
    if (built.operations.length === 0) continue
    const nextMeta = applyClipNodeOperations(meta, built.operations, timeline.fps)
    if (nextMeta !== meta) {
      canvas.updateNode(candidate.id, { meta: { ...(candidate.meta ?? {}), clip: nextMeta } }, { history: false })
    }
    replacedKeys.push(...built.replacedKeys)
    for (const task of built.toProbe) {
      probeTargets.set(task.probeKey, candidate.id)
      toProbe.push(task)
    }
  }

  runTakeProbes(replacedKeys, toProbe, (task, measured) => {
    const targetNodeId = probeTargets.get(task.probeKey)
    if (!targetNodeId) return
    const latestCanvas = useGenerationCanvasStore.getState()
    const targetNode = latestCanvas.nodes.find((entry) => entry.id === targetNodeId)
    if (!targetNode) return
    const meta = readClipNodeMeta(targetNode.meta)
    const timeline = clipNodeTimelineFromMeta(meta)
    const live = timeline.tracks.flatMap((track) => track.clips).find((entry) => entry.id === task.clipId)
    if (!live || live.url !== task.url || live.type !== task.type) return
    const measuredDurationSeconds = task.type !== 'image' && measured.frameCount > 0
      ? measured.frameCount / Math.max(1, task.fps)
      : undefined
    const merged: TakeReplacementMedia = {
      sourceAspectRatio: measured.sourceAspectRatio ?? live.sourceAspectRatio ?? task.known.sourceAspectRatio,
      durationSeconds: task.known.durationSeconds ?? measuredDurationSeconds,
    }
    const patched = applyRegeneratedResultToClip(live, task.result, timeline.fps, merged)
    if (patched === live || patched.frameCount === live.frameCount) return
    const nextMeta = applyClipNodeOperations(meta, [{ kind: 'replace', clipId: live.id, clip: patched, regenerated: true }], timeline.fps)
    if (nextMeta !== meta) {
      latestCanvas.updateNode(targetNodeId, { meta: { ...(targetNode.meta ?? {}), clip: nextMeta } }, { history: false })
    }
  })
}
