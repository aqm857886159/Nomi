// 上手 4 步的进度（顶栏设置钮上的点 + 设置「通用」里那块清单共用这一份）。说明见 OnboardingChecklist.tsx 文件头。
import React from 'react'
import type { LaneWorkspaceProjection } from '../../../electron/shared/agentLane/laneContracts'
import { FIRST_FILM_NODE_IDS, isShippedFirstFilmResult, shippedAssistantTurns } from '../../../electron/shared/firstFilm'
import type { GenerationCanvasNode } from '../generationCanvas/model/generationCanvasTypes'
import { laneClient } from '../ai/lane/laneClient'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import { selectStableCanvasNodes } from '../generationCanvas/store/canvasNodeProjection'
import { useHasTextModel } from '../library/useHasTextModel'
import {
  type ChecklistStep,
  type ChecklistState,
  readChecklist,
  markChecklistStep,
  isChecklistDismissed,
  markChecklistDismissed,
  isChecklistExpired,
  hasCompletedFirstAgentTurn,
  markFirstAgentTurnCompleted,
} from './onboardingState'

/**
 * 当前工作区是否已经具备「已完成过 Agent 对话」的真实里程碑：
 * - 项目已存在多条历史线程（新建空白项目仅含默认单条 `main` 线程，不算）；或
 * - 当前线程非运行态且已落定至少一条完整助手回复（排除流式输出中与被打断的半句）。
 * 随包片子带来的那条对话不是他聊的：不算一条历史线程，里面自带的几句回复也不算。
 */
export function hasSettledAgentConversation(
  snapshot: Pick<LaneWorkspaceProjection, 'lanes' | 'active'>,
): boolean {
  if (snapshot.lanes.filter((lane) => shippedAssistantTurns(lane.laneName) === 0).length > 1) return true
  if (snapshot.active.running) return false
  const settled = snapshot.active.parts.filter(
    (part) => part.kind === 'assistant-text' && !part.streaming && !part.interrupted,
  )
  return settled.length > shippedAssistantTurns(snapshot.active.lane)
}

/** 画布上他自己做到哪了：随包片子带来的卡片和成品不算。 */
export function ownCanvasProgress(nodes: readonly Pick<GenerationCanvasNode, 'id' | 'status' | 'result'>[]): Pick<ChecklistState, 'storyboard' | 'generated'> {
  return {
    storyboard: nodes.some((node) => !FIRST_FILM_NODE_IDS.has(node.id)),
    generated: nodes.some((node) => node.status === 'success' && !isShippedFirstFilmResult(node)),
  }
}

const ALL_KEYS: ChecklistStep[] = ['model', 'storyboard', 'generated', 'exported']
/** 两处（顶栏的点、设置里的清单）各挂一个 hook；一处「不再提示」靠这条事件让另一处同一刻对齐。 */
const ONBOARDING_SYNC_EVENT = 'nomi-onboarding-checklist-sync'

export type OnboardingProgress = {
  effective: ChecklistState
  doneCount: number
  total: number
  nextKey: ChecklistStep | null
  /** 清单还该不该出现（没做完、没关掉、没过期）。 */
  active: boolean
  dismiss: () => void
}

export function useOnboardingProgress(): OnboardingProgress {
  // 清单只看有没有卡片、有没有 success 节点，不读 position → 位置稳定投影（suspect #1）。
  const nodes = useGenerationCanvasStore(selectStableCanvasNodes)
  const { hasTextModel: textModelReady } = useHasTextModel()
  const live = React.useMemo<ChecklistState>(
    () => ({
      model: textModelReady === true,
      ...ownCanvasProgress(nodes),
      exported: false, // 导出 fire-and-forget 无 live 源，只走 TimelinePreview 持久标记
    }),
    [textModelReady, nodes],
  )
  const [persisted, setPersisted] = React.useState<ChecklistState>(() => readChecklist())
  const [dismissed, setDismissed] = React.useState<boolean>(() => isChecklistDismissed())

  // live 新达成 → 落盘 + 刷新；跨组件写盘（导出）靠 storage/focus 回读。
  React.useEffect(() => {
    let changed = false
    for (const key of ALL_KEYS) {
      if (live[key] && !persisted[key]) {
        markChecklistStep(key)
        changed = true
      }
    }
    if (changed) setPersisted(readChecklist())
  }, [live, persisted])

  // 监听 Agent lane 投影（不触发顶栏重渲染）：完成首轮对话或存在多条历史线程时落盘里程碑并广播同步事件。
  React.useEffect(() => {
    const observe = (snapshot: LaneWorkspaceProjection): void => {
      if (!hasCompletedFirstAgentTurn() && hasSettledAgentConversation(snapshot)) {
        markFirstAgentTurnCompleted()
      }
    }
    observe(laneClient.workspace())
    return laneClient.subscribe(observe)
  }, [])

  React.useEffect(() => {
    const sync = () => {
      setPersisted(readChecklist())
      setDismissed(isChecklistDismissed())
    }
    window.addEventListener('storage', sync)
    window.addEventListener('focus', sync)
    window.addEventListener(ONBOARDING_SYNC_EVENT, sync)
    return () => {
      window.removeEventListener('storage', sync)
      window.removeEventListener('focus', sync)
      window.removeEventListener(ONBOARDING_SYNC_EVENT, sync)
    }
  }, [])

  const effective = React.useMemo<ChecklistState>(
    () => ({
      model: persisted.model || live.model,
      storyboard: persisted.storyboard || live.storyboard,
      generated: persisted.generated || live.generated,
      exported: persisted.exported || live.exported,
    }),
    [persisted, live],
  )
  const doneCount = ALL_KEYS.filter((key) => effective[key]).length
  const allDone = doneCount === ALL_KEYS.length

  // 首次显示落时间戳；满 2 天仍未完成 → 自动永久关闭（写持久标记，不再回来）。
  React.useEffect(() => {
    if (dismissed || allDone) return
    if (isChecklistExpired(Date.now())) {
      markChecklistDismissed()
      setDismissed(true)
    }
  }, [dismissed, allDone])

  const dismiss = React.useCallback(() => {
    markChecklistDismissed()
    setDismissed(true)
    // 设置里点「不再提示」→ 顶栏那个点同一刻消失（两处各挂一个 hook，靠这条事件对齐）。
    window.dispatchEvent(new Event(ONBOARDING_SYNC_EVENT))
  }, [])

  return {
    effective,
    doneCount,
    total: ALL_KEYS.length,
    nextKey: ALL_KEYS.find((key) => !effective[key]) ?? null,
    active: !allDone && !dismissed,
    dismiss,
  }
}
