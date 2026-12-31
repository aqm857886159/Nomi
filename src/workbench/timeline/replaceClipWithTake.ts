// 时间轴换版唯一入口：画布切主图、属性栏选另一版、重新生成后自动换全部汇流到这里。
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
import { measureClip } from './buildGenerationNodeTimelineClip'
import { hasMeasuredRatio } from './clipFraming'
import { commitTimelineEdit, refusedWhileLookingBack, type TimelineHost } from './timelineCommit'
import type { TimelineClip, TimelineClipType, TimelineState } from './timelineTypes'

export type TakeMediaOverride = Partial<TakeReplacementMedia> & {
  dimensions?: { width: number; height: number } | null
}

type ProbeTask = {
  clipId: string
  url: string
  type: TimelineClipType
  fps: number
  candidate: TimelineClip
  result: GenerationNodeResult
  known: TakeReplacementMedia
}

// 防连着换两版时，先量完或晚回来的旧那一版盖掉后换的（含避免旧版失败再冒警告日志）。
const probeSeqByClipId = new Map<string, number>()

function hasPositiveNumber(value: number | undefined): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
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
  const replacedIds: string[] = []
  const toProbe: ProbeTask[] = []

  set((state) => {
    if (byHand && refusedWhileLookingBack(state)) return state
    const fps = state.timeline.fps
    const operations = selectTargets(state.timeline).flatMap((current) => {
      const clip = applyRegeneratedResultToClip(current, result, fps, known)
      if (clip === current) return []
      replacedIds.push(current.id)
      const needsAspect = clip.type !== 'audio' && !hasMeasuredRatio(known.sourceAspectRatio)
      const needsDuration = clip.type !== 'image' && !hasPositiveNumber(known.durationSeconds)
      if ((needsAspect || needsDuration) && clip.url) {
        toProbe.push({ clipId: current.id, url: clip.url, type: clip.type, fps, candidate: clip, result, known })
      }
      return [{ kind: 'replace' as const, clipId: current.id, clip, regenerated: true as const }]
    })
    if (operations.length === 0) return state
    return commitTimelineEdit(state, operations, { byHand }) ?? state
  })

  // 每次换版（无论新版要不要量）都推进该片段的先后号，让之前在路上的旧测量立刻作废。
  const seqByClipId = new Map<string, number>()
  for (const clipId of replacedIds) {
    const seq = (probeSeqByClipId.get(clipId) ?? 0) + 1
    probeSeqByClipId.set(clipId, seq)
    seqByClipId.set(clipId, seq)
  }

  if (toProbe.length === 0) return

  // 同一轮对相同 url+type 只量一次，直接复用放进时间轴的 measureClip；量不出则保持原状并留一行日志。
  const probeByKey = new Map<string, Promise<TimelineClip | null>>()
  for (const task of toProbe) {
    const seq = seqByClipId.get(task.clipId)!
    const key = `${task.type}:${task.url}:${task.fps}`
    const probe = probeByKey.get(key) ?? measureClip(task.candidate, task.fps).catch(() => null)
    probeByKey.set(key, probe)
    void probe.then((measured) => {
      if (probeSeqByClipId.get(task.clipId) !== seq) return
      if (!measured) {
        logRendererWarn('timeline-take-measure-failed', { clipId: task.clipId, clipType: task.type })
        return
      }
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
    }).finally(() => {
      if (probeSeqByClipId.get(task.clipId) === seq) probeSeqByClipId.delete(task.clipId)
    })
  }
}
