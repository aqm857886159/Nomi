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
import { registerAcpHostIpc, resolveAcpProjectCwd, resolveCodexAcpLaunchSpec } from './acpHostIpc'
import type { AcpHostOptions } from './acpHost'

function makeSender() {
  return {
    isDestroyed: () => false,
    send: vi.fn(),
  }
}

function makeFakeHost(opts: AcpHostOptions, sessionId: string, closeSpy = vi.fn().mockResolvedValue(undefined)) {
  const initResponse = { protocolVersion: 1, agentCapabilities: { loadSession: true } }
  return {
    connect: vi.fn().mockResolvedValue(initResponse),
    newSession: vi.fn().mockImplementation(async () => {
      await opts.resolveMcpServers()
      return { sessionId }
    }),
    loadSession: vi.fn().mockResolvedValue({}),
    resumeSession: vi.fn(),
    authenticate: vi.fn().mockResolvedValue({}),
    prompt: vi.fn().mockResolvedValue({ stopReason: 'end_turn' }),
    cancel: vi.fn().mockResolvedValue(undefined),
    close: closeSpy,
    get initializeResponse() { return { protocolVersion: 1, agentCapabilities: { loadSession: true } } },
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

describe('resolveCodexAcpLaunchSpec', () => {
  it('resolves @agentclientprotocol/codex-acp runner with ELECTRON_RUN_AS_NODE, read-only mode, and CODEX_PATH', () => {
    const repoRoot = path.resolve(__dirname, '..', '..')
    const spec = resolveCodexAcpLaunchSpec('/usr/local/bin/codex', repoRoot, '/bin/electron', { PATH: '/usr/bin' })
    expect(spec.command).toBe('/bin/electron')
    expect(spec.args).toEqual([path.join(repoRoot, 'node_modules', '@agentclientprotocol', 'codex-acp', 'dist', 'index.js')])
    expect(fs.existsSync(spec.args[0]!)).toBe(true)
    expect(spec.env).toEqual({
      PATH: '/usr/bin',
      ELECTRON_RUN_AS_NODE: '1',
      INITIAL_AGENT_MODE: 'read-only',
      CODEX_PATH: '/usr/local/bin/codex',
    })
  })
})

describe('registerAcpHostIpc', () => {
  it('exposes only Codex in discover and rejects unverified assistant IDs', async () => {
    ipcHandlers.clear()
    const createHost = vi.fn()
    const reg = registerAcpHostIpc({
      discover: () => [
        { id: 'codex', displayName: 'Codex', acpArgs: [], path: null, source: 'missing' },
        { id: 'gemini', displayName: 'Gemini CLI', acpArgs: ['--acp'], path: '/usr/bin/gemini', source: 'path' },
        { id: 'claude-agent', displayName: 'Claude Agent', acpArgs: ['--hide-claude-auth'], path: '/usr/bin/claude-agent-acp', source: 'path' },
      ],
      createHost,
    })

    const sender = makeSender()
    const event = { sender }
    const discovered = await ipcHandlers.get(ACP_HOST_IPC_CHANNELS.discover)!(event) as Array<{ id: string; installed: boolean }>
    expect(discovered).toEqual([{ id: 'codex', displayName: 'Codex', installed: false, path: null, source: 'missing' }])

    const rejectedGemini = await ipcHandlers.get(ACP_HOST_IPC_CHANNELS.startOrSwitch)!(event, { hostId: 'gemini' })
    expect(rejectedGemini).toEqual({ ok: false, code: 'invalid-request', message: 'Unsupported assistant' })

    const missingCodex = await ipcHandlers.get(ACP_HOST_IPC_CHANNELS.startOrSwitch)!(event, { hostId: 'codex' })
    expect(missingCodex).toEqual({ ok: false, code: 'not-installed', message: 'Codex is not installed' })
    expect(createHost).not.toHaveBeenCalled()
    await reg.dispose()
  })

  it('launches bundled Codex bridge, injects nomi-acp MCP, validates permission optionId, and disposes cleanly', async () => {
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
        { id: 'codex', displayName: 'Codex', acpArgs: [], path: '/usr/local/bin/codex', source: 'path' },
      ],
      resolveAdapterLaunch: () => ({
        command: '/bin/electron',
        args: ['/app/resources/acp/codex-acp/index.mjs'],
        env: { ELECTRON_RUN_AS_NODE: '1', CODEX_PATH: '/usr/local/bin/codex' },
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

    const started = await ipcHandlers.get(ACP_HOST_IPC_CHANNELS.startOrSwitch)!(event, { hostId: 'codex', cwd: '/tmp/proj' })
    expect(started).toEqual({ ok: true, activeHostId: 'codex', state: 'ready', sessionId: 'sess-1' })
    expect(receivedServers).toEqual(injectedServers)

    const opts = capturedOpts as AcpHostOptions | null
    expect(opts?.codexPath).toBe('/usr/local/bin/codex')
    expect(opts?.command).toBe('/bin/electron')
    expect(opts?.args).toEqual(['/app/resources/acp/codex-acp/index.mjs'])
    expect(opts?.env).toEqual({
      ELECTRON_RUN_AS_NODE: '1',
      CODEX_PATH: '/usr/local/bin/codex',
      INITIAL_AGENT_MODE: 'read-only',
    })

    const reused = await ipcHandlers.get(ACP_HOST_IPC_CHANNELS.startOrSwitch)!(event, { hostId: 'codex', cwd: '/tmp/proj' })
    expect(reused).toEqual({ ok: true, activeHostId: 'codex', state: 'ready', sessionId: 'sess-1', resumed: true })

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

    // Switching back to Nomi keeps Codex running; only close/dispose kills it.
    const backToNomi = await ipcHandlers.get(ACP_HOST_IPC_CHANNELS.startOrSwitch)!(event, { hostId: 'nomi' })
    expect(backToNomi).toEqual({ ok: true, activeHostId: 'nomi', state: 'ready', sessionId: null })
    expect(closeSpy).not.toHaveBeenCalled()

    await ipcHandlers.get(ACP_HOST_IPC_CHANNELS.close)!(event)
    expect(closeSpy).toHaveBeenCalledTimes(1)

    await reg.dispose()
    expect(ipcHandlers.size).toBe(0)
  })

  it('rejects root/homedir/process.cwd, uses dedicated per-project dir, and forces INITIAL_AGENT_MODE=read-only', async () => {
    ipcHandlers.clear()
    const tmpUserData = fs.mkdtempSync(path.join(os.tmpdir(), 'nomi-acp-cwd-test-'))
    let capturedOpts: AcpHostOptions | null = null
    try {
      const reg = registerAcpHostIpc({
        discover: () => [
          { id: 'codex', displayName: 'Codex', acpArgs: [], path: '/usr/local/bin/codex', source: 'path' },
        ],
        resolveDefaultCwd: (_event, projectId) => resolveAcpProjectCwd(tmpUserData, projectId),
        resolveAdapterLaunch: () => ({
          command: '/bin/electron',
          args: ['/app/resources/acp/codex-acp/index.mjs'],
          env: { ELECTRON_RUN_AS_NODE: '1' },
        }),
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

      await reg.dispose()
    } finally {
      fs.rmSync(tmpUserData, { recursive: true, force: true })
    }
  })

  it('keeps Codex running, forwards events, and preserves pending permissions when switching view to Nomi', async () => {
    ipcHandlers.clear()
    let codexOpts: AcpHostOptions | null = null
    const closeSpy = vi.fn().mockResolvedValue(undefined)
    const reg = registerAcpHostIpc({
      discover: () => [
        { id: 'codex', displayName: 'Codex', acpArgs: [], path: '/usr/local/bin/codex', source: 'path' },
      ],
      resolveAdapterLaunch: () => ({
        command: '/bin/electron',
        args: ['/app/node_modules/@agentclientprotocol/codex-acp/dist/index.js'],
        env: { ELECTRON_RUN_AS_NODE: '1' },
      }),
      resolveMcpServers: () => [],
      createHost: (opts) => {
        codexOpts = opts
        return makeFakeHost(opts, 'sess-busy', closeSpy)
      },
    })

    const sender = makeSender()
    const event = { sender }
    await ipcHandlers.get(ACP_HOST_IPC_CHANNELS.startOrSwitch)!(event, { hostId: 'codex', cwd: '/tmp/proj' })
    const permPromise = codexOpts!.onPermissionRequest({
      sessionId: 'sess-busy',
      toolCall: { toolCallId: 'tc-busy', title: 'Run git status' },
      options: [{ optionId: 'allow-1', name: 'Allow once', kind: 'allow_once' }],
    })

    sender.send.mockClear()
    const switched = await ipcHandlers.get(ACP_HOST_IPC_CHANNELS.startOrSwitch)!(event, { hostId: 'nomi' })
    expect(switched).toEqual({ ok: true, activeHostId: 'nomi', state: 'ready', sessionId: null })
    expect(closeSpy).not.toHaveBeenCalled()

    codexOpts!.onMessageChunk?.({ content: { type: 'text', text: 'still working' } })
    expect(sender.send).toHaveBeenCalledWith(ACP_HOST_IPC_CHANNELS.event, {
      kind: 'message-chunk', agentId: 'codex', text: 'still working',
    })

    const back = await ipcHandlers.get(ACP_HOST_IPC_CHANNELS.startOrSwitch)!(event, { hostId: 'codex', cwd: '/tmp/proj' })
    expect(back).toEqual({ ok: true, activeHostId: 'codex', state: 'ready', sessionId: 'sess-busy', resumed: true })

    await reg.dispose()
    await expect(permPromise).resolves.toEqual({ outcome: { outcome: 'cancelled' } })
    expect(closeSpy).toHaveBeenCalledTimes(1)
  })

  it('resumes a persisted session via session/load, replays user_message_chunk, falls back to newSession, and supports authenticate', async () => {
    ipcHandlers.clear()
    let codexOpts: AcpHostOptions | null = null
    const loadSession = vi.fn().mockResolvedValueOnce({}).mockRejectedValueOnce(new Error('session not found'))
    const newSession = vi.fn().mockResolvedValue({ sessionId: 'sess-fresh' })
    const authenticate = vi.fn().mockResolvedValue({})

    const reg = registerAcpHostIpc({
      discover: () => [
        { id: 'codex', displayName: 'Codex', acpArgs: [], path: '/usr/local/bin/codex', source: 'path' },
      ],
      resolveAdapterLaunch: () => ({
        command: '/bin/electron',
        args: ['/app/node_modules/@agentclientprotocol/codex-acp/dist/index.js'],
        env: { ELECTRON_RUN_AS_NODE: '1' },
      }),
      resolveMcpServers: () => [],
      createHost: (opts) => {
        codexOpts = opts
        return {
          ...makeFakeHost(opts, 'sess-loaded'),
          loadSession,
          newSession,
          authenticate,
        } as unknown as ReturnType<typeof import('./acpHost').createAcpAgentHost>
      },
    })

    const sender = makeSender()
    const event = { sender }
    const resumed = await ipcHandlers.get(ACP_HOST_IPC_CHANNELS.startOrSwitch)!(event, {
      hostId: 'codex', cwd: '/tmp/proj-r1', resumeSessionId: 'sess-old',
    })
    expect(loadSession).toHaveBeenCalledWith('sess-old', '/tmp/proj-r1')
    expect(resumed).toEqual({ ok: true, activeHostId: 'codex', state: 'ready', sessionId: 'sess-old', resumed: true })

    codexOpts!.onUpdate?.({
      sessionId: 'sess-old',
      update: { sessionUpdate: 'user_message_chunk', content: { type: 'text', text: 'Previous prompt' } },
    })
    expect(sender.send).toHaveBeenCalledWith(ACP_HOST_IPC_CHANNELS.event, {
      kind: 'user-chunk', agentId: 'codex', text: 'Previous prompt',
    })

    const fallback = await ipcHandlers.get(ACP_HOST_IPC_CHANNELS.startOrSwitch)!(event, {
      hostId: 'codex', cwd: '/tmp/proj-r2', resumeSessionId: 'sess-missing',
    })
    expect(loadSession).toHaveBeenCalledWith('sess-missing', '/tmp/proj-r2')
    expect(newSession).toHaveBeenCalledWith('/tmp/proj-r2')
    expect(fallback).toEqual({ ok: true, activeHostId: 'codex', state: 'ready', sessionId: 'sess-fresh' })

    const authRes = await ipcHandlers.get(ACP_HOST_IPC_CHANNELS.authenticate)!(event, { projectId: 'proj-auth' })
    expect(authenticate).toHaveBeenCalledWith('chat-gpt')
    expect(authRes).toEqual({ ok: true, activeHostId: 'codex', state: 'ready', sessionId: 'sess-fresh' })

    await reg.dispose()
  })

  it('classifies authRequired (-32000) as not-signed-in', async () => {
    ipcHandlers.clear()
    const authError = Object.assign(new Error('Authentication required'), { code: -32000 })
    const reg = registerAcpHostIpc({
      discover: () => [
        { id: 'codex', displayName: 'Codex', acpArgs: [], path: '/usr/local/bin/codex', source: 'path' },
      ],
      resolveAdapterLaunch: () => ({
        command: '/bin/electron',
        args: ['/app/node_modules/@agentclientprotocol/codex-acp/dist/index.js'],
        env: { ELECTRON_RUN_AS_NODE: '1' },
      }),
      resolveMcpServers: () => [],
      createHost: (opts) => ({
        ...makeFakeHost(opts, 'sess-auth'),
        newSession: vi.fn().mockRejectedValue(authError),
      } as unknown as ReturnType<typeof import('./acpHost').createAcpAgentHost>),
    })
    const event = { sender: makeSender() }
    const res = await ipcHandlers.get(ACP_HOST_IPC_CHANNELS.startOrSwitch)!(event, { hostId: 'codex', cwd: '/tmp/proj-a' })
    expect(res).toEqual({ ok: false, code: 'not-signed-in', message: 'Authentication required' })
    await reg.dispose()
  })
})
