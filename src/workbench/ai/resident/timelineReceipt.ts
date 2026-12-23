import { makeChangeId, parseChangeId } from '../../../../electron/shared/agentCapabilities/changeId'
import { liveTimelineAgentStep, timelineAgentEditOf } from '../../timeline/agent/timelineAgentEdits'
import { focusPreviewTimeline } from '../../timeline/timelineShortcuts'
import { landingFrame } from '../../timeline/agent/timelinePlanPreview'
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

/**
 * 这次调用所在的那一步撤销：下场，和一撤就一起退掉的全部改动（按先后）。
 * 一步只出一行回执，落在最后那次调用上（leads）。
 */
function timelineReceiptStep(receiptId: string) {
  const step = useWorkbenchStore.getState().timelineHistory.stepOf(makeChangeId('timeline', receiptId))
  if (!step) return undefined
  const ids = step.changeIds.map(changeId => parseChangeId(changeId)!.id)
  return { state: step.state, leads: ids.at(-1) === receiptId, edits: ids.flatMap(id => timelineAgentEditOf(id) ?? []) }
}

/** 「查看」：切到预览、播放头到第一处改动、键盘焦点交给时间轴。 */
export function showTimelineReceiptChange(receiptProposalId: string): void {
  const step = timelineReceiptStep(receiptProposalId)
  if (!step?.edits.length) return
  const workbench = useWorkbenchStore.getState()
  workbench.setWorkspaceMode('preview')
  workbench.setTimelinePlayhead(landingFrame(Math.min(...step.edits.map(edit => edit.frame)), workbench.timeline))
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
 * 聊天里那一行时间轴回执：列的就是旁边「撤销」会退掉的全部改动（撤销历史里的那一步），能不能在这儿撤、
 * 能跳过去看、撤掉了没有也从同一步现算。同一步里更早的调用不再单独列改动。
 * 本次会话之外的旧回执没有这些事实，照旧。
 */
export function timelineReceiptFacts(
  receiptIds: ReadonlyMap<string, string>,
  liveReceiptId: string | undefined,
  t: (key: string, values?: Record<string, unknown>) => string,
): (toolCallId: string) => Partial<ToolReceipt> | undefined {
  return (toolCallId) => {
    const receiptId = receiptIds.get(toolCallId)
    const step = receiptId && timelineAgentEditOf(receiptId) ? timelineReceiptStep(receiptId) : undefined
    if (!step) return undefined
    if (!step.leads) return { summary: undefined }
    const { state, edits: [first] } = step
    // 整步连起来算：前一次没落到、后一次补上了的，不再说没落到。
    const lines = first ? timelinePlanLines(step.edits.flatMap(edit => edit.operations), first.before, t).map(redactResidentSensitiveText) : []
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
