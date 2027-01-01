import React from 'react'
import { useTranslation } from 'react-i18next'
import { IconChevronDown } from '@tabler/icons-react'
import { AnchoredPopover, DesignButton } from '../../../../design'
import { ICON_TIERS } from '../../../../design/iconTiers'
import { parameterChipValue } from '../primaryParameterChips'
import { ParameterControlBody } from './ParameterControlBody'
import { numberPresentation } from './parameterPresentation'

/** 底栏数量钮：「×1 ▾」。只在模型声明了数量类参数时出现。 */
export default function QuantitySelect({ control, meta, isVideo, onChange }: {
  control: Parameters<typeof parameterChipValue>[0]
  meta: Record<string, unknown>
  isVideo: boolean
  onChange: (value: string) => void
}): React.JSX.Element {
  const { t } = useTranslation()
  const anchor = React.useRef<HTMLButtonElement>(null)
  const [open, setOpen] = React.useState(false)
  const id = React.useId()
  const label = t('generationCommon.composerB3.quantity')
  const range = numberPresentation(control)?.kind === 'range'
  const commit = (_control: unknown, next: string) => {
    onChange(next)
    if (!range) setOpen(false)
  }
  const value = parameterChipValue(control, meta)
  const unitKey = isVideo ? 'generationCommon.composerB3.quantityVideo' : 'generationCommon.composerB3.quantityImage'
  return (
    <span className="inline-flex shrink-0" data-bar-segment="quantity" data-parameter-chip={control.key} data-parameter-chip-value={value}>
      <DesignButton
        ref={anchor}
        size="xs" variant="default" radius="xl"
        className="gap-1 px-2.5 font-normal tabular-nums"
        aria-label={`${label} ${t(unitKey, { count: value || '—' })}`}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-controls={open ? id : undefined}
        onClick={() => setOpen(current => !current)}
      >
        {t(unitKey, { count: value || '—' })}
        <IconChevronDown {...ICON_TIERS.corner} aria-hidden className="ml-1 text-nomi-ink-60" />
      </DesignButton>
      {open && (
        <AnchoredPopover anchorRef={anchor} align="end" side="top" gap={6} onClose={() => setOpen(false)}>
          <div role="dialog" id={id} aria-label={label} data-quantity-panel={control.key}
            className="nokey flex w-72 max-w-full flex-col gap-2 rounded-nomi-lg border border-nomi-line bg-nomi-paper p-3"
            style={{ boxShadow: 'var(--workbench-shadow-pop)' }}>
            {!range && <div className="text-micro font-semibold text-nomi-ink-60">{label}</div>}
            <ParameterControlBody control={control} meta={meta} onCatalogControlChange={commit} onParameterControlChange={commit} />
          </div>
        </AnchoredPopover>
      )}
    </span>
  )
}
