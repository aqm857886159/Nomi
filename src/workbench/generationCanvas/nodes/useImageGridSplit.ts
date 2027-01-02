import React from 'react'
import type { GenerationCanvasNode, GenerationNodeResult } from '../model/generationCanvasTypes'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { persistNodeImageBlob } from '../adapters/persistNodeImage'
import { isProjectImportCancellation } from '../adapters/assetImportAdapter'
import type { ProjectExecutionContext } from '../../project/projectCanvasReadSurface'
import type { CropGridSize } from './render/ImageCropGridOverlay'
import { computeSplitLayout, type GridCell } from './render/cropGridGeometry'
import { IMAGE_EDIT_PHASE } from './localImageOpPhase'
import { withCanvasGestureContext } from '../events/canvasGestureContext'
import { continueCanvasUndoStep, isCanvasUndoStepUndone, pushUndoSnapshot, sealUndoStep } from '../events/canvasPatchHistory'
// 尺寸上下界与"卡片实际渲染多大"都从 nodeSizing 拿——这里再抄一份就是布局错位的温床。
import { computeMediaMetaPatch, MAX_NODE_WIDTH, MIN_NODE_WIDTH, resolveNodeVisualSize } from './nodeSizing'
import i18n from '../../../i18n'
import { isGenerationNodeBusy } from '../components/canvasProductionScope'
import { userFailureText } from '../../observability/userText'
import { clampNumber, cropBitmapRegion, decodeSourceBitmap } from './localImageBitmap'
import type { NodeInlineFailure } from './useNodeImageEditing'

// 切图任务自己持有选区及已落盘的节点：确认之后不再依赖选中态，失败了从这里接着切。
export type SplitProgress = {
  project: ProjectExecutionContext
  id: string
  sourceKey: string
  imageUrl: string
  grid: CropGridSize
  cells: GridCell[]
  frameWidth: number
  busy?: boolean
  nodeIds: Map<number, string>
  undoStep?: object
}

/**
 * 算「切好了」的格子，接着切、进度条和失败条上的张数都只问这里。
 * 平时照记下的算（用户单独删掉的那张不补）；那一批被撤销了，只认画布上还在的。
 */
function doneSlots(progress: SplitProgress): Map<number, string> {
  if (!progress.undoStep || !isCanvasUndoStepUndone(progress.undoStep)) return progress.nodeIds
  const live = new Set(useGenerationCanvasStore.getState().nodes.map((node) => node.id))
  return new Map([...progress.nodeIds].filter(([, id]) => live.has(id)))
}

type SplitHost = {
  node: GenerationCanvasNode
  visualWidth: number
  latestNodeSnapshot: () => Partial<Pick<GenerationCanvasNode, 'result' | 'status' | 'progress'>>
  sourceKeyOf: (result: GenerationCanvasNode['result']) => string
  clearPriorFailure: () => void
  setImageOpBusy: (busy: boolean) => void
  reportFeedback: (message: string) => void
  onInlineFailure?: (failure: NodeInlineFailure | null) => void
}

/** 确认过的多格切图：逐张落卡、失败可接着切。 */
export function useImageGridSplit({
  node, visualWidth, latestNodeSnapshot, sourceKeyOf, clearPriorFailure, setImageOpBusy, reportFeedback, onInlineFailure,
}: SplitHost): (progress: SplitProgress) => Promise<void> {
  const updateNode = useGenerationCanvasStore((state) => state.updateNode)
  const nodeId = node.id
  const nodeTitle = node.title
  const nodeCategoryId = node.categoryId
  const nodePositionX = node.position.x
  const nodePositionY = node.position.y

  // 按用户约定逐张出现。每张卡在素材已落盘后用一个完整的添加事件写入，失败保留原选区。
  const splitIntoTiles = React.useCallback(
    async (
      imageUrl: string, grid: CropGridSize, cells: GridCell[], frameWidth: number, progress: SplitProgress,
      project: ProjectExecutionContext, isOwnedEditRun: () => boolean,
    ) => {
      const createdAt = Date.now()
      const baseX = Math.round(nodePositionX + visualWidth + 40)
      const baseY = Math.round(nodePositionY)
      const blockWidth = clampNumber(visualWidth, MIN_NODE_WIDTH, MAX_NODE_WIDTH)
      // 点下去之前就被撤掉的批次：这一下接着切、另起一步。切的途中才撤掉的：停下。
      const undoneBeforeRun = progress.undoStep && isCanvasUndoStepUndone(progress.undoStep) ? progress.undoStep : undefined
      const write = (action: () => void) => {
        project.assertCurrent()
        const step = progress.undoStep
        const undone = Boolean(step && isCanvasUndoStepUndone(step))
        if (undone && step !== undoneBeforeRun) return false
        // 接不上原来那一步（撤掉了，或被后来的操作挤出了撤销记录）就另起一步。
        if (!step || undone || !continueCanvasUndoStep(step)) {
          // 另起一步会清掉重做栈，撤掉的格子从这时起才真的算没切。
          progress.nodeIds = doneSlots(progress)
          progress.undoStep = pushUndoSnapshot()
        }
        try {
          withCanvasGestureContext({ source: 'user', txnId: progress.id, suppressUndoBarriers: true }, action)
        } finally { sealUndoStep(progress.undoStep) }
        return true
      }
      const source = await decodeSourceBitmap(imageUrl)
      // 落点在切之前就定死（瓦片是"填进既定格位"，不是边切边挪）。尺寸**问壳要**：
      // resolveNodeVisualSize 是卡片实际渲染尺寸的唯一真相源（宽度有 240 地板价等一堆夹取规则）。
      // 自己按比例复刻一遍就会错位——上一版按 129px 步距摆、卡片却各渲染 240 宽，九张糊成一团。
      const tileSizes = cells.map((cell) => {
        const pixelAspect = (cell.w * source.width) / Math.max(1, cell.h * source.height)
        const width = clampNumber(Math.round((cell.w / Math.max(0.0001, frameWidth)) * blockWidth), MIN_NODE_WIDTH, MAX_NODE_WIDTH)
        const height = Math.max(1, Math.round(width / Math.max(0.0001, pixelAspect)))
        return resolveNodeVisualSize({
          kind: 'asset',
          size: { width, height },
          meta: { source: `image-grid-split-${grid.rows}x${grid.cols}`, previewHeight: height },
          result: { id: 'probe', type: 'image', url: 'probe', createdAt },
        })
      })
      const layout = computeSplitLayout(cells, tileSizes)
      const categoryId = nodeCategoryId || 'shots'
      try {
        project.assertCurrent()
        for (const [index, cell] of cells.entries()) {
          // A completed slot stays complete even after its card is deleted. Undo owns that deletion.
          if (doneSlots(progress).has(index)) continue
          if (!isOwnedEditRun()) return false
          const tile = await cropBitmapRegion(source, cell)
          project.assertCurrent()
          if (!isOwnedEditRun()) return false
          if (!tile) throw new Error('image split produced no tile')
          const stored = await persistNodeImageBlob(tile.blob, nodeId, `split-${progress.id}-${index}.png`, project)
          project.assertCurrent()
          if (!isOwnedEditRun()) return false
          // 存盘期间按了重做，这一格的卡已经回来了。
          if (doneSlots(progress).has(index)) continue
          const slot = layout[index]
          if (!write(() => {
            const result: GenerationNodeResult = {
              id: `image-split-${progress.id}-${index}`, type: 'image', ...stored.media, createdAt,
            }
            const node = useGenerationCanvasStore.getState().addNode({
              kind: 'asset', categoryId, initialResult: result,
              title: i18n.t('generationCommon.imageToolbar.tileTitle', {
                source: nodeTitle || i18n.t('generationCommon.imageToolbar.image'), index: index + 1,
              }),
              position: { x: baseX + slot.x, y: baseY + slot.y },
              size: { width: slot.width, height: slot.height },
              exactPosition: true, select: false,
              meta: {
                ...computeMediaMetaPatch({ resultType: result.type, meta: {}, width: tile.width, height: tile.height })?.meta,
                source: `image-grid-split-${grid.rows}x${grid.cols}`, sourceNodeId: nodeId, localOnly: stored.localOnly,
                ...(stored.localOnly ? {} : { uploadStatus: 'uploaded' }),
                gridRows: grid.rows, gridColumns: grid.cols, gridRow: cell.row, gridColumn: cell.column,
                previewHeight: slot.height,
              },
            })
            progress.nodeIds.set(index, node.id)
          })) return false
        }
      } finally {
        source.close()
      }
      if (!isOwnedEditRun()) return false
      const store = useGenerationCanvasStore.getState()
      const placedIds = new Set(progress.nodeIds.values())
      const nodeIds = store.nodes.filter(node => placedIds.has(node.id)).map(node => node.id)
      if (nodeIds.length < 2) return true
      return write(() => {
        store.createGroup(categoryId, i18n.t('generationCommon.imageToolbar.tileGroupName', {
          rows: grid.rows, cols: grid.cols, source: nodeTitle || i18n.t('generationCommon.imageToolbar.image'),
        }), { nodeIds })
      })
    },
    [nodeCategoryId, nodeId, nodePositionX, nodePositionY, nodeTitle, visualWidth],
  )

  const runConfirmedSplit = React.useCallback(async function runConfirmedSplit(progress: SplitProgress) {
    const { project, sourceKey, grid, cells, imageUrl, frameWidth, id } = progress
    const stillOwnsSource = (latest = latestNodeSnapshot()) => sourceKeyOf(latest.result) === sourceKey
    const previous = latestNodeSnapshot()
    if (progress.busy || project.signal.aborted || !stillOwnsSource(previous) ||
        isGenerationNodeBusy(useGenerationCanvasStore.getState().nodes.find((candidate) => candidate.id === nodeId))) return
    progress.busy = true
    const runId = `image-split-${id}`
    const isOwnedEditRun = () => {
      const latest = latestNodeSnapshot()
      return latest.status === 'running' && latest.progress?.runId === runId && stillOwnsSource(latest)
    }
    let finished = false
    let error: unknown
    try {
      project.assertCurrent()
      clearPriorFailure()
      setImageOpBusy(true)
      const now = Date.now()
      updateNode(nodeId, { status: 'running', progress: {
        runId, taskKind: 'asset', updatedAt: now,
        report: { phase: IMAGE_EDIT_PHASE, message: i18n.t('generationCommon.imageToolbar.splitting'),
          percent: Math.round(doneSlots(progress).size / cells.length * 100), updatedAt: now },
      } }, { persist: false, emit: false })
      finished = await splitIntoTiles(imageUrl, grid, cells, frameWidth, progress, project, isOwnedEditRun)
      project.assertCurrent()
    } catch (failure) {
      if (project.signal.aborted || isProjectImportCancellation(failure)) return
      error = failure
    } finally {
      progress.busy = false
      if (!project.signal.aborted) {
        const latest = latestNodeSnapshot()
        if (latest.progress?.runId === runId) {
          updateNode(nodeId, { status: latest.status === 'running' ? previous.status || 'success' : latest.status, progress: undefined }, { persist: false, emit: false })
        }
        setImageOpBusy(false)
      }
    }
    if (finished || project.signal.aborted || !stillOwnsSource()) return
    const detail = error ? userFailureText('generationCommon.imageToolbar.editFailed', error, null) : ''
    const currentMessage = () => {
      const done = doneSlots(progress).size
      return [i18n.t('generationCommon.imageToolbar.splitIncomplete', { done, remaining: cells.length - done }), detail].filter(Boolean).join(' ')
    }
    const message = currentMessage()
    if (onInlineFailure) onInlineFailure({ message, currentMessage, retryLabel: i18n.t('generationCommon.imageToolbar.resumeSplit'), onRetry: () => runConfirmedSplit(progress) })
    else reportFeedback(message)
  }, [clearPriorFailure, latestNodeSnapshot, nodeId, onInlineFailure, reportFeedback, setImageOpBusy, sourceKeyOf, splitIntoTiles, updateNode])

  return runConfirmedSplit
}
