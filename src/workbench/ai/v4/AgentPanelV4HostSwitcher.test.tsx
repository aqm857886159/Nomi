// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { MantineProvider } from '@mantine/core'
import { I18nextProvider } from 'react-i18next'
import i18n from '../../../i18n'
import type { AcpDiscoveredAgent } from '../../../../electron/shared/agentHost/acpHostContracts'
import type { AcpHostSessionState } from '../acp/useAcpHostSession'
import { AcpHostStatusBanner, AgentPanelV4HostSwitcher } from './AgentPanelV4HostSwitcher'

beforeAll(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  if (typeof window.matchMedia !== 'function') {
    Object.defineProperty(window, 'matchMedia', {
      writable: true,
      value: () => ({
        matches: false,
        media: '',
        onchange: null,
        addListener: () => undefined,
        removeListener: () => undefined,
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
        dispatchEvent: () => false,
      }),
    })
  }
  if (typeof globalThis.ResizeObserver !== 'function') {
    globalThis.ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    } as unknown as typeof ResizeObserver
  }
})

const CODEX_INSTALLED: readonly AcpDiscoveredAgent[] = [
  { id: 'codex', displayName: 'Codex', installed: true, path: '/usr/local/bin/codex', source: 'path' },
]

const CODEX_MISSING: readonly AcpDiscoveredAgent[] = [
  { id: 'codex', displayName: 'Codex', installed: false, path: null, source: 'missing' },
]

function makeSessionState(overrides: Partial<AcpHostSessionState>): AcpHostSessionState {
  return {
    available: true,
    activeHostId: 'codex',
    activeHostName: 'Codex',
    hostState: 'error',
    flow: [],
    callsById: {},
    running: false,
    codexRunning: false,
    codexNeedsApproval: false,
    changeIdsByCallId: {},
    agents: CODEX_INSTALLED,
    pendingPermission: null,
    pendingQuestion: null,
    error: null,
    errorCode: null,
    unfinishedPrompt: null,
    selectHost: vi.fn().mockResolvedValue(undefined),
    reconnect: vi.fn().mockResolvedValue(undefined),
    signIn: vi.fn().mockResolvedValue(undefined),
    sendPrompt: vi.fn().mockResolvedValue(undefined),
    cancelTurn: vi.fn().mockResolvedValue(undefined),
    respondPermission: vi.fn().mockResolvedValue(undefined),
    respondQuestion: vi.fn().mockResolvedValue(undefined),
    markToolUndone: vi.fn(),
    clearError: vi.fn(),
    consumeUnfinishedPrompt: vi.fn(() => null),
    ...overrides,
  }
}

describe('AgentPanelV4HostSwitcher', () => {
  let host: HTMLDivElement | null = null
  let root: ReturnType<typeof createRoot> | null = null

  const renderIntoDom = (ui: React.ReactElement) => {
    if (!host) {
      host = document.createElement('div')
      document.body.appendChild(host)
      root = createRoot(host)
    }
    act(() => {
      root!.render(
        <I18nextProvider i18n={i18n}>
          <MantineProvider>{ui}</MantineProvider>
        </I18nextProvider>,
      )
    })
  }

  afterEach(async () => {
    await i18n.changeLanguage('zh-CN')
    if (root) {
      act(() => { root?.unmount() })
      root = null
    }
    host?.remove()
    host = null
  })

  it('renders a flat two-row menu (Nomi + Codex) with no subtitles, green dot, group headers, or connected badge', async () => {
    const onSelectHost = vi.fn()

    renderIntoDom(
      <AgentPanelV4HostSwitcher
        activeHostId="codex"
        agents={CODEX_INSTALLED}
        onSelectHost={onSelectHost}
      />,
    )

    expect(host!.querySelector('[data-acp-host-state]')).toBeNull()
    expect(host!.querySelector('[data-acp-action="reconnect"]')).toBeNull()

    const trigger = host!.querySelector('[data-board="acp.header.host-switcher"]') as HTMLButtonElement | null
    expect(trigger).toBeTruthy()
    await act(async () => {
      trigger!.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 }))
      trigger!.click()
      await Promise.resolve()
    })

    const options = [...document.body.querySelectorAll('[data-acp-host-option]')]
    expect(options.map((el) => el.getAttribute('data-acp-host-option'))).toEqual(['nomi', 'codex'])
    expect(options[0].querySelector('[data-nomi-agent-face="mark"]')).toBeTruthy()
    expect(document.body.querySelector('.bg-nomi-success')).toBeNull()
    expect(document.body.querySelector('[role="group"]')).toBeNull()
    const menuText = document.body.querySelector('[role="menu"]')?.textContent ?? ''
    expect(menuText).not.toContain('ACP')
    expect(menuText).not.toContain('nomi-acp')
    expect(menuText).not.toContain('npm install')

    await act(async () => {
      ;(options[0] as HTMLElement).click()
      await Promise.resolve()
    })
    expect(onSelectHost).toHaveBeenCalledWith('nomi')
  })

  it('shows background Codex working and needs-approval labels in switcher menu', async () => {
    renderIntoDom(
      <AgentPanelV4HostSwitcher
        activeHostId="nomi"
        agents={CODEX_INSTALLED}
        codexRunning
        onSelectHost={vi.fn()}
      />,
    )
    const trigger = host!.querySelector('[data-board="acp.header.host-switcher"]') as HTMLButtonElement
    await act(async () => {
      trigger.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 }))
      trigger.click()
      await Promise.resolve()
    })
    expect(document.body.querySelector('[data-acp-host-option="codex"]')?.textContent).toBe(i18n.t('agentPanelV4.acpHost.codexWorking'))

    renderIntoDom(
      <AgentPanelV4HostSwitcher
        activeHostId="nomi"
        agents={CODEX_INSTALLED}
        codexRunning
        codexNeedsApproval
        onSelectHost={vi.fn()}
      />,
    )
    expect(document.body.querySelector('[data-acp-host-option="codex"]')?.textContent).toBe(i18n.t('agentPanelV4.acpHost.codexNeedsApproval'))
  })

  it('keeps quiet dropdown chevron when Codex is missing and selects codex without opening settings', async () => {
    const onSelectHost = vi.fn()
    const settingsSpy = vi.fn()
    window.addEventListener('nomi-open-settings', settingsSpy)

    renderIntoDom(
      <AgentPanelV4HostSwitcher
        activeHostId="nomi"
        agents={CODEX_MISSING}
        onSelectHost={onSelectHost}
      />,
    )

    const trigger = host!.querySelector('[data-board="acp.header.host-switcher"]') as HTMLButtonElement | null
    expect(trigger).toBeTruthy()
    expect(trigger!.querySelector('svg')).toBeTruthy()

    await act(async () => {
      trigger!.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 }))
      trigger!.click()
      await Promise.resolve()
    })

    const codexRow = document.body.querySelector('[data-acp-host-option="codex"]') as HTMLElement | null
    expect(codexRow).toBeTruthy()
    expect(codexRow?.getAttribute('data-acp-installed')).toBe('false')
    expect(codexRow?.textContent).not.toContain('npm install')
    expect(codexRow?.textContent).toBe(i18n.t('agentPanelV4.acpHost.codexNotInstalled'))

    await act(async () => {
      codexRow!.click()
      await Promise.resolve()
    })
    window.removeEventListener('nomi-open-settings', settingsSpy)
    expect(onSelectHost).toHaveBeenCalledWith('codex')
    expect(settingsSpy).not.toHaveBeenCalled()
  })

  it('renders not-installed banner in zh/en and opens official Codex install docs on click', async () => {
    const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null)
    renderIntoDom(
      <AcpHostStatusBanner
        acpHost={makeSessionState({ hostState: 'ready', errorCode: 'not-installed', error: 'Codex is not installed' })}
        errorText="Codex is not installed"
      />,
    )
    expect(host!.querySelector('[data-acp-error="true"] span')?.textContent).toBe(i18n.t('agentPanelV4.acpHost.errorNotInstalled'))
    const zhBtn = host!.querySelector('[data-acp-action="install"]') as HTMLButtonElement
    expect(zhBtn?.textContent).toBe(i18n.t('agentPanelV4.acpHost.installCodex'))
    await act(async () => { zhBtn.click(); await Promise.resolve() })
    expect(openSpy).toHaveBeenCalledWith('https://developers.openai.com/codex/cli', '_blank', 'noopener')

    await act(async () => { await i18n.changeLanguage('en') })
    renderIntoDom(
      <AcpHostStatusBanner
        acpHost={makeSessionState({ hostState: 'ready', errorCode: 'not-installed', error: 'Codex is not installed' })}
        errorText="Codex is not installed"
      />,
    )
    expect(host!.querySelector('[data-acp-error="true"] span')?.textContent).toBe(i18n.t('agentPanelV4.acpHost.errorNotInstalled'))
    expect(host!.querySelector('[data-acp-action="install"]')?.textContent).toBe(i18n.t('agentPanelV4.acpHost.installCodex'))
    openSpy.mockRestore()
  })

  it('shows 3 factual error states with raw hover title, Sign in action, and Retry draft restore', async () => {
    const signIn = vi.fn().mockResolvedValue(undefined)
    const onRestoreDraft = vi.fn()
    const consumeUnfinishedPrompt = vi.fn(() => 'Draft shot 3')

    renderIntoDom(
      <AcpHostStatusBanner
        acpHost={makeSessionState({ errorCode: 'start-failed', error: 'ENOENT spawn codex' })}
        errorText="ENOENT spawn codex"
      />,
    )
    const startSpan = host!.querySelector('[data-acp-error="true"] span')
    expect(startSpan?.textContent).toBe(i18n.t('agentPanelV4.acpHost.errorStartFailed'))
    expect(startSpan?.getAttribute('title')).toBe('ENOENT spawn codex')

    renderIntoDom(
      <AcpHostStatusBanner
        acpHost={makeSessionState({
          errorCode: 'stopped-mid-step',
          error: 'SIGKILL exit code 137',
          unfinishedPrompt: 'Draft shot 3',
          consumeUnfinishedPrompt,
        })}
        errorText="SIGKILL exit code 137"
        onRestoreDraft={onRestoreDraft}
      />,
    )
    const stopSpan = host!.querySelector('[data-acp-error="true"] span')
    expect(stopSpan?.textContent).toBe(i18n.t('agentPanelV4.acpHost.errorStoppedMidStep'))
    expect(stopSpan?.getAttribute('title')).toBe('SIGKILL exit code 137')
    await act(async () => {
      ;(host!.querySelector('[data-acp-action="retry"]') as HTMLButtonElement).click()
      await Promise.resolve()
    })
    expect(consumeUnfinishedPrompt).toHaveBeenCalledTimes(1)
    expect(onRestoreDraft).toHaveBeenCalledWith('Draft shot 3')

    renderIntoDom(
      <AcpHostStatusBanner
        acpHost={makeSessionState({ hostState: 'ready', errorCode: 'not-signed-in', error: 'Authentication required', signIn })}
        errorText="Authentication required"
      />,
    )
    expect(host!.querySelector('[data-acp-error="true"] span')?.textContent).toBe(i18n.t('agentPanelV4.acpHost.errorNotSignedIn'))
    await act(async () => {
      ;(host!.querySelector('[data-acp-action="sign-in"]') as HTMLButtonElement).click()
      await Promise.resolve()
    })
    expect(signIn).toHaveBeenCalledTimes(1)
  })
})
