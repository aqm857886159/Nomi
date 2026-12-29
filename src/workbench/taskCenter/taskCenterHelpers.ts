import type { UnchangedResend } from '../../../electron/shared/observability/errorTaxonomyDomains'
import { isProductionRunRecord } from '../../../electron/shared/productionShotPhase'
import { joinsBatchRetry, offersPaidRerun, pickFailureButtons } from '../../../electron/shared/generationFailureCopy'
import type { GenerationErrorAction } from '../../../electron/shared/observability/errorTaxonomy'
import { sampleFinalResolution } from '../../../electron/shared/videoCapabilities/sampleMode'
import type {
  GenerationCanvasNode,
  GenerationNodeResult,
  GenerationNodeRunRecord,
  GenerationNodeStatus,
} from '../generationCanvas/model/generationCanvasTypes'
import { finalsMadeFrom, sampleExpiry, sampleFactsOf, sampleFinalRetryOf, type SampleExpiry, type SampleFinalRequest } from '../generationCanvas/model/sampleFacts'
import { regionEditLandedSince } from '../generationCanvas/regionEdit/regionEditRuns'
import { taskCancelRoute } from '../generationCanvas/model/taskCancelRoute'
import { progressViewOf } from '../generationCanvas/model/progressView'
import type { GenerationQueueBatch, GenerationQueueEntry, OneOffRun } from '../generationCanvas/runner/generationQueueStore'
import {
  TASK_CENTER_GROUPS,
  type GenerationTaskCenterProjection,
  type TaskCancelKind,
  type TaskCenterFailureLead,
  type TaskCenterGroup,
  type TaskCenterHistoryAttempt,
  type TaskCenterOutcome,
  type TaskCenterProjection,
} from './taskCenterProjection'

export type TaskCenterRow = GenerationTaskCenterProjection

export type TaskCenterSummary = {
  running: number
  queued: number
  /** 卡在用户这儿的（等确认 / 等重新拉取 / 等处理）。 */
  attention: number
  failed: number
  /** 有没有还没提交的可取消（决定汇总行给不给「取消排队的 N 个」）。 */
  cancellable: number
  /** 活跃任务（含同批已完成项 + 正在跑百分比）的整体进度 0..100，供顶栏 D2b 进度环使用。 */
  overallProgressPercent?: number
  /** 被连续失败刹车暂停的批次 id（面板顶部出横幅）。 */
  pausedBatchId?: string
}

export type TaskCenterTodayLedger = {
  spentCredits: number
  refundedCount: number
  hasReceipts: boolean
}

export type TaskCenterView = {
  rows: TaskCenterRow[]
  summary: TaskCenterSummary
  todayLedger: TaskCenterTodayLedger
}

export type RankedRow = { row: TaskCenterRow; seq: number; stoppedHere?: boolean; sortTime: number }

const EMPTY_LEDGER: TaskCenterTodayLedger = { spentCredits: 0, refundedCount: 0, hasReceipts: false }

export function resolveRunningCancelKind(node: GenerationCanvasNode | undefined): TaskCancelKind {
  return taskCancelRoute(node) ? 'interrupt' : 'none'
}

function clampPercent(value: number | undefined): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 0
  return Math.max(0, Math.min(100, value))
}

export function elapsedFor(startedAt: number | undefined, endedAt: number | undefined, now: number): number | undefined {
  if (!startedAt) return undefined
  return Math.max(0, (endedAt ?? now) - startedAt)
}

function outcomeFor(state: GenerationQueueEntry['state']): TaskCenterOutcome | undefined {
  if (state === 'success' || state === 'error' || state === 'cancelled') return state
  return undefined
}

function isSameLocalDay(timestamp: number | undefined, now: number): boolean {
  if (typeof timestamp !== 'number' || !Number.isFinite(timestamp) || timestamp <= 0) return false
  const a = new Date(timestamp)
  const b = new Date(now)
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate()
}

export function generationRowState(
  entry: GenerationQueueEntry,
  node: Pick<GenerationCanvasNode, 'status' | 'result' | 'history' | 'runs'> | undefined,
  isLatestForNode: boolean,
): { group: TaskCenterGroup; outcome?: TaskCenterOutcome; recoverable: boolean } {
  const nodeStatus: GenerationNodeStatus | undefined = node?.status
  if (entry.state === 'running') return { group: 'running', recoverable: false }
  if (entry.state === 'queued') return { group: 'queued', recoverable: false }
  if (entry.state === 'error' && isLatestForNode) {
    if (nodeStatus === 'recoverable') return { group: 'attention', outcome: 'error', recoverable: true }
    if (nodeStatus === 'running') return { group: 'running', recoverable: false }
    // 出高清、改一块没成时节点照成功画，不能拿它当「后来出来了」：各认自己那一次的结果。
    const landed = entry.draftTaskId
      ? Boolean(node && finalsMadeFrom(node, entry.draftTaskId, entry.sampleFinalResolution).some((result) => result.createdAt >= entry.enqueuedAt))
      : entry.regionEdit ? regionEditLandedSince(node?.runs, entry.enqueuedAt) : nodeStatus === 'success'
    if (landed) return { group: 'done', outcome: 'success', recoverable: false }
  }
  return { group: 'done', outcome: outcomeFor(entry.state), recoverable: false }
}

export function persistedRunRowState(
  run: GenerationNodeRunRecord,
  node: Pick<GenerationCanvasNode, 'status' | 'result' | 'history'>,
  isLatestForNode: boolean,
): { group: TaskCenterGroup; outcome?: TaskCenterOutcome; recoverable: boolean } {
  const nodeStatus = node.status
  if (run.status === 'running' || run.status === 'queued') {
    if (isLatestForNode && nodeStatus === 'recoverable') return { group: 'attention', outcome: 'error', recoverable: true }
    return { group: 'running', recoverable: false }
  }
  if (run.status === 'recoverable') {
    if (isLatestForNode && nodeStatus === 'running') return { group: 'running', recoverable: false }
    if (isLatestForNode && nodeStatus === 'success') return { group: 'done', outcome: 'success', recoverable: false }
    return { group: 'attention', outcome: 'error', recoverable: true }
  }
  if (run.status === 'error') {
    const draftTaskId = run.attempt?.draftTaskId
    if (draftTaskId && finalsMadeFrom(node, draftTaskId, run.attempt?.sampleFinalResolution).some((result) => result.createdAt >= run.startedAt)) {
      return { group: 'done', outcome: 'success', recoverable: false }
    }
    if (isLatestForNode && nodeStatus === 'recoverable') return { group: 'attention', outcome: 'error', recoverable: true }
    if (isLatestForNode && nodeStatus === 'running') return { group: 'running', recoverable: false }
    return { group: 'done', outcome: 'error', recoverable: false }
  }
  return { group: 'done', outcome: 'success', recoverable: false }
}

function computeOverallProgressPercent(rows: readonly TaskCenterProjection[]): number | undefined {
  let hasActive = false
  const activeBatchIds = new Set<string>()
  for (const row of rows) {
    if (row.group !== 'done') {
      hasActive = true
      if (row.kind === 'generation' && row.isBatchMember) activeBatchIds.add(row.batchId)
    }
  }
  if (!hasActive) return undefined
  let sum = 0
  let count = 0
  for (const row of rows) {
    const inActiveBatch = row.kind === 'generation' && row.isBatchMember && activeBatchIds.has(row.batchId)
    if (row.group === 'done') {
      if (inActiveBatch) {
        sum += 100
        count += 1
      }
      continue
    }
    count += 1
    if (row.group === 'running') sum += clampPercent(row.percent)
  }
  return count > 0 ? Math.round(sum / count) : undefined
}

/** 所有任务（生成 / 制作 / 导出）合在一起的汇总——任务按钮和任务面板共用这一份算法。 */
export function summarizeTaskCenterRows(rows: readonly TaskCenterProjection[], pausedBatchId?: string): TaskCenterSummary {
  const count = (group: TaskCenterGroup): number => rows.filter((row) => row.group === group).length
  const overallProgressPercent = computeOverallProgressPercent(rows)
  return {
    running: count('running'),
    queued: count('queued'),
    attention: count('attention'),
    failed: rows.filter((row) => row.outcome === 'error' && !row.recoverable && !row.historical).length,
    cancellable: rows.filter((row) => row.kind === 'generation' && row.cancel === 'free').length,
    ...(overallProgressPercent !== undefined ? { overallProgressPercent } : {}),
    ...(pausedBatchId ? { pausedBatchId } : {}),
  }
}

export function isSupersededSessionFailure(
  entry: GenerationQueueEntry,
  node: Pick<GenerationCanvasNode, 'status'> | undefined,
  isLatestForNode: boolean,
): boolean {
  if (isLatestForNode || entry.draftTaskId) return false
  return node?.status === 'success' || node?.status === 'running' || node?.status === 'recoverable'
}

const TASK_CENTER_RUNNABLE: ReadonlySet<GenerationErrorAction> = new Set<GenerationErrorAction>(['retry', 'switch-model', 'open-model-access', 'top-up', 'edit-references', 'open-script'])

/** 这条失败在任务中心由谁领头：表给的主次按任务中心接得上的动作退让（与节点卡同一处规则）；是重试就不另领头。 */
export function failureLeadOf(decision: Readonly<{ primary: GenerationErrorAction; secondary: GenerationErrorAction | null }>): TaskCenterFailureLead | undefined {
  const { primary } = pickFailureButtons(decision, (action) => TASK_CENTER_RUNNABLE.has(action), null)
  return primary === 'switch-model' || primary === 'open-model-access' || primary === 'top-up' || primary === 'edit-references' || primary === 'open-script' ? primary : undefined
}

export function retryActionFor(
  oneOff: OneOffRun,
  nodeId: string,
  node: GenerationCanvasNode | undefined,
  now: number,
  isLatestForNode: boolean,
  lead?: TaskCenterFailureLead,
  leadContext?: string,
  requestedResolution?: string,
  expected?: GenerationNodeRunRecord['attempt'],
): GenerationTaskCenterProjection['action'] {
  if (!node) return null
  if (!oneOff.draftTaskId) {
    // 改一块要修的不是卡上那个模型和参考，只给「再发同一份」。
    if (oneOff.regionEdit) {
      if (!isLatestForNode && (node.status === 'success' || node.status === 'running' || node.status === 'recoverable')) return null
      return { kind: 'retry_one_off', nodeId, run: { regionEdit: oneOff.regionEdit } }
    }
    if (!isLatestForNode) return null
    return { kind: 'retry_generation', nodeId, ...(lead ? { lead } : {}), ...(leadContext ? { leadContext } : {}) }
  }
  const sampleFinal = sampleFinalRetryOf(node, oneOff.draftTaskId, now, requestedResolution, expected)
  return sampleFinal ? { kind: 'retry_one_off', nodeId, run: { sampleFinal } } : null
}

/** 表里没给重试的失败（参考超上限 / 参考发不出）：任务中心只摆领头动作，不长重跑入口。 */
export function fixOnlyActionFor(
  failure: Readonly<{ primary: GenerationErrorAction; secondary: GenerationErrorAction | null; unchangedResend: UnchangedResend; actionContext?: string }>,
  nodeId: string,
  node: GenerationCanvasNode | undefined,
  isLatestForNode: boolean,
): GenerationTaskCenterProjection['action'] {
  const lead = failureLeadOf(failure)
  if (!lead || offersPaidRerun(failure) || !isLatestForNode || node?.status !== 'error') return null
  return { kind: 'fix_failure', nodeId, lead, ...(failure.actionContext ? { leadContext: failure.actionContext } : {}), ...(joinsBatchRetry(failure) ? { batchRetry: true as const } : {}) }
}

export function indexNodeResults(node: GenerationCanvasNode | undefined): ReadonlyMap<string, GenerationNodeResult> {
  const map = new Map<string, GenerationNodeResult>()
  if (!node) return map
  for (const candidate of [node.result, ...(node.history ?? [])]) {
    if (candidate && !map.has(candidate.id)) map.set(candidate.id, candidate)
  }
  return map
}

function thumbnailForResult(result: GenerationNodeResult | undefined): string | undefined {
  if (!result) return undefined
  if (typeof result.thumbnailUrl === 'string' && result.thumbnailUrl.trim()) return result.thumbnailUrl.trim()
  if (result.type === 'image' && typeof result.url === 'string' && result.url.trim()) return result.url.trim()
  return undefined
}

function settledCreditsOf(run: GenerationNodeRunRecord | undefined, result: GenerationNodeResult | undefined): number | undefined {
  if (typeof run?.settledCredits === 'number' && Number.isFinite(run.settledCredits)) return run.settledCredits
  if (typeof result?.settledCredits === 'number' && Number.isFinite(result.settledCredits)) return result.settledCredits
  if (
    result?.provenance?.cost?.unit === 'actual'
    && result.provenance.cost.currency === 'credits'
    && typeof result.provenance.cost.amount === 'number'
    && Number.isFinite(result.provenance.cost.amount)
  ) {
    return result.provenance.cost.amount
  }
  return undefined
}

export function readSettlementAndSample(
  node: GenerationCanvasNode | undefined,
  run: GenerationNodeRunRecord | undefined,
  resultById: ReadonlyMap<string, GenerationNodeResult>,
  fallbackLatestResult: boolean,
  now: number,
): {
  settledCredits?: number
  sampleExpiry?: SampleExpiry | null
  sampleFinalRequest?: SampleFinalRequest
  thumbnailUrl?: string
  resultModel?: string
} {
  const result = (run?.resultId ? resultById.get(run.resultId) : undefined) ?? (fallbackLatestResult ? node?.result : undefined)
  const settledCredits = settledCreditsOf(run, result)
  const thumbnailUrl = thumbnailForResult(result)
  const resultModel = typeof result?.model === 'string' && result.model.trim() ? result.model.trim() : undefined
  const sampleFacts = node && result && result.type === 'video' && result.taskId ? sampleFactsOf(node, result) : null
  const expiry = sampleFacts
    ? sampleExpiry(sampleFacts.createdAt, sampleFacts.archetype.sampleOf.spec.ttlHours, now, sampleFacts.remoteExpiresAt)
    : null
  const sampleFinalRequest = sampleFacts && expiry?.kind !== 'expired'
    ? { draftTaskId: sampleFacts.draftTaskId, resolution: sampleFinalResolution(sampleFacts.archetype.sampleOf.spec) }
    : undefined
  return {
    ...(settledCredits !== undefined ? { settledCredits } : {}),
    ...(expiry ? { sampleExpiry: expiry } : {}),
    ...(sampleFinalRequest ? { sampleFinalRequest } : {}),
    ...(thumbnailUrl ? { thumbnailUrl } : {}),
    ...(resultModel ? { resultModel } : {}),
  }
}

function isRunStatusCompatibleWithEntry(
  entryState: GenerationQueueEntry['state'],
  runStatus: GenerationNodeRunRecord['status'],
  isLatestEntryForNode: boolean,
  nodeStatus: GenerationNodeStatus | undefined,
): boolean {
  if (entryState === 'cancelled') return runStatus === 'cancelled'
  if (entryState === 'running') return runStatus === 'running' || runStatus === 'queued' || runStatus === 'recoverable'
  if (entryState === 'success') return runStatus === 'success'
  if (entryState === 'error') {
    if (runStatus === 'error' || runStatus === 'recoverable') return true
    // 等待超时后自动/手动找回成片：旧 error 条目对应最新已收敛为 success/running 的 run。
    return isLatestEntryForNode && (nodeStatus === 'success' || nodeStatus === 'running') && (runStatus === 'success' || runStatus === 'running')
  }
  return false
}

export function matchRunForEntry(
  entry: GenerationQueueEntry,
  node: GenerationCanvasNode | undefined,
  batches: Readonly<Record<string, GenerationQueueBatch>>,
  matchedRunIds: Set<string>,
  isLatestEntryForNode: boolean,
): GenerationNodeRunRecord | undefined {
  if (!node?.runs?.length || entry.state === 'queued') return undefined
  const explicitId = batches[entry.batchId]?.canvasRunRecordIds?.[entry.nodeId]
  if (explicitId) {
    const exact = node.runs.find((run) => run.id === explicitId && !matchedRunIds.has(run.id) && !isProductionRunRecord(run))
    if (exact) {
      matchedRunIds.add(exact.id)
      return exact
    }
  }
  const entryDraft = entry.draftTaskId ?? ''
  const entryEditedFrom = entry.regionEdit?.source.resultId ?? ''
  const anchorTime = entry.startedAt ?? entry.enqueuedAt
  let best: GenerationNodeRunRecord | undefined
  let bestDelta = Number.POSITIVE_INFINITY
  for (let index = 0; index < node.runs.length; index += 1) {
    const run = node.runs[index]!
    if (matchedRunIds.has(run.id) || isProductionRunRecord(run)) continue
    if ((run.attempt?.draftTaskId ?? '') !== entryDraft || (run.attempt?.editedFrom ?? '') !== entryEditedFrom) continue
    if (entryDraft && entry.sampleFinalResolution && run.attempt?.sampleFinalResolution !== entry.sampleFinalResolution) continue
    if (!isRunStatusCompatibleWithEntry(entry.state, run.status, isLatestEntryForNode, node.status)) continue
    const delta = Math.abs((run.startedAt ?? 0) - anchorTime)
    if (delta <= 60_000 && delta < bestDelta) {
      best = run
      bestDelta = delta
    } else if (!best && isLatestEntryForNode && index === 0 && entry.state !== 'cancelled') {
      best = run
    }
  }
  if (best) matchedRunIds.add(best.id)
  return best
}

function compareRankedForShot(a: RankedRow, b: RankedRow): number {
  const aLive = a.row.group !== 'done'
  const bLive = b.row.group !== 'done'
  if (aLive !== bLive) return aLive ? -1 : 1
  if (aLive && bLive) {
    const groupDiff = TASK_CENTER_GROUPS.indexOf(a.row.group) - TASK_CENTER_GROUPS.indexOf(b.row.group)
    if (groupDiff !== 0) return groupDiff
  }
  return (b.sortTime - a.sortTime) || (b.seq - a.seq)
}

/** 一镜一行折叠：同一节点的多次尝试以最新/在途态为主行，更早尝试按时间顺编号进 `historyAttempts`。 */
export function foldRankedByShot(ranked: readonly RankedRow[]): RankedRow[] {
  const byNode = new Map<string, RankedRow[]>()
  for (const item of ranked) {
    const list = byNode.get(item.row.nodeId)
    if (list) list.push(item)
    else byNode.set(item.row.nodeId, [item])
  }
  const folded: RankedRow[] = []
  for (const items of byNode.values()) {
    if (items.length === 1) {
      const only = items[0]!
      folded.push(only.stoppedHere ? { ...only, row: { ...only.row, attemptCount: 0 } } : only)
      continue
    }
    const sorted = [...items].sort(compareRankedForShot)
    const primary = sorted[0]!
    const olderChronological = [...sorted.slice(1)].reverse()
    let count = 0
    const historyAttempts: TaskCenterHistoryAttempt[] = olderChronological.map((item) => ({
      id: item.row.id,
      ...(item.stoppedHere ? {} : { attemptIndex: ++count }),
      outcome: item.row.outcome ?? 'error',
      phaseText: item.row.phaseText ?? '',
      ...(item.row.settledCredits !== undefined ? { settledCredits: item.row.settledCredits } : {}),
      ...(item.sortTime > 0 ? { timestamp: item.sortTime } : {}),
      action: item.row.action,
    }))
    folded.push({
      ...primary,
      row: {
        ...primary.row,
        attemptCount: count + (primary.stoppedHere ? 0 : 1),
        historyAttempts,
      },
    })
  }
  return folded
}

export function computeTodayLedger(
  nodes: readonly GenerationCanvasNode[],
  activeProjectId: string | undefined,
  getResultsForNode: (node: GenerationCanvasNode | undefined) => ReadonlyMap<string, GenerationNodeResult>,
  now: number,
): TaskCenterTodayLedger {
  let spentCredits = 0
  let refundedCount = 0
  let hasReceipts = false
  for (const node of nodes) {
    const runs = node.runs
    if (!runs || runs.length === 0) continue
    let resultById: ReadonlyMap<string, GenerationNodeResult> | undefined
    for (const run of runs) {
      if (isProductionRunRecord(run) || run.status === 'cancelled' || run.status === 'running' || run.status === 'queued' || run.status === 'recoverable') {
        continue
      }
      if (activeProjectId && run.projectId && run.projectId !== activeProjectId) continue
      const ts = run.completedAt ?? run.updatedAt ?? run.startedAt
      if (!isSameLocalDay(ts, now)) continue
      const result = run.resultId ? (resultById ?? (resultById = getResultsForNode(node))).get(run.resultId) : undefined
      const credits = settledCreditsOf(run, result)
      if (credits === undefined) continue
      if (run.status === 'error' && credits === 0) {
        refundedCount += 1
        hasReceipts = true
      } else if (credits > 0) {
        spentCredits += credits
        hasReceipts = true
      }
    }
  }
  if (!hasReceipts) return EMPTY_LEDGER
  return {
    spentCredits: Math.round(spentCredits * 10_000) / 10_000,
    refundedCount,
    hasReceipts: true,
  }
}

type FastShotRecord = {
  group: TaskCenterGroup
  outcome?: TaskCenterOutcome
  recoverable: boolean
  historical: boolean
  cancellable: boolean
  percent?: number
  batchId: string
  isBatchMember: boolean
  sortTime: number
  seq: number
}

function isPreferredShotRecord(candidate: FastShotRecord, existing: FastShotRecord): boolean {
  const cLive = candidate.group !== 'done'
  const eLive = existing.group !== 'done'
  if (cLive !== eLive) return cLive
  if (cLive && eLive) {
    const diff = TASK_CENTER_GROUPS.indexOf(candidate.group) - TASK_CENTER_GROUPS.indexOf(existing.group)
    if (diff !== 0) return diff < 0
  }
  return candidate.sortTime !== existing.sortTime ? candidate.sortTime > existing.sortTime : candidate.seq > existing.seq
}

/**
 * 顶栏常驻「任务」按钮用的轻量汇总：面板关闭时无需构造文案、错误分类与结果索引，
 * 与 `buildTaskCenterView(...).summary` 共享完全相同的一镜一行去重、失败口径与进度环百分比。
 */
export function summarizeTaskCenterGeneration(input: {
  projectId?: string | null
  entries: readonly GenerationQueueEntry[]
  batches: Readonly<Record<string, GenerationQueueBatch>>
  nodes: readonly GenerationCanvasNode[]
}): TaskCenterSummary {
  const { projectId, entries, batches, nodes } = input
  const activeProjectId = typeof projectId === 'string' && projectId.trim() ? projectId.trim() : undefined
  const scopedEntries = entries.length === 0
    ? entries
    : activeProjectId
      ? entries.filter((entry) => {
          const batch = batches[entry.batchId]
          return !batch || batch.projectId === activeProjectId
        })
      : entries

  const hasEntries = scopedEntries.length > 0
  const nodeById = hasEntries ? new Map(nodes.map((node) => [node.id, node])) : undefined
  const latestEntryByNode = hasEntries ? new Map(scopedEntries.map((entry) => [entry.nodeId, entry])) : undefined
  const matchedRunIds = hasEntries ? new Set<string>() : undefined
  const primaryByNode = new Map<string, FastShotRecord>()
  let seq = 0

  const recordShot = (nodeId: string, candidate: FastShotRecord): void => {
    const existing = primaryByNode.get(nodeId)
    if (!existing || isPreferredShotRecord(candidate, existing)) {
      primaryByNode.set(nodeId, candidate)
    }
  }

  if (hasEntries && nodeById && latestEntryByNode && matchedRunIds) {
    for (const entry of scopedEntries) {
      const node = nodeById.get(entry.nodeId)
      const batch = batches[entry.batchId]
      const isBatchMember = Boolean(batch && batch.total >= 2)
      const isLatestForNode = latestEntryByNode.get(entry.nodeId) === entry
      const matchedRun = matchRunForEntry(entry, node, batches, matchedRunIds, isLatestForNode)
      const { group, outcome, recoverable } = generationRowState(entry, node, isLatestForNode)
      const historical = outcome === 'error' && !recoverable && isSupersededSessionFailure(entry, node, isLatestForNode)
      const percent = group === 'running'
        ? (progressViewOf(matchedRun)?.percent ?? progressViewOf(node)?.percent)
        : undefined
      recordShot(entry.nodeId, {
        group,
        outcome,
        recoverable,
        historical,
        cancellable: group === 'queued',
        percent,
        batchId: entry.batchId,
        isBatchMember,
        sortTime: matchedRun?.completedAt ?? entry.endedAt ?? entry.startedAt ?? entry.enqueuedAt,
        seq: seq++,
      })
    }
  }

  for (let n = 0; n < nodes.length; n += 1) {
    const node = nodes[n]!
    const runs = node.runs
    if (!runs || runs.length === 0) continue
    const nodeHasEntry = latestEntryByNode ? latestEntryByNode.has(node.id) : false
    for (let index = 0; index < runs.length; index += 1) {
      const run = runs[index]!
      const status = run.status
      if (status === 'cancelled') continue
      if ((matchedRunIds && matchedRunIds.has(run.id)) || isProductionRunRecord(run)) continue
      if (activeProjectId && run.projectId && run.projectId !== activeProjectId) continue
      const isLatestForNode = index === 0 && !nodeHasEntry
      if (status === 'success' && !isLatestForNode) continue
      if (status === 'error' && (!isLatestForNode || (node.status !== 'running' && node.status !== 'recoverable'))) continue
      const { group, outcome, recoverable } = persistedRunRowState(run, node, isLatestForNode)
      const percent = group === 'running'
        ? (progressViewOf(run)?.percent ?? (isLatestForNode ? progressViewOf(node)?.percent : undefined))
        : undefined
      recordShot(node.id, {
        group,
        outcome,
        recoverable,
        historical: outcome === 'error' && !recoverable,
        cancellable: false,
        percent,
        batchId: `persisted:${run.id}`,
        isBatchMember: false,
        sortTime: run.completedAt ?? run.updatedAt ?? run.startedAt ?? 0,
        seq: seq++,
      })
    }
  }

  let running = 0
  let queued = 0
  let attention = 0
  let failed = 0
  let cancellable = 0
  let hasActive = false
  const activeBatchIds = new Set<string>()
  for (const shot of primaryByNode.values()) {
    if (shot.group === 'running') running += 1
    else if (shot.group === 'queued') queued += 1
    else if (shot.group === 'attention') attention += 1
    if (shot.cancellable) cancellable += 1
    if (shot.outcome === 'error' && !shot.recoverable && !shot.historical) failed += 1
    if (shot.group !== 'done') {
      hasActive = true
      if (shot.isBatchMember) activeBatchIds.add(shot.batchId)
    }
  }

  let overallProgressPercent: number | undefined
  if (hasActive) {
    let sum = 0
    let count = 0
    for (const shot of primaryByNode.values()) {
      const inActiveBatch = shot.isBatchMember && activeBatchIds.has(shot.batchId)
      if (shot.group === 'done') {
        if (inActiveBatch) {
          sum += 100
          count += 1
        }
        continue
      }
      count += 1
      if (shot.group === 'running') sum += clampPercent(shot.percent)
    }
    if (count > 0) overallProgressPercent = Math.round(sum / count)
  }

  let pausedBatchId: string | undefined
  for (const batchId in batches) {
    const batch = batches[batchId]
    if (batch && batch.paused && !batch.finishedAt && (!activeProjectId || batch.projectId === activeProjectId)) {
      pausedBatchId = batch.id
      break
    }
  }
  return {
    running,
    queued,
    attention,
    failed,
    cancellable,
    ...(overallProgressPercent !== undefined ? { overallProgressPercent } : {}),
    ...(pausedBatchId ? { pausedBatchId } : {}),
  }
}
