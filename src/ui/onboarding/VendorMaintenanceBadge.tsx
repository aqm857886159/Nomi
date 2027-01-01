import type { JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { StatusBadge } from '../../design'
import type { VendorMaintenance } from '../../config/knownVendors'
import { QuotedUiNames } from './QuotedUiNames'

const BADGE = {
  unmaintained: { labelKey: 'settings.modelsHome.maintenance', tone: 'warning' },
  upscaleOnly: { labelKey: 'settings.modelsHome.kie', tone: 'neutral' },
} as const satisfies Record<VendorMaintenance, { labelKey: string; tone: string }>

export function VendorMaintenanceBadge({ status }: { status: VendorMaintenance }): JSX.Element {
  const badge = BADGE[status]
  const { t } = useTranslation()
  return (
    <StatusBadge tone={badge.tone} data-maintenance-tone={badge.tone} className="!h-auto max-w-48 py-1 normal-case [&_.mantine-Badge-label]:!whitespace-normal">
      <QuotedUiNames text={t(badge.labelKey)} />
    </StatusBadge>
  )
}
