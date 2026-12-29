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
import { looksSame } from '../kernel/timelineShown'
import type { TimelineState } from '../timelineTypes'
import type { ResolvedOperation } from './resolveTimelinePlan'
import { timelineChanges, type TimelineChange } from './timelineChanges'

export type TimelineAgentEdit = Readonly<{
  operations: readonly ResolvedOperation[]
  /** 每个操作前后的样子：第一个是改之前，最后一个是落下的，比操作多一个。 */
  states: readonly TimelineState[]
  /** 改画幅时对旧项目/缺源比例片段量出的只读比例表，不改片段数据也不进版本号。 */
  sourceRatios?: ReadonlyMap<string, number>
}>
/** 一次调用。intoNext = 这次什么都没变，同一轮里紧接着的那次做成了，两次合成一条说。 */
type Attempt = TimelineAgentEdit & Readonly<{ turnId: string; intoNext?: boolean }>

const edits = new Map<string, Attempt>()

function mergeSourceRatios(parts: readonly TimelineAgentEdit[]): ReadonlyMap<string, number> | undefined {
  const merged = new Map<string, number>()
  for (const part of parts) part.sourceRatios?.forEach((ratio, id) => merged.set(id, ratio))
  return merged.size > 0 ? merged : undefined
}

/** 首尾相接的几次合成一次。 */
export const joinEdits = (parts: readonly TimelineAgentEdit[]): TimelineAgentEdit => {
  const sourceRatios = mergeSourceRatios(parts)
  return {
    operations: parts.flatMap(({ operations }) => operations),
    states: parts.flatMap(({ states }, index) => index < parts.length - 1 ? states.slice(0, -1) : states),
    ...(sourceRatios ? { sourceRatios } : {}),
  }
}
export const landedOf = ({ states }: TimelineAgentEdit): TimelineState => states[states.length - 1]
export const changedNothing = (edit: TimelineAgentEdit): boolean => looksSame(edit.states[0], landedOf(edit))

export function rememberTimelineAgentEdit(receiptProposalId: string, attempt: Omit<Attempt, 'intoNext'>): void {
  const [lastId, last] = [...edits].at(-1) ?? []
  const joins = lastId && last && last.turnId === attempt.turnId && changedNothing(last) && !changedNothing(attempt) && looksSame(landedOf(last), attempt.states[0])
  if (joins) edits.set(lastId, { ...last, intoNext: true })
  edits.set(receiptProposalId, joins ? { ...attempt, ...joinEdits([last, attempt]) } : attempt)
}

export function timelineAgentEditOf(receiptProposalId: string): Attempt | undefined {
  return edits.get(receiptProposalId)
}

/** 栈顶那一步是 Agent 写的、之后时间轴没再动过 → 它还撤得回，changes 是这一步的改动名单；否则 undefined。 */
export function liveTimelineAgentStep(): { metadata: TimelineAgentUndoMetadata; changes: readonly TimelineChange[] } | undefined {
  const state = useWorkbenchStore.getState()
  const head = state.timelineHistory.entries.pastStates.at(-1)
  if (!head?.metadata || !head.value || timelineRevision(state.timeline) !== head.metadata.afterRevision) return undefined
  const stepEdits = changesOf(head.metadata).flatMap(changeId => edits.get(parseChangeId(changeId)!.id) ?? [])
  const operations = stepEdits.flatMap(edit => edit.operations)
  return { metadata: head.metadata, changes: timelineChanges(head.value, state.timeline, operations, mergeSourceRatios(stepEdits)) }
}

/** 订阅版。只盯时间轴内容和栈顶，播放头走动不重算。 */
export function useLiveTimelineAgentStep(): ReturnType<typeof liveTimelineAgentStep> {
  const watched = useWorkbenchStore(useShallow(state => ({ ...timelineContentOf(state.timeline), head: state.timelineHistory.entries.pastStates.at(-1) })))
  // eslint-disable-next-line react-hooks/exhaustive-deps -- watched 就是触发重读的条件。
  return React.useMemo(() => liveTimelineAgentStep(), [watched])
}
