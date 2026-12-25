import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createGenerationProviderBootstrap } from '../capabilityCore/generationProviderBootstrap'
import { applyBuiltinSeeds } from '../catalog/seedBuiltins'
import { CURRENT_CATALOG_VERSION } from '../catalog/types'
import { userVendorBaseUrl } from '../catalog/userVendorBase'
import {
  enableE2ePlainTextEncryption,
  isE2eModeEnabled,
  productionFixtureBaseOriginFromEnv,
  setProductionRunE2eFixturePackagedState,
  type ProductionRunE2eFixtureEnvironment,
} from '../shared/productionRunE2eFixtureGate'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')

describe('production E2E fixture owner matrix', () => {
  afterEach(() => setProductionRunE2eFixturePackagedState(undefined))

  const values = ['0', '1'] as const
  const bases = [
    ['http://127.0.0.1:5555', true],
    ['https://fixture.example', false],
  ] as const
  const cases = values.flatMap((e2e) => values.flatMap((production) =>
    [undefined, false, true].flatMap((packagedState) => values.flatMap((packagedFixture) =>
      bases.map(([base, loopback]) => ({
        e2e, production, packagedState, packagedFixture, base,
        expected: e2e === '1' && production === '1'
          && (packagedState === false || packagedFixture === '1') && loopback,
      }))
    ))
  ))

  it.each(cases)('allows only the complete gate (%o)', ({ e2e, production, packagedState, packagedFixture, base, expected }) => {
    setProductionRunE2eFixturePackagedState(packagedState)
    const env: ProductionRunE2eFixtureEnvironment = {
      NOMI_E2E: e2e,
      NOMI_E2E_PRODUCTION_FIXTURE: production,
      NOMI_E2E_PACKAGED_FIXTURE: packagedFixture,
      NOMI_E2E_FIXTURE_BASE_URL: base,
    }
    expect(productionFixtureBaseOriginFromEnv(env))
      .toBe(expected ? 'http://127.0.0.1:5555' : undefined)
  })

  it('keeps plaintext storage restricted to unpackaged E2E even when packaged fixtures are allowed', () => {
    const env = { NOMI_E2E: '1', NOMI_E2E_PRODUCTION_FIXTURE: '1', NOMI_E2E_PACKAGED_FIXTURE: '1' }
    const storage = { setUsePlainTextEncryption: vi.fn() }
    expect(() => enableE2ePlainTextEncryption({ isPackaged: true }, storage, env)).toThrow(/plaintext refused/)
    expect(() => enableE2ePlainTextEncryption({ isPackaged: false }, storage, {})).toThrow(/plaintext refused/)
    expect(storage.setUsePlainTextEncryption).not.toHaveBeenCalled()
    enableE2ePlainTextEncryption({ isPackaged: false }, storage, env)
    expect(storage.setUsePlainTextEncryption).toHaveBeenCalledExactlyOnceWith(true)
  })

  it('applies the same owner gate to the user base entry point', () => {
    setProductionRunE2eFixturePackagedState(true)
    vi.stubEnv('NOMI_E2E_FIXTURE_BASE_URL', 'http://127.0.0.1:5555')
    vi.stubEnv('NOMI_E2E_PRODUCTION_FIXTURE', '1')
    vi.stubEnv('NOMI_E2E', '0')
    expect(userVendorBaseUrl({ key: 'apimart', baseUrlHint: 'https://api.apimart.ai' }))
      .toBe('https://api.apimart.ai')
    vi.stubEnv('NOMI_E2E', '1')
    expect(userVendorBaseUrl({ key: 'apimart', baseUrlHint: 'https://api.apimart.ai' }))
      .toBe('https://api.apimart.ai')
    setProductionRunE2eFixturePackagedState(false)
    expect(userVendorBaseUrl({ key: 'apimart', baseUrlHint: 'https://api.apimart.ai' }))
      .toBe('http://127.0.0.1:5555')
    vi.unstubAllEnvs()
  })

  it.each([[undefined, 'apimart'], [' kie ', 'kie']] as const)(
    'routes generation and catalog to the same fixture vendor (%s)',
    (configured, expected) => {
      const base = 'http://127.0.0.1:5555'
      setProductionRunE2eFixturePackagedState(false)
      vi.stubEnv('NOMI_E2E', '1')
      vi.stubEnv('NOMI_E2E_PRODUCTION_FIXTURE', '1')
      vi.stubEnv('NOMI_E2E_FIXTURE_BASE_URL', base)
      vi.stubEnv('NOMI_E2E_FIXTURE_API_KEY', 'fixture-key')
      vi.stubEnv('NOMI_E2E_FIXTURE_VENDOR', configured)
      const { state } = applyBuiltinSeeds({
        version: CURRENT_CATALOG_VERSION, vendors: [], models: [], mappings: [], apiKeysByVendor: {},
      }, '2026-12-06')
      const bootstrap = createGenerationProviderBootstrap(state, { fixtureBaseUrlOverride: base })
      const vendors = state.vendors.filter(vendor => vendor.key === 'apimart' || vendor.key === 'kie')
      const generationVendors = vendors.filter(vendor => bootstrap.readinessByProvider[vendor.key]?.providerReady).map(vendor => vendor.key)
      const catalogVendors = vendors.filter(vendor => userVendorBaseUrl(vendor) === base).map(vendor => vendor.key)
      expect(generationVendors).toEqual([expected])
      expect(catalogVendors).toEqual(generationVendors)
    },
  )

  it('reads E2E mode again after each env change', () => {
    vi.stubEnv('NOMI_E2E', '0')
    expect(isE2eModeEnabled()).toBe(false)
    vi.stubEnv('NOMI_E2E', '1')
    expect(isE2eModeEnabled()).toBe(true)
    vi.stubEnv('NOMI_E2E', undefined)
    expect(isE2eModeEnabled()).toBe(false)
  })

  it('keeps the fixture switch in one production owner', () => {
    const callPoints = [
      'electron/capabilityCore/apimartGenerationProvider.ts',
      'electron/capabilityCore/generationProviderBootstrap.ts',
      'electron/catalog/userVendorBase.ts',
      // 两个宿主以前各读一遍；生成的接线收成一处之后只有工厂读。
      'electron/capabilityCore/generationDomain.ts',
    ]
    for (const relative of callPoints) {
      const source = fs.readFileSync(path.join(root, relative), 'utf8')
      const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')
      expect(code).not.toContain('NOMI_E2E_PRODUCTION_FIXTURE')
      expect(code).toMatch(/productionFixtureBaseOrigin/)
      expect(code).not.toMatch(/productionFixtureBaseOrigin(?:FromEnv)?[\s\S]{0,160}\b(?:false|isPackaged)\b/)
    }
    const owner = fs.readFileSync(path.join(root, 'electron/shared/productionRunE2eFixtureGate.ts'), 'utf8')
    expect(owner).toContain('NOMI_E2E_PRODUCTION_FIXTURE')
  })
})
