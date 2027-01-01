// 画布卡片提示词框外面那一层撤销：框里撤到头了撤画布；框里撤字写回来的那一笔，画布不再记一遍。
import type { NomiEditorOwner } from '../../common/useNomiRichTextEditor'
import { withCanvasGestureContext } from '../events/canvasGestureContext'
import { closeUndoStep } from '../events/canvasPatchHistory'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'

export const canvasBeyondPrompt: NonNullable<NomiEditorOwner<string>['outerHistory']> = {
  replay(run) {
    closeUndoStep()
    withCanvasGestureContext({ source: 'user', txnId: crypto.randomUUID(), suppressUndoBarriers: true }, run)
  },
  undo: () => useGenerationCanvasStore.getState().undo(),
  redo: () => useGenerationCanvasStore.getState().redo(),
}
