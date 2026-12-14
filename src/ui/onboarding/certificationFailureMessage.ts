import type { TFunction } from 'i18next'
import { EXISTING_CONNECTION_ERROR_CODES, type ExistingConnectionErrorCode } from "../../../electron/shared/observability/errorTaxonomy";

const KNOWN_CODES = new Set(EXISTING_CONNECTION_ERROR_CODES)

export function certificationFailureMessage(t: TFunction, code: unknown): string {
  return KNOWN_CODES.has(code as ExistingConnectionErrorCode)
    ? t(`modelSetup.existingConnectionError.${code as ExistingConnectionErrorCode}`)
    : t('modelSetup.saveFailedHint')
}

export class CertificationUiError extends Error {
  constructor(readonly code: ExistingConnectionErrorCode) {
    super(code)
    this.name = 'CertificationUiError'
  }
}
