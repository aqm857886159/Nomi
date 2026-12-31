/**
 * 读进度的唯一入口：把「运行器心跳」和「干活一方报的数」合成界面要的一份。
 * 进度存成两栏（model/generationCanvasTypes 的 GenerationNodeProgress），读的人不各写一份「谁优先」，都经这里。
 *
 * 谁优先：
 * - 报数（供应商 / 本机处理自己报的阶段、百分比、第几步）在这次运行里一直算数，只有运行器已进入「保存结果」时不再显示——
 *   那时上游已经交了货，再挂着上游最后一个百分比是旧事。
 * - 「超过常规时长仍在生成」只看心跳：它和 ComfyUI 的逐节点百分比可以同时成立。
 * - 文案：报数自带的人话优先，没有（查询回包只带了百分比）就用心跳的「生成中 · 已等 N 秒」。
 * - 报数什么时候清：换一次运行（runRecordHelpers.mergeProgress 按运行号）、运行结束（mergeRunRecord 清进度）。
 *   查询回包某一圈没带进度时保留上一次的数：上游没说变，就不替它说变。
 */
import type { ProgressNarrationContext } from '../../observability/narrate'
import type { GenerationNodeProgress } from './generationCanvasTypes'

export type ProgressView = Readonly<{
  /** 界面按它挑文案和样式：生命周期阶段、供应商阶段（comfyui-*）或本机处理自己的阶段词。 */
  phase?: string
  percent?: number
  message?: string
  narrationContext?: ProgressNarrationContext
  /** 心跳说已超过常规时长（软超时后仍在等）。 */
  late: boolean
  updatedAt: number
}>

/**
 * 供应商忙、还没收下这一次，主进程排着再试：带任务号的「排队中」。
 * 没带任务号的「排队中」是刚点下去那一帧，还没问过供应商，不算。
 */
export function waitsForProvider(carrier: ProgressCarrier, runId?: string): boolean {
  const progress = carrier?.progress
  return progress?.heartbeat?.phase === 'queued' && Boolean(progress.taskId) && (!runId || progress.runId === runId)
}

type ProgressCarrier = { progress?: GenerationNodeProgress | null } | null | undefined

export function progressView(progress: GenerationNodeProgress | null | undefined): ProgressView | undefined {
  if (!progress) return undefined
  const { heartbeat, report } = progress
  const reportLive = report && heartbeat?.phase !== 'finalizing' ? report : undefined
  const narrationContext = heartbeat?.narrationContext || reportLive?.narrationContext
    ? { ...heartbeat?.narrationContext, ...reportLive?.narrationContext }
    : undefined
  return {
    phase: reportLive?.phase ?? heartbeat?.phase ?? report?.phase,
    percent: reportLive?.percent,
    message: reportLive?.message || heartbeat?.message || report?.message,
    narrationContext,
    late: heartbeat?.phase === 'still-generating',
    updatedAt: progress.updatedAt,
  }
}

/** 节点（或运行记录）当下的进度视图：`progressView(x.progress)` 的简写。 */
export function progressViewOf(carrier: ProgressCarrier): ProgressView | undefined {
  return progressView(carrier?.progress)
}
