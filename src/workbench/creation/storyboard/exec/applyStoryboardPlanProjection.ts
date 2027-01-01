import { runWhenCanvasWriteBoundarySettled } from '../../../generationCanvas/events/canvasWriteBoundary'
import { getUndoJournalGeneration } from '../../../generationCanvas/events/canvasPatchHistory'
import { projectStoryboardDesign } from './storyboardProjection'
import type { StoryboardDesign } from '../../../workbenchTypes'
import type { useGenerationCanvasStore } from '../../../generationCanvas/store/generationCanvasStore'

/** Explicit source edits own the design; their derived canvas view follows the
 * durable write boundary and is discarded if that canvas lifetime has ended.
 * Only already-landed shot nodes are updated here: a plan write never creates
 * canvas nodes (2026-10-08, no auto shot-table view). */
export function applyStoryboardPlanProjection(
  readDesign: () => StoryboardDesign | undefined,
  readCanvas: typeof useGenerationCanvasStore.getState,
  before?: StoryboardDesign['plan'],
  derived = false,
): void {
  const generation = getUndoJournalGeneration()
  runWhenCanvasWriteBoundarySettled(() => {
    if (getUndoJournalGeneration() !== generation) return
    const design = readDesign()
    if (!design) return
    // 自动补参考只投影改动的镜。整份重投会把别的卡上手工删掉的图、已出片的参数也写回去。
    const prior = derived && before && new Set(before.shots)
    const plan = prior ? { ...design.plan, shots: design.plan.shots.filter(shot => !prior.has(shot)) } : design.plan
    projectStoryboardDesign({ id: design.id, plan }, readCanvas(), before)
  })
}
