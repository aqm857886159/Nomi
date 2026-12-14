import { defaultVendorAuthTypeForProviderKind, type VendorAuthType } from '../../../electron/shared/catalog/vendorAuth'
import type { ProviderKind } from '../../desktop/providerKind'

export type OnboardingAuth = {
  apiKey: string
  authType: VendorAuthType
}

export function resolveOnboardingAuth(
  providerKind: ProviderKind,
  userApiKey: string,
  noApiKey: boolean,
): OnboardingAuth {
  if (noApiKey) return { apiKey: '', authType: 'none' }
  return {
    apiKey: userApiKey.trim(),
    authType: defaultVendorAuthTypeForProviderKind(providerKind),
  }
}

export function isOnboardingApiKeyReady(userApiKey: string, noApiKey: boolean): boolean {
  return noApiKey || userApiKey.trim().length > 0
}
