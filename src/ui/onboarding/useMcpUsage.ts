import React from 'react'
import { getDesktopBridge } from '../../desktop/bridge'
import { logRendererWarn } from '../../desktop/rendererLog'
import type { McpClientUsage } from '../../desktop/mcpBridgeTypes'

/**
 * 助手的使用情况（主进程内存里的账）：挂上时读一次，之后订阅主进程的推送（每秒最多一次）。
 * 订阅而不是轮询的理由和成本见 electron/capabilityCore/mcpUsageIpc.ts；老 preload 没有这个口就一直是空。
 */
export function useMcpUsage(enabled = true): Record<string, McpClientUsage> {
  const [usage, setUsage] = React.useState<Record<string, McpClientUsage>>({})
  const capability = getDesktopBridge()?.capability
  const read = capability?.mcpUsage
  const subscribe = capability?.onMcpUsage
  React.useEffect(() => {
    if (!enabled) return
    let alive = true
    let pushed = false
    const off = subscribe?.((snapshot) => {
      if (!alive) return
      pushed = true
      setUsage(snapshot)
    })
    if (!pushed) {
      void read?.().then((snapshot) => {
        if (alive && !pushed) setUsage(snapshot)
      }).catch((error) => logRendererWarn('mcp-usage-read-failed', undefined, error))
    }
    return () => { alive = false; off?.() }
  }, [enabled, read, subscribe])
  return usage
}
