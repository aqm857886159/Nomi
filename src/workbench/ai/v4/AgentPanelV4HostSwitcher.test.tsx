// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { MantineProvider } from '@mantine/core'
import { I18nextProvider } from 'react-i18next'
import i18n from '../../../i18n'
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

const CODEX_INSTALLED: readonly AcpDiscoveredAgent[] = [
  { id: 'codex', displayName: 'Codex', installed: true, path: '/usr/local/bin/codex', source: 'path' },
]

const CODEX_MISSING: readonly AcpDiscoveredAgent[] = [
  { id: 'codex', displayName: 'Codex', installed: false, path: null, source: 'missing' },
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

  it('renders a flat two-row menu (Nomi + Codex) with no subtitles, green dot, group headers, or connected badge', async () => {
    const onSelectHost = vi.fn()
    const onOpenSetup = vi.fn()

    renderIntoDom(
      <AgentPanelV4HostSwitcher
        activeHostId="codex"
        agents={CODEX_INSTALLED}
        onSelectHost={onSelectHost}
        onOpenSetup={onOpenSetup}
      />,
    )

    // No "已连接" / "Connected" badge or red disconnected pill in header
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
    expect(document.body.querySelector('.bg-nomi-success')).toBeNull()
    expect(document.body.querySelector('[role="group"]')).toBeNull()
    const menuText = document.body.querySelector('[role="menu"]')?.textContent ?? ''
    expect(menuText).not.toContain('ACP')
    expect(menuText).not.toContain('nomi-acp')
    expect(menuText).not.toContain('npm install')
    expect(menuText).not.toContain('完整画布')

    await act(async () => {
      ;(options[0] as HTMLElement).click()
      await Promise.resolve()
    })
    expect(onSelectHost).toHaveBeenCalledWith('nomi')
    expect(onOpenSetup).not.toHaveBeenCalled()
  })

  it('keeps quiet dropdown chevron when Codex is missing and navigates to setup on click without terminal commands', async () => {
    const onSelectHost = vi.fn()
    const onOpenSetup = vi.fn()

    renderIntoDom(
      <AgentPanelV4HostSwitcher
        activeHostId="nomi"
        agents={CODEX_MISSING}
        onSelectHost={onSelectHost}
        onOpenSetup={onOpenSetup}
      />,
    )

    const trigger = host!.querySelector('[data-board="acp.header.host-switcher"]') as HTMLButtonElement | null
    expect(trigger).toBeTruthy()
    // Chevron icon remains present when 0 external CLIs are installed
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
    expect(onOpenSetup).toHaveBeenCalledTimes(1)
    expect(onSelectHost).not.toHaveBeenCalled()
  })
})
