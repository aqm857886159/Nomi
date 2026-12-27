import React, { type JSX } from 'react'

/**
 * 节点状态行 / 结果下面那一枚只读小药丸（板 2026-11-26-layer-split · layers.node-status 的样子）。
 * 只是状态、不是开关：不是按钮、点它什么都不展开。
 */
export function NodeStatusPill({ children, ...attributes }: React.HTMLAttributes<HTMLSpanElement>): JSX.Element {
  return (
    <span {...attributes} className="pointer-events-none inline-flex h-6 shrink-0 items-center gap-1 rounded-pill bg-nomi-ink-05 px-2 text-caption text-nomi-ink-60">
      {children}
    </span>
  )
}
