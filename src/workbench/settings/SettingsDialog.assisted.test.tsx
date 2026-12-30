// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { DEFAULT_AUTOMATION_POLICY_SETTINGS } from '../../../electron/shared/contracts/automationPolicyContract'
import i18n from '../../i18n'
import { NomiColorSchemeProvider } from '../../theme/NomiColorSchemeProvider'
import '../../ui/onboarding/ConnectAssistantCard'
import '../../ui/onboarding/OnboardingDrawer'
import { SettingsDialog } from './SettingsDialog'

// 只替换目录入口。设置外壳、任务卡、助手管理和它原有的实连逻辑都走生产组件。
vi.mock('../../ui/onboarding/OnboardingDrawer', async () => {
  const { AdapterTaskWorkspace } = await import('../../ui/onboarding/AdapterTaskWorkspace')
  const when = '2026-12-20T09:00:00Z'
  return {
    OnboardingDrawer: () => <AdapterTaskWorkspace
      run={{
        id: 'run', schemaVersion: 1, kind: 'http-api-provider', vendorKey: 'art', vendorName: 'Art',
        childRunRef: { runId: 'run', revisionDigest: 'revision' },
        createdAt: when, updatedAt: when, selectedModelKeys: ['one'], stage: 'failed', repairAttempt: 0,
        sourceUrls: [], models: [{ modelKey: 'one', labelZh: 'One', kind: 'image', modes: [] }],
      }}
      savedBaseUrlFor={() => 'https://art.example.invalid/v1'} assistedModelKey="one"
      onAssistedConnect={vi.fn()} onSelfConnect={vi.fn()} onBack={vi.fn()}
      onCancel={vi.fn()} onDone={vi.fn()} onRetry={vi.fn()} onRecoverConnection={vi.fn()}
    />,
  }
})

let root: ReturnType<typeof createRoot>
const find = (selector: string) => document.querySelector<HTMLElement>(selector)
const click = async (selector: string) => {
  const button = find(selector)
  expect(button, selector).toBeTruthy()
  await act(async () => { button!.click() })
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  vi.stubGlobal('matchMedia', () => Object.assign(new EventTarget(), { matches: false, addListener() {}, removeListener() {} }))
  root = createRoot(document.body.appendChild(document.createElement('div')))
})
afterEach(async () => {
  await act(async () => root.unmount())
  vi.unstubAllGlobals()
  document.body.replaceChildren()
})

it('review uses the management card’s own handshake and never hands off to a broken assistant', async () => {
  const connect = vi.fn()
  let repaired = false
  const verify = vi.fn(async (target: string) => ({ ok: target === 'codex' && repaired, reason: repaired ? 'ok' : 'handshake-failed', toolCount: repaired ? 4 : null }))
  const configured = { installed: true, appInstalled: true, configState: 'current' }
  vi.stubGlobal('nomiDesktop', {
    settings: { automationPolicy: { get: async () => DEFAULT_AUTOMATION_POLICY_SETTINGS } },
    capability: {
      mcpUsage: async () => ({
        codex: { lastSeenAt: Date.now(), lastCall: null, inFlight: 0, callCount: 0 },
        workbuddy: { lastSeenAt: Date.now(), lastCall: null, inFlight: 0, callCount: 0 },
      }),
      mcpInfo: () => ({
        tokenReady: true, rpcRunning: true, trustedHosts: [], server: { command: '', args: [] },
        clients: {
          codex: configured,
          workbuddy: { ...configured, appInstalled: false },
          claude: { installed: false, appInstalled: true, configState: 'absent' },
        },
      }),
      verifyMcp: verify, installMcp: connect,
    },
  })
  await act(async () => root.render(<NomiColorSchemeProvider><MantineProvider env="test">
    <SettingsDialog initialTab="automation" onClose={vi.fn()} />
  </MantineProvider></NomiColorSchemeProvider>))
  await click('[data-settings-action="manage-mcp-connections"]')
  expect(verify.mock.calls).toEqual([['codex']])
  await click('[data-settings-tab-id="models"]')
  expect(find('[data-assisted-onboarding-copy]')).toBeNull()
  expect(find('[data-model-home-assisted-onboarding]')).toBeNull()
  expect(verify).toHaveBeenCalledTimes(1)
  repaired = true
  await click('[data-settings-tab-id="automation"]')
  expect(find('[data-settings-action="manage-mcp-connections"]')).toBeTruthy()
  await click('[data-mcp-client-row="codex"]')
  const panel = '[data-settings-section="mcp-assistant-connections"]'
  expect(find(`${panel} [role="radio"][data-assistant-client="codex"][aria-checked="true"]`)).toBeTruthy()
  await click(`${panel} [role="radio"][data-assistant-client="claude"]`)
  expect(find(`${panel} [role="radio"][data-assistant-client="claude"][aria-checked="true"]`)).toBeTruthy()
  expect(find(`${panel} [role="radio"][data-assistant-client="codex"][aria-checked="false"]`)).toBeTruthy()
  await click('[data-settings-tab-id="models"]')
  expect(find('[data-model-home-assisted-onboarding="codex"]')).toBeTruthy()
  expect(find('[data-assisted-onboarding-copy]')).toBeTruthy()
  expect(verify.mock.calls).toEqual([['codex'], ['codex']])

  // 任务页已经退出详情弹窗，外层设置应接住首尾 Tab，不能经过背后的项目菜单。
  const label = i18n.t('onboardingProviders.adapterVerification.action.manualSetup')
  const manual = [...document.querySelectorAll<HTMLButtonElement>('[data-model-settings-page="verification"] button')]
    .find(button => button.textContent?.trim() === label)
  const close = find('[data-settings-close]')
  expect(manual).toBeTruthy()
  expect(close).toBeTruthy()
  manual!.focus()
  expect(document.activeElement).toBe(manual)
  for (const [shiftKey, expected] of [[false, close], [true, manual]] as const) {
    const tab = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true, shiftKey })
    document.activeElement!.dispatchEvent(tab)
    expect(tab.defaultPrevented).toBe(true)
    expect(document.activeElement).toBe(expected)
  }
  expect(connect).not.toHaveBeenCalled()
})
