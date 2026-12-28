import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { isRegionEditOpen, useRegionEditOpen } from '../regionEdit/regionEditSession'
import { hasNodeAttachedPanel, useHasNodeAttachedPanel } from './nodeAttachedPanel'
import { nodeHasGenerationComposer } from './resolveRenderKind'
import { nodeHasVersionCards } from './versionCards/nodeVersionEntries'

export function shouldMountGenerationComposer(
  node: GenerationCanvasNode,
  attachedPanelOpen = hasNodeAttachedPanel(node.id),
  regionEditOpen = isRegionEditOpen(node.id),
): boolean {
  const versionGridOpen = Boolean(node.resultStackOpen) && nodeHasVersionCards(node)
  // 素材卡平时没有生成框；「改一块」开着时，写字那张框借同一个位置。
  return (nodeHasGenerationComposer(node.kind) || regionEditOpen) && !versionGridOpen && !attachedPanelOpen
}

export function useShouldMountGenerationComposer(node: GenerationCanvasNode | undefined): boolean {
  const attachedPanelOpen = useHasNodeAttachedPanel(node?.id ?? '')
  const regionEditOpen = useRegionEditOpen(node?.id ?? '')
  return Boolean(node && shouldMountGenerationComposer(node, attachedPanelOpen, regionEditOpen))
}
