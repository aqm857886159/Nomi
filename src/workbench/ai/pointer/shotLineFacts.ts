import React from 'react'
import { readShotDialogue } from '../../../../electron/shared/storyboard/shotDialogue'
import { sortEdgesByOrder } from '../../generationCanvas/model/graphOps'
import { resolveLightweightNodePreview } from '../../generationCanvas/components/canvasNodeLevelOfDetail'
import { getUnpickedVideoResolution, subscribeGenerationModelDefaults } from '../../generationCanvas/model/generationModelDefaults'
import type { GenerationCanvasNode } from '../../generationCanvas/model/generationCanvasTypes'
import { starterResolutionOfNode } from '../../generationCanvas/spend/starterResolutionOfNode'
import { selectCanvasNodeById } from '../../generationCanvas/store/canvasNodeGenerationIndex'
import type { GenerationCanvasState } from '../../generationCanvas/store/canvasStoreTypes'
import { useGenerationCanvasStore } from '../../generationCanvas/store/generationCanvasStore'

/** 这一组写不写成「谁、第几条、说什么」：和确认卡上那两格同一个判据，老用户、都点过型号、只出图的那几组照旧。 */
export function useShowsShotLines(nodeIds: readonly string[]): boolean {
  const unpicked = React.useSyncExternalStore(subscribeGenerationModelDefaults, getUnpickedVideoResolution, getUnpickedVideoResolution)
  return useGenerationCanvasStore((state) => unpicked !== null
    && nodeIds.some((nodeId) => starterResolutionOfNode(selectCanvasNodeById(state, nodeId)) !== null))
}

/** 这一行写什么：有人说话写原话，没有就写画面（提示词的头一句）。 */
export function shotLineWords(node: GenerationCanvasNode | undefined): Readonly<{ said: string }> | Readonly<{ scene: string }> {
  const said = readShotDialogue(node?.meta?.dialogue)?.words.trim()
  return said ? { said } : { scene: (node?.prompt ?? '').trim().split('\n')[0]!.trim() }
}

/** 还没出画面时那张小图：说话的那个人；认不出是谁就用连着的第一张图，一张都没有就是空串（照旧画种类图标）。 */
export function shotLineReferenceImage(state: Pick<GenerationCanvasState, 'nodes' | 'edges'>, nodeId: string): string {
  const speaker = readShotDialogue(selectCanvasNodeById(state, nodeId)?.meta?.dialogue)?.speaker
  const images = sortEdgesByOrder(state.edges.filter((edge) => edge.target === nodeId)).flatMap((edge) => {
    const source = selectCanvasNodeById(state, edge.source)
    const preview = source?.result?.type === 'image' ? resolveLightweightNodePreview(source) : null
    return source && preview ? [{ title: source.title ?? '', src: preview.src }] : []
  })
  return (images.find((image) => speaker && image.title.includes(speaker)) ?? images[0])?.src ?? ''
}
