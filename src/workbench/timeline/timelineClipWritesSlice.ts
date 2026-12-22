import type { StateCreator } from 'zustand'
import type { TimelineClipAudio } from './timelineTypes'
import type { ClipFraming } from './clipFraming'
import { commitTimelineEdit, sameTimelineContent, type TimelineHost } from './timelineCommit'

/** 属性面板里改一个值（取景、音频），以及拖动手势的收尾。从 workbenchStore 拆出来守 R9/R12 巨壳门。 */
export type TimelineClipWritesSlice = {
  /** 设置 clip 取景（适应/填充 · 缩放 · 平移）。 */
  setTimelineClipFraming: (clipId: string, patch: Partial<ClipFraming>) => void
  /** 写入 clip.audio（音量 · 静音 · 淡入淡出），越界由内核拒绝；图片片段没有声音，直接忽略。 */
  setTimelineClipAudio: (clipId: string, patch: Partial<TimelineClipAudio>) => void
  /** 松手：拖动中的改动落成一步撤销并落盘一次；拖回原位等于没拖过，不留撤销。 */
  commitTimelineGesture: (token: symbol) => void
  /** 拖动被打断：回到按下之前，也不留 redo——半截拖动不该能被「重做」出来。 */
  cancelTimelineGesture: (token?: symbol) => void
}

type ClipWritesHostState = TimelineHost & { selectedTimelineClipIds: string[] } & TimelineClipWritesSlice

export const createTimelineClipWritesSlice: StateCreator<ClipWritesHostState, [['zustand/subscribeWithSelector', never]], [], TimelineClipWritesSlice> = (set) => ({
  setTimelineClipFraming: (clipId, framing) =>
    set((state) => commitTimelineEdit(state, [{ kind: 'clip-framing', clipId, framing }], { whileDragging: true }) ?? state),
  setTimelineClipAudio: (clipId, audio) => set((state) => {
    const edit = commitTimelineEdit(state, [{ kind: 'clip-audio', clipId, audio }])
    return edit ? { ...edit, selectedTimelineClipIds: [clipId] } : state
  }),
  commitTimelineGesture: (token) => set((state) => {
    const base = state.timelineHistory.gestureBase()
    if (!base || !sameTimelineContent(base, state.timeline)) return { persistRevision: state.persistRevision + 1 }
    state.timelineHistory.cancelGesture(token)
    return state
  }),
  cancelTimelineGesture: (token) => set((state) => {
    const timeline = state.timelineHistory.cancelGesture(token)
    return timeline ? { timeline, timelinePlayheadFrame: timeline.playheadFrame, persistRevision: state.persistRevision + 1 } : state
  }),
})
