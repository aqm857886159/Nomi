import React from 'react'
import { parseChangeId } from '../../../../electron/shared/agentCapabilities/changeId'
import { getCommittedProposal, runProposalUndoByChangeId, subscribeCommittedProposal } from '../../generationCanvas/agent/proposalUndo'
import { useWorkbenchStore } from '../../workbenchStore'
import { questionOptions, type V4QuestionReply } from '../v4/agentPanelV4Question'
import type { InterventionData, V4FlowItem } from '../v4/agentPanelV4Types'
import type { AcpHostSessionState } from './useAcpHostSession'

/** Pure predicate: whether the external-host connecting/error banner should occupy space. */
export function acpHostNeedsBanner(acpHost: AcpHostSessionState, errorText: string): boolean {
  if (acpHost.activeHostId === 'nomi') return false
  return (
    acpHost.hostState === 'connecting'
    || acpHost.hostState === 'disconnected'
    || acpHost.hostState === 'error'
    || Boolean(errorText)
    || Boolean(acpHost.errorCode)
  )
}

/** Bridges ACP ask_user cards and inline canvas/timeline undo without bloating ProjectAgentResidentShell. */
export function useAcpPanelParity(acpHost: AcpHostSessionState, nomiFlow: readonly V4FlowItem[]) {
  const isExternalHost = acpHost.activeHostId !== 'nomi'
  const [undoError, setUndoError] = React.useState('')
  const committedProposal = React.useSyncExternalStore(subscribeCommittedProposal, getCommittedProposal, getCommittedProposal)
  const topTimelineChangeId = useWorkbenchStore((state) => state.timelineHistory.entries.pastStates.at(-1)?.metadata?.changeId ?? null)
  React.useEffect(() => { setUndoError('') }, [acpHost.activeHostId])

  const questionSlot = React.useMemo<InterventionData | undefined>(() => {
    if (!isExternalHost) return undefined
    const pending = acpHost.pendingQuestion
    if (!pending?.questions.length) return undefined
    const questions = pending.questions.map((q) => ({
      question: q.question, options: questionOptions(q),
      ...(q.multiSelect ? { multiSelect: true } : {}), ...(q.note ? { note: q.note } : {}),
    }))
    const first = questions[0]!
    return { kind: 'question', title: first.question, ...(first.note ? { summary: first.note } : {}), ...(first.options.length ? { options: first.options } : {}), questions }
  }, [acpHost.pendingQuestion, isExternalHost])

  const questionHandlers = {
    onAnswer: (reply: V4QuestionReply) => {
      if (!acpHost.pendingQuestion) return
      void acpHost.respondQuestion(acpHost.pendingQuestion.requestId, {
        answers: reply.answers.map((a) => ({ questionIndex: a.questionIndex, ...(a.optionIds ? { optionIds: [...a.optionIds] } : {}), text: a.text })),
        ...(reply.skippedQuestionIndexes?.length ? { skippedQuestionIndexes: [...reply.skippedQuestionIndexes] } : {}),
      })
    },
    onReject: () => { if (acpHost.pendingQuestion) void acpHost.respondQuestion(acpHost.pendingQuestion.requestId, null) },
  }

  const flow = React.useMemo(() => {
    if (!isExternalHost) return nomiFlow
    return acpHost.flow.map((item) => {
      if (item.kind !== 'tool' || !item.receipt.undoable || !item.receipt.toolCallId) return item
      const changeId = acpHost.changeIdsByCallId[item.receipt.toolCallId]
      const parsed = changeId ? parseChangeId(changeId) : null
      const undoable = Boolean(parsed && ((parsed.kind === 'canvas' && committedProposal?.proposalId === parsed.id) || (parsed.kind === 'timeline' && topTimelineChangeId === changeId)))
      return undoable ? item : { ...item, receipt: { ...item.receipt, undoable: false } }
    })
  }, [acpHost.changeIdsByCallId, acpHost.flow, committedProposal?.proposalId, isExternalHost, nomiFlow, topTimelineChangeId])

  const onUndoTool = React.useCallback((toolCallId: string) => {
    const changeId = acpHost.changeIdsByCallId[toolCallId], parsed = changeId ? parseChangeId(changeId) : null
    if (!changeId || !parsed) return
    setUndoError('')
    try {
      if (parsed.kind === 'canvas') { if (getCommittedProposal()?.proposalId !== parsed.id) return; runProposalUndoByChangeId(changeId) }
      else { if (useWorkbenchStore.getState().timelineHistory.entries.pastStates.at(-1)?.metadata?.changeId !== changeId) return; useWorkbenchStore.getState().undoTimeline() }
      acpHost.markToolUndone(toolCallId)
    } catch (err) { setUndoError(err instanceof Error ? err.message : String(err)) }
  }, [acpHost])

  const errorText = undoError || (isExternalHost ? (acpHost.error || '') : '')
  const showBanner = acpHostNeedsBanner(acpHost, errorText)
  const composerOverrides = isExternalHost ? {
    externalHost: true as const,
    mode: acpHost.running ? 'running' as const : 'idle' as const,
    chips: [],
    focusTag: undefined,
    mentionReferences: undefined,
    mentionSearch: undefined,
    onMentionSelect: undefined,
    onStop: () => { void acpHost.cancelTurn() },
    onAddFile: undefined,
    onAddReference: undefined,
    openPopover: null,
    onTogglePopover: undefined,
    onPopoverKeyDown: undefined,
  } : undefined

  return { isExternalHost, questionSlot, questionHandlers, flow, onUndoTool, errorText, showBanner, composerOverrides }
}
