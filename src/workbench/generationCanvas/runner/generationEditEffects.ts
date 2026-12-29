import type { GenerationEditEffect } from '../../../../electron/shared/agentLane/draftCanvasLanding'
import { useProductionCanvasLandingStore } from '../../production/productionCanvasLandingStore'
import type { StoryboardPlan } from '../agent/storyboardPlan'
import { isGenerationNodeBusy } from '../components/canvasProductionScope'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { useGenerationQueueStore } from './generationQueueStore'
import type { RunGraph } from './runProjectDelivery'

/** Read the live queue after an edit. Never register a run or assume a provider did not charge. */
export function generationEditEffects(
  projectId: string, edited: readonly Omit<GenerationEditEffect, 'effect'>[],
  before: RunGraph, plans?: { before: StoryboardPlan; after: StoryboardPlan },
): GenerationEditEffect[] {
  const live = useGenerationCanvasStore.getState()
  const { entries, batches } = useGenerationQueueStore.getState()
  return edited.flatMap((binding): GenerationEditEffect[] => {
    const { nodeId } = binding
    const node = live.nodes.find(item => item.id === nodeId)
    if (!node) return []
    const queued = entries.filter(item => item.nodeId === nodeId && item.state === 'queued')
    if (!queued.length) return isGenerationNodeBusy(node, useProductionCanvasLandingStore.getState().runs)
      ? [{ ...binding, effect: 'running' }] : []
    const batch = batches[queued[0].batchId]
    if (queued.length !== 1 || batch?.projectId !== projectId || batch.cancelRequested || !batch.inspectApproval) return []
    try {
      const result = batch.inspectApproval(live, nodeId, plans?.after)
      if (result === 'content') return [{ ...binding, effect: 'withheld' }]
      if (result === 'ok' && batch.inspectApproval(before, nodeId, plans?.before) === 'content') return [{ ...binding, effect: 'restored' }]
    } catch { /* A missing or stale comparison gives no information about delivery. */ }
    return []
  })
}
