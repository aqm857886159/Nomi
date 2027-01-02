/** 把「已提交、还在路上」的任务经 `retryPolicy`（p-retry）查到终态；查询失败免费重试，到点如实返回，永不重提交。 */
import { retryWithBackoff } from '../shared/retryPolicy'
import { isTerminalTaskStatus } from '../shared/taskStatus'
import type { FetchTaskResultFn } from './core'

type TaskResultLike = Awaited<ReturnType<FetchTaskResultFn>>['result']
/** 查结果连续失败宽限（与渲染层 catalogTaskActions 的 POLL_FAILURE_GRACE_MS 配对）。 */
const POLL_FAILURE_GRACE_MS = 45_000

export type PollOutcome = {
  result: TaskResultLike
  ended: 'terminal' | 'timeout' | 'poll_failed'
  waitedMs: number
}

function raceAttemptBudget<T>(pending: Promise<T>, remainingMs: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  return Promise.race([
    pending,
    new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => reject(new Error('poll_attempt_budget_exhausted')), remainingMs)
    }),
  ]).finally(() => clearTimeout(timer))
}

export async function pollTaskToTerminal(input: {
  initial: TaskResultLike
  fetch: FetchTaskResultFn
  vendor: string
  taskKind: string
  prompt: string
  modelKey: string
  timeoutMs: number
  intervalMs: number
}): Promise<PollOutcome> {
  let result = input.initial
  if (!result.status || isTerminalTaskStatus(result.status)) return { result, ended: 'terminal', waitedMs: 0 }
  const startedAt = Date.now()
  if (input.timeoutMs <= 0) return { result, ended: 'timeout', waitedMs: 0 }

  let failureStreakStartedAt: number | null = null
  const stillPending = new Error('poll_still_pending')
  try {
    return await retryWithBackoff<PollOutcome>(async (attempt) => {
      if (attempt === 1) throw stillPending
      const remaining = Math.max(0, input.timeoutMs - (Date.now() - startedAt))
      try {
        const polled = await raceAttemptBudget(input.fetch({
          taskId: result.id || '', vendor: input.vendor, taskKind: input.taskKind, prompt: input.prompt, modelKey: input.modelKey,
        }), remaining)
        result = polled.result
        failureStreakStartedAt = null
      } catch {
        const now = Date.now()
        failureStreakStartedAt ??= now
        if (now - failureStreakStartedAt > POLL_FAILURE_GRACE_MS) return { result, ended: 'poll_failed', waitedMs: now - startedAt }
        throw stillPending
      }
      if (!result.status || isTerminalTaskStatus(result.status)) return { result, ended: 'terminal', waitedMs: Date.now() - startedAt }
      throw stillPending
    }, {
      retries: input.intervalMs > 0 ? Math.ceil(input.timeoutMs / input.intervalMs) + 2 : 1000,
      initialDelayMs: input.intervalMs,
      maxDelayMs: input.intervalMs,
      horizonMs: input.timeoutMs,
      delayAfterFailure: () => input.intervalMs,
      ...(input.intervalMs === 0 ? { sleep: async () => undefined } : {}),
      shouldRetry: (error) => error === stillPending,
    })
  } catch (error) {
    if (error === stillPending) return { result, ended: 'timeout', waitedMs: Date.now() - startedAt }
    throw error
  }
}
