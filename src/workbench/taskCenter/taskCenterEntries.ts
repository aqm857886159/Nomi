import { classifyGenerationError } from '../observability/classifyError'
import { generationFeedback } from '../observability/generationFeedback'
import { generationFailureActions } from '../observability/generationFailureActions'
import { narrateTaskOutcome } from '../observability/narrate'
import { isProductionRunRecord } from '../../../electron/shared/productionShotPhase'
// 任务中心的展示派生（纯函数，逻辑全在这，组件只负责画）。
// 方案：docs/plan/2026-11-28-task-center-durable-apimart-v2.md
//
// 两个真相源在此合流去重（消灭关窗重开与切项目失忆）：
//   generationQueueStore → 当前会话调度：还没发网的波次排队（queued / 免费取消）、连续失败刹车
//   node.runs[]（持久化正本）→ 已发网任务的完整生命周期与结算事实（进行中、待找回、已完成、已失败、实扣积分、样片有效期）
import type {
  GenerationCanvasNode,
  GenerationNodeResult,
  GenerationNodeRunRecord,
  GenerationNodeStatus,
} from '../generationCanvas/model/generationCanvasTypes'
import { finalsMadeFrom, sampleExpiry, sampleFactsOf, sampleFinalRetryOf, type SampleExpiry } from '../generationCanvas/model/sampleFacts'
import type { GenerationQueueBatch, GenerationQueueEntry } from '../generationCanvas/runner/generationQueueStore'
import { TASK_CENTER_GROUPS, type GenerationTaskCenterProjection, type TaskCancelKind, type TaskCenterGroup, type TaskCenterProjection } from './taskCenterProjection'
import { canInterruptGenerationTask } from '../generationCanvas/model/taskCancellation'

/** 这一行能不能停、停了什么后果 —— 直接映射到 UI 给不给按钮、给什么文案。 */
export type TaskCenterRow = GenerationTaskCenterProjection

export type TaskCenterSummary = {
  running: number
  queued: number
  /** 卡在用户这儿的（等确认 / 等重新拉取 / 等处理）。 */
  attention: number
  failed: number
  /** 有没有还没提交的可取消（决定汇总行给不给「取消排队的 N 个」）。 */
  cancellable: number
  /** 被连续失败刹车暂停的批次 id（面板顶部出横幅）。 */
  pausedBatchId?: string
}

export type TaskCenterView = {
  rows: TaskCenterRow[]
  summary: TaskCenterSummary
}

/**
 * 进行中的这一条能不能中断。判据取 node.progress.phase 与 NodeGeneratingOverlay 保持一致
 * （那里也是靠 comfyui-* phase 决定显不显示取消按钮）—— 同一个事实只有一处判法。
 */
export function resolveRunningCancelKind(node: GenerationCanvasNode | undefined): TaskCancelKind {
  return canInterruptGenerationTask(node) ? 'interrupt' : 'none'
}

function elapsedFor(startedAt: number | undefined, endedAt: number | undefined, now: number): number | undefined {
  if (!startedAt) return undefined
  return Math.max(0, (endedAt ?? now) - startedAt)
}

function outcomeFor(state: GenerationQueueEntry['state']): TaskCenterRow['outcome'] {
  if (state === 'success' || state === 'error' || state === 'cancelled') return state
  return undefined
}

function generationRowState(
  entry: GenerationQueueEntry,
  node: Pick<GenerationCanvasNode, 'status' | 'result' | 'history'> | undefined,
  isLatestForNode: boolean,
): { group: TaskCenterGroup; outcome?: TaskCenterRow['outcome']; recoverable: boolean } {
  const nodeStatus: GenerationNodeStatus | undefined = node?.status
  if (entry.state === 'running') return { group: 'running', recoverable: false }
  if (entry.state === 'queued') return { group: 'queued', recoverable: false }
  if (entry.state === 'error' && isLatestForNode) {
    if (nodeStatus === 'recoverable') return { group: 'attention', outcome: 'error', recoverable: true }
    if (nodeStatus === 'running') return { group: 'running', recoverable: false }
    const landed = entry.draftTaskId
      ? Boolean(node && finalsMadeFrom(node, entry.draftTaskId).some((result) => result.createdAt >= entry.enqueuedAt))
      : nodeStatus === 'success'
    if (landed) return { group: 'done', outcome: 'success', recoverable: false }
  }
  return { group: 'done', outcome: outcomeFor(entry.state), recoverable: false }
}

function persistedRunRowState(
  run: GenerationNodeRunRecord,
  node: Pick<GenerationCanvasNode, 'status' | 'result' | 'history'>,
  isLatestForNode: boolean,
): { group: TaskCenterGroup; outcome?: TaskCenterRow['outcome']; recoverable: boolean } {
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
    if (draftTaskId && finalsMadeFrom(node, draftTaskId).some((result) => result.createdAt >= run.startedAt)) {
      return { group: 'done', outcome: 'success', recoverable: false }
    }
    if (isLatestForNode && nodeStatus === 'recoverable') return { group: 'attention', outcome: 'error', recoverable: true }
    if (isLatestForNode && nodeStatus === 'running') return { group: 'running', recoverable: false }
    return { group: 'done', outcome: 'error', recoverable: false }
  }
  return { group: 'done', outcome: 'success', recoverable: false }
}

/** 所有任务（生成 / 制作 / 导出）合在一起的汇总——任务按钮和任务面板共用这一份算法。 */
export function summarizeTaskCenterRows(rows: readonly TaskCenterProjection[], pausedBatchId?: string): TaskCenterSummary {
  const count = (group: TaskCenterGroup): number => rows.filter((row) => row.group === group).length
  return {
    running: count('running'),
    queued: count('queued'),
    attention: count('attention'),
    failed: rows.filter((row) => row.outcome === 'error' && !row.recoverable && !row.historical).length,
    cancellable: rows.filter((row) => row.kind === 'generation' && row.cancel === 'free').length,
    ...(pausedBatchId ? { pausedBatchId } : {}),
  }
}

/** 当前会话中某条较早的普通失败已被节点后续成功/运行/待找回翻篇：保留在已完成历史账本，不再点亮顶栏红警。 */
function isSupersededSessionFailure(
  entry: GenerationQueueEntry,
  node: Pick<GenerationCanvasNode, 'status'> | undefined,
  isLatestForNode: boolean,
): boolean {
  if (isLatestForNode || entry.draftTaskId) return false
  return node?.status === 'success' || node?.status === 'running' || node?.status === 'recoverable'
}

function retryActionFor(
  draftTaskId: string | undefined,
  nodeId: string,
  node: GenerationCanvasNode | undefined,
  now: number,
  isLatestForNode: boolean,
): GenerationTaskCenterProjection['action'] {
  if (!draftTaskId) {
    if (!isLatestForNode && (node?.status === 'success' || node?.status === 'running' || node?.status === 'recoverable')) {
      return null
    }
    return { kind: 'retry_generation', nodeId }
  }
  const sampleFinal = node ? sampleFinalRetryOf(node, draftTaskId, now) : null
  return sampleFinal ? { kind: 'retry_sample_final', nodeId, sampleFinal } : null
}

function indexNodeResults(node: GenerationCanvasNode | undefined): ReadonlyMap<string, GenerationNodeResult> {
  const map = new Map<string, GenerationNodeResult>()
  if (!node) return map
  for (const candidate of [node.result, ...(node.history ?? [])]) {
    if (candidate && !map.has(candidate.id)) map.set(candidate.id, candidate)
  }
  return map
}

function readSettlementAndSample(
  node: GenerationCanvasNode | undefined,
  run: GenerationNodeRunRecord | undefined,
  resultById: ReadonlyMap<string, GenerationNodeResult>,
  fallbackLatestResult: boolean,
  now: number,
): { settledCredits?: number; sampleExpiry?: SampleExpiry | null } {
  const result = (run?.resultId ? resultById.get(run.resultId) : undefined) ?? (fallbackLatestResult ? node?.result : undefined)
  const settledCredits = typeof run?.settledCredits === 'number' && Number.isFinite(run.settledCredits)
    ? run.settledCredits
    : typeof result?.settledCredits === 'number' && Number.isFinite(result.settledCredits)
      ? result.settledCredits
      : result?.provenance?.cost?.unit === 'actual' && result.provenance.cost.currency === 'credits' && typeof result.provenance.cost.amount === 'number'
        ? result.provenance.cost.amount
        : undefined
  const sampleFacts = node && result && result.type === 'video' && result.taskId ? sampleFactsOf(node, result) : null
  const expiry = sampleFacts
    ? sampleExpiry(sampleFacts.createdAt, sampleFacts.archetype.sampleOf.spec.ttlHours, now, sampleFacts.remoteExpiresAt)
    : null
  return {
    ...(settledCredits !== undefined ? { settledCredits } : {}),
    ...(expiry ? { sampleExpiry: expiry } : {}),
  }
}

const EMPTY_RESULT_MAP: ReadonlyMap<string, GenerationNodeResult> = new Map()

function matchRunForEntry(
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
  const anchorTime = entry.startedAt ?? entry.enqueuedAt
  const candidate = node.runs.find((run, index) => {
    if (matchedRunIds.has(run.id) || isProductionRunRecord(run)) return false
    if ((run.attempt?.draftTaskId ?? '') !== entryDraft) return false
    if (entry.state === 'cancelled' && run.status !== 'cancelled') return false
    if (entry.state === 'running' && run.status !== 'running' && run.status !== 'recoverable') return false
    if (Math.abs((run.startedAt ?? 0) - anchorTime) <= 60_000) return true
    return isLatestEntryForNode && index === 0 && entry.state !== 'cancelled'
  })
  if (candidate) matchedRunIds.add(candidate.id)
  return candidate
}

type RankedRow = { row: TaskCenterRow; seq: number; sortTime: number }

/**
 * 把当前项目的内存排队条目 + 画布节点持久化 `node.runs[]` 合流去重为面板行。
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

  // 预取高频静态翻译与错误归类缓存，避免 200×20（4,000 条持久化历史）在单帧内重复调用数千次 i18next.t 与正则归类。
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
  const errorReasonMemo = new Map<string, string>()
  const errorReasonFor = (raw: string): string => {
    let reason = errorReasonMemo.get(raw)
    if (reason === undefined) {
      const report = classifyGenerationError(raw)
      // 380px 紧凑行只展示已识别分类的本地化短原因；未分类的 unknown 统一用本地化「生成失败 / Generation failed」，
      // 避免把未识别英文生肉串直接刷进窄面板行（完整服务商原话仍留在节点错误卡「服务商原话 / 技术详情」）。
      reason = report.kind === 'unknown' ? outcomeCopy.error : report.reason
      errorReasonMemo.set(raw, reason)
    }
    return reason
  }

  for (const entry of scopedEntries) {
    const node = nodeById.get(entry.nodeId)
    const isLatestForNode = latestEntryByNode.get(entry.nodeId) === entry
    const matchedRun = matchRunForEntry(entry, node, batches, matchedRunIds, isLatestForNode)
    const { group, outcome, recoverable } = generationRowState(entry, node, isLatestForNode)
    const historical = outcome === 'error' && !recoverable && isSupersededSessionFailure(entry, node, isLatestForNode)
    const live = group === 'running' || group === 'queued'
    const percent = group === 'running'
      ? (typeof matchedRun?.progress?.percent === 'number' ? matchedRun.progress.percent : node?.progress?.percent)
      : undefined
    const errorText = entry.error || matchedRun?.error
    const elapsed = elapsedFor(entry.startedAt ?? matchedRun?.startedAt, entry.endedAt ?? matchedRun?.completedAt, now)
    const meta = group === 'done'
      ? readSettlementAndSample(node, matchedRun, getResultsForNode(node), isLatestForNode && outcome === 'success', now)
      : {}
    const retryFailureText = node?.error || errorText || ''
    ranked.push({
      seq: seq++,
      sortTime: matchedRun?.completedAt ?? entry.endedAt ?? entry.startedAt ?? entry.enqueuedAt,
      row: {
        id: entry.id,
        kind: 'generation',
        batchId: entry.batchId,
        nodeId: entry.nodeId,
        title: (node?.title || '').trim() || fallbackTitle,
        group,
        outcome,
        recoverable,
        ...(historical ? { historical: true } : {}),
        waveIndex: entry.waveIndex,
        ...(typeof percent === 'number' ? { percent } : {}),
        ...meta,
        phaseText: node && live
          ? generationFeedback(node, now, group === 'queued')?.message ?? narrateCached(entry.state, recoverable)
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
            : group === 'done' && outcome === 'error' && generationFailureActions(retryFailureText, matchedRun ?? node?.runs?.[0]).canRetry
              ? retryActionFor(entry.draftTaskId ?? matchedRun?.attempt?.draftTaskId, entry.nodeId, node, now, isLatestForNode)
              : recoverable
                ? { kind: 'recover_generation', nodeId: entry.nodeId }
                : null,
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
        ? (typeof run.progress?.percent === 'number' ? run.progress.percent : isLatestForNode ? node.progress?.percent : undefined)
        : undefined
      const elapsed = elapsedFor(run.startedAt, run.completedAt, now)
      const meta = group === 'done'
        ? readSettlementAndSample(node, run, resultById ?? (resultById = getResultsForNode(node)), isLatestForNode && outcome === 'success' && !run.resultId, now)
        : {}
      const draftTaskId = run.attempt?.draftTaskId
      const retryFailureText = (isLatestForNode ? node.error : undefined) || run.error || ''
      // 从磁盘 node.runs[] 恢复的历史失败记录（不属于当前会话活跃队列）：
      // 保留在已完成区供查账（含 0 积分已退回与未修复节点的单行重试），不永久把全局顶栏图标锁成红灯。
      const historical = outcome === 'error' && !recoverable
      const canOfferPersistedRetry = isLatestForNode && node.status === 'error'
      ranked.push({
        seq: seq++,
        sortTime: run.completedAt ?? run.updatedAt ?? run.startedAt ?? 0,
        row: {
          id: `run:${run.id}`,
          kind: 'generation',
          batchId: `persisted:${run.id}`,
          nodeId: node.id,
          title: nodeTitle,
          group,
          outcome,
          recoverable,
          ...(historical ? { historical: true } : {}),
          waveIndex: 0,
          ...(typeof percent === 'number' ? { percent } : {}),
          ...meta,
          phaseText: live
            ? generationFeedback(node, now, false)?.message ?? outcomeCopy.running
            : outcome === 'error' && run.error && !recoverable
              ? errorReasonFor(run.error)
              : narrateCached(outcome === 'error' ? 'error' : 'success', recoverable),
          ...(elapsed !== undefined ? { elapsedMs: elapsed } : {}),
          cancel: group === 'running' && isLatestForNode ? resolveRunningCancelKind(node) : 'none',
          target: { kind: 'canvas_node', nodeId: node.id },
          action: group === 'running' && isLatestForNode && resolveRunningCancelKind(node) === 'interrupt'
            ? { kind: 'interrupt_generation', nodeId: node.id }
            : group === 'done' && outcome === 'error' && (draftTaskId || canOfferPersistedRetry) && generationFailureActions(retryFailureText, run).canRetry
              ? retryActionFor(draftTaskId, node.id, node, now, isLatestForNode)
              : recoverable
                ? { kind: 'recover_generation', nodeId: node.id }
                : null,
          ...(run.error ? { error: run.error } : {}),
        },
      })
    }
  }

  const live = ranked
    .filter((item) => item.row.group !== 'done')
    .sort((a, b) => TASK_CENTER_GROUPS.indexOf(a.row.group) - TASK_CENTER_GROUPS.indexOf(b.row.group)
      || (a.row.group === 'queued' ? a.row.waveIndex - b.row.waveIndex : 0)
      || a.seq - b.seq)
    .map((item) => item.row)

  const done = ranked
    .filter((item) => item.row.group === 'done')
    .sort((a, b) => (b.sortTime - a.sortTime) || (b.seq - a.seq))
    .map((item) => item.row)

  const pausedBatch = Object.values(batches).find(
    (batch) => batch.paused && !batch.finishedAt && (!activeProjectId || batch.projectId === activeProjectId),
  )
  const sortedRows = [...live, ...done]
  return { rows: sortedRows, summary: summarizeTaskCenterRows(sortedRows, pausedBatch?.id) }
}

/**
 * 顶栏常驻「任务」按钮用的零分配轻量汇总：面板关闭时无需构造/排序数千条历史文案与结果索引，
 * 与 `buildTaskCenterView(...).summary` 共享完全相同的去重与状态判定。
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

  let running = 0
  let queued = 0
  let attention = 0
  let failed = 0
  let cancellable = 0

  const hasEntries = scopedEntries.length > 0
  const nodeById = hasEntries ? new Map(nodes.map((node) => [node.id, node])) : undefined
  const latestEntryByNode = hasEntries ? new Map(scopedEntries.map((entry) => [entry.nodeId, entry])) : undefined
  const matchedRunIds = hasEntries ? new Set<string>() : undefined

  if (hasEntries && nodeById && latestEntryByNode && matchedRunIds) {
    for (const entry of scopedEntries) {
      const node = nodeById.get(entry.nodeId)
      const isLatestForNode = latestEntryByNode.get(entry.nodeId) === entry
      matchRunForEntry(entry, node, batches, matchedRunIds, isLatestForNode)
      const { group, outcome, recoverable } = generationRowState(entry, node, isLatestForNode)
      if (group === 'running') running += 1
      else if (group === 'queued') {
        queued += 1
        cancellable += 1
      } else if (group === 'attention') attention += 1
      if (outcome === 'error' && !recoverable && !isSupersededSessionFailure(entry, node, isLatestForNode)) failed += 1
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
      if (status === 'success' || status === 'cancelled') continue
      if ((matchedRunIds && matchedRunIds.has(run.id)) || isProductionRunRecord(run)) continue
      if (activeProjectId && run.projectId && run.projectId !== activeProjectId) continue
      const isLatestForNode = index === 0 && !nodeHasEntry
      // 磁盘持久化历史失败不计入 summary.failed；仅在最新记录被节点覆盖为 running/recoverable 时仍需计入活跃态。
      if (status === 'error' && (!isLatestForNode || (node.status !== 'running' && node.status !== 'recoverable'))) continue
      const { group } = persistedRunRowState(run, node, isLatestForNode)
      if (group === 'running') running += 1
      else if (group === 'attention') attention += 1
    }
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
    ...(pausedBatchId ? { pausedBatchId } : {}),
  }
}

/** 任务按钮上的数字：还没结束、也没被用户处理掉的一切（在跑 + 排队 + 等你处理）。 */
export function pendingTaskCount(summary: TaskCenterSummary): number {
  return summary.running + summary.queued + summary.attention
}

/** 顶栏按钮的状态：有没结束的 → accent 计数；都结束了但有失败 → 提醒色；否则安静。 */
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
