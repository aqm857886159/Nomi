import React from 'react'
import { getDesktopBridge } from '../../desktop/bridge'
import type { ModelChatUsagePeriods, ModelUsagePeriods, ModelUsageRow } from '../../../electron/shared/contracts/modelSettingsAccount'

export function useModelUsage(vendor: string) {
  const [periods, setPeriods] = React.useState<ModelUsagePeriods | null>()
  const [revision, refresh] = React.useReducer(n => n + 1, 0)
  React.useEffect(() => {
    let active = true
    void Promise.resolve(getDesktopBridge()?.onboarding?.modelUsage?.(vendor)).then(
      rows => { if (active) setPeriods(rows ?? null) },
      () => { if (active) setPeriods(null) },
    )
    return () => { active = false }
  }, [vendor, revision])
  return { periods, refresh }
}

/** 用量页异步补算聊天估价，不阻塞生成列表首屏；旧桥未提供 `modelChatUsage` 时退回 `periods.chat`。 */
export function useModelChatUsage(vendor: string, periods: ModelUsagePeriods | null | undefined) {
  const reader = getDesktopBridge()?.onboarding?.modelChatUsage
  const [chatPeriods, setChatPeriods] = React.useState<ModelChatUsagePeriods | null>()
  const [revision, refresh] = React.useReducer(n => n + 1, 0)
  React.useEffect(() => {
    if (!reader) return
    let active = true
    setChatPeriods(undefined)
    void Promise.resolve(reader(vendor)).then(
      value => { if (active) setChatPeriods(value ?? null) },
      () => { if (active) setChatPeriods(null) },
    )
    return () => { active = false }
  }, [vendor, revision, reader])
  if (!reader) {
    return { chatPeriods: periods?.chat ?? null, chatLoading: periods === undefined, refresh }
  }
  return { chatPeriods: chatPeriods ?? null, chatLoading: chatPeriods === undefined, refresh }
}

export type ModelUsageTotal = {
  runs: number
  credits: number | null
  unknownRuns: number
  failedChargedRuns: number
}

export function usageTotal(rows: ModelUsageRow[]): ModelUsageTotal {
  let runs = 0
  let knownCredits = 0
  let hasKnown = false
  let unknownRuns = 0
  let failedChargedRuns = 0
  for (const row of rows) {
    runs += row.runs
    if (row.credits !== null) {
      knownCredits += row.credits
      hasKnown = true
    }
    unknownRuns += row.unknownRuns ?? (row.credits === null ? row.runs : 0)
    failedChargedRuns += row.failedChargedRuns ?? 0
  }
  return {
    runs,
    credits: hasKnown ? knownCredits : rows.length === 0 ? 0 : null,
    unknownRuns,
    failedChargedRuns,
  }
}
