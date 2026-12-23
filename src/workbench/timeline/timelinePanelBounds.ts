import { savedTrackType, type TimelineState } from './timelineTypes'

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
/** 面板底下留的空（TimelinePanel 的 pb-2）；工具条贴着面板的上左右三边，不另留。 */
const TIMELINE_PANEL_PADDING_BOTTOM = 8
/** 工具条那一行（TimelineToolbar 的 h-10，底线算在里面）。 */
const TIMELINE_TOOLBAR_ROW = 40

/**
 * 下限 = 「只剩头部工具条行」。2026-09-10 真机反馈「时间轴无法向下缩」：旧下限 140 里
 * 硬塞着一条轨道的高度，用户把把手拖到底也退不出画布空间。工具条改成参与布局的头部行后，
 * 这个数就能由「宿主顶缝 + 顶边线 + 头部行 + 面板内边距」派生，而不是拍一个 140（轨道区拿 0 高、自身可滚）。
 */
export const TIMELINE_PANEL_MIN =
  TIMELINE_HOST_TOP_PADDING + TIMELINE_PANEL_BORDER_TOP + TIMELINE_PANEL_PADDING_BOTTOM + TIMELINE_TOOLBAR_ROW
export const TIMELINE_PANEL_MAX = 300

/** 标尺高。 */
export const TIMELINE_RULER_HEIGHT = 24
/** 标尺下面、行和行之间的空。行距只留一道缝，几行的底看着是一整块。 */
const TIMELINE_ROWS_TOP = 4
const TIMELINE_ROW_GAP = 2
/** 每种轨一行多高。 */
export const TIMELINE_ROW_HEIGHT = { image: 44, video: 84, audio: 44, text: 24 } as const
/** 一段里名字条和波形各多高，剩下的归画面；没有画面的段波形就是剩下的全部。 */
export const TIMELINE_CLIP_LAYERS = {
  image: { head: 20, wave: 0, picture: true },
  video: { head: 20, wave: 20, picture: true },
  audio: { head: 18, wave: 26, picture: false },
} as const
/** 横向滚动条。 */
const TIMELINE_TRACK_SCROLLBAR_RESERVE = 6

/** 预览页那条除了各行之外占的高：两条顶边线、工具条、标尺、横向滚动条、底下的空。 */
const TIMELINE_PREVIEW_CHROME = 2 * TIMELINE_PANEL_BORDER_TOP + TIMELINE_TOOLBAR_ROW + TIMELINE_RULER_HEIGHT + TIMELINE_ROWS_TOP
  + TIMELINE_TRACK_SCROLLBAR_RESERVE + TIMELINE_PANEL_PADDING_BOTTOM

/** 预览页那条贴着内容要多高：有内容的轨加字幕，每一行都看得见、下面不空。一行都没有是 0，高度由空状态自己定。 */
export function timelineHeightForRows({ tracks, textClips }: Pick<TimelineState, 'tracks' | 'textClips'>): number {
  const rows: number[] = tracks.filter((track) => track.clips.length > 0).map((track) => TIMELINE_ROW_HEIGHT[savedTrackType(track)])
  if (textClips.length > 0) rows.push(TIMELINE_ROW_HEIGHT.text)
  return rows.length === 0 ? 0 : rows.reduce((sum, height) => sum + height + TIMELINE_ROW_GAP, TIMELINE_PREVIEW_CHROME - TIMELINE_ROW_GAP)
}

/**
 * 生成页展开时的默认高度 = 标尺、一行画面，再加一行图片或配乐，派生而不是拍一个数。
 * 图片排在画面上面：只留一行画面的高，有图片的片子一打开，画面就只露半截。更多的行在轨道区里上下滚。
 */
export const TIMELINE_PANEL_DEFAULT = TIMELINE_PANEL_MIN + TIMELINE_RULER_HEIGHT + TIMELINE_ROWS_TOP
  + TIMELINE_ROW_HEIGHT.image + TIMELINE_ROW_GAP + TIMELINE_ROW_HEIGHT.video + TIMELINE_TRACK_SCROLLBAR_RESERVE

export function clampTimelinePanelHeight(value: number): number {
  if (!Number.isFinite(value)) return TIMELINE_PANEL_DEFAULT
  return Math.max(TIMELINE_PANEL_MIN, Math.min(TIMELINE_PANEL_MAX, Math.round(value)))
}
