import { markNativeCopy, ownsNativePaste } from '../generationCanvas/store/canvasClipboard'
import { platformAltGlyph, platformModifier, platformShiftKey } from '../../design/platformShortcut'
import { isShortcutTextTarget, keyboardHoldsControl, pressedInEditingArea, registerHistoryShortcut, shortcutLetter, shortcutSurfaceMayHandle } from '../shortcutSurface'
import { openPreviewExportCard, requestPreviewFullscreen } from '../preview/previewExportRequest'
import { useWorkbenchStore } from '../workbenchStore'
import { clipUnderFrame, primaryClipIdOf } from './kernel/timelineGeometry'
import { refusedWhileLookingBack, shownTimeline } from './timelineCommit'
import { computeTimelineDuration } from './timelineMath'
import type { TimelineClip } from './timelineTypes'
import { toggleTimelinePlayback } from './useTimelinePlaybackClock'

export type TimelineShortcutAction =
  | { type: 'toggle-playback' } | { type: 'exit-split-mode' } | { type: 'set-split-mode'; on: boolean }
  | { type: 'step'; frames: number } | { type: 'jump'; to: CutTarget } | { type: 'select'; which: 'all' | 'left' | 'right' }
  | { type: 'split-at-playhead' } | { type: 'split-primary' } | { type: 'duplicate-selection' }
  | { type: 'nudge-selection'; delta: -1 | 1 } | { type: 'change-row'; way: 'up' | 'down' } | { type: 'remove-selection' } | { type: 'remove-keep-gap' }
  | { type: 'cut-side'; side: 'left' | 'right' } | { type: 'toggle-snap' } | { type: 'zoom'; direction: 'in' | 'out' | 'fit' }
  | { type: 'export' } | { type: 'fullscreen' }

export type CutTarget = 'previous' | 'next' | 'start' | 'end'

export type TimelineShortcutInput = { key: string; code?: string; metaKey?: boolean; ctrlKey?: boolean; shiftKey?: boolean; altKey?: boolean }

export type TimelineShortcutContext = {
  hasSelection: boolean; hasPrimaryClip: boolean; splitMode: boolean
  /** 这一面有播放器（预览页）。画布页的空格归平移画布。 */
  hasPlayer: boolean
}

type ShortcutContext = TimelineShortcutContext & { inEditingArea: boolean }

type Binding = {
  /** 快捷键面板里归哪一行；同一行的几个绑定并排写。 */
  row: string
  /** 写法 `mod+shift+名字`；`mod` 是 Mac 的 ⌘、Windows 的 Ctrl。`keys` 上面板和提示，`also` 只认不写。 */
  keys: readonly string[]
  also?: readonly string[]
  action: TimelineShortcutAction | null
  /** 改片、切工具和开关吸附都要先点时间轴或预览画面。 */
  requiresEditingPress: boolean
  clipboardEvent?: 'copy' | 'cut' | 'paste'
  needs?: (context: ShortcutContext) => boolean
}

const player = (context: TimelineShortcutContext) => context.hasPlayer
const selection = (context: TimelineShortcutContext) => context.hasSelection
const primary = (context: TimelineShortcutContext) => context.hasPrimaryClip

// 同屏时选择权默认归画布，预览页只有时间轴。
const ownsSelection = (context: ShortcutContext) => context.hasPlayer || context.inEditingArea

/** 快捷键面板、按钮提示、右键菜单与分发共用。action 为 null 的键不走 keydown 分发。 */
const BINDINGS = [
  { row: 'play', keys: ['space'], requiresEditingPress: false, action: { type: 'toggle-playback' }, needs: player },
  { row: 'step', keys: ['arrowleft'], requiresEditingPress: false, action: { type: 'step', frames: -1 } },
  { row: 'step', keys: ['arrowright'], requiresEditingPress: false, action: { type: 'step', frames: 1 } },
  { row: 'stepTen', keys: ['shift+arrowleft'], requiresEditingPress: false, action: { type: 'step', frames: -10 } },
  { row: 'stepTen', keys: ['shift+arrowright'], requiresEditingPress: false, action: { type: 'step', frames: 10 } },
  { row: 'cut', keys: ['arrowup'], requiresEditingPress: false, action: { type: 'jump', to: 'previous' } },
  { row: 'cut', keys: ['arrowdown'], requiresEditingPress: false, action: { type: 'jump', to: 'next' } },
  { row: 'ends', keys: ['home'], requiresEditingPress: false, action: { type: 'jump', to: 'start' } },
  { row: 'ends', keys: ['end'], requiresEditingPress: false, action: { type: 'jump', to: 'end' } },
  { row: 'splitAtPlayhead', keys: ['mod+b'], requiresEditingPress: true, action: { type: 'split-at-playhead' } },
  { row: 'split', keys: ['s'], requiresEditingPress: true, action: { type: 'split-primary' }, needs: primary },
  { row: 'selectMode', keys: ['a'], requiresEditingPress: true, action: { type: 'set-split-mode', on: false } },
  { row: 'splitMode', keys: ['b'], requiresEditingPress: true, action: { type: 'set-split-mode', on: true } },
  { row: 'selectAll', keys: ['mod+a'], requiresEditingPress: false, needs: ownsSelection, action: { type: 'select', which: 'all' } },
  { row: 'selectSide', keys: ['['], requiresEditingPress: false, needs: ownsSelection, action: { type: 'select', which: 'left' } },
  { row: 'selectSide', keys: [']'], requiresEditingPress: false, needs: ownsSelection, action: { type: 'select', which: 'right' } },
  // 由 registerTimelineClipboard 接收系统事件，和按键共用落点规则。
  { row: 'copy', keys: ['mod+c'], requiresEditingPress: false, clipboardEvent: 'copy', action: null },
  { row: 'cutClips', keys: ['mod+x'], requiresEditingPress: true, clipboardEvent: 'cut', action: null },
  { row: 'paste', keys: ['mod+v'], requiresEditingPress: true, clipboardEvent: 'paste', action: null },
  { row: 'duplicate', keys: ['mod+d'], requiresEditingPress: true, action: { type: 'duplicate-selection' }, needs: selection },
  { row: 'delete', keys: ['backspace'], also: ['delete'], requiresEditingPress: true, action: { type: 'remove-selection' }, needs: selection },
  { row: 'deleteKeepGap', keys: ['shift+backspace'], also: ['shift+delete'], requiresEditingPress: true, action: { type: 'remove-keep-gap' }, needs: selection },
  { row: 'trimLeft', keys: ['q'], requiresEditingPress: true, action: { type: 'cut-side', side: 'left' } },
  { row: 'trimRight', keys: ['w'], requiresEditingPress: true, action: { type: 'cut-side', side: 'right' } },
  { row: 'nudge', keys: ['shift+<'], requiresEditingPress: true, action: { type: 'nudge-selection', delta: -1 }, needs: selection },
  { row: 'nudge', keys: ['shift+>'], requiresEditingPress: true, action: { type: 'nudge-selection', delta: 1 }, needs: selection },
  { row: 'rowUp', keys: ['alt+arrowup'], requiresEditingPress: true, action: { type: 'change-row', way: 'up' }, needs: primary },
  { row: 'rowDown', keys: ['alt+arrowdown'], requiresEditingPress: true, action: { type: 'change-row', way: 'down' }, needs: primary },
  { row: 'snap', keys: ['n'], requiresEditingPress: true, action: { type: 'toggle-snap' } },
  { row: 'zoom', keys: ['mod+-', '-'], also: ['shift+-', 'shift+_'], requiresEditingPress: false, action: { type: 'zoom', direction: 'out' } },
  { row: 'zoom', keys: ['mod+=', '='], also: ['+', 'shift+=', 'shift++', 'mod+shift+='], requiresEditingPress: false, action: { type: 'zoom', direction: 'in' } },
  { row: 'fit', keys: ['shift+z', '0'], requiresEditingPress: false, action: { type: 'zoom', direction: 'fit' } },
  { row: 'splitMode', keys: ['escape'], requiresEditingPress: false, action: { type: 'exit-split-mode' }, needs: (context) => context.splitMode },
  { row: 'export', keys: ['mod+e'], requiresEditingPress: false, action: { type: 'export' }, needs: player },
  { row: 'fullscreen', keys: ['mod+shift+f'], requiresEditingPress: false, action: { type: 'fullscreen' }, needs: player },
  { row: 'undo', keys: ['mod+z'], requiresEditingPress: false, action: null },
  { row: 'redo', keys: ['mod+shift+z'], requiresEditingPress: false, action: null },
  { row: 'assistant', keys: ['mod+\\'], requiresEditingPress: false, action: null },
  { row: 'help', keys: ['?'], requiresEditingPress: false, action: null },
] as const satisfies readonly Binding[]

const BINDING_LIST: readonly Binding[] = BINDINGS

export type TimelineShortcutRow = typeof BINDINGS[number]['row']

const CODE_NAMES: Record<string, string> = { BracketLeft: '[', BracketRight: ']', Minus: '-', Equal: '=', Digit0: '0', Space: 'space' }

/** 这一下按的是什么：字母走 `shortcutLetter`，标点按物理键位认——中文输入法下 `[` 报的是「【」。 */
function chordOf(input: TimelineShortcutInput): string {
  const letter = shortcutLetter({ key: input.key, code: input.code ?? '' })
  const name = (/^[a-z?<>_+]$/.test(letter) ? undefined : CODE_NAMES[input.code ?? '']) ?? (letter === ' ' ? 'space' : letter)
  return `${input.metaKey || input.ctrlKey ? 'mod+' : ''}${input.altKey ? 'alt+' : ''}${input.shiftKey ? 'shift+' : ''}${name}`
}

function mayRun(binding: Binding, inEditingArea: boolean): boolean {
  return !binding.requiresEditingPress || inEditingArea
}

export function resolveTimelineShortcut(input: TimelineShortcutInput, context: ShortcutContext): TimelineShortcutAction | null {
  const chord = chordOf(input)
  const binding = BINDING_LIST.find(item => item.keys.includes(chord) || item.also?.includes(chord))
  if (!binding || !mayRun(binding, context.inEditingArea) || binding.needs?.(context) === false) return null
  return binding.action
}

const KEY_GLYPHS: Record<string, string> = {
  arrowleft: '←', arrowright: '→', arrowup: '↑', arrowdown: '↓', space: 'Space', home: 'Home', end: 'End', delete: 'Delete', escape: 'Esc', '-': '−', '=': '＋', 'shift+<': '<', 'shift+>': '>',
}

function chordLabel(chord: string, platform: string): string {
  if (KEY_GLYPHS[chord]) return KEY_GLYPHS[chord]
  const mod = platformModifier(platform)
  const parts = chord.split('+')
  const name = parts.pop() as string
  const held = [parts.includes('alt') && platformAltGlyph(platform), parts.includes('shift') && platformShiftKey(platform), parts.includes('mod') && mod].filter(Boolean)
  return [...held, name === 'backspace' ? (mod === '⌘' ? '⌫' : 'Backspace') : KEY_GLYPHS[name] ?? name.toUpperCase()].join(mod === '⌘' ? '' : '+')
}

/** 某一行的键名，如 `⇧Z / 0`。 */
export function timelineKeyLabel(row: string, platform: string = navigator.platform): string {
  return BINDING_LIST.filter((binding) => binding.row === row && binding.keys[0] !== 'escape').flatMap(({ keys, also }) =>
    platformModifier(platform) !== '⌘' && keys[0].endsWith('backspace') ? [...(also ?? []), ...keys] : keys,
  ).map((chord) => chordLabel(chord, platform)).join(' / ')
}

export const TIMELINE_SHORTCUT_ROWS: readonly string[] = [...new Set(BINDINGS.map((binding) => binding.row))]

/** 打开、关上快捷键帮助框的键：`?`（有的键盘布局报成 Shift+/）。 */
export function isTimelineShortcutsHelpKey(input: { key: string; shiftKey?: boolean }): boolean {
  return input.key === '?' || (input.key === '/' && Boolean(input.shiftKey))
}

/** `surface`：发起认领的根元素（带 data-shortcut-surface），避免 keep-alive 时间轴吃掉画布按键（见 ../shortcutSurface.ts）；`onAction` 返回 false 表示不接。 */
export function dispatchTimelineShortcut(event: KeyboardEvent, context: TimelineShortcutContext, onAction: (action: TimelineShortcutAction) => boolean | void, surface: Element | null): boolean {
  if (event.defaultPrevented || isShortcutTextTarget(event.target)) return false
  if (!shortcutSurfaceMayHandle(surface)) return false
  const action = resolveTimelineShortcut(event, { ...context, inEditingArea: pressedInEditingArea(surface) })
  if (!action) return false
  if (action.type === 'toggle-playback' && keyboardHoldsControl(event.target)) return false
  // 框选着一段文字时，⌘A 让给复制那一套（和画布同一个判断）。
  if (action.type === 'select' && action.which === 'all' && window.getSelection()?.isCollapsed === false) return false
  // 按住不放只算一次，但默认动作一样要拦：别让空格落到鼠标点过的那颗按钮上。
  if (!(action.type === 'toggle-playback' && event.repeat) && onAction(action) === false) return false
  event.preventDefault()
  return true
}

export function registerTimelineHistoryShortcut(surface: () => Element | null, undo: () => void, redo: () => void) {
  return registerHistoryShortcut('timeline', () => shortcutSurfaceMayHandle(surface()), (direction, event) => {
    if (isShortcutTextTarget(event.target)) return false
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

/** 系统剪贴板里只放画布那种记号，内容留在应用里。记号对不上 = 之后在别处又复制了东西，这次粘贴不归时间轴。 */
let lastMark = ''
let askedByMenu = false

/** 右键菜单的复制、剪切：和按键走同一个事件。 */
export function requestTimelineCopy(command: 'copy' | 'cut'): void {
  askedByMenu = true
  document.execCommand(command)
  askedByMenu = false
}

export function registerTimelineClipboard(surface: () => Element | null): () => void {
  const handle = (event: ClipboardEvent) => {
    const data = event.clipboardData
    if (event.defaultPrevented || !data || isShortcutTextTarget(event.target)) return
    const panel = surface()
    const binding = BINDING_LIST.find(item => item.clipboardEvent === event.type)
    if (!binding || !shortcutSurfaceMayHandle(panel) || !mayRun(binding, askedByMenu || pressedInEditingArea(panel))) return
    const store = useWorkbenchStore.getState()
    if (event.type === 'paste') {
      if (!store.timelineClipboard || !ownsNativePaste(data, lastMark)) return
      store.pasteTimelineClips()
    } else {
      const ids = store.selectedTimelineClipIds
      // 框选着一段文字时让给文字（和画布同一个判断）。
      if (ids.length === 0 || window.getSelection()?.isCollapsed === false) return
      if (event.type === 'cut') store.cutTimelineClips(ids)
      else store.copyTimelineClips(ids)
      lastMark = markNativeCopy(data)
    }
    event.preventDefault()
  }
  const events = BINDING_LIST.flatMap(binding => binding.clipboardEvent ?? [])
  // 捕获阶段认领：菜单点出来的复制不能被画布那边先拿走。
  events.forEach((name) => window.addEventListener(name, handle, true))
  return () => events.forEach((name) => window.removeEventListener(name, handle, true))
}

type Span = Pick<TimelineClip, 'id' | 'startFrame' | 'endFrame'>

/** 上一个 / 下一个剪切点（任一片段的头或尾）、片头、片尾。 */
export function cutFrame(clips: readonly Span[], frame: number, to: CutTarget, end: number): number {
  if (to === 'start') return 0
  if (to === 'end') return end
  const points = [0, ...clips.flatMap((clip) => [clip.startFrame, clip.endFrame])]
  if (to === 'previous') return Math.max(0, ...points.filter((point) => point < frame))
  const later = points.filter((point) => point > frame)
  return later.length ? Math.min(...later) : frame
}

/** 只是看：在看留过的那一版时也照常。别的都是动手改，先回到那一版。 */
const ONLY_LOOKS: ReadonlySet<TimelineShortcutAction['type']> = new Set(['toggle-playback', 'step', 'jump', 'zoom', 'fullscreen'])

export function executeTimelinePanelShortcutAction(action: TimelineShortcutAction, { clipId, fit, zoom, toggleSnap, showsCaptions }: { /** 工具条点名的那一段；不给就是选中的那段。 */ clipId?: string; fit: () => void; zoom: (scale: number) => void; toggleSnap: () => void; showsCaptions: boolean }): void {
  const store = useWorkbenchStore.getState()
  if (!ONLY_LOOKS.has(action.type) && refusedWhileLookingBack(store, action.type === 'export' ? 'export' : 'edit')) return
  const { selectedTimelineClipIds: selected, timelinePlayheadFrame: playheadFrame } = store
  const timeline = shownTimeline(store)
  const { tracks, scale } = timeline
  const clips = tracks.flatMap((track) => track.clips)
  const primaryClipId = clipId ?? primaryClipIdOf(selected, tracks)
  switch (action.type) {
    case 'toggle-playback': toggleTimelinePlayback(); break
    case 'exit-split-mode': store.setTimelineSplitMode(false); break
    case 'set-split-mode': store.setTimelineSplitMode(action.on); break
    case 'step': store.setTimelinePlayhead(playheadFrame + action.frames); break
    case 'jump': store.setTimelinePlayhead(cutFrame(clips, playheadFrame, action.to, computeTimelineDuration(timeline))); break
    case 'select': {
      const everything: Span[] = showsCaptions ? [...clips, ...timeline.textClips] : clips
      store.setTimelineSelection(everything.filter((clip) => action.which === 'all' || (action.which === 'left' ? clip.startFrame < playheadFrame : clip.endFrame > playheadFrame)).map((clip) => clip.id))
      break
    }
    case 'split-at-playhead': {
      // 不需要先选中。
      const target = clipUnderFrame(timeline, playheadFrame, primaryClipId)
      if (target) store.splitTimelineClip(target, playheadFrame)
      break
    }
    case 'split-primary': if (primaryClipId) store.splitTimelineClip(primaryClipId, playheadFrame); break
    case 'duplicate-selection': store.duplicateTimelineClips(selected); break
    case 'nudge-selection':
      if (selected.length === 1 && primaryClipId) store.nudgeTimelineClip(primaryClipId, action.delta)
      else store.shiftTimelineClips(selected, action.delta)
      break
    case 'change-row': if (primaryClipId) store.moveTimelineClipByRow(primaryClipId, action.way); break
    case 'toggle-snap': toggleSnap(); break
    case 'zoom':
      if (action.direction === 'fit') fit()
      else zoom(action.direction === 'in' ? scale * 1.25 : scale / 1.25)
      break
    case 'remove-selection': store.removeTimelineClips(selected, true); break
    case 'remove-keep-gap': store.removeTimelineClips(selected, false); break
    case 'cut-side': store.cutTimelineClipAtPlayhead(action.side, clipId); break
    case 'export': openPreviewExportCard(); break
    case 'fullscreen': requestPreviewFullscreen(); break
    // 少接一个动作，类型检查就过不去（删除键曾经认得出、没人执行）。
    default: action satisfies never
  }
}
