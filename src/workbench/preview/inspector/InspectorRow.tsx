import React, { type JSX } from 'react'
import { IconChevronDown } from '@tabler/icons-react'
import { cn } from '../../../utils/cn'

/** 属性里的一行：左边一个词，右边是能改的东西。英文的词长，标签宽一点才对得齐。 */
export function InspectorRow({ label, className, children }: { label: string; className?: string; children: React.ReactNode }): JSX.Element {
  return <div className={cn('flex min-h-[34px] items-center gap-3 px-4 text-body-sm text-nomi-ink', className)} data-inspector-row="true">
    <span className="min-w-9 shrink-0 whitespace-nowrap text-nomi-ink-60 [&:lang(en)]:min-w-14">{label}</span>
    {children}
  </div>
}

/** 上面一条细线隔开的一组；有小标题的能折起来。 */
export function InspectorGroup({ title, children }: { title?: string; children: React.ReactNode }): JSX.Element {
  const [open, setOpen] = React.useState(true)
  return <section className="border-t border-nomi-line-soft py-1.5">
    {title ? <button type="button" className="flex w-full items-center justify-between border-0 bg-transparent px-4 py-[3px] text-left text-body-sm font-semibold text-nomi-ink" aria-expanded={open} onClick={() => setOpen(!open)}>
      <span className="truncate">{title}</span><IconChevronDown size={14} className={cn('flex-none text-nomi-ink-60 transition-transform', !open && '-rotate-90')} />
    </button> : null}
    {open ? children : null}
  </section>
}
