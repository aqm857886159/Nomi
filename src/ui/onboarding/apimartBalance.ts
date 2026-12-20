import type { TFunction } from 'i18next'
import type { VendorReportedBalance } from '../../../electron/shared/contracts/vendorAccountBalance'
import { formatCreditValue } from '../../workbench/generationCanvas/spend/sendCostFormat'

/** A reported amount without an explicit credit count has no known unit. */
export function formatApimartBalance(t: TFunction, language: string, reading?: VendorReportedBalance | null): string | null {
  if (reading?.unlimited) return t('modelSetup.apimartVerification.unlimited')
  if (reading?.remainCredits != null) {
    return t('modelSetup.apimartVerification.credits', { value: formatCreditValue(reading.remainCredits, language) })
  }
  return reading?.reportedBalance != null
    ? t('modelSetup.apimartVerification.unspecifiedUnit', { value: reading.reportedBalance })
    : null
}
