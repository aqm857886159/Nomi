// 外壳角上那颗小点：顶栏设置钮（上手没做完）、窄窗「新版本」图标、顶栏 Nomi 入口（有新消息 / 有一步没成）共用这一个。
// 只画点、不承载文字——意思由宿主按钮的悬停名字 / 无障碍名说（同一个点全外壳一个长相）。
// tone：accent = 有新东西（默认）；danger = 有一步没成；warning = 有待确认；success = 刚做完。色调表归 NomiAgentFigure（nomiAgentPoseDotTone）。
import React, { type JSX } from 'react'
import { cn } from '../../../utils/cn'

const DOT_TONE_CLASS = {
  accent: 'bg-nomi-accent',
  danger: 'bg-nomi-danger',
  warning: 'bg-nomi-warning',
  success: 'bg-nomi-success',
} as const

export function DotMark({ className, tone = 'accent', ...data }: {
  className?: string
  tone?: keyof typeof DOT_TONE_CLASS
} & { [key: `data-${string}`]: string | undefined }): JSX.Element {
  return (
    <span
      className={cn('pointer-events-none absolute right-[5px] top-[5px] size-1.5 rounded-full ring-2 ring-nomi-chrome', DOT_TONE_CLASS[tone], className)}
      aria-hidden="true"
      data-dot-mark
      {...data}
    />
  )
}
