import React, { type JSX } from 'react'
import { IconArrowLeft } from '@tabler/icons-react'
import { ICON_TIERS, IconActionButton } from '../../design'
import { cn } from '../../utils/cn'

export function ModelSettingsPageSurface({
  page,
  title,
  backLabel,
  onBack,
  backDisabled = false,
  contentClassName,
  footer,
  children,
}: {
  page: 'add' | 'platformConnect' | 'verification' | 'script' | 'selfCheck'
  title: React.ReactNode
  backLabel: string
  onBack: () => void
  backDisabled?: boolean
  contentClassName?: string
  footer?: React.ReactNode
  children: React.ReactNode
}): JSX.Element {
  return (
    <section data-model-settings-page={page} className="flex min-h-0 w-full flex-1 flex-col">
      <header className="flex h-14 min-h-14 shrink-0 items-center gap-2 border-b border-nomi-line bg-nomi-paper px-4 pr-12">
        <IconActionButton
          data-model-settings-back
          disabled={backDisabled}
          onClick={onBack}
          aria-label={backLabel}
          title={backLabel}
          size={28}
          className="!size-7 shrink-0 text-nomi-ink-60 hover:bg-nomi-ink-05 hover:text-nomi-ink"
          icon={<IconArrowLeft size={ICON_TIERS.tool.size} stroke={ICON_TIERS.tool.stroke} aria-hidden="true" />}
        />
        <div className="min-w-0 flex-1">{title}</div>
      </header>
      <div
        className={cn(
          'min-h-0 w-full flex-1 overflow-y-auto p-4',
          contentClassName,
        )}
      >
        <div
          data-model-settings-page-content
          className={cn(
            'mx-auto min-h-0 w-full',
            page === 'script' ? 'max-w-[1120px]' : 'max-w-[760px]',
          )}
        >
          {children}
        </div>
      </div>
      {footer ? (
        <footer
          data-model-settings-page-footer
          className="shrink-0 border-t border-nomi-line bg-nomi-paper px-4 py-3"
        >
          {footer}
        </footer>
      ) : null}
    </section>
  )
}
