import React from 'react'
import type { AdapterInstallProgress } from '../../../../electron/agentHost/acpAdapterStore'
import type { AcpHostState } from '../../../../electron/agentHost/acpHost'
import type { AskUserReply } from '../../../../electron/shared/agentCapabilities/askUser'
import type {
  AcpDiscoveredAgent,
  AcpHostBridge,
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

const PRE_SWITCH_ERRORS = new Set(['not-installed', 'adapter-not-installed', 'invalid-request'])

function isTerminalAcpHostState(state: AcpHostState): boolean {
  switch (state) {
    case 'disconnected':
    case 'error':
    case 'closed':
      return true
    case 'connecting':
    case 'ready':
      return false
  }
}

export type AcpHostSessionState = Readonly<{
  available: boolean
  activeHostId: AcpHostId
  activeHostName: string
  hostState: AcpHostState
  adapterProgress: AdapterInstallProgress | null
  flow: readonly V4FlowItem[]
  running: boolean
  changeIdsByCallId: Readonly<Record<string, string>>
  agents: readonly AcpDiscoveredAgent[]
  pendingPermission: AcpPermissionPromptPayload | null
  pendingQuestion: AcpQuestionPromptPayload | null
  copiedAgentId: AcpDiscoveredAgent['id'] | null
  error: string | null
  selectHost: (hostId: AcpHostId) => Promise<void>
  reconnect: () => Promise<void>
  sendPrompt: (text: string) => Promise<void>
  cancelTurn: () => Promise<void>
  respondPermission: (requestId: string, optionId: string | null) => Promise<void>
  respondQuestion: (requestId: string, reply: AskUserReply | null) => Promise<void>
  markToolUndone: (toolCallId: string) => void
  clearError: () => void
  copyInstallCommand: (command: string, agentId: AcpDiscoveredAgent['id']) => void
}>

export function useAcpHostSession(
  bridgeOverride?: AcpHostBridge,
  thinkingLabel = '',
  projectId?: string | null,
): AcpHostSessionState {
  const bridge = bridgeOverride ?? resolveAcpHostBridge()
  const [activeHostId, setActiveHostId] = React.useState<AcpHostId>('nomi')
  const [hostState, setHostState] = React.useState<AcpHostState>('ready')
  const [adapterProgress, setAdapterProgress] = React.useState<AdapterInstallProgress | null>(null)
  const [stream, setStream] = React.useState<AcpStreamState>(EMPTY_ACP_STREAM)
  const [running, setRunning] = React.useState(false)
  const [agents, setAgents] = React.useState<readonly AcpDiscoveredAgent[]>([])
  const [pendingPermission, setPendingPermission] = React.useState<AcpPermissionPromptPayload | null>(null)
  const [pendingQuestion, setPendingQuestion] = React.useState<AcpQuestionPromptPayload | null>(null)
  const [copiedAgentId, setCopiedAgentId] = React.useState<AcpDiscoveredAgent['id'] | null>(null)
  const [error, setError] = React.useState<string | null>(null)

  const activeHostIdRef = React.useRef<AcpHostId>('nomi')
  const hostStateRef = React.useRef<AcpHostState>('ready')
  const pendingHostIdRef = React.useRef<AcpHostId | null>(null)
  const labelRef = React.useRef(thinkingLabel)
  const projectIdRef = React.useRef(projectId)

  activeHostIdRef.current = activeHostId
  hostStateRef.current = hostState
  labelRef.current = thinkingLabel
  projectIdRef.current = projectId

  React.useEffect(() => {
    if (!bridge) return
    let active = true
    void bridge.discover().then((list) => {
      if (active) setAgents(list)
    }).catch(() => undefined)

    const unsubscribe = bridge.onEvent((event: AcpHostEvent) => {
      if (event.kind === 'permission-resolved') {
        setPendingPermission((cur) => (cur?.requestId === event.requestId ? null : cur))
        return
      }
      if (event.kind === 'question-resolved') {
        setPendingQuestion((cur) => (cur?.requestId === event.requestId ? null : cur))
        return
      }
      const expected = pendingHostIdRef.current ?? activeHostIdRef.current
      const agentId = event.kind === 'permission-request' || event.kind === 'question-request'
        ? event.prompt.agentId
        : event.agentId
      if (agentId !== expected) return
      if (event.kind === 'adapter-progress') {
        setAdapterProgress(event.progress.phase === 'ready' ? null : event.progress)
        return
      }
      if (event.kind === 'state') {
        setHostState(event.state)
        setError(event.error ?? null)
        if (event.state === 'ready' || isTerminalAcpHostState(event.state)) {
          setAdapterProgress(null)
        }
        if (isTerminalAcpHostState(event.state)) {
          setRunning(false)
          setPendingQuestion(null)
          setStream((cur) => reduceAcpStream(cur, event, labelRef.current))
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
      active = false
      unsubscribe()
    }
  }, [bridge])

  const resetStream = (nextHostId: AcpHostId) => {
    if (nextHostId !== activeHostIdRef.current) {
      setStream(EMPTY_ACP_STREAM)
      setRunning(false)
    }
  }

  const selectHost = React.useCallback(async (hostId: AcpHostId) => {
    if (!bridge) {
      resetStream(hostId)
      activeHostIdRef.current = hostId
      pendingHostIdRef.current = null
      setActiveHostId(hostId)
      return
    }
    const prevState = hostStateRef.current
    setError(null)
    setAdapterProgress(null)
    setPendingPermission(null)
    setPendingQuestion(null)
    pendingHostIdRef.current = hostId
    setHostState('connecting')

    const result = await bridge.startOrSwitch(hostId, undefined, projectIdRef.current ?? undefined)
    if (pendingHostIdRef.current === hostId) {
      pendingHostIdRef.current = null
    }
    setAdapterProgress(null)

    if (result.ok) {
      resetStream(result.activeHostId)
      activeHostIdRef.current = result.activeHostId
      setActiveHostId(result.activeHostId)
      setHostState(result.state)
    } else {
      setHostState(PRE_SWITCH_ERRORS.has(result.code) ? prevState : 'error')
      setError(result.message)
    }
  }, [bridge])

  const reconnect = React.useCallback(async () => {
    if (activeHostId !== 'nomi') {
      await selectHost(activeHostId)
    }
  }, [activeHostId, selectHost])

  const sendPrompt = React.useCallback(async (text: string) => {
    if (!bridge || activeHostId === 'nomi') return
    const origin = activeHostIdRef.current
    const push = (action: Parameters<typeof reduceAcpStream>[1]) => {
      setStream((cur) => reduceAcpStream(cur, action, labelRef.current))
    }
    push({ kind: 'user', text })
    setRunning(true)
    setError(null)
    try {
      const res = await bridge.prompt(text)
      if (!res.ok && activeHostIdRef.current === origin) {
        setError(res.message)
        push({ kind: 'error', reason: res.message })
      }
    } catch (err) {
      if (activeHostIdRef.current === origin) {
        const reason = err instanceof Error ? err.message : String(err)
        setError(reason)
        push({ kind: 'error', reason })
      }
    } finally {
      if (activeHostIdRef.current === origin) {
        setRunning(false)
        setPendingQuestion(null)
        push({ kind: 'finalize' })
      }
    }
  }, [bridge, activeHostId])

  const cancelTurn = React.useCallback(async () => {
    if (bridge && activeHostId !== 'nomi') {
      await bridge.cancel()
    }
  }, [bridge, activeHostId])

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
  }, [])

  const copyInstallCommand = React.useCallback((command: string, agentId: AcpDiscoveredAgent['id']) => {
    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      void navigator.clipboard.writeText(command).then(() => setCopiedAgentId(agentId)).catch(() => undefined)
    }
  }, [])

  const activeHostName = activeHostId === 'nomi'
    ? 'Nomi'
    : agents.find((a) => a.id === activeHostId)?.displayName ?? activeHostId

  return {
    available: Boolean(bridge),
    activeHostId,
    activeHostName,
    hostState,
    adapterProgress,
    flow: stream.items,
    running,
    changeIdsByCallId: stream.changeIdsByCallId,
    agents,
    pendingPermission,
    pendingQuestion,
    copiedAgentId,
    error,
    selectHost,
    reconnect,
    sendPrompt,
    cancelTurn,
    respondPermission,
    respondQuestion,
    markToolUndone,
    clearError,
    copyInstallCommand,
  }
}
