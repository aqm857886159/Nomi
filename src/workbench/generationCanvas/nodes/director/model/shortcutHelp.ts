/**
 * [INPUT]: 绑定名由 model/hotkeys 校验。视口鼠标和持续漫游直接读取输入，只有这两组使用固定键名。
 * [OUTPUT]: DIRECTOR_HELP_SECTIONS 保留导演台原有四组说明和顺序。
 * [POS]: 只描述帮助里的分组，不加载编辑器，也不注册按键。
 */
import type { DirectorHotkeyId } from './hotkeys'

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
