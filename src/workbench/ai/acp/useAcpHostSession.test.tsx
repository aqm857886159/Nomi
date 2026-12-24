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

  it('keeps active host ready on not-installed failure and surfaces error message', async () => {
    let latest!: AcpHostSessionState
    const bridge: AcpHostBridge = {
      discover: vi.fn().mockResolvedValue([
        { id: 'codex', displayName: 'Codex', installed: false, path: null, source: 'missing' },
      ]),
      startOrSwitch: vi.fn().mockResolvedValueOnce({ ok: false, code: 'not-installed', message: 'Codex is not installed' }),
      prompt: vi.fn().mockResolvedValue({ ok: true }),
      cancel: vi.fn().mockResolvedValue({ ok: true }),
      respondPermission: vi.fn().mockResolvedValue({ ok: true }),
      respondQuestion: vi.fn().mockResolvedValue({ ok: true }),
      onEvent: () => () => undefined,
    }

    function Harness() {
      latest = useAcpHostSession(bridge)
      return null
    }
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
    await act(async () => { root!.render(<Harness />); await Promise.resolve() })

    await act(async () => { await latest.selectHost('codex') })
    expect(latest.activeHostId).toBe('nomi')
    expect(latest.hostState).toBe('ready')
    expect(latest.error).toBe('Codex is not installed')
  })

  it('handles mid-conversation Nomi -> Codex -> Nomi switch and switching while Codex is busy', async () => {
    let latest!: AcpHostSessionState
    let listener: ((event: AcpHostEvent) => void) | null = null
    let resolvePrompt!: (value: { ok: true }) => void
    const bridge: AcpHostBridge = {
      discover: vi.fn().mockResolvedValue([
        { id: 'codex', displayName: 'Codex', installed: true, path: '/usr/bin/codex', source: 'path' },
      ]),
      startOrSwitch: vi.fn(async (hostId) => (
        hostId === 'nomi'
          ? { ok: true, activeHostId: 'nomi', state: 'ready', sessionId: null }
          : { ok: true, activeHostId: 'codex', state: 'ready', sessionId: 'sess-c' }
      )),
      prompt: vi.fn(() => new Promise<{ ok: true }>((resolve) => { resolvePrompt = resolve })),
      cancel: vi.fn().mockResolvedValue({ ok: true }),
      respondPermission: vi.fn().mockResolvedValue({ ok: true }),
      respondQuestion: vi.fn().mockResolvedValue({ ok: true }),
      onEvent: (cb) => { listener = cb; return () => { listener = null } },
    }

    function Harness() {
      latest = useAcpHostSession(bridge, 'Thinking…', 'proj-1')
      return null
    }
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
    await act(async () => { root!.render(<Harness />); await Promise.resolve() })

    await act(async () => { await latest.selectHost('codex') })
    expect(latest.activeHostId).toBe('codex')

    let pendingTurn!: Promise<void>
    act(() => { pendingTurn = latest.sendPrompt('Inspect shots') })
    act(() => { listener?.({ kind: 'message-chunk', agentId: 'codex', text: 'Checking…' }) })
    expect(latest.running).toBe(true)
    expect(latest.flow.length).toBe(2)

    // Switch back to Nomi while Codex turn is still in flight
    await act(async () => { await latest.selectHost('nomi') })
    expect(latest.activeHostId).toBe('nomi')
    expect(latest.running).toBe(false)
    expect(latest.flow).toEqual([])

    // Stale Codex chunks and resolution do not corrupt Nomi view
    await act(async () => {
      listener?.({ kind: 'message-chunk', agentId: 'codex', text: 'stale reply' })
      resolvePrompt({ ok: true })
      await pendingTurn
    })
    expect(latest.activeHostId).toBe('nomi')
    expect(latest.flow).toEqual([])
  })
})
