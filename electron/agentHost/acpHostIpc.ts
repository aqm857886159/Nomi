import { ipcMain, type IpcMainInvokeEvent, type WebContents } from 'electron'
import { randomUUID } from 'node:crypto'
import path from 'node:path'
import type { ContentChunk, McpServer, RequestPermissionResponse } from '@agentclientprotocol/sdk'
import { assertTrustedSender } from '../ipcSenderGuard'
import {
  ACP_HOST_IPC_CHANNELS,
  ACP_LOCAL_INSTALL_COMMANDS,
  type AcpDiscoveredAgent,
  type AcpHostActionResult,
  type AcpHostEvent,
  type AcpHostId,
  type AcpHostStartResult,
} from '../shared/agentHost/acpHostContracts'
import { createAcpAgentHost, type AcpHostOptions } from './acpHost'
import { buildNomiAcpMcpServers } from './acpMcpServer'
import { decideAcpSessionTransition } from './acpSessionTransition'
import { discoverLocalAgents, type LocalAgentId, type LocalAgentLocation } from './localAgentDiscovery'

export type AcpAdapterLaunch = Readonly<{
  command: string
  args: readonly string[]
  env?: Readonly<Record<string, string | undefined>>
}>

export interface AcpHostIpcDependencies {
  discover?: () => LocalAgentLocation[]
  resolveAdapterLaunch?: (found: LocalAgentLocation) => Promise<AcpAdapterLaunch | null> | AcpAdapterLaunch | null
  resolveMcpServers?: () => Promise<McpServer[]> | McpServer[]
  createHost?: (opts: AcpHostOptions) => ReturnType<typeof createAcpAgentHost>
  resolveDefaultCwd?: (event: IpcMainInvokeEvent) => string
}

export interface AcpHostIpcRegistration {
  dispose(): Promise<void>
}

type PendingPermissionEntry = {
  resolve: (response: RequestPermissionResponse) => void
  validOptionIds: Set<string>
}

function chunkText(chunk: ContentChunk): string {
  return chunk.content.type === 'text' ? chunk.content.text : ''
}

function toDiscoveredView(loc: LocalAgentLocation): AcpDiscoveredAgent {
  return {
    id: loc.id,
    displayName: loc.displayName,
    installed: Boolean(loc.path),
    path: loc.path,
    source: loc.source,
    acpArgs: loc.acpArgs,
    ...(loc.requiresAdapter ? { requiresAdapter: loc.requiresAdapter } : {}),
    installCommand: ACP_LOCAL_INSTALL_COMMANDS[loc.id],
    ...(loc.error ? { error: loc.error } : {}),
  }
}

export function registerAcpHostIpc(deps: AcpHostIpcDependencies = {}): AcpHostIpcRegistration {
  const discover = deps.discover ?? (() => discoverLocalAgents())
  const resolveMcpServers = deps.resolveMcpServers ?? (() => buildNomiAcpMcpServers())
  const createHost = deps.createHost ?? createAcpAgentHost

  let activeHost: ReturnType<typeof createAcpAgentHost> | null = null
  let activeAgentId: LocalAgentId | null = null
  let activeSessionId: string | null = null
  let activeCwd: string | null = null
  let subscriber: WebContents | null = null
  const pendingPermissions = new Map<string, PendingPermissionEntry>()

  const emit = (event: AcpHostEvent): void => {
    if (subscriber && !subscriber.isDestroyed()) {
      subscriber.send(ACP_HOST_IPC_CHANNELS.event, event)
    }
  }

  const cancelAllPermissions = (): void => {
    for (const [requestId, entry] of pendingPermissions.entries()) {
      pendingPermissions.delete(requestId)
      entry.resolve({ outcome: { outcome: 'cancelled' } })
      emit({ kind: 'permission-resolved', requestId })
    }
  }

  const closeActive = async (): Promise<void> => {
    cancelAllPermissions()
    const host = activeHost
    activeHost = null
    activeAgentId = null
    activeSessionId = null
    activeCwd = null
    if (host) await host.close()
  }

  ipcMain.handle(ACP_HOST_IPC_CHANNELS.discover, (event) => {
    assertTrustedSender(event)
    return discover().map(toDiscoveredView)
  })

  ipcMain.handle(ACP_HOST_IPC_CHANNELS.startOrSwitch, async (event, payload: { hostId?: AcpHostId; cwd?: string }): Promise<AcpHostStartResult> => {
    assertTrustedSender(event)
    subscriber = event.sender
    const hostId = payload?.hostId
    if (!hostId || typeof hostId !== 'string') {
      return { ok: false, code: 'invalid-request', message: 'Missing hostId' }
    }
    if (hostId === 'nomi') {
      await closeActive()
      return { ok: true, activeHostId: 'nomi', state: 'ready', sessionId: null }
    }

    const found = discover().find((entry) => entry.id === hostId)
    if (!found || !found.path) {
      return { ok: false, code: 'not-installed', message: `${hostId} is not installed locally` }
    }

    const cwd = typeof payload?.cwd === 'string' && payload.cwd.trim()
      ? path.resolve(payload.cwd)
      : deps.resolveDefaultCwd?.(event) ?? process.cwd()

    const decision = decideAcpSessionTransition(
      activeAgentId && activeSessionId
        ? { driver: activeAgentId, continuationKey: activeCwd ?? cwd }
        : null,
      { driver: hostId, continuationKey: cwd },
    )
    if (decision.kind === 'reuse' && activeHost && activeSessionId) {
      return { ok: true, activeHostId: hostId, state: 'ready', sessionId: activeSessionId }
    }

    let launch: AcpAdapterLaunch = { command: found.path, args: found.acpArgs }
    if (found.requiresAdapter) {
      const resolvedAdapter = (await deps.resolveAdapterLaunch?.(found)) ?? null
      if (!resolvedAdapter) {
        return {
          ok: false,
          code: 'adapter-not-installed',
          message: `Adapter not installed: ${found.requiresAdapter}`,
        }
      }
      launch = resolvedAdapter
    }

    await closeActive()

    let createdHost: ReturnType<typeof createAcpAgentHost> | null = null
    const isCurrent = () => createdHost !== null && activeHost === createdHost

    try {
      const host = createHost({
        agentId: hostId,
        command: launch.command,
        args: launch.args,
        ...(launch.env ? { env: launch.env } : {}),
        cwd,
        ...(hostId === 'codex' ? { codexPath: found.path } : {}),
        resolveMcpServers,
        onStateChange: (state) => {
          if (!isCurrent()) return
          emit({ kind: 'state', agentId: hostId, state, sessionId: activeSessionId })
        },
        onMessageChunk: (chunk) => {
          if (!isCurrent()) return
          const text = chunkText(chunk)
          if (text) emit({ kind: 'message-chunk', agentId: hostId, text })
        },
        onThoughtChunk: (chunk) => {
          if (!isCurrent()) return
          const text = chunkText(chunk)
          if (text) emit({ kind: 'thought-chunk', agentId: hostId, text })
        },
        onToolCall: (call) => {
          if (!isCurrent()) return
          emit({ kind: 'tool-call', agentId: hostId, call })
        },
        onToolCallUpdate: (update) => {
          if (!isCurrent()) return
          emit({ kind: 'tool-call-update', agentId: hostId, update })
        },
        onPermissionRequest: (request) => {
          if (!isCurrent()) {
            return Promise.resolve({ outcome: { outcome: 'cancelled' } })
          }
          return new Promise<RequestPermissionResponse>((resolve) => {
            const requestId = randomUUID()
            const validOptionIds = new Set(request.options.map((opt) => opt.optionId))
            pendingPermissions.set(requestId, { resolve, validOptionIds })
            emit({ kind: 'permission-request', prompt: { requestId, agentId: hostId, request } })
          })
        },
      })
      createdHost = host
      activeHost = host
      activeAgentId = hostId
      activeCwd = cwd
      await host.connect()
      const session = await host.newSession(cwd)
      if (!isCurrent()) {
        return { ok: false, code: 'start-failed', message: 'Session superseded before ready' }
      }
      activeSessionId = session.sessionId
      emit({ kind: 'state', agentId: hostId, state: 'ready', sessionId: session.sessionId })
      return { ok: true, activeHostId: hostId, state: 'ready', sessionId: session.sessionId }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      const stillCurrent = isCurrent()
      if (stillCurrent) {
        await closeActive()
        emit({ kind: 'state', agentId: hostId, state: 'error', sessionId: null, error: message })
      }
      return { ok: false, code: 'start-failed', message }
    }
  })

  ipcMain.handle(ACP_HOST_IPC_CHANNELS.prompt, async (event, payload: { text?: string }): Promise<AcpHostActionResult> => {
    assertTrustedSender(event)
    if (!activeHost || !activeSessionId) return { ok: false, message: 'No active ACP session' }
    const text = typeof payload?.text === 'string' ? payload.text : ''
    if (!text.trim()) return { ok: false, message: 'Empty prompt' }
    try {
      await activeHost.prompt({ sessionId: activeSessionId, prompt: [{ type: 'text', text }] })
      return { ok: true }
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : String(error) }
    }
  })

  ipcMain.handle(ACP_HOST_IPC_CHANNELS.cancel, async (event): Promise<AcpHostActionResult> => {
    assertTrustedSender(event)
    if (!activeHost || !activeSessionId) return { ok: true }
    try {
      await activeHost.cancel(activeSessionId)
      return { ok: true }
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : String(error) }
    }
  })

  ipcMain.handle(ACP_HOST_IPC_CHANNELS.respondPermission, (event, payload: { requestId?: string; optionId?: string | null }): AcpHostActionResult => {
    assertTrustedSender(event)
    const requestId = payload?.requestId
    if (!requestId) return { ok: false, message: 'Missing requestId' }
    const entry = pendingPermissions.get(requestId)
    if (!entry) return { ok: false, message: 'Permission request not found' }
    const optionId = payload.optionId
    if (optionId !== null && optionId !== undefined) {
      if (typeof optionId !== 'string' || !entry.validOptionIds.has(optionId)) {
        return { ok: false, message: 'Invalid permission optionId' }
      }
      pendingPermissions.delete(requestId)
      entry.resolve({ outcome: { outcome: 'selected', optionId } })
    } else {
      pendingPermissions.delete(requestId)
      entry.resolve({ outcome: { outcome: 'cancelled' } })
    }
    emit({ kind: 'permission-resolved', requestId })
    return { ok: true }
  })

  return {
    async dispose(): Promise<void> {
      await closeActive()
      for (const channel of [
        ACP_HOST_IPC_CHANNELS.discover,
        ACP_HOST_IPC_CHANNELS.startOrSwitch,
        ACP_HOST_IPC_CHANNELS.prompt,
        ACP_HOST_IPC_CHANNELS.cancel,
        ACP_HOST_IPC_CHANNELS.respondPermission,
      ]) {
        ipcMain.removeHandler(channel)
      }
    },
  }
}
