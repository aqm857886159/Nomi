// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import type { AcpHostBridge, AcpHostEvent } from '../../../../electron/shared/agentHost/acpHostContracts'
import { useAcpHostSession, type AcpHostSessionState } from './useAcpHostSession'

beforeAll(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
})

describe('useAcpHostSession', () => {
  let host: HTMLDivElement | null = null
  let root: ReturnType<typeof createRoot> | null = null

  afterEach(() => {
    if (root) { act(() => { root?.unmount() }); root = null }
    host?.remove(); host = null
  })

  it('keeps previously active host id and ready state on adapter-not-installed failure while surfacing error', async () => {
    let latest!: AcpHostSessionState
    let listener: ((event: AcpHostEvent) => void) | null = null
    const bridge: AcpHostBridge = {
      discover: vi.fn().mockResolvedValue([
        { id: 'gemini', displayName: 'Gemini CLI', installed: true, path: '/usr/bin/gemini', source: 'path', acpArgs: ['--acp'], installCommand: 'npm i -g @google/gemini-cli' },
        { id: 'codex', displayName: 'Codex', installed: true, path: '/usr/bin/codex', source: 'path', acpArgs: [], requiresAdapter: '@agentclientprotocol/codex-acp', installCommand: 'npm i -g @openai/codex' },
      ]),
      startOrSwitch: vi.fn()
        .mockResolvedValueOnce({ ok: true, activeHostId: 'gemini', state: 'ready', sessionId: 'sess-g' })
        .mockResolvedValueOnce({ ok: false, code: 'adapter-not-installed', message: 'Adapter not installed: @agentclientprotocol/codex-acp' }),
      prompt: vi.fn().mockResolvedValue({ ok: true }),
      cancel: vi.fn().mockResolvedValue({ ok: true }),
      respondPermission: vi.fn().mockResolvedValue({ ok: true }),
      respondQuestion: vi.fn().mockResolvedValue({ ok: true }),
      onEvent: (cb) => { listener = cb; return () => { listener = null } },
    }

    function Harness() {
      latest = useAcpHostSession(bridge)
      return null
    }
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
    await act(async () => { root!.render(<Harness />); await Promise.resolve() })

    await act(async () => { await latest.selectHost('gemini') })
    expect(latest.activeHostId).toBe('gemini')
    expect(latest.hostState).toBe('ready')
    expect(latest.error).toBeNull()

    await act(async () => { await latest.selectHost('codex') })
    expect(latest.activeHostId).toBe('gemini')
    expect(latest.hostState).toBe('ready')
    expect(latest.error).toBe('Adapter not installed: @agentclientprotocol/codex-acp')

    // Stale event from codex is ignored while active host remains gemini
    act(() => { listener?.({ kind: 'state', agentId: 'codex', state: 'disconnected', sessionId: null }) })
    expect(latest.hostState).toBe('ready')
  })
})
