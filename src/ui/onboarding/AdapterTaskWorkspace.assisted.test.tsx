// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import { useFocusTrap } from '@mantine/hooks'
import { ModelWorkspacePage } from './ModelSettingsWorkspacePages'
import { SettingsPageHeader } from '../../workbench/settings/SettingsPrimitives'
import { ModelSettingsPageSurface } from './ModelSettingsPageSurface'
import { ConnectionWorkspacePage } from './ModelSettingsSecondaryPages'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '../../i18n'
import type { DesktopHttpCertificationRun } from '../../desktop/onboardingBridgeTypes'
import { AdapterTaskWorkspace } from './AdapterTaskWorkspace'
import { useModelSettingsPageFocus } from './useModelSettingsPageFocus'
import {
  backModelSettingsPage, createModelSettingsNavigation, modelSettingsDialogOwner,
  openModelSettingsDialog, openModelSettingsPage,
} from './modelSettingsNavigation'

const createdAt = '2026-12-20T09:00:00Z'
const base: DesktopHttpCertificationRun = {
  id: 'check-1', schemaVersion: 1, kind: 'http-api-provider',
  childRunRef: { runId: 'child', revisionDigest: 'revision' },
  vendorKey: 'relay--mini', lineageRootVendorKey: 'relay', vendorName: 'First saved connection',
  selectedModelKeys: ['atlas-v1', 'atlas-v2'], stage: 'failed', repairAttempt: 0,
  sourceUrls: ['https://example.invalid/docs?key=private-doc'],
  models: ['atlas-v1', 'atlas-v2'].map(modelKey => ({
    modelKey, labelZh: 'Atlas private-label', kind: 'image',
    modes: [{ taskKind: 'text_to_image', state: 'failed', attempts: 1, error: 'private-reply', selfCheckReason: 'no_channel' }],
  })),
  createdAt, updatedAt: createdAt,
}
const writeText = vi.fn(async (_text: string) => undefined)
const manual = vi.fn()
const fix = vi.fn()
const retry = vi.fn()
let root: Root
let host: HTMLDivElement
let pendingUsage: Promise<void> | undefined
let remountTask = false
let configured = false
let hasUsage = true
let clientState = 'current'
let locationId = 'current-host'
let revision = 'entry-1'
let entryNotOwned = false
let secondClient = false
const buttons = (label: string) => Array.from(host.querySelectorAll('button')).filter(b => b.textContent?.trim() === label)
async function click(element: HTMLElement | null | undefined) {
  expect(element).toBeTruthy()
  await act(async () => { element!.click() })
}
const by = (selector: string) => host.querySelector<HTMLElement>(selector)

function Task({ run, address, removed }: { run: DesktopHttpCertificationRun; address: string; removed?: string }) {
  const [selected, select] = React.useState<string>()
  const assistantFocus = useModelSettingsPageFocus({ type: 'verification', runId: run.id, assistedModelKey: selected }, () => select(undefined))
  return <AdapterTaskWorkspace
    key={remountTask ? selected ?? 'results' : 'stable'}
    run={run} savedBaseUrlFor={key => key === removed ? undefined : address}
    assistantFocus={assistantFocus}
    assistedModelKey={selected} onAssistedConnect={select}
    onBack={() => select(undefined)} onCancel={vi.fn()} onDone={vi.fn()} onRetry={retry}
    onSelfConnect={manual} onRecoverConnection={fix}
  />
}

async function render(run = base, address = 'https://art.example.invalid/v1', removed?: string) {
  await act(async () => root.render(<MantineProvider env="test"><Task run={run} address={address} removed={removed} /></MantineProvider>))
}

beforeEach(async () => {
  remountTask = false
  pendingUsage = undefined
  configured = true
  hasUsage = true
  clientState = 'current'
  locationId = 'current-host'
  revision = 'entry-1'
  entryNotOwned = false
  secondClient = false
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('matchMedia', () => Object.assign(new EventTarget(), { matches: true }))
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  const seen = { lastSeenAt: Date.now(), lastCall: null, inFlight: 0, callCount: 0, reportedName: null }
  vi.stubGlobal('nomiDesktop', { capability: {
    mcpUsage: async () => {
      if (pendingUsage) await pendingUsage
      return hasUsage ? { codex: seen, workbuddy: seen, ...(secondClient ? { claude: seen } : {}) } : {}
    },
    mcpInfo: () => ({
    tokenReady: true, rpcRunning: true, trustedHosts: [],
    clients: {
      codex: { installed: configured, appInstalled: true, configState: configured ? clientState : 'absent', configuredSettingsDir: locationId, revision, entryNotOwned },
      claude: { installed: true, appInstalled: true, configState: secondClient ? 'current' : 'launcher-elsewhere' },
      workbuddy: { installed: true, appInstalled: false, configState: 'current' },
    },
    server: { command: 'local-only', args: [], env: { NOMI_MCP_CLIENT_PROOF: 'private-proof' } },
  }) } })
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } })
  host = document.body.appendChild(document.createElement('div'))
  host.setAttribute('data-settings-model-workspace', '')
  root = createRoot(host)
  await i18n.changeLanguage('en')
})
afterEach(async () => {
  act(() => root.unmount())
  host.remove()
  Reflect.deleteProperty(navigator, 'clipboard')
  vi.unstubAllGlobals()
  vi.clearAllMocks()
  await i18n.changeLanguage('zh-CN')
})

describe('assisted recovery', () => {
  it('leaves the detail dialog for assistant settings and restores the dialog on Back', () => {
    const identity = { vendorKey: base.vendorKey, modelKey: base.models[1].modelKey }
    const model = openModelSettingsDialog(createModelSettingsNavigation(), identity)
    const run = openModelSettingsPage(model, { type: 'verification', runId: base.id })
    const task = openModelSettingsPage(run, { type: 'verification', runId: base.id, assistedModelKey: identity.modelKey })
    expect(modelSettingsDialogOwner(task)).toBeNull()
    expect(modelSettingsDialogOwner(backModelSettingsPage(task))).toMatchObject(identity)
    expect(openModelSettingsDialog(task, identity)).toEqual(model)
  })

  it('review opens the clicked model and offers only the two connected assistants', async () => {
    secondClient = true
    await render()
    expect(buttons(i18n.t('onboardingProviders.adapterVerification.action.askAssistant'))).toHaveLength(2)
    await click(buttons(i18n.t('onboardingProviders.adapterVerification.action.manualSetup'))[1])
    expect(manual).toHaveBeenCalledWith('atlas-v2')
    await click(buttons(i18n.t('onboardingProviders.adapterVerification.action.askAssistant'))[1])
    expect(by('[data-model-home-assisted-onboarding="codex"]')).toBeTruthy()
    expect(host.querySelectorAll('[data-assisted-onboarding-body] [role="radio"]')).toHaveLength(2)
    expect(by('[data-assistant-host="codex"]')?.getAttribute('aria-checked')).toBe('true')
    expect(host.textContent).toContain('Codex is connected')
    expect(host.textContent).not.toMatch(/WorkBuddy|Other/)
    expect(writeText).not.toHaveBeenCalled()
    await click(by('[data-assisted-onboarding-copy]'))
    const message = writeText.mock.calls[0][0]
    for (const piece of ['atlas-v2', 'relay--mini', 'https://art.example.invalid/v1', 'text_to_image', 'nomi_model_setup', 'nomi_try_model']) {
      expect(message).toContain(piece)
    }
    expect(message).not.toMatch(/atlas-v1|private-|local-only|newAttemptOf|<model/i)
    expect(host.textContent).toMatch(/Paste.*Codex/i)
    expect(host.textContent).not.toMatch(/model is ready|\bJSON\b|\bscript\b|\bcontract\b/i)
    await click(by('[data-assistant-host="claude"]'))
    expect(by('[data-assistant-host="claude"]')?.getAttribute('aria-checked')).toBe('true')
    expect(by('[data-assistant-host="codex"]')?.getAttribute('aria-checked')).toBe('false')
    expect(by('[data-model-home-assisted-onboarding="claude"]')).toBeTruthy()
    await click(by('[data-assisted-onboarding-copy]'))
    expect(writeText.mock.calls[1][0]).toBe(message)
    await click(by('[data-assisted-onboarding-preview]'))
    expect(host.textContent).toContain('atlas-v2')
    expect(host.textContent).not.toMatch(/nomi_try_model|nomi_model_setup|submit_declaration|vendorKey|text_to_image/)
    expect(host.textContent).not.toMatch(/private-proof|local-only|MCP config|Skill file/)
  })

  it.each(['no app', 'no activity', 'foreign configuration'])('review leaves only manual setup with %s and no run statistics', async reason => {
    configured = reason !== 'no app'
    hasUsage = reason !== 'no activity'
    entryNotOwned = reason === 'foreign configuration'
    await render()
    expect(buttons(i18n.t('onboardingProviders.adapterVerification.action.askAssistant'))).toHaveLength(0)
    expect(buttons(i18n.t('onboardingProviders.adapterVerification.action.manualSetup'))).toHaveLength(2)
    expect(host.textContent).not.toMatch(/Codex|Claude|WorkBuddy|Checked |elapsed|ready ·|return to this task|Retry/)
    expect(host.querySelector('[role="progressbar"]')).toBeNull()
    expect(host.textContent).toContain(i18n.t('onboardingProviders.adapterVerification.stage.failed'))
    expect(by('details button')).toBeTruthy()
    expect([...host.querySelectorAll('span')].find(el => el.textContent === 'Text to image')?.className).not.toContain('danger')
    expect(writeText).not.toHaveBeenCalled()
  })

  it.each(['launcher-elsewhere', 'auth-stale', 'changed-location', 'changed-revision', 'entry-not-owned'])('review drops a prior session on %s', async state => {
    await render()
    await click(buttons(i18n.t('onboardingProviders.adapterVerification.action.askAssistant'))[1])
    expect(by('[data-assisted-onboarding-copy]')).toBeTruthy()
    if (state === 'changed-location') locationId = 'another-host'
    else if (state === 'changed-revision') revision = 'entry-2'
    else if (state === 'entry-not-owned') entryNotOwned = true
    else clientState = state
    await act(async () => { window.dispatchEvent(new Event('nomi-automation-policy-changed')) })
    expect(by('[data-assisted-onboarding-copy]')).toBeNull()
    expect(buttons(i18n.t('onboardingProviders.adapterVerification.action.askAssistant'))).toHaveLength(0)
    expect(buttons(i18n.t('onboardingProviders.adapterVerification.action.manualSetup'))).toHaveLength(2)
  })

  it('review starts without a chat model using the one real external assistant', async () => {
    await i18n.changeLanguage('zh-CN')
    await render({ ...base, stage: 'needs_ai', models: [{ ...base.models[1], modes: [] }] }, 'https://art.example.invalid')
    await click(buttons(i18n.t('onboardingProviders.adapterVerification.action.askAssistant'))[0])
    expect(host.textContent).toContain('Codex 已接好')
    expect(by('[data-assisted-onboarding-connect]')).toBeNull()
    expect(by('[data-assisted-onboarding-body] [role="radiogroup"]')).toBeNull()
    await click(by('[data-assisted-onboarding-copy]'))
    expect(writeText.mock.calls[0][0]).toContain('atlas-v2')
    expect(host.textContent).toContain('已复制')
    expect(host.textContent).not.toMatch(/契约|脚本|JSON|已经接上/)
  })

  it('review keeps the running progress and Stop before any failure', async () => {
    await render({ ...base, stage: 'testing' })
    expect(host.textContent).toContain('Checked')
    expect(buttons('Stop')).toHaveLength(1)
    expect(buttons(i18n.t('onboardingProviders.adapterVerification.action.askAssistant'))).toHaveLength(0)
  })

  it('does not turn private URLs, deleted targets or uncertain submissions into a new trial', async () => {
    for (const url of ['https://u:private@x.invalid', 'https://x.invalid/signed/private', 'https://x.invalid?q=private', 'https://x.invalid#private', 'https://x.invalid/v1%3Fprivate', 'https://127.0.0.1/v1', '']) {
      await render(base, url)
      expect(buttons(i18n.t('onboardingProviders.adapterVerification.action.askAssistant'))).toHaveLength(0)
      expect(buttons(i18n.t('onboardingProviders.adapterVerification.action.manualSetup'))).toHaveLength(2)
    }
    await render({ ...base, recovery: { reasonCode: 'submission_unknown', userAction: 'reconcile_or_contact_provider' } })
    expect(buttons(i18n.t('onboardingProviders.adapterVerification.action.askAssistant'))).toHaveLength(0)
    expect(buttons('Retry')).toHaveLength(0)
    for (const submissionState of ['submitting', 'submitted', 'unknown', 'settled', 'idle'] as const) {
      await render({ ...base, certificationOperations: { item: { operationKey: 'operation', submissionState } } })
      expect(buttons(i18n.t('onboardingProviders.adapterVerification.action.askAssistant'))).toHaveLength(submissionState === 'idle' || submissionState === 'settled' ? 2 : 0)
    }
    for (const vendorKey of ['atlas\nprivate', 'sk-fake-invalid-sentinel', 'a'.repeat(200)]) {
      await render({ ...base, vendorKey })
      expect(buttons(i18n.t('onboardingProviders.adapterVerification.action.askAssistant'))).toHaveLength(0)
    }
    await render(base, 'https://art.example.invalid/api/v2', 'atlas-v2')
    expect(buttons(i18n.t('onboardingProviders.adapterVerification.action.askAssistant'))).toHaveLength(1)
    await render({ ...base, selectedModelKeys: ['atlas-v1'] })
    expect(buttons(i18n.t('onboardingProviders.adapterVerification.action.askAssistant'))).toHaveLength(1)
    expect(writeText).not.toHaveBeenCalled()
  })

  it('clears stale copy feedback and keeps long titles readable if copying is blocked', async () => {
    configured = true
    const modelKey = 'atlas-image-pro-illustration-product-photography-ultra-202612'
    const run = { ...base, selectedModelKeys: [modelKey], models: [{ ...base.models[0], modelKey }] }
    await render(run, 'https://art.example.invalid/v1beta/')
    await click(buttons(i18n.t('onboardingProviders.adapterVerification.action.askAssistant'))[0])
    expect(host.textContent).toContain(modelKey)
    writeText.mockRejectedValueOnce(new Error('private OS detail'))
    await click(by('[data-assisted-onboarding-copy]'))
    expect(host.textContent).toContain('Couldn’t copy')
    expect(host.textContent).not.toContain('private OS detail')
    expect(by('[data-assisted-onboarding-next-steps]')).toBeNull()
    await click(by('[data-assisted-onboarding-copy]'))
    expect(writeText.mock.calls[1][0]).toContain('https://art.example.invalid/v1beta/')
    expect(by('[data-assisted-onboarding-next-steps]')).toBeTruthy()
    await render(run, 'https://art.example.invalid/v1beta/', modelKey)
    expect(by('[data-assisted-onboarding-copy]')).toBeNull()
  })

  it('targets the failed mode of a partially working model and preserves the working mode', async () => {
    configured = true
    const ok = { taskKind: 'text_to_image', state: 'verified' as const, attempts: 1 }
    const failed = { taskKind: 'image_edit', state: 'failed' as const, attempts: 1, selfCheckReason: 'reference_slot_missing' }
    await render({ ...base, stage: 'partial', models: [
      { ...base.models[0], modes: [ok] },
      { ...base.models[1], modes: [ok, failed] },
    ] })
    expect(buttons(i18n.t('onboardingProviders.adapterVerification.action.askAssistant'))).toHaveLength(1)
    expect(buttons(i18n.t('onboardingProviders.adapterVerification.action.manualSetup'))).toHaveLength(1)
    expect(host.textContent).not.toContain(' ready ·')
    await click(buttons(i18n.t('onboardingProviders.adapterVerification.action.askAssistant'))[0])
    await click(by('[data-assisted-onboarding-copy]'))
    const message = writeText.mock.calls[0][0]
    expect(message).toContain('atlas-v2')
    expect(message).toContain('image_edit')
    expect(message).not.toContain('atlas-v1')
  })

  it('keeps the last digits of adjacent model names and their setup actions distinct', async () => {
    const key = 'atlas-image-pro-illustration-product-photography-ultra-2026'
    const label = 'Atlas Image Pro · Illustration & Product Photography · 2026.'
    const first = { ...base.models[0], modelKey: key + '11', labelZh: label + '11' }
    const second = { ...base.models[1], modelKey: key + '12', labelZh: label + '12' }
    await render({ ...base, stage: 'partial', selectedModelKeys: [first.modelKey, second.modelKey], models: [
      first,
      { ...second, modes: [
        { taskKind: 'text_to_image', state: 'verified', attempts: 1 },
        { taskKind: 'image_edit', state: 'failed', attempts: 1, selfCheckReason: 'reference_slot_missing' },
      ] },
    ] })
    const ask = buttons(i18n.t('onboardingProviders.adapterVerification.action.askAssistant'))
    expect(ask.map(button => button.dataset.modelSettingsAssistant)).toEqual([first.modelKey, second.modelKey])
    for (const item of [first, second]) {
      expect(host.textContent).toContain(item.labelZh)
      expect(host.textContent).toContain(item.modelKey)
    }
    await click(buttons(i18n.t('onboardingProviders.adapterVerification.action.manualSetup'))[1])
    expect(manual).toHaveBeenCalledWith(second.modelKey)
    await click(ask[1])
    await click(by('[data-assisted-onboarding-preview]'))
    expect(host.textContent).toContain(second.modelKey)
    expect(host.textContent).not.toContain(first.modelKey)
    expect(writeText).not.toHaveBeenCalled()
  })

  it.each(['restore', 'user-moved', 'focus-only'] as const)('handles a late assistant choice after dialog remount: %s', async mode => {
    remountTask = true
    await render()
    const ask = i18n.t('onboardingProviders.adapterVerification.action.askAssistant')
    const manualLabel = i18n.t('onboardingProviders.adapterVerification.action.manualSetup')
    const frame = async () => { await act(async () => { await new Promise(requestAnimationFrame) }) }
    await frame()
    await click(buttons(ask)[1])
    await frame()
    expect(by('[data-assisted-onboarding-copy]')).toBeTruthy()
    let resume!: () => void
    pendingUsage = new Promise<void>(resolve => { resume = resolve })
    await click(by('[data-model-settings-back]'))
    await frame()
    expect(buttons(ask)).toHaveLength(0)
    const next = buttons(manualLabel)[0]
    expect(next).toBeTruthy()
    if (mode === 'user-moved') {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }))
    }
    // 辅助技术也能直接移动焦点，不经过按键或指针。
    if (mode !== 'restore') next.focus()
    await act(async () => { resume(); await pendingUsage })
    await frame()
    expect(buttons(ask)).toHaveLength(2)
    const restored = buttons(ask)[1]
    expect(document.activeElement).toBe(mode === 'restore' ? restored : next)
    if (mode === 'restore') {
      expect(restored.hasAttribute('data-autofocus')).toBe(true)
      const tab = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true })
      restored.dispatchEvent(tab)
      expect(tab.defaultPrevented).toBe(false)
      expect(restored.hasAttribute('data-autofocus')).toBe(false)
    }
    expect(manual).not.toHaveBeenCalled()
    expect(writeText).not.toHaveBeenCalled()
  })

  it('keeps the final Tab in the model dialog with More collapsed or expanded', async () => {
    const onDelete = vi.fn()
    function Detail() {
      const trap = useFocusTrap()
      return <div ref={trap}>
        <ModelWorkspacePage
          model={{ modelKey: 'atlas-v2', vendorKey: base.vendorKey, kind: 'image', labelZh: 'Atlas', enabled: false }}
          vendorName={base.vendorName} modelKey="atlas-v2" mappings={[]} canUseScript canAutoAdapt
          hasActiveRun={false} hasTask adaptStarting={false}
          onOpenScript={vi.fn()} onStartAdapt={vi.fn()} onOpenTask={vi.fn()} onOpenCapability={vi.fn()}
          onSetEnabled={vi.fn()} onRetype={vi.fn()} onDelete={onDelete} onBack={vi.fn()}
        />
      </div>
    }
    await act(async () => root.render(<MantineProvider env="test"><Detail /></MantineProvider>))
    const details = host.querySelector('details:has(> summary)')!
    const summary = details.querySelector('summary')!
    const wrap = (last: HTMLElement) => {
      last.focus()
      expect(document.activeElement).toBe(last)
      const tab = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true })
      last.dispatchEvent(tab)
      expect(tab.defaultPrevented).toBe(true)
      expect(document.activeElement).toBe(by('[data-model-settings-back]'))
    }
    wrap(summary)
    expect(details.querySelector('button')).toBeNull()
    await click(summary)
    await act(async () => { details.dispatchEvent(new Event('toggle')) })
    const remove = details.querySelector('button')!
    expect(remove).toBeTruthy()
    wrap(remove)
    await click(summary)
    await act(async () => { details.dispatchEvent(new Event('toggle')) })
    expect(details.querySelector('button')).toBeNull()
    wrap(summary)
    expect(onDelete).not.toHaveBeenCalled()
  })

  it('returns keyboard focus to the clicked second model after leaving the task', async () => {
    await render()
    const frame = async () => { await act(async () => { await new Promise(requestAnimationFrame) }) }
    await frame()
    buttons(i18n.t('onboardingProviders.adapterVerification.action.askAssistant'))[1].focus()
    await click(buttons(i18n.t('onboardingProviders.adapterVerification.action.askAssistant'))[1])
    await frame()
    await click(by('[data-model-settings-back]'))
    await frame()
    expect(document.activeElement).toBe(buttons(i18n.t('onboardingProviders.adapterVerification.action.askAssistant'))[1])
  })

  it.each(['zh-CN', 'en'])('uses plain language in %s for hover and preview, retaining diagnostics on request', async language => {
    configured = true
    await i18n.changeLanguage(language)
    const raw = 'No generic contract. Use a manual call script.'
    const mode = { ...base.models[0].modes[0], error: raw }
    await render({ ...base, models: [{ ...base.models[0], modes: [mode] }] })
    expect([...host.querySelectorAll('[title]')].map(el => el.getAttribute('title'))).not.toContain(raw)
    expect(by('details')?.textContent).toContain(raw)
    await click(buttons(i18n.t('onboardingProviders.adapterVerification.action.askAssistant'))[0])
    await click(by('[data-assisted-onboarding-preview]'))
    expect(host.textContent).toContain('atlas-v1')
    expect(host.textContent).not.toMatch(/nomi_try_model|nomi_model_setup|submit_declaration|vendorKey|text_to_image|manual call script|JSON/)
    expect(writeText).not.toHaveBeenCalled()
  })

  it('retries only the model with a local self-check timeout and keeps uncertain submissions blocked', async () => {
    const model = base.models[1]
    const partial: DesktopHttpCertificationRun = {
      ...base, stage: 'partial', selectedModelKeys: [model.modelKey],
      models: [{ ...model, modes: [
        { taskKind: 'text_to_image', state: 'verified', attempts: 1 },
        { taskKind: 'image_edit', state: 'failed', attempts: 1, stage: 'contract', errorCategory: 'timeout', selfCheckReason: 'step_timeout' },
      ] }],
    }
    const retryLabel = i18n.t('onboardingProviders.adapterVerification.retryOne')
    await render(partial)
    expect(host.textContent).toContain(i18n.t('onboardingProviders.adapterVerification.why.selfCheckTimeout'))
    expect(buttons(i18n.t('onboardingProviders.adapterVerification.action.fixUrl'))).toHaveLength(0)
    expect(buttons(retryLabel)).toHaveLength(1)
    await click(buttons(retryLabel)[0])
    expect(retry).toHaveBeenCalledExactlyOnceWith(model.modelKey)
    await render({ ...partial, recovery: { reasonCode: 'submission_unknown', userAction: 'reconcile_or_contact_provider' } })
    expect(buttons(retryLabel)).toHaveLength(0)
    await render({ ...partial, models: [{ ...model, modes: [{
      taskKind: 'image_edit', state: 'failed', attempts: 1, errorCategory: 'network', selfCheckReason: 'endpoint_unreachable',
    }] }] })
    expect(buttons(retryLabel)).toHaveLength(0)
    await click(buttons(i18n.t('onboardingProviders.adapterVerification.action.fixUrl'))[0])
    expect(fix).toHaveBeenCalledWith('baseUrl')
  })

  it('keeps credential recovery and refuses to hand off a cancelled run', async () => {
    await render({ ...base, models: [{ ...base.models[0], modes: [{ taskKind: 'text_to_image', state: 'failed', attempts: 1, errorCategory: 'auth' }] }] })
    expect(buttons(i18n.t('onboardingProviders.adapterVerification.action.askAssistant'))).toHaveLength(0)
    await click(buttons(i18n.t('onboardingProviders.adapterVerification.action.fixKey'))[0])
    expect(fix).toHaveBeenCalledWith('apiKey')
    await render({ ...base, models: [{ ...base.models[0], modes: [{ taskKind: 'text_to_image', state: 'failed', attempts: 1, httpStatus: 404 }] }] })
    expect(buttons(i18n.t('onboardingProviders.adapterVerification.action.askAssistant'))).toHaveLength(0)
    await click(buttons(i18n.t('onboardingProviders.adapterVerification.action.fixUrl'))[0])
    expect(fix).toHaveBeenCalledWith('baseUrl')
    await render({ ...base, stage: 'cancelled' })
    expect(buttons(i18n.t('onboardingProviders.adapterVerification.action.askAssistant'))).toHaveLength(0)
    expect(writeText).not.toHaveBeenCalled()
  })
})

it('preserves back semantics and string tooltips in the shared header', async () => {
  const onBack = vi.fn()
  const renderHeader = (disabled: boolean) => act(() => {
    root.render(
      <MantineProvider env="test">
        <SettingsPageHeader
          title="Model"
          titleTooltip="Full model name"
          subtitle="Vendor"
          backLabel="Back"
          onBack={onBack}
          backDisabled={disabled}
        />
      </MantineProvider>,
    )
  })

  renderHeader(true)
  const back = host.querySelector<HTMLButtonElement>('[data-model-settings-back]')!
  expect(back.disabled).toBe(true)
  expect(back.getAttribute('aria-label')).toBe('Back')
  expect(by('header h2')?.title).toBe('Full model name')
  expect(by('header p')?.title).toBe('Vendor')
  await click(back)
  expect(onBack).not.toHaveBeenCalled()

  renderHeader(false)
  expect(back.disabled).toBe(false)
  await click(back)
  expect(onBack).toHaveBeenCalledTimes(1)
})

it('preserves compound surface headings without nesting h2 elements', () => {
  act(() => {
    root.render(
      <MantineProvider env="test">
        <ModelSettingsPageSurface
          page="selfCheck"
          title={<div><h2>Check</h2><p>Details</p></div>}
          backLabel="Back"
          backDisabled
          onBack={vi.fn()}
        >
          <div>Content</div>
        </ModelSettingsPageSurface>
      </MantineProvider>,
    )
  })

  const page = by('[data-model-settings-page="selfCheck"]')!
  expect(page.querySelectorAll(':scope > header')).toHaveLength(1)
  expect(page.querySelectorAll('h2')).toHaveLength(1)
  expect(page.querySelector('h2 h2')).toBeNull()
  expect(page.querySelector<HTMLButtonElement>(
    '[data-model-settings-back]',
  )?.disabled).toBe(true)
  expect(page.querySelector('[data-model-settings-page-content]')).toBeTruthy()
})

it('makes the connection body the sole vertical scroll owner', async () => {
  const onBack = vi.fn()
  const onAddModels = vi.fn()
  act(() => {
    root.render(
      <MantineProvider env="test">
        <ConnectionWorkspacePage
          vendorKey="saved"
          title="Saved connection"
          details={<div data-long-details>Details</div>}
          canAddModels
          onAddModels={onAddModels}
          onBack={onBack}
        />
      </MantineProvider>,
    )
  })

  const page = by('[data-model-settings-page="connection"]')!
  const header = page.querySelector<HTMLElement>(':scope > header')!
  const body = header.nextElementSibling as HTMLElement
  expect(page.dataset.modelSettingsVendor).toBe('saved')
  expect(page.classList.contains('overflow-hidden')).toBe(true)
  expect(page.classList.contains('overflow-y-auto')).toBe(false)
  expect(header.classList.contains('h-14')).toBe(true)
  expect(header.classList.contains('flex-none')).toBe(true)
  expect(header.querySelector('h2')?.title).toBe('Saved connection')
  for (const token of ['min-h-0', 'flex-1', 'overflow-y-auto']) {
    expect(body.classList.contains(token)).toBe(true)
  }
  expect(body.querySelector('[data-long-details]')).toBeTruthy()
  await click(header.querySelector<HTMLElement>('[data-model-settings-back]'))
  expect(onBack).toHaveBeenCalledTimes(1)
  await click(header.querySelector<HTMLElement>('button:not([data-model-settings-back])'))
  expect(onAddModels).toHaveBeenCalledTimes(1)
})
