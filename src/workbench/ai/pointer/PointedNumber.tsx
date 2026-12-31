import React, { type JSX } from 'react'
import { cn } from '../../../utils/cn'

/** ①②③：句子里的标签、画布上的框、时间轴的片段，三处同一个号、同一个样子。 */
export function PointedNumber({ n, className, style }: { n: number; className?: string; style?: React.CSSProperties }): JSX.Element {
  return (
    <span data-pointed-number={n} style={style}
      className={cn('grid h-4 min-w-4 shrink-0 place-items-center rounded-pill bg-nomi-ink px-1 text-micro font-semibold leading-none tabular-nums text-nomi-paper', className)}>
      {n}
    </span>
  )
}
