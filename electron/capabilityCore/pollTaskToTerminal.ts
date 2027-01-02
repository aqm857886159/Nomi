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
  exponentialBackoffMs,
  pollWithBackoff,
  type NetworkWakeReason,
} from '../shared/retryPolicy'
import { isTerminalTaskStatus } from '../shared/taskStatus'
import type { FetchTaskResultFn } from './core'

type TaskResultLike = Awaited<ReturnType<FetchTaskResultFn>>['result']

type PollEnded = 'terminal' | 'timeout'

export type PollOutcome = {
  /** 最后一次拿到的结果（`ended !== 'terminal'` 时仍是非终态，id 即任务号）。 */
  result: TaskResultLike
  ended: PollEnded
  /** 到点时已等了多久（毫秒，不含系统断网暂停时间）。 */
  waitedMs: number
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
  const startedAt = Date.now()
  let offlinePausedAt: number | null = null
  let pausedTotalMs = 0
  let offlineAttempt = 0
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

  const read = async (): Promise<TaskResultLike> => {
    if (classifyPollConnectivity({ isOnline: input.isOnline }) === 'offline') {
      pauseClock()
      return result
    }
    const remaining = Math.max(1, startedAt + input.timeoutMs - activeNow())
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
      resumeClock()
      result = polled.result
      return result
    } catch (error) {
      // 只有系统明确断网才停表；系统有网但连不上供应商时总预算照扣，到点返回 timeout。
      if (classifyPollConnectivity({ isOnline: input.isOnline, error }) === 'offline') {
        pauseClock()
      } else {
        resumeClock()
      }
      return result
    }
  }

  result = await pollWithBackoff(
    read,
    (value) => Boolean(value.status && !isTerminalTaskStatus(value.status)),
    {
      initialDelayMs: Math.max(0, input.intervalMs),
      maxDelayMs: Math.max(input.intervalMs, OFFLINE_RECHECK_CAP_MS),
      delayAfterFailure: () => {
        if (offlinePausedAt !== null) {
          return exponentialBackoffMs(Math.max(1_000, input.intervalMs), offlineAttempt++, OFFLINE_RECHECK_CAP_MS)
        }
        return Math.max(0, input.intervalMs)
      },
      horizonMs: input.timeoutMs,
      now: activeNow,
      wakeOnNetwork: true,
      subscribeWake: input.subscribeWake,
    },
  )
  const waitedMs = Math.max(0, activeNow() - startedAt)
  return {
    result,
    ended: !result.status || isTerminalTaskStatus(result.status) ? 'terminal' : 'timeout',
    waitedMs,
  }
}
