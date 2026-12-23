import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { hasNodeAttachedPanel, useHasNodeAttachedPanel } from './nodeAttachedPanel'
import { nodeHasGenerationComposer } from './resolveRenderKind'
import { nodeHasVersionCards } from './versionCards/nodeVersionEntries'

export function shouldMountGenerationComposer(
  node: GenerationCanvasNode,
  attachedPanelOpen = hasNodeAttachedPanel(node.id),
): boolean {
  const versionGridOpen = Boolean(node.resultStackOpen) && nodeHasVersionCards(node)
  return nodeHasGenerationComposer(node.kind) && !versionGridOpen && !attachedPanelOpen
}

export function useShouldMountGenerationComposer(node: GenerationCanvasNode | undefined): boolean {
  const attachedPanelOpen = useHasNodeAttachedPanel(node?.id ?? '')
  return Boolean(node && shouldMountGenerationComposer(node, attachedPanelOpen))
}
