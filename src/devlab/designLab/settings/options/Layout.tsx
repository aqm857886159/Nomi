import React, { type ReactNode } from 'react'
import { IconChevronRight } from '@tabler/icons-react'
import { DesignButton } from '../../../../design/actions'
import { ICON_TIERS } from '../../../../design/iconTiers'
import { useOptions } from './optionsContext'

export function SectionTitle({ children }: { children: ReactNode }) {
  return <h3 className="m-0 text-caption font-semibold text-nomi-ink-60">{children}</h3>
}
export function Group({ title, children }: { title?: string; children: ReactNode }) {
  const { option } = useOptions()
  return (
    <section className="min-w-0 space-y-2">
      {title && <SectionTitle>{title}</SectionTitle>}
      <div
        className={
          option === 'C'
            ? 'min-w-0 divide-y divide-nomi-line border-y border-nomi-line'
            : 'min-w-0 divide-y divide-nomi-line rounded-nomi border border-nomi-line'
        }
      >
        {children}
      </div>
    </section>
  )
}
interface RowProps {
  label: string
  hint?: ReactNode
  leading?: ReactNode
  children?: ReactNode
  wideHint?: boolean
}
function Identity({ label, hint, leading }: RowProps) {
  return (
    <div className="flex min-w-0 items-center gap-2 text-left">
      {leading && <div className="shrink-0">{leading}</div>}
      <div className="min-w-0 space-y-1 [overflow-wrap:anywhere]">
        <div className="text-body-sm font-medium leading-5 text-nomi-ink">{label}</div>
        {hint && <div className="text-caption font-normal leading-4 text-nomi-ink-60">{hint}</div>}
      </div>
    </div>
  )
}
export function Row({ label, hint, leading, children, wideHint }: RowProps) {
  const { option } = useOptions()
  const geometry =
    option === 'A'
      ? 'flex flex-wrap justify-between [&>div:first-child]:flex-1 [&>div:first-child]:min-w-32'
      : wideHint
        ? 'grid grid-cols-[minmax(0,1fr)_auto]'
        : 'grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)]'
  return (
    <div data-option-row className={`min-w-0 items-center gap-x-3 gap-y-2 px-3 py-3 ${children ? geometry : ''}`}>
      <Identity label={label} hint={hint} leading={leading} />
      {children && (
        <div
          data-row-controls
          className="ml-auto flex min-w-0 max-w-full flex-wrap items-center justify-end gap-2 text-right text-caption [overflow-wrap:anywhere] [&>*]:max-w-full"
        >
          {children}
        </div>
      )}
    </div>
  )
}
export function Action({
  children,
  onClick,
  disabled,
  primary,
  label,
}: {
  children: ReactNode
  onClick?: () => void
  disabled?: boolean
  primary?: boolean
  label?: string
}) {
  return (
    <DesignButton
      size="xs"
      variant={primary ? 'filled' : 'default'}
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
      className="!h-auto min-h-7 max-w-full !gap-1 !px-2 !py-1 text-caption [&_.mantine-Button-label]:!whitespace-normal [&_.mantine-Button-label]:!overflow-visible"
    >
      {children}
    </DesignButton>
  )
}
export function Next({ label, hint, onClick, leading }: Omit<RowProps, 'children'> & { onClick: () => void }) {
  return (
    <DesignButton
      size="xs"
      variant="subtle"
      onClick={onClick}
      aria-label={label}
      className="!block !h-auto w-full !border-0 !rounded-none !px-3 !py-3 text-nomi-ink hover:bg-nomi-ink-05 [&_.mantine-Button-inner]:!h-auto [&_.mantine-Button-label]:!h-auto [&_.mantine-Button-label]:w-full [&_.mantine-Button-label]:!overflow-visible [&_.mantine-Button-label]:!whitespace-normal"
    >
      <span className="flex w-full min-w-0 items-center justify-between gap-3">
        <Identity label={label} hint={hint} leading={leading} />
        <IconChevronRight {...ICON_TIERS.tool} className="shrink-0 text-nomi-ink-60" />
      </span>
    </DesignButton>
  )
}
