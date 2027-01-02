import React from 'react'
import type { GenerationCanvasNode, GenerationNodeResult } from '../model/generationCanvasTypes'
import { appendNodeResultVersion } from '../model/nodeResultLifecycle'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { nodePreservedResultFailure } from '../store/nodeRunOutcome'
import { persistNodeImageBlob } from '../adapters/persistNodeImage'
import { isProjectImportCancellation } from '../adapters/assetImportAdapter'
import { withProjectAction, type ProjectExecutionContext } from '../../project/projectCanvasReadSurface'
import type { CropGridResult, CropGridSize } from './render/ImageCropGridOverlay'
import { computeGridCells, computeSplitLayout, type GridCell } from './render/cropGridGeometry'
import { removeBackgroundBlob } from '../../../lib/removeBackground'
import { IMAGE_EDIT_PHASE, REMOVE_BACKGROUND_PHASE, REMOVE_BACKGROUND_RESULT_ID_PREFIX, removeBackgroundFailureMessage, removeBackgroundProgressMessage } from './localImageOpPhase'
import { withCanvasGestureContext } from '../events/canvasGestureContext'
import { continueCanvasUndoStep, pushUndoSnapshot, sealUndoStep } from '../events/canvasPatchHistory'
// 尺寸上下界与"卡片实际渲染多大"都从 nodeSizing 拿——这里再抄一份就是布局错位的温床。
import { computeMediaMetaPatch, MAX_NODE_WIDTH, MIN_NODE_WIDTH, resolveNodeVisualSize } from './nodeSizing'
import i18n from '../../../i18n'
import { userFailureText } from '../../observability/userText'

// 裁切 / 旋转 / 网格切分统一产 PNG **Blob**，落盘换 nomi-local:// 之后才写 store。
//
// 根因笔记（2026-08-20「九宫格直接卡死」，取证见 docs/plan/2026-08-20-grid-split-freeze.md）：
// 旧管线每个 cell 都 new Image() 重新解码整张源图、再 canvas.toDataURL 同步编码成 base64，
// 9 段 base64 先塞进 store 再逐个落盘替换 —— 主线程连冻 1.6s（9 次同步 PNG 编码就占 700ms），
// 且 1+9 次 updateNode 每次都被 emitCanvasGesture 做 JSON 深拷贝，共 60MB 走一遍 JSON。
// 现在三件事都堵在源头：源图只解码一次；裁剪+编码交给 createImageBitmap/convertToBlob（不占主线程）；
// store 只收落盘后的门牌号。切图确认后，任务自己持有选区及已落盘的节点。
const PNG_TYPE = 'image/png'

type EditedTile = { blob: Blob; width: number; height: number }
type SplitProgress = {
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

/** 源图解码一次，所有 cell 共用这一张位图（旧管线是每格重解一次整图）。 */
async function decodeSourceBitmap(url: string): Promise<ImageBitmap> {
  return createImageBitmap(await loadImageForCanvas(url))
}

/** OffscreenCanvas → PNG Blob。convertToBlob 是异步的，编码不占主线程（toDataURL 是同步的，占）。 */
async function canvasToPngBlob(canvas: OffscreenCanvas, width: number, height: number): Promise<EditedTile | null> {
  const blob = await canvas.convertToBlob({ type: PNG_TYPE })
  return blob ? { blob, width, height } : null
}

/** 从已解码的源位图上裁一格（归一化坐标 → 像素）。 */
async function cropBitmapRegion(source: ImageBitmap, rect: { x: number; y: number; w: number; h: number }): Promise<EditedTile | null> {
  const sx = clampNumber(Math.round(rect.x * source.width), 0, source.width - 1)
  const sy = clampNumber(Math.round(rect.y * source.height), 0, source.height - 1)
  const sw = clampNumber(Math.round(rect.w * source.width), 1, source.width - sx)
  const sh = clampNumber(Math.round(rect.h * source.height), 1, source.height - sy)
  const canvas = new OffscreenCanvas(sw, sh)
  const context = canvas.getContext('2d')
  if (!context) return null
  context.drawImage(source, sx, sy, sw, sh, 0, 0, sw, sh)
  return canvasToPngBlob(canvas, sw, sh)
}

/** 旋转 / 翻转：同一条 Blob 管线（不留第二个 base64 入口）。 */
async function transformBitmap(source: ImageBitmap, op: ImageTransformOp): Promise<EditedTile | null> {
  const rotated = op === 'rotate-left' || op === 'rotate-right'
  const width = rotated ? source.height : source.width
  const height = rotated ? source.width : source.height
  const canvas = new OffscreenCanvas(width, height)
  const context = canvas.getContext('2d')
  if (!context) return null
  if (rotated) {
    context.translate(width / 2, height / 2)
    context.rotate(op === 'rotate-right' ? Math.PI / 2 : -Math.PI / 2)
    context.drawImage(source, -source.width / 2, -source.height / 2)
  } else if (op === 'flip-h') {
    context.translate(source.width, 0)
    context.scale(-1, 1)
    context.drawImage(source, 0, 0)
  } else {
    context.translate(0, source.height)
    context.scale(1, -1)
    context.drawImage(source, 0, 0)
  }
  return canvasToPngBlob(canvas, width, height)
}


// 图片本地编辑（切图 / 裁剪 / 旋转翻转）从 BaseGenerationNode 抽出（A1.5 接缝）。
// 图片类与素材类节点都复用这一处；以后新增图片编辑功能只动这里 + ImageQuickActionsToolbar，
// 不碰壳、不碰生成逻辑。编辑产物统一写回当前节点历史堆叠，并切为主图。

// 切图入口是浮条「宫格 ▾」给的 {rows, cols}；裁剪是 {1,1}。统一由可调框处理（见 CropGridSize）。
export type ImageTransformOp = 'rotate-left' | 'rotate-right' | 'flip-h' | 'flip-v'

function clampNumber(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value))
}

function imageGridTileNodeSize(
  width: number,
  height: number,
  preferredWidth: number,
): { width: number; height: number; previewHeight: number } | null {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return null
  const aspectRatio = width / height
  const nodeWidth = clampNumber(preferredWidth, MIN_NODE_WIDTH, MAX_NODE_WIDTH)
  const previewHeight = Math.max(1, Math.round(nodeWidth / aspectRatio))
  return { width: nodeWidth, height: previewHeight, previewHeight }
}

function loadImageForCanvas(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image()
    image.onload = () => resolve(image)
    image.onerror = () => reject(new Error('Unable to load image.'))
    if (!url.startsWith('data:') && !url.startsWith('blob:')) {
      image.crossOrigin = 'anonymous'
    }
    image.src = url
  })
}

export type NodeInlineFailure = Readonly<{
  message: string
  onRetry?: () => void
  retryLabel?: string
}>

/** 节点当前展示版本的稳定标识（节点 id + 主结果 id/url），供版本切换清提示与异步抠图防竞态共用。 */
export function nodeActiveResultKey(node: Pick<GenerationCanvasNode, 'id' | 'result'> | undefined): string {
  return `${node?.id ?? ''}:${node?.result?.id ?? ''}:${node?.result?.url ?? ''}`
}

/** 画布卡与列表详情共用的内联提示自动清理：进入排队/生成、打开白板、切主图版本或新增出边时清本地反馈，白板/出边顺带清保留的旧错误。 */
export function useNodeNoticeAutoClear(
  node: GenerationCanvasNode | undefined,
  whiteboardOpen: boolean,
  onClear: () => void,
  hasNotice = false,
): void {
  const resultKey = nodeActiveResultKey(node)
  const prevResultKeyRef = React.useRef(resultKey)
  React.useEffect(() => {
    const resultChanged = resultKey !== prevResultKeyRef.current
    prevResultKeyRef.current = resultKey
    if (!node) {
      if (resultChanged) onClear()
      return
    }
    if (node.status === 'queued' || node.status === 'running' || whiteboardOpen || resultChanged) {
      onClear()
      if (whiteboardOpen && nodePreservedResultFailure(node)) {
        useGenerationCanvasStore.getState().dismissNodeError(node.id)
      }
    }
  }, [node, onClear, resultKey, whiteboardOpen])

  const nodeId = node?.id
  const activeNotice = Boolean(hasNotice || (node && nodePreservedResultFailure(node)))
  React.useEffect(() => {
    if (!activeNotice || !nodeId) return
    const countOutgoing = (edges: readonly { source: string }[]) =>
      edges.reduce((count, edge) => (edge.source === nodeId ? count + 1 : count), 0)
    let prevCount = countOutgoing(useGenerationCanvasStore.getState().edges)
    return useGenerationCanvasStore.subscribe((state, prev) => {
      if (state.edges === prev.edges) return
      const nextCount = countOutgoing(state.edges)
      if (nextCount > prevCount) {
        onClear()
        const current = state.nodes.find((item) => item.id === nodeId)
        if (current && nodePreservedResultFailure(current)) {
          useGenerationCanvasStore.getState().dismissNodeError(nodeId)
        }
      }
      prevCount = nextCount
    })
  }, [activeNotice, nodeId, onClear])
}

export type NodeImageEditing = {
  /** 当前打开的可调框：null=未开，{1,1}=裁剪，其余=切成 rows×cols 张。 */
  editGrid: CropGridSize | null
  /** 浮层上报的当前取景框：确认条读它（确认/取消由浮层之外的动作条触发）。 */
  draft: CropGridResult | null
  reportDraft: (draft: CropGridResult) => void
  openEdit: (gridSize: CropGridSize) => void
  cancelEdit: () => void
  imageOpBusy: boolean
  handleEditConfirm: (result: CropGridResult) => Promise<void>
  handleImageTransform: (op: ImageTransformOp) => Promise<void>
  handleRemoveBackground: () => Promise<void>
}

export function useNodeImageEditing(
  node: GenerationCanvasNode,
  visualSize: { width: number; height: number },
  reportFeedback: (message: string) => void,
  onDismissFeedback?: () => void,
  onInlineFailure?: (failure: NodeInlineFailure | null) => void,
): NodeImageEditing {
  const updateNode = useGenerationCanvasStore((state) => state.updateNode)
  const [editGrid, setEditGrid] = React.useState<CropGridSize | null>(null)
  const [draft, setDraft] = React.useState<CropGridResult | null>(null)
  const [imageOpBusy, setImageOpBusy] = React.useState(false)
  const clearPriorFailure = React.useCallback(() => {
    onDismissFeedback?.()
    onInlineFailure?.(null)
    const current = useGenerationCanvasStore.getState().nodes.find((candidate) => candidate.id === node.id)
    if (current?.result?.url && current.error) useGenerationCanvasStore.getState().dismissNodeError(node.id)
  }, [node.id, onDismissFeedback, onInlineFailure])
  const openEdit = React.useCallback((gridSize: CropGridSize) => {
    clearPriorFailure()
    setEditGrid(gridSize)
  }, [clearPriorFailure])
  const cancelEdit = React.useCallback(() => {
    setEditGrid(null)
    setDraft(null)
  }, [])
  const reportDraft = React.useCallback((next: CropGridResult) => setDraft(next), [])

  const visualWidth = visualSize.width
  const nodeId = node.id
  const nodeResult = node.result
  const nodeMeta = node.meta
  const nodeStatus = node.status
  const nodeTitle = node.title
  const nodeCategoryId = node.categoryId
  const nodePositionX = node.position.x
  const nodePositionY = node.position.y

  // 编辑操作跨多个 await（解码/落盘/抠图 CDN），期间节点可能被新一轮生成写入——
  // 写回前必须重读 store 里的最新 result/history/meta；渲染期闭包快照（nodeResult/
  // nodeMeta）只可用于发起前的同步读，await 后整体写回会覆盖丢新结果/历史（PR #710 根因）。
  const latestNodeSnapshot = React.useCallback(() => {
    const latest = useGenerationCanvasStore.getState().nodes.find((candidate) => candidate.id === nodeId)
    return {
      result: latest?.result,
      history: latest?.history,
      resultVersionMax: latest?.resultVersionMax,
      meta: latest?.meta,
      status: latest?.status,
      progress: latest?.progress,
    }
  }, [nodeId])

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
      const write = (action: () => void) => {
        project.assertCurrent()
        if (!progress.undoStep) progress.undoStep = pushUndoSnapshot()
        else if (!continueCanvasUndoStep(progress.undoStep)) {
          // The user undid the partial batch while the next file was being saved.
          progress.undoStep = undefined
          return false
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
          if (progress.nodeIds.has(index)) continue
          if (!isOwnedEditRun()) return false
          const tile = await cropBitmapRegion(source, cell)
          project.assertCurrent()
          if (!isOwnedEditRun()) return false
          if (!tile) throw new Error('image split produced no tile')
          const stored = await persistNodeImageBlob(tile.blob, nodeId, `split-${progress.id}-${index}.png`, project)
          project.assertCurrent()
          if (!isOwnedEditRun()) return false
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
    const stillOwnsSource = (latest = latestNodeSnapshot()) => nodeActiveResultKey({ id: nodeId, result: latest.result }) === sourceKey
    const previous = latestNodeSnapshot()
    if (progress.busy || project.signal.aborted || !stillOwnsSource(previous) ||
        previous.status === 'queued' || previous.status === 'running') return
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
          percent: Math.round(progress.nodeIds.size / cells.length * 100), updatedAt: now },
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
    const done = progress.nodeIds.size
    const count = i18n.t('generationCommon.imageToolbar.splitIncomplete', { done, remaining: cells.length - done })
    const detail = error ? userFailureText('generationCommon.imageToolbar.editFailed', error, null) : ''
    const message = [count, detail].filter(Boolean).join(' ')
    if (onInlineFailure) onInlineFailure({ message, retryLabel: i18n.t('generationCommon.imageToolbar.resumeSplit'), onRetry: () => runConfirmedSplit(progress) })
    else reportFeedback(message)
  }, [clearPriorFailure, latestNodeSnapshot, nodeId, onInlineFailure, reportFeedback, splitIntoTiles, updateNode])

  // 可调框确认：computeGridCells 把「外框 + 框内线」换算成 N 个 image 归一化 cell。
  // 1 cell = 裁剪 → 原地改这张（进本节点堆叠）；N cell = 切图 → 摊成 N 个节点（splitIntoTiles）。
  // 逐格 await 是有意的：让出主线程，切图期间画布仍可拖可点。
  const handleEditConfirm = React.useCallback(
    async (confirmed: CropGridResult) => {
      const imageUrl = nodeResult?.type === 'image' ? nodeResult.url : undefined
      const grid = editGrid
      if (!imageUrl || grid == null || imageOpBusy) return
      await withProjectAction(async (project) => {
        const cells = computeGridCells(confirmed.rect, confirmed.cols, confirmed.rows)
        const sourceKey = nodeActiveResultKey({ id: nodeId, result: nodeResult })
        if (cells.length > 1) {
          cancelEdit()
          return runConfirmedSplit({ id: crypto.randomUUID(), project, sourceKey, imageUrl, grid, cells,
            frameWidth: confirmed.rect.w, nodeIds: new Map() })
        }
        clearPriorFailure()
        setImageOpBusy(true)
        const createdAt = Date.now()
        const editRunId = `image-edit-${nodeId}-${createdAt}`
        const previous = latestNodeSnapshot()
        if (nodeActiveResultKey({ id: nodeId, result: previous.result }) !== sourceKey) {
          setImageOpBusy(false)
          return
        }
        const previousStatus = previous.status || 'success'
        const isOwnedEditRun = (latest = latestNodeSnapshot()) =>
          latest.status === 'running' && latest.progress?.runId === editRunId
          && nodeActiveResultKey({ id: nodeId, result: latest.result }) === sourceKey
        // 进度反馈走节点既有的 running + progress（与抠图同一套：图保留、加模糊呼吸），不新造 UI。
        // 进度只在会话里显示，不占日志批次，也不标记项目有待保存的改动。
        const reportProgress = (done: number, initial = false) => {
          if (!initial && !isOwnedEditRun()) return
          updateNode(
            nodeId,
            {
              status: 'running',
              progress: {
                runId: editRunId,
                taskKind: 'asset',
                report: {
                  phase: IMAGE_EDIT_PHASE,
                  message: i18n.t('generationCommon.imageToolbar.cropping'),
                  percent: Math.round((done / cells.length) * 100),
                  updatedAt: Date.now(),
                },
                updatedAt: Date.now(),
              },
            },
            { persist: false, emit: false },
          )
        }
        try {
          reportProgress(0, true)
          const source = await decodeSourceBitmap(imageUrl)
          let cropped: EditedTile | null = null
          try {
            project.assertCurrent()
            cropped = await cropBitmapRegion(source, cells[0])
          } finally {
            source.close()
          }
          project.assertCurrent()
          if (!cropped) throw new Error('image crop produced no tile')
          reportProgress(1)
          const stored = await persistNodeImageBlob(cropped.blob, nodeId, `crop-${nodeId}-${createdAt}.png`, project)
          project.assertCurrent()
          const result: GenerationNodeResult = {
            id: `image-crop-${nodeId}-${createdAt}`,
            type: 'image' as const,
            ...stored.media,
            createdAt,
          }
          const latest = latestNodeSnapshot()
          if (!isOwnedEditRun(latest)) return
          const versionPatch = appendNodeResultVersion(latest, result)
          const mediaMeta = computeMediaMetaPatch({
            resultType: result.type,
            meta: latest.meta || {},
            width: cropped.width,
            height: cropped.height,
          })?.meta
          const preferredWidth = clampNumber(visualWidth, MIN_NODE_WIDTH, MAX_NODE_WIDTH)
          const newSize = imageGridTileNodeSize(cropped.width, cropped.height, preferredWidth)
          updateNode(nodeId, {
            ...versionPatch,
            status: 'success',
            error: undefined,
            progress: undefined,
            ...(newSize && latest.meta?.userResized !== true
              ? { size: { width: newSize.width, height: newSize.height } }
              : {}),
            meta: {
              ...(latest.meta || {}),
              ...(mediaMeta || {}),
              source: 'image-crop',
              localOnly: stored.localOnly,
              ...(stored.localOnly ? {} : { uploadStatus: 'uploaded' as const }),
              previewHeight: newSize?.previewHeight,
            },
          })
          cancelEdit()
        } catch (error) {
          if (project.signal.aborted || isProjectImportCancellation(error)) return
          // 源图读不进画布（CORS/解码失败）时别再静默——用户点了确认什么都没发生，看起来就是「卡死」。
          const owned = isOwnedEditRun()
          if (owned) updateNode(nodeId, { status: previousStatus, progress: undefined }, { persist: false, emit: false })
          if (!owned) return
          const message = userFailureText('generationCommon.imageToolbar.editFailed', error, null)
          if (onInlineFailure) onInlineFailure({ message })
          else reportFeedback(message)
        } finally {
          if (!project.signal.aborted) setImageOpBusy(false)
        }
      })
    },
    [cancelEdit, clearPriorFailure, editGrid, imageOpBusy, latestNodeSnapshot, nodeId, nodeResult, onInlineFailure, reportFeedback, runConfirmedSplit, updateNode, visualWidth],
  )

  // 旋转 / 翻转：写回当前节点历史堆叠，并切换为当前主图。
  const handleImageTransform = React.useCallback(
    async (op: ImageTransformOp) => {
      const imageUrl = nodeResult?.type === 'image' ? nodeResult.url : undefined
      if (!imageUrl || imageOpBusy) return
      clearPriorFailure()
      await withProjectAction(async (project) => {
        setImageOpBusy(true)
        const createdAt = Date.now()
        try {
          const source = await decodeSourceBitmap(imageUrl)
          let out: EditedTile | null = null
          try {
            project.assertCurrent()
            out = await transformBitmap(source, op)
          } finally {
            source.close()
          }
          project.assertCurrent()
          if (!out) throw new Error('image transform produced no tile')
          const stored = await persistNodeImageBlob(out.blob, nodeId, `edit-${nodeId}-${createdAt}-${op}.png`, project)
          project.assertCurrent()
          const preferredWidth = clampNumber(visualWidth, MIN_NODE_WIDTH, MAX_NODE_WIDTH)
          const newSize = imageGridTileNodeSize(out.width, out.height, preferredWidth)
          const result: GenerationNodeResult = {
            id: `image-${op}-${nodeId}-${createdAt}`,
            type: 'image' as const,
            ...stored.media,
            createdAt,
          }
          const latest = latestNodeSnapshot()
          const mediaMeta = computeMediaMetaPatch({
            resultType: result.type,
            meta: latest.meta || {},
            width: out.width,
            height: out.height,
          })?.meta
          updateNode(nodeId, {
            ...appendNodeResultVersion(latest, result),
            status: 'success',
            error: undefined,
            ...(newSize && latest.meta?.userResized !== true
              ? { size: { width: newSize.width, height: newSize.height } }
              : {}),
            meta: {
              ...(latest.meta || {}),
              ...(mediaMeta || {}),
              source: `image-${op}`,
              localOnly: stored.localOnly,
              ...(stored.localOnly ? {} : { uploadStatus: 'uploaded' as const }),
              previewHeight: newSize?.previewHeight,
            },
          })
        } catch (error) {
          if (project.signal.aborted || isProjectImportCancellation(error)) return
          const message = i18n.t('generationCommon.imageToolbar.editFailed')
          if (onInlineFailure) onInlineFailure({ message })
          else reportFeedback(message)
        } finally {
          if (!project.signal.aborted) setImageOpBusy(false)
        }
      })
    },
    [clearPriorFailure, imageOpBusy, latestNodeSnapshot, nodeId, nodeResult, onInlineFailure, reportFeedback, updateNode, visualWidth],
  )

  const handleRemoveBackground = React.useCallback(async () => {
    const run = async (): Promise<void> => {
      reportFeedback('')
      clearPriorFailure()
      const latestBefore = latestNodeSnapshot()
      const activeResult = latestBefore.result ?? nodeResult
      const activeMeta = latestBefore.meta ?? nodeMeta
      const imageUrl = activeResult?.type === 'image' ? activeResult.url : undefined
      if (!imageUrl || imageOpBusy) return
      const sourceResultKey = nodeActiveResultKey({ id: nodeId, result: activeResult })
      await withProjectAction(async (project) => {
        setImageOpBusy(true)
        const createdAt = Date.now()
        const cutoutRunId = `remove-bg-${nodeId}-${createdAt}`
        const previousStatus = latestBefore.status || nodeStatus || 'success'
        const isOwnedCutoutRun = () => latestNodeSnapshot().progress?.runId === cutoutRunId
        try {
          updateNode(nodeId, {
            status: 'running',
            error: undefined,
            progress: {
              runId: cutoutRunId,
              taskKind: 'asset',
              report: { phase: REMOVE_BACKGROUND_PHASE, message: i18n.t('generationCommon.imageToolbar.removingBackground'), percent: 0, updatedAt: createdAt },
              updatedAt: createdAt,
            },
            meta: {
              ...(activeMeta || {}),
              removeBackgroundSource: imageUrl,
            },
          })
          const blob = await removeBackgroundBlob(imageUrl, ({ key, current, total }) => {
            if (project.signal.aborted) return
            project.assertCurrent()
            if (!isOwnedCutoutRun()) return
            const percent = total > 0 ? Math.round((current / total) * 100) : undefined
            updateNode(
              nodeId,
              {
                progress: {
                  runId: cutoutRunId,
                  taskKind: 'asset',
                  report: { phase: REMOVE_BACKGROUND_PHASE, message: removeBackgroundProgressMessage(key), percent, updatedAt: Date.now() },
                  updatedAt: Date.now(),
                },
              },
              { persist: false },
            )
          })
          project.assertCurrent()
          const stored = await persistNodeImageBlob(blob, nodeId, `remove-bg-${nodeId}-${createdAt}.png`, project)
          project.assertCurrent()
          const result: GenerationNodeResult = {
            id: `${REMOVE_BACKGROUND_RESULT_ID_PREFIX}${nodeId}-${createdAt}`,
            type: 'image' as const,
            ...stored.media,
            createdAt,
          }
          const latest = latestNodeSnapshot()
          const owned = latest.progress?.runId === cutoutRunId
          const versionPatch = appendNodeResultVersion(latest, result)
          if (owned) {
            updateNode(nodeId, {
              ...versionPatch,
              status: 'success',
              error: undefined,
              progress: undefined,
              meta: {
                ...(latest.meta || {}),
                removeBackgroundSource: imageUrl,
                localOnly: stored.localOnly,
                uploadStatus: stored.localOnly ? undefined : 'uploaded',
              },
            })
          } else {
            // 另一轮运行已接管该节点（如切版本后发起新生成）：只经唯一版本主人保留抠图产物，绝不覆写运行态与主图。
            updateNode(nodeId, {
              history: versionPatch.history,
              resultVersionMax: versionPatch.resultVersionMax,
            })
          }
        } catch (error) {
          if (project.signal.aborted || isProjectImportCancellation(error)) return
          // 抠图失败（下载卡住 / 下载失败 / 图处理不了）：仅在本次抠图仍持有节点运行权时恢复原状，绝不覆盖后续切版本或新一轮生成的运行态。
          const owned = isOwnedCutoutRun()
          if (owned) {
            updateNode(nodeId, {
              status: previousStatus,
              progress: undefined,
            })
          }
          if (!owned || nodeActiveResultKey({ id: nodeId, result: latestNodeSnapshot().result }) !== sourceResultKey) return
          const message = removeBackgroundFailureMessage(error)
          if (onInlineFailure) {
            onInlineFailure({
              message,
              onRetry: () => {
                if (nodeActiveResultKey({ id: nodeId, result: latestNodeSnapshot().result }) !== sourceResultKey) return
                void run()
              },
            })
          } else {
            reportFeedback(message)
          }
        } finally {
          if (!project.signal.aborted) setImageOpBusy(false)
        }
      })
    }
    await run()
  }, [clearPriorFailure, imageOpBusy, latestNodeSnapshot, nodeId, nodeMeta, nodeResult, nodeStatus, onInlineFailure, reportFeedback, updateNode])

  return {
    editGrid,
    draft,
    reportDraft,
    openEdit,
    cancelEdit,
    imageOpBusy,
    handleEditConfirm,
    handleImageTransform,
    handleRemoveBackground,
  }
}
