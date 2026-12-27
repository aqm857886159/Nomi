export type ProductionRunE2eFixtureEnvironment = Partial<Record<
  | 'NOMI_E2E'
  | 'NOMI_E2E_PRODUCTION_FIXTURE'
  | 'NOMI_E2E_PACKAGED_FIXTURE'
  | 'NOMI_E2E_FIXTURE_BASE_URL'
  | 'NOMI_E2E_FIXTURE_VENDOR'
  | 'NOMI_E2E_FIXTURE_API_KEY'
  | 'NOMI_E2E_ALLOW_MULTI_INSTANCE'
  | 'NOMI_E2E_SYNTHETIC_CREDENTIAL_STORAGE'
  | 'NOMI_E2E_PRODUCTION_QA_FAIL_ONCE'
  | 'NOMI_TEST_SYSTEM_LOCALE',
  string | undefined
>>

export function isE2eModeEnabled(env: ProductionRunE2eFixtureEnvironment = process.env): boolean {
  return env.NOMI_E2E === '1'
}

/** A packaged fixture can use loopback providers, never plaintext credential storage. @internal 只给测试用 */
export function enableE2ePlainTextEncryption(
  app: { readonly isPackaged: boolean },
  safeStorage: { setUsePlainTextEncryption(enabled: boolean): void },
  env: ProductionRunE2eFixtureEnvironment = process.env,
): void {
  if (app.isPackaged !== false || !isE2eModeEnabled(env)) {
    throw new Error('safeStorage plaintext refused: requires an unpackaged E2E session')
  }
  safeStorage.setUsePlainTextEncryption(true)
}

export function isE2eMultiInstanceAllowed(env: ProductionRunE2eFixtureEnvironment = process.env): boolean {
  return env.NOMI_E2E_ALLOW_MULTI_INSTANCE === '1'
}

export function shouldProbeSystemLocaleInE2e(env: ProductionRunE2eFixtureEnvironment = process.env): boolean {
  return !isE2eModeEnabled(env) || env.NOMI_TEST_SYSTEM_LOCALE === '1'
}

/** @internal 只给测试用 */
export function isE2eSyntheticCredentialStorage(env: ProductionRunE2eFixtureEnvironment = process.env): boolean {
  return env.NOMI_E2E_SYNTHETIC_CREDENTIAL_STORAGE === '1'
}

export function isE2eProductionQaFailOnce(env: ProductionRunE2eFixtureEnvironment = process.env): boolean {
  return env.NOMI_E2E_PRODUCTION_QA_FAIL_ONCE === '1'
}

export function e2eFixtureVendorKey(env: ProductionRunE2eFixtureEnvironment = process.env): string {
  return env.NOMI_E2E_FIXTURE_VENDOR?.trim() || 'apimart'
}

export function e2eFixtureApiKey(
  baseUrl: string | undefined,
  env: ProductionRunE2eFixtureEnvironment = process.env,
): string | undefined {
  if (!baseUrl) return undefined
  return env.NOMI_E2E_FIXTURE_API_KEY?.trim() || undefined
}

// The main process injects this once during boot. Until then, fail closed as
// packaged so a renderer or an early worker can never enable a private fixture
// by assuming it is running unpackaged.
let packagedState: boolean | undefined

export function setProductionRunE2eFixturePackagedState(
  isPackaged: boolean | undefined,
): void {
  packagedState = isPackaged
}

function isPackagedBuild(): boolean {
  return packagedState ?? true
}

export function isProductionRunE2eFixtureEnabled(
  env: ProductionRunE2eFixtureEnvironment,
): boolean {
  if (isPackagedBuild() && env.NOMI_E2E_PACKAGED_FIXTURE !== '1') return false
  return isE2eModeEnabled(env) && env.NOMI_E2E_PRODUCTION_FIXTURE === '1'
}

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1'])

/** The sole owner of the production E2E fixture switch and private base. */
export function productionFixtureBaseOrigin(
  value: unknown,
  env: ProductionRunE2eFixtureEnvironment,
): string | undefined {
  if (!isProductionRunE2eFixtureEnabled(env)) return undefined
  if (typeof value !== 'string' || !value.trim()) return undefined
  try {
    const url = new URL(value.trim())
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return undefined
    if (!LOOPBACK_HOSTS.has(url.hostname)) return undefined
    return url.origin
  } catch {
    return undefined
  }
}

export function productionFixtureBaseOriginFromEnv(
  env: ProductionRunE2eFixtureEnvironment = process.env,
): string | undefined {
  return productionFixtureBaseOrigin(env.NOMI_E2E_FIXTURE_BASE_URL, env)
}
