// 画布卡提示词框的 owner，和框外面那一层撤销：框里撤到头了撤画布；框里撤字写回来的那一笔，画布不再记一遍。
import React from 'react'

import type { NomiEditorOwner } from '../../common/useNomiRichTextEditor'
import { withCanvasGestureContext } from '../events/canvasGestureContext'
import { canvasPromptRestores, closeUndoStep } from '../events/canvasPatchHistory'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { promptPatch } from '../store/canvasAutoReference'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'

export const canvasBeyondPrompt: NonNullable<NomiEditorOwner<string>['outerHistory']> = {
  replay(run) {
    closeUndoStep()
    withCanvasGestureContext({ source: 'user', txnId: crypto.randomUUID(), suppressUndoBarriers: true }, run)
  },
  undo: () => useGenerationCanvasStore.getState().undo(),
  redo: () => useGenerationCanvasStore.getState().redo(),
}

/** 画布 store 里这个节点此刻的 prompt（不是渲染快照 prop），编辑写回这个节点。 */
export function useCanvasPromptOwner({ nodeId, inFlow, latestNode, updateNode }: {
  nodeId: string
  inFlow: boolean
  latestNode: (nodeId: string) => GenerationCanvasNode | undefined
  updateNode: (nodeId: string, patch: Partial<GenerationCanvasNode>) => void
}): NomiEditorOwner<string> {
  return React.useMemo(() => ({
    id: nodeId,
    get history() { return String(canvasPromptRestores(nodeId)) },
    // 只有画布上的卡：列表详情里看不见画布，撤到头就停。
    outerHistory: inFlow ? undefined : canvasBeyondPrompt,
    subscribe: useGenerationCanvasStore.subscribe,
    getSnapshot: () => latestNode(nodeId)?.prompt || '',
    write: (next) => {
      const live = latestNode(nodeId)
      if (live) updateNode(nodeId, promptPatch(live, useGenerationCanvasStore.getState().nodes, next))
    },
  }), [inFlow, latestNode, nodeId, updateNode])
}
