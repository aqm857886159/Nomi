/**
 * [INPUT]: 无依赖（纯数据 + 纯函数）
 * [OUTPUT]: 对外提供 DirectorHotkeyId / DIRECTOR_HOTKEYS（默认键位单一真相）/ DIRECTOR_HELP_SECTIONS/ matchesHotkey / formatHotkey
 * [POS]: director/model 的快捷键表：视口、时间轴、全局三个作用域；帮助对话框、注册器、tooltip 都从这里读，
 *        键位固定（app 级自定义不在导演台页面范围内，见 docs/plan/2026-09-02-director-console-v2.md §0.1）。
 *        「meta」在 macOS 是 ⌘、其它平台是 Ctrl；额外的另一平台修饰键不得命中无修饰动作。
 * [PROTOCOL]: 变更时更新此头部，然后检查 CLAUDE.md
 */

export type DirectorHotkeyScope = 'viewport' | 'timeline' | 'global'

export type DirectorHotkeyBinding = {
  key: string
  meta?: boolean
  shift?: boolean
  alt?: boolean
  scope: DirectorHotkeyScope
}

export const DIRECTOR_HOTKEYS = {
  select: { key: 'Escape', scope: 'global' },
  translate: { key: '1', scope: 'viewport' },
  rotate: { key: '2', scope: 'viewport' },
  scale: { key: '3', scope: 'viewport' },
  drawPencil: { key: '4', scope: 'viewport' },
  waypoint: { key: '5', scope: 'viewport' },
  resetCamera: { key: '0', scope: 'viewport' },
  focusEntity: { key: 'f', scope: 'viewport' },
  insertKeyframe: { key: 'i', scope: 'global' },
  screenshot: { key: 'p', meta: true, shift: true, scope: 'global' },
  captureCamera: { key: 'a', shift: true, scope: 'viewport' },
  recordMotion: { key: 'r', scope: 'viewport' },
  // 骨骼页聚焦时 W / E = IK 平移求解 / FK 旋转欧拉角（此时视口飞行让出这两个键）
  ikMode: { key: 'w', scope: 'viewport' },
  fkMode: { key: 'e', scope: 'viewport' },
  group: { key: 'g', meta: true, scope: 'viewport' },
  ungroup: { key: 'g', meta: true, shift: true, scope: 'viewport' },
  undo: { key: 'z', meta: true, scope: 'global' },
  redo: { key: 'z', meta: true, shift: true, scope: 'global' },
  copy: { key: 'c', meta: true, scope: 'timeline' },
  paste: { key: 'v', meta: true, scope: 'timeline' },
  pasteBackward: { key: 'd', meta: true, scope: 'global' },
  deleteSelection: { key: 'Backspace', scope: 'global' },
  cutLeft: { key: 'q', scope: 'timeline' },
  cutRight: { key: 'w', scope: 'timeline' },
  splitClip: { key: 'b', meta: true, scope: 'timeline' },
  prevFrame: { key: 'ArrowLeft', scope: 'timeline' },
  nextFrame: { key: 'ArrowRight', scope: 'timeline' },
  prev10Frames: { key: 'ArrowLeft', shift: true, scope: 'timeline' },
  next10Frames: { key: 'ArrowRight', shift: true, scope: 'timeline' },
  prevSplitPoint: { key: 'ArrowUp', scope: 'timeline' },
  nextSplitPoint: { key: 'ArrowDown', scope: 'timeline' },
  togglePlay: { key: ' ', scope: 'global' },
} as const satisfies Record<string, DirectorHotkeyBinding>

export type DirectorHotkeyId = keyof typeof DIRECTOR_HOTKEYS

export type HotkeyEventLike = {
  key: string
  metaKey: boolean
  ctrlKey: boolean
  shiftKey: boolean
  altKey: boolean
}

// 是否 macOS（决定 meta 落在 ⌘ 还是 Ctrl）；可注入便于单测
export function isMacPlatform(platform: string = typeof navigator === 'undefined' ? '' : navigator.platform): boolean {
  return /mac/i.test(platform)
}

export function matchesHotkey(event: HotkeyEventLike, binding: DirectorHotkeyBinding, mac: boolean = isMacPlatform()): boolean {
  const key = event.key.length === 1 ? event.key.toLowerCase() : event.key
  if (key !== binding.key) return false
  const metaPressed = mac ? event.metaKey : event.ctrlKey
  if (mac ? event.ctrlKey : event.metaKey) return false
  if (Boolean(binding.meta) !== metaPressed) return false
  if (Boolean(binding.shift) !== event.shiftKey) return false
  if (Boolean(binding.alt) !== event.altKey) return false
  return true
}

// 帮助对话框/tooltip 展示用：⌘⇧P / Ctrl+Shift+P
// 徽标里用短名：顶栏 kbd 只有一格宽，「Escape」会把分段项撑成两倍宽
const KEY_LABELS: Record<string, string> = { ' ': 'Space', Escape: 'Esc', Delete: 'Del', Backspace: '⌫', ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→' }

export function formatHotkey(binding: DirectorHotkeyBinding, mac: boolean = isMacPlatform()): string {
  const keyLabel = KEY_LABELS[binding.key] ?? (binding.key.length === 1 ? binding.key.toUpperCase() : binding.key)
  if (mac) {
    return `${binding.meta ? '⌘' : ''}${binding.alt ? '⌥' : ''}${binding.shift ? '⇧' : ''}${keyLabel}`
  }
  const parts = [binding.meta ? 'Ctrl' : '', binding.alt ? 'Alt' : '', binding.shift ? 'Shift' : '', keyLabel].filter(Boolean)
  return parts.join('+')
}

// 导演台帮助按原四组显示。视口鼠标和连续漫游直接读输入，只有这两组固定键名。
type HelpRow = { labelKey: string } & ({ id: DirectorHotkeyId } | { keys: string })

export const DIRECTOR_HELP_SECTIONS = [
  {
    title: 'director.help.colTools',
    rows: [
      { id: 'select', labelKey: 'director.help.keys.select' },
      { id: 'translate', labelKey: 'director.help.keys.translate' },
      { id: 'rotate', labelKey: 'director.help.keys.rotate' },
      { id: 'scale', labelKey: 'director.help.keys.scale' },
      { id: 'drawPencil', labelKey: 'director.help.keys.drawPencil' },
      { id: 'waypoint', labelKey: 'director.help.keys.waypoint' },
      { id: 'focusEntity', labelKey: 'director.help.keys.focusEntity' },
      { id: 'captureCamera', labelKey: 'director.help.keys.captureCamera' },
      { id: 'recordMotion', labelKey: 'director.help.keys.recordMotion' },
      { id: 'screenshot', labelKey: 'director.help.keys.screenshot' },
      { id: 'group', labelKey: 'director.help.keys.group' },
      { id: 'ungroup', labelKey: 'director.help.keys.ungroup' },
      { id: 'pasteBackward', labelKey: 'director.help.keys.cloneEntity' },
      { id: 'deleteSelection', labelKey: 'director.help.keys.deleteSelection' },
      { id: 'undo', labelKey: 'director.help.keys.undo' },
      { id: 'redo', labelKey: 'director.help.keys.redo' },
    ],
  },
  {
    title: 'director.help.colMouse',
    rows: [
      { keys: 'LMB', labelKey: 'director.help.mouse.pick' },
      { keys: 'LMB ⇄', labelKey: 'director.help.mouse.orbit' },
      { keys: 'RMB ⇄', labelKey: 'director.help.mouse.pan' },
      { keys: 'Wheel', labelKey: 'director.help.mouse.zoom' },
      { keys: 'LMB ×2', labelKey: 'director.help.mouse.pov' },
      { keys: 'Esc', labelKey: 'director.help.mouse.escape' },
    ],
  },
  {
    title: 'director.help.colTimeline',
    rows: [
      { id: 'togglePlay', labelKey: 'director.help.keys.togglePlay' },
      { id: 'insertKeyframe', labelKey: 'director.help.keys.insertKeyframe' },
      { id: 'prevFrame', labelKey: 'director.help.keys.prevFrame' },
      { id: 'nextFrame', labelKey: 'director.help.keys.nextFrame' },
      { id: 'prev10Frames', labelKey: 'director.help.keys.prev10Frames' },
      { id: 'next10Frames', labelKey: 'director.help.keys.next10Frames' },
      { id: 'prevSplitPoint', labelKey: 'director.help.keys.prevSplitPoint' },
      { id: 'nextSplitPoint', labelKey: 'director.help.keys.nextSplitPoint' },
      { id: 'copy', labelKey: 'director.help.keys.copy' },
      { id: 'paste', labelKey: 'director.help.keys.paste' },
      { id: 'pasteBackward', labelKey: 'director.help.keys.pasteBackward' },
      { id: 'cutLeft', labelKey: 'director.help.keys.cutLeft' },
      { id: 'cutRight', labelKey: 'director.help.keys.cutRight' },
      { id: 'splitClip', labelKey: 'director.help.keys.splitClip' },
      { id: 'deleteSelection', labelKey: 'director.help.keys.deleteClip' },
    ],
  },
  {
    title: 'director.help.colRoam',
    rows: [
      { keys: 'W A S D', labelKey: 'director.help.roam.move' },
      { keys: 'E / Q', labelKey: 'director.help.roam.lift' },
      { keys: 'Shift', labelKey: 'director.help.roam.boost' },
      { keys: '← → ↑ ↓', labelKey: 'director.help.roam.turn' },
      { id: 'resetCamera', labelKey: 'director.help.keys.resetCamera' },
      { id: 'focusEntity', labelKey: 'director.help.keys.focusEntity' },
    ],
  },
] as const satisfies readonly { title: string; rows: readonly HelpRow[] }[]
