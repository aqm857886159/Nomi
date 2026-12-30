import { describe, expect, it } from 'vitest'
import { LAYOUT_READ_CAPABILITY, layoutPatchOf } from '../../../electron/shared/agentCapabilities/layout'
import { SHELL_GUTTER, SHELL_RAIL_WIDTH } from '../../ui/app-shell/shellGeometry'
import { useWorkbenchStore } from '../workbenchStore'
import { editingLayoutNow } from './editingPanelLayoutSlice'
import {
  EDITING_CARD_GAP,
  EDITING_PANEL_BOUNDS,
  EDITING_PANEL_DEFAULTS,
  EDITING_PANEL_PRESETS,
  editingLayoutPreset,
  editingPanelLayoutSchema,
  editingSourceDragIntent,
  resolveEditingStageFrame,
  resolveEditingTimelineHeight,
  restoredEditingLayout,
  rightCardWidthMax,
  type EditingStageFrame,
} from './panelLayout'
import { timelineHeightForRows } from '../timeline/timelinePanelBounds'

/** 主窗最小宽，和测试覆盖到的最宽显示器。 */
const MIN_WINDOW_WIDTH = 700
const MAX_WINDOW_WIDTH = 2560

/** 窗口宽 → 上面那一排的宽。外壳：左边图标列 60、右缝 8。 */
const rowOf = (window: number) => window - SHELL_RAIL_WIDTH - SHELL_GUTTER

type Side = { source?: number | false; card?: number | null | false; opened?: boolean }
const solve = (window: number, { source = EDITING_PANEL_DEFAULTS.sourceWidth, card = null, opened = false }: Side = {}) => resolveEditingStageFrame({
  rowWidth: rowOf(window),
  source: { open: source !== false, width: source === false ? EDITING_PANEL_DEFAULTS.sourceWidth : source, openedNow: opened },
  rightCard: { shown: card !== false, width: card === false ? null : card },
})
const row = (frame: EditingStageFrame) => [frame.source.open ? frame.source.width : 0, frame.preview, frame.rightCard.shown ? `beside ${frame.rightCard.width}` : 'away']

describe('上面那一排怎么摆：五档窗口', () => {
  it('1440：332 / 692 / 332', () => expect(row(solve(1440))).toEqual([332, 692, 'beside 332']))
  it('1200：片库、右卡让到最窄，片子 576', () => expect(row(solve(1200))).toEqual([240, 576, 'beside 300']))
  it('1000：右卡放不下，自己收着；点纸人，片库整个收起（0、无缝），右卡并排、片子 624', () => {
    expect(solve(1000, { card: false }).rightCardFits).toBe(false)
    expect(row(solve(1000, { card: false }))).toEqual([332, 592, 'away'])
    expect(row(solve(1000))).toEqual([0, 624, 'beside 300'])
  })
  it('850：片库让一点，片子守住 480；点开右卡，片库整个收起，剩下的 474 全是片子的', () => {
    expect(row(solve(850, { card: false }))).toEqual([294, 480, 'away'])
    expect(row(solve(850))).toEqual([0, 474, 'beside 300'])
  })
  it('700：片库自动收起为 0、无缝，片子拿走整排 632；点开右卡片子 324；点开片库片子让到 384', () => {
    expect(row(solve(700, { card: false }))).toEqual([0, 632, 'away'])
    expect(row(solve(700))).toEqual([0, 324, 'beside 300'])
    expect(row(solve(700, { card: false, opened: true }))).toEqual([240, 384, 'away'])
  })
  it('两边都收（看成片）：片库宽 0 且无缝，片子拿走整排（左边只剩外边距）', () => expect(row(solve(1440, { source: false, card: false }))).toEqual([0, 1372, 'away']))
  it('拖过的宽照旧：片库 400、右卡 420，片子放得下就一像素不让', () => {
    expect(row(solve(1600, { source: 400, card: 420 }))).toEqual([400, 1532 - 400 - 420 - 16, 'beside 420'])
  })
})

describe('上面那一排怎么摆：每一个窗口宽 × 开合 × 拖过的宽', () => {
  const sources = [false, 240, 332, 520] as const
  const cards = [false, null, 300, 420, 600] as const

  function problemsOf(window: number, side: Side, frame: EditingStageFrame): string[] {
    const problems: string[] = []
    const { source, rightCard, preview } = EDITING_PANEL_BOUNDS
    const beside = frame.rightCard.shown
    // 放不下时人点开了右卡：片库和右卡都让到头，片子拿剩下的全部。
    const allGiven = beside && !frame.rightCardFits && !frame.source.open && frame.rightCard.width === rightCard.min
    if (frame.source.open ? frame.source.width < source.min || frame.source.width > source.max : frame.source.width !== 0) problems.push(`片库宽 ${frame.source.width}`)
    if (side.source === false && frame.source.open) problems.push('替人打开了关掉的片库')
    if (side.source && frame.source.width > side.source) problems.push('片库被撑宽')
    if ((side.card === false) === beside) problems.push('右卡没照人的意思开合')
    if (beside && (frame.rightCard.width < rightCard.min || frame.rightCard.width > rightCard.max)) problems.push(`右卡宽 ${frame.rightCard.width}`)
    if ((frame.source.open ? frame.source.width + EDITING_CARD_GAP : 0) + frame.preview + (beside ? frame.rightCard.width + EDITING_CARD_GAP : 0) !== rowOf(window)) problems.push('加起来不等于整排')
    if (!allGiven && frame.preview < (side.opened ? preview.floor : preview.min)) problems.push(`片子只剩 ${frame.preview}`)
    return problems
  }

  it('每一种都铺满、片子不低于 480（刚点开片库那一下是 384，窄窗点开右卡时两边都让到头）、关着的不会自己打开', () => {
    const bad: string[] = []
    for (let window = MIN_WINDOW_WIDTH; window <= MAX_WINDOW_WIDTH; window += 1) for (const source of sources) for (const card of cards) for (const opened of [false, true]) {
      const side = { source, card, opened }
      const frame = solve(window, side)
      const problems = problemsOf(window, side, frame)
      if (problems.length && bad.length < 5) bad.push(JSON.stringify({ window, side, frame, problems }))
    }
    expect(bad).toEqual([])
  })

  it('窗口变宽，让出去的自己回来：片子、片库、右卡都只会变宽或不变', () => {
    for (const source of [332, 520]) for (const card of [null, 420]) {
      let previous = solve(1104, { source, card })
      for (let window = 1105; window <= MAX_WINDOW_WIDTH; window += 1) {
        const frame = solve(window, { source, card })
        if (previous.source.open) expect(frame.source.open, String(window)).toBe(true)
        expect(frame.preview, String(window)).toBeGreaterThanOrEqual(EDITING_PANEL_BOUNDS.preview.min)
        previous = frame
      }
      expect(row(previous)).toEqual([source, expect.any(Number), `beside ${card ?? 332}`])
    }
  })

  it('拖哪条缝只动它两边的：拖右卡片库不动，拖片库右卡不动；拖到头片子还有 480', () => {
    for (const window of [1200, 1320, 1440, 1920]) {
      const start = solve(window)
      for (let card = 300; card <= rightCardWidthMax(rowOf(window), start.source); card += 10) expect(row(solve(window, { card }))).toEqual([start.source.width, start.preview + start.rightCard.width - card, `beside ${card}`])
      for (let source = 241; source <= start.preview + start.source.width - 480; source += 10) if (source <= 520 && source !== 332) expect(row(solve(window, { source }))).toEqual([source, start.preview + start.source.width - source, `beside ${start.rightCard.width}`])
    }
    expect(rightCardWidthMax(rowOf(1000), { open: false, width: 0 })).toBe(rowOf(1000) - EDITING_PANEL_BOUNDS.preview.min - EDITING_CARD_GAP)
  })
})

describe('拖片库那条缝，写回什么', () => {
  const frame = solve(1440)
  it('拖过最窄 → 收起；收着的时候无缝可拖', () => {
    expect(editingSourceDragIntent(frame, 0)).toEqual({ open: false })
    expect(editingSourceDragIntent(solve(1440, { source: false }), 260.4)).toEqual({})
  })
  it('只改宽 → 记宽；没动（1px 以内的取整）→ 什么都不写', () => {
    expect(editingSourceDragIntent(frame, 360.6)).toEqual({ width: 361 })
    expect(editingSourceDragIntent(frame, 332.8)).toEqual({})
  })
})

describe('剪辑布局', () => {
  it('只有默认与专注；旧的两边都收和窄片库按自定义，位置不动', () => {
    expect(EDITING_PANEL_PRESETS.focus.visibility).toEqual({ source: false, rightCard: true })
    expect(Object.keys(EDITING_PANEL_PRESETS)).toEqual(['default', 'focus'])
    expect(editingLayoutPreset({ ...EDITING_PANEL_PRESETS.default, visibility: { source: false, rightCard: false } })).toBe('custom')
    expect(editingLayoutPreset({ ...EDITING_PANEL_PRESETS.default, sourceWidth: 240, timelineHeight: 240 })).toBe('custom')
    for (const [name, preset] of Object.entries(EDITING_PANEL_PRESETS)) expect(editingLayoutPreset(preset)).toBe(name)
    expect(editingLayoutPreset({ ...EDITING_PANEL_PRESETS.default, sourceWidth: 400 })).toBe('custom')
  })
})

describe('打开老项目', () => {
  // 0.25.1 存下的样子：属性栏的宽、两个旧开关、预设名都在。
  const saved = (patch: Record<string, unknown> = {}) => editingPanelLayoutSchema.parse({
    sourceWidth: 300, inspectorWidth: 240, assistantWidth: 390, timelineHeight: 260, preset: 'default', visibility: { source: true, inspector: true, assistant: false }, ...patch,
  })

  it('没拖过的换成新默认，拖过的一像素不动，关着的片库照旧关着', () => {
    expect(restoredEditingLayout(saved())).toEqual({ sourceWidth: 332, assistantWidth: 390, timelineHeight: 300, visibility: { source: true } })
    for (const sourceWidth of [292, 400]) expect(restoredEditingLayout(saved({ sourceWidth })).sourceWidth).toBe(sourceWidth)
    for (const timelineHeight of [240, 210, 355]) expect(restoredEditingLayout(saved({ timelineHeight })).timelineHeight).toBe(timelineHeight)
    expect(restoredEditingLayout(saved({ visibility: { source: false, inspector: true, assistant: true } })).visibility.source).toBe(false)
  })

  it('Agent 照第 1 版的写法来写布局也收：属性、对话哪一栏开着，都算右边那张卡开着；没说到的不动', () => {
    const first = { sourceWidth: 300, inspectorWidth: 240, assistantWidth: 390, timelineHeight: 260, preset: 'custom' as const }
    expect(layoutPatchOf({ ...first, visibility: { source: false, inspector: true, assistant: false } })).toEqual({ sourceWidth: 300, assistantWidth: 390, timelineHeight: 260, visibility: { source: false, rightCard: true } })
    expect(layoutPatchOf({ ...first, visibility: { source: true, inspector: false, assistant: false } }).visibility).toEqual({ source: true, rightCard: false })
    expect(layoutPatchOf({ sourceWidth: 260 })).toEqual({ sourceWidth: 260 })
  })
})

describe('时间轴高度 — 窗口变矮不改存下的高度', () => {
  const clips = (count: number) => Array.from({ length: count }, (_, index) => ({ id: `c${index}` }))
  /** 画面两段、配乐一段、图片一段、字幕一句：每种都有。 */
  const everyRow = {
    tracks: [{ id: 'imageTrack', type: 'visual', clips: clips(1) }, { id: 'videoTrack', type: 'visual', clips: clips(2) }, { id: 'audioTrack', type: 'audio', clips: clips(1) }],
    textClips: [{ id: 't' }],
  } as unknown as Parameters<typeof timelineHeightForRows>[0]
  const onlyVideo = { tracks: [everyRow.tracks[1]], textClips: [] }

  it('没人拖过就贴着内容：每一行都看得见，下面不空；一段都没有时是 300', () => {
    // 顶边线 2、工具条 40、标尺 24 + 4、滚动条 6、底下的空 8；行距 2。这里独立重算，不 import 那几个常量。
    const chrome = 2 + 40 + 24 + 4 + 6 + 8
    const drawn = (timeline: typeof everyRow, preset: { timelineHeight: number } = EDITING_PANEL_DEFAULTS) => resolveEditingTimelineHeight(848, preset.timelineHeight, timelineHeightForRows(timeline))
    expect(drawn(onlyVideo)).toBe(chrome + 84)
    expect(drawn(everyRow)).toBe(chrome + 24 + 44 + 84 + 44 + 3 * 2)
    expect(drawn(everyRow, { timelineHeight: 240 })).toBe(drawn(everyRow))
    expect(drawn({ tracks: [], textClips: [] })).toBe(300)
    // 窗口矮到放不下就停在一半，剩下的在轨道区里滚。
    expect(resolveEditingTimelineHeight(524, EDITING_PANEL_DEFAULTS.timelineHeight, timelineHeightForRows(everyRow))).toBe(262)
  })

  it('拖过就照拖的高度，行再多也不顶回去', () => {
    expect(resolveEditingTimelineHeight(880, 220, timelineHeightForRows(everyRow))).toBe(220)
  })

  it('最多占一半；窗口更矮时给画面留住 260，最低 140', () => {
    expect(resolveEditingTimelineHeight(848, 600, 0)).toBe(424)
    expect(resolveEditingTimelineHeight(480, 300, 0)).toBe(480 - EDITING_PANEL_BOUNDS.stage.min)
    expect(resolveEditingTimelineHeight(300, 300, 0)).toBe(EDITING_PANEL_BOUNDS.timeline.min)
    expect(resolveEditingTimelineHeight(2000, 10, 0)).toBe(EDITING_PANEL_BOUNDS.timeline.min)
  })

  it('大屏上拖到最高、拖到最矮以后，Agent 读布局都不报错', () => {
    for (const dragged of [99_999, 1]) {
      useWorkbenchStore.getState().syncEditingPanelSize({ timelineHeight: dragged })
      const layout = editingLayoutNow(useWorkbenchStore.getState())
      expect(LAYOUT_READ_CAPABILITY.outputSchema.parse({ operation: 'read_layout', ok: true, layout }).layout.timelineHeight).toBe(layout.timelineHeight)
    }
  })
})
