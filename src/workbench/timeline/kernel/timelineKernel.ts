import equal from 'fast-deep-equal'
import { refusalText } from '../../../../electron/shared/timeline/timelineOperations'
import type { Composition } from '../composition'
import { savedTrackType, type TimelineState } from '../timelineTypes'
import { itemsOf } from './timelineFollow'
import { clampInteger, clampTimelineScale } from './timelineGeometry'
import { inspectTimeline, validateTimeline, type Notes, type TimelineDiagnostic } from './timelineInspect'
import { TimelineRefusal } from './timelineClips'
import { applyOperationRule, type TimelineOperation } from './timelineOperationRules'
import type { PlaceInOrder } from './timelineOrder'
import { looksSame } from './timelineShown'

export { validateTimeline }
export type { PlaceInOrder, TimelineOperation }

type TimelineDiffEntry = { path: string; before: unknown; after: unknown }
export type TimelineDiff = { changed: boolean; entries: TimelineDiffEntry[] }

export type TimelineEditResult<T extends TimelineState = TimelineState> = {
  ok: boolean
  /** 改好的时间轴；没成，或结果与原来一样时，就是传进来的那一个对象。 */
  timeline: T
  /** 算到哪一步就是哪一步，没成也给。 */
  previewTimeline: T
  /** 只有拒绝的理由。成了以后的话在回执里说，见 agent/timelineReceipt.ts。 */
  diagnostics: TimelineDiagnostic[]
  appliedOperationCount: number
  /** 每一步做完的样子，和操作一一对应。 */
  steps: readonly TimelineState[]
} & Pick<Notes, 'yielded'>
export type TimelineApplyResult<T extends TimelineState = TimelineState> = TimelineEditResult<T> & { diff: TimelineDiff; revision: string }

const compareByStartAndId = (left: { startFrame: number; id: string }, right: { startFrame: number; id: string }): number =>
  left.startFrame - right.startFrame || left.id.localeCompare(right.id)
const compareTransitions = (left: { fromClipId: string; toClipId: string }, right: { fromClipId: string; toClipId: string }): number =>
  left.fromClipId.localeCompare(right.fromClipId) || left.toClipId.localeCompare(right.toClipId)

const inOrder = <T>(items: T[], compare: (left: T, right: T) => number): T[] =>
  items.every((item, index) => index === 0 || compare(items[index - 1], item) <= 0) ? items : [...items].sort(compare)

/** Canonical ordering used by previews, diffs, and persisted edit plans. 本来就排好的部分保持原引用：没动到的轨道不用重画。 */
export function normalizeKernelTimeline<T extends TimelineState>(timeline: T): T {
  return {
    ...timeline,
    tracks: timeline.tracks.map((track) => {
      const clips = inOrder(track.clips, compareByStartAndId)
      return clips === track.clips ? track : { ...track, clips }
    }),
    textClips: inOrder(timeline.textClips, compareByStartAndId),
    ...(timeline.transitions ? { transitions: inOrder(timeline.transitions, compareTransitions) } : {}),
  }
}

/** unseen 是文件里认不出的内容：创作者和 Agent 都看不到，不进版本号，也不进改动清单。 */
const seenKeys = (value: object) => Object.keys(value).filter((key) => key !== 'unseen')
/** 对象按字段名排好，和写进去的先后无关。 */
const sorted = (_key: string, value: unknown): unknown => value && typeof value === 'object' && !Array.isArray(value)
  ? Object.fromEntries(seenKeys(value).sort((left, right) => left.localeCompare(right)).map((key) => [key, (value as Record<string, unknown>)[key]])) : value

function diffWalk(before: unknown, after: unknown, path: string, entries: TimelineDiffEntry[]): void {
  if (Object.is(before, after)) return
  if (!before || !after || typeof before !== 'object' || typeof after !== 'object') return void entries.push({ path, before, after })
  const list = Array.isArray(before) && Array.isArray(after)
  const [left, right] = [before, after] as Record<string, unknown>[]
  const keys = [...new Set([...seenKeys(left), ...seenKeys(right)])].sort((one, other) => list ? Number(one) - Number(other) : one.localeCompare(other))
  for (const key of keys) diffWalk(left[key], right[key], list ? `${path}[${key}]` : `${path}.${key}`, entries)
}

export function diffTimelines(before: TimelineState, after: TimelineState): TimelineDiff {
  const entries: TimelineDiffEntry[] = []
  diffWalk(before, after, '$', entries)
  return { changed: entries.length > 0, entries }
}

/** Shared content projection for revisions and shallow subscriptions; keep nested framing/scale. */
export function timelineContentOf(timeline: TimelineState): Omit<TimelineState, 'scale' | 'playheadFrame'> {
  const { scale: _scale, playheadFrame: _playheadFrame, ...content } = timeline
  return content
}

/** Content revision for edit sessions and adoption; zoom and playback are view state. 轨道类型按存盘旧名算，换内存写法不改版本号。 */
export function timelineRevision(timeline: TimelineState): string {
  const content = timelineContentOf(normalizeKernelTimeline(timeline))
  const input = JSON.stringify({ ...content, tracks: content.tracks.map((track) => ({ ...track, type: savedTrackType(track) })) }, sorted)
  let hash = 2166136261
  for (let index = 0; index < input.length; index += 1) {
    hash ^= input.charCodeAt(index)
    hash = Math.imul(hash, 16777619)
  }
  return (hash >>> 0).toString(16).padStart(8, '0')
}

function keepShown<T extends { id: string }>(shown: T[], next: T[]): T[] {
  if (shown === next) return shown
  const byId = new Map(shown.map((item) => [item.id, item]))
  const kept = next.map((item) => {
    const current = byId.get(item.id)
    return current && equal(current, item) ? current : item
  })
  return kept.length === shown.length && kept.every((item, index) => item === shown[index]) ? shown : kept
}

/** 重算出来和屏幕上一样的片段，沿用屏幕上那个对象：拖一段只重画这一段和它挡到的。 */
export function keepShownClips<T extends TimelineState>(shown: TimelineState, next: T): T {
  const clipsOf = new Map(shown.tracks.map((track) => [track.id, track.clips]))
  return {
    ...next,
    tracks: keepShown(shown.tracks, next.tracks.map((track) => ({ ...track, clips: keepShown(clipsOf.get(track.id) ?? [], track.clips) }))),
    textClips: keepShown(shown.textClips, next.textClips),
    ...(next.transitions ? { transitions: equal(shown.transitions, next.transitions) ? shown.transitions : next.transitions } : {}),
  }
}

/**
 * 改时间轴内容的唯一入口。整批要么全成，要么一处不动。
 * 老项目里本来就有的毛病不拦：只有这次操作新带来的问题才拒绝。
 * 重叠等整批做完再看：中间一步压着、后面一步挪开了的不算。
 */
export function editTimeline<T extends TimelineState>(timeline: T, operations: readonly TimelineOperation[]): TimelineEditResult<T> {
  const input = inspectTimeline(timeline)
  const baseline = input.readable ? normalizeKernelTimeline(timeline) : timeline
  let candidate = baseline
  const steps: T[] = []
  const needsHad = operations.some((operation) => operation.kind === 'remove')
  const notes: Notes = { had: new Set(needsHad && input.readable ? itemsOf(baseline).map(({ id }) => id) : []), yielded: new Map() }
  const refused = (errors: TimelineDiagnostic[]): TimelineEditResult<T> =>
    ({ ok: false, timeline, previewTimeline: candidate, diagnostics: errors, appliedOperationCount: errors[0]?.operationIndex ?? 0, steps, yielded: notes.yielded })
  if (!input.readable) return refused(input.findings.map((finding) => finding.diagnostic))
  let known = new Set(input.findings.map((finding) => finding.key))
  const overlaps = new Map<string, TimelineDiagnostic>()
  for (const [operationIndex, operation] of operations.entries()) {
    notes.occupied = undefined
    let errors: TimelineDiagnostic[]
    try {
      candidate = normalizeKernelTimeline(applyOperationRule(candidate, operation, notes) as T)
      const { findings } = inspectTimeline(candidate)
      const fresh = findings.filter((finding) => !known.has(finding.key))
      const overlapping = fresh.filter(({ diagnostic }) => diagnostic.code === 'clips_overlap')
      // 切开不多占一帧：查出来的重叠都是原来那段本来就有的，只是换了 id。
      if (operation.kind !== 'split' || overlaps.size > 0) overlapping.forEach(({ key, diagnostic }) => overlaps.set(key, { ...(notes.occupied ?? { ...diagnostic, message: refusalText('clips_overlap', diagnostic.message) }), operationIndex }))
      errors = fresh.filter((finding) => !overlapping.includes(finding)).map((finding) => finding.diagnostic)
      known = new Set(findings.map((finding) => finding.key))
    } catch (error) {
      if (!(error instanceof TimelineRefusal)) throw error
      errors = [error.diagnostic]
    }
    if (errors.length > 0) return refused(errors.map((entry) => ({ ...entry, operationIndex })))
    steps.push(candidate)
    if (needsHad && operationIndex + 1 < operations.length) itemsOf(candidate).forEach(({ id }) => notes.had.add(id))
  }
  const left = [...overlaps].flatMap(([key, diagnostic]) => known.has(key) ? [diagnostic] : [])
  if (left.length > 0) return refused(left)
  const result = looksSame(baseline, candidate) ? timeline : candidate
  return { ok: true, timeline: result, previewTimeline: result, diagnostics: [], appliedOperationCount: operations.length, steps, yielded: notes.yielded }
}

/** 同一件事，另外带上改动清单和版本号：给 Agent 的计划预览和提交用。expectedRevision = 计划是照哪一版写的，对不上就一处不动。 */
export function applyTimelineOperations<T extends TimelineState>(
  timeline: T,
  operations: readonly TimelineOperation[],
  { expectedRevision }: { expectedRevision?: string } = {},
): TimelineApplyResult<T> {
  const { readable } = inspectTimeline(timeline)
  const currentRevision = readable ? timelineRevision(timeline) : 'invalid'
  const stale = readable && expectedRevision !== undefined && expectedRevision !== currentRevision
  const result: TimelineEditResult<T> = stale
    ? { ...editTimeline(timeline, []), ok: false, diagnostics: [{ code: 'stale_revision', severity: 'error', path: 'timeline', message: 'The timeline has changed since the version this edit was written for' }] }
    : editTimeline(timeline, operations)
  return {
    ...result,
    diff: readable ? diffTimelines(normalizeKernelTimeline(timeline), result.previewTimeline) : { changed: false, entries: [] },
    revision: result.ok ? timelineRevision(result.previewTimeline) : currentRevision,
  }
}

/** 看的设置（缩放、播放头）：不算内容，不进版本号，不记撤销。 */
export function withTimelineView<T extends TimelineState>(timeline: T, view: { scale?: number; playheadFrame?: number }): T {
  const scale = view.scale === undefined || view.scale === timeline.scale ? timeline.scale : clampTimelineScale(view.scale)
  const playheadFrame = view.playheadFrame === undefined ? timeline.playheadFrame : clampInteger(view.playheadFrame, 0)
  return scale === timeline.scale && playheadFrame === timeline.playheadFrame ? timeline : { ...timeline, scale, playheadFrame }
}

/** 成片规格（画幅、清晰度、质量）。该取什么值由 composition.ts 决定，这里只写进去；没给的那几项不动。 */
export function withTimelineProfile<T extends TimelineState>(
  timeline: T,
  { aspect = timeline.aspect, aspectAuthority = timeline.aspectAuthority, resolution = timeline.resolution, quality = timeline.quality }:
    Partial<Pick<Composition, 'aspect' | 'aspectAuthority' | 'resolution' | 'quality'>>,
): T {
  return timeline.aspect === aspect && timeline.aspectAuthority === aspectAuthority && timeline.resolution === resolution && timeline.quality === quality
    ? timeline
    : { ...timeline, aspect, aspectAuthority, resolution, quality }
}
