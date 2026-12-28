// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import '../../i18n'
import '../../ui/onboarding/OnboardingDrawer'
import { NomiColorSchemeProvider } from '../../theme/NomiColorSchemeProvider'
import { SettingsDialog } from './SettingsDialog'
import { useSettingsDialogController } from './useSettingsDialogController'
import { NOMI_OPEN_APIMART_CONNECT_EVENT } from '../../ui/onboarding/apimartConnectRoute'

const availability = vi.hoisted(() => ({ loading: false, hasUsableModelConnection: false }))
vi.mock('../../ui/onboarding/onboardingModelAvailability', async original => ({
  ...await original<typeof import('../../ui/onboarding/onboardingModelAvailability')>(),
  useOnboardingModelAvailability: () => availability,
}))
// Keep the real drawer, navigation, back buttons and settings controller. Supply no bridge.
vi.mock('../../ui/onboarding/useOnboardingDrawerCatalog', async original => ({
  ...await original<typeof import('../../ui/onboarding/useOnboardingDrawerCatalog')>(),
  useOnboardingDrawerCatalog: () => ({
    models: [], mappings: [], customCallScripts: new Map(),
    vendorMeta: new Map([['kie', {
      name: 'Demo', hasApiKey: false, enabled: false, authType: 'bearer', baseUrl: '', customCallOnly: false,
    }]]),
    dreaminaStatus: null, loaded: true, bridgeMissing: false, loadError: null, readOnly: null,
    reloadFromError: vi.fn(), refresh: vi.fn(),
  }),
}))

function Host() {
  const controller = useSettingsDialogController()
  return controller.opened ? (
    <SettingsDialog initialTab={controller.initialTab} initialSection={controller.initialSection}
      initialModelPageRequest={controller.modelPageRequest} onClose={controller.closeSettings} />
  ) : null
}

describe('settings destinations', () => {
  const scrollIntoView = HTMLElement.prototype.scrollIntoView
  let root: ReturnType<typeof createRoot>
  const select = (selector: string) => document.querySelector<HTMLElement>(selector)
  const click = async (selector: string) => {
    const target = select(selector)
    expect(target, selector).toBeTruthy()
    await act(async () => { target!.click() })
  }
  const open = async (detail: Record<string, string>) => {
    await act(async () => { window.dispatchEvent(new CustomEvent('nomi-open-settings', { detail })) })
  }
  const models = '[data-settings-tab-id="models"]'
  const ai = '[data-settings-tab-id="ai"]'
  const home = '[data-model-settings-page="home"]'
  const ways = '[data-model-home-action="other-ways"]'

  beforeEach(async () => {
    availability.loading = false
    availability.hasUsableModelConnection = false
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    vi.stubGlobal('nomiDesktop', undefined)
    vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
    vi.stubGlobal('matchMedia', () => ({
      matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {},
    }))
    if (!scrollIntoView) Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: vi.fn() })
    root = createRoot(document.body.appendChild(document.createElement('div')))
    await act(async () => root.render(
      <NomiColorSchemeProvider><MantineProvider env="test"><Host /></MantineProvider></NomiColorSchemeProvider>,
    ))
  })
  afterEach(async () => {
    await act(async () => root.unmount())
    document.body.replaceChildren()
    if (!scrollIntoView) Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView')
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('opens the requested AI subpage once and returns to the parent on reselect', async () => {
    await open({ tab: 'ai', section: 'model-box-subpage' })
    expect(select('[data-settings-section="model-box-subpage"]')).toBeTruthy()
    await click(ai)
    expect(select('[data-settings-section="ai-models"]')).toBeTruthy()
  })

  it.each([false, true])('returns to model home without remounting the workspace (switch=%s)', async switchTab => {
    await open({ tab: 'models' })
    const workspace = select('[data-settings-model-workspace]')
    await click(ways)
    expect(select('[data-model-settings-page="otherWays"]')).toBeTruthy()
    if (switchTab) await click(ai)
    await click(models)
    expect(select(home)).toBeTruthy()
    expect(select('[data-settings-model-workspace]')).toBe(workspace)
    await click(ways)
    await click('[data-model-settings-back]')
    expect(select(home)).toBeTruthy()
  })

  it('returns from an untouched key page and preserves an edited field on a tab round trip', async () => {
    await open({ tab: 'models', vendorKey: 'kie' })
    const field = '[data-model-connection-field="apiKey"]'
    expect(select(field)).toBeTruthy()
    await click(models)
    expect(select(home)).toBeTruthy()
    await open({ tab: 'models', vendorKey: 'kie' })
    const input = select(field) as HTMLInputElement
    await act(async () => {
      input.value = 'unsaved'
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await click(ai)
    await click(models)
    expect(select(field)).toBe(input)
    expect(input.value).toBe('unsaved')
  })

  it('does not replay a closed vendor request on the next plain open', async () => {
    await open({ tab: 'models', vendorKey: 'fixture-only' })
    expect(select('[data-model-settings-recovery]')).toBeTruthy()
    expect(select(home)).toBeNull()
    await click('[data-settings-close]')
    expect(select('[data-settings-dialog]')).toBeNull()
    await open({ tab: 'models' })
    expect(select(home)).toBeTruthy()
  })

  it('routes an unknown catalog to settings and only a known empty catalog to first connection', async () => {
    const connect = vi.fn()
    window.addEventListener(NOMI_OPEN_APIMART_CONNECT_EVENT, connect)
    try {
      availability.loading = true
      await open({ tab: 'ai' })
      await click('[data-settings-close]')
      const catalog = () => act(async () => { window.dispatchEvent(new CustomEvent('nomi-open-model-catalog')) })
      await catalog()
      expect(connect).not.toHaveBeenCalled()
      expect(select(home)).toBeTruthy()
      availability.loading = false
      await click('[data-settings-close]')
      await catalog()
      expect(connect).toHaveBeenCalledTimes(1)
    } finally {
      window.removeEventListener(NOMI_OPEN_APIMART_CONNECT_EVENT, connect)
    }
  })
})
