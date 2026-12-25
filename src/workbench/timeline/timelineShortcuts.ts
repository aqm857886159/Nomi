import { registerHistoryShortcut, shortcutSurfaceMayHandle } from '../shortcutSurface'

export type TimelineShortcutAction =
  | { type: 'exit-split-mode' }
  | { type: 'nudge-playhead'; delta: -1 | 1 }
  | { type: 'remove-text-selection' }
  | { type: 'remove-selection' }
  | { type: 'split-primary' }
  | { type: 'duplicate-primary' }
  | { type: 'nudge-primary'; delta: -1 | 1 }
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
}

export type TimelineShortcutContext = {
  hasSelection: boolean
  hasPrimaryClip: boolean
  hasSelectedTextClip: boolean
  splitMode: boolean
}

export function resolveTimelineShortcut(
  input: TimelineShortcutInput,
  context: TimelineShortcutContext,
): TimelineShortcutAction | null {
  const key = input.key.toLowerCase()
  const mod = Boolean(input.metaKey || input.ctrlKey)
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
  if (context.hasSelectedTextClip && (input.key === 'Backspace' || input.key === 'Delete')) {
    return { type: 'remove-text-selection' }
  }
  if (!context.hasSelection) return null
  if (input.key === 'q' && !mod) return { type: 'remove-left' }
  if (input.key === 'w' && !mod) return { type: 'remove-right' }
  // ⇧⌫ 就是右键菜单和快捷键面板上写的那个涟漪删除。上一版把它绑在没人写出来的 ⇧Z 上，
  // ⇧⌫ 落到下面的普通删除——菜单上的键位是假的，用户按了以为涟漪、其实只是删。
  if (input.shiftKey && !mod && (input.key === 'Backspace' || input.key === 'Delete')) return { type: 'ripple-remove' }
  if (input.key === 'Backspace' || input.key === 'Delete') return { type: 'remove-selection' }
  if (!context.hasPrimaryClip) return null
  if (key === 's' && !mod) return { type: 'split-primary' }
  if (mod && key === 'd') return { type: 'duplicate-primary' }
  if (input.shiftKey && (input.key === '<' || input.key === '>')) {
    return { type: 'nudge-primary', delta: input.key === '<' ? -1 : 1 }
  }
  return null
}

/** 打开、关上快捷键帮助框的键：`?`（有的键盘布局报成 Shift+/）。 */
export function isTimelineShortcutsHelpKey(input: { key: string; shiftKey?: boolean }): boolean {
  return input.key === '?' || (input.key === '/' && Boolean(input.shiftKey))
}

export function isTimelineShortcutEditingTarget(target: EventTarget | null): boolean {
  return target instanceof HTMLElement && Boolean(target.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"])'))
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
  if (event.defaultPrevented || isTimelineShortcutEditingTarget(event.target)) return false
  if (!shortcutSurfaceMayHandle(surface)) return false
  const action = resolveTimelineShortcut(event, context)
  if (!action) return false
  event.preventDefault()
  onAction(action)
  return true
}

export function registerTimelineHistoryShortcut(surface: () => Element | null, undo: () => void, redo: () => void) {
  return registerHistoryShortcut('timeline', () => shortcutSurfaceMayHandle(surface()), (direction, event) => {
    if (isTimelineShortcutEditingTarget(event.target)) return false
    if (direction === 'undo') undo()
    else redo()
  })
}

/** 把键盘焦点交给预览页的时间轴，接着按 ⌘Z 退的就是时间轴。刚切过页面时它还没露出来，逐帧再试。 */
export function focusPreviewTimeline(framesLeft = 30): void {
  if (typeof document === 'undefined') return
  const panel = document.querySelector<HTMLElement>('.workbench-preview [data-shortcut-surface="timeline"]')
  panel?.focus({ preventScroll: true })
  if ((!panel || document.activeElement !== panel) && framesLeft > 0) requestAnimationFrame(() => focusPreviewTimeline(framesLeft - 1))
}

export type TimelinePanelShortcutDeps = {
  primaryClipId: string
  selectedTextClipId: string
  scale: number
  fitScale: number
  playheadFrame: number
  tracks: Array<{ clips: Array<{ id: string; startFrame: number; endFrame: number }> }>
  setTimelineSplitMode: (enabled: boolean) => void
  setTimelinePlayhead: (frame: number) => void
  removeTimelineTextClip: (id: string) => void
  removeSelectedTimelineClips: () => void
  splitTimelineClip: (clipId: string, frame: number) => void
  duplicateTimelineClip: (clipId: string) => void
  nudgeTimelineClip: (clipId: string, delta: -1 | 1) => void
  toggleSnap: () => void
  setTimelineZoom: (scale: number) => void
  removeTimelineClips: (clipIds: string[], ripple?: boolean) => void
}

export function executeTimelinePanelShortcutAction(action: TimelineShortcutAction, deps: TimelinePanelShortcutDeps): void {
  const trackClips = () => deps.tracks.find((item) => item.clips.some((clip) => clip.id === deps.primaryClipId))?.clips ?? []
  switch (action.type) {
    case 'exit-split-mode': deps.setTimelineSplitMode(false); break
    case 'nudge-playhead': deps.setTimelinePlayhead(deps.playheadFrame + action.delta); break
    case 'remove-text-selection': if (deps.selectedTextClipId) deps.removeTimelineTextClip(deps.selectedTextClipId); break
    case 'remove-selection': deps.removeSelectedTimelineClips(); break
    case 'split-primary': if (deps.primaryClipId) deps.splitTimelineClip(deps.primaryClipId, deps.playheadFrame); break
    case 'duplicate-primary': if (deps.primaryClipId) deps.duplicateTimelineClip(deps.primaryClipId); break
    case 'nudge-primary': if (deps.primaryClipId) deps.nudgeTimelineClip(deps.primaryClipId, action.delta); break
    case 'toggle-snap': deps.toggleSnap(); break
    case 'zoom':
      deps.setTimelineZoom(action.direction === 'fit'
        ? deps.fitScale
        : action.direction === 'in' ? deps.scale * 1.25 : deps.scale / 1.25)
      break
    case 'ripple-remove': if (deps.primaryClipId) deps.removeTimelineClips([deps.primaryClipId], true); break
    case 'remove-left':
      deps.removeTimelineClips(trackClips().filter((clip) => clip.endFrame <= deps.playheadFrame).map((clip) => clip.id), true)
      break
    case 'remove-right':
      deps.removeTimelineClips(trackClips().filter((clip) => clip.startFrame >= deps.playheadFrame).map((clip) => clip.id), true)
      break
  }
}
