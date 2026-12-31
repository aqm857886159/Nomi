// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import '../../i18n'
import '../../ui/onboarding/OnboardingDrawer'
import { NomiColorSchemeProvider } from '../../theme/NomiColorSchemeProvider'
import { NOMI_OVERLAY_Z_INDEX } from '../../design/overlayLayers'
import { SettingsDialog } from './SettingsDialog'
import { useSettingsDialogController } from './useSettingsDialogController'
import { NOMI_OPEN_APIMART_CONNECT_EVENT } from '../../ui/onboarding/apimartConnectRoute'
import { handleCapabilityApply } from '../capability/capabilityApplyHandler'
import { createProjectCanvasReadSurfaceCoordinator, registerProjectCanvasReadSurfaceCoordinator } from '../project/projectCanvasReadSurface'
import type { CanvasReadSurfaceBridge } from '../../../electron/shared/surfacePortBinding'
import { MODEL_SETUP_OPEN_CAPABILITY } from '../../../electron/shared/agentCapabilities/modelSetup'

const availability = vi.hoisted(() => ({ loading: false, hasUsableModelConnection: false }))
const catalog = vi.hoisted(() => {
  const demo = { name: 'Demo', hasApiKey: false, enabled: false, authType: 'bearer', baseUrl: '', customCallOnly: false }
  const rows = new Map([['kie', demo]])
  return { rows, demo, loaded: true, read: vi.fn(() => rows) }
})
vi.mock('../../ui/onboarding/onboardingModelAvailability', async original => ({
  ...await original<typeof import('../../ui/onboarding/onboardingModelAvailability')>(),
  useOnboardingModelAvailability: () => availability,
}))
// Keep the real drawer, navigation, back buttons and settings controller. Supply no bridge.
vi.mock('../../ui/onboarding/useOnboardingDrawerCatalog', async original => ({
  ...await original<typeof import('../../ui/onboarding/useOnboardingDrawerCatalog')>(),
  useOnboardingDrawerCatalog: () => ({
    models: [], mappings: [], customCallScripts: new Map(),
    vendorMeta: catalog.read(),
    dreaminaStatus: null, loaded: catalog.loaded, bridgeMissing: false, loadError: null, readOnly: null,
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
    catalog.loaded = true
    catalog.read.mockReset().mockReturnValue(catalog.rows)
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

  const setup = async (provider?: string) => {
    let reply!: Promise<unknown>
    await act(async () => { reply = handleCapabilityApply('settings.open-model-provider', { provider }) })
    return MODEL_SETUP_OPEN_CAPABILITY.outputSchema.parse(await reply)
  }

  it('opens the matching platform by its catalog name before a project is open', async () => {
    expect(await setup('Demo')).toEqual({ opened: true, focusedVendorKey: 'kie' })
    expect(select('[data-model-settings-page="platformConnect"] [data-model-connection-field="apiKey"]')).toBeTruthy()
  })

  it('lands on an existing custom connection with a project open', async () => {
    const coordinator = createProjectCanvasReadSurfaceCoordinator({
      createSurfaceInstanceId: () => 'settings-fixture',
      getSurfaceBridge: () => ({
        suspend: async () => ({ suspension: {} }),
        commitCanvasRead: async ({ projectId }: { projectId: string }) => ({ binding: { binding: {
          projectId, immutableProjectUuid: '11111111-1111-4111-8111-111111111111', projectGeneration: 1,
        } } }),
      } as unknown as CanvasReadSurfaceBridge),
    })
    const unregister = registerProjectCanvasReadSurfaceCoordinator(coordinator)
    try {
      await coordinator.beginHydration().commitCanvasRead('project-fixture')
      catalog.read.mockReturnValue(new Map([['custom-demo', catalog.demo]]))
      expect(await setup('custom-demo')).toEqual({ opened: true, focusedVendorKey: 'custom-demo' })
      expect(select('[data-model-settings-page="connection"][data-model-settings-vendor="custom-demo"]')).toBeTruthy()
    } finally { unregister() }
  })

  it('does not turn unknown or ambiguous names into a connection', async () => {
    catalog.read.mockReturnValue(new Map([...catalog.rows, ['other', catalog.demo]]))
    for (const hint of ['not-a-vendor', 'Demo']) {
      expect(await setup(hint)).toEqual({ opened: true, reason: 'vendor_not_found' })
      expect(select(home)).toBeTruthy()
    }
    expect(await setup()).toEqual({ opened: true })
  })

  it('does not certify a replacement between route selection and display, even under the same key', async () => {
    catalog.read.mockReturnValueOnce(catalog.rows)
      .mockReturnValue(new Map([['kie', { ...catalog.demo, baseUrl: 'https://changed.invalid' }]]))
    expect(await setup('kie')).toEqual({ opened: true, reason: 'vendor_changed' })
  })

  it('only acknowledges the request that survived a second open', async () => {
    let first!: Promise<unknown>
    let second!: Promise<unknown>
    await act(async () => {
      first = handleCapabilityApply('settings.open-model-provider', { provider: 'kie' })
      second = handleCapabilityApply('settings.open-model-provider', { provider: 'missing' })
    })
    expect(await first).toEqual({ opened: false, reason: 'request_replaced' })
    expect(await second).toEqual({ opened: true, reason: 'vendor_not_found' })
    expect(select(home)).toBeTruthy()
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
    expect(await setup('Demo')).toEqual({ opened: false, reason: 'request_replaced' })
    expect(select(ai)?.getAttribute('aria-current')).toBe('page')
    await click(models)
    expect(select(field)).toBe(input)
    expect(input.value).toBe('unsaved')
  })

  it('keeps a keyless draft even when no text field was edited', async () => {
    await open({ tab: 'models' })
    await click(ways)
    await click('[data-model-home-action="custom-api"]')
    const toggle = '[data-model-settings-page="add"] input[type="checkbox"]'
    const input = select(toggle) as HTMLInputElement
    await click(toggle)
    expect(input.checked).toBe(true)
    expect(await setup('Demo')).toEqual({ opened: false, reason: 'request_replaced' })
    expect(select(toggle)).toBe(input)
    expect(input.checked).toBe(true)
    await click(toggle)
    expect(await setup('Demo')).toEqual({ opened: true, focusedVendorKey: 'kie' })
  })

  const showEditor = () => {
    const editor = document.body.appendChild(document.createElement('section'))
    editor.setAttribute('role', 'dialog')
    editor.style.zIndex = String(NOMI_OVERLAY_Z_INDEX.dialog)
    // jsdom has no layout. The editor is a visible Portal sibling of the settings window.
    Object.defineProperty(editor, 'getClientRects', { value: () => [new DOMRect(0, 0, 600, 400)] })
    return editor
  }

  it('does not claim or replace a connection covered by a settings editor', async () => {
    await open({ tab: 'models' })
    const editor = showEditor()
    const input = editor.appendChild(document.createElement('input'))
    input.dataset.settingsUnsaved = 'true'
    input.value = 'my unsaved edits'
    const interrupted = { opened: false, reason: 'request_replaced' }
    expect(await setup('Demo')).toEqual(interrupted)
    expect(select(home)).toBeTruthy()
    expect(await setup()).toEqual(interrupted)
    expect(input.value).toBe('my unsaved edits')
    editor.remove()
    expect(await setup('Demo')).toEqual({ opened: true, focusedVendorKey: 'kie' })
  })

  it('stops a pending selection if an editor opens while the catalog loads', async () => {
    catalog.loaded = false
    let reply!: Promise<unknown>
    await act(async () => { reply = handleCapabilityApply('settings.open-model-provider', { provider: 'Demo' }) })
    const editor = showEditor()
    catalog.loaded = true
    await act(async () => root.render(
      <NomiColorSchemeProvider><MantineProvider env="test"><Host /></MantineProvider></NomiColorSchemeProvider>
    ))
    expect(await reply).toEqual({ opened: false, reason: 'request_replaced' })
    expect(select('[data-model-connection-field="apiKey"]')).toBeNull()
    editor.remove()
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
