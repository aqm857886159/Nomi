// 对话流里的一条：哪一种内容画成哪一个积木。装配壳（AgentPanelV4Panel）只管把它们排好，不认识内容。
import React, { type JSX } from 'react'
import type { NomiProblemIdentity } from '../../../../electron/shared/observability/errorTaxonomy'
import { assistantFaultProblem } from '../lane/laneCommandFailure'
import { V4Tidied } from './AgentPanelV4Context'
import { V4AssistantMessage, V4Thinking, V4UserBubble } from './AgentPanelV4Message'
import { V4ErrorBar, V4Process, V4ToolFailureRow, V4ToolGroup, V4ToolReceipt } from './AgentPanelV4Receipt'
import { useV4Labels } from './agentPanelV4Labels'
import type { V4FlowItem } from './agentPanelV4Types'

/** 对话流里某一条的动作。`index` 是流内序号——调用方用它换回宿主的 itemId。 */
export type V4FlowHandlers = Readonly<{
  onCopy?: (text: string) => void
  onRetry?: (index: number) => void
  onContinue?: (index: number) => void
  onUndoTool?: (toolCallId: string) => void
  onShowTool?: (toolCallId: string) => void
  onErrorAction?: (index: number) => void
  /** 失败行上的「反馈」。宿主接了才画那颗钮（#789 的规矩：画出来的必须接得上）。 */
  onFeedback?: (index: number, reason: string, problem: NomiProblemIdentity, turnId?: string) => void
}>

/** 对话流里的一条 = 一个积木；哪个积木由 kind 决定，壳不认识内容。 */
function V4FlowRowImpl({
  item,
  index,
  darkMode,
  inProcess,
  handlers,
}: {
  item: V4FlowItem
  index?: number
  darkMode: boolean
  inProcess?: boolean
  handlers?: V4FlowHandlers
}): JSX.Element {
  const labels = useV4Labels()
  const at = index ?? 0
  if (item.kind === 'user') return <V4UserBubble text={item.text} chips={item.chips} aboutClipId={item.aboutClipId} darkMode={darkMode} />
  if (item.kind === 'assistant') {
    // 每个动作**接了才画钮**：没有 handler 的钮和能用的钮长得一模一样，而按下去一个有事、
    // 一个没事（2026-09-14 用户报的「重试点了没反应」）。「继续」还要多一个条件——
    // 没有 `continuationEntryId` 就是没有半句话可接，宿主那边本来也会原地返回。
    return (
      <V4AssistantMessage
        text={item.text}
        status={item.status}
        {...(item.skill ? { skill: item.skill } : {})}
        labels={labels.assistant}
        {...(handlers?.onCopy ? { onCopy: handlers.onCopy } : {})}
        {...(handlers?.onRetry ? { onRetry: () => handlers.onRetry?.(at) } : {})}
        {...(handlers?.onContinue && item.continuationEntryId
          ? { onContinue: () => handlers.onContinue?.(at) } : {})}
      />
    )
  }
  if (item.kind === 'tidied') return <V4Tidied label={labels.tidy.done} text={item.text} />
  if (item.kind === 'thinking') return <V4Thinking label={item.label} meta={item.meta} text={item.text} streaming={item.streaming} />
  if (item.kind === 'tool') {
    return (
      <V4ToolReceipt
        receipt={item.receipt}
        statusLabel={labels.toolStatus[item.receipt.status]}
        undoLabel={labels.task.undo}
        onUndo={() => { if (item.receipt.toolCallId) handlers?.onUndoTool?.(item.receipt.toolCallId) }}
        viewLabel={labels.task.view}
        onView={() => { if (item.receipt.toolCallId) handlers?.onShowTool?.(item.receipt.toolCallId) }}
      />
    )
  }
  if (item.kind === 'tool-group') {
    return <V4ToolGroup group={item} statusLabel={labels.toolStatus[item.status]} undoLabel={labels.task.undo} onUndo={handlers?.onUndoTool} viewLabel={labels.task.view} onView={handlers?.onShowTool} />
  }
  if (item.kind === 'process') return <V4Process {...item}>{item.details?.map((detail, position) => (
    <V4FlowRow key={position} item={detail.item} index={detail.index} darkMode={darkMode} inProcess handlers={handlers} />
  ))}</V4Process>
  if (item.recovered) {
    return <div className="px-2.5 text-caption text-nomi-ink-40" data-v4-block="error-recovered">{item.reason}</div>
  }
  if (inProcess) {
    return (
      <V4ToolFailureRow
        reason={item.reason}
        raw={item.raw}
        localizedReason={item.fault || item.failure ? item.reason : undefined}
        failure={item.failure}
        identity={assistantFaultProblem(item.fault)}
        action={item.action}
        onAction={handlers?.onErrorAction ? () => handlers.onErrorAction?.(at) : undefined}
        onFeedback={handlers?.onFeedback ? (problem, summary) => handlers.onFeedback?.(at, summary, problem, item.turnId) : undefined}
      />
    )
  }
  return (
    <V4ErrorBar
      reason={item.reason}
      raw={item.raw}
      transient={item.transient}
      localizedReason={item.fault || item.failure ? item.reason : undefined}
      failure={item.failure}
      identity={assistantFaultProblem(item.fault)}
      action={item.action}
      onAction={handlers?.onErrorAction ? () => handlers.onErrorAction?.(at) : undefined}
      onFeedback={handlers?.onFeedback ? (problem, summary) => handlers.onFeedback?.(at, summary, problem, item.turnId) : undefined}
    />
  )
}

export const V4FlowRow = React.memo(V4FlowRowImpl)
