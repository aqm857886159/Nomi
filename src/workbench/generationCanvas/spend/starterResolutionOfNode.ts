import type { StarterVideoResolution } from '../../../../electron/shared/contracts/generationModelDefaultsContract'
import { starterResolutionInMeta } from '../../../../electron/shared/generationAutoPolicy'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { nodeSelectedModelAddress } from '../nodes/controls/parameterControlModel'
import { isProjectExecutionContextCurrent, withProjectAction } from '../../project/projectCanvasReadSurface'
import { runWhenCanvasWriteBoundarySettled } from '../events/canvasWriteBoundary'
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
export function switchStarterResolution(
  projectId: string, nodeIds: readonly string[], resolution: StarterVideoResolution, ownsTier: () => boolean,
): void {
  const apply = (): void => {
    const state = useGenerationCanvasStore.getState()
    if (!ownsTier() || !state.isReady || state.projectId !== projectId) return
    const updates = nodeIds.flatMap((nodeId) => {
      const node = selectCanvasNodeById(state, nodeId)
      const now = starterResolutionOfNode(node)
      return node && now && now !== resolution ? [{ nodeId, patch: { meta: withStarterResolution(node, resolution).meta } }] : []
    })
    if (updates.length) state.updateNodes(updates)
  }
  try {
    apply()
  } catch (error) {
    if ((error as Error | null)?.message !== 'Canvas proposal receipt commit is in progress') throw error
    // 只有跨收据等待才需要保留打开代。此刻同步取得，重开同名项目后不能再领一次。
    withProjectAction((project) => {
      if (project.binding.projectId !== projectId) return
      runWhenCanvasWriteBoundarySettled(() => {
        if (isProjectExecutionContextCurrent(project)) apply()
      })
    })
  }
}
