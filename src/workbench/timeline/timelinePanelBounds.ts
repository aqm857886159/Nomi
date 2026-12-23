/**
 * 时间轴面板的高度界（纯换算，与 zustand 无关）。
 *
 * 单独成文件的理由同 `assistantWidthBounds.ts`：这几个数是派生量，而 `workbenchStore.ts`
 * 一直贴着 800 行的巨壳门岗（R9/R12），把可以独立的换算继续堆在里面只会先撞门岗。
 */

/** 宿主格子在时间轴展开时顶部留出的外壳缝（GenerationWorkspace 的 `pt-2`）。 */
const TIMELINE_HOST_TOP_PADDING = 8
/** 面板顶边线（TimelinePanel 的 `border-t`）。 */
const TIMELINE_PANEL_BORDER_TOP = 1
/** 面板上下内边距（TimelinePanel compact 档的 pt-3 + pb-4）。 */
const TIMELINE_PANEL_PADDING_Y = 12 + 16
/** 工具条头部行：上下各 pt-2/pb-2，中间是 ControlGroup（1px 边框 + py-1 + --workbench-control-size 32px）。 */
const TIMELINE_TOOLBAR_ROW = 8 + (1 + 4 + 32 + 4 + 1) + 8

/**
 * 下限 = 「只剩头部工具条行」。2026-09-10 真机反馈「时间轴无法向下缩」：旧下限 140 里
 * 硬塞着一条轨道的高度，用户把把手拖到底也退不出画布空间。工具条改成参与布局的头部行后，
 * 这个数就能由「宿主顶缝 + 顶边线 + 头部行 + 面板内边距」派生，而不是拍一个 140（轨道区拿 0 高、自身可滚）。
 */
export const TIMELINE_PANEL_MIN =
  TIMELINE_HOST_TOP_PADDING + TIMELINE_PANEL_BORDER_TOP + TIMELINE_PANEL_PADDING_Y + TIMELINE_TOOLBAR_ROW
export const TIMELINE_PANEL_MAX = 300

/** 标尺高。 */
export const TIMELINE_RULER_HEIGHT = 24
/** 标尺下面、行和行之间的空。 */
const TIMELINE_ROWS_TOP = 4
const TIMELINE_ROW_GAP = 6
/** 每种轨一行多高。 */
export const TIMELINE_ROW_HEIGHT = { image: 44, video: 84, audio: 44, text: 24 } as const
/** 一段里名字条和波形各多高，剩下的归画面；没有画面的段波形就是剩下的全部。 */
export const TIMELINE_CLIP_LAYERS = {
  image: { head: 20, wave: 0, picture: true },
  video: { head: 20, wave: 20, picture: true },
  audio: { head: 18, wave: 26, picture: false },
} as const
/** 接缝圆钮与转场块那一行。叠在同一边界的转场各占一行。 */
export const TIMELINE_SEAM_ROW = 20
/** 「加配乐 / 加字幕」那一行。 */
export const TIMELINE_ADD_ROW_HEIGHT = 30
/** 横向滚动条。 */
const TIMELINE_TRACK_SCROLLBAR_RESERVE = 6

/**
 * 生成页展开时的默认高度 = 刚好装下标尺、一行画面（带接缝那一行）和「加配乐」那一行，派生而不是拍一个数。
 * 空轨不占行之后默认只剩这几行；多了图片轨、配乐轨就在轨道区里上下滚。
 */
export const TIMELINE_PANEL_DEFAULT = TIMELINE_PANEL_MIN + TIMELINE_RULER_HEIGHT + TIMELINE_ROWS_TOP
  + TIMELINE_SEAM_ROW + TIMELINE_ROW_HEIGHT.video + TIMELINE_ROW_GAP + TIMELINE_ADD_ROW_HEIGHT + TIMELINE_TRACK_SCROLLBAR_RESERVE

export function clampTimelinePanelHeight(value: number): number {
  if (!Number.isFinite(value)) return TIMELINE_PANEL_DEFAULT
  return Math.max(TIMELINE_PANEL_MIN, Math.min(TIMELINE_PANEL_MAX, Math.round(value)))
}
