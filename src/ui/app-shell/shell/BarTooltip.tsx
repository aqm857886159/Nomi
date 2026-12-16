// 外壳上的悬停名字：顶栏图标钮与右下 Nomi 入口共用这一个（一物一家）。需要上层有 TooltipProvider（顶栏 header 与 ShellAgentHost 各挂一份）。
import React, { type JSX } from 'react'
import { Tooltip, TooltipContent, TooltipTrigger } from '../../../design'

export function BarTooltip({ label, children, side = 'bottom', align }: {
  label: string
  children: JSX.Element
  side?: 'top' | 'bottom'
  align?: 'start' | 'center' | 'end'
}): JSX.Element {
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent side={side} align={align}>{label}</TooltipContent>
    </Tooltip>
  )
}
