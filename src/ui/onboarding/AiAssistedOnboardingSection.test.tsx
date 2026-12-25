// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { IntegrationStage } from '../../../electron/shared/integrationContract'
import type { DesktopHttpCertificationRun } from '../../desktop/onboardingBridgeTypes'
import i18n from '../../i18n'
import { AiAssistedOnboardingSection } from './AiAssistedOnboardingSection'
import type { ModelSettingsHomeConnection } from './ModelSettingsHome'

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
let refresh: () => void
let sessionId: string
const getSession = vi.fn()
const progress = () => document.querySelector<HTMLElement>('[data-assisted-onboarding-progress]')
const copy = () => document.querySelector<HTMLButtonElement>('[data-assisted-onboarding-copy]')

beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('matchMedia', () => Object.assign(new EventTarget(), { matches: true }))
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  sessionId = 'first'
  vi.stubGlobal('nomiDesktop', { onboarding: {
    integrationHandoffList: async () => [{ ownerClientId: 'codex', sessionId, createdAt }],
    integrationHandoffSubscribe: (callback: () => void) => { refresh = callback },
    integrationSessionGet: getSession,
  } })
  await i18n.changeLanguage('en')
  root = createRoot(document.body.appendChild(document.createElement('div')))
})

afterEach(async () => {
  act(() => root.unmount())
  document.body.replaceChildren()
  getSession.mockReset()
  vi.unstubAllGlobals()
  await i18n.changeLanguage('zh-CN')
})

async function renderSection(runs: DesktopHttpCertificationRun[], connections: ModelSettingsHomeConnection[] = []) {
  await act(async () => root.render(
    <MantineProvider env="test"><AiAssistedOnboardingSection runs={runs} connections={connections} /></MantineProvider>,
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
  sessionId = 'second'
  snapshot('certifying')
  await act(async () => refresh())
  expect(progress()?.dataset.assistedOnboardingProgress).toBe('running')
  expect(progress()?.querySelector('button')).toBeNull()
  expect(copy()).toBeNull()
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
