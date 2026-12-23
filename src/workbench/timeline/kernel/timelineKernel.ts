import equal from 'fast-deep-equal'
import type { Composition } from '../composition'
import { savedTrackType, type TimelineState } from '../timelineTypes'
import { clampInteger, clampTimelineScale, lastEndOf } from './timelineGeometry'
import { inspectTimeline, validateTimeline, type Notes, type TimelineDiagnostic } from './timelineInspect'
import { TimelineRefusal } from './timelineClips'
import { applyOperationRule, type TimelineOperation } from './timelineOperationRules'
import type { PlaceInOrder } from './timelineOrder'

export { validateTimeline }
export type { PlaceInOrder, TimelineOperation }

type TimelineDiffEntry = { path: string; before: unknown; after: unknown }
export type TimelineDiff = { changed: boolean; entries: TimelineDiffEntry[] }

export type TimelineApplyOptions = {
  /** Check the complete batch without committing it. */
  validateOnly?: boolean
  /** Optional compare-and-swap guard for Agent callers. */
  expectedRevision?: string
}

export type TimelineEditResult<T extends TimelineState = TimelineState> = {
  ok: boolean
  /** 改好的时间轴；没成，或结果与原来一样时，就是传进来的那一个对象。 */
  timeline: T
  /** 算到哪一步就是哪一步，没成也给。 */
  previewTimeline: T
  diagnostics: TimelineDiagnostic[]
  appliedOperationCount: number
}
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

function sortedObject(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortedObject)
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value as Record<string, unknown>).sort(([left], [right]) => left.localeCompare(right)).map(([key, entry]) => [key, sortedObject(entry)]))
  }
  return value
}

function diffWalk(before: unknown, after: unknown, path: string, entries: TimelineDiffEntry[]): void {
  if (Object.is(before, after)) return
  if (Array.isArray(before) && Array.isArray(after)) {
    const count = Math.max(before.length, after.length)
    for (let index = 0; index < count; index += 1) diffWalk(before[index], after[index], `${path}[${index}]`, entries)
    return
  }
  if (before && after && typeof before === 'object' && typeof after === 'object') {
    const keys = [...new Set([...Object.keys(before as object), ...Object.keys(after as object)])].sort((left, right) => left.localeCompare(right))
    for (const key of keys) diffWalk((before as Record<string, unknown>)[key], (after as Record<string, unknown>)[key], `${path}.${key}`, entries)
    return
  }
  entries.push({ path, before, after })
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
  const input = JSON.stringify(sortedObject({ ...content, tracks: content.tracks.map((track) => ({ ...track, type: savedTrackType(track) })) }))
  let hash = 2166136261
  for (let index = 0; index < input.length; index += 1) {
    hash ^= input.charCodeAt(index)
    hash = Math.imul(hash, 16777619)
  }
  return (hash >>> 0).toString(16).padStart(8, '0')
}

function keepShown<T extends { id: string }>(shown: T[], next: T[]): T[] {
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

/** 声音比最后一个画面长出多少帧，成片就多出多少帧黑屏。没有画面时不算。 */
function soundPastPicture({ tracks }: TimelineState): { frames: number; clipId?: string } {
  const picture = lastEndOf(tracks.filter((track) => track.type === 'visual').flatMap((track) => track.clips))
  const [last] = tracks.filter((track) => track.type === 'audio').flatMap((track) => track.clips).sort((left, right) => right.endFrame - left.endFrame)
  return picture > 0 && last ? { frames: Math.max(0, last.endFrame - picture), clipId: last.id } : { frames: 0 }
}

/**
 * 改时间轴内容的唯一入口。整批要么全成，要么一处不动。
 * 老项目里本来就有的毛病不拦：只有这次操作新带来的问题才拒绝。
 * 重叠等整批做完再看：中间一步压着、后面一步挪开了的不算。
 */
export function editTimeline<T extends TimelineState>(timeline: T, operations: readonly TimelineOperation[]): TimelineEditResult<T> {
  const input = inspectTimeline(timeline)
  const diagnostics: TimelineDiagnostic[] = []
  if (!input.readable) {
    return { ok: false, timeline, previewTimeline: timeline, diagnostics: input.findings.map((finding) => finding.diagnostic), appliedOperationCount: 0 }
  }
  const baseline = normalizeKernelTimeline(timeline)
  let candidate = baseline
  let known = new Set(input.findings.map((finding) => finding.key))
  const overlaps = new Map<string, TimelineDiagnostic>()
  // 错误排在提醒前面：调用方拿第一条当失败原因。
  const refused = (errors: TimelineDiagnostic[], operationIndex: number): TimelineEditResult<T> =>
    ({ ok: false, timeline, previewTimeline: candidate, diagnostics: [...errors, ...diagnostics], appliedOperationCount: operationIndex })
  for (const [operationIndex, operation] of operations.entries()) {
    const notes: Notes = { diagnostics: [] }
    let errors: TimelineDiagnostic[]
    try {
      candidate = normalizeKernelTimeline(applyOperationRule(candidate, operation, notes) as T)
      const { findings } = inspectTimeline(candidate)
      const fresh = findings.filter((finding) => !known.has(finding.key))
      const overlapping = fresh.filter(({ diagnostic }) => diagnostic.code === 'clips_overlap')
      // 切开不多占一帧：查出来的重叠都是原来那段本来就有的，只是换了 id。
      if (operation.kind !== 'split' || overlaps.size > 0) overlapping.forEach(({ key, diagnostic }) => overlaps.set(key, { ...(notes.occupied ?? diagnostic), operationIndex }))
      errors = fresh.filter((finding) => !overlapping.includes(finding)).map((finding) => finding.diagnostic)
      known = new Set(findings.map((finding) => finding.key))
    } catch (error) {
      if (!(error instanceof TimelineRefusal)) throw error
      errors = [error.diagnostic]
    }
    diagnostics.push(...notes.diagnostics.map((entry) => ({ ...entry, operationIndex })))
    if (errors.length > 0) return refused(errors.map((entry) => ({ ...entry, operationIndex })), operationIndex)
  }
  const left = [...overlaps].flatMap(([key, diagnostic]) => known.has(key) ? [diagnostic] : [])
  if (left.length > 0) return refused(left, left[0].operationIndex ?? 0)
  const result = equal(baseline, candidate) ? timeline : candidate
  const past = soundPastPicture(candidate)
  if (past.frames > soundPastPicture(baseline).frames) {
    diagnostics.push({ code: 'sound_outlasts_picture', severity: 'warning', path: 'timeline', message: `${past.clipId} now runs ${past.frames} frames past the last picture; the film ends in black for that long` })
  }
  return { ok: true, timeline: result, previewTimeline: result, diagnostics, appliedOperationCount: operations.length }
}

/** 同一件事，另外带上改动清单和版本号：给 Agent 的计划预览和提交用。 */
export function applyTimelineOperations<T extends TimelineState>(
  timeline: T,
  operations: readonly TimelineOperation[],
  options: TimelineApplyOptions = {},
): TimelineApplyResult<T> {
  const { readable } = inspectTimeline(timeline)
  const currentRevision = readable ? timelineRevision(timeline) : 'invalid'
  const stale = readable && options.expectedRevision !== undefined && options.expectedRevision !== currentRevision
  if (stale) {
    return {
      ok: false,
      timeline,
      previewTimeline: timeline,
      diff: { changed: false, entries: [] },
      diagnostics: [{ code: 'stale_revision', severity: 'error', path: 'options.expectedRevision', message: 'Timeline revision no longer matches the edit plan' }],
      appliedOperationCount: 0,
      revision: currentRevision,
    }
  }
  const result = editTimeline(timeline, operations)
  return {
    ...result,
    timeline: options.validateOnly ? timeline : result.timeline,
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
