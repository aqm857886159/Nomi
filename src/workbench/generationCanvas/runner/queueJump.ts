/**
 * 「先生成这镜」：排队中的一镜只在它原来那一批里挪到前面，不另发一次。
 * 钮是什么样、点了做什么、发送口认不认，都从这里读。
 */
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { isUnsettledQueueEntry, useGenerationQueueStore, type GenerationQueueState } from './generationQueueStore'
import type { RunGraph } from './runProjectDelivery'

/**
 * - `jump`：还能往前挪。
 * - `wait`：在排队但挪不了（已经最前、在等上游出图、整批暂停或正在停）。
 * - `send`：排队时他改过内容，那份同意已经收回，这一批不会发它 → 回到带价的「生成」。
 * - `null`：没在排队。
 */
export type QueuedSendState = 'jump' | 'wait' | 'send' | null

export function queuedSendState(queue: GenerationQueueState, graph: RunGraph, nodeId: string): QueuedSendState {
  const mine = queue.entries.filter((entry) => entry.nodeId === nodeId && entry.state === 'queued')
  if (!mine.length) return null
  if (mine.length > 1) return 'wait'
  const entry = mine[0]!
  const batch = queue.batches[entry.batchId]
  try {
    if (batch?.inspectApproval?.(graph, nodeId) === 'content') return 'send'
  } catch { return 'wait' }
  if (!batch || batch.paused || batch.cancelRequested) return 'wait'
  const sameBatch = queue.entries.filter((each) => each.batchId === entry.batchId && isUnsettledQueueEntry(each))
  if (sameBatch.some((each) => each.waveIndex < entry.waveIndex)) return 'wait'
  const first = sameBatch.find((each) => each.state === 'queued' && each.waveIndex === entry.waveIndex)
  return first?.id === entry.id ? 'wait' : 'jump'
}

export function readQueuedSendState(nodeId: string): QueuedSendState {
  return queuedSendState(useGenerationQueueStore.getState(), useGenerationCanvasStore.getState(), nodeId)
}

export function useQueuedSendState(nodeId: string | null | undefined): QueuedSendState {
  // 改了这张卡的字就可能收回同意，钮要跟着换。
  useGenerationCanvasStore((state) => (nodeId ? state.nodes.find((node) => node.id === nodeId) : undefined))
  return useGenerationQueueStore((queue) => (nodeId ? queuedSendState(queue, useGenerationCanvasStore.getState(), nodeId) : null))
}

/** 点下去那一刻重新认一次：已经开跑、或挪不了了，就什么都不做。 */
export function jumpQueuedNode(nodeId: string): void {
  if (readQueuedSendState(nodeId) === 'jump') useGenerationQueueStore.getState().moveToFront(nodeId)
}
