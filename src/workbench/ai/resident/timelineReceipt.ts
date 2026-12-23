import { makeChangeId } from '../../../../electron/shared/agentCapabilities/changeId'
import { liveTimelineAgentStep, timelineAgentEditOf } from '../../timeline/agent/timelineAgentEdits'
import { focusPreviewTimeline } from '../../timeline/timelineShortcuts'
import { timelinePlanLines } from '../../timeline/agent/timelinePlanSummary'
import { useWorkbenchStore } from '../../workbenchStore'
import { laneClient } from '../lane/laneClient'
import type { ToolReceipt } from '../v4/agentPanelV4Types'
import { redactResidentSensitiveText } from './residentToolText'

/** 回执现在看得见吗：聊天面板开着，且开着的就是发起这一轮的那条对话。看不见才另弹提示。 */
export function timelineReceiptOnScreen(turnId: string | undefined): boolean {
  if (!turnId || useWorkbenchStore.getState().projectAgentDockCollapsed) return false
  return laneClient.projection().parts.some(part => part.entryId === turnId)
}

/** 「查看」：切到预览、播放头到第一处改动、键盘焦点交给时间轴。 */
export function showTimelineReceiptChange(receiptProposalId: string): void {
  const edit = timelineAgentEditOf(receiptProposalId)
  if (!edit) return
  const workbench = useWorkbenchStore.getState()
  workbench.setWorkspaceMode('preview')
  workbench.setTimelinePlayhead(edit.frame)
  focusPreviewTimeline()
}

/**
 * 回执和提示上的「撤销」只退 Agent 那一步。创作者在它之后又改过：一帧不动，带他到时间轴上自己按 ⌘Z。
 */
export function undoTimelineReceipt(receiptProposalId: string): boolean {
  if (liveTimelineAgentStep()?.metadata.receiptProposalId !== receiptProposalId) {
    showTimelineReceiptChange(receiptProposalId)
    return false
  }
  useWorkbenchStore.getState().undoTimeline()
  return true
}

/**
 * 聊天里那一行时间轴回执：改了哪几处、能不能在这儿撤（只有撤销历史栈顶那一步能撤，
 * 同一轮的几次改动合在那一步里）、能跳过去看、撤掉了没有（从撤销历史现算）。
 * 本次会话之外的旧回执没有这些事实，照旧。
 */
export function timelineReceiptFacts(
  receiptIds: ReadonlyMap<string, string>,
  liveReceiptId: string | undefined,
  t: (key: string, values?: Record<string, unknown>) => string,
): (toolCallId: string) => Partial<ToolReceipt> | undefined {
  return (toolCallId) => {
    const receiptId = receiptIds.get(toolCallId)
    const edit = receiptId ? timelineAgentEditOf(receiptId) : undefined
    if (!receiptId || !edit) return undefined
    const state = useWorkbenchStore.getState().timelineHistory.changeState(makeChangeId('timeline', receiptId))
    if (!state) return undefined
    const lines = timelinePlanLines(edit.operations, edit.before, t).map(line => redactResidentSensitiveText(line.text))
    return {
      summary: lines.join(' · '),
      output: lines.map(line => `- ${line}`).join('\n'),
      ...(state === 'undone'
        ? { undone: true, expanded: true, trailing: t('agentPanelV4.receiptUndone') }
        : {
            jumpable: true,
            // 可撤和「你改过」长一个样；点下去能不能直接退，撤销历史说了算。
            ...(receiptId === liveReceiptId || state === 'latest' ? { undoable: true, expanded: true } : {}),
            ...(receiptId !== liveReceiptId && state === 'latest' ? { undoHint: t('agentPanelV4.capErrUndoStaleRevisionHint') } : {}),
          }),
    }
  }
}
