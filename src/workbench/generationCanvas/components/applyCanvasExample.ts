import { setGenerationPageLayerTenantOpen } from '../../generation/pageLayerContext'
import { useWorkbenchStore } from '../../workbenchStore'
import { occupiedSize } from '../store/resolveInsertionPosition'
import { NODE_RENDER_SAFETY } from '../../../../electron/shared/canvas/canvasNodeLayout'
import { completeNodeConnection } from '../nodes/completeNodeConnection'
import { requestNodePromptFocus, requestNodeToolbarFocus } from '../nodes/nodePromptFocus'
import { resolveRingMenuPlacement } from '../quickActions/connectionMenuModel'
import { runAsSingleUndoStep } from '../quickActions/nodeInputActions'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import type { PreparedCanvasExample } from './canvasExampleAssets'
import { showCanvasExamples } from './canvasExamplesModel'
import { addAssetLibraryNode } from './canvasStageDrop'

const canvas = () => useGenerationCanvasStore.getState()

/** 导入等待期间可能已切分类、拖入文件或换了项目。调用方还要守住项目和可写挂载。 */
export function canvasStillEmpty(): boolean {
  return showCanvasExamples(useWorkbenchStore.getState().activeCategoryId, canvas().nodes.length, false)
}

/** 只有同步的画布操作进撤销组。不调用模型、报价、任务调度或主时间轴。 */
export function applyCanvasExample(example: PreparedCanvasExample, position: { x: number; y: number }): void {
  if (!canvasStillEmpty()) return
  runAsSingleUndoStep(`canvas-example-${example.id}-${Date.now()}`, () => {
    if ('meta' in example) {
      const kind = example.id === 'stage3d' ? 'director' : 'clip'
      const node = canvas().addNode({ kind, categoryId: 'shots', meta: example.meta, select: true })
      if (kind === 'director') setGenerationPageLayerTenantOpen('director', node.id, true)
      return
    }
    const sourceId = addAssetLibraryNode(example.source, position, 'shots')
    const source = canvas().nodes.find(node => node.id === sourceId)
    if (!source) return
    if (example.id === 'sample') {
      addAssetLibraryNode(example.film, resolveRingMenuPlacement(source, 'right', 'asset'), 'shots')
      canvas().clearSelection()
      return
    }
    if (!('prompts' in example)) {
      canvas().selectNode(sourceId)
      requestNodeToolbarFocus(sourceId, example.id === 'fix' ? 'refine' : 'shot-cuts')
      return
    }
    const kind = example.id === 'move' ? 'video' : 'image'
    const origin = resolveRingMenuPlacement(source, 'right', kind)
    const pitch = occupiedSize({ kind }).height + NODE_RENDER_SAFETY
    const targets = canvas().addNodes(example.prompts.map((prompt, index) => ({
      kind, categoryId: 'shots', prompt, select: false,
      position: { x: origin.x, y: origin.y + (index - (example.prompts.length - 1) / 2) * pitch },
    })))
    for (const target of targets) {
      canvas().startConnection(sourceId, 'right')
      completeNodeConnection(target.id)
    }
    if (example.id === 'move' && targets[0]) {
      canvas().selectNode(targets[0].id)
      requestNodePromptFocus(targets[0].id)
    } else {
      canvas().selectNode(sourceId)
    }
  })
}
