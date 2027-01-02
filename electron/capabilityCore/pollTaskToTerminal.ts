/**
 * 把一个「已提交、还在路上」的任务查到终态——**主进程里唯一一份**「提交之后怎么等」。
 *
 * 接模型试跑（`tryModel`）问它（`generateOnProject` 那一族由收敛第 0 步整体删除，删完它就是唯一一份）：
 * 任务已经被供应商收下 = 钱已经花了，所以这里
 *   · 查结果时断网不算失败、不扣等待预算，联网或系统唤醒（powerMonitor resume）立刻接着问原任务号；
 *   · 其余查询失败在总预算内经 p-retry（`pollWithBackoff`）免费重试，绝不冒泡；
 *   · 到点只是**告诉调用方「没等到」**，由调用方决定怎么说——不在这里编造失败。
 *     （超时 ≠ 上游失败：任务多半仍在供应商侧运行。）
 * 它从不重发提交，所以也不可能重复扣费。
 */
import {
  classifyPollConnectivity,
  createPollErrorTracker,
  exponentialBackoffMs,
  pollWithBackoff,
  waitForPollOrWake,
  type NetworkWakeReason,
} from '../shared/retryPolicy'
import { isTerminalTaskStatus } from '../shared/taskStatus'
import type { FetchTaskResultFn } from './core'

type TaskResultLike = Awaited<ReturnType<FetchTaskResultFn>>['result']

type PollEnded = 'terminal' | 'timeout' | 'poll_failed'

export type PollOutcome = {
  /** 最后一次拿到的结果（`ended !== 'terminal'` 时仍是非终态，id 即任务号）。 */
  result: TaskResultLike
  ended: PollEnded
  /** 到点或放弃时已等了多久（毫秒，不含系统断网暂停时间）。 */
  waitedMs: number
  /** 供应商明确拒绝查询连续满 45 秒时的最后一次报错原文（401/403/404/400 等）。 */
  lastError?: unknown
}

const OFFLINE_RECHECK_CAP_MS = 15_000

export async function pollTaskToTerminal(input: {
  initial: TaskResultLike
  fetch: FetchTaskResultFn
  vendor: string
  taskKind: string
  prompt: string
  modelKey: string
  timeoutMs: number
  intervalMs: number
  isOnline?: () => boolean
  subscribeWake?: (listener: (reason: NetworkWakeReason) => void) => () => void
}): Promise<PollOutcome> {
  let result = input.initial
  if (!result.status || isTerminalTaskStatus(result.status)) {
    return { result, ended: 'terminal', waitedMs: 0 }
  }
  if (input.timeoutMs <= 0) {
    return { result, ended: 'timeout', waitedMs: 0 }
  }
  const startedAt = Date.now()
  let offlinePausedAt: number | null = null
  let pausedTotalMs = 0
  let offlineAttempt = 0
  let definiteFailure: unknown
  const pauseClock = () => {
    if (offlinePausedAt === null) offlinePausedAt = Date.now()
  }
  const resumeClock = () => {
    offlineAttempt = 0
    if (offlinePausedAt !== null) {
      pausedTotalMs += Math.max(0, Date.now() - offlinePausedAt)
      offlinePausedAt = null
    }
  }
  const activeNow = (): number => {
    const current = Date.now()
    const activePause = offlinePausedAt === null ? 0 : Math.max(0, current - offlinePausedAt)
    return current - pausedTotalMs - activePause
  }
  const errorTracker = createPollErrorTracker(activeNow)

  // 与主线一致：刚提交完先等一个查询间隔（截断在剩余预算内）再发第一次查询，保证不比主线多查、不超预算。
  // 系统断网时跳过这段在线等待，直接交由下方循环停表等联网/唤醒。
  if (input.intervalMs > 0 && classifyPollConnectivity({ isOnline: input.isOnline }) !== 'offline') {
    await waitForPollOrWake(Math.min(input.intervalMs, input.timeoutMs), {
      subscribeWake: input.subscribeWake,
    })
    if (classifyPollConnectivity({ isOnline: input.isOnline }) !== 'offline' && activeNow() - startedAt >= input.timeoutMs) {
      return { result, ended: 'timeout', waitedMs: Math.max(0, activeNow() - startedAt) }
    }
  }

  const read = async (): Promise<TaskResultLike> => {
    if (classifyPollConnectivity({ isOnline: input.isOnline }) === 'offline') {
      errorTracker.reset()
      pauseClock()
      return result
    }
    const remaining = Math.max(0, startedAt + input.timeoutMs - activeNow())
    if (remaining <= 0) return result
    let budgetTimer: ReturnType<typeof setTimeout> | undefined
    try {
      // 每一次查询自己也有截止时间（剩余预算）：否则一次卡住的查询能把总等待拖过上限。
      const polled = await Promise.race([
        input.fetch({
          taskId: result.id || '',
          vendor: input.vendor,
          taskKind: input.taskKind,
          prompt: input.prompt,
          modelKey: input.modelKey,
        }),
        new Promise<never>((_resolve, reject) => {
          budgetTimer = setTimeout(() => reject(new Error('poll_attempt_budget_exhausted')), remaining)
        }),
      ]).finally(() => clearTimeout(budgetTimer))
      errorTracker.reset()
      resumeClock()
      result = polled.result
      return result
    } catch (error) {
      // 共用唯一判据：系统断网停表；瞬态错（连不上/429/5xx）总预算照扣；明确拒绝（401/403/404 等）连续 45s 带原话停下。
      const disposition = errorTracker.onError(error, input.isOnline)
      if (disposition.kind === 'offline') {
        pauseClock()
      } else {
        resumeClock()
        if (disposition.kind === 'definite_give_up') definiteFailure = disposition.error
      }
      return result
    }
  }

  result = await pollWithBackoff(
    read,
    (value) => definiteFailure === undefined && Boolean(value.status && !isTerminalTaskStatus(value.status)),
    {
      initialDelayMs: Math.max(0, input.intervalMs),
      maxDelayMs: Math.max(input.intervalMs, OFFLINE_RECHECK_CAP_MS),
      delayAfterFailure: () => {
        if (offlinePausedAt !== null) {
          return exponentialBackoffMs(Math.max(1_000, input.intervalMs), offlineAttempt++, OFFLINE_RECHECK_CAP_MS)
        }
        return Math.max(0, input.intervalMs)
      },
      horizonMs: Math.max(0, input.timeoutMs - (activeNow() - startedAt)),
      now: activeNow,
      wakeOnNetwork: true,
      subscribeWake: input.subscribeWake,
      finalReadAtHorizon: false,
    },
  )
  const waitedMs = Math.max(0, activeNow() - startedAt)
  if (definiteFailure !== undefined) {
    return { result, ended: 'poll_failed', waitedMs, lastError: definiteFailure }
  }
  return {
    result,
    ended: !result.status || isTerminalTaskStatus(result.status) ? 'terminal' : 'timeout',
    waitedMs,
  }
}
