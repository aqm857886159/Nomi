import React, { type JSX } from 'react'
import { SettingsPageHeader } from '../../workbench/settings/SettingsPrimitives'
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
      <SettingsPageHeader
        title={title}
        backLabel={backLabel}
        onBack={onBack}
        backDisabled={backDisabled}
      />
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
