/**
 * ProductionRun 对外投影层。从 productionRunService.ts 抽出（R9 巨壳拆分）。
 *
 * 这里只做「把内部 Run/事件/产物折算成可安全外发的形状」：剥掉 planHash、contract 等
 * 内部字段，套上 sanitizer，补上深链。服务编排与命令处理仍住 productionRunService.ts。
 * 投影类型是公共 API（productionRunArtifactOperations.ts 与 src/desktop/productionRunBridgeTypes.ts
 * 都依赖它），因此仍从 productionRunService.ts 再导出，调用方 import 路径不变。
 */
import { buildProductionDeepLink } from './productionDeepLink'
import { creatorSummary, safeProductionContract, safeShotId } from './productionRunProjectionSanitizer'
import { sanitizeCapabilityErrorText } from '../shared/agentCapabilities/capabilityErrorProjection'
import { trustLevelOf } from './productionRunTypes'
import { runStopReason } from '../shared/productionRunStop'
import { shotLandingFacts, shotStopFacts } from './shotLandingAdmission'
import { createArtifactProjection, type ArtifactProjection } from './artifactProjection'
import { metadataProjection } from './productionRunArtifactHelpers'
import { nodesOnTimeline } from './nodesOnTimeline'
import type { ProductionRun, RunEvent } from './productionRunTypes'
import {
  knownRunBudget,
  projectHandedOverBatchProgress,
  type HandedOverBatchProgress,
  type KnownRunBudget,
} from '../shared/productionGenerationPresentation'

export { knownRunBudget, type HandedOverBatchProgress, type KnownRunBudget }

type SafeProductionGate = Omit<ProductionRun['gates'][number], 'planHash' | 'contract'> & {
  contract?: ReturnType<typeof safeProductionContract>
}
type SafeProductionJob = Pick<ProductionRun['jobs'][number], 'jobId' | 'stageId' | 'status' | 'attempt' | 'provider' | 'model' | 'nodeId' | 'parentJobId' | 'retryCount' | 'retryReason' | 'progressPercent' | 'lastPollAt' | 'lastVendorStateChangeAt' | 'createdAt' | 'updatedAt' | 'errorCode'>
  // metadata 只投影 shotId 这一格，故显式写死形状——不 Pick 整个 metadata：那是 Record<string, unknown> 袋子
  // （还装着 ffDesc/dialogue/retryDirective 等未脱敏长文本），类型上承诺全量、实际只发一格 = 类型说谎。
  & { metadata?: { shotId: string } }
type LandingRefProjection = { shotId: string; index: number; title?: string }

export type ProductionRunProjection = {
  schemaVersion: number
  runId: string
  projectId: string
  revision: number
  status: ProductionRun['status']
  /** 停着时停下的原因（Run 在停下那一刻记下的事实，经 runStopReason 读）；没停 = null；上一版停下没记 = 'unknown'。 */
  stopReason: ReturnType<typeof runStopReason>
  /** 停在 landing_failed 时：逐镜哪几镜发出了、哪几镜没放到画布上（#1139 B1，按镜头算）。 */
  landing?: { sent: LandingRefProjection[]; notPlaced: LandingRefProjection[]; removed: LandingRefProjection[] }
  /** 用户停下（暂停 / 取消）的这一批：停下时哪几镜已经发出去了（照常生成）、哪几镜被拦下没发（不花钱）。和 landing 同一份逐镜分类。 */
  stopped?: { sent: LandingRefProjection[]; notSent: LandingRefProjection[] }
  stageId: string
  playbook: ProductionRun['playbook']
  origin: ProductionRun['origin']
  /** 只有知道的数（knownRunBudget）；不知道 = null，绝不写成 0。 */
  budget: KnownRunBudget
  planVersion: number
  snapshotCursor: number
  stages: ProductionRun['stages']
  gates: SafeProductionGate[]
  jobs: SafeProductionJob[]
  artifacts: Array<Omit<ArtifactProjection, 'projectId' | 'runId' | 'openInNomi'>>
  /** B3：信任档位（run 级）。老 run 无字段 → 默认 key_confirm。用于合同/状态转述。 */
  trustLevel: import('./productionRunTypes').TrustLevel
  /** 交给画布的批次进度（唯一主人 projectHandedOverBatchProgress 派生；旧制作流程 Run 无此字段）。 */
  batchProgress?: HandedOverBatchProgress
  createdAt: string
  updatedAt: string
  openInNomi: string
}

export type ProductionEventProjection = Pick<RunEvent, 'schemaVersion' | 'eventId' | 'cursor' | 'runId' | 'runRevision' | 'commandId' | 'type' | 'message' | 'emittedAt' | 'stageId' | 'jobId' | 'artifactId' | 'causationId' | 'correlationId' | 'attemptId' | 'providerOccurredAt'>

export type ProductionArtifactProjection = ArtifactProjection

/**
 * Renderer result for the external-agent storyboard materialization seam.
 * The renderer owns the actual Zustand canvas mutation; the service only accepts
 * the small, validated binding receipt needed to attach the production contract.
 */
export type MaterializeStoryboardResult = ProductionRunProjection & {
  materialized: true
  artifactId: string
  artifactVersion: number
  createdNodeIds: string[]
  connectedCount?: number
  /** Stable canvas node bindings copied into production jobs. */
  bindings: Array<{
    nodeId: string
    provider: string
    model: string
    stageId: string
    metadata?: Record<string, unknown>
  }>
}
export function safeRunProjection(
  run: ProductionRun,
  readCanvasRun?: (canvasRunId: string) => ProductionRun | null | undefined,
  readNodesOnTimeline?: (projectId: string) => ReadonlySet<string>,
): Omit<ProductionRunProjection, 'artifacts' | 'openInNomi'> {
  const batchProgress = projectHandedOverBatchProgress({
    plan: run.generationPlan,
    currency: run.budget.currency,
    readCanvasRun,
    nodesOnTimeline: readNodesOnTimeline && (() => readNodesOnTimeline(run.projectId)),
  })
  const activeBatch = batchProgress && batchProgress.state !== 'awaiting_user' && batchProgress.state !== 'not_started'
    ? batchProgress
    : undefined
  const projectedStatus: ProductionRun['status'] = activeBatch
    ? activeBatch.state === 'completed'
      ? 'completed'
      : activeBatch.state === 'running'
        ? 'running'
        : activeBatch.state === 'needs_attention'
          ? 'needs_attention'
          : run.status
    : run.status
  const projectedBudget: KnownRunBudget = activeBatch
    ? { currency: activeBatch.budget.currency, authorized: activeBatch.budget.authorized, actual: activeBatch.budget.actual }
    : knownRunBudget(run)
  return {
    schemaVersion: run.schemaVersion,
    runId: run.runId,
    projectId: run.projectId,
    revision: run.revision,
    status: projectedStatus,
    stopReason: runStopReason(run),
    ...(runStopReason(run) === 'landing_failed' ? { landing: landingProjection(run) } : {}),
    ...(userStopped(run) ? { stopped: stopProjection(run) } : {}),
    stageId: run.stageId,
    playbook: { name: run.playbook.name, version: run.playbook.version },
    origin: { host: run.origin.host, ...(run.origin.actorId ? { actorId: run.origin.actorId } : {}) },
    budget: projectedBudget,
    planVersion: run.planVersion,
    snapshotCursor: run.snapshotCursor,
    // B3：run 级信任档位（老 run 无字段 → 默认 key_confirm）。合同/状态转述据此显示打扰程度。
    trustLevel: trustLevelOf(run.policy),
    stages: run.stages.map((stage) => ({
      stageId: stage.stageId, title: creatorSummary(stage.title),
      status: activeBatch && stage.stageId === 'generate'
        ? (activeBatch.state === 'completed' ? 'completed' : activeBatch.state === 'needs_attention' ? 'needs_attention' : 'running')
        : stage.status,
      order: stage.order,
      ...(stage.startedAt ? { startedAt: stage.startedAt } : {}),
      ...(stage.completedAt ? { completedAt: stage.completedAt } : {}),
      // W1.5：审片状态摘要透出（仅 qa 阶段有，系统消息脱敏）。
      ...(stage.qaSummary ? { qaSummary: sanitizeCapabilityErrorText(stage.qaSummary, 500) } : {}),
      ...(stage.qaReport ? { qaReport: stage.qaReport } : {}),
    })),
    gates: run.gates.map((gate) => ({
      gateId: gate.gateId, scope: gate.scope, status: gate.status, title: creatorSummary(gate.title), summary: creatorSummary(gate.summary),
      jobIds: [...gate.jobIds],
      createdAt: gate.createdAt, expiresAt: gate.expiresAt, ...(gate.decidedAt ? { decidedAt: gate.decidedAt } : {}),
      ...(gate.contract ? { contract: safeProductionContract(gate.contract) } : {}),
      // B1：方向候选透出（作者文本限长）；决议后回填的 choiceKey 供转述/审计。
      ...(gate.directionCandidates ? { directionCandidates: gate.directionCandidates.map((candidate) => ({ key: candidate.key, title: creatorSummary(candidate.title), oneLiner: creatorSummary(candidate.oneLiner) })) } : {}),
      ...(gate.decidedChoiceKey ? { decidedChoiceKey: gate.decidedChoiceKey } : {}),
    })),
    jobs: run.jobs.map((job) => {
      // 多镜批次里 job↔镜头的对应关系（agent 建批时自己传的 shotId）。没有它，读回来的 jobs 只能按 status
      // 计数、认不出哪个 job 是哪一镜——返工/对账全瞎。老 run / 单镜链无此字段 → 不发（等价「默认镜」）。
      const shotId = safeShotId(job.metadata?.shotId)
      return {
        jobId: job.jobId, stageId: job.stageId, status: job.status, attempt: job.attempt,
        provider: job.provider, model: job.model, ...(job.nodeId ? { nodeId: job.nodeId } : {}),
        ...(shotId ? { metadata: { shotId } } : {}),
        ...(job.parentJobId ? { parentJobId: job.parentJobId } : {}),
        ...(job.retryCount !== undefined ? { retryCount: job.retryCount } : {}),
        ...(job.retryReason ? { retryReason: sanitizeCapabilityErrorText(job.retryReason, 500) } : {}),
        ...(job.progressPercent !== undefined ? { progressPercent: job.progressPercent } : {}),
        ...(job.providerStatus ? { providerStatus: sanitizeCapabilityErrorText(job.providerStatus, 500) } : {}),
        ...(job.lastPollAt ? { lastPollAt: job.lastPollAt } : {}),
        ...(job.lastVendorStateChangeAt ? { lastVendorStateChangeAt: job.lastVendorStateChangeAt } : {}),
        ...(job.errorCode ? { errorCode: job.errorCode } : {}),
        createdAt: job.createdAt, updatedAt: job.updatedAt,
      }
    }),
    ...(batchProgress ? { batchProgress } : {}),
    createdAt: run.createdAt,
    updatedAt: run.updatedAt,
  }
}

export function runProjection(
  run: ProductionRun,
  projectRootResolver: (projectId: string) => string | null,
  previewSecret: string,
  readRun?: (projectId: string, runId: string) => ProductionRun | null,
): ProductionRunProjection {
  const readCanvasRun = readRun
    ? (canvasRunId: string) => {
        try { return readRun(run.projectId, canvasRunId) } catch { return null }
      }
    : undefined
  const safeRun = safeRunProjection(run, readCanvasRun, nodesOnTimeline)
  const artifactSources: Array<{ ownerRun: ProductionRun; artifact: ProductionRun['artifacts'][number] }> =
    run.artifacts.length > 0 || !safeRun.batchProgress || !readCanvasRun
      ? run.artifacts.map((artifact) => ({ ownerRun: run, artifact }))
      : safeRun.batchProgress.completedShots.flatMap((shot) => {
          const child = shot.canvasRunId ? readCanvasRun(shot.canvasRunId) : null
          return child ? child.artifacts.map((artifact) => ({ ownerRun: child, artifact })) : []
        })
  return {
    ...safeRun,
    artifacts: artifactSources.map(({ ownerRun, artifact }) => {
      const root = projectRootResolver(ownerRun.projectId)
      if (root && (artifact.projectRelativePath || artifact.thumbnailRelativePath)) {
        try {
          const projected = createArtifactProjection({ projectRoot: root, run: ownerRun, artifact, secret: previewSecret })
          const { runId: _runId, projectId: _projectId, openInNomi: _openInNomi, ...safeArtifact } = projected
          return safeArtifact
        } catch {
          // Missing or changed files must not hide the Run itself; expose metadata without a preview.
        }
      }
      const { runId: _runId, projectId: _projectId, openInNomi: _openInNomi, ...safeArtifact } = metadataProjection(ownerRun, artifact)
      return safeArtifact
    }),
    openInNomi: buildProductionDeepLink(run.projectId, run.runId),
  }
}

export function eventProjection(event: RunEvent): ProductionEventProjection {
  return {
    schemaVersion: event.schemaVersion,
    eventId: event.eventId,
    cursor: event.cursor,
    runId: event.runId,
    runRevision: event.runRevision,
    commandId: event.commandId,
    type: event.type,
    message: sanitizeCapabilityErrorText(event.message, 500),
    emittedAt: event.emittedAt,
    ...(event.stageId ? { stageId: event.stageId } : {}),
    ...(event.jobId ? { jobId: event.jobId } : {}),
    ...(event.artifactId ? { artifactId: event.artifactId } : {}),
    ...(event.causationId ? { causationId: event.causationId } : {}),
    ...(event.correlationId ? { correlationId: event.correlationId } : {}),
    ...(event.attemptId ? { attemptId: event.attemptId } : {}),
    ...(event.providerOccurredAt ? { providerOccurredAt: event.providerOccurredAt } : {}),
  }
}

const safeLandingRef = (ref: { shotId: string; index: number; title?: string }): LandingRefProjection =>
  ({ shotId: safeShotId(ref.shotId) ?? '', index: ref.index, ...(ref.title ? { title: creatorSummary(ref.title) } : {}) })

function landingProjection(run: ProductionRun): { sent: LandingRefProjection[]; notPlaced: LandingRefProjection[]; removed: LandingRefProjection[] } {
  const facts = shotLandingFacts(run)
  return { sent: facts.sent.map(safeLandingRef), notPlaced: facts.notPlaced.map(safeLandingRef), removed: facts.removed.map(safeLandingRef) }
}

/** 用户自己停下的一批生成（暂停 / 取消，不含失败、重启、落地失败那几种停）。 */
function userStopped(run: ProductionRun): boolean {
  const reason = runStopReason(run)
  return Boolean(run.generationPlan) && (reason === 'user_paused' || reason === 'user_cancelled')
}

function stopProjection(run: ProductionRun): { sent: LandingRefProjection[]; notSent: LandingRefProjection[] } {
  const facts = shotStopFacts(run)
  return { sent: facts.sent.map(safeLandingRef), notSent: facts.notSent.map(safeLandingRef) }
}
