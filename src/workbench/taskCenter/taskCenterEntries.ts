import { classifyGenerationError } from '../observability/classifyError'
import { progressViewOf } from '../generationCanvas/model/progressView'
import { generationFeedback } from '../observability/generationFeedback'
import { generationFailureActions } from '../observability/generationFailureActions'
import { offersPaidRerun } from '../../../electron/shared/generationFailureCopy'
import { narrateTaskOutcome } from '../observability/narrate'
import { translateModelDisplayText } from '../../i18n/modelDisplayText'
import { isProductionRunRecord } from '../../../electron/shared/productionShotPhase'
// 任务中心的展示派生（纯函数，逻辑全在这，组件只负责画）。
// 方案：docs/plan/2026-11-28-task-center-durable-apimart-v2.md
//
// 两个真相源在此合流去重（消灭关窗重开与切项目失忆）：
//   generationQueueStore → 当前会话调度：还没发网的波次排队（queued / 免费取消）、连续失败刹车
//   node.runs[]（持久化正本）→ 已发网任务的完整生命周期与结算事实（进行中、待找回、已完成、已失败、实扣积分、样片有效期）
// 一镜一行折叠：同一节点的历次尝试折叠到 `historyAttempts`，主列表始终保持一镜一行。
import type {
  GenerationCanvasNode,
  GenerationNodeResult,
} from '../generationCanvas/model/generationCanvasTypes'
import type { GenerationQueueBatch, GenerationQueueEntry } from '../generationCanvas/runner/generationQueueStore'
import { TASK_CENTER_GROUPS, type GenerationTaskCenterProjection } from './taskCenterProjection'
import {
  computeTodayLedger,
  elapsedFor,
  foldRankedByShot,
  generationRowState,
  indexNodeResults,
  isSupersededSessionFailure,
  matchRunForEntry,
  persistedRunRowState,
  readSettlementAndSample,
  resolveRunningCancelKind,
  failureLeadOf,
  retryActionFor,
  fixOnlyActionFor,
  summarizeTaskCenterRows,
  type RankedRow,
  type TaskCenterSummary,
  type TaskCenterView,
} from './taskCenterHelpers'

export {
  
  summarizeTaskCenterGeneration,
  summarizeTaskCenterRows,
  type TaskCenterRow,
  type TaskCenterSummary,
  
  type TaskCenterView,
} from './taskCenterHelpers'

/** 任务按钮上的数字：还没结束、也没被用户处理掉的一切（在跑 + 排队 + 等你处理）。 */
export function pendingTaskCount(summary: TaskCenterSummary): number {
  return summary.running + summary.queued + summary.attention
}

/** 顶栏按钮的状态：有没结束的 → accent 进度环；都结束了但有活跃失败 → 提醒态；否则安静。 */
export function resolveTaskButtonTone(summary: TaskCenterSummary): 'busy' | 'failed' | 'idle' {
  if (pendingTaskCount(summary) > 0) return 'busy'
  return summary.failed > 0 ? 'failed' : 'idle'
}

/** 已跑 1:24 这种。只给分秒——生成任务不会跑到小时级，给小时反而占宽。 */
export function formatElapsed(ms: number | undefined): string {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms < 0) return ''
  const total = Math.floor(ms / 1000)
  const minutes = Math.floor(total / 60)
  const seconds = total % 60
  return `${minutes}:${String(seconds).padStart(2, '0')}`
}

const EMPTY_RESULT_MAP: ReadonlyMap<string, GenerationNodeResult> = new Map()

/**
 * 把当前项目的内存排队条目 + 画布节点持久化 `node.runs[]` 合流去重并按镜头折叠为面板行。
 * 排序：等你处理 → 进行中 → 排队中（按波次再按入队序）→ 已完成（按完成时刻新的在前）。
 */
export function buildTaskCenterView(input: {
  projectId?: string | null
  entries: readonly GenerationQueueEntry[]
  batches: Readonly<Record<string, GenerationQueueBatch>>
  nodes: readonly GenerationCanvasNode[]
  fallbackTitle: string
  now: number
}): TaskCenterView {
  const { projectId, entries, batches, nodes, fallbackTitle, now } = input
  const activeProjectId = typeof projectId === 'string' && projectId.trim() ? projectId.trim() : undefined
  const scopedEntries = entries.length === 0
    ? entries
    : activeProjectId
      ? entries.filter((entry) => {
          const batch = batches[entry.batchId]
          return !batch || batch.projectId === activeProjectId
        })
      : entries

  const nodeById = new Map(nodes.map((node) => [node.id, node]))
  const resultsByNode = new Map<string, ReadonlyMap<string, GenerationNodeResult>>()
  const getResultsForNode = (node: GenerationCanvasNode | undefined): ReadonlyMap<string, GenerationNodeResult> => {
    if (!node) return EMPTY_RESULT_MAP
    let map = resultsByNode.get(node.id)
    if (!map) {
      map = indexNodeResults(node)
      resultsByNode.set(node.id, map)
    }
    return map
  }
  const latestEntryByNode = new Map(scopedEntries.map((entry) => [entry.nodeId, entry]))
  const matchedRunIds = new Set<string>()
  const ranked: RankedRow[] = []
  let seq = 0

  const outcomeCopy = {
    running: narrateTaskOutcome('running', false),
    queued: narrateTaskOutcome('queued', false),
    success: narrateTaskOutcome('success', false),
    error: narrateTaskOutcome('error', false),
    cancelled: narrateTaskOutcome('cancelled', false),
    recoverable: narrateTaskOutcome('error', true),
  }
  const narrateCached = (state: GenerationQueueEntry['state'], recoverable: boolean): string =>
    recoverable ? outcomeCopy.recoverable : outcomeCopy[state]
  const livePhase = (node: GenerationCanvasNode, queued: boolean) => {
    const feedback = generationFeedback(node, now, queued)
    return feedback?.phase === 'generating' && !feedback.late ? outcomeCopy.running : feedback?.message
  }
  const errorReasonMemo = new Map<string, string>()
  const errorReasonFor = (raw: string): string => {
    let reason = errorReasonMemo.get(raw)
    if (reason === undefined) {
      const report = classifyGenerationError(raw)
      reason = report.kind === 'unknown' ? outcomeCopy.error : report.reason
      errorReasonMemo.set(raw, reason)
    }
    return reason
  }

  const resolveModelName = (raw: string | undefined): string | undefined => {
    const trimmed = typeof raw === 'string' ? raw.trim() : ''
    return trimmed ? translateModelDisplayText(trimmed) : undefined
  }

  for (const entry of scopedEntries) {
    const node = nodeById.get(entry.nodeId)
    const batch = batches[entry.batchId]
    const isBatchMember = Boolean(batch && batch.total >= 2)
    const isLatestForNode = latestEntryByNode.get(entry.nodeId) === entry
    const matchedRun = matchRunForEntry(entry, node, batches, matchedRunIds, isLatestForNode)
    const { group, outcome, recoverable } = generationRowState(entry, node, isLatestForNode)
    const historical = outcome === 'error' && !recoverable && isSupersededSessionFailure(entry, node, isLatestForNode)
    const live = group === 'running' || group === 'queued'
    const percent = group === 'running'
      ? (progressViewOf(matchedRun)?.percent ?? progressViewOf(node)?.percent)
      : undefined
    const errorText = entry.error || matchedRun?.error
    const elapsed = elapsedFor(entry.startedAt ?? matchedRun?.startedAt, entry.endedAt ?? matchedRun?.completedAt, now)
    const meta = group === 'done'
      ? readSettlementAndSample(node, matchedRun, getResultsForNode(node), isLatestForNode && outcome === 'success', now)
      : {}
    const retryFailureText = node?.error || errorText || ''
    const failure = group === 'done' && outcome === 'error' ? generationFailureActions(retryFailureText, matchedRun ?? node?.runs?.[0]) : null
    const sortTime = matchedRun?.completedAt ?? entry.endedAt ?? entry.startedAt ?? entry.enqueuedAt
    const modelName = resolveModelName(
      matchedRun?.attempt?.modelKey ?? meta.resultModel ?? (typeof node?.meta?.modelKey === 'string' ? node.meta.modelKey : undefined),
    )
    const sampleHdAction: GenerationTaskCenterProjection['action'] =
      group === 'done' && outcome === 'success' && isLatestForNode && node?.status !== 'running' && meta.sampleFinalRequest
        ? { kind: 'make_sample_hd', nodeId: entry.nodeId, sampleFinal: meta.sampleFinalRequest }
        : null
    ranked.push({
      seq: seq++,
      sortTime,
      row: {
        id: entry.id,
        kind: 'generation',
        batchId: entry.batchId,
        ...(isBatchMember ? { isBatchMember: true, batchTotal: batch!.total } : {}),
        nodeId: entry.nodeId,
        ...(node?.kind ? { mediaKind: node.kind } : {}),
        ...(meta.thumbnailUrl ? { thumbnailUrl: meta.thumbnailUrl } : {}),
        ...(modelName ? { modelName } : {}),
        ...(sortTime > 0 ? { timestamp: sortTime } : {}),
        title: (node?.title || '').trim() || fallbackTitle,
        group,
        outcome,
        recoverable,
        ...(historical ? { historical: true } : {}),
        waveIndex: entry.waveIndex,
        ...(typeof percent === 'number' ? { percent } : {}),
        ...(meta.settledCredits !== undefined ? { settledCredits: meta.settledCredits } : {}),
        ...(meta.sampleExpiry ? { sampleExpiry: meta.sampleExpiry } : {}),
        phaseText: node && live
          ? livePhase(node, group === 'queued') ?? narrateCached(entry.state, recoverable)
          : outcome === 'error' && errorText && !recoverable
            ? errorReasonFor(errorText)
            : narrateCached(outcome ?? entry.state, recoverable),
        ...(elapsed !== undefined ? { elapsedMs: elapsed } : {}),
        cancel: group === 'queued' ? 'free' : group === 'running' ? resolveRunningCancelKind(node) : 'none',
        target: { kind: 'canvas_node', nodeId: entry.nodeId },
        action: group === 'queued'
          ? { kind: 'cancel_generation_queue', batchId: entry.batchId, nodeId: entry.nodeId }
          : group === 'running' && resolveRunningCancelKind(node) === 'interrupt'
            ? { kind: 'interrupt_generation', nodeId: entry.nodeId }
            : failure && offersPaidRerun(failure)
              ? retryActionFor(entry.draftTaskId ?? matchedRun?.attempt?.draftTaskId, entry.nodeId, node, now, isLatestForNode, failureLeadOf(failure), failure.actionContext)
              : recoverable
                ? { kind: 'recover_generation', nodeId: entry.nodeId }
                : (failure && fixOnlyActionFor(failure, entry.nodeId, node, isLatestForNode)) || sampleHdAction,
        ...(errorText ? { error: errorText } : {}),
      },
    })
  }

  for (const node of nodes) {
    const runs = node.runs ?? []
    if (runs.length === 0) continue
    const nodeTitle = (node.title || '').trim() || fallbackTitle
    let resultById: ReadonlyMap<string, GenerationNodeResult> | undefined
    for (let index = 0; index < runs.length; index += 1) {
      const run = runs[index]!
      if (matchedRunIds.has(run.id) || isProductionRunRecord(run) || run.status === 'cancelled') continue
      if (activeProjectId && run.projectId && run.projectId !== activeProjectId) continue
      const isLatestForNode = index === 0 && !latestEntryByNode.has(node.id)
      const { group, outcome, recoverable } = persistedRunRowState(run, node, isLatestForNode)
      const live = group === 'running' || group === 'queued'
      const percent = group === 'running'
        ? (progressViewOf(run)?.percent ?? (isLatestForNode ? progressViewOf(node)?.percent : undefined))
        : undefined
      const elapsed = elapsedFor(run.startedAt, run.completedAt, now)
      const meta = group === 'done'
        ? readSettlementAndSample(node, run, resultById ?? (resultById = getResultsForNode(node)), isLatestForNode && outcome === 'success' && !run.resultId, now)
        : {}
      const draftTaskId = run.attempt?.draftTaskId
      const retryFailureText = (isLatestForNode ? node.error : undefined) || run.error || ''
      const historical = outcome === 'error' && !recoverable
      const canOfferPersistedRetry = isLatestForNode && node.status === 'error'
      const failure = group === 'done' && outcome === 'error' && (draftTaskId || canOfferPersistedRetry) ? generationFailureActions(retryFailureText, run) : null
      const sortTime = run.completedAt ?? run.updatedAt ?? run.startedAt ?? 0
      const modelName = resolveModelName(
        run.attempt?.modelKey ?? meta.resultModel ?? (typeof node.meta?.modelKey === 'string' ? node.meta.modelKey : undefined),
      )
      const sampleHdAction: GenerationTaskCenterProjection['action'] =
        group === 'done' && outcome === 'success' && isLatestForNode && node.status !== 'running' && meta.sampleFinalRequest
          ? { kind: 'make_sample_hd', nodeId: node.id, sampleFinal: meta.sampleFinalRequest }
          : null
      ranked.push({
        seq: seq++,
        sortTime,
        row: {
          id: `run:${run.id}`,
          kind: 'generation',
          batchId: `persisted:${run.id}`,
          nodeId: node.id,
          mediaKind: node.kind,
          ...(meta.thumbnailUrl ? { thumbnailUrl: meta.thumbnailUrl } : {}),
          ...(modelName ? { modelName } : {}),
          ...(sortTime > 0 ? { timestamp: sortTime } : {}),
          title: nodeTitle,
          group,
          outcome,
          recoverable,
          ...(historical ? { historical: true } : {}),
          waveIndex: 0,
          ...(typeof percent === 'number' ? { percent } : {}),
          ...(meta.settledCredits !== undefined ? { settledCredits: meta.settledCredits } : {}),
          ...(meta.sampleExpiry ? { sampleExpiry: meta.sampleExpiry } : {}),
          phaseText: live
            ? livePhase(node, false) ?? outcomeCopy.running
            : outcome === 'error' && run.error && !recoverable
              ? errorReasonFor(run.error)
              : narrateCached(outcome === 'error' ? 'error' : 'success', recoverable),
          ...(elapsed !== undefined ? { elapsedMs: elapsed } : {}),
          cancel: group === 'running' && isLatestForNode ? resolveRunningCancelKind(node) : 'none',
          target: { kind: 'canvas_node', nodeId: node.id },
          action: group === 'running' && isLatestForNode && resolveRunningCancelKind(node) === 'interrupt'
            ? { kind: 'interrupt_generation', nodeId: node.id }
            : failure && offersPaidRerun(failure)
              ? retryActionFor(draftTaskId, node.id, node, now, isLatestForNode, failureLeadOf(failure), failure.actionContext)
              : recoverable
                ? { kind: 'recover_generation', nodeId: node.id }
                : (failure && fixOnlyActionFor(failure, node.id, node, isLatestForNode)) || sampleHdAction,
          ...(run.error ? { error: run.error } : {}),
        },
      })
    }
  }

  const shotFolded = foldRankedByShot(ranked)

  const live = shotFolded
    .filter((item) => item.row.group !== 'done')
    .sort((a, b) => TASK_CENTER_GROUPS.indexOf(a.row.group) - TASK_CENTER_GROUPS.indexOf(b.row.group)
      || (a.row.group === 'queued' ? a.row.waveIndex - b.row.waveIndex : 0)
      || a.seq - b.seq)
    .map((item) => item.row)

  const done = shotFolded
    .filter((item) => item.row.group === 'done')
    .sort((a, b) => (b.sortTime - a.sortTime) || (b.seq - a.seq))
    .map((item) => item.row)

  const pausedBatch = Object.values(batches).find(
    (batch) => batch.paused && !batch.finishedAt && (!activeProjectId || batch.projectId === activeProjectId),
  )
  const sortedRows = [...live, ...done]
  const todayLedger = computeTodayLedger(nodes, activeProjectId, getResultsForNode, now)
  return { rows: sortedRows, summary: summarizeTaskCenterRows(sortedRows, pausedBatch?.id), todayLedger }
}
