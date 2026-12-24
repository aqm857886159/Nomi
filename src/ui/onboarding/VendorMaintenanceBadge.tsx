import type { JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { StatusBadge } from '../../design'
import type { VendorMaintenance } from './onboardingDrawerConnections'
import { QuotedUiNames } from './QuotedUiNames'

export function VendorMaintenanceBadge({ status }: { status: VendorMaintenance }): JSX.Element {
  const { t } = useTranslation()
  return (
    <StatusBadge tone={status.tone} data-maintenance-tone={status.tone} className="!h-auto max-w-48 py-1 normal-case [&_.mantine-Badge-label]:!whitespace-normal">
      <QuotedUiNames text={t(status.labelKey)} />
    </StatusBadge>
  )
}
