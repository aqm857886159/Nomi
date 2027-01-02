// 已提交任务的查结果轮询：间隔分档、429 退避与抖动、断网暂停不扣预算、软 / 硬超时、查询失败的可找回收口。
// 从 catalogTaskActions 拆出（2026-12-18，按职责：那边管「组请求、发出去」，这里管「发出去之后怎么等」）。
// 每一圈往外报两种进度，各走各的栏（runRecordHelpers.NodeProgressInput）：心跳（还活着、已等多久）与
// 查询回包里供应商报的百分比。两栏互不覆盖，ComfyUI 的 ws 报数也不会被这里的心跳盖掉。
import { getDesktopBridge } from '../../../desktop/bridge'
import type { TaskKind, TaskRequestDto, TaskResultDto } from '../../api/taskApi'
import { fetchWorkbenchTaskResultByVendor } from '../../api/taskApi'
import { narrateProgress } from '../../observability/narrate'
import { asTrimmedString, type CatalogTaskRunOptions } from './catalogTaskResolve'
import { LocalTaskCancelledError, isTaskCancelRequested } from './localTaskControl'
import { isComfyuiVendorKey } from '../model/comfyuiVendor'
import { RecoverableTimeoutError, isRecoverableTimeoutError, type RecoverableTimeoutDetail } from './recoverableTimeout'
import { awaitUnlessCancelled, awaitWithinPhase, isGenerationPhaseStalledError, type PhaseWaitGuard } from './generationPhaseDeadline'
import { parseVendorErrorFromMessage } from '../../../../electron/shared/generationFailureWire'
import {
  classifyPollConnectivity,
  createPollErrorTracker,
  isKnownOffline,
  subscribeNetworkWake,
  waitForPollOrWake,
  type NetworkWakeReason,
  type PollConnectivityState,
} from '../../../../electron/shared/retryPolicy'
import { isTerminalTaskStatus } from '../../../../electron/shared/taskStatus'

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

/** 断网等待时的探测封顶(ms)，与主进程观察者 / pollTaskToTerminal 统一（15s），收到 online/resume 仍立刻唤醒。 */
const OFFLINE_RECHECK_CAP_MS = 15000

/** 等待时间比预期多出这么多毫秒即视为系统休眠/合盖跨越，不从总预算扣。 */
const SYSTEM_SLEEP_GAP_MS = 15000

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

/** 问主进程唯一主人（net.isOnline()）与浏览器状态：只有明确返回 false 才算系统断网。 */
async function readRendererOnline(): Promise<boolean> {
  if (isKnownOffline()) return false
  const probe = getDesktopBridge()?.app?.isNetworkOnline
  if (!probe) return true
  try {
    return (await probe()) !== false
  } catch {
    return true
  }
}

/** 联网（window online）、系统唤醒（主进程 powerMonitor resume）或统一唤醒源任一触发即立刻继续查。 */
function subscribeRendererWake(listener: (reason: NetworkWakeReason) => void): () => void {
  const unsubShared = subscribeNetworkWake(listener)
  const unsubResume = getDesktopBridge()?.app?.onSystemResume?.(() => listener('resume'))
  const onOnline = () => listener('online')
  const hasWindow = typeof window !== 'undefined' && typeof window.addEventListener === 'function'
  if (hasWindow) window.addEventListener('online', onOnline)
  return () => {
    unsubShared()
    unsubResume?.()
    if (hasWindow) window.removeEventListener('online', onOnline)
  }
}

function resolvePollWaitMs(input: {
  connectivity: PollConnectivityState
  pollIntervalMs: number
  offlineStreak: number
  rateLimitStreak: number
  hardTimeoutMs: number
  activeElapsedMs: number
  pollRandom?: () => number
}): number {
  const offline = input.connectivity === 'offline'
  const baseDelay = offline
    ? Math.min(OFFLINE_RECHECK_CAP_MS, nextPollDelayMs(input.pollIntervalMs, Math.min(input.offlineStreak, 4), input.pollRandom))
    : nextPollDelayMs(input.pollIntervalMs, input.rateLimitStreak, input.pollRandom)
  return offline ? baseDelay : Math.min(baseDelay, Math.max(1, input.hardTimeoutMs - input.activeElapsedMs))
}

function emitPollProgress(
  options: CatalogTaskRunOptions,
  taskId: string,
  vendor: string,
  state: { connectivity: PollConnectivityState; queued: boolean; activeElapsedMs: number; softTimeoutMs: number },
): void {
  if (state.connectivity === 'offline') {
    options.onProgress?.({
      taskId,
      heartbeat: {
        phase: 'generating',
        message: narrateProgress('generating', { waitingForNetwork: true }),
        narrationContext: { waitingForNetwork: true },
      },
    })
    return
  }
  if (state.connectivity === 'provider_unreachable') {
    options.onProgress?.({
      taskId,
      heartbeat: {
        phase: 'generating',
        message: narrateProgress('generating', { unreachableProvider: vendor }),
        narrationContext: { unreachableProvider: vendor },
      },
    })
    return
  }
  const phase = state.queued ? 'queued' : state.activeElapsedMs > state.softTimeoutMs ? 'still-generating' : 'generating'
  options.onProgress?.({
    taskId,
    heartbeat: { phase, message: narrateProgress(phase, { elapsedMs: state.activeElapsedMs }) },
  })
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
  // 断网暂停与系统合盖休眠期间的时间不从总预算扣，只剩总预算这一道（不再有 45s 断头台）。
  const budget = resolvePollBudget(request.kind, vendor)
  const softTimeoutMs = options.pollTimeoutMs ?? budget.softMs
  const hardTimeoutMs = options.pollTimeoutMs ?? budget.hardMs
  let activeElapsedMs = 0
  const fetchResult = options.fetchTaskResult || canvasFetcher || fetchWorkbenchTaskResultByVendor

  // ⚠️ 钱安全铁律：到这里 runTask 已成功、付费已发生(initialResult.id 是真任务)。本轮询【只查不提交】，
  // 且查结果失败【绝不】能冒泡出去——否则会落进外层 runGenerationNode 的重试循环重新 runTask 二次扣费。
  // 断网不算失败、也不扣等待预算：停在原地等联网或系统唤醒，回来接着问同一个任务号；
  // 非断网的查询失败免费重试直到总预算到期 → 落可找回态(不重发)。
  const recoverableTimeout = (lastError?: unknown) => new RecoverableTimeoutError(receipt, { lastError })
  const errorTracker = createPollErrorTracker()
  let current = initialResult
  let connectivity: PollConnectivityState = 'online'
  let offlineStreak = 0
  let lastPollError: unknown
  // 连续被限流的次数 → 指数退避的指数。查成功或换成别的失败原因即复位。
  let rateLimitStreak = 0
  const cancelNodeId = asTrimmedString(request.extras?.nodeId)
  const assertNotCancelled = () => {
    if (cancelNodeId && isTaskCancelRequested(cancelNodeId)) throw new LocalTaskCancelledError()
  }
  while (!isTerminalTaskStatus(current.status)) {
    // P 轨遮罩取消：/interrupt 已发（免费幂等），这里把免费轮询也即刻停掉，不等 20min 硬超时。
    assertNotCancelled()
    const onlineNow = await readRendererOnline()
    if (classifyPollConnectivity({ isOnline: () => onlineNow }) === 'offline') {
      if (connectivity !== 'offline') offlineStreak = 0
      connectivity = 'offline'
      errorTracker.reset()
    } else if (connectivity === 'offline') {
      connectivity = 'online'
      offlineStreak = 0
    }
    const offline = connectivity === 'offline'
    // A local Run handle can precede provider acceptance. Only a successful queue read
    // suspends the generation budget.
    const queued = current.providerQueued === true && connectivity === 'online' && lastPollError === undefined
    if (queued) activeElapsedMs = 0
    if (!offline && activeElapsedMs >= hardTimeoutMs) throw recoverableTimeout(lastPollError)
    emitPollProgress(options, initialResult.id, vendor, { connectivity, queued, activeElapsedMs, softTimeoutMs })
    const waitMs = resolvePollWaitMs({
      connectivity,
      pollIntervalMs,
      offlineStreak,
      rateLimitStreak,
      hardTimeoutMs,
      activeElapsedMs,
      pollRandom: options.pollRandom,
    })
    const waitStartedAt = Date.now()
    const wake = await awaitUnlessCancelled(
      waitForPollOrWake(waitMs, { subscribeWake: subscribeRendererWake }),
      guard.cancelled,
    )
    assertNotCancelled()
    const waited = Math.max(0, Date.now() - waitStartedAt)
    // 只有系统断网暂停、联网/合盖唤醒、或跨过系统休眠的时间不扣总预算；系统有网但连不上供应商时总预算照扣。
    const sleptAcrossSuspend = wake.woken || waited > waitMs + SYSTEM_SLEEP_GAP_MS
    if (!offline && !sleptAcrossSuspend) activeElapsedMs += waited
    const onlineAfterWait = await readRendererOnline()
    if (classifyPollConnectivity({ isOnline: () => onlineAfterWait }) === 'offline') {
      connectivity = 'offline'
      offlineStreak += 1
      errorTracker.reset()
      emitPollProgress(options, initialResult.id, vendor, { connectivity, queued: false, activeElapsedMs, softTimeoutMs })
      continue
    }
    if (offline) {
      connectivity = 'online'
      offlineStreak = 0
    }
    if (!offline && !sleptAcrossSuspend && activeElapsedMs >= hardTimeoutMs) throw recoverableTimeout(lastPollError)
    const attemptStartedAt = Date.now()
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
      assertNotCancelled()
      activeElapsedMs += Math.max(0, Date.now() - attemptStartedAt)
      current = response.result
      // 查询回包带了上游报的百分比：这是供应商的事实，走报数那一栏（回包没带就不报，上一次的数留着）。
      if (!isTerminalTaskStatus(current.status) && typeof current.progressPercent === 'number' && Number.isFinite(current.progressPercent)) {
        options.onProgress?.({ taskId: initialResult.id, report: { percent: current.progressPercent } })
      }
      connectivity = 'online'
      offlineStreak = 0
      lastPollError = undefined
      rateLimitStreak = 0
      errorTracker.reset()
    } catch (error) {
      if (error instanceof LocalTaskCancelledError || isRecoverableTimeoutError(error) || isGenerationPhaseStalledError(error)) {
        throw error
      }
      const attemptMs = Math.max(0, Date.now() - attemptStartedAt)
      const onlineOnError = await readRendererOnline()
      const disposition = errorTracker.onError(error, () => onlineOnError)
      if (disposition.kind === 'offline') {
        // 系统断网：不算失败、不扣预算，保持「在做」形态并说明在等网。
        offlineStreak = connectivity === 'offline' ? offlineStreak + 1 : 0
        connectivity = 'offline'
        rateLimitStreak = 0
        lastPollError = error
        emitPollProgress(options, initialResult.id, vendor, { connectivity, queued: false, activeElapsedMs, softTimeoutMs })
        continue
      }
      if (disposition.kind === 'definite_give_up') {
        // 供应商明确拒绝查询（401/403/404/400 等）连续满 45 秒：带着原话立刻落待取回，不等满总预算。
        throw recoverableTimeout(disposition.error)
      }
      // 系统有网：瞬态错（连不上这家 / 429 / 5xx）或尚未满 45 秒的明确拒绝，免费接着问、总预算照扣（绝不冒泡触发重发）。
      connectivity = disposition.kind === 'transient' ? disposition.connectivity : 'online'
      offlineStreak = 0
      activeElapsedMs += attemptMs
      rateLimitStreak = isRateLimitedPollError(error) ? rateLimitStreak + 1 : 0
      lastPollError = error
      if (activeElapsedMs >= hardTimeoutMs) throw recoverableTimeout(error)
      if (connectivity === 'provider_unreachable') {
        emitPollProgress(options, initialResult.id, vendor, { connectivity, queued: false, activeElapsedMs, softTimeoutMs })
      } else {
        options.onProgress?.({
          taskId: initialResult.id,
          heartbeat: { phase: 'still-generating', message: narrateProgress('still-generating', { elapsedMs: activeElapsedMs }) },
        })
      }
    }
  }
  return current
}

