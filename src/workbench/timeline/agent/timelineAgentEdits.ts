/**
 * Agent 改完时间轴之后，界面要回答两件事：改了哪几处、现在还能不能撤。
 * 撤销只认历史栈顶那一步（同一轮的几次改动合在这一步里）；改了哪几处从
 * 「改之前的时间轴 + 这一次的操作」现算。只活在本次会话里，和撤销历史同寿命。
 */
import React from 'react'
import { useShallow } from 'zustand/react/shallow'
import { parseChangeId } from '../../../../electron/shared/agentCapabilities/changeId'
import { useWorkbenchStore } from '../../workbenchStore'
import { changesOf, type TimelineAgentUndoMetadata } from '../../history/historyMiddleware'
import { timelineContentOf, timelineRevision } from '../kernel/timelineKernel'
import type { TimelineState } from '../timelineTypes'
import type { ResolvedOperation } from './resolveTimelinePlan'

export type TimelineAgentEdit = Readonly<{
  before: TimelineState
  operations: readonly ResolvedOperation[]
  /** 第一处改动在第几帧。 */
  frame: number
}>

const edits = new Map<string, TimelineAgentEdit>()

export function rememberTimelineAgentEdit(receiptProposalId: string, before: TimelineState, operations: readonly ResolvedOperation[], frame: number): void {
  edits.set(receiptProposalId, { before, operations, frame })
}

export function timelineAgentEditOf(receiptProposalId: string): TimelineAgentEdit | undefined {
  return edits.get(receiptProposalId)
}

/** 栈顶那一步是 Agent 写的、之后时间轴没再动过 → 它还撤得回；否则 undefined。operations 是这一步里每次调用的操作。 */
export function liveTimelineAgentStep(): { metadata: TimelineAgentUndoMetadata; before: TimelineState; operations: readonly ResolvedOperation[] } | undefined {
  const state = useWorkbenchStore.getState()
  const head = state.timelineHistory.entries.pastStates.at(-1)
  if (!head?.metadata || !head.value || timelineRevision(state.timeline) !== head.metadata.afterRevision) return undefined
  const operations = changesOf(head.metadata)
    .flatMap(changeId => edits.get(parseChangeId(changeId)!.id)?.operations ?? [])
  return { metadata: head.metadata, before: head.value, operations }
}

/** 订阅版。只盯时间轴内容和栈顶，播放头走动不重算。 */
export function useLiveTimelineAgentStep(): ReturnType<typeof liveTimelineAgentStep> {
  const watched = useWorkbenchStore(useShallow(state => ({ ...timelineContentOf(state.timeline), head: state.timelineHistory.entries.pastStates.at(-1) })))
  // eslint-disable-next-line react-hooks/exhaustive-deps -- watched 就是触发重读的条件。
  return React.useMemo(() => liveTimelineAgentStep(), [watched])
}
