import { selectIsNodeQueued, useGenerationQueueStore, type GenerationQueueState } from '../runner/generationQueueStore'
import { isNodeGenerationOwnedByProduction, type ProductionRunsById } from '../../production/productionShotOwnership'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { isNodeGenerating } from '../store/runRecordHelpers'

/** 调度器默认并发。用户不再选：批量只走组的「生成整组」，并发交给调度器。 */
import { DEFAULT_CANVAS_BATCH_CONCURRENCY } from '../../../../electron/shared/canvas/canvasGenerationQueue'
export { DEFAULT_CANVAS_BATCH_CONCURRENCY }

let e2eConcurrency: number | null = null

/**
 * 仅供 E2E 桥（localStorage.__nomiE2E，见 ProductionCanvasLandingHost）：走查要造「排队中」的真实状态，
 * 就把整批并发压到 1。产品界面不提供这个选项，也不读任何用户偏好。
 */
export function setCanvasBatchConcurrencyForE2E(value: number | null): void {
  e2eConcurrency = value === null ? null : normalizeCanvasBatchConcurrency(value)
}

export function normalizeCanvasBatchConcurrency(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return e2eConcurrency ?? DEFAULT_CANVAS_BATCH_CONCURRENCY
  return Math.max(1, Math.min(8, Math.floor(value)))
}

/** 这个节点此刻在生成 / 排队，或归制作流程占着（再派一次 = 重复扣费）。逐项勾选里这类行锁住、不能勾。 */
export function isGenerationNodeBusy(node: GenerationCanvasNode | undefined, productionRuns: ProductionRunsById = {}): boolean {
  if (!node) return false
  return isNodeGenerating(node.status, selectIsNodeQueued(useGenerationQueueStore.getState(), node.id)) || isNodeGenerationOwnedByProduction(node, productionRuns)
}

function queuedForDisplay(state: GenerationQueueState, node: GenerationCanvasNode | null | undefined): boolean {
  return Boolean(node && node.status !== 'running' && selectIsNodeQueued(state, node.id))
}

/** 排着队、还没轮到：给人看「排队中」用。能不能再点问上面那个（排队中也算忙）。 */
export function isGenerationNodeQueued(node: GenerationCanvasNode | null | undefined): boolean {
  return queuedForDisplay(useGenerationQueueStore.getState(), node)
}

/** 组件里问一张卡「忙不忙、是不是还在排队」：排队名单变了会跟着重画。 */
export function useGenerationNodeActivity(node: GenerationCanvasNode | null | undefined): { busy: boolean; queued: boolean } {
  const queued = useGenerationQueueStore((state) => queuedForDisplay(state, node))
  return { busy: isNodeGenerating(node?.status, queued), queued }
}

/**
 * 排队名单一变就换值。上面两个函数是当场读一次，画面不会自己跟着动：
 * 用它们的组件要订阅这个值，放进 memo 依赖。
 */
export function useGenerationQueueKey(): string {
  return useGenerationQueueStore((state) => state.entries.filter((entry) => entry.state === 'queued').map((entry) => entry.nodeId).join('\n'))
}
