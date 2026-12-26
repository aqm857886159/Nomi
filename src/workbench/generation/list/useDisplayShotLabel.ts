import { useMemo } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { selectShotIdentity } from '../../generationCanvas/hooks/useNodeRelationships'
import type { GenerationCanvasNode } from '../../generationCanvas/model/generationCanvasTypes'
import { selectCanvasNodeById } from '../../generationCanvas/store/canvasNodeGenerationIndex'
import type { GenerationCanvasState } from '../../generationCanvas/store/canvasStoreTypes'
import { useGenerationCanvasStore } from '../../generationCanvas/store/generationCanvasStore'
import { useWorkbenchStore } from '../../workbenchStore'
import { resolveDisplayShotLabel, storyboardLabelSource } from './storyboardLabels'

export function selectFrameOwner(state: Pick<GenerationCanvasState, 'nodes' | 'edges'>, node?: GenerationCanvasNode) {
  if (node?.meta?.storyboardKeyframe !== true || node.meta.storyboardDesignId !== undefined) return undefined
  const ids = selectShotIdentity(state, node.id).shotOwnerNodeIds
  return ids?.length === 1 ? selectCanvasNodeById(state, ids[0]) : undefined
}

/** 片库只持有节点 ID，标签自己订阅展示字段。拖动、进度更新不重画整排封面。 */
export function useDisplayShotLabel(target: GenerationCanvasNode | string) {
  const source = storyboardLabelSource(useWorkbenchStore(state => state.storyboardDesignsByDocumentId))
  const fields = useGenerationCanvasStore(useShallow(state => {
    const node = typeof target === 'string' ? selectCanvasNodeById(state, target) : target
    if (!node) return undefined
    const { kind, categoryId, meta, shotIndex } = node
    return { kind, categoryId, meta, shotIndex, frameOwner: selectFrameOwner(state, node) }
  }))
  return useMemo(() => resolveDisplayShotLabel(fields, source, fields?.frameOwner), [fields, source])
}
