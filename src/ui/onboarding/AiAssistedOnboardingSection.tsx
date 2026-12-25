import { adapterFailureIsObsolete } from './adapterTaskVisibility'
import type { ModelSettingsHomeConnection } from './ModelSettingsHome'
import type { DesktopHttpCertificationRun } from '../../desktop/onboardingBridgeTypes'
/**
 * 「用 AI 帮我接入」卡在模型页上的接线层。
 *
 * 分成容器 + 卡两层的理由：卡要能被设计实验室用**真实 props** 陈列（UI 交付定义 = 实验室截图拍板），
 * 所以它一行桥都不许读；桥、订阅与轮询这些只在真产品里成立的东西住这里。
 *
 * 进度**不新造状态机**：会话真相源是主进程（`integrationSessionGet` 的投影），
 * 这里只做「哪个会话是外部 Agent 在推」+「stage → 五步」两件事。
 */
import React, { type JSX } from 'react'

import { getDesktopBridge } from '../../desktop/bridge'
import { logRendererWarn } from '../../desktop/rendererLog'
import type { McpInfo } from '../../desktop/mcpBridgeTypes'
import type { IntegrationStage } from '../../../electron/shared/integrationContract'
import type { AssistantClientKey } from './assistantActivationState'
import { AiAssistedOnboardingCard } from './AiAssistedOnboardingCard'
import { projectAssistedProgress, type AssistedProgressView } from './assistedProgressProjection'

/** 会话轮询间隔。事件驱动拿不到 stage 变化（握手队列只在「要用户做点什么」时才响）。 */
const SESSION_POLL_MS = 1500

type LiveSession = { sessionId: string; host: AssistantClientKey | 'external' }
type SessionSnapshot = {
  sessionId: string
  stage: IntegrationStage
  name: string
  reasonCode: string | null
  runId: string
}

const TERMINAL: readonly IntegrationStage[] = ['completed', 'failed', 'partial', 'cancelled']

function readSnapshot(value: unknown, sessionId: string): SessionSnapshot | null {
  if (!value || typeof value !== 'object') return null
  const record = value as Record<string, unknown>
  const stage = record.stage
  if (typeof stage !== 'string') return null
  const config = (record.config ?? {}) as Record<string, unknown>
  const blocking = (record.blockingReason ?? null) as Record<string, unknown> | null
  const runId = (record.childRunRef as { runId?: unknown } | undefined)?.runId
  return {
    sessionId,
    stage: stage as IntegrationStage,
    runId: typeof runId === 'string' ? runId : '',
    name: typeof config.name === 'string' && config.name.trim() ? config.name : '',
    reasonCode: blocking && typeof blocking.code === 'string' ? blocking.code : null,
  }
}

export function AiAssistedOnboardingSection({ connections = [], runs = [] }: { connections?: readonly ModelSettingsHomeConnection[]; runs?: readonly DesktopHttpCertificationRun[] }): JSX.Element | null {
  const [info, setInfo] = React.useState<McpInfo | null>(null)
  const [session, setSession] = React.useState<LiveSession | null>(null)
  const [snapshot, setSnapshot] = React.useState<SessionSnapshot | null>(null)
  const lastLiveStage = React.useRef<IntegrationStage | null>(null)

  const bridge = getDesktopBridge()
  const readMcpInfo = bridge?.capability?.mcpInfo
  const listHandoffs = bridge?.onboarding?.integrationHandoffList
  const subscribeHandoffs = bridge?.onboarding?.integrationHandoffSubscribe
  const getSession = bridge?.onboarding?.integrationSessionGet

  // MCP 快照：卡只拿它判「这家连上没」和「其它」那段配置，读不到就整段状态行不显。
  React.useEffect(() => {
    if (!readMcpInfo) return
    const refresh = () => {
      try {
        setInfo(readMcpInfo() ?? null)
      } catch {
        setInfo(null)
      }
    }
    refresh()
    window.addEventListener('nomi-automation-policy-changed', refresh)
    return () => window.removeEventListener('nomi-automation-policy-changed', refresh)
  }, [readMcpInfo])

  // 谁在推这次接入：握手队列里 ownerClientId 不是 'nomi' 的那条 = 外部 Agent 发起的。
  React.useEffect(() => {
    if (!listHandoffs) return
    let alive = true
    const reload = () => {
      void listHandoffs()
        .then((entries) => {
          if (!alive) return
          const external = [...entries]
            .filter((entry) => entry.ownerClientId !== 'nomi')
            .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
            .at(-1)
          if (!external) return
          setSession((current) => (
            current?.sessionId === external.sessionId
              ? current
              : { sessionId: external.sessionId, host: external.ownerClientId as LiveSession['host'] }
          ))
        })
        .catch((error) => {
          // 老 preload / 桥异常：不显进度，也不谎报失败。
          logRendererWarn('onboarding-handoff-list-failed', undefined, error)
        })
    }
    reload()
    const unsubscribe = subscribeHandoffs?.(reload)
    return () => {
      alive = false
      unsubscribe?.()
    }
  }, [listHandoffs, subscribeHandoffs])

  // 会话本体：轮询到终态为止。终态没有步号，所以要记住它出事之前停在哪一步。
  React.useEffect(() => {
    if (!getSession || !session) return
    lastLiveStage.current = null
    let alive = true
    let timer: number | null = null
    const tick = () => {
      void getSession(session.sessionId)
        .then((value) => {
          if (!alive) return
          const next = readSnapshot(value, session.sessionId)
          setSnapshot(next)
          if (next && !TERMINAL.includes(next.stage)) lastLiveStage.current = next.stage
          if (!next || !TERMINAL.includes(next.stage)) timer = window.setTimeout(tick, SESSION_POLL_MS)
        })
        .catch(() => {
          if (alive) timer = window.setTimeout(tick, SESSION_POLL_MS)
        })
    }
    tick()
    return () => {
      alive = false
      if (timer !== null) window.clearTimeout(timer)
    }
  }, [getSession, session])

  const progress = React.useMemo(() => {
    if (!snapshot || snapshot.sessionId !== session?.sessionId) return null
    const view: AssistedProgressView = projectAssistedProgress({
      stage: snapshot.stage,
      lastLiveStage: lastLiveStage.current,
    })
    // 接完就把进度收起来：模型已经在上面的「已接入」里了，卡该退回它本来的样子。
    if (view.outcome === 'completed') return null
    // 没有子任务证据时保留真实结果。用户返回指引不等于这条失败已过时。
    if (view.outcome !== 'running' && snapshot.runId) {
      const run = runs.find((item) => item.id === snapshot.runId || item.childRunRef?.runId === snapshot.runId)
      if (run && adapterFailureIsObsolete(run, connections.flatMap((connection) => connection.models), runs)) return null
    }
    return {
      view,
      name: snapshot.name,
      clientKey: session.host !== 'external' ? session.host : null,
      reasonCode: snapshot.reasonCode,
    }
  }, [connections, runs, session, snapshot])

  const openAssistantConnections = React.useCallback(() => {
    window.dispatchEvent(new CustomEvent('nomi-open-settings', { detail: { tab: 'automation' } }))
  }, [])

  return (
    <AiAssistedOnboardingCard
      key={session?.sessionId}
      info={info}
      progress={progress}
      onOpenAssistantConnections={openAssistantConnections}
    />
  )
}
