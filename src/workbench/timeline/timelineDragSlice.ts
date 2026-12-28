import equal from 'fast-deep-equal'
import type { StateCreator } from 'zustand'
import { copyOf, cutSideOperation } from './kernel/timelineKernel'
import { clampInteger } from './kernel/timelineGeometry'
import { findClip, rowBeside, takenIds } from './kernel/timelineClips'
import { freeId } from './kernel/timelineInspect'
import { commitTimelineEdit, isLookingBack, selectAdded, stillThere, type TimelineHost } from './timelineCommit'
import { nextLanding, type TimelineLanding } from './timelineLanding'
import type { TimelineRowTarget } from './timelineTypes'

/** 手里拎着一段、裁着一头的时候：松手会落在哪、吸在哪、裁到第几帧，和拖动中怎么写。松手就清，不存盘。 */
export type TimelineDragSlice = {
  /** 拖动中临时吸附辅助线（非持久化，停手即清） */
  timelineSnapGuide: { frame: number; label: string } | null
  /** 手里拎着一段时，松手会落在哪。 */
  timelineLanding: TimelineLanding | null
  /** 正裁着的那一头是第几帧：这时大画面看的是它，不是播放头那一帧；播放头不动。 */
  timelineTrimFrame: number | null
  timelineCaptionRowsHeld: TimelineHost['timelineCaptionRowsHeld']
  /** target 不写就留在自己那一行。selected = 一起挪的几段，手里那一段也在里面；不写就只挪它。 */
  dragTimelineClipTo: (clipId: string, startFrame: number, target?: TimelineRowTarget, selected?: string[]) => void
  /** 键盘和右键：原地换到上一行、下一行，外面没有行就多开一行。 */
  moveTimelineClipByRow: (clipId: string, way: 'up' | 'down') => void
  setTimelineLanding: (landing: TimelineLanding | null) => void
  setTimelineTrimFrame: (frame: number | null) => void
  shiftTimelineClips: (clipIds: string[], deltaFrame: number) => void
  resizeTimelineClip: (clipId: string, edge: 'left' | 'right', deltaFrame: number, options?: { keepGap?: boolean }) => void
  setTimelineSnapGuide: (guide: { frame: number; label: string } | null) => void
  /** ⌥ 拖：原来那几段不动，拖走的是新的一份。只复制一段时，副本去 target 说的那一行；一组的各回各的行。 */
  dragCopyTimelineClips: (clipIds: string[], deltaFrame: number, target?: TimelineRowTarget) => void
}

type DragHostState = TimelineHost & TimelineDragSlice & { selectedTimelineClipIds: string[] }

/** 已经只选着它，就沿用原来那个数组：拖动每次都会来说一遍。 */
const onlySelect = ({ selectedTimelineClipIds: ids }: DragHostState, clipId: string): string[] => ids.length === 1 && ids[0] === clipId ? ids : [clipId]

export const createTimelineDragSlice: StateCreator<DragHostState, [['zustand/subscribeWithSelector', never]], [], TimelineDragSlice> = (set) => ({
  timelineSnapGuide: null,
  timelineLanding: null,
  timelineTrimFrame: null,
  timelineCaptionRowsHeld: 0,
  dragTimelineClipTo: (clipId, startFrame, target, selected = [clipId]) => set(state => {
    const before = state.timelineHistory.gestureBase() ?? state.timeline, withClipIds = stillThere(before, selected)
    const edit = commitTimelineEdit(state, [{ kind: 'move', clipId, startFrame: clampInteger(startFrame, 0), ...target, withClipIds }], { whileDragging: true })
    if (isLookingBack(state)) return state
    const timelineLanding = nextLanding(state.timelineLanding, { clipId, before, after: edit?.timeline ?? state.timeline })
    // ⌥ 拖到一半松开：选中的副本随这一步没了，换回原来那几段。
    const selectedTimelineClipIds = equal(state.selectedTimelineClipIds, withClipIds) ? state.selectedTimelineClipIds : withClipIds
    return edit ? { ...edit, timelineLanding, selectedTimelineClipIds } : timelineLanding === state.timelineLanding ? state : { timelineLanding }
  }),
  moveTimelineClipByRow: (clipId, way) => set(state => {
    const target = rowBeside(state.timeline, clipId, way), found = findClip(state.timeline, clipId)
    const edit = target && found ? commitTimelineEdit(state, [{ kind: 'move', clipId, startFrame: found.clip.startFrame, ...target }]) : null
    return edit ? { ...edit, selectedTimelineClipIds: onlySelect(state, clipId) } : state
  }),
  setTimelineLanding: timelineLanding => set({ timelineLanding }),
  setTimelineTrimFrame: timelineTrimFrame => set({ timelineTrimFrame }),
  shiftTimelineClips: (ids, deltaFrame) => set(state => {
    const clipIds = stillThere(state.timelineHistory.gestureBase() ?? state.timeline, ids)
    return commitTimelineEdit(state, [{ kind: 'shift', clipIds, deltaFrame }], { whileDragging: true }) ?? state
  }),
  resizeTimelineClip: (clipId, edge, deltaFrame, options) => set(state => {
    const pressed = state.timelineHistory.gestureBase() ?? state.timeline
    const cut = cutSideOperation(pressed, clipId, { deltaFrame, keepGap: options?.keepGap }, edge)
    if (!cut) return state
    const edit = commitTimelineEdit(state, [cut], { whileDragging: true })
    if (isLookingBack(state)) return state
    const selectedTimelineClipIds = onlySelect(state, clipId)
    return edit || selectedTimelineClipIds !== state.selectedTimelineClipIds ? { ...edit, selectedTimelineClipIds } : state
  }),
  setTimelineSnapGuide: guide => set(state => equal(state.timelineSnapGuide, guide) ? state : { timelineSnapGuide: guide }),
  dragCopyTimelineClips: (clipIds, deltaFrame, target) => set(state => {
    const pressed = state.timelineHistory.gestureBase() ?? state.timeline
    const only = target && clipIds.length === 1 ? pressed.tracks.flatMap((track) => track.clips).find((clip) => clip.id === clipIds[0]) : undefined
    if (only) {
      const clip = { ...only, id: freeId(takenIds(pressed), `${only.id}-copy`) }
      const edit = commitTimelineEdit(state, [{ kind: 'place', sequence: [{ clip }], startFrame: Math.max(0, only.startFrame + deltaFrame), ...target }], { whileDragging: true })
      return edit ? { ...selectAdded(pressed, edit), timelineLanding: nextLanding(state.timelineLanding, { clipId: clip.id, fromId: only.id, before: pressed, after: edit.timeline }) } : state
    }
    const clipboard = copyOf(pressed, clipIds)
    if (!clipboard) return state
    const atFrame = Math.max(0, clipboard.span.startFrame + deltaFrame)
    const edit = selectAdded(pressed, commitTimelineEdit(state, [{ kind: 'paste', clipboard, atFrame }], { whileDragging: true }))
    return edit ? { ...edit, timelineLanding: null } : state
  }),
})
