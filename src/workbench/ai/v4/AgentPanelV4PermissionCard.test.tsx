// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { MantineProvider } from '@mantine/core'
import { I18nextProvider } from 'react-i18next'
import i18n from '../../../i18n'
import type { AcpPermissionPromptPayload } from '../../../../electron/shared/agentHost/acpHostContracts'
import { AgentPanelV4PermissionCard } from './AgentPanelV4PermissionCard'
import { AgentPanelV4Panel } from './AgentPanelV4Panel'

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
  if (typeof globalThis.IntersectionObserver !== 'function') {
    globalThis.IntersectionObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
      takeRecords() { return [] }
    } as unknown as typeof IntersectionObserver
  }
})

const SAMPLE_PROMPT: AcpPermissionPromptPayload = {
  requestId: 'req-42',
  agentId: 'codex',
  request: {
    sessionId: 'sess-1',
    toolCall: { toolCallId: 'tc-9', title: 'List assets folder', rawInput: 'ls -la ./assets' },
    options: [
      { optionId: 'allow-1', name: 'Allow once', kind: 'allow_once' },
      { optionId: 'allow-all', name: 'Allow always', kind: 'allow_always' },
      { optionId: 'deny-1', name: 'Reject', kind: 'reject_once' },
    ],
  },
}

describe('AgentPanelV4PermissionCard', () => {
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

  afterEach(() => {
    if (root) {
      act(() => { root?.unmount() })
      root = null
    }
    host?.remove()
    host = null
  })

  it('dispatches allow_once, allow_always, and reject_once options with lighter chrome', () => {
    const onRespond = vi.fn()
    renderIntoDom(
      <AgentPanelV4PermissionCard prompt={SAMPLE_PROMPT} hostName="Codex" onRespond={onRespond} />,
    )

    const card = host!.querySelector('[data-board="acp.slot.permission-card"]')
    expect(card).toBeTruthy()
    expect(card?.getAttribute('data-waiting')).toBe('false')
    expect(card?.className).toContain('border-nomi-line')
    // Matches V4SpendBar order: Reject (left), Allow always (middle), Allow once (right)
    const buttonKinds = [...host!.querySelectorAll('[data-acp-permission-option]')].map((el) => el.getAttribute('data-acp-permission-option'))
    expect(buttonKinds).toEqual(['reject_once', 'allow_always', 'allow_once'])
    // No dismiss × => title heading has no trailing pr-8 gap
    expect(host!.querySelector('[data-v4-block="slot-title"]')?.className).not.toContain('pr-8')

    act(() => { (host!.querySelector('[data-acp-permission-option="allow_once"]') as HTMLButtonElement).click() })
    expect(onRespond).toHaveBeenLastCalledWith('req-42', 'allow-1')

    act(() => { (host!.querySelector('[data-acp-permission-option="allow_always"]') as HTMLButtonElement).click() })
    expect(onRespond).toHaveBeenLastCalledWith('req-42', 'allow-all')

    act(() => { (host!.querySelector('[data-acp-permission-option="reject_once"]') as HTMLButtonElement).click() })
    expect(onRespond).toHaveBeenLastCalledWith('req-42', 'deny-1')
  })

  it('yields top slot priority when Nomi spend card is active', () => {
    const permissionCard = (
      <AgentPanelV4PermissionCard prompt={SAMPLE_PROMPT} hostName="Codex" onRespond={vi.fn()} />
    )
    renderIntoDom(
      <AgentPanelV4Panel
        flow={[]}
        context={{}}
        slot={{
          kind: 'spend',
          title: 'Confirm spend',
          spendConfirmationId: 'op-1',
        }}
        slotHandlers={{ onPlanToggle: () => undefined, onCollapsePlan: () => undefined }}
        permissionCard={permissionCard}
      />,
    )

    expect(host!.querySelector('[data-acp-permission-slot="true"]')).toBeNull()
    expect(host!.textContent).toContain('Confirm spend')

    renderIntoDom(
      <AgentPanelV4Panel
        flow={[]}
        context={{}}
        slotHandlers={{ onPlanToggle: () => undefined, onCollapsePlan: () => undefined }}
        permissionCard={permissionCard}
      />,
    )

    expect(host!.querySelector('[data-acp-permission-slot="true"]')).toBeTruthy()
  })
})
