/** 底栏 B 簇。工具统一用 28px 图标和悬停提示。 */
import React, { type JSX } from 'react'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger, WorkbenchIconButton } from '../../../design'

/** 簇容器：一个有名字的分组（§1.5.3「分段要有名字」），走查按这个属性找它。 */
export function NodePromptToolCluster({ ariaLabel, children, compact }: { ariaLabel: string; compact?: boolean; children: React.ReactNode }): JSX.Element {
  return (
    <TooltipProvider delayDuration={120}>
      <div
        role="group"
        aria-label={ariaLabel}
        data-prompt-tool-cluster="true"
        data-bar-segment="prompt-tools"
        className={`inline-flex shrink-0 items-center ${compact ? 'gap-0' : 'gap-0.5'}`}
      >
        {children}
      </div>
    </TooltipProvider>
  )
}

/**
 * 名字里的 `IconButton` 是**契约的一部分**，不是随手起的：本仓「纯 icon + hover 名字」这一族
 * 一律叫 `*IconButton`（`WorkbenchIconButton` 是原型），文案门岗 `check:controls` 按这个后缀
 * 判「`label` 是看得见的文字还是 hover 名字」（scripts/lib/jsxControls.mjs + control-contract-copy.mjs）。
 * 叫 `NodePromptToolButton` 时它被当成带文字的按钮，hover 名字「效果与提示词库」被按 §1.8
 * 的「≤4 字」量了一遍判红——而 §1.8 明说 hover 名字刻意不量。改名等于把这颗按钮真实的形态
 * 讲给门岗听，不是绕过它：形态一旦退化成带文字的按钮，名字就该跟着改，门岗也就该量它。
 */
type NodePromptToolIconButtonProps = React.ButtonHTMLAttributes<HTMLButtonElement> & {
  /** 走查与簇内顺序的锚点：effects / optimize。 */
  toolId: string
  icon: React.ReactNode
  /** hover 出的那个名字，同时是 aria-label。已选值的回显也走它（运镜报「推近 · 中」）。 */
  label: string
  /** hover 时比名字多说的（帮写约多少）。不给就只出名字。 */
  tip?: string
  /** 可选的状态点已选时点亮的小圆点。 */
  active?: boolean
  /** 禁用时必须说清为什么点不了（§1.6 C1/C4）：禁用的 button 自己不触发 title，得靠外层包一层。 */
  disabledReason?: string
}

export const NodePromptToolIconButton = React.forwardRef<HTMLButtonElement, NodePromptToolIconButtonProps>(
  function NodePromptToolIconButton({ toolId, icon, label, tip = label, active, disabledReason, ...buttonProps }, ref): JSX.Element {
    const button = (
      <Tooltip>
        <TooltipTrigger asChild>
          <WorkbenchIconButton
            {...buttonProps}
            ref={ref}
            size="sm"
            icon={icon}
            label={label}
            title=""
            data-prompt-tool={toolId}
          />
        </TooltipTrigger>
        <TooltipContent side="top">{tip}</TooltipContent>
      </Tooltip>
    )
    return (
      <span className="relative inline-flex">
        {buttonProps.disabled && disabledReason
          ? <span title={disabledReason} style={{ display: 'contents' }}>{button}</span>
          : button}
        {active ? (
          <span
            aria-hidden
            data-prompt-tool-active="true"
            className="pointer-events-none absolute right-0.5 top-0.5 h-1.5 w-1.5 rounded-full bg-nomi-accent"
          />
        ) : null}
      </span>
    )
  },
)
