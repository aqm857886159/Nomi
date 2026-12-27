import React, { type JSX } from 'react'
import { IconChevronDown } from '@tabler/icons-react'
import { WorkbenchButton } from '../../../design'
import { cn } from '../../../utils/cn'

/** 属性里的一行：左边一个词，右边是能改的东西（短的靠右，`end`）。英文的词长，标签宽一点才对得齐。 */
export function InspectorRow({ label, end, className, children }: { label: string; end?: boolean; className?: string; children: React.ReactNode }): JSX.Element {
  return <div className={cn('flex min-h-[34px] items-center gap-3 px-4 text-body-sm text-nomi-ink', className)} data-inspector-row="true">
    <span className={cn('min-w-9 shrink-0 whitespace-nowrap text-nomi-ink-60 [&:lang(en)]:min-w-14', end && 'flex-1')}>{label}</span>
    {children}
  </div>
}

/** 上面一条细线隔开的一组；有小标题的能折起来。 */
export function InspectorGroup({ title, children }: { title?: string; children: React.ReactNode }): JSX.Element {
  const [open, setOpen] = React.useState(true)
  return <section className="border-t border-nomi-line-soft py-1.5 [:not(section)+&]:mt-1.5">
    {title ? <WorkbenchButton variant="text" iconTier="corner" className="flex w-full gap-0 px-4 py-[3px] text-left text-body-sm font-semibold text-nomi-ink" aria-expanded={open} onClick={() => setOpen(!open)}>
      <span className="min-w-0 flex-1 truncate">{title}</span><IconChevronDown className={cn('flex-none text-nomi-ink-60 transition-transform', !open && '-rotate-90')} />
    </WorkbenchButton> : null}
    {open ? children : null}
  </section>
}
