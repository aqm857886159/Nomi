// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { MantineProvider } from '@mantine/core'
import { I18nextProvider } from 'react-i18next'
import i18n from '../../../i18n'
import type { AcpHostBridge, AcpHostEvent } from '../../../../electron/shared/agentHost/acpHostContracts'
import { DesignEmptyState } from '../../../design'
import { AcpHostHeaderSlot, AcpHostStatusBanner } from '../v4/AgentPanelV4HostSwitcher'
import { AgentPanelV4Panel } from '../v4/AgentPanelV4Panel'
import { useAcpHostSession, type AcpHostSessionState } from './useAcpHostSession'

beforeAll(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  if (typeof window.matchMedia !== 'function') {
    Object.defineProperty(window, 'matchMedia', {
      writable: true,
      value: () => ({
        matches: false, media: '', onchange: null,
        addListener: () => undefined, removeListener: () => undefined,
        addEventListener: () => undefined, removeEventListener: () => undefined,
        dispatchEvent: () => false,
      }),
    })
  }
  if (typeof globalThis.ResizeObserver !== 'function') {
    globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver
  }
  if (typeof globalThis.IntersectionObserver !== 'function') {
    globalThis.IntersectionObserver = class { observe() {} unobserve() {} disconnect() {} takeRecords() { return [] } } as unknown as typeof IntersectionObserver
  }
})

function makeBridge(startOrSwitchImpl: AcpHostBridge['startOrSwitch']) {
  let listener: ((event: AcpHostEvent) => void) | null = null
  const bridge: AcpHostBridge = {
    discover: vi.fn().mockResolvedValue([
      { id: 'codex', displayName: 'Codex', installed: true, path: '/usr/local/bin/codex', source: 'path' },
    ]),
    startOrSwitch: vi.fn(startOrSwitchImpl),
    prompt: vi.fn().mockResolvedValue({ ok: true }),
    cancel: vi.fn().mockResolvedValue({ ok: true }),
    respondPermission: vi.fn().mockResolvedValue({ ok: true }),
    respondQuestion: vi.fn().mockResolvedValue({ ok: true }),
    onEvent: (cb) => { listener = cb; return () => { listener = null } },
  }
  return { bridge, emit: (event: AcpHostEvent) => listener?.(event) }
}

describe('ACP S2 Codex-only panel regressions', () => {
  let host: HTMLDivElement | null = null
  let root: ReturnType<typeof createRoot> | null = null

  afterEach(() => {
    if (root) { act(() => { root?.unmount() }); root = null }
    host?.remove(); host = null
  })

  it('renders streamed reply/tool rows and hides Nomi-only composer controls and context usage under Codex', async () => {
    let latest!: AcpHostSessionState
    const { bridge, emit } = makeBridge(async () => ({ ok: true, activeHostId: 'codex', state: 'ready', sessionId: 's-1' }))

    function Harness() {
      latest = useAcpHostSession(bridge, 'Thinking…', 'proj-1')
      const external = latest.activeHostId !== 'nomi'
      return (
        <I18nextProvider i18n={i18n}>
          <MantineProvider>
            <AgentPanelV4Panel
              flow={latest.flow}
              context={external ? {} : { used: 18400 }}
              slotHandlers={{ onPlanToggle: () => undefined, onCollapsePlan: () => undefined }}
              hostSwitcher={(nomiFace) => <AcpHostHeaderSlot acpHost={latest} nomiHeaderFace={nomiFace} />}
              composer={{
                externalHost: external,
                modelLabel: 'GPT-5.6',
                onAddFile: external ? undefined : () => undefined,
                onAddReference: external ? undefined : () => undefined,
              }}
            />
          </MantineProvider>
        </I18nextProvider>
      )
    }

    host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host)
    await act(async () => { root!.render(<Harness />); await Promise.resolve() })
    await act(async () => { await latest.selectHost('codex') })
    await act(async () => {
      const sending = latest.sendPrompt('Draft shot 1 please')
      emit({ kind: 'message-chunk', agentId: 'codex', text: 'Working on shot 1' })
      emit({ kind: 'tool-call', agentId: 'codex', call: { toolCallId: 'tc-1', title: 'Read canvas', status: 'in_progress', kind: 'read' } })
      await sending
    })

    const text = host.textContent ?? ''
    expect(text).toContain('Draft shot 1 please')
    expect(text).toContain('Working on shot 1')
    expect(text).toContain('Read canvas')
    expect(host.querySelector('[data-v4-block="context"]')).toBeNull()
    expect(host.querySelector('[data-v4-control="model"]')).toBeNull()
    expect(host.querySelector('[data-v4-control="skill"]')).toBeNull()
    expect(host.querySelector('[data-v4-control="permission"]')).toBeNull()
    expect(host.querySelector('[data-v4-control="add-file"]')).toBeNull()
    expect(host.querySelector('[data-acp-composer-badge]')).toBeNull()
  })

  it('shows disconnect/error message in one place above composer without header error pill', async () => {
    let latest!: AcpHostSessionState
    const { bridge } = makeBridge(async () => ({ ok: false, code: 'start-failed', message: 'Codex process exited' }))

    function Harness() {
      latest = useAcpHostSession(bridge, 'Thinking…', 'proj-1')
      return (
        <I18nextProvider i18n={i18n}>
          <MantineProvider>
            <AgentPanelV4Panel
              flow={latest.flow}
              context={{}}
              slotHandlers={{ onPlanToggle: () => undefined, onCollapsePlan: () => undefined }}
              hostSwitcher={(nomiFace) => <AcpHostHeaderSlot acpHost={latest} nomiHeaderFace={nomiFace} />}
              errorBanner={<AcpHostStatusBanner acpHost={{ ...latest, activeHostId: 'codex' }} errorText={latest.error ?? ''} />}
            />
          </MantineProvider>
        </I18nextProvider>
      )
    }

    host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host)
    await act(async () => { root!.render(<Harness />); await Promise.resolve() })
    await act(async () => { await latest.selectHost('codex') })

    expect(host.querySelector('[data-acp-host-state]')).toBeNull()
    expect(host.querySelectorAll('[data-acp-error="true"]')).toHaveLength(1)
    expect(host.querySelector('[data-acp-error="true"]')?.textContent).toContain(i18n.t('agentPanelV4.acpHost.errorStartFailed'))
    expect(host.querySelector('[data-acp-error="true"] span')?.getAttribute('title')).toBe('Codex process exited')
    expect(host.querySelector('[data-acp-error="true"]')?.textContent).not.toContain('进程')
    expect(host.querySelector('[data-acp-error="true"]')?.textContent).not.toContain('退出码')
    expect(host.querySelector('[data-acp-action="retry"]')).toBeTruthy()
  })

  it('shows Codex empty state without Nomi starters, hides History button, and uses Codex composer copy', async () => {
    let latest!: AcpHostSessionState
    const { bridge } = makeBridge(async () => ({ ok: true, activeHostId: 'codex', state: 'ready', sessionId: 's-empty' }))

    function Harness() {
      latest = useAcpHostSession(bridge, 'Thinking…', 'proj-empty')
      const external = latest.activeHostId !== 'nomi'
      return (
        <I18nextProvider i18n={i18n}>
          <MantineProvider>
            <AgentPanelV4Panel
              flow={latest.flow}
              context={{}}
              emptyOverride={external ? <div data-acp-empty="codex"><DesignEmptyState density="inline" title={i18n.t('agentPanelV4.acpHost.emptyTitle')} /></div> : undefined}
              onHistory={external ? undefined : () => undefined}
              slotHandlers={{ onPlanToggle: () => undefined, onCollapsePlan: () => undefined }}
              hostSwitcher={(nomiFace) => <AcpHostHeaderSlot acpHost={latest} nomiHeaderFace={nomiFace} />}
              composer={{ externalHost: external }}
            />
          </MantineProvider>
        </I18nextProvider>
      )
    }

    host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host)
    await act(async () => { root!.render(<Harness />); await Promise.resolve() })
    await act(async () => { await latest.selectHost('codex') })

    expect(host.querySelector('[data-acp-empty="codex"]')?.textContent).toBe(i18n.t('agentPanelV4.acpHost.emptyTitle'))
    expect(host.querySelector('[data-v4-starter]')).toBeNull()
    expect(host.querySelector('[data-v4-control="history"]')).toBeNull()
    const input = host.querySelector('[data-v4-control="input"]')
    expect(input?.getAttribute('aria-label')).toBe(i18n.t('agentPanelV4.acpHost.message'))
    expect(host.querySelector('[data-prompt-box="true"]')?.getAttribute('data-placeholder')).toBe(
      i18n.t('agentPanelV4.acpHost.placeholder'),
    )
  })
})
