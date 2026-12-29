import type { StateCreator } from 'zustand'
import type { GenerationNodeResult } from '../generationCanvas/model/generationCanvasTypes'
import { applyRegeneratedResultToClip } from '../generationCanvas/model/buildClipFromGenerationNode'
import { matchesFileTarget } from './clipSource'
import type { TimelineClip, TimelineClipAudio } from './timelineTypes'
import { keepFilled, resolveClipFraming, type ClipFraming } from './clipFraming'
import { clampClipGainDb, resolveClipAudio, resolveClipsMaxGainDb } from './clipAudio'
import { spokenLines, type HeardFilm } from './spokenCaptions'
import { commitTimelineEdit, refusedWhileLookingBack, sameTimelineContent, timelineEditView, type TimelineHost } from './timelineCommit'
import { viewedAspect } from './composition'
import type { TimelineOperation } from './kernel/timelineKernel'

/** 属性面板里改一个值（取景、音频），自动字幕上齐，以及拖动手势的收尾。从 workbenchStore 拆出来守 R9/R12 巨壳门。 */
export type TimelineClipWritesSlice = {
  replaceTimelineFile: (expected: TimelineClip, replacement: TimelineClip, fps: number, trackId: string, relink: boolean) => 'changed' | 'stale' | 'short' | 'unchanged'
  /** 改这几段在正在看的那种画幅里怎么摆（黑边 · 大小 · 位置），几段一起改算一次。铺满的画面挪到自己的边上就停。 */
  setTimelineClipFraming: (clipIds: readonly string[], patch: Partial<ClipFraming>) => void
  /** 写入 clip.audio（音量 · 静音 · 淡入淡出），几段一起改算一次；越界由内核拒绝，图片片段没有声音，直接忽略。 */
  setTimelineClipAudio: (clipIds: readonly string[], patch: Partial<TimelineClipAudio>) => void
  /** 片子里的这一段改用这一镜的另一版；长短、黑边、声音都照原来的，能撤销。画布上的主图不动。 */
  setTimelineClipTake: (clipId: string, take: GenerationNodeResult) => void
  /** 几处改动一次换上、一次撤销，换完停在 `next` 那一段并选中它；没给就停在原地、什么都不选。成了没有交回来。 */
  commitTimelineBatch: (operations: readonly TimelineOperation[], next?: { id: string; startFrame: number } | null) => boolean
  /** 按相对 dB 差值调整一组片段音量：以组内最响一段为锚点，手势内从 gestureBase() 重算以保留触底拉回后的相对差。 */
  shiftTimelineClipAudioGain: (clipIds: readonly string[], targetGainDb: number) => void
  /** 听出来的话一次上成字幕，一步撤销；返回加了几句。已经有字幕的地方不加。 */
  addSpokenCaptions: (heard: HeardFilm) => number
  /** 松手：拖动中的改动落成一步撤销并落盘一次；拖回原位等于没拖过，不留撤销。 */
  commitTimelineGesture: (token: symbol) => void
  /** 拖动被打断：回到按下之前，也不留 redo——半截拖动不该能被「重做」出来。 */
  cancelTimelineGesture: (token?: symbol) => void
}

type ClipWritesHostState = TimelineHost & TimelineClipWritesSlice & { selectedTimelineClipIds: string[]; timelinePlaying: boolean }

export const createTimelineClipWritesSlice: StateCreator<ClipWritesHostState, [['zustand/subscribeWithSelector', never]], [], TimelineClipWritesSlice> = (set, get) => ({
  replaceTimelineFile: (expected, replacement, fps, trackId, relink) => {
    let result: ReturnType<TimelineClipWritesSlice['replaceTimelineFile']> = 'stale'
    set((state) => {
      // 选择器或探测期间，片段可能被剪开、移走或再次换源。只交还给发起时的那一段。
      if (state.timelineHistory.gestureBase() !== undefined || !matchesFileTarget(state.timeline, expected, trackId, fps)) return state
      result = 'unchanged'
      const edit = commitTimelineEdit(state, [{ kind: 'replace', clipId: expected.id, clip: replacement, relink }], {
        onRefused: code => { if (code === 'replace_too_short') result = 'short' },
      })
      if (edit) result = 'changed'
      return edit ?? state
    })
    return result
  },
  setTimelineClipFraming: (clipIds, framing) =>
    set((state) => {
      const from = state.timelineHistory.gestureBase() ?? state.timeline, aspect = viewedAspect(from)
      const clips = new Map(from.tracks.flatMap((track) => track.clips).map((clip) => [clip.id, clip]))
      return commitTimelineEdit(state, clipIds.map((clipId) => {
        const wanted = { ...resolveClipFraming(clips.get(clipId), aspect), ...framing }, { offsetX, offsetY } = keepFilled(clips.get(clipId), aspect, wanted)
        return { kind: 'clip-framing', clipId, framing: offsetX === wanted.offsetX && offsetY === wanted.offsetY ? framing : { ...framing, offsetX, offsetY } }
      }), { whileDragging: true }) ?? state
    }),
  setTimelineClipAudio: (clipIds, audio) =>
    set((state) => commitTimelineEdit(state, clipIds.map((clipId) => ({ kind: 'clip-audio', clipId, audio })), { whileDragging: true }) ?? state),
  setTimelineClipTake: (clipId, take) => set((state) => {
    if (refusedWhileLookingBack(state)) return state
    const current = state.timeline.tracks.flatMap((track) => track.clips).find((clip) => clip.id === clipId)
    const clip = current && applyRegeneratedResultToClip(current, take, state.timeline.fps)
    return clip && clip !== current ? commitTimelineEdit(state, [{ kind: 'replace', clipId, clip, regenerated: true }]) ?? state : state
  }),
  commitTimelineBatch: (operations, next = null) => {
    const before = get().timeline
    set((state) => {
      const edit = commitTimelineEdit(state, operations, next ? { playheadFrame: next.startFrame } : {})
      return edit ? { ...edit, selectedTimelineClipIds: next ? [next.id] : [], timelinePlaying: false } : state
    })
    return get().timeline !== before
  },
  shiftTimelineClipAudioGain: (clipIds, targetGainDb) => set((state) => {
    const base = state.timelineHistory.gestureBase()
    if (base === null || refusedWhileLookingBack(state)) return state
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
  addSpokenCaptions: (heard) => {
    let added = 0
    set((state) => {
      if (refusedWhileLookingBack(state)) return state
      const lines = spokenLines(state.timeline, heard)
      const edited = lines.length > 0 && commitTimelineEdit(state, [{ kind: 'spoken-captions', lines }])
      if (!edited) return state
      added = lines.length
      return edited
    })
    return added
  },
  commitTimelineGesture: (token) => set((state) => {
    const base = state.timelineHistory.gestureBase(token)
    if (!base) return state // 这次拖动已经作废：打断它的那次改动自己记过了
    if (!sameTimelineContent(base, state.timeline)) return { ...timelineEditView(state, state.timeline), persistRevision: state.persistRevision + 1 }
    state.timelineHistory.cancelGesture(token)
    return { timelineCaptionRowsHeld: 0 }
  }),
  cancelTimelineGesture: (token) => set((state) => {
    const timeline = state.timelineHistory.cancelGesture(token)
    return timeline ? { ...timelineEditView(state, timeline, timeline.playheadFrame), persistRevision: state.persistRevision + 1 } : state
  }),
})
