import { timelineAgentEditOf } from '../../timeline/agent/timelineAgentEdits'
import { timelinePlanLines } from '../../timeline/agent/timelinePlanSummary'
import type { ToolReceipt } from '../v4/agentPanelV4Types'
import { redactResidentSensitiveText } from './residentToolText'

/**
 * 聊天里那一行时间轴回执：改了哪几处、能不能在这儿撤（只有撤销历史栈顶那一步能撤，
 * 同一轮的几次改动合在那一步里）、能跳过去看。本次会话之外的旧回执没有这些事实，照旧。
 */
export function timelineReceiptFacts(
  receiptIds: ReadonlyMap<string, string>,
  liveReceiptId: string | undefined,
  t: (key: string, values?: Record<string, unknown>) => string,
): (toolCallId: string) => Partial<ToolReceipt> | undefined {
  return (toolCallId) => {
    const receiptId = receiptIds.get(toolCallId)
    const edit = receiptId ? timelineAgentEditOf(receiptId) : undefined
    if (!edit) return undefined
    const lines = timelinePlanLines(edit.operations, edit.before, t).map(line => redactResidentSensitiveText(line.text))
    return {
      summary: lines.join(' · '),
      output: lines.map(line => `- ${line}`).join('\n'),
      jumpable: true,
      ...(receiptId === liveReceiptId ? { undoable: true, expanded: true } : {}),
    }
  }
}
