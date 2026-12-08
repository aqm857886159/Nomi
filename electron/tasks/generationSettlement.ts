import type { TaskRequest } from '../taskTypes'
import type { TaskResult } from '../runtime'
import { billingKindForTaskKind } from '../catalog/types'
import { BoundedCache } from '../shared/boundedCache'
import type { SettledTask, SettlementOutcome } from '../shared/contracts/taskSettlement'
import { isTerminalTaskStatus } from '../shared/contracts/taskStatus'
import { SAMPLE_FINAL_MODE_ID } from '../shared/videoCapabilities/sampleMode'
import { LAYER_SPLIT_MODE_ID } from '../shared/modelArchetypes/modeForInputs'
import { failedSettlement, recordTaskSettlement } from '../telemetry/taskSettlement'

// Same lifetime and capacity as the provider task cache. Retrieval retries consume no additional settlement.
type Observation = { task: SettledTask; startedAt: number }
const waiting = new BoundedCache<string, Observation>({ maxEntries: 200, ttlMs: 60 * 60 * 1000 })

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

export async function observeGenerationSubmit(request: TaskRequest | undefined, run: () => Promise<TaskResult>): Promise<TaskResult> {
  const task = generationTask(request)
  if (!task) return run()
  const startedAt = Date.now()
  try {
    const result = await run()
    if (isTerminalTaskStatus(result.status)) recordTaskSettlement(task, Date.now() - startedAt, () => resultOf(result))
    else waiting.set(result.id, { task, startedAt })
    return result
  } catch (error) {
    recordTaskSettlement(task, Date.now() - startedAt, () => failedSettlement(error))
    throw error
  }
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
