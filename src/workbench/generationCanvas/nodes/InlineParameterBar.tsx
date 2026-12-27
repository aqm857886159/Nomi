import { shouldReduceMotion } from '../../../design/motion'
import { useSavedModelChip } from './retiredModelChip'
import React, { type JSX } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { IconChevronDown } from '@tabler/icons-react'
import { cn } from '../../../utils/cn'
import { ICON_TIERS, NOMI_OVERLAY_Z_INDEX, NomiSelect, type NomiSelectOption } from '../../../design'
import type { ModelParameterControl } from '../../../config/modelCatalogMeta'
import type { ModelOption } from '../../../config/models'
import { isConfirmedEmptyCatalogStatus, type ModelCatalogStatus } from '../../../config/modelCatalogStatus'
import { type DynamicCatalogControl, type DynamicModelControl, controlDiffersFromDefault, parameterPlacement } from './controls/parameterControlModel'
import { resolveArchetypeForOption } from './nodeModelArchetype'
import { fallbackSummaryParts, summaryFitCandidates } from './composerHeadlineSummary'
import { nomiSelectTriggerText } from '../../../design/NomiSelect'
import { ComposerSendButton, COMPOSER_SEND_FRAME } from './ComposerSendButton'
import { COMPOSER_YIELD_NONE, ComposerBarYieldContext, composerBarLines, composerRuler as ruler, composerRulerOrder, composerYieldPick, modeCollapseDelta, modeHasIcon, sameComposerYieldStep, statusTagMeasure, type ComposerBarMeasure, type ComposerRulerSlots, type ComposerYieldStep } from './composerBarYield'
import { modelDisplayLabel, useDedupedModelSelect, type ModelVariantMenu } from '../../common/useDedupedModelSelect'
import { AdvancedSettingsIconButton, AdvancedSettingsSection } from './controls/AdvancedSettings'
import { NodePromptToolCluster } from './NodePromptToolCluster'
import { PANEL_W, useParameterPanelPlacement } from './parameterPanelPlacement'
import { ParameterOptionGroup, ParameterPanelGroup } from './controls/ParameterControlBody'
import { NODE_SCROLL_REGION_CLASS_NAME } from './nodeScrollRegionClassName'
import { CatalogStatusNote, ComposerFooterConnectButton, EmptyModelCatalogControl } from './InlineParameterBarParts'

function stripSendDisabledTarget(
  send: NonNullable<ComposerFooterSlots['send']>,
): React.ComponentProps<typeof ComposerSendButton> {
  const { disabledTarget, ...rest } = send
  void disabledTarget
  return rest
}

function revealInScrollParent(el: HTMLElement): void {
  let scroller: HTMLElement | null = el.parentElement
  while (scroller) {
    const overflowY = getComputedStyle(scroller).overflowY
    if ((overflowY === 'auto' || overflowY === 'scroll') && scroller.scrollHeight > scroller.clientHeight + 1) break
    scroller = scroller.parentElement
  }
  if (!scroller) return
  const box = el.getBoundingClientRect()
  const view = scroller.getBoundingClientRect()
  const viewTop = view.top + scroller.clientTop
  const viewBottom = viewTop + scroller.clientHeight
  if (box.bottom <= viewBottom + 0.5 && box.top >= viewTop - 0.5) return
  const delta = box.height > scroller.clientHeight ? box.top - viewTop : box.bottom > viewBottom ? box.bottom - viewBottom : box.top - viewTop
  const reduce = shouldReduceMotion()
  scroller.scrollBy({ top: delta, behavior: reduce ? 'auto' : 'smooth' })
}

type InlineParameterBarProps = {
  modelOptions: readonly ModelOption[]
  /** Batch surfaces can provide the shared model picker beside this bar. */
  hideModel?: boolean
  /** 必填 `status`：编译期禁止省略状态，避免冷启动未知或失败态被静默当成「没有模型」（Proposal #8）。 */
  modelCatalogStatus: { status: ModelCatalogStatus; message: string }
  renderedControls: DynamicModelControl[]
  selectedModelOption: ModelOption | null
  archetype: ReturnType<typeof resolveArchetypeForOption> // kept for prop compat, no longer used in render
  meta: Record<string, unknown>
  onModelChange: (value: string, vendor?: string) => void
  onCatalogControlChange: (control: DynamicCatalogControl, value: string) => void
  onParameterControlChange: (control: ModelParameterControl, value: string) => void
  /** 变体（型号）小下拉：和模型芯片并排在底栏（用户拍板）。无变体的模型传空数组 → 不显示。 */
  /** 这一处存得了变体就声明它：模型菜单里每个变体是自己的一行（没有单独的「变体」格）。不声明 = 每个模型一行。 */
  variantMenu?: ModelVariantMenu
  /**
   * 摘要 pill 文案覆盖。
   * 默认 pill 显示各参数**当前值**串接（`16:9 · 2k`）——这对档案模型可读：你一眼认得出比例和清晰度。
   * 但 ComfyUI 导入工作流的参数是**任意**的，值串出来是 `15 · 24`（采样步数和帧率），
   * 没人看得出那是自己导入时勾的东西
   * （群反馈 2026-08-20 G2#433「勾了功能画布里没对应按钮」——其实渲染了，只是这颗 pill 没说）。
   * 传了就用它当 pill 文案；点开的参数面板内容不受影响。
   * 2026-08-20 用户拍板，是 2026-07-17「摘要 pill」拍板形态内的一处窄例外。
  */
  summaryOverride?: string
  /**
   * 放不下就整颗换行、一个字都不截（分镜行最窄一档，E1a 的 320）：模型钮和摘要钮不设最大宽度，横排里是同一条可换行的 flex 行的成员。
   * 不传 = 原样（画布一行、贴文字宽最宽 240）。
   */
  wrap?: boolean
  /**
   * 摘要的每个整值和退让顺序（画布节点、分镜行都传，见 composerHeadlineParts）：放不下时按 dropRank 从小到大
   * 整值地退（比例 → 有声 → 清晰度 → 时长，边界样张 K4），一个值不截半截；它排在让法顺序的第 ③ 步（composerBarYield.ts）。
   * 不传 = 面板里各参数的当前值，从后往前整值地退。
   */
  summaryParts?: readonly { text: string; dropRank: number }[]
  /**
   * 摘要格最前面的图标（图层分离那一格的叠层图标，板 2026-11-26-layer-split · layers.composer-cell）。
   * 有它，让法在摘要整值退完之后再多一档「只剩图标」（裁定 C-E5），悬停 / 读屏给全文。不传 = 原样。
   */
  summaryIcon?: React.ReactNode
  /**
   * 没有面板可开时（层数写死的模型：一个可调参数都没有），摘要照样摆成一格、不带 ▾、点不开（layers.pro-fixed）。
   * 不传 = 原样（没有面板就不出这一格）。
   */
  summaryStatic?: boolean
  summaryBoardAnchor?: string
  /** 宿主给面板里某一项下面挂一句（按控件 key）：如图层分离层数多时的花钱提醒，只提醒不拦。 */
  controlNotices?: Readonly<Record<string, React.ReactNode>>
  /**
   * 视频节点底栏的「方式」一格（模型 → 变体 → 方式 → 参数）：下拉，和模型菜单同一个浮层组件、同一个方向。
   * 只在模型有两种以上方式时传；画布节点用它，不再往参数面板里传 modeChoices。
   */
  modeMenu?: { value: string; options: NomiSelectOption[]; heading: string; ariaLabel: string; onChange: (id: string) => void }
  /** Optional generation-mode group shown at the top of the shared panel (storyboard rows only). */
  modeChoices?: readonly { id: string; label: string; limitTip?: string }[]
  activeModeId?: string
  modeLabel?: string
  onModeSelect?: (id: string) => void
  /**
   * 模型下拉最前面的一项（值为空串，选它 = `onModelChange('')`）：
   * 分镜行传「默认模型」；画布节点传「自动 · 实际模型名」（AutoModel node.picker-auto-option）。
   */
  leadingModelOption?: {
    label: string
    description?: string
    icon?: NomiSelectOption['icon']
    dividerAfter?: boolean
    boardAnchor?: string
    /** 为真时该选项在模型胶囊上绝不截断；窄底栏放不下时让参数胶囊自动换到下一行（AutoModel boundarySheet）。 */
    neverTruncate?: boolean
  }
  /** 节点当前处于「自动 · 实际模型名」状态：触发器选中首项、底层参数仍读 `selectedModelOption`。 */
  forceLeadingModelSelected?: boolean
  /** 已存的不可选模型在菜单里置灰，只有下架表登记过的显示「已下线」。 */
  savedModel?: { vendorKey: string | null | undefined; modelKey: string | null | undefined; modelAuto?: boolean } | undefined
  /** 模型菜单最上面的一句（只列得出一部分模型时说清为什么，如「改一块」）。不传 = 没有这一行。 */
  modelMenuHeading?: string
  /** 模型触发胶囊上的拍板图锚点（如 `node.model-chip-auto`）。 */
  modelChipBoardAnchor?: string
  modelGroupLabels?: Record<'image' | 'video', string> | undefined
  /**
   * 面板最底下的一小段说明（分镜批量 / 多选：「哪些参数为什么没出现」）。画布节点不传。
   * 传了它，即使一个可调参数都没有，触发器也照样出现——点开才读得到「为什么没有」。
   */
  panelFooter?: React.ReactNode
  /**
   * 生成底栏（画布节点、画布列表详情、分镜行、分镜参考卡四处同一份，2026-11-14 用户「一套设计都复用」）。
   * 传了它，这个组件画整条底栏：`[模型][方式][参数] …… [提示词工具][高级设置] [数量] [走]`，
   * 「高级设置」那五类不进参数面板、在底栏下面原地展开。不传（分镜批量这类只要参数格的地方）= 只有参数格，全部参数都在面板里。
   */
  footer?: ComposerFooterSlots
}

/** 下架模型那一行的下拉值：不能是空串（空串 = 「自动」那一项），也不会和任何目录行的值撞上。 */
const SAVED_MODEL_VALUE = '__nomi-saved-model__'

export type ComposerFooterSlots = {
  /** 右边那排小图标（提示词预设 / 翻译 / 优化）；高级设置那颗排在它们后面。 */
  tools?: React.ReactNode
  /** 数量这类紧挨「走」钮左边的东西。 */
  trailing?: React.ReactNode
  /** 最右的生成钮只交数据，唯一实例由底栏画。状态标签放 trailing。 */
  send?: React.ComponentProps<typeof ComposerSendButton> & {
    /** 禁用原因为模型不可用时指到左侧模型钮：悬停高亮、点击聚焦模型钮，模型钮本身也挂上这句原因。 */
    disabledTarget?: 'model'
  }
  /** 未连模型时最右「连接模型」主按钮的悬停说明（O1a-canvas entry.composer-connect）。 */
  connectTooltip?: string
  /** 只放流式布局放不下就整颗换行（分镜行最窄一档）；画布一行不换。 */
  wrap?: boolean
  /** 宿主的走查锚点（`data-storyboard-composer-bar` 等）。 */
  attrs?: Readonly<Record<`data-${string}`, string>>
  /** 宿主给的外边距（画布卡里贴底、分镜框里留内边距）。只许间距，不许改排法。 */
  className?: string
  /** 高级设置那段展开后的高度（画布卡有高度上限，要让出这么多）。 */
  onAdvancedHeightChange?: (height: number) => void
  /** 提示词工具那组的名字（读屏）。 */
  toolsLabel?: string
}

// section="parameters"：底栏 = 模型芯片 + 变体 + **摘要 pill**：  [模型 ▾] [变体 ▾] [16:9 · 5s ▾]
//   一颗摘要 pill 报当前配置，点开是**统一参数面板**：每个参数一组「小标题 + 分段选择器」，
//   点即改、面板不关（可连改多项），比例那组每项带一个比例小图形。
//   2026-07-17 用户拍板（样张 docs/design/mockups/node-param-panel.html）。
//   2026-09-11 02:10 曾被逐参数 chip 换掉，同日 04:30 用户纠正：**节点退回原样**。逐参数 chip 那种摆法只给过
//   付费确认卡；D2（用户 2026-10-23 拍板）付费卡上不再有参数控件，那种摆法随旧卡一起删了。
// 「生成方式」（文生/图生 tab）在画布上仍住 composer 顶部，不进面板（2026-07-17 用户拍板第 2 点）。

export default function InlineParameterBar({
  modelOptions, hideModel = false, modelCatalogStatus, renderedControls, selectedModelOption, meta,
  onModelChange, onCatalogControlChange, onParameterControlChange, variantMenu,
  summaryOverride, wrap = false, summaryParts, summaryIcon, summaryStatic = false, summaryBoardAnchor,
  controlNotices, modeMenu, modeChoices, activeModeId = '', modeLabel, onModeSelect,
  leadingModelOption, forceLeadingModelSelected = false, savedModel, modelMenuHeading, modelChipBoardAnchor, modelGroupLabels,
  panelFooter, footer,
}: InlineParameterBarProps): JSX.Element {
  const { t } = useTranslation()
  // 去重选择 view-model（hook 必须在任何早返回前调用）。
  const modelSelect = useDedupedModelSelect(
    modelOptions, selectedModelOption?.value || '', onModelChange, selectedModelOption?.vendor, modelGroupLabels, variantMenu,
  )

  // 已存模型的名字只从目录行取（useSavedModelChip）：调用方只交身份，传不进自己的显示名。
  const unavailableModel = useSavedModelChip({
    selectedOption: selectedModelOption, vendorKey: savedModel?.vendorKey, modelKey: savedModel?.modelKey,
    modelAuto: savedModel?.modelAuto, candidateCount: modelOptions.length,
  })
  const noUsableModels = modelOptions.length === 0
  const emptyCatalog = noUsableModels && !unavailableModel
  const modelSelectValue = unavailableModel ? SAVED_MODEL_VALUE : forceLeadingModelSelected && leadingModelOption ? '' : modelSelect.modelValue
  const neverTruncateModel = Boolean(leadingModelOption?.neverTruncate && modelSelectValue === '')
  const retiredLabel = t('generationCommon.parameters.retired')
  const mergedModelOptions = React.useMemo(() => {
    const base = leadingModelOption ? [{ value: '', ...leadingModelOption }, ...modelSelect.modelOptions] : modelSelect.modelOptions
    if (!unavailableModel) return base
    const unavailableLabel = modelDisplayLabel({ label: unavailableModel.label })
    const savedRow: NomiSelectOption = {
      value: SAVED_MODEL_VALUE, label: unavailableLabel, icon: unavailableModel.icon, disabled: true, dividerAfter: true,
      ...(unavailableModel.retired ? { trailing: retiredLabel, trailingTone: 'danger' as const, boardAnchor: 'retired.node-model-row' } : {}),
    }
    return [savedRow, ...base]
  }, [leadingModelOption, modelSelect.modelOptions, unavailableModel, retiredLabel])
  const panelControls = footer ? renderedControls.filter((control) => parameterPlacement(control) === 'panel') : renderedControls
  const advancedControls = footer ? renderedControls.filter((control) => parameterPlacement(control) === 'advanced') : []
  const advancedChanged = advancedControls.some((control) => controlDiffersFromDefault(control, meta))
  // 开着还是收着不记：每次点开节点都是收着的（便签「没放上去的」）。
  const [advancedOpen, setAdvancedOpen] = React.useState(false)
  const advancedRef = React.useRef<HTMLDivElement | null>(null)
  const onAdvancedHeightChange = footer?.onAdvancedHeightChange
  const showAdvanced = advancedOpen && advancedControls.length > 0
  React.useLayoutEffect(() => {
    if (!onAdvancedHeightChange) return
    const section = advancedRef.current
    if (!showAdvanced || !section) { onAdvancedHeightChange(0); return }
    const report = (): void => onAdvancedHeightChange(Math.ceil(section.getBoundingClientRect().height + parseFloat(getComputedStyle(section).marginTop || '0')))
    report()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(report)
    observer.observe(section)
    return () => { observer.disconnect(); onAdvancedHeightChange(0) }
  }, [showAdvanced, onAdvancedHeightChange])
  // 点开高级设置那一下：展开的那段下沿在可滚容器的可视区外，就把它滚进来（最近对齐，不跳到顶；
  // 系统开了减弱动效不带动画）。2026-11-14 验收条件 1、4：最小窗列表详情里展开段在屏幕下面，以为没反应。
  // 只滚 overflow 是 auto / scroll 的容器（画布卡是 overflow-hidden，不碰；画布本身不许被程序滚动）。
  const advancedJustOpened = React.useRef(false)
  React.useLayoutEffect(() => {
    if (!showAdvanced || !advancedJustOpened.current) return
    advancedJustOpened.current = false
    const section = advancedRef.current
    if (section) revealInScrollParent(section)
  }, [showAdvanced])

  // 摘要的每个整值：拍板过的那几个值（画布 / 分镜传 summaryParts）> 宿主给的整句 > 面板里各参数的当前值。
  const autoLabel = t('generationCommon.parameters.auto')
  const parts = summaryParts?.length
    ? summaryParts
    : summaryOverride
      ? [{ text: summaryOverride, dropRank: 0 }]
      : fallbackSummaryParts(panelControls, meta, autoLabel)
  const fullSummaryText = parts.map((part) => part.text).join(' · ')

  // ── 底栏挤的时候谁留下（composerBarYield.ts 的重要性清单，四处同一条）：只在这里量一次，经 context 发给生成钮。 ──
  // 候选宽由原件加减纯文字与外框推得；关闭的影子根不承载控件身份。
  // 摘要格带图标时，整值退完还能再退一档：只剩图标（空串 = 只画图标，悬停 / 读屏给全文）。
  // 宿主每次渲染都能给出新的数组和回调。只有实际要量的文字或控件变化才重建尺子。
  const partsKey = parts.map((part) => `${part.dropRank}\u0000${part.text}`).join('\u0001')
  const hasFooter = Boolean(footer)
  const hasSummaryIcon = Boolean(summaryIcon)
  const fitCandidates = React.useMemo(() => {
    if (!hasFooter || !partsKey) return null
    const parsed = partsKey.split('\u0001').map((row) => {
      const idx = row.indexOf('\u0000')
      return { dropRank: Number(row.slice(0, idx)), text: row.slice(idx + 1) }
    })
    return [...summaryFitCandidates(parsed), ...(hasSummaryIcon ? [''] : [])]
  }, [hasFooter, hasSummaryIcon, partsKey])
  const emptySummaryText = summaryIcon ? '' : t('generationCommon.parameters.parameters')
  const modeCollapsible = modeHasIcon(modeMenu?.options, modeMenu?.value)
  const summaryCandidates = fitCandidates?.length ?? 1
  // 有底栏就走同一条路径（四个宿主、分镜行各档宽度一样）：一行放不下整组折行，模型名不截（composerBarYield.ts ①）。
  const yielding = Boolean(footer && !emptyCatalog)
  const selectedMode = modeMenu?.options.find(option => option.value === modeMenu.value)
  const modeText = modeMenu ? nomiSelectTriggerText(selectedMode, modeMenu.value, t('common.select')) : null
  const modeGlyph = Boolean(selectedMode?.glyph)
  const sendText = footer?.send?.label ? footer.send.busy ? t('storyboardEditor.frame.generating') : footer.send.label : null
  const sendCollapsible = sendText !== null
  const hasProvider = modelSelect.providerOptions.length > 1
  const hasPanel = panelControls.length > 0 || hasProvider || Boolean(modeChoices?.length && onModeSelect) || Boolean(panelFooter)
  // 没有面板可开、宿主要求照样摆一格（层数写死的模型）：静态格，样子同摘要 pill、没有 ▾、不可点。
  const staticSummary = !hasPanel && summaryStatic && parts.length > 0
  const showSummary = hasPanel || staticSummary
  const footerRowRef = React.useRef<HTMLDivElement | null>(null)
  const footerTailRef = React.useRef<HTMLDivElement | null>(null)
  const rulerRef = React.useRef<HTMLDivElement | null>(null)
  const rulerRoot = React.useRef<ShadowRoot | null>(null)
  const [fitStep, setFitStep] = React.useState<ComposerYieldStep>(COMPOSER_YIELD_NONE)
  // 清单里没有的件（这只底栏的钮没字、方式没图标、摘要档数变少）不算让。
  const yieldStep: ComposerYieldStep = yielding ? {
    sendIconOnly: sendCollapsible && fitStep.sendIconOnly,
    modeIconOnly: modeCollapsible && fitStep.modeIconOnly,
    statusIconOnly: fitStep.statusIconOnly,
    summaryIndex: Math.min(fitStep.summaryIndex, summaryCandidates - 1),
    wrapped: fitStep.wrapped,
  } : COMPOSER_YIELD_NONE
  const summaryTextRef = React.useRef<HTMLSpanElement | null>(null)
  React.useLayoutEffect(() => {
    const row = footerRowRef.current
    const tail = footerTailRef.current
    const host = rulerRef.current
    if (!yielding || !row || !tail || !host) return
    const identity = row.querySelector<HTMLElement>('[data-yield-item]')
    const summary = showSummary ? tail.querySelector<HTMLElement>('[data-parameter-summary]') : null
    if (!identity) return
    const trigger = (index: number) => identity.querySelectorAll<HTMLElement>('button[aria-haspopup="listbox"]')[index]
    const model = hideModel ? null : trigger(0)
    if (rulerRoot.current?.host !== host) rulerRoot.current = host.attachShadow({ mode: 'closed' })
    const root = rulerRoot.current
    const textWeight = getComputedStyle(summary ?? identity).fontWeight
    const modelTextEl = model?.querySelector<HTMLElement>('[data-nomi-select-text]') ?? null
    const slots: ComposerRulerSlots<HTMLSpanElement> = {
      summaries: (fitCandidates ?? ['']).map(text => ruler(text || emptySummaryText, textWeight)),
      mode: ruler(modeText ?? '', textWeight),
      send: ruler(sendText ?? '', 'inherit'),
      // 模型名自然宽也进尺子（和别的文字同一把尺）：不再读 scrollWidth / clientWidth 两个取整数，
      // 否则「在省略」与「不在省略」两态量出的全宽差 0.5px，刚好卡在边界时让位步在两态间来回翻（死循环）。
      model: ruler(modelTextEl?.textContent ?? '', modelTextEl ? getComputedStyle(modelTextEl).fontWeight : 'inherit'),
    }
    const rulerSpans = composerRulerOrder(slots)
    root.replaceChildren(...rulerSpans)
    const summarySlot = tail.querySelector<HTMLElement>(':scope > [data-parameter-summary-slot]')
    let send: HTMLElement | null = null
    let fixed: HTMLElement[] = []
    const fit = (): void => {
      const style = getComputedStyle(row)
      const available = parseFloat(style.width)
      const scale = row.getBoundingClientRect().width / available
      if (!scale) return
      const width = (el: Element | null | undefined): number => el ? el.getBoundingClientRect().width / scale : 0
      // 排版占的宽 = 画出来的宽 + 左右外边距（约价胶囊 `-mr-0.5` 往右探出 2px，不占行宽）。
      const occupied = (el: Element | null | undefined): number => {
        if (!el) return 0
        const style = getComputedStyle(el)
        return width(el) + (parseFloat(style.marginLeft) || 0) + (parseFloat(style.marginRight) || 0)
      }
      const gap = (el: Element): number => parseFloat(getComputedStyle(el).columnGap) || 0
      // 身份自然宽 = 外框 + 尺子上的模型名：名字在格内折没折行，活宽都会变，不能拿来判（否则两态来回翻）。
      const modelHidden = modelTextEl ? width(slots.model) - width(modelTextEl) : 0
      // NomiSelect 切到图标时会套 Tooltip 并重建按钮。观察稳定的身份组，每次只量当前按钮。
      const mode = modeText !== null ? trigger(hideModel ? 0 : 1) : null
      const modeDelta = mode ? modeCollapseDelta(width(slots.mode), gap(mode), { glyph: modeGlyph }) : 0
      // 外框只扣实画的字，候选只用尺子。否则两处字宽的差随档位变化，临界宽度会逐帧折行又展开。
      const modeLabel = mode?.querySelector('[data-nomi-select-text]')
      const modeHidden = modeLabel ? width(slots.mode) - width(modeLabel) : modeDelta
      const fullIdentity = width(identity) + modelHidden + modeHidden
      const summaryFrame = summary ? width(summary) - width(summaryTextRef.current) : 0
      const { tag: statusTag, collapsible: statusCollapsible, width: statusWidth } = statusTagMeasure(tail)
      const tailItems = (summarySlot ? 1 : 0) + fixed.length + (send ? 1 : 0)
      const extra = fixed.filter(el => el !== statusTag).reduce((sum, el) => sum + occupied(el), 0) + gap(tail) * Math.max(0, tailItems - 1)
      const measure: ComposerBarMeasure = {
        identity: fullIdentity,
        modeDelta,
        summary: summary ? { frame: summaryFrame, candidates: slots.summaries.map(width) } : null,
        send: sendText !== null ? { label: width(slots.send) } : { occupied: occupied(send) },
        fixed: extra,
        rowGap: gap(row),
        status: statusWidth,
      }
      const next = composerYieldPick({
        sendCollapsible: sendText !== null,
        modeCollapsible,
        statusCollapsible,
        summaryCandidates: slots.summaries.length,
        lines: (step) => composerBarLines(measure, step, COMPOSER_SEND_FRAME),
        available,
      })
      setFitStep((previous) => (sameComposerYieldStep(previous, next) ? previous : next))
    }
    let frame: number | null = null
    const schedule = () => {
      if (frame !== null) return
      frame = requestAnimationFrame(() => {
        frame = null
        fit()
      })
    }
    const observer = new ResizeObserver(schedule)
    for (const el of [row, identity, model, summary, ...rulerSpans]) if (el) observer.observe(el)
    // 数量、状态和约价可以独立挂卸。只更新尾部的观察目标，不因宿主重渲染重挂整条。
    const observeTail = () => {
      const nextSend = tail.querySelector<HTMLElement>('[data-send-cost-group]') ?? tail.querySelector<HTMLElement>('[data-bar-segment="generate"]')
      const nextFixed = Array.from(tail.children).filter((el): el is HTMLElement => el instanceof HTMLElement
        && el !== summarySlot && !el.hasAttribute('data-yield-action'))
      const previous = [...fixed, send]
      const next = [...nextFixed, nextSend]
      for (const el of previous) if (el && !next.includes(el)) observer.unobserve(el)
      for (const el of next) if (el && !previous.includes(el)) observer.observe(el)
      send = nextSend
      fixed = nextFixed
    }
    observeTail()
    fit()
    const changes = new MutationObserver(records => {
      if (records.some(record => record.type === 'childList' || record.attributeName === 'data-send-cost-group')) observeTail()
      if (modelTextEl && slots.model.textContent !== modelTextEl.textContent) slots.model.textContent = modelTextEl.textContent
      schedule()
    })
    changes.observe(tail, { childList: true, subtree: true, attributeFilter: ['data-send-cost-group', 'data-yield-text-width'] })
    if (modelTextEl) changes.observe(modelTextEl, { childList: true, characterData: true, subtree: true })
    return () => {
      changes.disconnect()
      observer.disconnect()
      if (frame !== null) cancelAnimationFrame(frame)
    }
  }, [yielding, hideModel, modelCatalogStatus.status, modeText, modeGlyph, modeCollapsible, sendText,
    showSummary, staticSummary, fitCandidates, emptySummaryText])
  const summaryText = fitCandidates ? fitCandidates[Math.min(yieldStep.summaryIndex, fitCandidates.length - 1)] ?? fullSummaryText : fullSummaryText
  const yieldContext = React.useMemo(() => ({ sendIconOnly: yieldStep.sendIconOnly, statusIconOnly: yieldStep.statusIconOnly }), [yieldStep.sendIconOnly, yieldStep.statusIconOnly])

  // ── 参数浮层：静止定位（打开定位一次，绝不跟随），见 useParameterPanelPlacement。 ──
  const { panelOpen, panelInit, triggerRef, panelRef, openPanel, closePanel } = useParameterPanelPlacement()

  const controlWiring = { meta, onCatalogControlChange, onParameterControlChange }
  const showFooterConnect = noUsableModels && isConfirmedEmptyCatalogStatus(modelCatalogStatus.status) && Boolean(footer?.send)
  const sendConfig = footer?.send
  const sendDisabled = Boolean(
    sendConfig?.disabled
    || (noUsableModels && (
      modelCatalogStatus.status === 'loading'
      || modelCatalogStatus.status === 'api_unreachable'
      || modelCatalogStatus.status === 'incomplete'
    )),
  )
  const pointsToModel = Boolean(sendDisabled && !sendConfig?.busy && sendConfig?.disabledTarget === 'model')
  const [modelPointed, setModelPointed] = React.useState(false)
  const highlightModel = pointsToModel && modelPointed
  const modelButtonTitle = pointsToModel ? sendConfig?.title : undefined
  const focusModelButton = React.useCallback(() => {
    const trigger = footerRowRef.current?.querySelector<HTMLButtonElement>('[data-bar-segment="model-params"] button')
    if (!trigger) return
    trigger.focus({ preventScroll: true })
    setModelPointed(true)
  }, [])

  /**
   * 有底栏就把参数格放进整条底栏（四处同一份排法）；没有就只交参数格。
   * 排法（composerBarYield.ts ①）：行永远 flex-wrap；身份一组、后半组（摘要、提示词工具与高级设置、状态小标、生成钮）一组，
   * 两组都不超过整条宽、组内放不下就在组内折。一行放得下时后半组吃满剩下的宽、摘要靠左；放不下时后半组整组掉到下一行靠右，
   * 生成钮永远在最后一行最右。量具只挑好看的样子，量错了最多多折一行，不截字、不叠压。
   */
  const wrapFooter = (params: JSX.Element, summarySlot: JSX.Element | null = null): JSX.Element => {
    if (!footer) return params
    const hasAdvanced = advancedControls.length > 0
    const actions = (
      <>
        {footer.tools || hasAdvanced ? (
          <NodePromptToolCluster ariaLabel={footer.toolsLabel ?? t('generationCommon.composerBarV1.promptTools')}>
            {footer.tools}
            {hasAdvanced ? (
              <AdvancedSettingsIconButton open={showAdvanced} changed={advancedChanged} onToggle={() => { advancedJustOpened.current = !advancedOpen; setAdvancedOpen(!advancedOpen) }} />
            ) : null}
          </NodePromptToolCluster>
        ) : null}
        <ComposerBarYieldContext.Provider value={yieldContext}>{footer.trailing}</ComposerBarYieldContext.Provider>
        <span data-yield-action className="contents">
          {showFooterConnect ? (
            <ComposerFooterConnectButton connectTooltip={footer.connectTooltip} />
          ) : (
            <ComposerBarYieldContext.Provider value={yieldContext}>
              {sendConfig ? (
                <ComposerSendButton
                  {...stripSendDisabledTarget(sendConfig)}
                  disabled={sendDisabled}
                  onDisabledHoverChange={pointsToModel ? setModelPointed : sendConfig.onDisabledHoverChange}
                  onDisabledClick={pointsToModel ? focusModelButton : sendConfig.onDisabledClick}
                />
              ) : null}
            </ComposerBarYieldContext.Provider>
          )}
        </span>
      </>
    )
    return (
      <div className={cn('flex w-full min-w-0 shrink-0 flex-col', footer.className)} {...footer.attrs}>
        {yielding ? (
          <div ref={footerRowRef} data-node-composer-footer data-node-composer-footer-wrapped={yieldStep.wrapped ? 'true' : undefined} className="flex w-full min-w-0 flex-wrap items-center gap-1.5">
            <div data-bar-segment="model-params" data-model-pointed={highlightModel ? 'true' : undefined} className="flex min-w-0 max-w-full items-center">{params}</div>
            <div ref={footerTailRef} data-bar-tail="" className="flex min-w-0 max-w-full grow flex-wrap items-center justify-end gap-2">
              {summarySlot}
              {actions}
            </div>
          </div>
        ) : (
          <div ref={footerRowRef} data-node-composer-footer className={cn('flex w-full min-w-0 items-center gap-2', footer.wrap ? 'flex-wrap' : 'flex-nowrap')}>
            <div data-bar-segment="model-params" data-model-pointed={highlightModel ? 'true' : undefined} className="flex min-w-0 flex-1 items-center">{params}</div>
            {actions}
          </div>
        )}
        {yielding ? <div ref={rulerRef} aria-hidden="true" className="invisible pointer-events-none absolute left-0 top-0 text-caption font-medium" /> : null}
        {showAdvanced ? <AdvancedSettingsSection ref={advancedRef} controls={advancedControls} {...controlWiring} /> : null}
      </div>
    )
  }

  if (emptyCatalog) {
    return wrapFooter(
      <CatalogStatusNote
        content={
          <EmptyModelCatalogControl
            status={modelCatalogStatus.status}
            hideModel={hideModel}
            wrap={wrap}
            options={modelSelect.modelOptions}
            onModelPick={modelSelect.onModelPick}
            modelTitle={modelButtonTitle}
            modelHighlight={highlightModel}
          />
        }
        modelCatalogStatus={modelCatalogStatus}
      />,
    )
  }

  const renderParameterPanel = (): JSX.Element => (
    <div
      ref={panelRef}
      role="group"
      aria-label={t('generationCommon.parameters.panel')}
      data-agent-parameter-panel="true"
      data-board={summaryBoardAnchor === 'layers.composer-cell' ? 'layers.params-panel' : 'params.panel'}
      className="nokey fixed rounded-nomi-lg border border-nomi-line bg-nomi-paper"
      style={{
        zIndex: NOMI_OVERLAY_Z_INDEX.popover,
        left: panelInit?.left,
        ...(panelInit?.measured ? {} : { visibility: 'hidden' as const }),
        ...(panelInit?.side === 'above' && panelInit.measured ? { bottom: panelInit.top } : { top: panelInit?.top }),
        width: PANEL_W,
        boxShadow: 'var(--workbench-shadow-pop)',
      }}
    >
      <div
        className={cn(NODE_SCROLL_REGION_CLASS_NAME, 'flex flex-col gap-3 overflow-y-auto overscroll-contain rounded-nomi-lg p-3')}
        style={{ maxHeight: panelInit?.maxHeight }}
      >
        {modeChoices?.length && onModeSelect ? (
          <div className="flex flex-col gap-1.5" data-agent-generation-mode="true">
            <div className="text-micro font-semibold leading-none text-nomi-ink-40">{modeLabel || t('generationCommon.parameters.generationMode')}</div>
            <ParameterOptionGroup
              ariaLabel={modeLabel || t('generationCommon.parameters.generationMode')}
              value={activeModeId ?? ''}
              rawOptions={modeChoices.map((choice) => ({ value: choice.id, text: choice.label, ...(choice.limitTip ? { hint: choice.limitTip } : {}) }))}
              onChange={onModeSelect}
            />
          </div>
        ) : null}
        {panelControls.map((control) => (
          <ParameterPanelGroup key={control.key} control={control} notice={controlNotices?.[control.key]} {...controlWiring} />
        ))}
        {hasProvider ? (
          <div className="flex flex-col gap-1.5">
            <div className="text-micro font-semibold leading-none text-nomi-ink-40">{t('generationCommon.parameters.provider')}</div>
            <ParameterOptionGroup
              ariaLabel={t('generationCommon.parameters.provider')}
              value={modelSelect.providerValue}
              rawOptions={modelSelect.providerOptions.map((o) => ({ value: o.value, text: o.label }))}
              onChange={modelSelect.onProviderPick}
              requestedPurpose="provider"
            />
          </div>
        ) : null}
        {panelFooter ? <div className="border-t border-nomi-line-soft pt-2 text-micro text-nomi-ink-40" data-parameter-panel-footer="true">{panelFooter}</div> : null}
      </div>
    </div>
  )

  // 有底栏（四处）时谁留下由重要性清单说了算（composerBarYield.ts）：模型名永远写全、不截，全收了一行还放不下就整组折成两行
  // （D-1220-bar-wrap-full-name）；模型格可缩、字在格内折行（名字单独比整条还宽才会发生）。变体是短枚举，从不缩（2026-09-21 走查：「Variant 5.0」被压成「Variant E」）。
  // 没有底栏的（实验室里只要参数格的地方）照旧：模型那枚让位、摘要最宽 240；最窄一档（wrap）放不下就整颗换行，身份两枚不缩（§1.5.4）。
  const modelChipClass = cn(
    yielding ? undefined : wrap || neverTruncateModel ? 'shrink-0' : undefined,
    highlightModel && 'border-nomi-warning ring-2 ring-nomi-warning/35',
  ) || undefined
  const identityRow = (): JSX.Element => (
    // 判据：参数条一行里相邻两颗控件不许相压（`tests/ux/design-lab-ask-card-in-panel.walk.mjs` 的重叠断言，原样保留、照跑）。
    <div data-yield-item="" className={cn('flex items-center gap-1.5', !yielding && neverTruncateModel ? 'shrink-0' : 'min-w-0')}>
      {!hideModel ? (
        <NomiSelect
          ariaLabel={t('generationCommon.parameters.model')}
          heading={modelMenuHeading}
          placeholder={t('generationCommon.parameters.selectModel')}
          title={modelButtonTitle}
          triggerMaxWidth={yielding || neverTruncateModel ? undefined : wrap ? 260 : 200}
          triggerWrap={yielding}
          boardAnchor={unavailableModel?.retired ? 'retired.node-model-chip' : modelChipBoardAnchor ?? 'bar.model'}
          className={modelChipClass}
          triggerBadge={unavailableModel?.retired ? { text: retiredLabel, tone: 'danger' } : undefined}
          value={modelSelectValue}
          options={mergedModelOptions}
          onChange={(id) => (id || !leadingModelOption ? modelSelect.onModelPick(id) : onModelChange(''))}
          onChipChange={modelSelect.onModelProviderPick}
          footerAction={modelSelect.visibilityFooter}
        />
      ) : null}
      {modeMenu ? (
        <NomiSelect
          ariaLabel={modeMenu.ariaLabel}
          heading={modeMenu.heading}
          className="shrink-0"
          value={modeMenu.value}
          options={modeMenu.options}
          onChange={modeMenu.onChange}
          triggerIconOnly={yieldStep.modeIconOnly}
        />
      ) : null}
    </div>
  )

  const summaryIconNode = summaryIcon ? <span aria-hidden className="inline-flex shrink-0 text-nomi-ink-60">{summaryIcon}</span> : null

  /** 触发器：一颗报当前配置的摘要 pill，点开是参数面板。 */
  const summaryTrigger = (text = summaryText): JSX.Element | null => staticSummary ? (
    <span
      // 走查锚点同摘要 pill；不是按钮（没有 role、点了什么都不开）。
      data-parameter-summary={text}
      data-parameter-summary-static="true"
      data-board={summaryBoardAnchor ?? 'bar.params'}
      data-yield-item=""
      title={fullSummaryText}
      aria-label={fullSummaryText}
      className="inline-flex h-7 shrink-0 items-center gap-1 rounded-pill border border-nomi-line bg-nomi-ink-05 pl-2.5 pr-2.5 text-caption text-nomi-ink-80 min-w-0"
    >
      {summaryIconNode}
      <span ref={summaryTextRef} className="min-w-0 truncate">{text}</span>
    </span>
  ) : hasPanel ? (
    <button
      ref={triggerRef}
      type="button"
      // 走查锚点：断言得能拿到那串摘要本身，
      // 不能靠中文 aria-label 去找（换个语言就断了）。
      data-parameter-summary={text}
      data-board={summaryBoardAnchor ?? 'bar.params'}
      data-yield-item=""
      aria-label={t('generationCommon.parameters.generationParameters')}
      aria-expanded={panelOpen}
      title={(fitCandidates ? fullSummaryText : summaryText) || t('generationCommon.parameters.generationParameters')}
      onClick={() => (panelOpen ? closePanel() : openPanel())}
      className={cn(
        'inline-flex items-center gap-1 h-7 pl-2.5 pr-2 rounded-pill border border-nomi-line bg-nomi-ink-05',
        // 在让的底栏里摘要不缩（有值的放不下就少一个值；一个值都没有、只写「参数」的也不缩——缩了就是「Param…」，
        // 放不下交给让法往下一级让）；没有底栏的照旧最宽 240、可收。
        fitCandidates || wrap || yielding ? 'shrink-0' : 'shrink',
        'justify-between text-caption text-nomi-ink-80 cursor-pointer min-w-0',
        'hover:border-nomi-ink-20 focus:outline-none focus-visible:border-nomi-ink-40',
      )}
      style={fitCandidates || wrap || yielding ? undefined : { maxWidth: 240 }}
    >
      {summaryIconNode}
      <span ref={summaryTextRef} className="min-w-0 truncate" style={{ maxWidth: wrap || fitCandidates || yielding ? 'none' : 240 }}>
        {text || emptySummaryText}
      </span>
      <IconChevronDown
        size={ICON_TIERS.corner.size}
        stroke={ICON_TIERS.corner.stroke}
        className={cn(
          'shrink-0 text-nomi-ink-40 pointer-events-none transition-transform',
          panelOpen && 'rotate-180',
        )}
        aria-hidden
      />
    </button>
  ) : null

  // 静止浮层：portal 到 body，打开时定位一次、之后不跟随。
  const panelPortal = panelOpen && panelInit ? createPortal(renderParameterPanel(), document.body) : null

  // 有底栏时摘要是后半组的第一件（一行时吃满剩下的宽、摘要靠左；折行时整组靠右，见 wrapFooter）。
  const summarySlot = showSummary && yielding ? (
    <div data-parameter-summary-slot="true" className={cn('relative flex items-center', yieldStep.wrapped ? 'flex-none' : 'min-w-0 grow')}>
      {summaryTrigger()}
      {panelPortal}
    </div>
  ) : null
  const bar = (
    <div
      className={cn(
        'generation-canvas-v2-node__params--parameters',
        'min-w-0',
        // 没有底栏的分镜行最窄一档（wrap）放不下就把参数胶囊换到下一行，模型名不截断。
        cn('flex items-center', wrap && !yielding ? 'flex-wrap gap-2' : 'gap-1.5'),
      )}
    >
      <div className="contents">{identityRow()}</div>
      {showSummary && !yielding ? (
        <div className="min-w-0 contents">
          {summaryTrigger()}
          {panelPortal}
        </div>
      ) : null}
    </div>
  )
  // 这一次读目录失败、但上一份清单还在屏上（stale_kept）或冷启动加载失败（api_unreachable）：说清楚状态与原因，平时 DOM 不变。
  return wrapFooter(<CatalogStatusNote content={bar} modelCatalogStatus={modelCatalogStatus} />, summarySlot)
}
