import type { PromptReferenceHost } from '../../assets/promptReferenceHistory'
import { withCanvasGestureContext } from '../events/canvasGestureContext'
import { MENTION_SLOT_BY_MEDIA } from '../model/canvasReferenceConnection'
import { nodeReferenceArm } from '../runner/nodeReferenceLayout'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { recordReferenceChange } from '../store/referenceChange'
import { effectiveArchetypeMode, referenceSlotStorage } from './controls/archetypeMeta'
import { removeFromArray } from './controls/referenceWrites'
import { currentReferenceMedia } from './mentionCandidates'
import type { NodeWriteAccess } from './nodeWriteAccess'

const read = () => useGenerationCanvasStore.getState()

/** 画布卡的提示词框怎么管参考：线、上传的参考、跟着变的设置和字一起进同一步。 */
export function nodePromptReferences(nodeId: string, access: NodeWriteAccess): PromptReferenceHost {
  return {
    gesture(run) {
      read().captureHistory()
      withCanvasGestureContext({ source: 'user', txnId: crypto.randomUUID(), suppressUndoBarriers: true }, run)
    },
    record(run) {
      const change = recordReferenceChange(read, nodeId, run)
      return change && { replay: (direction) => read().replayReferenceChange(change, direction === 'undo' ? 'inverse' : 'forward') }
    },
    remove(urls) {
      for (const url of urls) {
        const { nodes, edges, disconnectEdge } = read()
        const node = access.latestNode(nodeId)
        // 只收回 @ 能连上的那几格。换到首尾帧以后，同一张图占着首帧格，那是另一个选择。
        const reference = node && currentReferenceMedia(node, nodes, edges).find((item) => item.url === url)
        const storage = reference && referenceSlotStorage({ kind: MENTION_SLOT_BY_MEDIA[reference.kind] })
        if (!node || !reference || !storage) continue
        const arm = nodeReferenceArm(node.meta)
        removeFromArray({
          node,
          archMode: arm.kind === 'archetype' ? effectiveArchetypeMode(arm.archetype, node, { nodes, edges }).mode : null,
          latestNode: access.latestNode,
          updateNode: access.updateNode,
          getLatestMeta: () => access.latestNode(nodeId)?.meta ?? {},
          // 整组连进来的只断这一张，别的留下。
          storeDisconnectEdge: (edgeId) => disconnectEdge(edgeId, { scope: 'parameter' }),
        }, storage.metaKey, reference.index - 1, 'keep')
      }
    },
  }
}
