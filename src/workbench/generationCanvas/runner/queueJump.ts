/**
 * 「先生成这镜」：排队中的一镜只在它原来那一批里挪到前面，不另发一次。
 * 钮是什么样、点了做什么、发送口认不认，都从这里读。
 */
import { useTranslation } from 'react-i18next'
import type { InlineSendConfig } from '../nodes/InlineParameterBar'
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

/**
 * 发送口认不认：这一镜还在排队、同意也还在，发它的就是原来那一批——键盘、别的入口走到发送口也不另发一次。
 * 出高清、改一块、另起变体是另一笔东西，照常。
 */
export function isHeldByItsBatch(nodeId: string, options: { rerun?: boolean; sampleFinal?: unknown; regionEdit?: unknown; deferredMaterialization?: unknown }): boolean {
  if (options.rerun || options.sampleFinal || options.regionEdit || options.deferredMaterialization) return false
  const state = readQueuedSendState(nodeId)
  return state === 'jump' || state === 'wait'
}

/** 点下去那一刻重新认一次：已经开跑、或挪不了了，就什么都不做。 */
export function jumpQueuedNode(nodeId: string): void {
  if (readQueuedSendState(nodeId) === 'jump') useGenerationQueueStore.getState().moveToFront(nodeId)
}

/** 发送钮遇上排队中的那张卡时换成什么样。画布、分镜表都经 InlineParameterBar 走到这里。 */
export function useQueuedSend(send: InlineSendConfig | undefined): InlineSendConfig | undefined {
  const { t } = useTranslation()
  const nodeId = send?.queue?.nodeId
  const state = useQueuedSendState(nodeId)
  if (!send || !nodeId || !state) return send
  if (state === 'send') return { ...send, busy: false, busyLabel: undefined }
  const plain = { ...send, cost: undefined, labelCost: undefined, lowBalance: undefined, attrs: { ...send.attrs, 'data-queue-jump': state } }
  if (state === 'wait') {
    const queued = t('generationCommon.observability.progress.queued')
    return { ...plain, label: send.label ?? queued, busy: true, busyLabel: queued, disabled: false }
  }
  const label = send.queue?.shot ? t('generationCommon.queueJump.shot') : t('generationCommon.queueJump.card')
  const hint = t('generationCommon.queueJump.hint')
  return {
    ...plain, label, busy: false, busyLabel: undefined, disabled: false, title: hint, ariaLabel: t('generationCommon.queueJump.aria', { label, hint }),
    onClick: (event) => { event.stopPropagation(); jumpQueuedNode(nodeId) },
  }
}
