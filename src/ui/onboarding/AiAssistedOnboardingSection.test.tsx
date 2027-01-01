// @vitest-environment jsdom
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { safeStorage } from 'electron'
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createRuntimeIntegrationSessionService } from '../../../electron/integrationCertification/integrationSessionRuntimeInstall'
import { enqueueIntegrationHandoff, listIntegrationHandoffs } from '../../../electron/integrationCertification/handoffQueue'
import { ConnectionCertificationService } from '../../../electron/integrationCertification/service'
import type { IntegrationStage } from '../../../electron/shared/integrationContract'
import { resetCatalogStoreForTests } from '../../config/modelCatalogCache'
import type { DesktopHttpCertificationRun, IntegrationHandoff } from '../../desktop/onboardingBridgeTypes'
import i18n from '../../i18n'
import { AiAssistedOnboardingSection } from './AiAssistedOnboardingSection'
import type { ModelSettingsHomeConnection } from './ModelSettingsHome'
import { OnboardingDrawer } from './OnboardingDrawer'
import * as catalogHooks from './useOnboardingDrawerCatalog'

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
const subscribers = new Set<(event?: unknown) => void>()
const refresh = (event?: unknown) => subscribers.forEach(callback => callback(event))
const subscribe = (callback: (event?: unknown) => void) => {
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
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  await i18n.changeLanguage('zh-CN')
})

function Section(props: {
  runs: DesktopHttpCertificationRun[]
  connections: ModelSettingsHomeConnection[]
}) {
  const { assistedSession } = catalogHooks.useIntegrationHandoffs(true, refresh, vi.fn())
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

async function cancelTrackedSession(runs: DesktopHttpCertificationRun[]) {
  vi.useFakeTimers()
  snapshot('certifying')
  await renderSection(runs)
  expect(progress()?.dataset.assistedOnboardingProgress).toBe('running')
  snapshot('cancelled', runs.length ? 'child' : '')
  await act(async () => { await vi.advanceTimersByTimeAsync(1500) })
}

it.each(['en', 'zh-CN'])('shows cancellation without a red failure and returns to the initiating assistant’s guide (%s)', async locale => {
  await i18n.changeLanguage(locale)
  await cancelTrackedSession([{ ...run, stage: 'cancelled' }])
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
  await cancelTrackedSession([])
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

it('keeps an inline failure with the request that issued it across page changes', () => {
  let first!: (reason: string, message: string) => void
  function Page({ id }: { id: number }) {
    const { reportError, message } = catalogHooks.useOnboardingPageFeedback({
      type: 'connection', vendorKey: 'shared', workflowRequestId: id, workflowModelKey: 'a',
    })
    if (id === 1) first = reportError
    return <output>{message}</output>
  }
  const show = (id: number) => act(() => root.render(<Page id={id} />))
  show(1)
  show(2)
  act(() => first('retry', 'first only'))
  expect(document.querySelector('output')?.textContent).toBe('')
  show(1)
  expect(document.querySelector('output')?.textContent).toBe('first only')
})

const drawer = () => act(async () => root.render(<MantineProvider env="test"><OnboardingDrawer /></MantineProvider>))
const back = () => document.querySelector<HTMLButtonElement>('[data-model-settings-back]')
const keyInput = () => document.querySelector<HTMLInputElement>('input[type="password"]')
const saveButton = () => Array.from(document.querySelectorAll('button')).find(item => item.textContent === i18n.t('modelSetup.saveConnection'))!

function fill(input: HTMLInputElement, value: string) {
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

function enterKey(value: string) {
  fill(keyInput()!, value)
  expect(saveButton().disabled).toBe(false)
}

function installDrawer(vendors: { key: string; name: string; baseUrlHint: string; hasApiKey: boolean }[] = []) {
  vi.useFakeTimers()
  vi.stubEnv('NOMI_CAPABILITY_DIR', fs.mkdtempSync(path.join(os.tmpdir(), 'nomi-retry-')))
  vi.spyOn(safeStorage, 'isEncryptionAvailable').mockReturnValue(true)
  const certification = new ConnectionCertificationService()
  const candidates: Awaited<ReturnType<typeof certification.discoverHttpModels>> = [{
    modelKey: 'model', label: 'Model', kind: 'text', modes: ['chat'], evidence: ['remote'], classification: 'supported', estimatedCalls: 1,
  }]
  const discover = vi.spyOn(certification, 'discoverHttpModels').mockResolvedValue(candidates)
  const service = createRuntimeIntegrationSessionService({
    certification, runTask: vi.fn(), fetchTaskResult: vi.fn(),
  })
  const open = (name: string, baseUrl = 'https://relay.example') => {
    const session = service.begin({ kind: 'http-api-provider', name, baseUrl }, 'codex')
    return service.openCredentials(session.id, session.revision, 'codex')
  }
  const queue = () => listIntegrationHandoffs().map(entry => entry.sessionId)
  const list = vi.fn(async () => listIntegrationHandoffs())
  getSession.mockImplementation(async (id: string) => service.get(id))
  vi.stubGlobal('nomiDesktop', {
    modelCatalog: { snapshot: async () => ({ revision: 1, vendors, models: [], mappings: [] }) },
    onboarding: {
      integrationHandoffList: list,
      integrationHandoffSubscribe: subscribe,
      integrationSessionGet: getSession,
      integrationSessionSaveCredential: async ({ sessionId, expectedRevision, apiKey }: { sessionId: string; expectedRevision: number; apiKey: string }) => {
        const saved = service.saveCredential(sessionId, expectedRevision, 'nomi', apiKey)
        return service.propose(saved.id, saved.revision, saved.ownerClientId, {})
      },
    },
  })
  return { open, queue, list, service, discover, candidates }
}

it('locks the displayed credential target so an OpenAI preset cannot send its key to the relay', async () => {
  const { open, discover } = installDrawer()
  const relay = open('Relay A', 'https://original.example')
  await drawer()
  const preset = Array.from(document.querySelectorAll('button')).find(item => item.textContent === 'OpenAI')
  act(() => preset?.click())
  const name = document.querySelector<HTMLInputElement>(`input[placeholder="${i18n.t('modelSetup.vendorNamePlaceholder')}"]`)
  expect.soft(name?.value).toBe('Relay A')
  expect.soft(name?.readOnly).toBe(true)
  expect.soft(document.querySelector<HTMLInputElement>('input[value="https://original.example"]')?.readOnly).toBe(true)
  const foreignMarker = 'synthetic-openai-only'
  enterKey(name?.value === 'OpenAI' ? foreignMarker : 'synthetic-relay-only')
  await act(async () => saveButton().click())
  expect(discover).toHaveBeenCalledTimes(1)
  const [[request]] = discover.mock.calls
  expect(JSON.stringify(request.headers)).not.toContain(foreignMarker)
  expect(request).toMatchObject({ baseUrl: relay.config.baseUrl, headers: { Authorization: 'Bearer synthetic-relay-only' } })
})

it.each(['manual', 'existing'] as const)('restores the interrupted %s draft when a credential handoff closes', async entry => {
  const { open, service } = installDrawer([{ key: 'saved', name: 'Saved', baseUrlHint: 'https://saved.example', hasApiKey: true }])
  await drawer()
  const click = (selector: string) => act(() => document.querySelector<HTMLElement>(selector)!.click())
  if (entry === 'manual') {
    click('[data-model-home-action="other-ways"]')
    click('[data-model-home-action="custom-api"]')
  } else {
    click('[data-model-home-connection="saved"]')
    click(`button[aria-label="${i18n.t('onboardingProviders.workspace.addOtherModels')}"]`)
  }
  const placeholder = entry === 'manual' ? i18n.t('modelSetup.vendorNamePlaceholder') : i18n.t('onboardingProviders.modelControls.manualPlaceholder')
  const draft = () => document.querySelector<HTMLInputElement>(`input[placeholder="${placeholder}"]`)
  fill(draft()!, 'unfinished-draft')
  if (entry === 'manual') fill(keyInput()!, 'synthetic-manual-only')
  const session = open('Incoming')
  await act(async () => refresh())
  expect(document.querySelector('input[value="Incoming"]')).toBeTruthy()
  expect(keyInput()?.value).toBe('')
  if (entry === 'manual') act(() => back()!.click())
  else {
    service.markCredentialReady(session.id, 'ref', 'codex')
    await act(async () => refresh())
  }
  expect(draft()?.value).toBe('unfinished-draft')
  if (entry === 'manual') expect(keyInput()?.value).toBe('synthetic-manual-only')
  act(() => back()!.click())
  expect(document.querySelector('[data-model-settings-page]')?.getAttribute('data-model-settings-page'))
    .toBe(entry === 'manual' ? 'otherWays' : 'connection')
})

it('preserves unsaved saved-vendor key and endpoint edits across an interrupting credential handoff', async () => {
  const { open, service } = installDrawer([{ key: 'saved', name: 'Saved', baseUrlHint: 'https://saved.example', hasApiKey: true }])
  await drawer()
  const click = (selector: string) => act(() => { document.querySelector<HTMLElement>(selector)!.click() })
  click('[data-model-home-connection="saved"]')
  expect(document.querySelector('[data-model-settings-page="connection"]')).toBeTruthy()
  const editAddressBtn = document.querySelector<HTMLButtonElement>(`button[aria-label="${i18n.t('onboardingProviders.vendorCard.editAddressAria', { name: 'Saved' })}"]`)
  if (editAddressBtn) await act(async () => editAddressBtn.click())
  const keyField = () => document.querySelector<HTMLInputElement>(`input[placeholder="${i18n.t('onboardingProviders.customVendor.newKeyPlaceholder')}"]`)
  const addressField = () => document.querySelector<HTMLInputElement>(`input[aria-label="${i18n.t('onboardingProviders.vendorCard.addressAria', { name: 'Saved' })}"]`)
  if (keyField()) fill(keyField()!, 'synthetic-replacement-key')
  if (addressField()) fill(addressField()!, 'https://unsaved-relay.example/v1')
  const hadKey = Boolean(keyField())
  const hadAddress = Boolean(addressField())
  expect(hadKey || hadAddress).toBe(true)

  const session = open('Interrupting')
  await act(async () => refresh())
  expect(document.querySelector('input[value="Interrupting"]')).toBeTruthy()
  service.markCredentialReady(session.id, 'ref', 'codex')
  await act(async () => refresh())
  expect(document.querySelector('[data-model-settings-page="connection"]')).toBeTruthy()
  if (hadKey) expect(keyField()?.value).toBe('synthetic-replacement-key')
  if (hadAddress) expect(addressField()?.value).toBe('https://unsaved-relay.example/v1')
})

it('keeps B’s progress on home when an unrelated verification list resolves after B retires', async () => {
  const { open, service, discover, list, queue } = installDrawer()
  const other = service.begin({ kind: 'comfyui-workflow', name: 'Other' }, 'nomi')
  const retry = open('Relay B')
  await drawer()
  let finishDiscover!: () => void
  discover.mockImplementationOnce(() => new Promise(resolve => { finishDiscover = () => resolve([]) }))
  enterKey('synthetic-retry-only')
  await act(async () => saveButton().click())

  let finishDelayedList!: () => void
  enqueueIntegrationHandoff({ target: 'verification', sessionId: other.id, ownerClientId: 'nomi', revision: other.revision })
  list.mockImplementationOnce(() => new Promise(resolve => { finishDelayedList = () => resolve(listIntegrationHandoffs()) }))
  await act(async () => refresh({ action: 'added', sessionId: other.id, target: 'verification' }))
  await act(async () => finishDiscover())
  await act(async () => refresh({ action: 'retired', sessionId: retry.id, target: 'credential' }))
  await act(async () => finishDelayedList())
  await act(async () => { await vi.advanceTimersByTimeAsync(1500) })

  expect(queue()).toEqual([other.id])
  expect(document.querySelector('[data-model-settings-page="home"]')).toBeTruthy()
  expect(progress()?.dataset.assistedOnboardingProgress).toBe('running')
  expect(progress()?.textContent).toContain('Relay B')
  expect(progress()?.querySelector('[data-connection-save-notice]')?.textContent).toContain(i18n.t('modelSetup.credentialSavedNoModels'))
})

it.each(['completed', 'failed'])('keeps A pending after B is %s and only retires B on completion or explicit return', async stage => {
  const navigation = vi.spyOn(catalogHooks, 'useIntegrationHandoffNavigation')
  const a = { ...first, ownerClientId: 'nomi', target: 'verification' as const }
  const b = { ...a, requestId: 'two', sessionId: 'second' }
  handoffs = [a, b]
  const ready = (id: string) => ({
    id, kind: 'comfyui-workflow', ownerClientId: 'nomi', stage: 'ready_to_certify', revision: 2, config: { name: id },
  })
  const vendors = ['comfyui-local', 'comfyui-local-2'].map(key => ({
    key, name: key, enabled: false, baseUrlHint: 'http://localhost:8188',
  }))
  const start = vi.fn(async () => ({ ...ready(b.sessionId), stage, revision: 3 }))
  const ack = vi.fn(async (requestId: string) => {
    handoffs = handoffs.filter(item => item.requestId !== requestId)
    return { ok: true }
  })
  vi.stubGlobal('nomiDesktop', {
    modelCatalog: { snapshot: async () => ({ revision: 1, vendors, models: [], mappings: [] }) },
    onboarding: {
      integrationHandoffList: async () => [...handoffs],
      integrationSessionGet: async (id: string) => ready(id),
      integrationSessionStartSelfCheck: start,
      integrationHandoffAck: ack,
    },
  })
  await drawer()
  await act(async () => navigation.mock.results.at(-1)!.value.openVerificationHandoff({ vendorKey: vendors[1].key, handoff: b }))
  const action = () => document.querySelector<HTMLButtonElement>('[data-self-check-start]')
  await act(async () => action()!.click())
  if (stage === 'failed') {
    expect(ack).not.toHaveBeenCalled()
    expect(action()?.disabled).toBe(true)
    await act(async () => document.querySelector<HTMLButtonElement>('[data-self-check-back]')!.click())
    expect(document.querySelector('[data-model-settings-page="connection"]')?.getAttribute('data-model-settings-vendor')).toBe(vendors[1].key)
  }
  expect(ack).toHaveBeenCalledExactlyOnceWith(b.requestId)
  expect(start).toHaveBeenCalledExactlyOnceWith({ sessionId: b.sessionId, expectedRevision: b.revision })
  expect(handoffs).toEqual([a])
  expect(action()).toBeNull()
  await act(async () => root.render(<MantineProvider env="test"><OnboardingDrawer homeRequest={1} /></MantineProvider>))
  expect(action()?.disabled).toBe(false)
  expect(document.body.textContent).toContain(a.sessionId)
})

it.each([false, true])('shows B’s progress and empty discovery on home over an unrelated pending self-check (early retirement=%s)', async early => {
  const { open, service, discover, queue } = installDrawer()
  const other = service.begin({ kind: 'comfyui-workflow', name: 'Other' }, 'nomi')
  enqueueIntegrationHandoff({ target: 'verification', sessionId: other.id, ownerClientId: 'nomi', revision: other.revision })
  await drawer()
  expect(document.querySelector('[data-model-settings-page="selfCheck"]')).toBeTruthy()
  const retry = open('Relay B')
  await act(async () => refresh())
  let finish!: () => void
  discover.mockImplementationOnce(() => new Promise(resolve => { finish = () => resolve([]) }))
  enterKey('synthetic-retry-only')
  await act(async () => saveButton().click())
  if (early) await act(async () => refresh({ action: 'retired', sessionId: retry.id, target: 'credential' }))
  await act(async () => finish())
  await act(async () => { await vi.advanceTimersByTimeAsync(1500) })
  expect(queue()).toEqual([other.id])
  expect(document.querySelector('[data-model-settings-page="home"]')).toBeTruthy()
  expect(progress()?.dataset.assistedOnboardingProgress).toBe('running')
  expect(progress()?.textContent).toContain('Relay B')
  expect(progress()?.querySelector('[data-connection-save-notice]')?.textContent).toContain(i18n.t('modelSetup.credentialSavedNoModels'))
  await act(async () => root.render(null))
  await drawer()
  expect(document.querySelector('[data-model-settings-page="selfCheck"]')).toBeTruthy()
})

it('rejects B’s stale credential snapshot while its retirement list is delayed and keeps live A', async () => {
  const { open, service, list } = installDrawer()
  const original = open('Live A')
  await drawer()
  service.markCredentialReady(original.id, 'ref', 'codex')
  await act(async () => refresh())
  expect(progress()?.textContent).toContain('Live A')

  const retry = open('Cancelled B', 'https://retry.example')
  let resolveSnapshot!: (value: unknown) => void
  getSession.mockReturnValueOnce(new Promise(resolve => { resolveSnapshot = resolve }))
  await act(async () => refresh())
  expect(getSession).toHaveBeenLastCalledWith(retry.id)
  expect(retry.stage).toBe('needs_credential')
  service.cancel(retry.id, retry.revision, 'codex')
  let finishList!: () => void
  list.mockImplementationOnce(() => new Promise(resolve => { finishList = () => resolve(listIntegrationHandoffs()) }))
  await act(async () => refresh({ action: 'retired', sessionId: retry.id, target: 'credential' }))
  await act(async () => resolveSnapshot(retry))
  expect.soft(keyInput()).toBeNull()
  expect.soft(progress()?.textContent).toContain('Live A')
  await act(async () => finishList())
  await act(async () => { await vi.advanceTimersByTimeAsync(1500) })
  expect(keyInput()).toBeNull()
  expect(progress()?.textContent).toContain('Live A')
  expect(progress()?.dataset.assistedOnboardingProgress).toBe('running')
})

it.each([true, false])('isolates credentials across vendors in the same drawer, through discovery headers (cancel=%s)', async cancelled => {
  const { open, service, discover } = installDrawer()
  const original = open('Original', 'https://original.example')
  await drawer()
  const originalInput = keyInput()
  const marker = 'synthetic-original-marker'
  enterKey(marker)
  // A single refresh can replace the target, even while both requests are still listed.
  if (cancelled) service.cancel(original.id, original.revision, 'codex')
  const retry = open('Retry', 'https://retry.example')
  await act(async () => refresh())
  expect(document.querySelector('input[value="https://retry.example"]')).toBeTruthy()
  expect.soft(keyInput()).not.toBe(originalInput)
  expect.soft(keyInput()?.value).toBe('')
  expect.soft(saveButton().disabled).toBe(true)
  enterKey(keyInput()!.value + 'synthetic-retry-only')
  await act(async () => saveButton().click())
  expect(discover).toHaveBeenCalledTimes(1)
  for (const [request] of discover.mock.calls) {
    expect(JSON.stringify(request.headers)).not.toContain(marker)
    expect(request).toMatchObject({ baseUrl: retry.config.baseUrl, headers: { Authorization: 'Bearer synthetic-retry-only' } })
  }
  await act(async () => refresh())
  expect(keyInput()).toBeNull()
  expect(progress()?.textContent).toContain('Retry')
})

it('saves the retry directly back to its running progress in the same drawer', async () => {
  const { open, service, queue } = installDrawer()
  const original = open('Original')
  await drawer()
  expect(document.querySelector('input[value="Original"]')).toBeTruthy()
  service.cancel(original.id, original.revision, 'codex')
  await act(async () => refresh())
  expect.soft(keyInput()).toBeNull()
  const retry = open('Retry')
  await act(async () => refresh())
  expect(document.querySelector('input[value="Retry"]')).toBeTruthy()
  enterKey('synthetic-retry-only')
  await act(async () => saveButton().click())
  expect(queue()).toEqual([])
  expect(service.get(retry.id).stage).toBe('needs_selection')
  expect(back()).toBeNull()
  expect(document.querySelector('[data-model-settings-page="home"]')).toBeTruthy()
  expect(progress()?.dataset.assistedOnboardingProgress).toBe('running')
  expect(progress()?.textContent).toContain('Retry')
})

it('keeps discovery feedback on home when the request retires before discovery finishes', async () => {
  const { open, discover } = installDrawer()
  let finish!: () => void
  discover.mockImplementationOnce(() => new Promise(resolve => { finish = () => resolve([]) }))
  open('Retry')
  await drawer()
  enterKey('synthetic-retry-only')
  await act(async () => saveButton().click())
  await act(async () => refresh())
  expect(keyInput()).toBeNull()
  await act(async () => finish())
  await act(async () => { await vi.advanceTimersByTimeAsync(1500) })
  expect(progress()?.textContent).toContain(i18n.t('modelSetup.credentialSavedNoModels'))
})

it('does not let a late save from a retired wizard close the next credential page', async () => {
  const { open, discover, candidates } = installDrawer()
  let finish!: () => void
  discover.mockImplementationOnce(() => new Promise(resolve => { finish = () => resolve(candidates) }))
  open('Original')
  await drawer()
  enterKey('synthetic-original-only')
  await act(async () => saveButton().click())
  open('Retry', 'https://retry.example')
  await act(async () => refresh())
  expect(document.querySelector('input[value="Retry"]')).toBeTruthy()
  await act(async () => finish())
  expect(document.querySelector('input[value="Retry"]')).toBeTruthy()
  expect(keyInput()?.value).toBe('')
})

it.each(['ready', 'cancelled', 'stale-cancelled', 'superseded'] as const)('handles a delayed first session query after retirement (%s)', async outcome => {
  const { open, service, queue } = installDrawer()
  const original = open('Original')
  const [legacy] = listIntegrationHandoffs()
  service.cancel(original.id, original.revision, 'codex')
  enqueueIntegrationHandoff(legacy)
  expect(queue()).toEqual([original.id])
  await drawer()
  expect(progress()).toBeNull()

  const retry = open('Retry')
  expect(queue()).toEqual([original.id, retry.id])
  let resolve!: (value: unknown) => void
  getSession.mockReturnValueOnce(new Promise(done => { resolve = done }))
  await act(async () => refresh())
  expect(getSession).toHaveBeenLastCalledWith(retry.id)
  const cancelled = outcome === 'cancelled' || outcome === 'stale-cancelled'
  if (cancelled) service.cancel(retry.id, retry.revision, 'codex')
  else service.markCredentialReady(retry.id, 'ref', 'codex')
  expect(queue()).toEqual([original.id])
  await act(async () => refresh())
  if (outcome === 'superseded') {
    const newer = open('Newer', 'https://newer.example')
    expect(newer.id).not.toBe(retry.id)
    await act(async () => refresh())
    service.markCredentialReady(newer.id, 'ref', 'codex')
    await act(async () => refresh())
  }
  await act(async () => resolve(outcome === 'stale-cancelled' ? retry : service.get(retry.id)))
  await act(async () => { await vi.advanceTimersByTimeAsync(1500) })
  expect(back()).toBeNull()
  if (cancelled) {
    expect(progress()).toBeNull()
    expect(copy()).toBeTruthy()
  } else {
    expect(progress()?.dataset.assistedOnboardingProgress).toBe('running')
    expect(progress()?.textContent).toContain(outcome === 'ready' ? 'Retry' : 'Newer')
    expect(progress()?.textContent).not.toContain('Original')
  }
})

it.each([
  { legacy: false, readyInWizard: false },
  { legacy: true, readyInWizard: false },
  { legacy: true, readyInWizard: true },
])('keeps the live retry across the drawer credential page (legacy=$legacy, readyInWizard=$readyInWizard)', async ({ legacy, readyInWizard }) => {
  const { open, service, queue } = installDrawer()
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
  expect(back()).toBeNull()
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
