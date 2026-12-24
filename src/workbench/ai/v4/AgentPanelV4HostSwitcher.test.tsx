// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { MantineProvider } from '@mantine/core'
import { I18nextProvider } from 'react-i18next'
import i18n from '../../../i18n'
import { getAssistantBrandIcon } from '../../../config/assistantIcons'
import type { AcpDiscoveredAgent } from '../../../../electron/shared/agentHost/acpHostContracts'
import { AgentPanelV4HostSwitcher } from './AgentPanelV4HostSwitcher'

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

const SAMPLE_AGENTS: readonly AcpDiscoveredAgent[] = [
  {
    id: 'codex',
    displayName: 'Codex',
    installed: true,
    path: '/usr/local/bin/codex',
    source: 'path',
    acpArgs: [],
    requiresAdapter: '@agentclientprotocol/codex-acp',
    installCommand: 'npm install -g @openai/codex @agentclientprotocol/codex-acp',
  },
  {
    id: 'claude-agent',
    displayName: 'Claude Agent',
    installed: false,
    path: null,
    source: 'missing',
    acpArgs: ['--hide-claude-auth'],
    installCommand: 'npm install -g @zed-industries/claude-agent-acp',
  },
]

describe('AgentPanelV4HostSwitcher', () => {
  let host: HTMLDivElement | null = null
  let root: ReturnType<typeof createRoot> | null = null

  const renderIntoDom = (ui: React.ReactElement) => {
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
    act(() => {
      root!.render(
        <I18nextProvider i18n={i18n}>
          <MantineProvider>{ui}</MantineProvider>
        </I18nextProvider>,
      )
    })
  }

  afterEach(() => {
    if (root) {
      act(() => { root?.unmount() })
      root = null
    }
    host?.remove()
    host = null
  })

  it('opens menu showing installed CLI and uninstalled CLI with copy command without switching', async () => {
    const onSelectHost = vi.fn()
    const onCopyInstallCommand = vi.fn()

    renderIntoDom(
      <AgentPanelV4HostSwitcher
        activeHostId="nomi"
        agents={SAMPLE_AGENTS}
        hostState="ready"
        onSelectHost={onSelectHost}
        onCopyInstallCommand={onCopyInstallCommand}
      />,
    )

    const trigger = host!.querySelector('[data-board="acp.header.host-switcher"]') as HTMLButtonElement | null
    expect(trigger).toBeTruthy()
    await act(async () => {
      trigger!.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 }))
      trigger!.click()
      await Promise.resolve()
    })

    const installedOption = document.body.querySelector('[data-acp-host-option="codex"]') as HTMLElement | null
    const uninstalledOption = document.body.querySelector('[data-acp-host-option="claude-agent"]') as HTMLElement | null
    expect(installedOption).toBeTruthy()
    expect(installedOption?.getAttribute('data-acp-installed')).toBe('true')
    expect(installedOption?.querySelector('.bg-nomi-success')).toBeTruthy()
    expect(uninstalledOption).toBeTruthy()
    expect(uninstalledOption?.getAttribute('data-acp-installed')).toBe('false')
    expect(document.body.querySelector('[role="menu"]')?.className).toContain('max-w-[360px]')

    await act(async () => {
      uninstalledOption!.click()
      await Promise.resolve()
    })
    expect(onCopyInstallCommand).toHaveBeenCalledWith(SAMPLE_AGENTS[1].installCommand, 'claude-agent')
    expect(onSelectHost).not.toHaveBeenCalled()
  })

  it('shows disconnected badge and reconnect button when external host drops', () => {
    const onReconnect = vi.fn()
    renderIntoDom(
      <AgentPanelV4HostSwitcher
        activeHostId="codex"
        agents={SAMPLE_AGENTS}
        hostState="disconnected"
        onSelectHost={vi.fn()}
        onCopyInstallCommand={vi.fn()}
        onReconnect={onReconnect}
      />,
    )

    expect(host!.querySelector('[data-acp-host-state="disconnected"]')).toBeTruthy()
    expect(host!.querySelector('[data-acp-host-state="disconnected"]')?.className).toContain('normal-case')
    const reconnectBtn = host!.querySelector('[data-acp-action="reconnect"]') as HTMLButtonElement | null
    expect(reconnectBtn).toBeTruthy()
    act(() => { reconnectBtn!.click() })
    expect(onReconnect).toHaveBeenCalledTimes(1)
  })

  it('maps claude-agent to claude-color.svg (not claudecode-color.svg) and resolves ACP brand icons', () => {
    const claudeAgent = getAssistantBrandIcon('claude-agent')
    expect(decodeURIComponent(claudeAgent.src)).toContain('<title>Claude</title>')
    expect(decodeURIComponent(claudeAgent.src)).not.toContain('Claude Code')
    for (const id of ['codex', 'gemini', 'opencode', 'kimi', 'copilot', 'qwen', 'cursor-agent'] as const) {
      expect(getAssistantBrandIcon(id).src).not.toBe(getAssistantBrandIcon('mcp').src)
    }
  })
})
