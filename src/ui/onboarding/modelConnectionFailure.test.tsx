// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import i18n from '../../i18n'
import { AiAssistedOnboardingCard } from './AiAssistedOnboardingCard'
import { CodexLocalImageCard } from './CodexLocalImageCard'
import { ConnectAssistantCard } from './ConnectAssistantCard'
import { DreaminaMemberCard } from './DreaminaMemberCard'
import { LocalModelCard } from './LocalModelCard'

const initialLanguage = i18n.language
const privateLine = 'C:/fixture/PRIVATE/cli.log'
const rejected = () => { throw new Error(privateLine) }
const changed = vi.fn()
let root: Root

beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('matchMedia', () => Object.assign(new EventTarget(), { matches: true }))
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  changed.mockClear()
  await i18n.changeLanguage('en')
  root = createRoot(document.body.appendChild(document.createElement('div')))
})

afterEach(async () => {
  act(() => root.unmount())
  document.body.replaceChildren()
  vi.unstubAllGlobals()
  await i18n.changeLanguage(initialLanguage)
})

async function show(card: React.ReactElement, bridge: object) {
  vi.stubGlobal('nomiDesktop', bridge)
  await act(async () => root.render(<MantineProvider env="test">{card}</MantineProvider>))
}

async function click(label: string) {
  const button = label.startsWith('[')
    ? document.querySelector<HTMLButtonElement>(label)
    : [...document.querySelectorAll('button')].find((node) => node.textContent?.trim() === label)
  expect(button?.disabled, label).toBe(false)
  await act(async () => button!.click())
}

function expectFailure(heading: string) {
  expect(document.body.textContent).not.toContain(privateLine)
  expect(document.body.textContent).toContain(heading)
  expect(document.body.textContent).toContain(i18n.t('generationCommon.production.description.submissionUnknown'))
  expect(changed).not.toHaveBeenCalled()
}

it.each(['zh-CN', 'en'])('keeps clipboard failures in the guide without copying diagnostics (%s)', async (language) => {
  await i18n.changeLanguage(language)
  const writeText = vi.fn().mockRejectedValue(new Error(privateLine))
  vi.stubGlobal('navigator', { clipboard: { writeText } })
  await show(<AiAssistedOnboardingCard info={null} progress={null} onOpenAssistantConnections={changed} />, {})
  await click('[data-assisted-onboarding-copy]')
  expect(writeText).toHaveBeenCalledOnce()
  expect(document.body.textContent).not.toContain(privateLine)
  expect(document.body.textContent).toContain(i18n.t('onboardingProviders.assistedOnboarding.task.copyFailed'))
  expect(document.querySelector('[data-assisted-onboarding-copy]')?.getAttribute('data-assisted-onboarding-copy')).toBe('idle')
})

it.each([false, true])('names the rejected image toggle without publishing the catalog error (enabled=%s)', async enabled => {
  const upsertVendor = vi.fn(rejected)
  await show(<CodexLocalImageCard enabled={enabled} onChanged={changed} detailMode />, { modelCatalog: { upsertVendor } })
  await click(i18n.t(enabled ? 'onboardingProviders.codexImage.turnOff' : 'onboardingProviders.codexImage.turnOn'))
  expect(upsertVendor).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ enabled: !enabled }))
  expectFailure(i18n.t(enabled ? 'onboardingProviders.comfyLocal.disableFailed' : 'onboardingProviders.comfyLocal.enableFailed'))
})

it('keeps local model connection and removal failures on the right rows', async () => {
  const hit = { id: 'ollama', label: 'Ollama', baseUrl: 'http://localhost:11434', models: ['new-model'] }
  const models = [{ modelKey: 'old-model', labelZh: 'Old', enabled: true }]
  await show(<LocalModelCard enabled models={models} onChanged={changed} detailMode />, { modelCatalog: {
    probeLocalTextEndpoints: async () => ({ hits: [hit] }), upsertVendor: rejected, deleteModels: rejected,
  } })
  await click(i18n.t('onboardingProviders.localModel.connect'))
  expectFailure(i18n.t('onboardingProviders.failure.connect'))
  await click(i18n.t('onboardingProviders.localModel.disconnect'))
  expectFailure(i18n.t('onboardingProviders.failure.disconnect'))
  expect(document.querySelectorAll('[role="alert"]')).toHaveLength(2)
})

const installed = { installed: true, loggedIn: false, totalCredit: null, vipLevel: '', notMaestroVip: false }

it.each(['install', 'output', 'login', 'poll', 'poll-rejected', 'logout'])('keeps Dreamina diagnostics off the card (%s)', async action => {
  const installing = action === 'install' || action === 'output'
  const status = { ...installed, installed: !installing, loggedIn: action === 'logout' }
  const dreamina = {
    install: action === 'install' ? rejected : async () => ({ ok: false, message: privateLine }),
    loginStart: action === 'login' ? rejected : async () => ({ deviceCode: 'abc', userCode: 'xyz', verificationUri: 'https://example.test' }),
    loginPoll: action === 'poll-rejected' ? vi.fn().mockRejectedValue(new Error(privateLine)) : async () => ({ status: 'error', message: privateLine }),
    logout: rejected,
  }
  await show(<DreaminaMemberCard status={status} onChanged={changed} detailMode />, { platform: 'darwin', dreamina })
  await click(i18n.t(installing ? 'onboardingProviders.dreamina.install' : status.loggedIn ? 'onboardingProviders.dreamina.logout' : 'onboardingProviders.dreamina.login'))
  expectFailure(i18n.t(installing ? 'onboardingProviders.failure.install' : status.loggedIn ? 'onboardingProviders.failure.logout' : 'onboardingProviders.failure.login'))
})

it('keeps the Windows manual installation instructions without printing a bridge message', async () => {
  await show(<DreaminaMemberCard status={{ ...installed, installed: false }} onChanged={changed} detailMode />, {
    platform: 'win32', dreamina: { install: async () => ({ ok: false, message: privateLine }) },
  })
  await click(i18n.t('onboardingProviders.dreamina.install'))
  expect(document.body.textContent).toContain(i18n.t('onboardingProviders.dreamina.windowsInstall'))
  expect(document.body.textContent).not.toContain(privateLine)
  expect(changed).not.toHaveBeenCalled()
})

it('honors the CLI already-authenticated signal before building any failure text', async () => {
  const upsertVendor = vi.fn()
  await show(<DreaminaMemberCard status={installed} onChanged={changed} detailMode />, {
    dreamina: { loginStart: vi.fn().mockRejectedValue(new Error('already authenticated ' + privateLine)) },
    modelCatalog: { upsertVendor },
  })
  await click(i18n.t('onboardingProviders.dreamina.login'))
  expect(upsertVendor).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ enabled: true }))
  expect(changed).toHaveBeenCalledOnce()
  expect(document.body.textContent).not.toContain(privateLine)
  expect(document.body.textContent).not.toContain(i18n.t('onboardingProviders.failure.login'))
})

const target = { client: 'claude', revision: 'original' }
const info = {
  tokenReady: true, rpcRunning: true, server: { command: 'node', args: [] }, trustedHosts: [],
  clients: { claude: {
    installed: true, appInstalled: true, configPath: '', snippet: '', configState: 'current' as const,
    revision: target.revision, configuredCommand: null, configuredSettingsDir: null, launcherKind: 'packaged' as const,
  } },
}

it.each(['connect', 'revoke', 'migrate', 'retry'])('does not leak the assistant config path or retry implicitly (%s)', async action => {
  const migrate = vi.fn()
  if (action === 'retry') migrate.mockResolvedValueOnce([{ client: target.client, ok: false, reason: 'write-failed' }])
  migrate.mockRejectedValue(new Error(privateLine))
  const install = vi.fn(rejected)
  const revoke = vi.fn(rejected)
  await show(<ConnectAssistantCard info={info} onChanged={changed} onTrustChange={vi.fn()} detailMode />, {
    capability: {
      mcpInfo: () => info, verifyMcp: async () => ({ ok: false, reason: 'handshake-failed' }),
      installMcp: install, uninstallMcp: revoke, migrateMcpHosts: migrate,
      mcpMigrationState: async () => ({ appVersion: '1', hosts: [{ ...target, label: 'Claude' }] }),
    },
  })
  if (action === 'connect') {
    await click('[data-assistant-primary]')
    expect(install).toHaveBeenCalledExactlyOnceWith({ ...target, intent: 'rewrite' })
    expectFailure(i18n.t('onboardingProviders.failure.connect'))
  } else if (action === 'revoke') {
    await click('[data-assistant-uninstall]')
    expect(revoke).not.toHaveBeenCalled()
    await click('[data-assistant-revoke-confirm]')
    expect(revoke).toHaveBeenCalledExactlyOnceWith({ ...target, intent: 'revoke' })
    expectFailure(i18n.t('onboardingProviders.failure.revoke'))
  } else {
    await click('[data-assistant-migration-confirm]')
    if (action === 'retry') {
      changed.mockClear()
      await click('[data-assistant-migration-retry]')
    }
    expect(migrate).toHaveBeenCalledTimes(action === 'retry' ? 2 : 1)
    expect(migrate).toHaveBeenLastCalledWith([target])
    expectFailure(i18n.t('onboardingProviders.failure.migrate'))
  }
})
