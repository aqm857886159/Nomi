import type { StateCreator } from 'zustand'
import type { KernelTimeline } from '../kernel/timelineSavedForm'
import { inPresentView, isLookingBack, shownTimeline, type TimelineHost } from '../timelineCommit'
import { clampTimelinePlayhead } from '../timelineMath'

/** 历史版本开没开、正在看哪一版。只换眼前看的，片子、存盘、撤销、助手都不经过这里。 */
export type TimelineVersionViewSlice = {
  openTimelineVersions: () => void
  /** 关掉列表。正在看留过的一版就等于「不看了」。 */
  closeTimelineVersions: () => void
  /** 先看：眼前换成这一版。 */
  viewTimelineVersion: (id: string, cut: KernelTimeline) => void
  /** 不看了：回到现在这版，播放头也回到看之前那里。列表留着。 */
  leaveTimelineVersion: () => void
}

/** 右边那张卡此刻是不是历史版本：打开了，又没选中哪一段或接缝。 */
export const showingVersions = (state: Pick<TimelineHost, 'timelineVersionsOpen'> & { selectedTimelineClipIds: readonly string[]; selectedTimelineSeam?: { fromClipId: string; toClipId: string } | null }): boolean =>
  Boolean(state.timelineVersionsOpen) && state.selectedTimelineClipIds.length === 0 && !state.selectedTimelineSeam

type Host = TimelineHost & TimelineVersionViewSlice & {
  selectedTimelineClipIds: string[]
  selectedTimelineSeam: { fromClipId: string; toClipId: string } | null
  timelineSplitMode: boolean
  timelineSnapGuide: unknown
  timelinePlaying: boolean
}

/** 眼前换一份：放着的停下，选中的、接缝、剪刀都收掉——它们说的是换掉的那一份。 */
const lookAt = (state: TimelineHost, shown: KernelTimeline, frame: number) => ({
  timelinePlayheadFrame: clampTimelinePlayhead(shown, frame),
  timelinePlayheadSeekEpoch: state.timelinePlayheadSeekEpoch + 1,
  timelinePlaying: false,
  selectedTimelineClipIds: [],
  selectedTimelineSeam: null,
  timelineSplitMode: false,
  timelineSnapGuide: null,
})

const lookedAway = (state: TimelineHost) => {
  const viewed = state.timelineVersionsOpen?.viewed
  return viewed ? lookAt(state, state.timeline, viewed.from) : {}
}

export const createTimelineVersionViewSlice: StateCreator<Host, [['zustand/subscribeWithSelector', never]], [], TimelineVersionViewSlice> = (set) => ({
  // 选中了一段或接缝，右边那张卡是它的属性：点「历史版本」就放下它，列表才出得来。
  openTimelineVersions: () => set((state) => ({ timelineVersionsOpen: state.timelineVersionsOpen ?? { viewed: null }, selectedTimelineClipIds: [], selectedTimelineSeam: null })),
  closeTimelineVersions: () => set((state) => state.timelineVersionsOpen ? { ...lookedAway(state), timelineVersionsOpen: null } : state),
  viewTimelineVersion: (id, cut) => set((state) => {
    const timeline = inPresentView(shownTimeline(state), cut)
    const from = state.timelineVersionsOpen?.viewed?.from ?? state.timelinePlayheadFrame
    return { ...lookAt(state, timeline, state.timelinePlayheadFrame), timelineVersionsOpen: { viewed: { id, timeline, from } } }
  }),
  leaveTimelineVersion: () => set((state) => isLookingBack(state) ? { ...lookedAway(state), timelineVersionsOpen: { viewed: null } } : state),
})
