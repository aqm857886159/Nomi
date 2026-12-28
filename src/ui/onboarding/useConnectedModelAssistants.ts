import React from 'react'
import { useInViewport } from '@mantine/hooks'
import { getDesktopBridge } from '../../desktop/bridge'
import type { McpInfo } from '../../desktop/mcpBridgeTypes'
import { ASSISTANT_CLIENT_ORDER, type AssistantClientKey } from './assistantActivationState'
import { AssistantConnectionContext } from './assistantConnectionContext'
import { connectedModelAssistants } from './aiAssistedOnboardingContent'
import { useMcpUsage } from './useMcpUsage'

type AssistantSnapshot = { info: McpInfo | null; changedAt: Partial<Record<AssistantClientKey, number>> }

export function useAssistantSnapshot(active: boolean): AssistantSnapshot {
  const [snapshot, setSnapshot] = React.useState<AssistantSnapshot>({ info: null, changedAt: {} })
  const read = getDesktopBridge()?.capability?.mcpInfo
  React.useEffect(() => {
    if (!read || !active) return
    const refresh = () => {
      let info: McpInfo | null
      try { info = read() ?? null } catch { info = null }
      const now = Date.now()
      setSnapshot(previous => {
        const changedAt = { ...previous.changedAt }
        // 启动路径、配置版本或归属变更后，等该客户端重新握手。
        if (previous.info) for (const key of ASSISTANT_CLIENT_ORDER) {
          const before = previous.info.clients[key]
          const next = info?.clients[key]
          if (before?.configuredSettingsDir !== next?.configuredSettingsDir || before?.configuredCommand !== next?.configuredCommand
            || before?.configPath !== next?.configPath || before?.configState !== next?.configState
            || before?.revision !== next?.revision || before?.entryNotOwned !== next?.entryNotOwned
            || before?.installed !== next?.installed || before?.appInstalled !== next?.appInstalled) changedAt[key] = now
        }
        return { info, changedAt }
      })
    }
    refresh()
    window.addEventListener('focus', refresh)
    window.addEventListener('nomi-automation-policy-changed', refresh)
    return () => {
      window.removeEventListener('focus', refresh)
      window.removeEventListener('nomi-automation-policy-changed', refresh)
    }
  }, [active, read])
  return snapshot
}

// 切到“自动化与权限”时模型页保留挂载。回来重读配置，握手只由原管理页发起。
export function useConnectedModelAssistants() {
  const { ref, inViewport } = useInViewport<HTMLDivElement>()
  const visible = inViewport || typeof IntersectionObserver === 'undefined'
  const { info, changedAt } = useAssistantSnapshot(visible)
  const checks = React.useContext(AssistantConnectionContext)
  const usage = useMcpUsage()
  return { ref, clients: visible ? connectedModelAssistants(info, usage, checks?.results ?? {}, changedAt) : [] }
}
