import { AsyncLocalStorage } from 'node:async_hooks'
import type { TaskRequest } from '../taskTypes'
import type { TaskResult } from '../runtime'
import { billingKindForTaskKind } from '../catalog/types'
import { BoundedCache } from '../shared/boundedCache'
import type { SettledTask, SettlementOutcome } from '../shared/contracts/taskSettlement'
import { isTerminalTaskStatus } from '../shared/contracts/taskStatus'
import { isProblemIdentity } from '../shared/observability/errorTaxonomy'
import { SAMPLE_FINAL_MODE_ID } from '../shared/videoCapabilities/sampleMode'
import { LAYER_SPLIT_MODE_ID } from '../shared/modelArchetypes/modeForInputs'
import { VendorRequestError, encodeStructuredErrorMessage } from '../shared/vendorFailure'
import { failedSettlement, recordTaskSettlement } from '../telemetry/taskSettlement'

// Same lifetime and capacity as the provider task cache. Retrieval retries consume no additional settlement.
type Observation = { task: SettledTask; startedAt: number }
const waiting = new BoundedCache<string, Observation>({ maxEntries: 200, ttlMs: 60 * 60 * 1000 })

type SubmissionScope = {
  task: SettledTask | null
  startedAt: number
  result: TaskResult | null
}
const submissionScope = new AsyncLocalStorage<SubmissionScope>()

function generationTask(request: TaskRequest | undefined): SettledTask | null {
  if (!request) return null
  const selection = request.extras?.archetype as { modeId?: unknown } | undefined
  const kind = billingKindForTaskKind(request.kind)
  if (kind === 'video') return selection?.modeId === SAMPLE_FINAL_MODE_ID ? 'sample.upscale' : 'video.generate'
  if (kind === 'image') return selection?.modeId === LAYER_SPLIT_MODE_ID ? 'image.layers' : 'image.generate'
  return null
}

function resultOf(result: TaskResult): SettlementOutcome {
  return result.status === 'succeeded' ? { result: 'success' } : failedSettlement(result.error)
}

/** 与 taskIpcGuard 共用同一套结构化编码：带 { code, reason } 的出站错误（如 SubmissionNotDispatchedError）按同一传输语义分类。 */
function encodeSettlementError(error: unknown): unknown {
  if (error instanceof VendorRequestError || isProblemIdentity(error)) return error
  if (error && typeof error === 'object') {
    const code = typeof (error as { code?: unknown }).code === 'string' ? (error as { code: string }).code : undefined
    const reason = typeof (error as { reason?: unknown }).reason === 'string' ? (error as { reason: string }).reason : undefined
    if (code && reason) {
      return encodeStructuredErrorMessage({ code, reason }, error instanceof Error ? error.message : String(error))
    }
  }
  return error
}

/**
 * 生成提交的唯一结算边界：挂在 `submissionOutbox.submitOnce` 最外层（含安全重试、受理收据恢复和 5xx→submission-unknown 改写之后），
 * 直调 `runTask`（不经 outbox 的本机任务）也复用这同一扇门。内层 `observeGenerationSubmit` 只登记任务种类与返回值、不提前结算，
 * 从结构上杜绝「内层按原始 5xx 先记一条、外层改写后再给用户看 submission-unknown」的分裂与重试双记。
 */
export async function observeGenerationSubmission<T>(
  run: () => Promise<T>,
  options?: { taskIdOf?: (value: T) => string | undefined },
): Promise<T> {
  if (submissionScope.getStore()) return run()
  const scope: SubmissionScope = { task: null, startedAt: Date.now(), result: null }
  try {
    const value = await submissionScope.run(scope, run)
    if (scope.task) {
      if (scope.result && isTerminalTaskStatus(scope.result.status)) {
        recordTaskSettlement(scope.task, Date.now() - scope.startedAt, () => resultOf(scope.result!))
      } else {
        const id = scope.result?.id || options?.taskIdOf?.(value)
        if (id) waiting.set(id, { task: scope.task, startedAt: scope.startedAt })
      }
    }
    return value
  } catch (error) {
    if (scope.task) {
      recordTaskSettlement(scope.task, Date.now() - scope.startedAt, () => failedSettlement(encodeSettlementError(error)))
    }
    throw error
  }
}

export async function observeGenerationSubmit(request: TaskRequest | undefined, run: () => Promise<TaskResult>): Promise<TaskResult> {
  const task = generationTask(request)
  if (!task) return run()
  const execute = async () => {
    const scope = submissionScope.getStore()!
    scope.task = task
    scope.result = null
    const result = await run()
    scope.result = result
    return result
  }
  return submissionScope.getStore() ? execute() : observeGenerationSubmission(execute, { taskIdOf: (result) => result.id })
}

export function settleGenerationPoll(result: TaskResult): void {
  if (isTerminalTaskStatus(result.status)) consume(result.id, () => resultOf(result))
}

export function settleGenerationCancellation(id: string): void {
  consume(id, () => ({ result: 'cancelled' }))
}

function consume(id: string, outcome: () => SettlementOutcome): void {
  const observation = waiting.get(id)
  if (!observation) return
  waiting.delete(id)
  recordTaskSettlement(observation.task, Date.now() - observation.startedAt, outcome)
}
