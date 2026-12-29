import { progressViewOf } from '../generationCanvas/model/progressView'
import { generationFeedback } from '../observability/generationFeedback'
import { hasPromptChangedSinceApproval } from '../observability/generationPromptChange'
import { generationFailureActions } from '../observability/generationFailureActions'
import type { ProductionRun } from '../../../electron/shared/contracts/productionRunTypes'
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
  GenerationNodeRunRecord,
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

// 队列条目可能还没有运行记录，重开后则只有节点上的记录。两者匹配时只生成一行。
type Attempt =
  | { entry: GenerationQueueEntry; node: GenerationCanvasNode | undefined; run: GenerationNodeRunRecord | undefined }
  | { entry?: undefined; node: GenerationCanvasNode; run: GenerationNodeRunRecord }

type RowState = ReturnType<typeof generationRowState>
type Settlement = ReturnType<typeof readSettlementAndSample>

// 结果索引、文案和错误分类只在一次投影内复用，不能跨项目或语言切换。
function rowContext(now: number, fallbackTitle: string, productionRuns?: Readonly<Record<string, ProductionRun>>) {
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
  const livePhase = (node: GenerationCanvasNode, queued: boolean): string | undefined => {
    const feedback = generationFeedback(node, now, queued)
    return feedback?.phase === 'generating' && !feedback.late ? outcomeCopy.running : feedback?.message
  }
  const errors = new Map<string, { reason: string; stoppedHere: boolean }>()
  const errorInfoFor = (raw: string) => {
    let info = errors.get(raw)
    if (!info) {
      const failure = generationFailureActions(raw)
      const { kind, reason } = failure
      const stoppedHere = failure.unchangedResend === 'stops-here' || failure.unchangedResend === 'trimmed-request'
        || kind === 'submission-not-sent' || kind === 'custom-script-stalled-local' || kind === 'local-refusal'
      info = { reason: kind === 'unknown' ? outcomeCopy.error : reason, stoppedHere }
      errors.set(raw, info)
    }
    return info
  }

  return { now, fallbackTitle, productionRuns, getResultsForNode, narrateCached, livePhase, errorInfoFor }
}

type RowContext = ReturnType<typeof rowContext>

function attemptTiming({ entry, run }: Attempt, now: number) {
  const sortTime = entry
    ? run?.completedAt ?? entry.endedAt ?? entry.startedAt ?? entry.enqueuedAt
    : run.completedAt ?? run.updatedAt ?? run.startedAt ?? 0
  const elapsed = elapsedFor(entry?.startedAt ?? run?.startedAt, entry?.endedAt ?? run?.completedAt, now)
  return { sortTime, elapsed }
}

function modelDisplayName({ node, run }: Attempt, meta: Settlement) {
  const raw = run?.attempt?.modelKey ?? meta.resultModel ?? node?.meta?.modelKey
  const trimmed = typeof raw === 'string' ? raw.trim() : ''
  return trimmed ? translateModelDisplayText(trimmed) : undefined
}

function attemptPhaseText(
  { entry, node }: Attempt,
  { group, outcome, recoverable }: RowState,
  error: string | undefined,
  context: RowContext,
): string {
  if (node && (group === 'running' || group === 'queued')) {
    return context.livePhase(node, group === 'queued')
      ?? context.narrateCached(entry?.state ?? 'running', recoverable)
  }
  if (outcome === 'error' && error && !recoverable) return context.errorInfoFor(error).reason
  return context.narrateCached(outcome ?? entry?.state ?? 'success', recoverable)
}

// 样片转成片只看本次失败。只有队列行或当前一次普通生成可以借用节点状态。
function failureForAttempt({ entry, node, run }: Attempt, latest: boolean, fromSample: boolean) {
  const recorded = entry?.error || run?.error || ''
  if (fromSample) return generationFailureActions(recorded, run)
  const current = (entry !== undefined || latest) && node?.error
  return generationFailureActions(current || recorded, run ?? node?.runs?.[0])
}

function attemptControls(
  attempt: Attempt,
  { group, outcome, recoverable }: RowState,
  latest: boolean,
  meta: Settlement,
  now: number,
): Pick<GenerationTaskCenterProjection, 'action' | 'cancel'> {
  const { entry, node, run } = attempt
  const nodeId = entry ? entry.nodeId : node.id
  if (entry && group === 'queued') {
    return { cancel: 'free', action: { kind: 'cancel_generation_queue', batchId: entry.batchId, nodeId } }
  }
  // 队列沿用当前节点的操作。仅从磁盘恢复的历史记录不能借用新一轮的中断路径或错误。
  const useNodeState = entry !== undefined || latest
  if (group === 'running' && useNodeState && resolveRunningCancelKind(node) === 'interrupt') {
    return { cancel: 'interrupt', action: { kind: 'interrupt_generation', nodeId } }
  }
  if (group === 'done' && outcome === 'error') {
    const draftTaskId = entry?.draftTaskId ?? run?.attempt?.draftTaskId
    // 改一块要再发的那一份（圈、那句话）只在这次会话里有；重开以后没有它就不给重试，不拿整张重画顶替。
    if (entry || draftTaskId || (latest && node.status === 'error' && !run?.attempt?.editedFrom)) {
      const failure = failureForAttempt(attempt, latest, Boolean(draftTaskId))
      // 旧高清在本机被拦下，不能借后续普通失败重提。当前行仍可修好后重试。
      if (offersPaidRerun(failure) && (latest || failure.unchangedResend !== 'stops-here')) {
        const resolution = entry?.sampleFinalResolution ?? run?.attempt?.sampleFinalResolution
        const action = retryActionFor(
          { draftTaskId, regionEdit: entry?.regionEdit }, nodeId, node, now, latest,
          failureLeadOf(failure), failure.actionContext, resolution, run?.attempt,
        )
        return { cancel: 'none', action }
      }
      if (!recoverable) return { cancel: 'none', action: fixOnlyActionFor(failure, nodeId, node, latest) }
    }
  }
  if (recoverable) return { cancel: 'none', action: { kind: 'recover_generation', nodeId } }
  if (group === 'done' && outcome === 'success' && latest && node?.status !== 'running' && meta.sampleFinalRequest) {
    return { cancel: 'none', action: { kind: 'make_sample_hd', nodeId, sampleFinal: meta.sampleFinalRequest } }
  }
  return { cancel: 'none', action: null }
}

/** 已取得任务号的失败确实发出过。其余失败沿用同一份界面判定，保留原因但不虚增尝试次数。 */
function stoppedBeforeSend(state: RowState, run: Attempt['run'], error: string | undefined, context: RowContext): boolean {
  return state.outcome === 'error' && !state.recoverable && !run?.taskId && !!error && context.errorInfoFor(error).stoppedHere
}

function attemptErrorText(attempt: Attempt, outcome: RowState['outcome'], latest: boolean): string | undefined {
  const { entry, run, node } = attempt
  return entry?.error || run?.error || (outcome === 'error' && latest && !entry?.draftTaskId && !run?.attempt?.draftTaskId ? node?.error : undefined)
}

function attemptPromptChanged(
  node: GenerationCanvasNode | undefined,
  nodeId: string,
  state: RowState,
  latest: boolean,
  context: RowContext,
  batch?: GenerationQueueBatch,
): boolean {
  const { group, outcome } = state
  if (!node) return false
  if (group !== 'queued' && group !== 'running' && !(group === 'done' && outcome === 'success' && latest)) return false
  return hasPromptChangedSinceApproval(node, {
    queued: group === 'queued',
    batchApprovedPrompt: batch?.inspectApproval?.approvedPrompt?.(nodeId),
    productionRuns: context.productionRuns,
  })
}

function rankAttempt(
  attempt: Attempt,
  latest: boolean,
  seq: number,
  context: RowContext,
  batch?: GenerationQueueBatch,
): RankedRow {
  const { entry, run, node } = attempt
  const nodeId = entry ? entry.nodeId : node.id
  const state = entry ? generationRowState(entry, node, latest) : persistedRunRowState(run, node, latest)
  const { group, outcome, recoverable } = state
  const historical = outcome === 'error' && !recoverable && (!entry || isSupersededSessionFailure(entry, node, latest))
  const percent = group === 'running'
    ? progressViewOf(run)?.percent ?? (entry || latest ? progressViewOf(node)?.percent : undefined)
    : undefined
  const error = attemptErrorText(attempt, outcome, latest)
  const { sortTime, elapsed } = attemptTiming(attempt, context.now)
  const fallbackLatestResult = latest && outcome === 'success' && (entry !== undefined || !run.resultId)
  const meta = group === 'done'
    ? readSettlementAndSample(node, run, context.getResultsForNode(node), fallbackLatestResult, context.now)
    : {}
  const modelName = modelDisplayName(attempt, meta)
  const promptChanged = attemptPromptChanged(node, nodeId, state, latest, context, batch)
  const row: RankedRow['row'] = {
    id: entry ? entry.id : `run:${run.id}`,
    kind: 'generation',
    batchId: entry ? entry.batchId : `persisted:${run.id}`,
    nodeId,
    title: (node?.title || '').trim() || context.fallbackTitle,
    group,
    outcome,
    recoverable,
    waveIndex: entry?.waveIndex ?? 0,
    phaseText: attemptPhaseText(attempt, state, error, context),
    target: { kind: 'canvas_node', nodeId },
    ...attemptControls(attempt, state, latest, meta, context.now),
  }
  if (batch && batch.total >= 2) {
    row.isBatchMember = true
    row.batchTotal = batch.total
  }
  if (node?.kind) row.mediaKind = node.kind
  if (meta.thumbnailUrl) row.thumbnailUrl = meta.thumbnailUrl
  if (modelName) row.modelName = modelName
  if (sortTime > 0) row.timestamp = sortTime
  if (historical) row.historical = true
  if (typeof percent === 'number') row.percent = percent
  if (meta.settledCredits !== undefined) row.settledCredits = meta.settledCredits
  if (meta.sampleExpiry) row.sampleExpiry = meta.sampleExpiry
  if (promptChanged) row.promptChanged = true
  if (elapsed !== undefined) row.elapsedMs = elapsed
  if (error) row.error = error
  return {
    seq,
    sortTime,
    stoppedHere: stoppedBeforeSend(state, run, error, context),
    row,
  }
}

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
  productionRuns?: Readonly<Record<string, ProductionRun>>
}): TaskCenterView {
  const { projectId, entries, batches, nodes, fallbackTitle, now, productionRuns } = input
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
  const latestEntryByNode = new Map(scopedEntries.map((entry) => [entry.nodeId, entry]))
  const matchedRunIds = new Set<string>()
  const ranked: RankedRow[] = []
  const context = rowContext(now, fallbackTitle, productionRuns)

  for (const entry of scopedEntries) {
    const node = nodeById.get(entry.nodeId)
    const latest = latestEntryByNode.get(entry.nodeId) === entry
    const run = matchRunForEntry(entry, node, batches, matchedRunIds, latest)
    ranked.push(rankAttempt({ entry, node, run }, latest, ranked.length, context, batches[entry.batchId]))
  }

  for (const node of nodes) {
    const runs = node.runs ?? []
    for (let index = 0; index < runs.length; index += 1) {
      const run = runs[index]!
      if (matchedRunIds.has(run.id) || isProductionRunRecord(run) || run.status === 'cancelled') continue
      if (activeProjectId && run.projectId && run.projectId !== activeProjectId) continue
      const latest = index === 0 && !latestEntryByNode.has(node.id)
      ranked.push(rankAttempt({ node, run }, latest, ranked.length, context))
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
  const todayLedger = computeTodayLedger(nodes, activeProjectId, context.getResultsForNode, now)
  return { rows: sortedRows, summary: summarizeTaskCenterRows(sortedRows, pausedBatch?.id), todayLedger }
}
