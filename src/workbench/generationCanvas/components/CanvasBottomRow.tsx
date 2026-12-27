import React, { type JSX } from 'react'

/**
 * 画布最下面那一排的唯一主人（#222）：只摆位置，不认宽度。
 * 三格网格：左格看画布（导航条 + 帮助），中格加东西，右格空着、至少 40px 留给右下角收起的 Nomi。
 * 放得下时中格在正中，放不下时浏览器让它贴着左格往右排——没有任何宽度判断，第二排没有地方可写。
 */
export function CanvasBottomRow({ children }: { children: React.ReactNode }): JSX.Element {
  return (
    <div
      className="absolute inset-x-4 bottom-4 grid grid-cols-[minmax(max-content,1fr)_auto_minmax(40px,1fr)] items-end gap-x-2 pointer-events-none"
      data-canvas-bottom-row="true"
    >
      {children}
    </div>
  )
}
