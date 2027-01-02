import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { IconArrowUp, IconExternalLink, IconLoader2, type Icon } from '../../../vendor/tablerIcons'
import { TEXT_BUTTON_PRESS } from '../../../design/motion'
import { cn } from '../../../utils/cn'
import { ICON_TIERS, WorkbenchButton } from '../../../design'
import { GENERATE_BUTTON_CLASS } from './nodeComposerStyles'
import { ComposerBarYieldContext, STATUS_GLYPH_SIZE } from './composerBarYield'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '../../../design/tooltip'
import { SendCostUnitMenuButton, type SendCostUnitMenuOption } from '../spend/SendCostUnitMenuButton'
import { guardConfirmButtonKey } from '../spend/confirmEnter'
import type { SendCostLabel } from '../spend/sendCostFormat'

// 钮里的字和图标不接指针：按下的落点永远是钮自己。约价到了 / 撤了、转圈换箭头都会换掉里面的节点，
// 按下时脚下那个节点在松开前没了，Chromium 就不发 click——点了没反应，也没有任何提示。
const sendMotion = 'transition-[transform,background-color,opacity] [&_*]:pointer-events-none'
const sendPress = cn(sendMotion, TEXT_BUTTON_PRESS)

// 带字框 = 左右内边距 + 图标 + 间距；校准走查对照实际绘制，不能用它们反过来画 CSS。
// eslint-disable-next-line react-refresh/only-export-components -- 量宽必须复用绘制组件的定义，校准测试防止两者漂移。
export const COMPOSER_SEND_FRAME = { label: 36, icon: 28 } as const

type ComposerSendCostUnit = 'credits' | 'cny' | 'usd'

export type ComposerSendCostProp = {
  /** 键上印的约数（已按当前单位格式化并标「约」）；没有 = 只剩 ↑。 */
  credits?: string
  /** 悬停 / 读屏那一句（共用提示组件原样画，不自带定位、边框、圆角）。 */
  description: string
  /** 当前展示单位（缺省为 credits）；`none` = 估不出的「价未知」，只有字，没有单位菜单。 */
  unit?: ComposerSendCostUnit | 'none'
  /** 单位切换菜单的三项（积分 / 人民币 / 美元，带实时纯净数值）。 */
  unitOptions?: readonly SendCostUnitMenuOption[]
  /** 单位菜单顶部单选组标题（「预计 / Estimated」）。 */
  unitMenuHeading?: string
  unitMenuAriaLabel?: string
  unitSwitchAriaLabel?: string
  onUnitChange?: (unit: ComposerSendCostUnit) => void
  boardAnchor?: string
  hoverBoardAnchor?: string
}

export type ComposerSendLowBalanceProp = {
  shortfallText: string
  topUpLabel: string
  topUpAriaLabel: string
  description: string
  onTopUp: () => void
}

function chainEvent<E>(
  first: ((event: E) => void) | undefined,
  second: ((event: E) => void) | undefined,
): ((event: E) => void) | undefined {
  if (!first) return second
  if (!second) return first
  return (event: E) => {
    first(event)
    second(event)
  }
}

// 未启用约价时只保留布局、子节点和原生说明，Radix 注入的状态、描述和事件均不透传。
const CostTriggerSpan = React.forwardRef<HTMLSpanElement, React.ComponentPropsWithoutRef<'span'> & {
  active: boolean
  inactiveTitle?: string
  disabledHandlers?: Pick<React.ComponentPropsWithoutRef<'span'>, 'onClick' | 'onPointerEnter' | 'onPointerLeave' | 'onMouseEnter' | 'onMouseLeave'>
}>(function CostTriggerSpan({ active, inactiveTitle, disabledHandlers, className, children, ...triggerProps }, ref) {
  const { onClick, onPointerEnter, onPointerLeave, onMouseEnter, onMouseLeave, ...restTriggerProps } = triggerProps
  const spanProps = active
    ? {
        ...restTriggerProps,
        onClick: chainEvent(onClick, disabledHandlers?.onClick),
        onPointerEnter: chainEvent(onPointerEnter, disabledHandlers?.onPointerEnter),
        onPointerLeave: chainEvent(onPointerLeave, disabledHandlers?.onPointerLeave),
        onMouseEnter: chainEvent(onMouseEnter, disabledHandlers?.onMouseEnter),
        onMouseLeave: chainEvent(onMouseLeave, disabledHandlers?.onMouseLeave),
      }
    : { title: inactiveTitle, ...disabledHandlers }
  return (
    <span ref={ref} className={className} {...spanProps}>
      {children}
    </span>
  )
})

/**
 * 生成底栏最右的「走」钮——画布节点、画布列表详情、分镜行、分镜参考卡四处同一颗。
 *
 * 只有一处不同，由宿主说：分镜行 / 参考卡今天就是带字的「生成 ↑」（一屏十几行，字比图标好认；2026-11-14 协调裁决：
 * 今天主线就有的样子不改），画布是圆形 ↑。
 *
 * 忙态的闸两处不一样，都是有意的（别把它们并成一个「能不能按」）：
 * - 带字两支（分镜行 / 参考卡）：`busy` 时置灰、第二下点了不动（2026-09-11 用户实测连点三下 = 排队三次）。
 *   用 `aria-disabled` 不用 `disabled`：浏览器会把焦点从禁用的钮上拿走，解禁也不还，用键盘的人就掉回页首。
 * - 圆形支（画布节点 / 画布列表详情）：生成中不置灰（3797fde0c，用户 2026-11-02「人亲手点不再被拒」）。按下去由
 *   `confirmAndRunNode` 先问「再发一次？上一次还没结束，可能再扣」，确认才发；同一次点击只发一次靠 `preparingSingleGeneration`。
 */
export function ComposerSendButton({
  label, busy = false, busyLabel, disabled = false, ariaLabel, title, onClick, attrs, cost, labelCost, lowBalance,
  onDisabledHoverChange, onDisabledClick,
}: {
  /** 钮上的字（分镜传「生成」）；不传 = 圆形 ↑。 */
  label?: string
  busy?: boolean
  /** 忙着时钮上写别的字（例如「排队中」）；不给 = 「生成中」。 */
  busyLabel?: string
  disabled?: boolean
  ariaLabel: string
  /** 悬停说明（点不了时说清为什么）。禁用的 button 自己不触发 title，外层包一层。 */
  title?: string
  onClick: (event: React.MouseEvent<HTMLButtonElement>) => void
  /** 宿主的走查锚点（分镜行的 `data-storyboard-generate-state`）。 */
  attrs?: Readonly<Record<`data-${string}`, string>>
  /**
   * 发送键上的约价（板 ModelSurfaces cost.send-pill / cost.hover）。只有画布圆钮用；带字钮的价见 `labelCost`。
   * 不传 = 和没有约价时逐像素一样；忙着时也照原样（不印数）。
   */
  cost?: ComposerSendCostProp
  /** 带字钮（分镜行、参考卡）字后面的约价：「生成 · 约 12 积分」。不传、忙着 = 只有字。 */
  labelCost?: SendCostLabel
  /**
   * 余额不够时的缺额与去充值（板 ModelSurfaces cost.low-balance）。只有画布圆钮用；忙着或余额未知时不出现。
   */
  lowBalance?: ComposerSendLowBalanceProp
  /** 禁用时指向修复目标（如模型不可用 → 指向模型钮）：悬停高亮目标，点击把焦点落到目标上。 */
  onDisabledHoverChange?: (hovered: boolean) => void
  onDisabledClick?: (event: React.MouseEvent<HTMLSpanElement>) => void
}): JSX.Element {
  const { t } = useTranslation()
  // 底栏窄时第①步让法：带字钮只剩「↑」。让到第几步只在 InlineParameterBar 算一次、经 context 发来；不在底栏里 = 默认不收。
  const { sendIconOnly, sendCostHidden } = React.useContext(ComposerBarYieldContext)
  const [unitMenuOpen, setUnitMenuOpen] = React.useState(false)
  const [tooltipOpen, setTooltipOpen] = React.useState(false)
  const hoverTimerRef = React.useRef<number | null>(null)

  const clearHoverTimer = React.useCallback(() => {
    if (hoverTimerRef.current !== null) {
      window.clearTimeout(hoverTimerRef.current)
      hoverTimerRef.current = null
    }
  }, [])

  React.useEffect(() => clearHoverTimer, [clearHoverTimer])

  const handleUnitMenuOpenChange = React.useCallback((next: boolean) => {
    setUnitMenuOpen(next)
    if (next) {
      clearHoverTimer()
      setTooltipOpen(false)
    }
  }, [clearHoverTimer])

  const handleCostTriggerPointerEnter = React.useCallback(() => {
    if (unitMenuOpen) return
    clearHoverTimer()
    hoverTimerRef.current = window.setTimeout(() => {
      hoverTimerRef.current = null
      setTooltipOpen(true)
    }, 120)
  }, [unitMenuOpen, clearHoverTimer])

  const handleCostTriggerPointerLeaveOrDown = React.useCallback(() => {
    clearHoverTimer()
    setTooltipOpen(false)
  }, [clearHoverTimer])

  const credits = cost?.credits
  const hasUnitSwitcher = credits !== undefined && Boolean(cost?.unitOptions?.length && cost.onUnitChange)
  const activeUnit: ComposerSendCostUnit | 'none' = cost?.unit ?? 'credits'
  const usesCostTooltip = !label && !busy && !lowBalance && cost !== undefined
  const showPrice = usesCostTooltip && !hasUnitSwitcher && credits !== undefined
  const hasDisabledRedirect = Boolean(disabled && !busy && onDisabledClick)
  const disabledHandlers = disabled && !busy && (onDisabledClick || onDisabledHoverChange)
    ? {
        ...(onDisabledClick ? { onClick: (event: React.MouseEvent<HTMLSpanElement>) => { event.stopPropagation(); onDisabledClick(event) } } : {}),
        ...(onDisabledHoverChange ? {
          onPointerEnter: () => onDisabledHoverChange(true),
          onPointerLeave: () => onDisabledHoverChange(false),
          onMouseEnter: () => onDisabledHoverChange(true),
          onMouseLeave: () => onDisabledHoverChange(false),
        } : {}),
      }
    : undefined
  const unitMenu = usesCostTooltip && hasUnitSwitcher && cost.unitOptions && cost.onUnitChange ? (
    <SendCostUnitMenuButton
      displayText={credits}
      unit={activeUnit === 'none' ? 'credits' : activeUnit}
      options={cost.unitOptions}
      menuHeading={cost.unitMenuHeading}
      menuAriaLabel={cost.unitMenuAriaLabel}
      switchAriaLabel={cost.unitSwitchAriaLabel}
      onUnitChange={cost.onUnitChange}
      onOpenChange={handleUnitMenuOpenChange}
    />
  ) : null

  const pricedLabel = label && !busy ? labelCost : undefined
  // 钮上让掉的（字、价）和价从哪来，都在悬停里。
  const labelTip = [
    sendIconOnly || (pricedLabel && sendCostHidden) ? [label, pricedLabel?.text].filter(Boolean).join(' · ') : '',
    pricedLabel?.description,
  ].filter(Boolean).join('\n')
  // 带字钮；没有字、又余额不够时（板 ModelSurfaces cost.low-balance），这个位置换成「还差 N 积分 · 去充值」。
  const plainTrigger = label ? (
    <button
      type="button"
      data-bar-segment="generate"
      {...(sendIconOnly ? { 'data-icon-only': '' } : {})}
      onKeyDown={guardConfirmButtonKey}
      onClick={event => busy ? event.stopPropagation() : onClick(event)}
      disabled={disabled && !busy}
      aria-disabled={busy || undefined}
      className={cn(
        busy ? sendMotion : sendPress,
        'inline-flex h-7 shrink-0 items-center rounded-nomi-sm bg-nomi-ink text-nomi-paper',
        sendIconOnly ? 'w-7 justify-center' : 'gap-1 px-2.5 text-caption font-medium',
        busy || disabled ? 'cursor-default opacity-60' : 'hover:opacity-90 active:opacity-80',
      )}
      aria-label={ariaLabel}
      aria-description={pricedLabel?.description}
      aria-busy={busy}
      {...attrs}
      data-composer-action="generate"
    >
      {busy ? <IconLoader2 size={12} stroke={2} className="animate-spin" aria-hidden /> : null}
      {sendIconOnly ? null : busy ? busyLabel ?? t('storyboardEditor.frame.generating') : label}
      {pricedLabel && !sendIconOnly && !sendCostHidden ? (
        <span data-send-cost="label" className="whitespace-pre font-normal tabular-nums">· {pricedLabel.text}</span>
      ) : null}
      {busy ? null : <IconArrowUp size={12} stroke={2} aria-hidden />}
    </button>
  ) : lowBalance && !busy ? (
    <span
      data-send-cost-group=""
      data-send-cost-trigger=""
      data-send-cost-low-balance=""
      className="inline-flex shrink-0 items-center gap-1.5"
    >
      <span
        data-send-cost="shortfall"
        className="whitespace-nowrap text-caption font-medium tabular-nums text-nomi-warning-ink"
      >
        {lowBalance.shortfallText}
      </span>
      <WorkbenchButton
        variant="primary"
        size="sm"
        iconTier="corner"
        data-bar-segment="generate"
        data-send-cost-action="top-up"
        className="shrink-0 rounded-pill font-semibold"
        aria-label={lowBalance.topUpAriaLabel}
        aria-description={lowBalance.description}
        onClick={lowBalance.onTopUp}
      >
        {lowBalance.topUpLabel}
        <IconExternalLink aria-hidden />
      </WorkbenchButton>
    </span>
  ) : null
  const tip = label ? labelTip : lowBalance?.description ?? ''
  // 悬停话由自己管开合：话没了（点下去变「生成中」）就收起，话再来时不自己弹出来。
  if (plainTrigger && !tip && tooltipOpen) setTooltipOpen(false)
  // 价格后到、点下去变忙，都只换钮上的字：外面这两层始终在，按下到松开之间是同一颗钮（和下面圆钮同一条）。
  if (plainTrigger) return (
    <span title={label ? title : undefined} style={{ display: 'contents' }}>
      <TooltipProvider delayDuration={120}>
        <Tooltip delayDuration={120} open={Boolean(tip) && tooltipOpen} onOpenChange={next => setTooltipOpen(next && Boolean(tip))}>
          <TooltipTrigger asChild>{plainTrigger}</TooltipTrigger>
          {tip ? <TooltipContent data-send-cost-hover="">{tip}</TooltipContent> : null}
        </Tooltip>
      </TooltipProvider>
    </span>
  )
  return (
    // 约价只改变相邻菜单和钮内内容，按下到松开之间始终保留同一颗生成钮。
    <TooltipProvider delayDuration={120} disableHoverableContent>
      <Tooltip
        delayDuration={120}
        disableHoverableContent
        open={usesCostTooltip && !unitMenuOpen && tooltipOpen}
        onOpenChange={(next) => {
          clearHoverTimer()
          setTooltipOpen(usesCostTooltip && !unitMenuOpen && next)
        }}
      >
        <TooltipTrigger asChild>
          <CostTriggerSpan
            active={usesCostTooltip}
            inactiveTitle={title}
            disabledHandlers={disabledHandlers}
            data-send-cost-trigger={usesCostTooltip ? '' : undefined}
            data-send-cost-group={unitMenu ? '' : undefined}
            data-board={unitMenu ? cost?.boardAnchor : undefined}
            className={cn(
              unitMenu
                ? '-my-0.5 -mr-0.5 inline-flex h-[34px] shrink-0 items-center gap-0.5 rounded-pill bg-nomi-ink-10 py-0 pl-1 pr-0.5'
                : 'inline-flex shrink-0',
              hasDisabledRedirect && 'cursor-pointer',
            )}
            onPointerEnter={handleCostTriggerPointerEnter}
            onPointerLeave={handleCostTriggerPointerLeaveOrDown}
            onPointerDown={handleCostTriggerPointerLeaveOrDown}
          >
            {unitMenu}
            <button
              type="button"
              data-bar-segment="generate"
              className={unitMenu
                ? cn(
                    sendPress,
                    'inline-flex h-[30px] w-[30px] shrink-0 cursor-pointer items-center justify-center rounded-full border-0 bg-nomi-ink text-nomi-paper',
                    'hover:enabled:bg-nomi-accent disabled:cursor-not-allowed disabled:bg-nomi-ink-20 disabled:text-nomi-ink-40',
                    hasDisabledRedirect && 'pointer-events-none',
                  )
                : showPrice
                  ? cn('group -my-0.5 -mr-0.5 inline-flex h-[34px] shrink-0 cursor-pointer items-center gap-1.5 rounded-pill border-0 bg-nomi-ink-10 py-0 pl-2.5 pr-0.5 disabled:cursor-not-allowed', sendPress, hasDisabledRedirect && 'pointer-events-none')
                  : cn(GENERATE_BUTTON_CLASS, sendPress, hasDisabledRedirect && 'pointer-events-none')}
              aria-label={ariaLabel}
              aria-description={usesCostTooltip ? cost?.description : undefined}
              aria-busy={busy}
              disabled={disabled}
              onKeyDown={guardConfirmButtonKey}
              onClick={onClick}
              {...attrs}
              data-composer-action="generate"
            >
              {showPrice ? (
                <>
                  <span data-send-cost={activeUnit === 'none' ? 'unknown' : 'credits'} className="inline-flex items-center gap-1 whitespace-nowrap text-caption font-semibold tabular-nums text-nomi-ink-80" data-send-cost-unit={activeUnit} data-board={cost.boardAnchor ?? 'cost.send-pill'}>
                    {credits}
                  </span>
                  <span
                    aria-hidden
                    className={cn(
                      'inline-flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-full bg-nomi-ink text-nomi-paper transition-colors',
                      'group-hover:group-enabled:bg-nomi-accent group-disabled:bg-nomi-ink-20 group-disabled:text-nomi-ink-40',
                    )}
                  >
                    <IconArrowUp size={ICON_TIERS.tool.size} stroke={ICON_TIERS.tool.stroke} aria-hidden />
                  </span>
                </>
              ) : busy ? '···' : <IconArrowUp size={ICON_TIERS.tool.size} stroke={ICON_TIERS.tool.stroke} aria-hidden />}
            </button>
          </CostTriggerSpan>
        </TooltipTrigger>
        {usesCostTooltip && !unitMenuOpen ? (
          <TooltipContent data-send-cost-hover="" data-board={cost.hoverBoardAnchor ?? 'cost.hover'}>
            {disabled && title ? `${title}\n${cost.description}` : cost.description}
          </TooltipContent>
        ) : null}
      </Tooltip>
    </TooltipProvider>
  )
}

/**
 * 分镜行底栏「生成」钮位置上的状态小标（已生成 / 已定稿 / 可找回，图标由宿主按状态给）。宽的时候就是一枚字标（和从前逐像素相同）；底栏挤、模型名放不下时（composerBarYield ⑤）只剩图标，
 * 全文在悬停（title）和读屏名里。展开宽在收起态读不到 DOM，所以用小标自己的字体量一次字宽存在 `data-yield-text-width`
 * （画布文字测量，和 DOM 排版同一份字体），量具加上小标的左右内边距即得展开宽；图标宽是常量。
 */
export function ComposerStatusTag({ icon: Glyph, label }: { icon: Icon; label: string }): React.JSX.Element {
  const { statusIconOnly } = React.useContext(ComposerBarYieldContext)
  const ref = React.useRef<HTMLSpanElement | null>(null)
  React.useLayoutEffect(() => {
    const el = ref.current
    const context = el ? document.createElement('canvas').getContext('2d') : null
    if (!el || !context) return
    context.font = getComputedStyle(el).font
    el.dataset.yieldTextWidth = String(context.measureText(label).width)
  }, [label])
  return (
    <span
      ref={ref}
      data-yield-status-tag
      aria-label={label}
      {...(statusIconOnly ? { title: label } : {})}
      className="inline-flex shrink-0 items-center rounded-pill bg-nomi-ink-05 px-2 py-0.5 text-micro text-nomi-ink-60"
    >
      {statusIconOnly ? <Glyph size={STATUS_GLYPH_SIZE} stroke={1.8} aria-hidden /> : label}
    </span>
  )
}
