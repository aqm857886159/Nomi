import type { StateCreator } from 'zustand'
import type { TimelineClipAudio } from './timelineTypes'
import type { ClipFraming } from './clipFraming'
import { clampClipGainDb, resolveClipAudio, resolveClipsMaxGainDb } from './clipAudio'
import { commitTimelineEdit, sameTimelineContent, timelineEditView, type TimelineHost } from './timelineCommit'

/** 属性面板里改一个值（取景、音频），以及拖动手势的收尾。从 workbenchStore 拆出来守 R9/R12 巨壳门。 */
export type TimelineClipWritesSlice = {
  /** 设置 clip 取景（适应/填充 · 缩放 · 平移）。 */
  setTimelineClipFraming: (clipId: string, patch: Partial<ClipFraming>) => void
  /** 写入 clip.audio（音量 · 静音 · 淡入淡出），几段一起改算一次；越界由内核拒绝，图片片段没有声音，直接忽略。 */
  setTimelineClipAudio: (clipIds: readonly string[], patch: Partial<TimelineClipAudio>) => void
  /** 按相对 dB 差值调整一组片段音量：以组内最响一段为锚点，手势内从 gestureBase() 重算以保留触底拉回后的相对差。 */
  shiftTimelineClipAudioGain: (clipIds: readonly string[], targetGainDb: number) => void
  /** 松手：拖动中的改动落成一步撤销并落盘一次；拖回原位等于没拖过，不留撤销。 */
  commitTimelineGesture: (token: symbol) => void
  /** 拖动被打断：回到按下之前，也不留 redo——半截拖动不该能被「重做」出来。 */
  cancelTimelineGesture: (token?: symbol) => void
}

type ClipWritesHostState = TimelineHost & TimelineClipWritesSlice

export const createTimelineClipWritesSlice: StateCreator<ClipWritesHostState, [['zustand/subscribeWithSelector', never]], [], TimelineClipWritesSlice> = (set) => ({
  setTimelineClipFraming: (clipId, framing) =>
    set((state) => commitTimelineEdit(state, [{ kind: 'clip-framing', clipId, framing }], { whileDragging: true }) ?? state),
  setTimelineClipAudio: (clipIds, audio) =>
    set((state) => commitTimelineEdit(state, clipIds.map((clipId) => ({ kind: 'clip-audio', clipId, audio })), { whileDragging: true }) ?? state),
  shiftTimelineClipAudioGain: (clipIds, targetGainDb) => set((state) => {
    const base = state.timelineHistory.gestureBase()
    if (base === null) return state
    const source = base ?? state.timeline
    const idSet = new Set(clipIds)
    const targets = source.tracks.flatMap((track) => track.clips).filter((clip) => idSet.has(clip.id) && clip.type !== 'image')
    if (targets.length === 0) return state
    const anchor = resolveClipsMaxGainDb(targets)
    const deltaDb = clampClipGainDb(targetGainDb) - anchor
    const operations = targets.map((clip) => ({
      kind: 'clip-audio' as const,
      clipId: clip.id,
      audio: { gainDb: clampClipGainDb(resolveClipAudio(clip.audio, clip.endFrame - clip.startFrame).gainDb + deltaDb) },
    }))
    return commitTimelineEdit(state, operations, { whileDragging: true }) ?? state
  }),
  commitTimelineGesture: (token) => set((state) => {
    const base = state.timelineHistory.gestureBase(token)
    if (!base) return state // 这次拖动已经作废：打断它的那次改动自己记过了
    if (!sameTimelineContent(base, state.timeline)) return { ...timelineEditView(state, state.timeline), persistRevision: state.persistRevision + 1 }
    state.timelineHistory.cancelGesture(token)
    return state
  }),
  cancelTimelineGesture: (token) => set((state) => {
    const timeline = state.timelineHistory.cancelGesture(token)
    return timeline ? { ...timelineEditView(state, timeline, timeline.playheadFrame), persistRevision: state.persistRevision + 1 } : state
  }),
})
