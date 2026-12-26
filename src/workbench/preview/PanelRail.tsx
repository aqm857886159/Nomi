import React, { type JSX } from 'react'
import { cn } from '../../utils/cn'

/** 面板收起后的 32px 图标条：图标 + 横排短标，点一下展开。 */
export function PanelRail({
  icon,
  label,
  title,
  onClick,
}: {
  icon: React.ReactNode
  label: string
  title: string
  onClick: () => void
}): JSX.Element {
  return (
    <button
      type="button"
      className={cn(
        'workbench-panel-rail',
        'flex h-full w-full flex-col items-center gap-1.5 border-0 bg-[var(--workbench-surface)] pt-3',
        'cursor-pointer text-[var(--workbench-muted)] hover:bg-[var(--workbench-hover)] hover:text-[var(--workbench-ink)]',
      )}
      aria-label={title}
      title={title}
      onClick={onClick}
    >
      {icon}
      <span className="text-micro leading-none">{label}</span>
    </button>
  )
}

