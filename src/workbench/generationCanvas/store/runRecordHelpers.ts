// 节点运行记录/进度的纯计算 helper。从 generationCanvasStore.ts 抽出。
import type {
  GenerationNodeProgress,
  GenerationProgressHeartbeat,
  GenerationProgressReport,
  GenerationNodeResult,
  GenerationNodeRunRecord,
  GenerationNodeRunStatus,
  GenerationNodeStatus,
  GenerationNodeTaskKind,
} from '../model/generationCanvasTypes'

// 只看卡或记录自己的状态。recoverable 还能取回，但已经不在跑。调度队列是否结算由队列自己判。
type GenerationStatus = GenerationNodeStatus | GenerationNodeRunStatus
const LIVE_STATUSES: readonly GenerationStatus[] = ['queued', 'running']

export function isLiveGenerationStatus(status: GenerationStatus | undefined): boolean {
  return status !== undefined && LIVE_STATUSES.includes(status)
}

export function isLiveRun(run: GenerationNodeRunRecord | undefined): boolean {
  return isLiveGenerationStatus(run?.status)
}

/** 界面是否显示生成中。排队还没写进卡片，队列值由调用处订阅或从当前快照传入。 */
export function isNodeGenerating(status: GenerationNodeStatus | undefined, queued: boolean): boolean {
  return queued || isLiveGenerationStatus(status)
}

/** cancel 给 null = 收回这次运行的停的路（开始落地之后停不了了）；不带 = 不动。 */
type ProgressIdentity = Pick<GenerationNodeProgress, 'runId' | 'taskId' | 'taskKind' | 'draftTaskId' | 'editedFrom'> & {
  cancel?: GenerationNodeProgress['cancel'] | null
  updatedAt?: number
}
/** 运行器（含轮询）的一报：只能写心跳那一栏。类型上没有 percent、没有供应商阶段。 */
type HeartbeatProgressInput = ProgressIdentity & { heartbeat: Omit<GenerationProgressHeartbeat, 'updatedAt'>; report?: never }
/** 干活一方（供应商通道 / 本机处理）的一报：只能写报数那一栏。 */
type ReportProgressInput = ProgressIdentity & { report: Omit<GenerationProgressReport, 'updatedAt'>; heartbeat?: never }
/** 只带身份的一报（拿到任务号 / 声明取消路径），两栏都不碰。 */
type IdentityProgressInput = ProgressIdentity & { heartbeat?: never; report?: never }
export type NodeProgressInput = HeartbeatProgressInput | ReportProgressInput | IdentityProgressInput

export type NodeRunRecordInput = Omit<GenerationNodeRunRecord, 'id' | 'startedAt' | 'updatedAt'> & {
  id?: string
  startedAt?: number
  updatedAt?: number
}

export type NodeRunRecordPatch = Partial<Omit<GenerationNodeRunRecord, 'id' | 'startedAt'>> & {
  updatedAt?: number
}

export function getResultTaskKind(result: GenerationNodeResult): GenerationNodeTaskKind | undefined {
  if (result.taskKind) return result.taskKind
  if (result.type === 'text') return 'text'
  if (result.type === 'image') return 'image'
  if (result.type === 'video') return 'video'
  return undefined
}

function validPercent(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 100 ? value : undefined
}

function compact<T extends Record<string, unknown>>(value: T): T {
  return Object.fromEntries(Object.entries(value).filter(([, entry]) => entry !== undefined)) as T
}

/**
 * 进度的唯一合并：这一报只替换它自己那一栏（心跳 / 报数），另一栏和身份原样留着。
 * 底只认同一次运行的进度（运行号不同 = 上一次的，整份不要），新一次运行不会继承上一次的百分比。
 */
export function mergeProgress(base: GenerationNodeProgress | undefined, input: NodeProgressInput, fallbackRunId?: string): GenerationNodeProgress {
  const runId = input.runId ?? fallbackRunId ?? base?.runId
  const prev = base && base.runId === runId ? base : undefined
  const updatedAt = input.updatedAt ?? Date.now()
  const report = input.report ? compact({ ...input.report, percent: validPercent(input.report.percent), updatedAt }) : prev?.report
  return compact({
    runId,
    taskId: input.taskId ?? prev?.taskId,
    taskKind: input.taskKind ?? prev?.taskKind,
    draftTaskId: input.draftTaskId ?? prev?.draftTaskId,
    editedFrom: input.editedFrom ?? prev?.editedFrom,
    cancel: input.cancel === null ? undefined : input.cancel ?? prev?.cancel,
    heartbeat: input.heartbeat ? compact({ ...input.heartbeat, updatedAt }) : prev?.heartbeat,
    report,
    updatedAt,
  })
}

export function getRunDurationSeconds(run: Pick<GenerationNodeRunRecord, 'startedAt' | 'completedAt' | 'durationSeconds'>): number | undefined {
  if (typeof run.durationSeconds === 'number') return run.durationSeconds
  if (typeof run.completedAt !== 'number') return undefined
  return Math.max(0, (run.completedAt - run.startedAt) / 1000)
}

export function mergeRunRecord(
  run: GenerationNodeRunRecord,
  patch: NodeRunRecordPatch,
  now = Date.now(),
): GenerationNodeRunRecord {
  const isTerminalStatus = patch.status === 'success' || patch.status === 'error' || patch.status === 'cancelled'
  const completedAt = patch.completedAt ?? (isTerminalStatus ? now : run.completedAt)
  const nextRun = {
    ...run,
    ...patch,
    updatedAt: patch.updatedAt ?? now,
    completedAt,
    progress: isTerminalStatus && !patch.progress ? undefined : patch.progress ?? run.progress,
  }
  return {
    ...nextRun,
    durationSeconds: getRunDurationSeconds(nextRun),
  }
}
