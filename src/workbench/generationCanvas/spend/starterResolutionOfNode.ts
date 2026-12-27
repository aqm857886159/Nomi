import type { StarterVideoResolution } from '../../../../electron/shared/contracts/generationModelDefaultsContract'
import { starterResolutionInMeta } from '../../../../electron/shared/generationAutoPolicy'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { nodeSelectedModelAddress } from '../nodes/controls/parameterControlModel'
import { whenCanvasWriteBoundarySettled } from '../events/canvasWriteBoundary'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { selectCanvasNodeById } from '../store/canvasNodeGenerationIndex'

/** 这个节点此刻停在便宜档的哪一格；不归两格管的 = null。 */
export function starterResolutionOfNode(node: GenerationCanvasNode | undefined): StarterVideoResolution | null {
  return node?.meta ? starterResolutionInMeta(node.meta, nodeSelectedModelAddress(node.meta)) : null
}

/** 换成那一格之后的节点：只动清晰度这一个参数。问价和真换用的是同一个写法。 */
export function withStarterResolution(node: GenerationCanvasNode, resolution: StarterVideoResolution): GenerationCanvasNode {
  return { ...node, meta: { ...node.meta, resolution } }
}

/**
 * 卡上点一格：把这几镜里归两格管的一起换过去，一次撤销就退得回来。写的是节点自己的清晰度，和在节点上改是同一个地方，
 * 所以卡上的价、发出去的请求、节点上显示的都跟着它。画布正在收一份提议的那一瞬写不进去，等它收完再写。
 */
export async function switchStarterResolution(nodeIds: readonly string[], resolution: StarterVideoResolution): Promise<void> {
  const state = useGenerationCanvasStore.getState()
  const updates = nodeIds.flatMap((nodeId) => {
    const node = selectCanvasNodeById(state, nodeId)
    const now = starterResolutionOfNode(node)
    return node && now && now !== resolution ? [{ nodeId, patch: { meta: withStarterResolution(node, resolution).meta } }] : []
  })
  if (updates.length === 0) return
  try {
    state.updateNodes(updates)
  } catch (error) {
    if ((error as Error | null)?.message !== 'Canvas proposal receipt commit is in progress') throw error
    await whenCanvasWriteBoundarySettled()
    await switchStarterResolution(nodeIds, resolution)
  }
}
