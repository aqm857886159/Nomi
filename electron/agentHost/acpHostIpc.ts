import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { ipcMain, type IpcMainInvokeEvent, type WebContents } from 'electron'
import type { ContentChunk, McpServer, RequestPermissionResponse } from '@agentclientprotocol/sdk'
import { assertTrustedSender } from '../ipcSenderGuard'
import {
  askUserReplySchema,
  askUserReplyText,
  type AskUserQuestion,
  type AskUserReply,
} from '../shared/agentCapabilities/askUser'
import {
  ACP_HOST_IPC_CHANNELS,
  ACP_LOCAL_INSTALL_COMMANDS,
  type AcpDiscoveredAgent,
  type AcpHostActionResult,
  type AcpHostEvent,
  type AcpHostId,
  type AcpHostStartResult,
} from '../shared/agentHost/acpHostContracts'
import type { AdapterInstallProgress } from './acpAdapterStore'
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
  resolveAdapterLaunch?: (
    found: LocalAgentLocation,
    onProgress?: (progress: AdapterInstallProgress) => void,
  ) => Promise<AcpAdapterLaunch | null> | AcpAdapterLaunch | null
  resolveMcpServers?: () => Promise<McpServer[]> | McpServer[]
  createHost?: (opts: AcpHostOptions) => ReturnType<typeof createAcpAgentHost>
  resolveDefaultCwd?: (event: IpcMainInvokeEvent, projectId?: string) => string
}

export interface AcpHostIpcRegistration {
  askUser(questions: readonly AskUserQuestion[], signal: AbortSignal): Promise<string>
  dispose(): Promise<void>
}

type PendingPermissionEntry = {
  resolve: (response: RequestPermissionResponse) => void
  validOptionIds: Set<string>
}

type PendingQuestionEntry = {
  questions: readonly AskUserQuestion[]
  resolve: (text: string) => void
  reject: (error: Error) => void
  cleanup: () => void
}

const DISMISSED_QUESTION_REPLY = 'The user dismissed the question card without answering. Do not invent an answer for him.'

const chunkText = (chunk: ContentChunk): string => {
  return chunk.content.type === 'text' ? chunk.content.text : ''
}

const errMsg = (error: unknown): string => {
  return error instanceof Error ? error.message : String(error)
}

const toDiscoveredView = (loc: LocalAgentLocation): AcpDiscoveredAgent => ({
  id: loc.id,
  displayName: loc.displayName,
  installed: Boolean(loc.path),
  path: loc.path,
  source: loc.source,
  acpArgs: loc.acpArgs,
  installCommand: ACP_LOCAL_INSTALL_COMMANDS[loc.id],
  ...(loc.requiresAdapter ? { requiresAdapter: loc.requiresAdapter } : {}),
  ...(loc.error ? { error: loc.error } : {}),
})

const isUnsafeCwd = (dir: string): boolean => {
  const resolved = path.resolve(dir)
  return (
    path.parse(resolved).root === resolved
    || resolved === path.resolve(os.homedir())
    || resolved === path.resolve(process.cwd())
  )
}

/** Returns a dedicated per-project workspace directory under userData (never `/`, homedir, or `process.cwd()`). */
export function resolveAcpProjectCwd(userDataDir: string, projectId?: string): string {
  const rawKey = typeof projectId === 'string' && projectId.trim() ? projectId.trim() : 'default'
  const safeKey = rawKey.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 80) || 'default'
  const dir = path.join(path.resolve(userDataDir), 'acp-workspaces', safeKey)
  fs.mkdirSync(dir, { recursive: true })
  return dir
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
  const pendingQuestions = new Map<string, PendingQuestionEntry>()

  const emit = (event: AcpHostEvent) => {
    if (subscriber && !subscriber.isDestroyed()) {
      subscriber.send(ACP_HOST_IPC_CHANNELS.event, event)
    }
  }

  const settleQuestion = (requestId: string, fn: (entry: PendingQuestionEntry) => void) => {
    const entry = pendingQuestions.get(requestId)
    if (!entry) return
    pendingQuestions.delete(requestId)
    entry.cleanup()
    emit({ kind: 'question-resolved', requestId })
    fn(entry)
  }

  const clearPendingQuestions = (reason: string) => {
    for (const requestId of [...pendingQuestions.keys()]) {
      settleQuestion(requestId, (entry) => entry.reject(new Error(reason)))
    }
  }

  const closeActive = async () => {
    clearPendingQuestions('ACP session closed')
    for (const [requestId, entry] of pendingPermissions.entries()) {
      pendingPermissions.delete(requestId)
      entry.resolve({ outcome: { outcome: 'cancelled' } })
      emit({ kind: 'permission-resolved', requestId })
    }
    const host = activeHost
    activeHost = null
    activeAgentId = null
    activeSessionId = null
    activeCwd = null
    if (host) {
      await host.close()
    }
  }

  ipcMain.handle(ACP_HOST_IPC_CHANNELS.discover, (event) => {
    assertTrustedSender(event)
    return discover().map(toDiscoveredView)
  })

  ipcMain.handle(
    ACP_HOST_IPC_CHANNELS.startOrSwitch,
    async (
      event,
      payload: { hostId?: AcpHostId; cwd?: string; projectId?: string },
    ): Promise<AcpHostStartResult> => {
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
      if (!found?.path) {
        return { ok: false, code: 'not-installed', message: `${hostId} is not installed locally` }
      }

      const requested = typeof payload?.cwd === 'string' && payload.cwd.trim() ? path.resolve(payload.cwd) : ''
      const resolvedCwd = requested && !isUnsafeCwd(requested)
        ? requested
        : deps.resolveDefaultCwd
          ? path.resolve(deps.resolveDefaultCwd(event, payload?.projectId))
          : resolveAcpProjectCwd(os.tmpdir(), payload?.projectId ? `nomi-${payload.projectId}` : 'nomi-default')

      if (isUnsafeCwd(resolvedCwd)) {
        return { ok: false, code: 'invalid-request', message: 'Refusing unsafe ACP workspace directory' }
      }

      const cwd = resolvedCwd
      const previous = activeAgentId && activeSessionId
        ? { driver: activeAgentId, continuationKey: activeCwd ?? cwd }
        : null
      const decision = decideAcpSessionTransition(previous, { driver: hostId, continuationKey: cwd })
      if (decision.kind === 'reuse' && activeHost && activeSessionId) {
        return { ok: true, activeHostId: hostId, state: 'ready', sessionId: activeSessionId }
      }

      let launch: AcpAdapterLaunch = { command: found.path, args: found.acpArgs }
      if (found.requiresAdapter) {
        try {
          const adapter = (await deps.resolveAdapterLaunch?.(found, (progress) => {
            emit({ kind: 'adapter-progress', agentId: hostId, progress })
          })) ?? null
          if (!adapter) {
            return { ok: false, code: 'adapter-not-installed', message: `Adapter not installed: ${found.requiresAdapter}` }
          }
          launch = adapter
        } catch (error) {
          return { ok: false, code: 'adapter-not-installed', message: errMsg(error) }
        }
      }

      await closeActive()

      let createdHost: ReturnType<typeof createAcpAgentHost> | null = null
      const isCurrent = () => createdHost !== null && activeHost === createdHost
      const env: Readonly<Record<string, string | undefined>> | undefined = hostId === 'codex'
        ? { ...(launch.env ?? {}), INITIAL_AGENT_MODE: 'read-only' }
        : launch.env

      try {
        const host = createHost({
          agentId: hostId,
          command: launch.command,
          args: launch.args,
          cwd,
          resolveMcpServers,
          ...(env ? { env } : {}),
          ...(hostId === 'codex' ? { codexPath: found.path } : {}),
          onStateChange: (state) => {
            if (isCurrent()) {
              emit({ kind: 'state', agentId: hostId, state, sessionId: activeSessionId })
            }
          },
          onMessageChunk: (chunk) => {
            const text = isCurrent() ? chunkText(chunk) : ''
            if (text) {
              emit({ kind: 'message-chunk', agentId: hostId, text })
            }
          },
          onThoughtChunk: (chunk) => {
            const text = isCurrent() ? chunkText(chunk) : ''
            if (text) {
              emit({ kind: 'thought-chunk', agentId: hostId, text })
            }
          },
          onToolCall: (call) => {
            if (isCurrent()) {
              emit({ kind: 'tool-call', agentId: hostId, call })
            }
          },
          onToolCallUpdate: (update) => {
            if (isCurrent()) {
              emit({ kind: 'tool-call-update', agentId: hostId, update })
            }
          },
          onPermissionRequest: (request) => {
            if (!isCurrent()) {
              return Promise.resolve({ outcome: { outcome: 'cancelled' } })
            }
            return new Promise<RequestPermissionResponse>((resolve) => {
              const requestId = randomUUID()
              pendingPermissions.set(requestId, {
                resolve,
                validOptionIds: new Set(request.options.map((opt) => opt.optionId)),
              })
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
        const message = errMsg(error)
        if (isCurrent()) {
          await closeActive()
          emit({ kind: 'state', agentId: hostId, state: 'error', sessionId: null, error: message })
        }
        return { ok: false, code: 'start-failed', message }
      }
    },
  )

  ipcMain.handle(ACP_HOST_IPC_CHANNELS.prompt, async (event, payload: { text?: string }): Promise<AcpHostActionResult> => {
    assertTrustedSender(event)
    if (!activeHost || !activeSessionId) {
      return { ok: false, message: 'No active ACP session' }
    }
    const text = typeof payload?.text === 'string' ? payload.text : ''
    if (!text.trim()) {
      return { ok: false, message: 'Empty prompt' }
    }
    try {
      await activeHost.prompt({ sessionId: activeSessionId, prompt: [{ type: 'text', text }] })
      return { ok: true }
    } catch (error) {
      return { ok: false, message: errMsg(error) }
    } finally {
      clearPendingQuestions('ACP prompt ended')
    }
  })

  ipcMain.handle(ACP_HOST_IPC_CHANNELS.cancel, async (event): Promise<AcpHostActionResult> => {
    assertTrustedSender(event)
    clearPendingQuestions('ACP turn cancelled')
    if (!activeHost || !activeSessionId) {
      return { ok: true }
    }
    try {
      await activeHost.cancel(activeSessionId)
      return { ok: true }
    } catch (error) {
      return { ok: false, message: errMsg(error) }
    }
  })

  ipcMain.handle(
    ACP_HOST_IPC_CHANNELS.respondPermission,
    (event, payload: { requestId?: string; optionId?: string | null }): AcpHostActionResult => {
      assertTrustedSender(event)
      const requestId = payload?.requestId
      const optionId = payload?.optionId
      if (!requestId) {
        return { ok: false, message: 'Missing requestId' }
      }
      const entry = pendingPermissions.get(requestId)
      if (!entry) {
        return { ok: false, message: 'Permission request not found' }
      }
      if (optionId !== null && optionId !== undefined && (typeof optionId !== 'string' || !entry.validOptionIds.has(optionId))) {
        return { ok: false, message: 'Invalid permission optionId' }
      }
      pendingPermissions.delete(requestId)
      entry.resolve(optionId ? { outcome: { outcome: 'selected', optionId } } : { outcome: { outcome: 'cancelled' } })
      emit({ kind: 'permission-resolved', requestId })
      return { ok: true }
    },
  )

  ipcMain.handle(
    ACP_HOST_IPC_CHANNELS.respondQuestion,
    (event, payload: { requestId?: string; reply?: AskUserReply | null }): AcpHostActionResult => {
      assertTrustedSender(event)
      const requestId = payload?.requestId
      if (!requestId) {
        return { ok: false, message: 'Missing requestId' }
      }
      const entry = pendingQuestions.get(requestId)
      if (!entry) {
        return { ok: false, message: 'Question request not found' }
      }
      if (payload.reply === null) {
        settleQuestion(requestId, (cur) => cur.resolve(DISMISSED_QUESTION_REPLY))
        return { ok: true }
      }
      const parsed = askUserReplySchema.safeParse(payload.reply)
      if (!parsed.success) {
        return { ok: false, message: parsed.error.issues.map((i) => i.message).join('; ') || 'Invalid question reply' }
      }
      settleQuestion(requestId, (cur) => {
        cur.resolve(askUserReplyText(cur.questions.map((q) => q.question), parsed.data))
      })
      return { ok: true }
    },
  )

  return {
    askUser(questions, signal) {
      if (!activeHost || !activeAgentId) {
        return Promise.reject(new Error('No active ACP session'))
      }
      if (!subscriber || subscriber.isDestroyed()) {
        return Promise.reject(new Error('No active ACP renderer subscriber'))
      }
      if (signal.aborted) {
        return Promise.reject(signal.reason instanceof Error ? signal.reason : new Error('Question request aborted'))
      }
      const requestId = randomUUID()
      const agentId = activeAgentId
      return new Promise<string>((resolve, reject) => {
        const onAbort = () => {
          settleQuestion(requestId, (entry) => {
            entry.reject(signal.reason instanceof Error ? signal.reason : new Error('Question request aborted'))
          })
        }
        signal.addEventListener('abort', onAbort, { once: true })
        pendingQuestions.set(requestId, {
          questions,
          resolve,
          reject,
          cleanup: () => signal.removeEventListener('abort', onAbort),
        })
        emit({ kind: 'question-request', prompt: { requestId, agentId, questions } })
      })
    },
    async dispose() {
      await closeActive()
      for (const ch of [
        ACP_HOST_IPC_CHANNELS.discover,
        ACP_HOST_IPC_CHANNELS.startOrSwitch,
        ACP_HOST_IPC_CHANNELS.prompt,
        ACP_HOST_IPC_CHANNELS.cancel,
        ACP_HOST_IPC_CHANNELS.respondPermission,
        ACP_HOST_IPC_CHANNELS.respondQuestion,
      ]) {
        ipcMain.removeHandler(ch)
      }
    },
  }
}
