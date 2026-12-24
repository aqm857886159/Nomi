import React from 'react'
import type { AcpHostState } from '../../../../electron/agentHost/acpHost'
import type { AskUserReply } from '../../../../electron/shared/agentCapabilities/askUser'
import type { ToolCall } from '../../../../electron/shared/agentLane/laneContracts'
import type {
  AcpDiscoveredAgent,
  AcpHostBridge,
  AcpHostErrorCode,
  AcpHostEvent,
  AcpHostId,
  AcpPermissionPromptPayload,
  AcpQuestionPromptPayload,
} from '../../../../electron/shared/agentHost/acpHostContracts'
import type { V4FlowItem } from '../v4/agentPanelV4Types'
import { EMPTY_ACP_STREAM, reduceAcpStream, type AcpStreamState } from './projectAcpStream'

export function resolveAcpHostBridge(
  host: { nomiDesktop?: { acpHost?: AcpHostBridge } } | undefined = globalThis as {
    nomiDesktop?: { acpHost?: AcpHostBridge }
  },
): AcpHostBridge | undefined {
  return host?.nomiDesktop?.acpHost
}

const PRE_SWITCH_ERRORS = new Set<AcpHostErrorCode>(['invalid-request'])
const SESSION_KEY_PREFIX = 'nomi:acp-codex-session:v1:'

function isTerminalState(state: AcpHostState): boolean {
  return state === 'disconnected' || state === 'error' || state === 'closed'
}

function readSavedSessionId(projectId?: string | null): string | undefined {
  if (!projectId) return undefined
  try {
    const value = globalThis.localStorage?.getItem(`${SESSION_KEY_PREFIX}${projectId}`)
    return value?.trim() || undefined
  } catch {
    return undefined
  }
}

function writeSavedSessionId(projectId: string | null | undefined, sessionId: string | null): void {
  if (!projectId) return
  try {
    const key = `${SESSION_KEY_PREFIX}${projectId}`
    if (sessionId?.trim()) globalThis.localStorage?.setItem(key, sessionId.trim())
    else globalThis.localStorage?.removeItem(key)
  } catch {
    /* ignore storage unavailability */
  }
}

export type AcpHostSessionState = Readonly<{
  available: boolean
  activeHostId: AcpHostId
  activeHostName: string
  hostState: AcpHostState
  flow: readonly V4FlowItem[]
  callsById: Readonly<Record<string, ToolCall>>
  running: boolean
  codexRunning: boolean
  codexNeedsApproval: boolean
  changeIdsByCallId: Readonly<Record<string, string>>
  agents: readonly AcpDiscoveredAgent[]
  pendingPermission: AcpPermissionPromptPayload | null
  pendingQuestion: AcpQuestionPromptPayload | null
  error: string | null
  errorCode: AcpHostErrorCode | null
  unfinishedPrompt: string | null
  selectHost: (hostId: AcpHostId) => Promise<void>
  refreshDiscovery?: () => Promise<void>
  reconnect: () => Promise<void>
  signIn: () => Promise<void>
  sendPrompt: (text: string) => Promise<void>
  cancelTurn: () => Promise<void>
  respondPermission: (requestId: string, optionId: string | null) => Promise<void>
  respondQuestion: (requestId: string, reply: AskUserReply | null) => Promise<void>
  markToolUndone: (toolCallId: string) => void
  clearError: () => void
  consumeUnfinishedPrompt: () => string | null
}>

export function useAcpHostSession(
  bridgeOverride?: AcpHostBridge,
  thinkingLabel = '',
  projectId?: string | null,
): AcpHostSessionState {
  const bridge = bridgeOverride ?? resolveAcpHostBridge()
  const [activeHostId, setActiveHostId] = React.useState<AcpHostId>('nomi')
  const [hostState, setHostState] = React.useState<AcpHostState>('ready')
  const [stream, setStream] = React.useState<AcpStreamState>(EMPTY_ACP_STREAM)
  const [running, setRunning] = React.useState(false)
  const [agents, setAgents] = React.useState<readonly AcpDiscoveredAgent[]>([])
  const [pendingPermission, setPendingPermission] = React.useState<AcpPermissionPromptPayload | null>(null)
  const [pendingQuestion, setPendingQuestion] = React.useState<AcpQuestionPromptPayload | null>(null)
  const [error, setError] = React.useState<string | null>(null)
  const [errorCode, setErrorCode] = React.useState<AcpHostErrorCode | null>(null)
  const [unfinishedPrompt, setUnfinishedPrompt] = React.useState<string | null>(null)

  const activeHostIdRef = React.useRef<AcpHostId>('nomi')
  const hostStateRef = React.useRef<AcpHostState>('ready')
  const runningRef = React.useRef(false)
  const sessionIdRef = React.useRef<string | null>(null)
  const lastPromptRef = React.useRef<string | null>(null)
  const labelRef = React.useRef(thinkingLabel)
  const projectIdRef = React.useRef(projectId)
  const prevProjectIdRef = React.useRef(projectId)
  const errorCodeRef = React.useRef<AcpHostErrorCode | null>(null)
  const mountedRef = React.useRef(true)
  const discoverInFlightRef = React.useRef<Promise<void> | null>(null)

  activeHostIdRef.current = activeHostId
  hostStateRef.current = hostState
  runningRef.current = running
  labelRef.current = thinkingLabel
  projectIdRef.current = projectId
  errorCodeRef.current = errorCode

  React.useEffect(() => {
    if (prevProjectIdRef.current === projectId) return
    prevProjectIdRef.current = projectId
    sessionIdRef.current = null
    lastPromptRef.current = null
    activeHostIdRef.current = 'nomi'
    setActiveHostId('nomi')
    setHostState('ready')
    setStream(EMPTY_ACP_STREAM)
    setRunning(false)
    setPendingPermission(null)
    setPendingQuestion(null)
    setError(null)
    setErrorCode(null)
    setUnfinishedPrompt(null)
    void bridge?.close?.()
  }, [bridge, projectId])

  const selectHostRef = React.useRef<((hostId: AcpHostId) => Promise<void>) | null>(null)

  const refreshDiscovery = React.useCallback(async () => {
    if (!bridge) return
    if (discoverInFlightRef.current) return discoverInFlightRef.current
    const task = Promise.resolve()
      .then(() => bridge.discover())
      .then((list) => {
        if (!mountedRef.current) return
        const filtered = list.filter((entry) => entry.id === 'codex')
        setAgents(filtered)
        if (
          filtered.some((entry) => entry.installed)
          && activeHostIdRef.current === 'codex'
          && errorCodeRef.current === 'not-installed'
        ) {
          setError(null)
          setErrorCode(null)
          errorCodeRef.current = null
          void selectHostRef.current?.('codex')
        }
      })
      .catch(() => undefined)
      .finally(() => {
        if (discoverInFlightRef.current === task) discoverInFlightRef.current = null
      })
    discoverInFlightRef.current = task
    return task
  }, [bridge])

  const codexInstalled = agents.some((entry) => entry.id === 'codex' && entry.installed)

  React.useEffect(() => {
    if (!bridge || codexInstalled || typeof window === 'undefined') return
    const onFocus = () => { void refreshDiscovery() }
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [bridge, codexInstalled, refreshDiscovery])

  React.useEffect(() => {
    if (!bridge) return
    mountedRef.current = true
    void refreshDiscovery()

    const unsubscribe = bridge.onEvent((event: AcpHostEvent) => {
      if (event.kind === 'permission-resolved') {
        setPendingPermission((cur) => (cur?.requestId === event.requestId ? null : cur))
        return
      }
      if (event.kind === 'question-resolved') {
        setPendingQuestion((cur) => (cur?.requestId === event.requestId ? null : cur))
        return
      }
      const agentId = event.kind === 'permission-request' || event.kind === 'question-request'
        ? event.prompt.agentId
        : event.agentId
      // Keep updating Codex state in the background even while viewing Nomi.
      if (agentId !== 'codex') return

      if (event.kind === 'state') {
        setHostState(event.state)
        if (event.sessionId) {
          sessionIdRef.current = event.sessionId
          writeSavedSessionId(projectIdRef.current, event.sessionId)
        }
        if (event.error) {
          setError(event.error)
          setErrorCode(event.errorCode ?? (event.sessionId ? 'stopped-mid-step' : 'start-failed'))
        } else if (event.state === 'ready') {
          setError(null)
          setErrorCode(null)
        } else if (isTerminalState(event.state)) {
          setErrorCode(event.errorCode ?? (runningRef.current || sessionIdRef.current ? 'stopped-mid-step' : 'start-failed'))
        }
        if (isTerminalState(event.state)) {
          if (runningRef.current && lastPromptRef.current) {
            setUnfinishedPrompt(lastPromptRef.current)
          }
          runningRef.current = false
          setRunning(false)
          setPendingQuestion(null)
          setStream((cur) => reduceAcpStream(cur, { ...event, error: undefined }, labelRef.current))
        }
      } else if (event.kind === 'permission-request') {
        setPendingPermission(event.prompt)
      } else if (event.kind === 'question-request') {
        setPendingQuestion(event.prompt)
      } else {
        setStream((cur) => reduceAcpStream(cur, event, labelRef.current))
      }
    })

    return () => {
      mountedRef.current = false
      unsubscribe()
    }
  }, [bridge, refreshDiscovery])

  React.useEffect(() => () => {
    void bridge?.close?.()
  }, [bridge])

  const selectHost = React.useCallback(async (hostId: AcpHostId) => {
    if (!bridge) {
      activeHostIdRef.current = hostId
      setActiveHostId(hostId)
      return
    }
    if (hostId === 'nomi') {
      // Switching to Nomi changes view only; keep Codex running and its stream intact.
      activeHostIdRef.current = 'nomi'
      setActiveHostId('nomi')
      void bridge.startOrSwitch('nomi', undefined, projectIdRef.current ?? undefined)
      return
    }
    const prevState = hostStateRef.current
    const savedSessionId = sessionIdRef.current ?? readSavedSessionId(projectIdRef.current)
    const shouldReplay = !sessionIdRef.current && Boolean(savedSessionId)
    setError(null)
    setErrorCode(null)
    setHostState('connecting')

    const result = await bridge.startOrSwitch('codex', undefined, projectIdRef.current ?? undefined, savedSessionId)

    if (result.ok) {
      if (result.activeHostId === 'codex') {
        sessionIdRef.current = result.sessionId
        writeSavedSessionId(projectIdRef.current, result.sessionId)
        if (!shouldReplay && !result.resumed) {
          setStream(EMPTY_ACP_STREAM)
          setRunning(false)
        } else if (!runningRef.current) {
          setStream((cur) => reduceAcpStream(cur, { kind: 'finalize' }, labelRef.current))
        }
      }
      activeHostIdRef.current = result.activeHostId
      setActiveHostId(result.activeHostId)
      setHostState(result.state)
    } else {
      setError(result.message)
      setErrorCode(result.code)
      if (result.code === 'not-signed-in' || result.code === 'not-installed') {
        activeHostIdRef.current = 'codex'
        setActiveHostId('codex')
        setHostState('ready')
      } else if (PRE_SWITCH_ERRORS.has(result.code)) {
        setHostState(prevState)
      } else {
        // Show the approved start-failed banner + Retry button on Codex instead of failing silently on Nomi.
        activeHostIdRef.current = 'codex'
        setActiveHostId('codex')
        setHostState('error')
      }
    }
  }, [bridge])

  const reconnect = React.useCallback(async () => {
    if (activeHostIdRef.current !== 'nomi') {
      await selectHost(activeHostIdRef.current)
    }
  }, [selectHost])

  selectHostRef.current = selectHost

  const signIn = React.useCallback(async () => {
    if (!bridge?.authenticate) return
    setError(null)
    setErrorCode(null)
    setHostState('connecting')
    const result = await bridge.authenticate(projectIdRef.current ?? undefined)
    if (result.ok && result.activeHostId === 'codex') {
      sessionIdRef.current = result.sessionId
      writeSavedSessionId(projectIdRef.current, result.sessionId)
      activeHostIdRef.current = 'codex'
      setActiveHostId('codex')
      setHostState(result.state)
    } else if (!result.ok) {
      setError(result.message)
      setErrorCode(result.code)
      setHostState(result.code === 'not-signed-in' ? 'ready' : 'error')
    }
  }, [bridge])

  const sendPrompt = React.useCallback(async (text: string) => {
    if (!bridge || activeHostIdRef.current === 'nomi') return
    const push = (action: Parameters<typeof reduceAcpStream>[1]) => {
      setStream((cur) => reduceAcpStream(cur, action, labelRef.current))
    }
    lastPromptRef.current = text
    setUnfinishedPrompt(null)
    push({ kind: 'user', text })
    runningRef.current = true
    setRunning(true)
    setError(null)
    setErrorCode(null)
    try {
      const res = await bridge.prompt(text)
      if (!res.ok) {
        const code: AcpHostErrorCode = res.code ?? 'stopped-mid-step'
        setError(res.message)
        setErrorCode(code)
        setUnfinishedPrompt(text)
      }
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err)
      setError(reason)
      setErrorCode('stopped-mid-step')
      setUnfinishedPrompt(text)
    } finally {
      runningRef.current = false
      setRunning(false)
      setPendingQuestion(null)
      push({ kind: 'finalize' })
    }
  }, [bridge])

  const cancelTurn = React.useCallback(async () => {
    if (bridge && activeHostIdRef.current !== 'nomi') {
      await bridge.cancel()
    }
  }, [bridge])

  const respondPermission = React.useCallback(async (requestId: string, optionId: string | null) => {
    if (!bridge) return
    await bridge.respondPermission(requestId, optionId)
    setPendingPermission((cur) => (cur?.requestId === requestId ? null : cur))
  }, [bridge])

  const respondQuestion = React.useCallback(async (requestId: string, reply: AskUserReply | null) => {
    if (!bridge) return
    await bridge.respondQuestion(requestId, reply)
    setPendingQuestion((cur) => (cur?.requestId === requestId ? null : cur))
  }, [bridge])

  const markToolUndone = React.useCallback((toolCallId: string) => {
    setStream((cur) => reduceAcpStream(cur, { kind: 'mark-undone', toolCallId }, labelRef.current))
  }, [])

  const clearError = React.useCallback(() => {
    setError(null)
    setErrorCode(null)
  }, [])

  const consumeUnfinishedPrompt = React.useCallback(() => {
    const prompt = unfinishedPrompt ?? lastPromptRef.current
    setUnfinishedPrompt(null)
    setError(null)
    setErrorCode(null)
    return prompt
  }, [unfinishedPrompt])

  const activeHostName = activeHostId === 'nomi' ? 'Nomi' : 'Codex'

  return {
    available: Boolean(bridge),
    activeHostId,
    activeHostName,
    hostState,
    flow: stream.items,
    callsById: stream.callsById,
    running,
    codexRunning: running,
    codexNeedsApproval: Boolean(pendingPermission || pendingQuestion),
    changeIdsByCallId: stream.changeIdsByCallId,
    agents,
    pendingPermission,
    pendingQuestion,
    error,
    errorCode,
    unfinishedPrompt,
    selectHost,
    refreshDiscovery,
    reconnect,
    signIn,
    sendPrompt,
    cancelTurn,
    respondPermission,
    respondQuestion,
    markToolUndone,
    clearError,
    consumeUnfinishedPrompt,
  }
}
