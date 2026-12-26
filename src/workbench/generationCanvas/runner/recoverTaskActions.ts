import { fetchWorkbenchTaskResultByVendor, pollCanvasShotRun, releaseCanvasShotRun, type TaskResultDto } from '../../api/taskApi'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { persistActiveWorkbenchProjectNow } from '../../project/workbenchProjectSession'
import { logRendererWarn } from '../../../desktop/rendererLog'
import { isProjectExecutionContextCurrent, withProjectAction, type ProjectExecutionContext } from '../../project/projectCanvasReadSurface'
import type { GenerationCanvasNode, GenerationNodeRunRecord } from '../model/generationCanvasTypes'
import { deliverRunOutcome, isRunTargetLoaded as isTargetLoaded, readRunGraph, type RunProjectTarget } from './runProjectDelivery'
import type { CanvasAdmission } from '../../../../electron/shared/canvas/canvasResendDecide'
import type { CanvasShotSettledNotice } from '../../../../electron/shared/canvas/canvasShotSettled'
import { landTaskResults } from './landTaskResults'
import { readTaskSettlementErrorMeta } from './catalogTaskResultParse'
import { isNodeSubmitInFlight, trackActiveCanvasRun } from './nodeSubmitInFlight'
import { hasRecoveryCard, recoveryTaskId } from './retrievalRecovery'
import { narrateProgress } from '../../observability/narrate'
import { resolveGenerationReferences } from './generationReferenceResolver'
import { asTrimmedString, resolveTaskKind, selectedModelKey, selectedVendor } from './catalogTaskResolve'
import i18n from '../../../i18n'
import { describeOpaqueFailure } from '../../observability/opaqueFailure'
import { isRetrievalStageCode, matchNomiErrorCode, tagNomiError } from '../../../../electron/shared/nomiErrorCodes'
import type { MediaDimensions } from '../nodes/nodeSizing'
import { awaitMediaTransfer, describePhaseSilence } from './generationPhaseDeadline'
import { isTerminalTaskStatus } from '../../../../electron/shared/taskStatus'
import { isLocalTaskJobId } from '../../../../electron/shared/contracts/localTaskJobId'
import { deriveProductionShotState, productionShotIdForNode } from '../../../../electron/shared/productionShotPhase'
import { productionRunIdOf } from '../../production/productionShotOwnership'
import { retryProductionRetrievalForNode } from '../../production/retryProductionRetrieval'
import { productionRunApi } from '../../production/productionRunApi'
import { readReachableUndoNodes } from '../events/canvasPatchHistory'

const RECOVER_POLL_INTERVAL_MS = 3000
// 找回轮询自己的上限（10 分钟）：超了仍没终态 → 退回 recoverable，按钮重现，让用户稍后再试。
// 它只在两次查询之间检查；**每一次**查询自己另有时限（awaitMediaTransfer）——2026-09-28 之前没有，
// 一次不返回的查询让「重新拉取」本身也永远转圈，这个 10 分钟上限根本轮不到检查。
const RECOVER_POLL_TIMEOUT_MS = 600000

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => globalThis.setTimeout(resolve, ms))
}

/** 从一个 recoverable 节点重建续查所需的身份（全在节点上，taskId 已落盘）。 */
function buildRecoverPayload(nodeId: string): { taskId: string; vendor: string; taskKind: ReturnType<typeof resolveTaskKind>; prompt: string; modelKey: string; archetype?: { modeId: string }; run?: GenerationNodeRunRecord } | null {
  const state = useGenerationCanvasStore.getState()
  const node = state.nodes.find((candidate) => candidate.id === nodeId)
  if (!node) return null
  const taskId = recoveryTaskId(node)
  const vendor = selectedVendor(node)
  if ((!taskId && !node.runs?.[0]?.id) || !vendor) return null
  // 用同一套 reference 解析还原原始 granular kind（image_to_video vs text_to_video…），
  // 让主进程 findTaskMapping 命中与首发同一个 query 桶。
  const references = resolveGenerationReferences(node, { nodes: state.nodes, edges: state.edges })
  const archetype = node.meta?.archetype
  const modeId = archetype && typeof archetype === 'object' ? asTrimmedString((archetype as { modeId?: unknown }).modeId) : ''
  return {
    taskId,
    vendor,
    taskKind: resolveTaskKind(node, references),
    prompt: asTrimmedString(node.prompt),
    modelKey: selectedModelKey(node) || '',
    ...(modeId ? { archetype: { modeId } } : {}),
    ...(node.runs?.[0] ? { run: node.runs[0] } : {}),
  }
}

/**
 * 找回的项目身份只来自任务自己：运行记录在提交那一刻固定的 projectId。
 * 旧记录没有这一栏时，由「记录持久化在哪个项目里」派生——点击找回时它就在签发的项目画布上。
 * 记录说它属于别的项目（例如节点被复制到了这里）→ 拒绝，不把原项目的产物落进这个项目。
 */
function resolveRecoverTarget(run: GenerationNodeRunRecord | undefined, project: ProjectExecutionContext): RunProjectTarget | null {
  const recorded = asTrimmedString(run?.projectId)
  if (recorded && recorded !== project.binding.projectId) return null
  return project.binding
}

const activeNodeRecoveries = new Map<string, Promise<void>>()

/**
 * 重新拉取一个超时找回态节点的结果（query，不是 generate → 不铸付费令牌、不弹确认）。
 * 主进程 fetchTaskResult 在内存缓存 miss 时用 {vendor,modelKey,taskKind,taskId,projectId} 无状态重建查询，
 * 故重启 App 后仍可拉回。拉取期间节点显示 running（品牌 logo 转圈），出片回到**任务所属项目**的节点：
 * 用户中途切走项目，结果照样写进原项目（盘上副本），新项目零副作用。
 * 同项目同节点的并发找回（如打开项目自动后台续查期间用户又点了一次「重新拉取」）共用同一轮单飞查询。
 */
export async function recoverNodeResult(
  nodeId: string,
  project: ProjectExecutionContext,
  options?: { pollIntervalMs?: number; transient?: boolean },
): Promise<void> {
  const id = String(nodeId || '').trim()
  if (!id) return
  const lockKey = `${project.binding.projectId}:${id}`
  const existing = activeNodeRecoveries.get(lockKey)
  if (existing) return existing
  const task = performRecoverNodeResult(id, project, options)
  activeNodeRecoveries.set(lockKey, task)
  try {
    await task
  } finally {
    if (activeNodeRecoveries.get(lockKey) === task) activeNodeRecoveries.delete(lockKey)
  }
}

async function performRecoverNodeResult(
  id: string,
  project: ProjectExecutionContext,
  options?: { pollIntervalMs?: number; transient?: boolean },
): Promise<void> {
  const store = useGenerationCanvasStore.getState()
  // 制作派出去、已经生成、只差取回的镜（#975 V-975）：重新取回归 Run（job.retry_retrieval），不走画布自己的任务查询。
  const productionRunId = productionRunIdOf(store.nodes.find((candidate) => candidate.id === id) ?? { meta: undefined })
  if (productionRunId) {
    if (options?.transient) {
      const owned = await productionRunApi.read(project.binding.projectId, productionRunId).catch(() => null)
      if (owned && deriveProductionShotState(owned, productionShotIdForNode(owned, id))?.phase === 'unretrieved') return
    } else {
      try {
        if (await retryProductionRetrievalForNode(project.binding.projectId, productionRunId, id, productionRunApi)) return
      } catch (error) {
        store.applyRunOutcome(id, {
          kind: 'status',
          status: 'recoverable',
          error: error instanceof Error ? error.message : String(error),
        })
        return
      }
    }
  }
  const payload = buildRecoverPayload(id)
  if (!payload) {
    store.setNodeStatus(id, 'error', i18n.t('generationCommon.recoverable.missingTask'))
    return
  }
  const target = resolveRecoverTarget(payload.run, project)
  if (!target) {
    store.setNodeStatus(id, 'error', i18n.t('generationCommon.recoverable.otherProjectTask'))
    return
  }

  const node = store.nodes.find((candidate) => candidate.id === id)
  if (!node) return
  // 翻到 running：复用现有 run 记录，仅作为内存瞬态显示「正在拉取结果」（品牌 logo 转圈），未达真实终态前绝不标脏或写事件（#1713）。
  const runId = node.runs?.[0]?.id
  const releaseActiveRun = runId ? trackActiveCanvasRun(runId) : undefined
  try {
    store.applyRunOutcome(id, { kind: 'status', runId, status: 'running', transient: true })
    store.applyRunOutcome(id, {
      kind: 'progress',
      runId,
      transient: true,
      progress: {
        runId,
        heartbeat: { phase: 'still-generating', message: i18n.t('generationCommon.recoverable.retrievingResult') },
        ...(payload.taskId ? { taskId: payload.taskId } : {}),
        // 重新取回的是本机任务：这次取回照样能按任务号停（和第一次发出去时同一条路）；别的供应商没有能停上游的路。
        ...(payload.taskId && isLocalTaskJobId(payload.taskId) ? { cancel: { via: 'local-job' as const, jobId: payload.taskId } } : {}),
      },
    })

    const startedAt = Date.now()
    const deadline = startedAt + RECOVER_POLL_TIMEOUT_MS
    const pollIntervalMs = options?.pollIntervalMs ?? RECOVER_POLL_INTERVAL_MS
    let current: TaskResultDto
    try {
      while (true) {
        if (Date.now() >= deadline) {
          // 仍没出来 → 退回可找回态，按钮重现，稍后可再拉。
          await deliverRunOutcome(target, id, {
            kind: 'status',
            runId,
            status: 'recoverable',
            error: tagNomiError('retrieval-timeout', i18n.t('generationCommon.recoverable.stillUpstream')),
            ...(options?.transient ? { transient: true } : {}),
          })
          return
        }
        // 找回的这次查询里可能就包着整段下载（主进程查到成片就地落盘，且不为找回广播「开始落地」），
        // 所以按一次媒体传输那一档给时限；到点抛错，由下面的 catch 落回「可找回」，按钮重现。
        // 单镜 Run 路交出去的这一次：经它的 Run 查（主进程记下这一次查询，出片就记进 Run）；旧运行记录没有 Run，照旧路查。
        const query = async () => {
          const viaRun = runId
            ? await pollCanvasShotRun({
                projectId: target.projectId,
                runRecordId: runId,
                ...(options?.transient ? { transient: true } : {}),
              })
            : null
          if (viaRun) return { vendor: payload.vendor, result: viaRun }
          if (!payload.taskId) throw new Error(i18n.t('generationCommon.recoverable.missingTask'))
          if (Date.now() >= deadline) return null
          return fetchWorkbenchTaskResultByVendor({
            taskId: payload.taskId,
            vendor: payload.vendor,
            taskKind: payload.taskKind,
            prompt: payload.prompt || null,
            modelKey: payload.modelKey || null,
            projectId: target.projectId,
            ...(payload.archetype ? { archetype: payload.archetype } : {}),
          })
        }
        const response = await awaitMediaTransfer(query(), (waitedMs) => new Error(describePhaseSilence('still-generating', waitedMs)))
        if (!response) continue
        current = response.result
        if (isTerminalTaskStatus(current.status)) break
        if (options?.transient && !isProjectExecutionContextCurrent(project)) {
          return
        }
        // 进度只给前台看：原项目不在画布上时不写（那是别的项目的 store），也不为一句进度去写盘。
        if (isTargetLoaded(target)) {
          const percent = typeof current.progressPercent === 'number' && Number.isFinite(current.progressPercent)
            ? current.progressPercent
            : undefined
          const phase = percent !== undefined ? 'generating' : 'still-generating'
          const taskId = payload.taskId || current.id
          // 心跳和上游报的百分比各走各的栏：回包没带百分比的那一圈不会抹掉上一圈报过的数。
          await deliverRunOutcome(target, id, { kind: 'progress', runId, transient: true, progress: {
            runId, taskId, heartbeat: { phase, message: narrateProgress(phase, { elapsedMs: Date.now() - startedAt }) },
          } })
          if (percent !== undefined) {
            await deliverRunOutcome(target, id, { kind: 'progress', runId, transient: true, progress: { runId, taskId, report: { percent } } })
          }
        }
        const remaining = deadline - Date.now()
        if (remaining > 0) await delay(Math.min(pollIntervalMs, remaining))
        if (options?.transient && !isProjectExecutionContextCurrent(project)) {
          return
        }
      }
    } catch (error) {
      // 网络/查询本身报错 → 退回可找回态（不是真失败），让用户能再点。
      // 走 describeOpaqueFailure 而不是自己写一句「拉取结果失败」：这条路径正是出站被拦最常落地的地方，
      // 而那条错误的价值全在它的机器码和「钱没丢、去确认代理」那句人话上——一句同义反复会把它盖掉。
      await deliverRunOutcome(target, id, {
        kind: 'status',
        runId,
        status: 'recoverable',
        error: describeOpaqueFailure(error),
        ...(options?.transient ? { transient: true } : {}),
      })
      return
    }

    if (current) await landRetrievedResult(target, node, runId, current, Boolean(options?.transient))
  } finally {
    releaseActiveRun?.()
  }
}

const MAX_AUTO_RESUME_CONCURRENCY = 4

/**
 * 打开项目后对所有具备有效远端任务句柄的 `recoverable` 节点自动后台非阻塞续查收尾：
 * 严守只读查询通道（不铸令牌、不重交请求、不重传参考图），且未达真实终态前纯内存运行、零磁盘写入（#1713），
 * 显式跳过 `submission-unknown`（`needs_reconcile`）节点。
 */
export async function resumeRecoverableProjectTasks(
  project: ProjectExecutionContext,
  options?: {
    pollIntervalMs?: number
    concurrency?: number
    openRuns?: ReadonlyArray<Pick<CanvasAdmission, 'nodeId' | 'reason' | 'hasTaskId'>>
  },
): Promise<void> {
  if (!isProjectExecutionContextCurrent(project)) return
  const reconcileNodes = new Set(
    (options?.openRuns ?? []).filter((entry) => entry.reason === 'needs_reconcile').map((entry) => entry.nodeId),
  )
  const openTaskNodes = new Set(
    (options?.openRuns ?? []).filter((entry) => entry.reason === 'in_flight' && entry.hasTaskId).map((entry) => entry.nodeId),
  )
  const candidates = useGenerationCanvasStore.getState().nodes.filter((node) => {
    if (isNodeSubmitInFlight(node.id) || reconcileNodes.has(node.id)) return false
    const latestRun = node.runs?.[0]
    if (!hasRecoveryCard(node)) return false
    if (`${node.error || ''} ${latestRun?.error || ''}`.includes('submission-unknown')) return false
    return Boolean(recoveryTaskId(node) || openTaskNodes.has(node.id))
  })
  if (candidates.length === 0) return
  const workerCount = Math.max(1, Math.min(options?.concurrency ?? MAX_AUTO_RESUME_CONCURRENCY, candidates.length))
  const recoverOpts = {
    ...(options?.pollIntervalMs ? { pollIntervalMs: options.pollIntervalMs } : {}),
    transient: true as const,
  }
  let nextIndex = 0
  await Promise.allSettled(
    Array.from({ length: workerCount }, async () => {
      while (nextIndex < candidates.length) {
        const node = candidates[nextIndex++]!
        if (!isProjectExecutionContextCurrent(project)) return
        await recoverNodeResult(node.id, project, recoverOpts)
      }
    }),
  )
}

/**
 * 查到终态的那一份结果落回它自己那一条运行记录（「重新取回」与观察者收尾后的摇铃共用这一段）：
 * 出片规范化、落地进任务所属项目、按号投；失败按取回阶段码落可找回或失败。
 */
async function landRetrievedResult(
  target: RunProjectTarget,
  node: GenerationCanvasNode,
  runId: string | undefined,
  current: TaskResultDto,
  transientOnNonTerminal = false,
): Promise<void> {
  const id = node.id
  try {
    let mediaDimensions: MediaDimensions | undefined
    const onMediaDimensions = (dimensions: MediaDimensions) => { mediaDimensions = dimensions }
    // 结构闸（找回路径）：找回本身就发生在 CDN 快过期的时刻，此处尤其要把临时 URL 落地——落进任务所属项目（每张都落）；
    // 图层分离那一笔收成一张白板。与生成那条路同一个函数。
    const localized = await landTaskResults(current, node, target, onMediaDimensions)
    // 一次运行取回几张就落几张，每张都按这次的运行记录号投（与生成那条路同一个合并规则）。
    let landedInOpenProject = false
    for (const result of localized) {
      landedInOpenProject = await deliverRunOutcome(target, id, { kind: 'result', runId, result, ...(mediaDimensions ? { mediaDimensions } : {}) })
    }
    if (landedInOpenProject) await persistActiveWorkbenchProjectNow().catch((error) => logRendererWarn('recovered-result-persist-failed', { nodeId: id }, error))
  } catch (error) {
    // 终态是 failed（normalizeCatalogTaskResults 对 failed 抛错）→ 这才是真失败，落 error 桶。
    // 「结果取回」族（上游说成了却没地址等，带 retrieval-* 码）不是失败：留在可找回（#1213 原则 1）。
    const message = describeOpaqueFailure(error)
    const status = isRetrievalStageCode(matchNomiErrorCode(message)) ? 'recoverable' : 'error'
    const settlement = status === 'error' ? readTaskSettlementErrorMeta(error) : {}
    const transient = transientOnNonTerminal && status === 'recoverable'
    const landed = await deliverRunOutcome(target, id, {
      kind: 'status',
      runId,
      status,
      error: message,
      ...(transient ? { transient: true } : {}),
      ...settlement,
    })
    if (landed && !transient) await persistActiveWorkbenchProjectNow().catch((error) => logRendererWarn('recovered-error-persist-failed', { nodeId: id }, error))
  }
}

/**
 * 交给主进程观察者的那一笔收尾了（主进程摇 `canvas.run-settled`）：按这一次自己的运行记录号取回，进这一镜的同一本账——
 * 原项目在前台写画布，不在前台写它的盘上副本；比它新的那次已成功就只进版本历史（nodeRunOutcome 判，这里不判）。
 * 主进程照 Run 账本回话，不联网不花钱。这一条已经成功（渲染层自己等到过）或节点 / 记录已不在：什么都不做。
 */
function findReachableDeletedNode(target: RunProjectTarget, nodeId: string): GenerationCanvasNode | undefined {
  if (!isTargetLoaded(target)) return undefined
  for (const frame of readReachableUndoNodes()) {
    const found = frame.nodes.find((candidate) => candidate.id === nodeId)
    if (found) return found
  }
  return undefined
}

export async function landObservedCanvasRun(notice: CanvasShotSettledNotice): Promise<void> {
  const target: RunProjectTarget = { projectId: notice.projectId, immutableProjectUuid: notice.immutableProjectUuid, projectGeneration: notice.projectGeneration }
  const node = (await readRunGraph(target))?.nodes.find((candidate) => candidate.id === notice.nodeId)
    ?? findReachableDeletedNode(target, notice.nodeId)
  const record = node?.runs?.find((run) => run.id === notice.runRecordId)
  const { runRecordId, stalledAt } = notice
  if (!node || (!record && !stalledAt) || record?.status === 'success') return
  if (stalledAt && record?.status === 'error' && !record.taskId && matchNomiErrorCode(record.error ?? '') === 'custom-script-stalled') return
  const current = await pollCanvasShotRun({ projectId: target.projectId, runRecordId })
  if (!current) return
  if (stalledAt && current.status === 'failed' && current.error && matchNomiErrorCode(current.error) === 'custom-script-stalled') {
    const landed = await deliverRunOutcome(target, node.id, {
      kind: 'host-open-run', reason: 'script_stalled', error: current.error,
      runId: runRecordId, projectId: target.projectId, startedAt: stalledAt,
    })
    if (landed) await persistActiveWorkbenchProjectNow()
    return
  }
  if (!record) return
  // 又被放回查询了（不该发生：只在有结局时才摇）：交回观察者，它收尾时会再摇。
  if (!isTerminalTaskStatus(current.status)) return releaseCanvasShotRun({ projectId: target.projectId, runRecordId: record.id })
  await landRetrievedResult(target, node, record.id, current)
}

/**
 * 回到可找回面板：画布任务（不是制作 Run）在错误卡上显示「已提交、没取回」那一类时，主按钮「去重新取回」走这里。
 * 只有节点记着这次运行的 taskId 才回得去（免费续查靠它无状态重建查询）；没有就返回 false，调用方退回原动作。
 * 翻的是这次运行的记录（失败 → 可找回），显示从记录算：重启后的自动续查按号写「正在拉取」时，卡片不会翻回旧红卡。
 * 错误原话留着：可找回面板照样给出服务商原话 / 技术详情。
 */
export function reopenRecoverableNode(nodeId: string): boolean {
  const id = String(nodeId || '').trim()
  const store = useGenerationCanvasStore.getState()
  const run = store.nodes.find((item) => item.id === id)?.runs?.[0]
  if (!run || !String(run.taskId || '').trim()) return false
  store.applyRunOutcome(id, { kind: 'retrieval-reopened', runId: run.id })
  return true
}

/** 放弃找回：用户明确把这个超时节点标为失败（进红色错误桶，可重试生成）。 */
export function dismissRecoverableNode(nodeId: string): void {
  const id = String(nodeId || '').trim()
  if (!id) return
  const store = useGenerationCanvasStore.getState()
  const node = store.nodes.find((item) => item.id === id)
  if (!node || !hasRecoveryCard(node)) return
  const run = node.runs?.[0]
  const taskId = recoveryTaskId(node)
  if (run && taskId) withProjectAction((project) => {
    const target = resolveRecoverTarget(run, project)
    if (!target) return
    void releaseCanvasShotRun({ projectId: target.projectId, runRecordId: run.id, dismiss: { nodeId: id, taskId } })
      .catch((error) => logRendererWarn('dismiss-recovery-failed', { nodeId: id }, error))
  })
  store.setNodeStatus(id, 'error', i18n.t('generationCommon.recoverable.markedFailed'))
}
