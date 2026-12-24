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
    localStorage.clear()
    if (root) { act(() => { root?.unmount() }); root = null }
    host?.remove(); host = null
  })

  it('switches to Codex with ready state on not-installed failure, surfaces errorCode + message, and auto-connects on focus once installed', async () => {
    let latest!: AcpHostSessionState
    const discover = vi.fn()
      .mockResolvedValueOnce([{ id: 'codex', displayName: 'Codex', installed: false, path: null, source: 'missing' }])
      .mockResolvedValueOnce([{ id: 'codex', displayName: 'Codex', installed: true, path: '/usr/bin/codex', source: 'path' }])
    const startOrSwitch = vi.fn()
      .mockResolvedValueOnce({ ok: false, code: 'not-installed', message: 'Codex is not installed' })
      .mockResolvedValueOnce({ ok: true, activeHostId: 'codex', state: 'ready', sessionId: 'sess-after-install' })
    const bridge: AcpHostBridge = {
      discover,
      startOrSwitch,
      prompt: vi.fn().mockResolvedValue({ ok: true }),
      cancel: vi.fn().mockResolvedValue({ ok: true }),
      respondPermission: vi.fn().mockResolvedValue({ ok: true }),
      respondQuestion: vi.fn().mockResolvedValue({ ok: true }),
      onEvent: () => () => undefined,
    }

    function Harness() {
      latest = useAcpHostSession(bridge, 'Thinking…', 'proj-not-installed')
      return null
    }
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
    await act(async () => { root!.render(<Harness />); await Promise.resolve() })

    await act(async () => { await latest.selectHost('codex') })
    expect(latest.activeHostId).toBe('codex')
    expect(latest.hostState).toBe('ready')
    expect(latest.error).toBe('Codex is not installed')
    expect(latest.errorCode).toBe('not-installed')

    await act(async () => {
      window.dispatchEvent(new Event('focus'))
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(latest.agents[0]?.installed).toBe(true)
    expect(startOrSwitch).toHaveBeenCalledTimes(2)
    expect(latest.errorCode).toBeNull()
    expect(latest.error).toBeNull()
  })

  it('keeps Codex running and stream intact across Nomi <-> Codex view switches and tracks background approval state', async () => {
    let latest!: AcpHostSessionState
    let listener: ((event: AcpHostEvent) => void) | null = null
    let resolvePrompt!: (value: { ok: true }) => void
    const close = vi.fn().mockResolvedValue({ ok: true })
    const bridge: AcpHostBridge = {
      discover: vi.fn().mockResolvedValue([
        { id: 'codex', displayName: 'Codex', installed: true, path: '/usr/bin/codex', source: 'path' },
      ]),
      startOrSwitch: vi.fn(async (hostId) => (
        hostId === 'nomi'
          ? { ok: true, activeHostId: 'nomi', state: 'ready', sessionId: null }
          : { ok: true, activeHostId: 'codex', state: 'ready', sessionId: 'sess-c', resumed: true }
      )),
      close,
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

    // Switch back to Nomi while Codex turn is still in flight — Codex keeps running and stream stays intact.
    await act(async () => { await latest.selectHost('nomi') })
    expect(latest.activeHostId).toBe('nomi')
    expect(latest.codexRunning).toBe(true)
    expect(latest.codexNeedsApproval).toBe(false)
    expect(latest.flow.length).toBe(2)

    // Incoming permission request & reply chunk continue updating Codex state in the background.
    act(() => {
      listener?.({ kind: 'message-chunk', agentId: 'codex', text: ' still going' })
      listener?.({
        kind: 'permission-request',
        prompt: {
          requestId: 'req-bg',
          agentId: 'codex',
          request: { sessionId: 'sess-c', toolCall: { toolCallId: 'tc-1', title: 'Run' }, options: [] },
        },
      })
    })
    expect(latest.codexNeedsApproval).toBe(true)

    await act(async () => { await latest.selectHost('codex') })
    expect(latest.activeHostId).toBe('codex')
    expect(latest.pendingPermission?.requestId).toBe('req-bg')
    expect(latest.flow[1]).toMatchObject({ kind: 'assistant', text: 'Checking… still going' })

    await act(async () => {
      resolvePrompt({ ok: true })
      await pendingTurn
    })
    expect(latest.running).toBe(false)
    expect(latest.codexRunning).toBe(false)
  })

  it('persists only sessionId for session/load resume, uses activeHostIdRef in sendPrompt, and supports signIn + retry draft recovery', async () => {
    localStorage.setItem('nomi:acp-codex-session:v1:proj-resume', 'sess-saved')
    let latest!: AcpHostSessionState
    const startOrSwitch = vi.fn().mockResolvedValueOnce({ ok: true, activeHostId: 'codex', state: 'ready', sessionId: 'sess-saved', resumed: true })
    const authenticate = vi.fn().mockResolvedValue({ ok: true, activeHostId: 'codex', state: 'ready', sessionId: 'sess-authed' })
    const prompt = vi.fn().mockResolvedValue({ ok: false, code: 'stopped-mid-step', message: 'broken pipe' })
    const bridge: AcpHostBridge = {
      discover: vi.fn().mockResolvedValue([{ id: 'codex', displayName: 'Codex', installed: true, path: '/usr/bin/codex', source: 'path' }]),
      startOrSwitch,
      authenticate,
      prompt,
      cancel: vi.fn().mockResolvedValue({ ok: true }),
      respondPermission: vi.fn().mockResolvedValue({ ok: true }),
      respondQuestion: vi.fn().mockResolvedValue({ ok: true }),
      onEvent: () => () => undefined,
    }

    function Harness() {
      latest = useAcpHostSession(bridge, 'Thinking…', 'proj-resume')
      return null
    }
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
    await act(async () => { root!.render(<Harness />); await Promise.resolve() })

    // Keep reference to initial sendPrompt closure before switching to Codex.
    const staleSendPrompt = latest.sendPrompt
    await act(async () => { await latest.selectHost('codex') })
    expect(startOrSwitch).toHaveBeenCalledWith('codex', undefined, 'proj-resume', 'sess-saved')
    expect(localStorage.getItem('nomi:acp-codex-session:v1:proj-resume')).toBe('sess-saved')

    // Calling staleSendPrompt still succeeds because it reads activeHostIdRef.current.
    await act(async () => { await staleSendPrompt('Draft shot 2') })
    expect(prompt).toHaveBeenCalledWith('Draft shot 2')
    expect(latest.errorCode).toBe('stopped-mid-step')
    expect(latest.unfinishedPrompt).toBe('Draft shot 2')
    let restored: string | null = null
    act(() => { restored = latest.consumeUnfinishedPrompt() })
    expect(restored).toBe('Draft shot 2')
    expect(latest.errorCode).toBeNull()

    await act(async () => { await latest.signIn() })
    expect(authenticate).toHaveBeenCalledWith('proj-resume')
    expect(localStorage.getItem('nomi:acp-codex-session:v1:proj-resume')).toBe('sess-authed')
  })

  it('switches to Codex with error state on start-failed so the banner renders instead of failing silently', async () => {
    let latest!: AcpHostSessionState
    const bridge: AcpHostBridge = {
      discover: vi.fn().mockResolvedValue([
        { id: 'codex', displayName: 'Codex', installed: true, path: '/usr/bin/codex', source: 'path' },
      ]),
      startOrSwitch: vi.fn().mockResolvedValueOnce({ ok: false, code: 'start-failed', message: 'initialize -32603' }),
      prompt: vi.fn().mockResolvedValue({ ok: true }),
      cancel: vi.fn().mockResolvedValue({ ok: true }),
      respondPermission: vi.fn().mockResolvedValue({ ok: true }),
      respondQuestion: vi.fn().mockResolvedValue({ ok: true }),
      onEvent: () => () => undefined,
    }

    function Harness() {
      latest = useAcpHostSession(bridge, 'Thinking…', 'proj-start-fail')
      return null
    }
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
    await act(async () => { root!.render(<Harness />); await Promise.resolve() })

    await act(async () => { await latest.selectHost('codex') })
    expect(latest.activeHostId).toBe('codex')
    expect(latest.hostState).toBe('error')
    expect(latest.errorCode).toBe('start-failed')
    expect(latest.error).toBe('initialize -32603')
  })

  it('refreshes discovery on demand and on window focus while Codex is not installed', async () => {
    let latest!: AcpHostSessionState
    const discover = vi.fn()
      .mockResolvedValueOnce([{ id: 'codex', displayName: 'Codex', installed: false, path: null, source: 'missing' }])
      .mockResolvedValueOnce([{ id: 'codex', displayName: 'Codex', installed: true, path: '/usr/bin/codex', source: 'path' }])
    const bridge: AcpHostBridge = {
      discover,
      startOrSwitch: vi.fn().mockResolvedValue({ ok: true, activeHostId: 'codex', state: 'ready', sessionId: 's1' }),
      prompt: vi.fn().mockResolvedValue({ ok: true }),
      cancel: vi.fn().mockResolvedValue({ ok: true }),
      respondPermission: vi.fn().mockResolvedValue({ ok: true }),
      respondQuestion: vi.fn().mockResolvedValue({ ok: true }),
      onEvent: () => () => undefined,
    }

    function Harness() {
      latest = useAcpHostSession(bridge, 'Thinking…', 'proj-hot-install')
      return null
    }
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
    await act(async () => { root!.render(<Harness />); await Promise.resolve() })
    expect(latest.agents[0]?.installed).toBe(false)

    await act(async () => { window.dispatchEvent(new Event('focus')); await Promise.resolve() })
    expect(discover).toHaveBeenCalledTimes(2)
    expect(latest.agents[0]?.installed).toBe(true)
  })

  it('finalizes replayed assistant stream after session/load resume so no streaming cursor stays stuck', async () => {
    localStorage.setItem('nomi:acp-codex-session:v1:proj-cursor', 'sess-saved')
    let latest!: AcpHostSessionState
    let listener: ((event: AcpHostEvent) => void) | null = null
    const bridge: AcpHostBridge = {
      discover: vi.fn().mockResolvedValue([{ id: 'codex', displayName: 'Codex', installed: true, path: '/usr/bin/codex', source: 'path' }]),
      startOrSwitch: vi.fn(async () => {
        listener?.({ kind: 'message-chunk', agentId: 'codex', text: 'Replayed reply' })
        return { ok: true, activeHostId: 'codex', state: 'ready', sessionId: 'sess-saved', resumed: true }
      }),
      prompt: vi.fn().mockResolvedValue({ ok: true }),
      cancel: vi.fn().mockResolvedValue({ ok: true }),
      respondPermission: vi.fn().mockResolvedValue({ ok: true }),
      respondQuestion: vi.fn().mockResolvedValue({ ok: true }),
      onEvent: (cb) => { listener = cb; return () => { listener = null } },
    }

    function Harness() {
      latest = useAcpHostSession(bridge, 'Thinking…', 'proj-cursor')
      return null
    }
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
    await act(async () => { root!.render(<Harness />); await Promise.resolve() })

    await act(async () => { await latest.selectHost('codex') })
    expect(latest.flow[0]).toMatchObject({ kind: 'assistant', text: 'Replayed reply', status: 'complete' })
  })
})
