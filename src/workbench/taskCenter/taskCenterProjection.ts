/**
 * 任务面板的分组——**唯一**一份，顺序即面板从上到下的顺序（样张
 * docs/design/mockups/2026-09-25-agent-panel-tidy/ D1-A 拍板：要你动手的排最上面，打开面板第一眼就是它）。
 *
 * - attention：卡在用户这儿——等确认 / 等处理 / 等重新拉取。它没结束，所以不进「已完成」；
 * - running：Nomi 这边还在推进（在跑、在轮询、在收尾），用户不用做什么；
 * - queued：已排队、还没提交；
 * - done：真正结束了（成功、失败、已取消）。
 *
 * 每种任务各有一个映射把自己的状态机投到这里（生成：taskCenterEntries；制作：productionRunView；
 * 导出：exportJobTaskCenter），组件只按 `group` 摆放，不自己判状态。分组名也只有 `taskCenter.groups.*`
 * 一套文案：区段标题和制作卡上的状态签用的是同一个词，结构上说不出两种话。
 */
import type { GenerationCanvasNode } from '../generationCanvas/model/generationCanvasTypes'
import type { RegionEditRequest } from '../generationCanvas/regionEdit/regionEdit'
import type { SampleExpiry, SampleFinalRequest } from '../generationCanvas/model/sampleFacts'

export const TASK_CENTER_GROUPS = ['attention', 'running', 'queued', 'done'] as const
export type TaskCenterGroup = typeof TASK_CENTER_GROUPS[number]
export type TaskCenterOutcome = 'success' | 'error' | 'cancelled'
export type TaskCancelKind = 'free' | 'interrupt' | 'none'

export type TaskCenterHistoryAttempt = {
  id: string
  /** 本机拦截保留记录，不占生成序号。 */
  attemptIndex?: number
  outcome: TaskCenterOutcome
  phaseText: string
  settledCredits?: number
  timestamp?: number
  /** 仅仍有效的历史出高清失败保留可直点再出高清；已被覆盖的普通历史失败为 null。 */
  action: GenerationTaskCenterProjection['action']
}

type TaskCenterProjectionBase = {
  id: string
  title: string
  group: TaskCenterGroup
  outcome?: TaskCenterOutcome
  recoverable: boolean
  /** 历史/已被后续成功覆盖的只读失败记录：留在已完成账本里供查账，不点亮顶栏红警、不计入当前待处理失败数。 */
  historical?: boolean
  percent?: number
  phaseText?: string
  elapsedMs?: number
  cancel: TaskCancelKind
  error?: string
}

export type GenerationTaskCenterProjection = TaskCenterProjectionBase & {
  kind: 'generation'
  batchId: string
  /** 是否属于多镜批量任务（batch.total >= 2）；单发与磁盘单条归入「单独生成」。 */
  isBatchMember?: boolean
  batchTotal?: number
  nodeId: string
  mediaKind?: GenerationCanvasNode['kind']
  /** 44×32 缩略图地址（优先 result.thumbnailUrl，图片回退 result.url）。 */
  thumbnailUrl?: string
  /** 显示用模型名（已过展示词表翻译）。 */
  modelName?: string
  /** 该笔生成最近时间戳（用于相对时间右对齐展示）。 */
  timestamp?: number
  waveIndex: number
  settledCredits?: number
  sampleExpiry?: SampleExpiry | null
  /** 批准（或出图）之后节点提示词被改过，这次用的是改之前的词。 */
  promptChanged?: boolean
  /** 同镜头更早的尝试记录（折叠在 ▾ 内，主列表一镜一行）。 */
  historyAttempts?: readonly TaskCenterHistoryAttempt[]
  /** 同镜头尝试次数，不计明确在本机被拦下的记录。 */
  attemptCount?: number
  target: { kind: 'canvas_node'; nodeId: string }
  action:
    | { kind: 'cancel_generation_queue'; batchId: string; nodeId: string }
    | { kind: 'interrupt_generation'; nodeId: string }
    /**
     * 付费重跑。`lead`：动作表给这类失败的主动作不是重试（守卫拦下 / 服务商拒绝 / 余额不足）时由它领头，
     * 重试退成行内的「仍要重试」——只长在这个变体上，「有领头却没有重跑入口」写不出来。
     */
    | { kind: 'retry_generation'; nodeId: string; lead?: TaskCenterFailureLead; leadContext?: string }
    /** 再按一次结果不会变的失败：只给修它的动作（`lead`），不给重跑。 */
    | { kind: 'fix_failure'; nodeId: string; lead: TaskCenterFailureLead; leadContext?: string; batchRetry?: true }
    /** 出高清 / 改一块没成：再发同一份（只带样片号和清晰度 / 那一刻冻住的圈和那句话），不是照节点设置重新生成；「全部重试」里也按它走。 */
    | { kind: 'retry_one_off'; nodeId: string; run: OneOffRunRequest }
    /** 已完成且未过期的样片：行内直接给「出高清」按钮（与 NodeSampleRow 同源走 confirmAndRunNode）。 */
    | { kind: 'make_sample_hd'; nodeId: string; sampleFinal: SampleFinalRequest }
    /** 等待超时（上游可能已出片）：查询、不是重新生成——不铸付费令牌、不弹确认。 */
    | { kind: 'recover_generation'; nodeId: string }
    | null
}

/** 任务中心接得上的失败领头动作：换个模型（定位到节点并打开模型下拉）、去充值、去模型接入（原地开设置）。 */
export type TaskCenterFailureLead = 'switch-model' | 'open-model-access' | 'top-up' | 'edit-references' | 'open-script'

/** 一次性的跑法要再发的那一份：两种只会有一种。 */
export type OneOffRunRequest = { sampleFinal: SampleFinalRequest } | { regionEdit: RegionEditRequest }

export type ProductionRunTaskCenterProjection = TaskCenterProjectionBase & {
  kind: 'production_run'
  projectId: string
  runId: string
  target: {
    kind: 'production_run'
    projectId: string
    runId: string
  }
  action: null
}

export type ExportJobTaskCenterProjection = TaskCenterProjectionBase & {
  kind: 'export_job'
  checkWarning?: boolean
  jobId: string
  target: {
    kind: 'export_job'
    jobId: string
  }
  action:
    | { kind: 'cancel_export_job'; jobId: string }
    | { kind: 'reveal_export_output'; projectId: string; relativePath: string }
    | { kind: 'return_to_export'; projectId: string }
}

/** MP4 一次可选多个画幅。第一条作业创建前也能查看和取消，不虚构主进程任务号。 */
export type PreviewExportTask = TaskCenterProjectionBase & {
  kind: 'preview_export'
  action: { kind: 'cancel_preview_export'; signal: AbortSignal } | null
}

export type TaskCenterProjection =
  | GenerationTaskCenterProjection
  | ProductionRunTaskCenterProjection
  | ExportJobTaskCenterProjection
  | PreviewExportTask
