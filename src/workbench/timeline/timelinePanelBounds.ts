import { captionRows } from './kernel/timelineCaptions'
import type { TimelineEdge, TimelineLanding } from './timelineLanding'
import { drawnRows, type TimelineState } from './timelineTypes'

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
/** 每种行多高。叠在上面的只留一条，一眼看得见盖在谁上面，不和主行抢地方。 */
export const TIMELINE_ROW_HEIGHT = { overlay: 26, main: 84, backdrop: 44, sound: 44, text: 24 } as const
/** 一段里名字条和波形各多高，剩下的归画面；没有画面的段波形就是剩下的全部。 */
export const TIMELINE_CLIP_LAYERS = {
  overlay: { head: 26, wave: 0, picture: false },
  main: { head: 20, wave: 20, picture: true },
  backdrop: { head: 20, wave: 0, picture: true },
  sound: { head: 18, wave: 26, picture: false },
} as const
/** 横向滚动条。 */
const TIMELINE_TRACK_SCROLLBAR_RESERVE = 6

/** 预览页那条除了各行之外占的高：两条顶边线、工具条、标尺、横向滚动条、底下的空。 */
const TIMELINE_PREVIEW_CHROME = 2 * TIMELINE_PANEL_BORDER_TOP + TIMELINE_TOOLBAR_ROW + TIMELINE_RULER_HEIGHT + TIMELINE_ROWS_TOP
  + TIMELINE_TRACK_SCROLLBAR_RESERVE + TIMELINE_PANEL_PADDING_BOTTOM

/** 松手会多出来的那一行多高：和它落下以后一样高，松手那一下谁都不挪。 */
export const newRowHeight = (edge: TimelineEdge): number => TIMELINE_ROW_HEIGHT[edge === 'sound' ? 'sound' : 'overlay']

type RowsShown = { timeline: Pick<TimelineState, 'tracks'>; timelineLanding?: TimelineLanding | null }
/** 画出来的行各占多高，算上行和行之间的空。手里拎着一段时，是按下那一刻的那几行，加上已经腾出来的新行。 */
const trackRowsHeight = ({ timeline, timelineLanding }: RowsShown): number =>
  [...drawnRows(timelineLanding?.before ?? timeline).map(({ role }) => TIMELINE_ROW_HEIGHT[role]), ...(timelineLanding?.rooms ?? []).map(newRowHeight)].reduce((sum, height) => sum + height + TIMELINE_ROW_GAP, 0)

/** 字幕行的第 row 层（0 在最下面）离这一行的底有多远；画 count 层一共多高，就是最上面那层再加它自己。 */
export const captionRowBottom = (row: number): number => row * (TIMELINE_ROW_HEIGHT.text + TIMELINE_ROW_GAP)
export const captionRowsHeight = (count: number): number => count > 0 ? captionRowBottom(count - 1) + TIMELINE_ROW_HEIGHT.text : 0

/** 预览页那条贴着内容要多高：有内容的轨加字幕，每一行都看得见、下面不空。一行都没有是 0，高度由空状态自己定。 */
export function timelineHeightForRows(timeline: Pick<TimelineState, 'tracks' | 'textClips'>, timelineLanding?: TimelineLanding | null, captionRowsHeld = 0): number {
  const captions = captionRowsHeight(Math.max(captionRows(timeline).count, captionRowsHeld))
  const rows = trackRowsHeight({ timeline, timelineLanding }) + (captions && captions + TIMELINE_ROW_GAP)
  return rows && rows - TIMELINE_ROW_GAP + TIMELINE_PREVIEW_CHROME
}

/**
 * 生成页那条多高：拖过照拖的来，没拖过和预览页一样贴着内容，每一行都看得见、下面不空。这一页不画字幕，不算它。
 * 一段都没有时按一行画面算：放进第一镜时面板不跳。
 */
export function generationTimelineHeight({ timelinePanelHeight, timeline, timelineLanding }: RowsShown & { timelinePanelHeight: number | null }): number {
  const rows = (trackRowsHeight({ timeline, timelineLanding }) || TIMELINE_ROW_HEIGHT.main + TIMELINE_ROW_GAP) - TIMELINE_ROW_GAP
  return timelinePanelHeight ?? Math.min(TIMELINE_PANEL_MAX, TIMELINE_PANEL_MIN + TIMELINE_RULER_HEIGHT + TIMELINE_ROWS_TOP + rows + TIMELINE_TRACK_SCROLLBAR_RESERVE)
}

/** 拖到的高度收在上下限里。null 是没拖过；算不出来的数也当没拖过。 */
export function clampTimelinePanelHeight(value: number | null): number | null {
  if (value === null || !Number.isFinite(value)) return null
  return Math.max(TIMELINE_PANEL_MIN, Math.min(TIMELINE_PANEL_MAX, Math.round(value)))
}
