import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { ipcMain, type IpcMainInvokeEvent, type WebContents } from 'electron'
import type { ContentChunk, McpServer, RequestPermissionResponse } from '@agentclientprotocol/sdk'
import { assertTrustedSender } from '../ipcSenderGuard'
import { asarUnpackedJoin } from '../shared/asarUnpackedPath'
import {
  askUserReplySchema,
  askUserReplyText,
  type AskUserQuestion,
  type AskUserReply,
} from '../shared/agentCapabilities/askUser'
import {
  ACP_HOST_IPC_CHANNELS,
  type AcpDiscoveredAgent,
  type AcpHostActionResult,
  type AcpHostErrorCode,
  type AcpHostEvent,
  type AcpHostId,
  type AcpHostStartResult,
  type SupportedAcpAgentId,
} from '../shared/agentHost/acpHostContracts'
import { createAcpAgentHost, type AcpHostOptions } from './acpHost'
import { buildNomiAcpMcpServers } from './acpMcpServer'
import { decideAcpSessionTransition } from './acpSessionTransition'
import { discoverLocalAgents, type LocalAgentLocation } from './localAgentDiscovery'

export type AcpAdapterLaunch = Readonly<{
  command: string
  args: readonly string[]
  env?: Readonly<Record<string, string | undefined>>
}>

export interface AcpHostIpcDependencies {
  appPath?: string
  discover?: () => LocalAgentLocation[]
  resolveAdapterLaunch?: (found: LocalAgentLocation) => AcpAdapterLaunch | null
  resolveMcpServers?: () => Promise<McpServer[]> | McpServer[]
  createHost?: (opts: AcpHostOptions) => ReturnType<typeof createAcpAgentHost>
  resolveDefaultCwd?: (event: IpcMainInvokeEvent, projectId?: string) => string
}

export interface AcpHostIpcRegistration {
  askUser(questions: readonly AskUserQuestion[], signal: AbortSignal): Promise<string>
  dispose(): Promise<void>
}

type PendingPermission = {
  resolve: (response: RequestPermissionResponse) => void
  validOptionIds: Set<string>
}

type PendingQuestion = {
  questions: readonly AskUserQuestion[]
  resolve: (text: string) => void
  reject: (error: Error) => void
  cleanup: () => void
}

const DISMISSED_QUESTION_REPLY = 'The user dismissed the question card without answering. Do not invent an answer for him.'
const CODEX_ACP_ENTRY_SEGMENTS = ['node_modules', '@agentclientprotocol', 'codex-acp', 'dist', 'index.js'] as const
const AUTH_REQUIRED_RE = /authentication required|not signed in|unauthenticated|auth_required|login required|sign[- ]in/i

const chunkText = (chunk: ContentChunk): string => (chunk.content.type === 'text' ? chunk.content.text : '')
const errMsg = (error: unknown): string => (error instanceof Error ? error.message : String(error))

function isAuthRequiredError(error: unknown): boolean {
  if (error && typeof error === 'object' && 'code' in error && (error as { code?: unknown }).code === -32000) {
    return true
  }
  return AUTH_REQUIRED_RE.test(errMsg(error))
}

/** Resolves @agentclientprotocol/codex-acp's JS runner inside Electron's Node runtime (user supplies Codex binary via CODEX_PATH). */
export function resolveCodexAcpLaunchSpec(
  codexPath: string,
  appPath = path.resolve(__dirname, '..', '..'),
  execPath = process.execPath,
  baseEnv: Readonly<Record<string, string | undefined>> = process.env,
): AcpAdapterLaunch {
  const entryPath = asarUnpackedJoin(appPath, ...CODEX_ACP_ENTRY_SEGMENTS)
  if (!fs.existsSync(entryPath)) {
    throw new Error(`Codex bridge package missing: ${entryPath}`)
  }
  const env: Record<string, string> = {}
  for (const [key, value] of Object.entries(baseEnv)) {
    if (value !== undefined) env[key] = value
  }
  env.ELECTRON_RUN_AS_NODE = '1'
  env.INITIAL_AGENT_MODE = 'read-only'
  env.CODEX_PATH = codexPath
  return { command: execPath, args: [entryPath], env }
}

const isSupportedAgentId = (id: string): id is SupportedAcpAgentId => id === 'codex'

const toDiscoveredView = (loc: LocalAgentLocation): AcpDiscoveredAgent => ({
  id: 'codex',
  displayName: loc.displayName,
  installed: Boolean(loc.path),
  path: loc.path,
  source: loc.source,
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
  const resolveLaunch = deps.resolveAdapterLaunch ?? ((found: LocalAgentLocation) => (
    found.path ? resolveCodexAcpLaunchSpec(found.path, deps.appPath) : null
  ))

  let activeHost: ReturnType<typeof createAcpAgentHost> | null = null
  let activeAgentId: SupportedAcpAgentId | null = null
  let activeSessionId: string | null = null
  let activeCwd: string | null = null
  let subscriber: WebContents | null = null

  const pendingPermissions = new Map<string, PendingPermission>()
  const pendingQuestions = new Map<string, PendingQuestion>()

  const emit = (event: AcpHostEvent) => {
    if (subscriber && !subscriber.isDestroyed()) {
      subscriber.send(ACP_HOST_IPC_CHANNELS.event, event)
    }
  }

  const settleQuestion = (requestId: string, fn: (entry: PendingQuestion) => void) => {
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
    if (host) await host.close()
  }

  const discoverSupported = () => discover().filter((entry) => isSupportedAgentId(entry.id))

  ipcMain.handle(ACP_HOST_IPC_CHANNELS.discover, (event) => {
    assertTrustedSender(event)
    return discoverSupported().map(toDiscoveredView)
  })

  const resolveCwd = (event: IpcMainInvokeEvent, requestedCwd?: string, projectId?: string): string => {
    const requested = typeof requestedCwd === 'string' && requestedCwd.trim() ? path.resolve(requestedCwd) : ''
    if (requested && !isUnsafeCwd(requested)) return requested
    return deps.resolveDefaultCwd
      ? path.resolve(deps.resolveDefaultCwd(event, projectId))
      : resolveAcpProjectCwd(os.tmpdir(), projectId ? `nomi-${projectId}` : 'nomi-default')
  }

  const ensureCodexHost = async (
    event: IpcMainInvokeEvent,
    hostId: SupportedAcpAgentId,
    cwd: string | undefined,
    projectId: string | undefined,
  ): Promise<{ ok: true; host: ReturnType<typeof createAcpAgentHost>; resolvedCwd: string; init: Awaited<ReturnType<ReturnType<typeof createAcpAgentHost>['connect']>> | null; reused: boolean } | Extract<AcpHostStartResult, { ok: false }>> => {
    const found = discoverSupported().find((entry) => entry.id === hostId)
    if (!found?.path) return { ok: false, code: 'not-installed', message: 'Codex is not installed' }

    const resolvedCwd = resolveCwd(event, cwd, projectId)
    if (isUnsafeCwd(resolvedCwd)) return { ok: false, code: 'invalid-request', message: 'Refusing unsafe workspace directory' }

    const previous = activeAgentId && activeHost
      ? { driver: activeAgentId, continuationKey: activeCwd ?? resolvedCwd }
      : null
    if (decideAcpSessionTransition(previous, { driver: hostId, continuationKey: resolvedCwd }).kind === 'reuse' && activeHost) {
      return { ok: true, host: activeHost, resolvedCwd, init: activeHost.initializeResponse, reused: true }
    }

    let launch: AcpAdapterLaunch
    try {
      const resolved = resolveLaunch(found)
      if (!resolved) return { ok: false, code: 'start-failed', message: 'Could not launch Codex' }
      launch = resolved
    } catch (error) {
      return { ok: false, code: 'start-failed', message: errMsg(error) }
    }

    await closeActive()

    let createdHost: ReturnType<typeof createAcpAgentHost> | null = null
    const isCurrent = () => createdHost !== null && activeHost === createdHost

    try {
      const host = createHost({
        agentId: hostId,
        command: launch.command,
        args: launch.args,
        cwd: resolvedCwd,
        resolveMcpServers,
        env: { ...(launch.env ?? {}), INITIAL_AGENT_MODE: 'read-only' },
        codexPath: found.path,
        onStateChange: (state) => {
          if (!isCurrent()) return
          const errorCode: AcpHostErrorCode | undefined = state === 'disconnected' || state === 'error'
            ? (activeSessionId ? 'stopped-mid-step' : 'start-failed')
            : undefined
          emit({ kind: 'state', agentId: hostId, state, sessionId: activeSessionId, ...(errorCode ? { errorCode } : {}) })
        },
        onMessageChunk: (chunk) => {
          const text = isCurrent() ? chunkText(chunk) : ''
          if (text) emit({ kind: 'message-chunk', agentId: hostId, text })
        },
        onThoughtChunk: (chunk) => {
          const text = isCurrent() ? chunkText(chunk) : ''
          if (text) emit({ kind: 'thought-chunk', agentId: hostId, text })
        },
        onUpdate: (notification) => {
          if (!isCurrent()) return
          if (notification.update.sessionUpdate === 'user_message_chunk') {
            const text = chunkText(notification.update)
            if (text) emit({ kind: 'user-chunk', agentId: hostId, text })
          }
        },
        onToolCall: (call) => {
          if (isCurrent()) emit({ kind: 'tool-call', agentId: hostId, call })
        },
        onToolCallUpdate: (update) => {
          if (isCurrent()) emit({ kind: 'tool-call-update', agentId: hostId, update })
        },
        onPermissionRequest: (request) => {
          if (!isCurrent()) return Promise.resolve({ outcome: { outcome: 'cancelled' } })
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
      activeCwd = resolvedCwd

      const init = await host.connect()
      if (!isCurrent()) return { ok: false, code: 'start-failed', message: 'Session superseded before ready' }
      return { ok: true, host, resolvedCwd, init, reused: false }
    } catch (error) {
      const message = errMsg(error)
      const code: AcpHostErrorCode = isAuthRequiredError(error) ? 'not-signed-in' : 'start-failed'
      if (isCurrent()) {
        await closeActive()
        emit({ kind: 'state', agentId: hostId, state: 'error', sessionId: null, error: message, errorCode: code })
      }
      return { ok: false, code, message }
    }
  }

  const openOrLoadSession = async (
    host: ReturnType<typeof createAcpAgentHost>,
    hostId: SupportedAcpAgentId,
    resolvedCwd: string,
    init: Awaited<ReturnType<ReturnType<typeof createAcpAgentHost>['connect']>> | null,
    resumeSessionId?: string,
  ): Promise<AcpHostStartResult> => {
    const isCurrent = () => activeHost === host
    let resumed = false
    let sessionId: string | null = null
    if (resumeSessionId && init?.agentCapabilities?.loadSession === true) {
      try {
        await host.loadSession(resumeSessionId, resolvedCwd)
        sessionId = resumeSessionId
        resumed = true
      } catch (loadError) {
        if (isAuthRequiredError(loadError)) throw loadError
      }
    }
    if (!sessionId) {
      const session = await host.newSession(resolvedCwd)
      sessionId = session.sessionId
    }
    if (!isCurrent()) return { ok: false, code: 'start-failed', message: 'Session superseded before ready' }
    activeSessionId = sessionId
    emit({ kind: 'state', agentId: hostId, state: 'ready', sessionId })
    return { ok: true, activeHostId: hostId, state: 'ready', sessionId, ...(resumed ? { resumed: true } : {}) }
  }

  ipcMain.handle(
    ACP_HOST_IPC_CHANNELS.startOrSwitch,
    async (
      event,
      payload: { hostId?: AcpHostId; cwd?: string; projectId?: string; resumeSessionId?: string },
    ): Promise<AcpHostStartResult> => {
      assertTrustedSender(event)
      subscriber = event.sender

      const hostId = payload?.hostId
      if (hostId === 'nomi') {
        // Switching back to Nomi changes view only; keep Codex alive in the background.
        return { ok: true, activeHostId: 'nomi', state: 'ready', sessionId: null }
      }
      if (typeof hostId !== 'string' || !isSupportedAgentId(hostId)) {
        return { ok: false, code: 'invalid-request', message: 'Unsupported assistant' }
      }

      const ensured = await ensureCodexHost(event, hostId, payload?.cwd, payload?.projectId)
      if (!ensured.ok) return ensured
      if (ensured.reused && activeSessionId) {
        return { ok: true, activeHostId: hostId, state: 'ready', sessionId: activeSessionId, resumed: true }
      }

      try {
        return await openOrLoadSession(ensured.host, hostId, ensured.resolvedCwd, ensured.init, payload?.resumeSessionId)
      } catch (error) {
        const message = errMsg(error)
        const code: AcpHostErrorCode = isAuthRequiredError(error) ? 'not-signed-in' : 'start-failed'
        if (activeHost === ensured.host) {
          if (code === 'not-signed-in') {
            emit({ kind: 'state', agentId: hostId, state: 'ready', sessionId: activeSessionId, error: message, errorCode: code })
          } else {
            await closeActive()
            emit({ kind: 'state', agentId: hostId, state: 'error', sessionId: null, error: message, errorCode: code })
          }
        }
        return { ok: false, code, message }
      }
    },
  )

  ipcMain.handle(
    ACP_HOST_IPC_CHANNELS.authenticate,
    async (event, payload?: { projectId?: string }): Promise<AcpHostStartResult> => {
      assertTrustedSender(event)
      subscriber = event.sender
      const ensured = await ensureCodexHost(event, 'codex', undefined, payload?.projectId)
      if (!ensured.ok) return ensured
      try {
        await ensured.host.authenticate('chat-gpt')
        if (activeHost === ensured.host && activeSessionId) {
          emit({ kind: 'state', agentId: 'codex', state: 'ready', sessionId: activeSessionId })
          return { ok: true, activeHostId: 'codex', state: 'ready', sessionId: activeSessionId, resumed: true }
        }
        return await openOrLoadSession(ensured.host, 'codex', ensured.resolvedCwd, ensured.init)
      } catch (error) {
        const message = errMsg(error)
        const code: AcpHostErrorCode = isAuthRequiredError(error) ? 'not-signed-in' : 'start-failed'
        emit({ kind: 'state', agentId: 'codex', state: code === 'not-signed-in' ? 'ready' : 'error', sessionId: activeSessionId, error: message, errorCode: code })
        return { ok: false, code, message }
      }
    },
  )

  ipcMain.handle(ACP_HOST_IPC_CHANNELS.close, async (event): Promise<AcpHostActionResult> => {
    assertTrustedSender(event)
    await closeActive()
    return { ok: true }
  })

  ipcMain.handle(ACP_HOST_IPC_CHANNELS.prompt, async (event, payload: { text?: string }): Promise<AcpHostActionResult> => {
    assertTrustedSender(event)
    if (!activeHost || !activeSessionId) return { ok: false, code: 'stopped-mid-step', message: 'No active session' }
    const text = typeof payload?.text === 'string' ? payload.text : ''
    if (!text.trim()) return { ok: false, code: 'invalid-request', message: 'Empty prompt' }
    try {
      await activeHost.prompt({ sessionId: activeSessionId, prompt: [{ type: 'text', text }] })
      return { ok: true }
    } catch (error) {
      const code: AcpHostErrorCode = isAuthRequiredError(error) ? 'not-signed-in' : 'stopped-mid-step'
      return { ok: false, code, message: errMsg(error) }
    } finally {
      clearPendingQuestions('Prompt ended')
    }
  })

  ipcMain.handle(ACP_HOST_IPC_CHANNELS.cancel, async (event): Promise<AcpHostActionResult> => {
    assertTrustedSender(event)
    clearPendingQuestions('Turn cancelled')
    if (!activeHost || !activeSessionId) return { ok: true }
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
      if (!requestId) return { ok: false, message: 'Missing requestId' }
      const entry = pendingPermissions.get(requestId)
      if (!entry) return { ok: false, message: 'Permission request not found' }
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
      if (!requestId) return { ok: false, message: 'Missing requestId' }
      const entry = pendingQuestions.get(requestId)
      if (!entry) return { ok: false, message: 'Question request not found' }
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
      if (!activeHost || !activeAgentId) return Promise.reject(new Error('No active session'))
      if (!subscriber || subscriber.isDestroyed()) return Promise.reject(new Error('No active renderer subscriber'))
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
        ACP_HOST_IPC_CHANNELS.authenticate,
        ACP_HOST_IPC_CHANNELS.close,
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
