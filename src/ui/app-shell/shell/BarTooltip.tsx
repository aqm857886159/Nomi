// 外壳上的悬停名字：顶栏图标钮与右下 Nomi 入口共用这一个（一物一家）。需要上层有 TooltipProvider（顶栏 header 与 ShellAgentHost 各挂一份）。
import React, { type JSX } from 'react'
import { Tooltip, TooltipContent, TooltipTrigger } from '../../../design'

export function BarTooltip({ label, children, side = 'bottom', align, muted }: {
  label: string
  /** 按钮自己的菜单开着时不出提示（菜单在提示的子树里，指到菜单项也会唤起它、盖住菜单）。 */
  muted?: boolean
  children: JSX.Element
  side?: 'top' | 'bottom'
  align?: 'start' | 'center' | 'end'
}): JSX.Element {
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      {muted ? null : <TooltipContent side={side} align={align}>{label}</TooltipContent>}
    </Tooltip>
  )
}
