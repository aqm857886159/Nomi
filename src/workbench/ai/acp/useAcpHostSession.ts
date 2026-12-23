import React from 'react'
import type { AcpHostState } from '../../../../electron/agentHost/acpHost'
import type {
  AcpDiscoveredAgent,
  AcpHostBridge,
  AcpHostEvent,
  AcpHostId,
  AcpPermissionPromptPayload,
} from '../../../../electron/shared/agentHost/acpHostContracts'

interface AcpHostBridgeContainer {
  nomiDesktop?: { acpHost?: AcpHostBridge }
}

export function resolveAcpHostBridge(host: AcpHostBridgeContainer | undefined = globalThis as AcpHostBridgeContainer): AcpHostBridge | undefined {
  return host?.nomiDesktop?.acpHost
}

export type AcpHostSessionState = Readonly<{
  available: boolean
  activeHostId: AcpHostId
  activeHostName: string
  hostState: AcpHostState
  agents: readonly AcpDiscoveredAgent[]
  pendingPermission: AcpPermissionPromptPayload | null
  copiedAgentId: AcpDiscoveredAgent['id'] | null
  error: string | null
  selectHost: (hostId: AcpHostId) => Promise<void>
  reconnect: () => Promise<void>
  sendPrompt: (text: string) => Promise<void>
  cancelTurn: () => Promise<void>
  respondPermission: (requestId: string, optionId: string | null) => Promise<void>
  copyInstallCommand: (command: string, agentId: AcpDiscoveredAgent['id']) => void
}>

export function useAcpHostSession(bridgeOverride?: AcpHostBridge): AcpHostSessionState {
  const bridge = bridgeOverride ?? resolveAcpHostBridge()
  const [activeHostId, setActiveHostId] = React.useState<AcpHostId>('nomi')
  const activeHostIdRef = React.useRef<AcpHostId>('nomi')
  const pendingHostIdRef = React.useRef<AcpHostId | null>(null)
  activeHostIdRef.current = activeHostId
  const [hostState, setHostState] = React.useState<AcpHostState>('ready')
  const [agents, setAgents] = React.useState<readonly AcpDiscoveredAgent[]>([])
  const [pendingPermission, setPendingPermission] = React.useState<AcpPermissionPromptPayload | null>(null)
  const [copiedAgentId, setCopiedAgentId] = React.useState<AcpDiscoveredAgent['id'] | null>(null)
  const [error, setError] = React.useState<string | null>(null)

  React.useEffect(() => {
    if (!bridge) return
    let active = true
    void bridge.discover().then((list) => {
      if (active) setAgents(list)
    }).catch(() => undefined)
    const unsubscribe = bridge.onEvent((event: AcpHostEvent) => {
      if (event.kind === 'permission-resolved') {
        setPendingPermission((current) => (current?.requestId === event.requestId ? null : current))
        return
      }
      const expectedHostId = pendingHostIdRef.current ?? activeHostIdRef.current
      const eventAgentId = event.kind === 'permission-request' ? event.prompt.agentId : event.agentId
      if (eventAgentId !== expectedHostId) return
      if (event.kind === 'state') {
        setHostState(event.state)
        setError(event.error ?? null)
      } else if (event.kind === 'permission-request') {
        setPendingPermission(event.prompt)
      }
    })
    return () => {
      active = false
      unsubscribe()
    }
  }, [bridge])

  const selectHost = React.useCallback(async (hostId: AcpHostId) => {
    if (!bridge) {
      activeHostIdRef.current = hostId
      pendingHostIdRef.current = null
      setActiveHostId(hostId)
      return
    }
    setError(null)
    setPendingPermission(null)
    pendingHostIdRef.current = hostId
    setHostState('connecting')
    const result = await bridge.startOrSwitch(hostId)
    if (pendingHostIdRef.current === hostId) pendingHostIdRef.current = null
    if (result.ok) {
      activeHostIdRef.current = result.activeHostId
      setActiveHostId(result.activeHostId)
      setHostState(result.state)
    } else {
      setHostState('error')
      setError(result.message)
    }
  }, [bridge])

  const reconnect = React.useCallback(async () => {
    if (activeHostId === 'nomi') return
    await selectHost(activeHostId)
  }, [activeHostId, selectHost])

  const sendPrompt = React.useCallback(async (text: string) => {
    if (!bridge || activeHostId === 'nomi') return
    const result = await bridge.prompt(text)
    if (!result.ok) setError(result.message)
  }, [bridge, activeHostId])

  const cancelTurn = React.useCallback(async () => {
    if (!bridge || activeHostId === 'nomi') return
    await bridge.cancel()
  }, [bridge, activeHostId])

  const respondPermission = React.useCallback(async (requestId: string, optionId: string | null) => {
    if (!bridge) return
    await bridge.respondPermission(requestId, optionId)
    setPendingPermission((current) => (current?.requestId === requestId ? null : current))
  }, [bridge])

  const copyInstallCommand = React.useCallback((command: string, agentId: AcpDiscoveredAgent['id']) => {
    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      void navigator.clipboard.writeText(command).then(() => {
        setCopiedAgentId(agentId)
      }).catch(() => undefined)
    }
  }, [])

  const activeHostName = activeHostId === 'nomi'
    ? 'Nomi'
    : agents.find((agent) => agent.id === activeHostId)?.displayName ?? activeHostId

  return {
    available: Boolean(bridge),
    activeHostId,
    activeHostName,
    hostState,
    agents,
    pendingPermission,
    copiedAgentId,
    error,
    selectHost,
    reconnect,
    sendPrompt,
    cancelTurn,
    respondPermission,
    copyInstallCommand,
  }
}
