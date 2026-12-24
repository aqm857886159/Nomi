// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { MantineProvider } from '@mantine/core'
import { I18nextProvider } from 'react-i18next'
import i18n from '../../../i18n'
import type { AcpHostBridge, AcpHostEvent } from '../../../../electron/shared/agentHost/acpHostContracts'
import { AcpHostHeaderSlot, AcpHostProgressBar } from '../v4/AgentPanelV4HostSwitcher'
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
      {
        id: 'codex', displayName: 'Codex', installed: true, path: '/usr/local/bin/codex', source: 'path',
        acpArgs: [], requiresAdapter: '@agentclientprotocol/codex-acp', installCommand: 'npm i -g @openai/codex',
      },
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

describe('ACP consolidation red-before-fix regressions (S2b+S2c+S2d+S2e)', () => {
  let host: HTMLDivElement | null = null
  let root: ReturnType<typeof createRoot> | null = null

  afterEach(() => {
    if (root) { act(() => { root?.unmount() }); root = null }
    host?.remove(); host = null
  })

  it('#1 visibility E2E: renders creator sent prompt, streamed reply text, and tool row in AgentPanelV4Panel', async () => {
    let latest!: AcpHostSessionState
    const { bridge, emit } = makeBridge(async () => ({ ok: true, activeHostId: 'codex', state: 'ready', sessionId: 's-1' }))

    function Harness() {
      latest = useAcpHostSession(bridge, 'Thinking…', 'proj-1')
      return (
        <I18nextProvider i18n={i18n}>
          <MantineProvider>
            <AgentPanelV4Panel
              flow={latest.flow}
              context={{}}
              slotHandlers={{ onPlanToggle: () => undefined, onCollapsePlan: () => undefined }}
              hostSwitcher={(nomiFace) => <AcpHostHeaderSlot acpHost={latest} compact={false} nomiHeaderFace={nomiFace} />}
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
  })

  it('#2 visible adapter install progress and visible launch failure error in header/banner UI', async () => {
    let latest!: AcpHostSessionState
    let rejectStart!: (value: Awaited<ReturnType<AcpHostBridge['startOrSwitch']>>) => void
    const { bridge, emit } = makeBridge(() => new Promise((resolve) => { rejectStart = resolve }))

    function Harness() {
      latest = useAcpHostSession(bridge, 'Thinking…', 'proj-1')
      return (
        <I18nextProvider i18n={i18n}>
          <MantineProvider>
            <AcpHostHeaderSlot acpHost={latest} compact={false} />
            <AcpHostProgressBar hostState={latest.hostState} adapterProgress={latest.adapterProgress} />
            {latest.error ? <div role="alert" data-acp-error="true">{latest.error}</div> : null}
          </MantineProvider>
        </I18nextProvider>
      )
    }

    host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host)
    await act(async () => { root!.render(<Harness />); await Promise.resolve() })

    let switchPromise!: Promise<void>
    act(() => { switchPromise = latest.selectHost('codex') })
    act(() => { emit({ kind: 'adapter-progress', agentId: 'codex', progress: { phase: 'downloading', downloadedBytes: 50, totalBytes: 100 } }) })
    expect(host.querySelector('[data-acp-adapter-progress="downloading"]')).toBeTruthy()
    expect(host.textContent).toContain('50%')

    await act(async () => {
      rejectStart({ ok: false, code: 'adapter-not-installed', message: 'Adapter download failed: network timeout' })
      await switchPromise
    })
    expect(host.querySelector('[data-acp-adapter-progress]')).toBeNull()
    expect(host.querySelector('[data-acp-error="true"]')?.textContent).toContain('Adapter download failed: network timeout')
  })
})
