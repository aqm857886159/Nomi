// @vitest-environment jsdom
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { IntegrationSessionService } from '../../../electron/integrationCertification/integrationSession'
import { enqueueIntegrationHandoff, listIntegrationHandoffs, retireIntegrationHandoffs } from '../../../electron/integrationCertification/handoffQueue'
import type { IntegrationStage } from '../../../electron/shared/integrationContract'
import { resetCatalogStoreForTests } from '../../config/modelCatalogCache'
import type { DesktopHttpCertificationRun, IntegrationHandoff } from '../../desktop/onboardingBridgeTypes'
import i18n from '../../i18n'
import { AiAssistedOnboardingSection } from './AiAssistedOnboardingSection'
import type { ModelSettingsHomeConnection } from './ModelSettingsHome'
import { OnboardingDrawer } from './OnboardingDrawer'
import { useIntegrationHandoffs } from './useOnboardingDrawerCatalog'

const createdAt = '2026-12-20T09:00:00Z'
const run: DesktopHttpCertificationRun = {
  id: 'adapter', schemaVersion: 1, kind: 'http-api-provider',
  childRunRef: { runId: 'child', revisionDigest: 'revision' },
  vendorKey: 'relay--mini', lineageRootVendorKey: 'relay', vendorName: 'Relay',
  selectedModelKeys: ['model'], stage: 'failed', models: [], repairAttempt: 0, sourceUrls: [],
  createdAt, updatedAt: createdAt,
}

function usable(vendorKey: string): ModelSettingsHomeConnection {
  return {
    vendorKey, name: 'Relay', kind: 'api', onOpen: vi.fn(),
    models: [{ vendorKey, modelKey: 'model', labelZh: 'Model', enabled: true, kind: 'text', availability: { usable: true } }],
  }
}

let root: Root
const subscribers = new Set<() => void>()
const refresh = () => subscribers.forEach(callback => callback())
const subscribe = (callback: () => void) => {
  subscribers.add(callback)
  return () => subscribers.delete(callback)
}
const first: IntegrationHandoff = { requestId: 'one', ownerClientId: 'codex', sessionId: 'first', target: 'connection', revision: 2 }
let handoffs: IntegrationHandoff[]
const getSession = vi.fn()
const progress = () => document.querySelector<HTMLElement>('[data-assisted-onboarding-progress]')
const copy = () => document.querySelector<HTMLButtonElement>('[data-assisted-onboarding-copy]')

beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('matchMedia', () => Object.assign(new EventTarget(), { matches: true }))
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  handoffs = [first]
  vi.stubGlobal('nomiDesktop', { onboarding: {
    integrationHandoffList: async () => [...handoffs],
    integrationHandoffSubscribe: subscribe,
    integrationSessionGet: getSession,
  } })
  await i18n.changeLanguage('en')
  root = createRoot(document.body.appendChild(document.createElement('div')))
})

afterEach(async () => {
  act(() => root.unmount())
  document.body.replaceChildren()
  vi.useRealTimers()
  resetCatalogStoreForTests()
  getSession.mockReset()
  vi.unstubAllGlobals()
  await i18n.changeLanguage('zh-CN')
})

function Section(props: {
  runs: DesktopHttpCertificationRun[]
  connections: ModelSettingsHomeConnection[]
}) {
  const { assistedSession } = useIntegrationHandoffs(true, refresh, vi.fn())
  return <AiAssistedOnboardingSection session={assistedSession} {...props} />
}

async function renderSection(runs: DesktopHttpCertificationRun[], connections: ModelSettingsHomeConnection[] = []) {
  await act(async () => root.render(
    <MantineProvider env="test"><Section runs={runs} connections={connections} /></MantineProvider>,
  ))
}

function snapshot(stage: IntegrationStage, runId = 'child') {
  getSession.mockResolvedValue({ stage, childRunRef: { runId }, config: { name: 'Relay' }, blockingReason: { code: 'key_rejected' } })
}

function returnToGuide() {
  const label = i18n.t('onboardingProviders.assistedOnboarding.progress.returnToGuide')
  const button = Array.from(document.querySelectorAll('button')).find(item => item.textContent === label)
  expect(button).toBeDefined()
  act(() => button!.click())
  expect(progress()).toBeNull()
  expect(copy()?.closest('details')?.open).toBe(true)
  expect(copy()?.disabled).toBe(false)
  expect(copy()?.closest('details')?.dataset.modelHomeAssistedOnboarding).toBe('codex')
}

it.each(['en', 'zh-CN'])('shows cancellation without a red failure and returns to the initiating assistant’s guide (%s)', async locale => {
  await i18n.changeLanguage(locale)
  snapshot('cancelled')
  await renderSection([{ ...run, stage: 'cancelled' }])
  expect(progress()?.dataset.assistedOnboardingProgress).toBe('cancelled')
  expect(progress()?.querySelector('[class*="danger"]')).toBeNull()
  expect(progress()?.textContent).toContain(i18n.t('onboardingProviders.assistedOnboarding.progress.cancelledHint'))
  returnToGuide()
})

it.each([
  ['failed', ''],
  ['failed', 'purged'],
  ['partial', 'purged'],
] as const)('keeps the reason and a way back when %s has no matching run (%s)', async (stage, id) => {
  snapshot(stage, id)
  await renderSection([{ ...run, childRunRef: { ...run.childRunRef, runId: '' } }], [usable(run.vendorKey)])
  expect(progress()?.dataset.assistedOnboardingProgress).toBe('failed')
  expect(progress()?.querySelector('[class*="danger"]')).toBeTruthy()
  expect(progress()?.textContent).toContain('key_rejected')
  expect(progress()?.textContent).toContain('API key')
  returnToGuide()
})

it('keeps the guide on refresh but shows the next live session', async () => {
  snapshot('cancelled', '')
  await renderSection([])
  returnToGuide()
  await act(async () => refresh())
  expect(progress()).toBeNull()
  handoffs.push({ ...first, requestId: 'two', sessionId: 'second' })
  getSession.mockImplementation(async id => id === 'second' ? { stage: 'certifying' } : { stage: 'cancelled' })
  await act(async () => refresh())
  expect(progress()?.dataset.assistedOnboardingProgress).toBe('running')
  expect(progress()?.querySelector('button')).toBeNull()
  expect(copy()).toBeNull()
  const retry = progress()
  handoffs.pop()
  await act(async () => refresh())
  expect(progress()).toBe(retry)
  expect(progress()?.dataset.assistedOnboardingProgress).toBe('running')
})

it.each([
  { legacy: false, readyInWizard: false },
  { legacy: true, readyInWizard: false },
  { legacy: true, readyInWizard: true },
])('keeps the live retry across the drawer credential page (legacy=$legacy, readyInWizard=$readyInWizard)', async ({ legacy, readyInWizard }) => {
  vi.useFakeTimers()
  vi.stubEnv('NOMI_CAPABILITY_DIR', fs.mkdtempSync(path.join(os.tmpdir(), 'nomi-retry-')))
  const service = new IntegrationSessionService({
    enqueueHandoff: enqueueIntegrationHandoff,
    retireHandoff: retireIntegrationHandoffs,
  })
  const open = (name: string) => {
    const session = service.begin({ kind: 'http-api-provider', name, baseUrl: 'https://relay.example' }, 'codex')
    return service.openCredentials(session.id, session.revision, 'codex')
  }
  const queue = () => listIntegrationHandoffs().map(entry => entry.sessionId)
  vi.stubGlobal('nomiDesktop', {
    modelCatalog: { snapshot: async () => ({ revision: 1, vendors: [], models: [], mappings: [] }) },
    onboarding: {
      integrationHandoffList: async () => listIntegrationHandoffs(),
      integrationHandoffSubscribe: subscribe,
      integrationSessionGet: async (id: string) => service.get(id),
    },
  })
  const drawer = () => act(async () => root.render(<MantineProvider env="test"><OnboardingDrawer /></MantineProvider>))
  const back = () => document.querySelector<HTMLButtonElement>('[data-model-settings-back]')
  const original = open('Original')
  const [persisted] = listIntegrationHandoffs()
  await drawer()
  expect(document.querySelector('input[value="Original"]')).toBeTruthy()
  service.cancel(original.id, original.revision, 'codex')
  await act(async () => refresh())
  await act(async () => root.render(null))
  // Restore exactly what an older release left on disk, even after cancel learns to retire it.
  if (legacy) enqueueIntegrationHandoff(persisted)
  const stale = legacy ? [original.id] : []
  expect(queue()).toEqual(stale)
  await drawer()
  expect(back()).toBeNull()
  expect(progress()).toBeNull()
  expect(copy()).toBeTruthy()

  const retry = open('Retry')
  expect(retry.id).not.toBe(original.id)
  expect(queue()).toEqual([...stale, retry.id])
  await act(async () => refresh())
  expect(document.querySelector('input[value="Retry"]')).toBeTruthy()
  if (!readyInWizard) {
    await act(async () => back()!.click())
    expect(progress()?.textContent).toContain('Retry')
    expect(progress()?.querySelector('[data-assisted-progress-step="credential"]')?.getAttribute('data-assisted-progress-state')).toBe('active')
  }
  const running = progress()
  service.markCredentialReady(retry.id, 'ref', 'codex')
  expect(queue()).toEqual(stale)
  await act(async () => refresh())
  if (readyInWizard) await act(async () => back()!.click())
  await act(async () => { await vi.advanceTimersByTimeAsync(1500) })
  expect(service.get(retry.id).stage).toBe('draft')
  if (!readyInWizard) expect(progress()).toBe(running)
  expect(progress()?.dataset.assistedOnboardingProgress).toBe('running')
  expect(progress()?.textContent).toContain('Retry')
  expect(progress()?.querySelector('[data-assisted-progress-state="active"]')?.getAttribute('data-assisted-progress-step')).toBe('session')
})

it('returns completed sessions to the guide even without a run', async () => {
  snapshot('completed', '')
  await renderSection([])
  expect(getSession).toHaveBeenCalledWith('first')
  expect(progress()).toBeNull()
  expect(copy()).toBeTruthy()
})

it('retires a failed child only when its own connection becomes usable', async () => {
  snapshot('failed')
  await renderSection([run], [usable('other'), usable('relay--pro')])
  expect(progress()?.dataset.assistedOnboardingProgress).toBe('failed')
  await renderSection([run], [usable(run.vendorKey)])
  expect(progress()).toBeNull()
  expect(copy()).toBeTruthy()
})

it('does not retire a failed run with no selected models', async () => {
  snapshot('failed', run.id)
  await renderSection([{ ...run, selectedModelKeys: [] }], [usable(run.vendorKey)])
  expect(progress()?.dataset.assistedOnboardingProgress).toBe('failed')
})
