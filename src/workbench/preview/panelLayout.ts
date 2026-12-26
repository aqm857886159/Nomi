import { z } from 'zod'
import { EDITING_TIMELINE_HEIGHT } from '../../../electron/shared/agentCapabilities/layout'
import { ASSISTANT_WIDTH_MIN, ASSISTANT_WIDTH_MAX, normalizeAssistantWidth } from '../assistantWidthBounds'

// 剪辑页怎么摆：上面一排「片库 · 片子 · 右边那张卡」，下面时间轴铺满，四块卡之间隔一条缝。
// 右边那张卡只有一张：选中一镜是它的属性，什么都没选是和 Nomi 的对话。
//  · 它开没开、多宽跟这台机器走（agentFormStore），不进项目；
//  · 出属性还是出对话只看选中了什么，不另存；
//  · 这一刻谁让谁只在这个文件里算。
/** 随项目落盘的那一份：只有创作者在剪辑页里亲手定的。 */
export type EditingPanelLayout = {
  sourceWidth: number
  /** 创作、分镜、画布三页停靠时 Nomi 多宽。剪辑页不用它。 */
  assistantWidth: number
  timelineHeight: number
  visibility: { source: boolean }
}

/** 剪辑页能开能关的两块（时间轴和片子一直在）。 */
export type EditingPanelVisibility = { source: boolean; rightCard: boolean }

/** 此刻的整份：随项目存的 + 这台机器上的右卡（`rightCardWidth: null` = 没拖过）。 */
export type EditingLayoutNow = Omit<EditingPanelLayout, 'visibility'> & { visibility: EditingPanelVisibility; rightCardWidth: number | null }

export const EDITING_PANEL_DEFAULTS: EditingPanelLayout = {
  sourceWidth: 332,
  assistantWidth: 390,
  // 一段都没有时的高度；有了内容又没人拖过，就贴着内容，见 resolveEditingTimelineHeight。
  timelineHeight: 300,
  visibility: { source: true },
}

export type EditingPanelPreset = 'default' | 'focus' | 'result' | 'portrait'
type PresetLayout = Pick<EditingLayoutNow, 'sourceWidth' | 'timelineHeight' | 'visibility'>
const everything: PresetLayout = { sourceWidth: EDITING_PANEL_DEFAULTS.sourceWidth, timelineHeight: EDITING_PANEL_DEFAULTS.timelineHeight, visibility: { source: true, rightCard: true } }

/** 四种布局。专注 = 只留右边那张卡，看成片 = 两边都收，竖屏 = 把片库收窄、把高让给片子。 */
export const EDITING_PANEL_PRESETS: Record<EditingPanelPreset, PresetLayout> = {
  default: everything,
  focus: { ...everything, visibility: { source: false, rightCard: true } },
  result: { ...everything, visibility: { source: false, rightCard: false } },
  portrait: { ...everything, sourceWidth: 240, timelineHeight: 240 },
}

/** 此刻摆的正好是哪一种；哪种都不是 = custom。算出来的，不存。 */
export function editingLayoutPreset(layout: PresetLayout): EditingPanelPreset | 'custom' {
  const same = (preset: PresetLayout) => preset.sourceWidth === layout.sourceWidth && preset.timelineHeight === layout.timelineHeight
    && preset.visibility.source === layout.visibility.source && preset.visibility.rightCard === layout.visibility.rightCard
  return (Object.keys(EDITING_PANEL_PRESETS) as EditingPanelPreset[]).find((name) => same(EDITING_PANEL_PRESETS[name])) ?? 'custom'
}

/** 卡和卡之间的缝；片库和右卡的宽、时间轴的高都从缝里拖。 */
export const EDITING_CARD_GAP = 8

/**
 * 像素。react-resizable-panels v4 把数字当像素、把无单位字符串当百分比，所以这张表就是面板 props 本身。
 * preview：comfort = 两边都在时先保住的宽（没拖过的两边为它让），min = 任何时候都保住的宽，
 * floor = 窄到片库只剩一条、人又点开片库时，片子让到这里为止（最小窗 700：632 − 8 − 240 = 384）。
 */
export const EDITING_PANEL_BOUNDS = {
  source: { min: 240, max: 520 },
  rightCard: { min: ASSISTANT_WIDTH_MIN, max: ASSISTANT_WIDTH_MAX },
  assistant: { min: ASSISTANT_WIDTH_MIN, max: ASSISTANT_WIDTH_MAX },
  /** max 是存得下的上限（大屏也够拖）；屏上最多占这一列的一半，见 editingTimelineHeightMax。 */
  timeline: EDITING_TIMELINE_HEIGHT,
  preview: { comfort: 692, min: 480, floor: 384 },
  /** 上面那一排的高度下限，时间轴拖到多高都给画面留这么多。 */
  stage: { min: 260 },
} as const

/** 右边那张卡没拖过时的宽。 */
export const RIGHT_CARD_DEFAULT_WIDTH = 332

/** 片库收起后剩的那一条。 */
export const EDITING_PANEL_RAIL_WIDTH = 32

export type EditingPanelSizeKey = 'sourceWidth' | 'assistantWidth' | 'timelineHeight'

/** 上面那一排这一刻的样子。只派生、不存储：窗口多宽不是创作者改主意，宽回来自己放回。 */
export type EditingStageFrame = {
  source: { open: boolean; width: number }
  preview: number
  /** beside = 和片子并排；over = 盖在片子右边，片库、片子不动；away = 不在。 */
  rightCard: { place: 'beside' | 'over' | 'away'; width: number }
  /** 右卡放不放得下并排。放不下就自己收着，人点开才出来。 */
  rightCardFits: boolean
}

const clamp = (value: number, bounds: { min: number; max: number }) => Math.max(bounds.min, Math.min(bounds.max, Math.round(value)))

/**
 * 唯一的摆法。`rowWidth` = 上面那一排的总宽（含缝）。
 *  · 右卡并排：没拖过的先为片子的 692 让（右卡到 300，再片库到 240）；拖过的只在片子不到 480 时才让。
 *  · 放不下并排：右卡自己收着；人点开时，片库收成一条能并排就并排，再不够才盖在片子上。
 *  · 右卡不在：片库是它想要的宽，片子不到 480 才让，让到 240 还不够就收成一条，人点开片库时片子让到 384。
 */
export function resolveEditingStageFrame({ rowWidth, source, rightCard }: {
  rowWidth: number
  /** openedNow = 放不下时人刚点开的那一次。 */
  source: { open: boolean; width: number; openedNow: boolean }
  /** width = null：没拖过。 */
  rightCard: { shown: boolean; width: number | null }
}): EditingStageFrame {
  const { source: sourceBounds, rightCard: cardBounds, preview } = EDITING_PANEL_BOUNDS
  const row = Math.max(0, Math.round(rowWidth))
  const besideNeeds = (sourceWidth: number) => sourceWidth + preview.min + cardBounds.min + 2 * EDITING_CARD_GAP
  const rightCardFits = row >= besideNeeds(source.open ? sourceBounds.min : EDITING_PANEL_RAIL_WIDTH)
  const beside = rightCard.shown && (rightCardFits || row >= besideNeeds(EDITING_PANEL_RAIL_WIDTH))

  const width = {
    source: source.open && (rightCardFits || !beside) ? clamp(source.width, sourceBounds) : EDITING_PANEL_RAIL_WIDTH,
    card: clamp(rightCard.width ?? RIGHT_CARD_DEFAULT_WIDTH, cardBounds),
  }
  const previewWidth = () => row - width.source - EDITING_CARD_GAP - (beside ? width.card + EDITING_CARD_GAP : 0)
  const give = (side: 'source' | 'card', until: number) => {
    const least = side === 'card' ? cardBounds.min : Math.min(sourceBounds.min, width.source)
    width[side] = Math.max(least, width[side] - Math.max(0, until - previewWidth()))
  }
  if (beside) {
    if (rightCard.width === null) give('card', preview.comfort)
    if (width.source !== EDITING_PANEL_RAIL_WIDTH && !sourceWidthDragged(source.width)) give('source', preview.comfort)
    give('card', preview.min)
  }
  give('source', preview.min)
  if (!beside && previewWidth() < (source.openedNow ? preview.floor : preview.min)) width.source = EDITING_PANEL_RAIL_WIDTH

  return {
    source: { open: width.source !== EDITING_PANEL_RAIL_WIDTH, width: width.source },
    preview: previewWidth(),
    rightCard: rightCard.shown
      ? beside ? { place: 'beside', width: width.card } : { place: 'over', width: Math.min(rightCard.width ?? cardBounds.min, Math.max(cardBounds.min, Math.floor(row / 2))) }
      : { place: 'away', width: width.card },
    rightCardFits,
  }
}

/** 人拖右卡能拖到多宽：片库让到最窄，片子还留着 480。 */
export function rightCardWidthMax(rowWidth: number, sourceOpen: boolean): number {
  const others = (sourceOpen ? EDITING_PANEL_BOUNDS.source.min : EDITING_PANEL_RAIL_WIDTH) + EDITING_PANEL_BOUNDS.preview.min + 2 * EDITING_CARD_GAP
  return clamp(rowWidth - others, EDITING_PANEL_BOUNDS.rightCard)
}

/**
 * 人亲手拖完片库那条缝，要写回存档的东西；只在面板库说是人拖的那一次调用，窗口变窄、开关右卡都不经过这里。
 * 拖过最小宽就收起，从那一条拖开就打开，其余只记宽。
 */
export function editingSourceDragIntent(frame: EditingStageFrame, pixels: number): { open?: boolean; width?: number } {
  const open = pixels > EDITING_PANEL_RAIL_WIDTH + 0.5
  if (frame.source.open && !open) return { open: false }
  if (!frame.source.open && open) return { open: true, width: Math.round(pixels) }
  return open && Math.abs(pixels - frame.source.width) > 1 ? { width: Math.round(pixels) } : {}
}

/** 时间轴在这么高的一列里最多拖到多高：不过一半，也给画面留住它的最小高。 */
export function editingTimelineHeightMax(columnHeight: number): number {
  const column = Math.max(0, Math.round(columnHeight))
  return Math.max(EDITING_PANEL_BOUNDS.timeline.min, Math.min(EDITING_PANEL_BOUNDS.timeline.max, Math.floor(column / 2), column - EDITING_PANEL_BOUNDS.stage.min))
}

/** 没人拖过的数，就是某个预设给的那个。 */
const presetValues = (key: 'sourceWidth' | 'timelineHeight'): readonly number[] => Object.values(EDITING_PANEL_PRESETS).map((preset) => preset[key])
const PRESET_TIMELINE_HEIGHTS = presetValues('timelineHeight')
const PRESET_SOURCE_WIDTHS = presetValues('sourceWidth')
const sourceWidthDragged = (width: number) => !PRESET_SOURCE_WIDTHS.includes(width)

/**
 * 时间轴画多高：夹进这一列放得下的范围。只派生、不存储。
 * 没人拖过就贴着内容（`rowsHeight`，见 timelineHeightForRows；一段都没有是 0）；拖过就照拖的来，露不全的上下滚。
 */
export function resolveEditingTimelineHeight(columnHeight: number, timelineHeight: number, rowsHeight: number): number {
  const wanted = PRESET_TIMELINE_HEIGHTS.includes(timelineHeight) ? rowsHeight || timelineHeight : timelineHeight
  return Math.min(clamp(wanted, EDITING_PANEL_BOUNDS.timeline), editingTimelineHeightMax(columnHeight))
}

/** 以前的默认数。存着它就是没拖过，打开时换成现在的默认；拖过的数照旧。 */
const PREVIOUS_DEFAULTS = { sourceWidth: 300, timelineHeight: 260 } as const
export const restoredEditingLayout = (saved: EditingPanelLayout): EditingPanelLayout => ({
  ...saved,
  sourceWidth: saved.sourceWidth === PREVIOUS_DEFAULTS.sourceWidth ? EDITING_PANEL_DEFAULTS.sourceWidth : saved.sourceWidth,
  timelineHeight: saved.timelineHeight === PREVIOUS_DEFAULTS.timelineHeight ? EDITING_PANEL_DEFAULTS.timelineHeight : saved.timelineHeight,
})

export function clampEditingPanelLayout(layout: EditingPanelLayout): EditingPanelLayout {
  return {
    sourceWidth: clamp(layout.sourceWidth, EDITING_PANEL_BOUNDS.source),
    // 写入咽喉不读窗口：窗口大小只影响显示（Grid 让步，assistantDockColumns），存的宽只有人亲手拖才变
    // （方向检查 docs/engineering/direction-checks/2026-11-08-workbench-shell-width-writeback.md 选项 2a）。
    assistantWidth: normalizeAssistantWidth(layout.assistantWidth),
    timelineHeight: clamp(layout.timelineHeight, EDITING_PANEL_BOUNDS.timeline),
    visibility: { source: layout.visibility.source },
  }
}

/** 项目文件里的那份。只认这几格，老项目多出来的（属性栏宽、两个旧开关、预设名）读进来就去掉；不加必填的新格，缺一格会整份不要。 */
export const editingPanelLayoutSchema: z.ZodType<EditingPanelLayout> = z.object({
  sourceWidth: z.number().finite(), assistantWidth: z.number().finite(), timelineHeight: z.number().finite(),
  visibility: z.object({ source: z.boolean() }),
})
