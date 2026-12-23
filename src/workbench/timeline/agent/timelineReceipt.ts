import { TIMELINE_RECEIPT_LIMIT, type TimelineReceipt } from '../../../../electron/shared/agentCapabilities/timelineWrite'
import type { TimelineOperation } from '../kernel/timelineKernel'
import { lastEndOf } from '../kernel/timelineGeometry'
import type { TimelineDiagnostic } from '../kernel/timelineInspect'
import type { TimelineClip, TimelineState, TimelineTextClip } from '../timelineTypes'

// 回执只讲事实：拿改之前和改之后的时间轴对一遍，不看模型说了什么。这样回执里的起止帧和重新读到的一定一样。

type Item = TimelineClip | TimelineTextClip
const itemsOf = ({ tracks, textClips }: TimelineState): Item[] => [...tracks.flatMap((track) => track.clips), ...textClips]

/** 这个操作点名了哪几段。转场落在后一段的开头。 */
function namedBy(operation: TimelineOperation): (string | undefined)[] {
  if (operation.kind === 'place') return 'sequence' in operation ? operation.sequence.map(({ clip }) => clip.id) : operation.clips.map(({ clip }) => clip.id)
  if (operation.kind === 'transition') return [operation.toClipId]
  return [
    ...('clipId' in operation ? [operation.clipId] : []),
    ...('clipIds' in operation ? operation.clipIds ?? [] : []),
    ...('id' in operation ? [operation.id] : []),
  ]
}

/** 放完镜头给模型自己核对：哪几镜该上还没上，哪一镜的同一段画面放了两遍。一镜切成两半不算放重。 */
function shotFacts(after: TimelineState, shotIds: readonly string[]): string[] {
  const clips = after.tracks.flatMap((track) => track.clips)
  const usesOf = (id: string) => clips.filter((clip) => clip.sourceNodeId === id)
  const windowOf = (clip: TimelineClip) => clip.type === 'image' ? { from: 0, to: 1 } : { from: clip.offsetStartFrame, to: clip.frameCount - clip.offsetEndFrame }
  const shownTwice = (uses: TimelineClip[]) => uses.map(windowOf).sort((left, right) => left.from - right.from).some((window, index, all) => index > 0 && window.from < all[index - 1].to)
  const fact = (text: string, ids: readonly string[]) => ids.length > 0 ? [`${text}: ${ids.slice(0, TIMELINE_RECEIPT_LIMIT).join(', ')}`] : []
  return [
    ...fact('Generated but not on the timeline', shotIds.filter((id) => usesOf(id).length === 0)),
    ...fact('On the timeline twice', [...new Set(clips.map((clip) => clip.sourceNodeId))].filter((id) => shownTwice(usesOf(id)))),
  ]
}

export function timelineReceipt(
  before: TimelineState,
  after: TimelineState,
  operations: readonly TimelineOperation[],
  warnings: readonly TimelineDiagnostic[],
  /** 画布上该进成片的镜头。 */
  shotIds: readonly string[],
): TimelineReceipt {
  const named = new Map(operations.flatMap((operation) => namedBy(operation).flatMap((id) => id ? [[id, operation.kind] as const] : [])))
  const was = new Map(itemsOf(before).map((item) => [item.id, item]))
  const now = new Map(itemsOf(after).map((item) => [item.id, item]))
  const changed: NonNullable<TimelineReceipt['changed']> = []
  const pushed: NonNullable<TimelineReceipt['pushed']> = []
  const captionsMoved: typeof pushed = []
  const captionsRemoved: NonNullable<TimelineReceipt['captionsRemoved']> = []
  for (const item of now.values()) {
    const old = was.get(item.id)
    const { id: clipId, sourceNodeId, startFrame, endFrame } = item
    // 没点名却是新来的：切开以后的后半段，或跟着镜头放上来的字幕。
    const op = named.get(clipId) ?? (old ? undefined : 'type' in item ? 'split' : 'place')
    if (op) changed.push({ op, clipId, ...(sourceNodeId ? { sourceId: sourceNodeId } : {}), startFrame, endFrame })
    else if (old && old.startFrame !== startFrame) ('type' in item ? pushed : captionsMoved).push({ clipId, startFrame, wasStartFrame: old.startFrame })
  }
  for (const item of was.values()) {
    if (now.has(item.id)) continue
    const op = named.get(item.id)
    if (op || 'type' in item) changed.push({ op: op ?? 'remove', clipId: item.id })
    else captionsRemoved.push({ clipId: item.id, text: item.text })
  }
  const lists = { changed, pushed, captionsMoved, captionsRemoved }
  const unlisted = Object.values(lists).reduce((sum, list) => sum + Math.max(0, list.length - TIMELINE_RECEIPT_LIMIT), 0)
  const notes = [
    ...warnings.map(({ message }) => message),
    ...(operations.some(({ kind }) => kind === 'place') ? shotFacts(after, shotIds) : []),
    ...(unlisted > 0 ? [`${unlisted} more clips are not listed here; read_timeline shows all of them`] : []),
  ]
  const column = <K extends string, T>(key: K, list: T[]) => list.length > 0 ? { [key]: list.slice(0, TIMELINE_RECEIPT_LIMIT) } as { [P in K]: T[] } : {}
  return {
    timelineId: 'main',
    totalFrames: lastEndOf([...now.values()]),
    ...column('changed', changed), ...column('pushed', pushed), ...column('captionsMoved', captionsMoved), ...column('captionsRemoved', captionsRemoved),
    ...(notes.length > 0 ? { notes } : {}),
  }
}
