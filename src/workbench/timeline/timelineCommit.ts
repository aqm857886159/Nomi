import equal from 'fast-deep-equal'
import type { createTimelineHistory } from '../history/historyMiddleware'
import { sameAspects, withFirstVisualAspect } from './composition'
import { captionRows } from './kernel/timelineCaptions'
import { editTimeline, itemsOf, keepShownClips, withTimelineProfile, withTimelineView, type TimelineOperation } from './kernel/timelineKernel'
import type { KernelTimeline } from './kernel/timelineSavedForm'
import type { TimelineState } from './timelineTypes'

export type TimelineHost = {
  timeline: KernelTimeline
  timelinePlayheadFrame: number
  timelinePlayheadSeekEpoch: number
  timelineHistory: ReturnType<typeof createTimelineHistory>
  persistRevision: number
  /** 拖着的时候字幕行最多变到过几层：只多不少，别的行才不在手底下来回跑。没在拖是 0。 */
  timelineCaptionRowsHeld: number
}

/** 播放头平时单独存，撤销快照、存盘和读取要的是带着当前播放头的那一份。 */
export const liveTimeline = (state: Pick<TimelineHost, 'timeline' | 'timelinePlayheadFrame'>): KernelTimeline =>
  withTimelineView(state.timeline, { playheadFrame: state.timelinePlayheadFrame })

/** 比值，不比对象：拖动每次都从按下之前重算，对象是新的，内容可以一样。内核没改动的部分保持原引用，比起来很快。画幅也是内容。 */
export const sameTimelineContent = (left: TimelineState, right: TimelineState): boolean =>
  sameAspects(left, right) && equal(left.tracks, right.tracks) && equal(left.textClips, right.textClips) && equal(left.transitions, right.transitions)

/** 内核改完、换上之前的最后一步：第一次放上画面时，成片画幅跟第一段走。换上的、算版本号的都是这一份。 */
export const withFilmShape = <T extends TimelineState>(previous: T, next: T): T =>
  withTimelineProfile(next, withFirstVisualAspect(previous, next))

/** 内容和实时帧一次换上，剪短后媒体也要跟到新的位置。 */
export function timelineEditView(state: TimelineHost, next: KernelTimeline, playheadFrame = state.timelinePlayheadFrame) {
  const timeline = withTimelineView(next, { scale: state.timeline.scale, playheadFrame })
  return {
    timeline,
    timelineCaptionRowsHeld: 0,
    timelinePlayheadFrame: timeline.playheadFrame,
    timelinePlayheadSeekEpoch: state.timelinePlayheadSeekEpoch + (timeline.playheadFrame === state.timelinePlayheadFrame ? 0 : 1),
  }
}

/**
 * 工作台时间轴改内容的唯一写法：递操作给内核，成了就换上并记一步撤销。被拒绝或没变化返回 null。
 *  - whileDragging：拖动中的写入。从按下之前的时间轴重算，不逐次记撤销、不逐次落盘；没在拖时与普通写入一样。
 *  - undoable: false：不是创作者亲手做的改动（节点被删或放回），跟着画布走，不占撤销。
 */
export function commitTimelineEdit(
  state: TimelineHost,
  operations: readonly TimelineOperation[],
  { whileDragging = false, undoable = true, playheadFrame }: { whileDragging?: boolean; undoable?: boolean; playheadFrame?: number } = {},
) {
  const base = whileDragging ? state.timelineHistory.gestureBase() : undefined
  if (base === null) return null
  const edited = editTimeline(base ?? state.timeline, operations)
  if (!edited.ok) return null
  const next = withFilmShape(state.timeline, edited.timeline)
  if (sameTimelineContent(state.timeline, next)) return null
  // 拖的时候不动播放头，松手再收进片子里：它要是一路跟着片尾缩，拖最后一段会吸到自己身上。
  if (base) {
    const timeline = keepShownClips(state.timeline, withTimelineView(next, state.timeline))
    return { timeline, timelineCaptionRowsHeld: Math.max(state.timelineCaptionRowsHeld, captionRows(state.timeline).count, captionRows(timeline).count), persistRevision: state.persistRevision }
  }
  const view = timelineEditView(state, next, playheadFrame)
  if (!undoable) {
    state.timelineHistory.rebaseGesture((pressed) => withTimelineView(editTimeline(pressed, operations).timeline, {}))
  } else {
    state.timelineHistory.record(liveTimeline(state), view.timeline)
  }
  return { ...view, persistRevision: state.persistRevision + 1 }
}

/** 编号里现在还在的那些：选区可能留着刚被别处删掉的。 */
export function stillThere(timeline: TimelineState, ids: readonly string[]): string[] {
  const live = new Set([...timeline.tracks.flatMap(track => track.clips), ...timeline.textClips].map(clip => clip.id))
  return ids.filter(id => live.has(id))
}

/** 复制、粘贴多出来的那几段：贴完选中的就是它们。 */
export const selectAdded = (before: TimelineState, edit: ReturnType<typeof commitTimelineEdit>) => {
  if (!edit) return null
  const had = new Set(itemsOf(before).map((item) => item.id))
  return { ...edit, selectedTimelineClipIds: itemsOf(edit.timeline).filter((item) => !had.has(item.id)).map((item) => item.id) }
}
