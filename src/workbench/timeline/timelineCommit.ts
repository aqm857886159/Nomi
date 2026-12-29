import equal from 'fast-deep-equal'
import type { createTimelineHistory } from '../history/historyMiddleware'
import { sameAspects, viewedAspect, withFirstVisualAspect } from './composition'
import { captionRows } from './kernel/timelineCaptions'
import { editTimeline, itemsOf, keepShownClips, withTimelineProfile, withTimelineView, type TimelineOperation } from './kernel/timelineKernel'
import type { KernelTimeline, UnreadTimelineContent } from './kernel/timelineSavedForm'
import type { TimelineState } from './timelineTypes'
import { sayLookingBack } from './versions/timelineVersionStore'

export type TimelineHost = {
  /** 现在这条片子。存盘、撤销、助手、导出认的一直是它，正在看留过的哪一版都不影响。 */
  timeline: KernelTimeline
  /**
   * 历史版本：null = 没打开。viewed = 眼前换成了留过的那一版，没点「回到这版」之前片子一处没动；空着就是看着现在这版。
   * from = 看之前播放头在哪，「不看了」回到那里。
   */
  timelineVersionsOpen: null | { viewed: null | { id: string; timeline: KernelTimeline; from: number } }
  timelinePlayheadFrame: number
  timelinePlayheadSeekEpoch: number
  timelineHistory: ReturnType<typeof createTimelineHistory>
  persistRevision: number
  /** 拖着的时候字幕行最多变到过几层：只多不少，别的行才不在手底下来回跑。没在拖是 0。 */
  timelineCaptionRowsHeld: number
  unreadTimelineContent?: UnreadTimelineContent | null
}

/** 播放头平时单独存，撤销快照、存盘和读取要的是带着当前播放头的那一份；正在预览旧版时取看之前记下的原播放头。 */
export const liveTimeline = (
  state: Pick<TimelineHost, 'timeline' | 'timelinePlayheadFrame'> & Partial<Pick<TimelineHost, 'timelineVersionsOpen'>>,
): KernelTimeline =>
  withTimelineView(state.timeline, { playheadFrame: state.timelineVersionsOpen?.viewed?.from ?? state.timelinePlayheadFrame })

type Shown = Pick<TimelineHost, 'timeline' | 'timelineVersionsOpen'>
/** 他眼前的那一份：正在看留过的一版就是那一版，不然就是现在这条。画面、时间轴、列表、工具条都画它。 */
export const shownTimeline = ({ timeline, timelineVersionsOpen }: Shown): KernelTimeline => timelineVersionsOpen?.viewed?.timeline ?? timeline
/** 眼前这一份正在看的画幅。 */
export const selectShownAspect = (state: Shown) => viewedAspect(shownTimeline(state))
export const isLookingBack = ({ timelineVersionsOpen }: Pick<TimelineHost, 'timelineVersionsOpen'>): boolean => Boolean(timelineVersionsOpen?.viewed)

/** 在看留过的那一版时，他亲手改的、要导出的都不收：顶上那句话换成先回到这一版。返回 true = 没收。 */
export function refusedWhileLookingBack(state: Pick<TimelineHost, 'timelineVersionsOpen'>, wanted: 'edit' | 'export' = 'edit'): boolean {
  if (!isLookingBack(state)) return false
  sayLookingBack(wanted)
  return true
}

/**
 * 换上另一份内容：看到多大、导出的清晰度和质量照 now 的，不跟着换。画幅一样就接着看现在看的那种；不一样就看那一份那时候看的那种。
 * 撤销、先看某一版、回到某一版是同一个分法。
 */
export const inPresentView = (now: KernelTimeline, other: KernelTimeline, playheadFrame = other.playheadFrame): KernelTimeline =>
  withTimelineView(withTimelineProfile(other, { resolution: now.resolution, quality: now.quality }), {
    scale: now.scale, playheadFrame, viewAspect: viewedAspect(sameAspects(now, other) ? now : other),
  })

/** 比值，不比对象：拖动每次都从按下之前重算，对象是新的，内容可以一样。内核没改动的部分保持原引用，比起来很快。画幅也是内容。 */
export const sameTimelineContent = (left: TimelineState, right: TimelineState): boolean =>
  sameAspects(left, right) && equal(left.tracks, right.tracks) && equal(left.textClips, right.textClips) && equal(left.transitions, right.transitions)

/** 内核改完、换上之前的最后一步：第一次放上画面时，成片画幅跟第一段走。换上的、算版本号的都是这一份。 */
export const withFilmShape = <T extends TimelineState>(previous: T, next: T): T =>
  withTimelineProfile(next, withFirstVisualAspect(previous, next))

/** 内容和实时帧一次换上，剪短后媒体也要跟到新的位置。他正看着留过的一版时，改的是后面那条片子，眼前的播放头不动。 */
export function timelineEditView(state: TimelineHost, next: KernelTimeline, playheadFrame = state.timelinePlayheadFrame) {
  if (isLookingBack(state)) {
    return { timeline: withTimelineView(next, { scale: state.timeline.scale }), timelinePlayheadFrame: state.timelinePlayheadFrame, timelinePlayheadSeekEpoch: state.timelinePlayheadSeekEpoch }
  }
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
 *  - byHand: false：他在别处做的事带过来的（换了产物、分镜表换了画幅）。看着留过的一版时照样改到现在这条片子上；亲手改的不收。
 */
export function commitTimelineEdit(
  state: TimelineHost,
  operations: readonly TimelineOperation[],
  { whileDragging = false, undoable = true, byHand = undoable, playheadFrame, onRefused }: {
    whileDragging?: boolean
    undoable?: boolean
    byHand?: boolean
    playheadFrame?: number
    onRefused?: (code: string) => void
  } = {},
) {
  if (byHand && refusedWhileLookingBack(state)) return null
  const base = whileDragging ? state.timelineHistory.gestureBase() : undefined
  if (base === null) return null
  const edited = editTimeline(base ?? state.timeline, operations)
  if (!edited.ok) {
    onRefused?.(edited.diagnostics[0]?.code ?? '')
    return null
  }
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
    state.timelineHistory.record(
      liveTimeline(state),
      view.timeline,
      'unreadTimelineContent' in state ? { beforeUnread: state.unreadTimelineContent } : undefined,
    )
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
