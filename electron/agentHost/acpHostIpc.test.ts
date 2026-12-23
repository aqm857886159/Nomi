import { describe, expect, it, vi } from 'vitest'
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
import { registerAcpHostIpc } from './acpHostIpc'
import type { AcpHostOptions } from './acpHost'

function makeSender() {
  return {
    isDestroyed: () => false,
    send: vi.fn(),
  }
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
  it('discovers agents, injects nomi-acp MCP into startOrSwitch, relays permissions, and disposes cleanly', async () => {
    ipcHandlers.clear()
    let capturedOpts: AcpHostOptions | null = null
    let receivedServers: McpServer[] | null = null
    const closeSpy = vi.fn().mockResolvedValue(undefined)
    const promptSpy = vi.fn().mockResolvedValue({ stopReason: 'end_turn' })
    const cancelSpy = vi.fn().mockResolvedValue(undefined)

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
      resolveMcpServers: () => injectedServers,
      createHost: (opts) => {
        capturedOpts = opts
        return {
          connect: vi.fn().mockResolvedValue({ protocolVersion: 1 }),
          newSession: vi.fn().mockImplementation(async () => {
            receivedServers = await opts.resolveMcpServers()
            return { sessionId: 'sess-1' }
          }),
          loadSession: vi.fn(),
          resumeSession: vi.fn(),
          prompt: promptSpy,
          cancel: cancelSpy,
          close: closeSpy,
          get initializeResponse() { return null },
          get activeToolCount() { return 0 },
          get pendingPermissionCount() { return 0 },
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

    await ipcHandlers.get(ACP_HOST_IPC_CHANNELS.respondPermission)!(event, { requestId, optionId: 'opt-allow' })
    await expect(permPromise).resolves.toEqual({ outcome: { outcome: 'selected', optionId: 'opt-allow' } })

    const backToNomi = await ipcHandlers.get(ACP_HOST_IPC_CHANNELS.startOrSwitch)!(event, { hostId: 'nomi' })
    expect(backToNomi).toEqual({ ok: true, activeHostId: 'nomi', state: 'ready', sessionId: null })
    expect(closeSpy).toHaveBeenCalledTimes(1)

    await reg.dispose()
    expect(ipcHandlers.size).toBe(0)
  })
})
