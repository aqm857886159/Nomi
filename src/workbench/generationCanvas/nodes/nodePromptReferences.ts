import type { HostReferenceChange, PromptReferenceHost } from '../../assets/promptReferenceHistory'
import { calledName, parsePromptSegments } from '../../assets/promptMentions'
import { shotPromptOfNode } from '../../creation/storyboard/exec/storyboardNodeBinding'
import { useWorkbenchStore } from '../../workbenchStore'
import { MENTION_SLOT_BY_MEDIA } from '../model/canvasReferenceConnection'
import { nodeReferenceArm } from '../runner/nodeReferenceLayout'
import { useGenerationQueueStore } from '../runner/generationQueueStore'
import { applyCanvasAutoReference, asOneCanvasStep, canvasCallSheet, isReferenceTargetBusy, removalWrittenWith, withDismissedReferences } from '../store/canvasAutoReference'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { referenceChangeBetween, type ReferenceChange } from '../store/referenceChange'
import { effectiveArchetypeMode } from './controls/archetypeMeta'
import { referenceSlotStorage } from '../runner/referencePlacementCore'
import { takeFromArray } from './controls/referenceWrites'
import { currentReferenceMedia } from './mentionCandidates'
import type { NodeWriteAccess } from './nodeWriteAccess'

const read = () => useGenerationCanvasStore.getState()

/** 这一镜写好的字，图的记号换成图的名字；名字就写在记号前面的不重复写。 */
function shotWords(nodeId: string, called: PromptReferenceHost['called']): string {
  const { nodes } = read()
  const node = nodes.find((candidate) => candidate.id === nodeId)
  const prompt = node ? shotPromptOfNode(node, Object.values(useWorkbenchStore.getState().storyboardDesignsByDocumentId).flat()) : ''
  return parsePromptSegments(prompt).reduce((words, segment) => {
    if (segment.type === 'text') return words + segment.value
    const name = called[segment.url] ?? calledName(nodes.find((candidate) => candidate.result?.url === segment.url)?.title ?? '')
    return words.endsWith(name) ? words : words + name
  }, '')
}
const replayable = (change: ReferenceChange | null): HostReferenceChange | null => change && {
  replay: (direction) => read().replayReferenceChange(change, direction === 'undo' ? 'inverse' : 'forward'),
}

/** 画布卡的提示词框怎么管参考：线、上传的参考、跟着变的设置和字一起进同一步。 */
export function nodePromptReferences(nodeId: string, access: NodeWriteAccess, called: PromptReferenceHost['called']): PromptReferenceHost {
  const connect: PromptReferenceHost['connect'] = (images) => applyCanvasAutoReference(nodeId, images)
  const release = (url: string) => {
    const { nodes, edges, disconnectEdge } = read()
    const node = access.latestNode(nodeId)
    // 只收回 @ 能连上的那几格。换到首尾帧以后，同一张图占着首帧格，那是另一个选择。
    const reference = node && currentReferenceMedia(node, nodes, edges).find((item) => item.url === url)
    const storage = reference && referenceSlotStorage({ kind: MENTION_SLOT_BY_MEDIA[reference.kind] })
    if (!node || !reference || !storage) return
    const arm = nodeReferenceArm(node.meta)
    takeFromArray({
      node,
      archMode: arm.kind === 'archetype' ? effectiveArchetypeMode(arm.archetype, node, { nodes, edges }).mode : null,
      latestNode: access.latestNode,
      updateNode: access.updateNode,
      getLatestMeta: () => access.latestNode(nodeId)?.meta ?? {},
      // 整组连进来的只断这一张，别的留下。
      storeDisconnectEdge: (edgeId) => disconnectEdge(edgeId, { scope: 'parameter' }),
    }, storage.metaKey, reference.index - 1, 'keep')
  }
  return {
    called,
    sheet() {
      const sheet = canvasCallSheet(read().nodes, read().edges, nodeId, isReferenceTargetBusy(useGenerationQueueStore.getState(), nodeId))
      // 「图2」换成的名字和头像上写的是同一个：上传来的图没有卡名，不能把文件地址写进字里。
      return sheet && { ...sheet, shot: shotWords(nodeId, called), references: sheet.references.map((image) => ({ ...image, name: called[image.url] ?? image.name })) }
    },
    connect,
    gesture: asOneCanvasStep,
    record(run) {
      const before = read()
      run()
      return replayable(referenceChangeBetween(nodeId, before, read()))
    },
    removedOutside() {
      const node = access.latestNode(nodeId)
      return node ? replayable(removalWrittenWith(node)) : null
    },
    remove(urls) {
      urls.forEach(release)
      const node = access.latestNode(nodeId)
      if (node) access.updateNode(nodeId, { meta: withDismissedReferences(node, read().nodes, urls) })
    },
    swap(url, image) {
      release(url)
      return connect([image])[0] ?? null
    },
  }
}
