import { describe, expect, it, vi } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { McpServer, RequestPermissionResponse } from '@agentclientprotocol/sdk'

const ipcHandlers = new Map<string, (event: unknown, ...args: unknown[]) => unknown>()
vi.mock('electron', () => ({
  app: { isPackaged: false, getAppPath: () => '/app' },
  ipcMain: {
    handle: (channel: string, handler: (event: unknown, ...args: unknown[]) => unknown) => {
      ipcHandlers.set(channel, handler)
    },
    removeHandler: (channel: string) => {
      ipcHandlers.delete(channel)
    },
  },
}))
vi.mock('../ipcSenderGuard', () => ({
  assertTrustedSender: vi.fn(),
}))

import { ACP_HOST_IPC_CHANNELS } from '../shared/agentHost/acpHostContracts'
import { NOMI_ACP_MCP_SERVER_NAME, toAcpMcpServers } from './acpMcpServer'
import { registerAcpHostIpc, resolveAcpProjectCwd } from './acpHostIpc'
import type { AcpHostOptions } from './acpHost'

function makeSender() {
  return {
    isDestroyed: () => false,
    send: vi.fn(),
  }
}

function makeFakeHost(opts: AcpHostOptions, sessionId: string, closeSpy = vi.fn().mockResolvedValue(undefined)) {
  return {
    connect: vi.fn().mockResolvedValue({ protocolVersion: 1 }),
    newSession: vi.fn().mockImplementation(async () => {
      await opts.resolveMcpServers()
      return { sessionId }
    }),
    loadSession: vi.fn(),
    resumeSession: vi.fn(),
    prompt: vi.fn().mockResolvedValue({ stopReason: 'end_turn' }),
    cancel: vi.fn().mockResolvedValue(undefined),
    close: closeSpy,
    get initializeResponse() { return null },
    get activeToolCount() { return 0 },
    get pendingPermissionCount() { return 0 },
  } as unknown as ReturnType<typeof import('./acpHost').createAcpAgentHost>
}

describe('toAcpMcpServers', () => {
  it('converts mcpServerEntry shape into ACP stdio McpServer with env array', () => {
    const servers = toAcpMcpServers({
      command: '/path/to/electron',
      args: ['/path/to/mcpNodeLauncher.js'],
      env: { NOMI_MCP_CLIENT: 'nomi-acp', NOMI_MCP_STDIO: '1' },
    })
    expect(servers).toEqual([
      {
        name: NOMI_ACP_MCP_SERVER_NAME,
        command: '/path/to/electron',
        args: ['/path/to/mcpNodeLauncher.js'],
        env: [
          { name: 'NOMI_MCP_CLIENT', value: 'nomi-acp' },
          { name: 'NOMI_MCP_STDIO', value: '1' },
        ],
      },
    ])
  })
})

describe('registerAcpHostIpc', () => {
  it('fails closed with adapter-not-installed instead of spawning unpinned npx when requiresAdapter has no launcher', async () => {
    ipcHandlers.clear()
    const createHost = vi.fn()
    const reg = registerAcpHostIpc({
      discover: () => [
        { id: 'codex', displayName: 'Codex', acpArgs: [], requiresAdapter: '@agentclientprotocol/codex-acp', path: '/usr/local/bin/codex', source: 'path' },
      ],
      createHost,
    })

    const res = await ipcHandlers.get(ACP_HOST_IPC_CHANNELS.startOrSwitch)!({ sender: makeSender() }, { hostId: 'codex' })
    expect(res).toEqual({
      ok: false,
      code: 'adapter-not-installed',
      message: 'Adapter not installed: @agentclientprotocol/codex-acp',
    })
    expect(createHost).not.toHaveBeenCalled()
    await reg.dispose()
  })

  it('discovers agents, injects nomi-acp MCP with pinned adapter launcher, validates permission optionId, and disposes cleanly', async () => {
    ipcHandlers.clear()
    let capturedOpts: AcpHostOptions | null = null
    let receivedServers: McpServer[] | null = null
    const closeSpy = vi.fn().mockResolvedValue(undefined)
    const injectedServers: McpServer[] = toAcpMcpServers({
      command: '/bin/nomi',
      args: ['launcher.js'],
      env: { NOMI_MCP_CLIENT: 'nomi-acp' },
    })

    const reg = registerAcpHostIpc({
      discover: () => [
        { id: 'codex', displayName: 'Codex', acpArgs: [], requiresAdapter: '@agentclientprotocol/codex-acp', path: '/usr/local/bin/codex', source: 'path' },
        { id: 'gemini', displayName: 'Gemini CLI', acpArgs: ['--acp'], path: null, source: 'missing' },
      ],
      resolveAdapterLaunch: () => ({
        command: '/bin/electron',
        args: ['/pinned/codex-acp/index.js'],
        env: { ELECTRON_RUN_AS_NODE: '1' },
      }),
      resolveMcpServers: () => injectedServers,
      createHost: (opts) => {
        capturedOpts = opts
        return {
          ...makeFakeHost(opts, 'sess-1', closeSpy),
          newSession: vi.fn().mockImplementation(async () => {
            receivedServers = await opts.resolveMcpServers()
            return { sessionId: 'sess-1' }
          }),
        } as unknown as ReturnType<typeof import('./acpHost').createAcpAgentHost>
      },
    })

    const sender = makeSender()
    const event = { sender }

    const discovered = await ipcHandlers.get(ACP_HOST_IPC_CHANNELS.discover)!(event) as Array<{ id: string; installed: boolean; installCommand: string }>
    expect(discovered).toHaveLength(2)
    expect(discovered[0]).toMatchObject({ id: 'codex', installed: true })
    expect(discovered[1]).toMatchObject({ id: 'gemini', installed: false })
    expect(discovered[1].installCommand).toContain('gemini')

    const missingResult = await ipcHandlers.get(ACP_HOST_IPC_CHANNELS.startOrSwitch)!(event, { hostId: 'gemini' })
    expect(missingResult).toMatchObject({ ok: false, code: 'not-installed' })

    const started = await ipcHandlers.get(ACP_HOST_IPC_CHANNELS.startOrSwitch)!(event, { hostId: 'codex', cwd: '/tmp/proj' })
    expect(started).toEqual({ ok: true, activeHostId: 'codex', state: 'ready', sessionId: 'sess-1' })
    expect(receivedServers).toEqual(injectedServers)

    const opts = capturedOpts as AcpHostOptions | null
    expect(opts?.codexPath).toBe('/usr/local/bin/codex')
    expect(opts?.command).toBe('/bin/electron')
    expect(opts?.args).toEqual(['/pinned/codex-acp/index.js'])
    expect(opts?.env).toEqual({ ELECTRON_RUN_AS_NODE: '1', INITIAL_AGENT_MODE: 'read-only' })

    const reused = await ipcHandlers.get(ACP_HOST_IPC_CHANNELS.startOrSwitch)!(event, { hostId: 'codex', cwd: '/tmp/proj' })
    expect(reused).toEqual({ ok: true, activeHostId: 'codex', state: 'ready', sessionId: 'sess-1' })

    const permPromise: Promise<RequestPermissionResponse> = opts!.onPermissionRequest({
      sessionId: 'sess-1',
      toolCall: { toolCallId: 'tc-1', title: 'Run ls' },
      options: [
        { optionId: 'opt-allow', name: 'Allow once', kind: 'allow_once' },
        { optionId: 'opt-reject', name: 'Reject', kind: 'reject_once' },
      ],
    })
    const permCall = sender.send.mock.calls.find((call) => call[1]?.kind === 'permission-request')
    expect(permCall).toBeTruthy()
    const requestId = permCall![1].prompt.requestId as string

    const badOption = await ipcHandlers.get(ACP_HOST_IPC_CHANNELS.respondPermission)!(event, { requestId, optionId: 'forged-option' })
    expect(badOption).toEqual({ ok: false, message: 'Invalid permission optionId' })

    const validOption = await ipcHandlers.get(ACP_HOST_IPC_CHANNELS.respondPermission)!(event, { requestId, optionId: 'opt-allow' })
    expect(validOption).toEqual({ ok: true })
    await expect(permPromise).resolves.toEqual({ outcome: { outcome: 'selected', optionId: 'opt-allow' } })

    const backToNomi = await ipcHandlers.get(ACP_HOST_IPC_CHANNELS.startOrSwitch)!(event, { hostId: 'nomi' })
    expect(backToNomi).toEqual({ ok: true, activeHostId: 'nomi', state: 'ready', sessionId: null })
    expect(closeSpy).toHaveBeenCalledTimes(1)

    await reg.dispose()
    expect(ipcHandlers.size).toBe(0)
  })

  it('drops stale host A events after switching to host B and cancels stale permission requests', async () => {
    ipcHandlers.clear()
    const optsByAgent = new Map<string, AcpHostOptions>()

    const reg = registerAcpHostIpc({
      discover: () => [
        { id: 'gemini', displayName: 'Gemini CLI', acpArgs: ['--acp'], path: '/usr/bin/gemini', source: 'path' },
        { id: 'opencode', displayName: 'OpenCode', acpArgs: ['acp'], path: '/usr/bin/opencode', source: 'path' },
      ],
      resolveMcpServers: () => [],
      createHost: (opts) => {
        optsByAgent.set(opts.agentId, opts)
        return makeFakeHost(opts, `sess-${opts.agentId}`)
      },
    })

    const sender = makeSender()
    const event = { sender }

    await ipcHandlers.get(ACP_HOST_IPC_CHANNELS.startOrSwitch)!(event, { hostId: 'gemini', cwd: '/tmp/proj' })
    await ipcHandlers.get(ACP_HOST_IPC_CHANNELS.startOrSwitch)!(event, { hostId: 'opencode', cwd: '/tmp/proj' })

    sender.send.mockClear()

    const staleOpts = optsByAgent.get('gemini')!
    staleOpts.onStateChange?.('disconnected')
    staleOpts.onStateChange?.('closed')
    staleOpts.onMessageChunk?.({ content: { type: 'text', text: 'stale' } })
    const stalePerm = await staleOpts.onPermissionRequest({
      sessionId: 'sess-gemini',
      toolCall: { toolCallId: 'tc-stale', title: 'Stale action' },
      options: [{ optionId: 'allow', name: 'Allow', kind: 'allow_once' }],
    })

    expect(stalePerm).toEqual({ outcome: { outcome: 'cancelled' } })
    expect(sender.send).not.toHaveBeenCalled()

    optsByAgent.get('opencode')!.onStateChange?.('ready')
    expect(sender.send).toHaveBeenCalledWith(ACP_HOST_IPC_CHANNELS.event, {
      kind: 'state',
      agentId: 'opencode',
      state: 'ready',
      sessionId: 'sess-opencode',
    })

    await reg.dispose()
  })

  it('#3 security regression: rejects root/homedir/process.cwd, uses dedicated per-project dir, streams adapter progress, and forces INITIAL_AGENT_MODE=read-only for Codex', async () => {
    ipcHandlers.clear()
    const tmpUserData = fs.mkdtempSync(path.join(os.tmpdir(), 'nomi-acp-cwd-test-'))
    let capturedOpts: AcpHostOptions | null = null
    try {
      const reg = registerAcpHostIpc({
        discover: () => [
          { id: 'codex', displayName: 'Codex', acpArgs: [], requiresAdapter: '@agentclientprotocol/codex-acp', path: '/usr/local/bin/codex', source: 'path' },
        ],
        resolveDefaultCwd: (_event, projectId) => resolveAcpProjectCwd(tmpUserData, projectId),
        resolveAdapterLaunch: (_found, onProgress) => {
          onProgress?.({ phase: 'downloading', downloadedBytes: 10, totalBytes: 100 })
          onProgress?.({ phase: 'ready', downloadedBytes: 100, totalBytes: 100 })
          return { command: '/bin/electron', args: ['/pinned/codex-acp/index.js'], env: { ELECTRON_RUN_AS_NODE: '1' } }
        },
        resolveMcpServers: () => [],
        createHost: (opts) => {
          capturedOpts = opts
          return makeFakeHost(opts, 'sess-codex-safe')
        },
      })

      const sender = makeSender()
      const event = { sender }
      for (const badCwd of [undefined, path.parse(process.cwd()).root, os.homedir(), process.cwd()]) {
        await ipcHandlers.get(ACP_HOST_IPC_CHANNELS.startOrSwitch)!(event, { hostId: 'codex', cwd: badCwd, projectId: 'proj-alpha' })
        const opts = capturedOpts as AcpHostOptions | null
        const expected = path.join(tmpUserData, 'acp-workspaces', 'proj-alpha')
        expect(opts?.cwd).toBe(expected)
        expect(opts?.cwd).not.toBe(os.homedir())
        expect(opts?.cwd).not.toBe(process.cwd())
        expect(path.parse(opts!.cwd).root).not.toBe(opts?.cwd)
        expect(opts?.env?.INITIAL_AGENT_MODE).toBe('read-only')
        expect(opts?.env?.ELECTRON_RUN_AS_NODE).toBe('1')
      }

      const progressEvents = sender.send.mock.calls.filter((call) => call[1]?.kind === 'adapter-progress')
      expect(progressEvents.length).toBeGreaterThanOrEqual(1)
      await reg.dispose()
    } finally {
      fs.rmSync(tmpUserData, { recursive: true, force: true })
    }
  })
})
