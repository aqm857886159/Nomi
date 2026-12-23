import { isShortcutTextTarget, keyboardHoldsControl, registerHistoryShortcut, shortcutSurfaceMayHandle } from '../shortcutSurface'
import { useWorkbenchStore } from '../workbenchStore'
import { toggleTimelinePlayback } from './useTimelinePlaybackClock'

export type TimelineShortcutAction =
  | { type: 'toggle-playback' }
  | { type: 'exit-split-mode' }
  | { type: 'nudge-playhead'; delta: -1 | 1 }
  | { type: 'remove-selection' }
  | { type: 'split-primary' }
  | { type: 'duplicate-primary' }
  | { type: 'nudge-selection'; delta: -1 | 1 }
  | { type: 'remove-left' }
  | { type: 'remove-right' }
  | { type: 'ripple-remove' }
  | { type: 'toggle-snap' }
  | { type: 'zoom'; direction: 'in' | 'out' | 'fit' }

export type TimelineShortcutInput = {
  key: string
  metaKey?: boolean
  ctrlKey?: boolean
  shiftKey?: boolean
  altKey?: boolean
}

export type TimelineShortcutContext = {
  hasSelection: boolean
  hasPrimaryClip: boolean
  splitMode: boolean
  /** 这一面有播放器（预览页）。画布页的空格归平移画布。 */
  hasPlayer: boolean
}

export function resolveTimelineShortcut(
  input: TimelineShortcutInput,
  context: TimelineShortcutContext,
): TimelineShortcutAction | null {
  const key = input.key.toLowerCase()
  const mod = Boolean(input.metaKey || input.ctrlKey)
  if (input.key === ' ') return context.hasPlayer && !mod && !input.shiftKey && !input.altKey ? { type: 'toggle-playback' } : null
  // 吸附归 N，不再占 ⌘\：⌘\ 是全站「收起 / 展开 Nomi」（合同 §2.1），两边都监听 window
  // 时用户按一次会同时翻吸附和翻面板——两个功能各自「偶尔自己变了」，谁都查不出为什么。
  if (key === 'n' && !mod && !input.shiftKey) return { type: 'toggle-snap' }
  // 缩放三键：工具条 tooltip 一直写着「（−）」「（＋）」「（0）」，但从来没有人绑过它们。
  if (!mod && (input.key === '-' || input.key === '_')) return { type: 'zoom', direction: 'out' }
  if (!mod && (input.key === '=' || input.key === '+')) return { type: 'zoom', direction: 'in' }
  if (!mod && input.key === '0') return { type: 'zoom', direction: 'fit' }
  if (input.key === 'Escape' && context.splitMode) return { type: 'exit-split-mode' }
  if (input.key === 'ArrowLeft' || input.key === 'ArrowRight') {
    return { type: 'nudge-playhead', delta: input.key === 'ArrowLeft' ? -1 : 1 }
  }
  if (!context.hasSelection) return null
  if (input.key === 'q' && !mod) return { type: 'remove-left' }
  if (input.key === 'w' && !mod) return { type: 'remove-right' }
  // ⇧⌫ 就是右键菜单和快捷键面板上写的那个涟漪删除。上一版把它绑在没人写出来的 ⇧Z 上，
  // ⇧⌫ 落到下面的普通删除——菜单上的键位是假的，用户按了以为涟漪、其实只是删。
  if (input.shiftKey && !mod && (input.key === 'Backspace' || input.key === 'Delete')) return { type: 'ripple-remove' }
  if (input.key === 'Backspace' || input.key === 'Delete') return { type: 'remove-selection' }
  if (input.shiftKey && (input.key === '<' || input.key === '>')) {
    return { type: 'nudge-selection', delta: input.key === '<' ? -1 : 1 }
  }
  if (!context.hasPrimaryClip) return null
  if (key === 's' && !mod) return { type: 'split-primary' }
  if (mod && key === 'd') return { type: 'duplicate-primary' }
  return null
}

/** 打开、关上快捷键帮助框的键：`?`（有的键盘布局报成 Shift+/）。 */
export function isTimelineShortcutsHelpKey(input: { key: string; shiftKey?: boolean }): boolean {
  return input.key === '?' || (input.key === '/' && Boolean(input.shiftKey))
}

/**
 * `surface`：发起这次认领的那一面的根元素（带 data-shortcut-surface）。看不见的面、或同屏另一面刚被
 * 按过时不认领——否则 keep-alive 的时间轴会吃掉画布上的 ⌘Z / Delete（见 ../shortcutSurface.ts）。
 */
export function dispatchTimelineShortcut(
  event: KeyboardEvent,
  context: TimelineShortcutContext,
  onAction: (action: TimelineShortcutAction) => void,
  surface: Element | null,
): boolean {
  if (event.defaultPrevented || isShortcutTextTarget(event.target)) return false
  if (!shortcutSurfaceMayHandle(surface)) return false
  const action = resolveTimelineShortcut(event, context)
  if (!action) return false
  if (action.type === 'toggle-playback' && keyboardHoldsControl(event.target)) return false
  event.preventDefault()
  // 按住不放只算一次，但默认动作一样要拦：别让空格落到鼠标点过的那颗按钮上。
  if (!(action.type === 'toggle-playback' && event.repeat)) onAction(action)
  return true
}

export function registerTimelineHistoryShortcut(surface: () => Element | null, undo: () => void, redo: () => void) {
  return registerHistoryShortcut('timeline', () => shortcutSurfaceMayHandle(surface()), (direction, event) => {
    if (isShortcutTextTarget(event.target)) return false
    if (direction === 'undo') undo()
    else redo()
  })
}

/** 主片段：最后点中的那个镜头 / 声音（字幕不算）。 */
export function primaryClipIdOf(selectedIds: readonly string[], tracks: ReadonlyArray<{ clips: ReadonlyArray<{ id: string }> }>): string {
  return [...selectedIds].reverse().find((id) => tracks.some((track) => track.clips.some((clip) => clip.id === id))) ?? ''
}

export function executeTimelinePanelShortcutAction(action: TimelineShortcutAction, { fitScale, toggleSnap }: { fitScale: number; toggleSnap: () => void }): void {
  const store = useWorkbenchStore.getState()
  const { timeline: { tracks, scale }, selectedTimelineClipIds: selection, timelinePlayheadFrame: playheadFrame } = store
  const primaryClipId = primaryClipIdOf(selection, tracks)
  const trackClips = () => tracks.find((item) => item.clips.some((clip) => clip.id === primaryClipId))?.clips ?? []
  switch (action.type) {
    case 'toggle-playback': toggleTimelinePlayback(); break
    case 'exit-split-mode': store.setTimelineSplitMode(false); break
    case 'nudge-playhead': store.setTimelinePlayhead(playheadFrame + action.delta); break
    case 'remove-selection': store.removeSelectedTimelineClips(); break
    case 'split-primary': if (primaryClipId) store.splitTimelineClip(primaryClipId, playheadFrame); break
    case 'duplicate-primary': if (primaryClipId) store.duplicateTimelineClip(primaryClipId); break
    case 'nudge-selection':
      if (selection.length === 1 && primaryClipId) store.nudgeTimelineClip(primaryClipId, action.delta)
      else store.shiftTimelineClips(selection, action.delta)
      break
    case 'toggle-snap': toggleSnap(); break
    case 'zoom':
      store.setTimelineZoom(action.direction === 'fit' ? fitScale : action.direction === 'in' ? scale * 1.25 : scale / 1.25)
      break
    case 'ripple-remove': store.removeTimelineClips(selection, true); break
    case 'remove-left':
      store.removeTimelineClips(trackClips().filter((clip) => clip.endFrame <= playheadFrame).map((clip) => clip.id), true)
      break
    case 'remove-right':
      store.removeTimelineClips(trackClips().filter((clip) => clip.startFrame >= playheadFrame).map((clip) => clip.id), true)
      break
  }
}
