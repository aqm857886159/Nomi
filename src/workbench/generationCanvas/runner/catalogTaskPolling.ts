// 已提交任务的查结果轮询：间隔分档、429 退避与抖动、软 / 硬超时、查询失败的可找回收口。
// 从 catalogTaskActions 拆出（2026-12-18，按职责：那边管「组请求、发出去」，这里管「发出去之后怎么等」）。
// 每一圈往外报两种进度，各走各的栏（runRecordHelpers.NodeProgressInput）：心跳（还活着、已等多久）与
// 查询回包里供应商报的百分比。两栏互不覆盖，ComfyUI 的 ws 报数也不会被这里的心跳盖掉。
import type { TaskKind, TaskRequestDto, TaskResultDto } from '../../api/taskApi'
import { fetchWorkbenchTaskResultByVendor } from '../../api/taskApi'
import { narrateProgress } from '../../observability/narrate'
import { asTrimmedString, type CatalogTaskRunOptions } from './catalogTaskResolve'
import { LocalTaskCancelledError, isTaskCancelRequested } from './localTaskControl'
import { isComfyuiVendorKey } from '../model/comfyuiVendor'
import { RecoverableTimeoutError, isRecoverableTimeoutError, type RecoverableTimeoutDetail } from './recoverableTimeout'
import { awaitUnlessCancelled, awaitWithinPhase, isGenerationPhaseStalledError, type PhaseWaitGuard } from './generationPhaseDeadline'
import { parseVendorErrorFromMessage } from '../../../../electron/shared/generationFailureWire'
import { isTerminalTaskStatus } from '../../../../electron/shared/taskStatus'

// 任务已提交(付费已发生)后，查结果连续失败多久就放弃轮询、落「可找回」态（不重发，给「重新拉取」入口）。
// 短于此 = 网络抖动，免费重试查询；长于此 = 上游/网络持续不可达，没必要干等到硬超时(视频 20min)空耗。
const POLL_FAILURE_GRACE_MS = 45000

// 本地进程/队列后端：codex(`codex exec $imagegen`,官方 smoke 就 ~75s)、本地 ComfyUI 队列(可达数分钟)——
// 都跑在用户机器上,时延本质是「秒级到分钟级」且方差大,不能和「秒级返回的云图像 API」共用 2min 硬超时:
// 否则本地图还在生成就被判超时落「可找回」,用户体验成「Codex 生图拉取步骤超时」(群反馈 2026-07-30 的根因)。
// 判据用 vendor key(稳定:codex-local/comfyui-local 都是 local:// 或本机 127.0.0.1 后端)。
// ComfyUI 单列走前缀判据:第 2+ 台实例的 key 是 `comfyui-local-{slug}`,放进定值集合只覆盖得了第一台,
// 用户加第二台机器就会被云 API 的 2min 硬超时腰斩。
const SLOW_LOCAL_BACKENDS = new Set(['codex-local', 'antigravity-cli'])

// 轮询按「后端时延」而非「视频 vs 图像」分档:慢道 = 视频 ∪ 本地进程后端。这样本地生图(codex/comfyui)
// 不再被云 API 的 2min 硬超时腰斩,而 codex 进程真跑完(成功/失败)时 query 立即返回终态、循环自然结束,
// 故放宽硬超时纯为「等它跑完」、不会平白多等(查结果免费、不重发、不二次扣费)。
export function isSlowLaneBackend(kind: TaskKind, vendor: string): boolean {
  return kind === 'text_to_video' || kind === 'image_to_video'
    || SLOW_LOCAL_BACKENDS.has(vendor) || isComfyuiVendorKey(vendor)
}

/** 轮询预算(ms):慢道(视频/本地进程后端)5min 软 / 20min 硬;快道云 API 2min 软=硬。 */
export function resolvePollBudget(kind: TaskKind, vendor: string): { softMs: number; hardMs: number } {
  return isSlowLaneBackend(kind, vendor)
    ? { softMs: 300000, hardMs: 1200000 }
    : { softMs: 120000, hardMs: 120000 }
}

/**
 * 轮询**间隔**(ms)：慢道 3s、快道 1.5s。分档判据复用 isSlowLaneBackend，不另立第二套。
 *
 * 3s 不是拍脑袋：厂商文档明写「将任务查询间隔分散到 3 至 5 秒以上，避免所有任务在同一时刻轮询」
 * （2026-07-31 Seedance 2.0 交付文档 §5.1，见 docs/plan/2026-07-31-seedance-api-contract-reconciliation.md）。
 * 只放慢慢道：视频/本地后端本身就是分钟级，1.5s→3s 用户零感知；云图像是秒级返回的，
 * 拉长立刻被察觉成「慢了」。对所有 vendor 生效——礼貌轮询不是给某一家开的小灶。
 *
 * 无头/MCP 那条循环在主进程（electron/capabilityCore/core.ts），跨进程边界 import 不到这里，
 * 那边是**配对常量、改一处必改另一处**（同 vendorFailure 的 MARKER 约定）。
 */
export function resolvePollIntervalMs(kind: TaskKind, vendor: string): number {
  return isSlowLaneBackend(kind, vendor) ? 3000 : 1500
}

/**
 * 抖动幅度 ±30%。批量生成时最多 8 个节点在同一 tick 起跑（runGenerationNodesBatch 的 worker 池），
 * 不抖动它们就**永远同相位**，对上游状态端点是「每个间隔一次 8 连发」的脉冲——正是上面那份文档
 * 点名要避免的模式。抖动把同一批请求摊进整个间隔窗口。
 */
const POLL_JITTER_RATIO = 0.3

/** 连续 429 的退避封顶(ms)。没有封顶的话久限流会把间隔滚到分钟级，白白拖长「出片了但界面没反应」。 */
const POLL_BACKOFF_CAP_MS = 30000

/**
 * 下一次查询前该等多久 = 基准间隔 × 429 连击退避（2^n），再叠 ±30% 抖动，最后封顶。
 *
 * 以前 429 被空 catch 吞掉、下一轮照原节奏再敲——上游说「太频繁」我们还加倍撞，只会撞得更狠。
 * `random` 注入以便直测（默认 Math.random）。
 */
export function nextPollDelayMs(
  baseMs: number,
  rateLimitStreak: number,
  random: () => number = Math.random,
): number {
  const backoffMs = rateLimitStreak > 0 ? baseMs * 2 ** rateLimitStreak : baseMs
  const jitter = 1 + (random() * 2 - 1) * POLL_JITTER_RATIO
  return Math.max(1, Math.min(Math.round(backoffMs * jitter), POLL_BACKOFF_CAP_MS))
}

/**
 * 这次查询失败是不是「被限流」。优先信 structured（VendorRequestError 经 IPC 标记穿透的事实，
 * 429 → category quota），拿不到再退回文案。**只有它才触发退避**：普通网络抖动退避会平白拖慢出片。
 */
export function isRateLimitedPollError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error ?? '')
  const structured = parseVendorErrorFromMessage(message)
  if (structured) return structured.httpStatus === 429 || structured.category === 'quota'
  return /(^|\D)429(\D|$)/.test(message) || /rate limit|too many requests/i.test(message)
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => globalThis.setTimeout(resolve, ms))
}

export async function waitForCatalogTaskResult(
  vendor: string,
  request: TaskRequestDto,
  initialResult: TaskResultDto,
  options: CatalogTaskRunOptions,
  guard: PhaseWaitGuard,
  receipt: RecoverableTimeoutDetail,
  /** 画布运行按运行记录号查（由主进程账本代查）；不传就按供应商直接查。 */
  canvasFetcher?: NonNullable<CatalogTaskRunOptions['fetchTaskResult']>,
): Promise<TaskResultDto> {
  if (isTerminalTaskStatus(initialResult.status)) return initialResult
  // 基准间隔按后端分档（慢道 3s / 快道 1.5s，见 resolvePollIntervalMs）；每轮实际等待还要叠
  // 429 退避与 ±30% 抖动（nextPollDelayMs）。options.pollIntervalMs 覆盖时仍走抖动/退避，
  // 但测试给 1ms 时抖动后仍是 1ms 量级，不影响既有用例。
  const pollIntervalMs = options.pollIntervalMs ?? resolvePollIntervalMs(request.kind, vendor)
  // 软超时：到点不报错，只把文案切成「仍在生成·已超常规时长」，后台继续等（慢道 5min→续拉到 hard）。
  // 硬超时：真停，抛可找回错误（慢道=视频/本地进程后端 20min；快道云 API 2min）。
  // 分档见 resolvePollBudget：按后端时延分,不再把本地生图(codex/comfyui)当快道云 API 腰斩。
  // options.pollTimeoutMs 覆盖时 soft=hard（测试可控）。
  const budget = resolvePollBudget(request.kind, vendor)
  const softTimeoutMs = options.pollTimeoutMs ?? budget.softMs
  const hardTimeoutMs = options.pollTimeoutMs ?? budget.hardMs
  let startedAt = Date.now()
  let deadline = startedAt + hardTimeoutMs
  const fetchResult = options.fetchTaskResult || canvasFetcher || fetchWorkbenchTaskResultByVendor

  // ⚠️ 钱安全铁律：到这里 runTask 已成功、付费已发生(initialResult.id 是真任务)。本轮询【只查不提交】，
  // 且查结果失败【绝不】能冒泡出去——否则会落进外层 runGenerationNode 的重试循环重新 runTask 二次扣费
  // (单确认最多 ×3/节点、批量再乘节点数 = 用户报「平台冒出很多视频、被扣费」的根因)。查结果是免费的：
  // 抖动就免费重试查询；持续失败超 grace(或到硬超时) → 落可找回态(不重发)。recoverable 在外层不触发重试。
  // 落可找回时，最后一次查结果若是失败的，把那次失败原样交出去（它说得出下一步），不一律说「超时」。
  const recoverableTimeout = (lastError?: unknown) => new RecoverableTimeoutError(receipt, { lastError })
  let current = initialResult
  let pollFailureStreakStartedAt: number | null = null
  let lastPollError: unknown
  // 连续被限流的次数 → 指数退避的指数。查成功或换成别的失败原因即复位。
  let rateLimitStreak = 0
  const cancelNodeId = asTrimmedString(request.extras?.nodeId)
  while (!isTerminalTaskStatus(current.status)) {
    // P 轨遮罩取消：/interrupt 已发（免费幂等），这里把免费轮询也即刻停掉，不等 20min 硬超时。
    if (cancelNodeId && isTaskCancelRequested(cancelNodeId)) throw new LocalTaskCancelledError()
    const now = Date.now()
    // A local Run handle can precede provider acceptance. Only a successful queue read
    // suspends the generation budget. A broken poll still has its normal grace period.
    const queued = current.providerQueued === true && pollFailureStreakStartedAt === null
    if (queued) {
      startedAt = now
      deadline = startedAt + hardTimeoutMs
    }
    if (now >= deadline) throw recoverableTimeout(lastPollError)
    const elapsedMs = now - startedAt
    const overSoft = elapsedMs > softTimeoutMs
    const phase = queued ? 'queued' : overSoft ? 'still-generating' : 'generating'
    options.onProgress?.({
      taskId: initialResult.id,
      heartbeat: { phase, message: narrateProgress(phase, { elapsedMs }) },
    })
    const waitMs = Math.min(nextPollDelayMs(pollIntervalMs, rateLimitStreak, options.pollRandom), deadline - now)
    await awaitUnlessCancelled(delay(waitMs), guard.cancelled)
    if (cancelNodeId && isTaskCancelRequested(cancelNodeId)) throw new LocalTaskCancelledError()
    if (Date.now() >= deadline) throw recoverableTimeout(lastPollError)
    try {
      // 这次查结果有时限（这一格的时限；主进程开始落地时换成落地的时限），用户点停止也立刻不再等。
      const response = await awaitWithinPhase(fetchResult({
        taskId: initialResult.id,
        vendor,
        taskKind: request.kind,
        prompt: request.prompt,
        modelKey: asTrimmedString(request.extras?.modelKey) || null,
        projectId: options.projectTarget.projectId,
      }), guard)
      if (cancelNodeId && isTaskCancelRequested(cancelNodeId)) throw new LocalTaskCancelledError()
      current = response.result
      // 查询回包带了上游报的百分比：这是供应商的事实，走报数那一栏（回包没带就不报，上一次的数留着）。
      if (!isTerminalTaskStatus(current.status) && typeof current.progressPercent === 'number' && Number.isFinite(current.progressPercent)) {
        options.onProgress?.({ taskId: initialResult.id, report: { percent: current.progressPercent } })
      }
      pollFailureStreakStartedAt = null // 查成功 → 重置失败连击计数
      lastPollError = undefined
      rateLimitStreak = 0
    } catch (error) {
      if (error instanceof LocalTaskCancelledError) throw error
      // 时限到了（这次查结果一直没回音）：已经是结论，不当成一次可以再查的抖动——
      // 再发一次只会在同一个卡住的地方再压一个请求。
      if (isRecoverableTimeoutError(error) || isGenerationPhaseStalledError(error)) throw error
      // 查结果失败：免费重试(下一轮再查)，绝不冒泡触发重发。持续失败超 grace 或已到硬超时 → 落可找回。
      // 被限流才累计退避；别的失败（网络抖动等）复位，否则一次抖动就把间隔滚上去、白拖出片。
      rateLimitStreak = isRateLimitedPollError(error) ? rateLimitStreak + 1 : 0
      lastPollError = error
      const now = Date.now()
      if (pollFailureStreakStartedAt == null) pollFailureStreakStartedAt = now
      if (now - pollFailureStreakStartedAt > POLL_FAILURE_GRACE_MS || now >= deadline) {
        throw recoverableTimeout(error)
      }
      // 仍在 grace 内：回报「仍在生成」(对用户=后台还在等)，继续下一轮免费查询。
      options.onProgress?.({
        taskId: initialResult.id,
        heartbeat: { phase: 'still-generating', message: narrateProgress('still-generating', { elapsedMs: now - startedAt }) },
      })
    }
  }
  return current
}

