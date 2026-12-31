// 画布 stage 的拖入收口：三种来源 → 建 asset 节点。
//   1) 项目文件树（nomi-local 引用）  2) 素材库（已托管 renderUrl）  3) OS 原始文件（复制+上传）
// 从 GenerationCanvas 抽出，保持组件壳瘦身（R9）。

import type { DragEvent } from 'react'
import pLimit from 'p-limit'
import {
  WORKSPACE_FILE_DRAG_MIME,
  buildWorkspaceFileUrl,
  parseWorkspaceFileDrag,
} from '../../explorer/workspaceFileDrag'
import {
  ASSET_LIBRARY_DRAG_MIME,
  parseAssetLibraryDragItems,
  type AssetLibraryDragPayload,
} from '../../assets/assetLibraryDrag'
import { tiptapDocFromPlainText } from '../../../../electron/shared/canvas/textNodeBody'
import { mediaImportRejectionMessages } from '../../assets/mediaImportMessage'
import { importLocalMediaFilesToGenerationCanvas, layoutImportPositions } from '../adapters/assetImportAdapter'
import { IMPORT_CONCURRENCY } from '../../assets/uploadClassification'
import { readImagePixelSize, readVideoMetadata } from '../../../media/videoDurationProbe'
import { pushUndoSnapshot } from '../events/canvasPatchHistory'
import { withCanvasGestureContext } from '../events/canvasGestureContext'
import { occupiedSize } from '../store/resolveInsertionPosition'
import { materializeAssetLibraryItems } from '../../assets/assetLibraryMaterialize'
import { getGenerationNodeDefaultSize } from '../model/generationNodeKinds'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { CENTER_PLACEMENT_ANCHOR, placementOrigin } from '../model/canvasPlacement'
import { CANVAS_RESULT_DRAG_MIME, createNodeFromDraggedResult, parseCanvasResultDrag } from './canvasResultDrag'
import { reportCanvasFeedback } from './canvasFeedback'
import { isProjectExecutionContextCurrent, isProjectImportCancellation, withProjectAction, type ProjectExecutionContext } from '../../project/projectCanvasReadSurface'
import type { BrowserAssetCanvasImportItem } from '../../../ui/browser/overlay/globalAssetPopoverEvents'
import type { TiptapDocJson } from '../model/generationCanvasTypes'
import i18n from '../../../i18n'
import { computeMediaMetaPatch } from '../nodes/nodeSizing'

export const BROWSER_ASSET_DRAG_MIME = 'application/x-nomi-assets'

export type CanvasStageDropContext = {
  readOnly: boolean
  /** 屏幕坐标 → 画布坐标。只许由画布内核（React Flow screenToFlowPosition）提供，不在这里手算。 */
  toCanvasPoint: (clientX: number, clientY: number) => { x: number; y: number }
  activeCategoryId?: string
}

type BrowserAssetCanvasItem = {
  id: string
  type: 'image' | 'video' | 'prompt'
  title: string
  url?: string
  prompt?: string
}

/** 放下时光标该压在第一张卡的哪一点：素材库卡带着「抓在哪」就按它，其余来源（系统文件 / 文件树 / 浏览器素材盒）按卡中心。 */
export function resolveDropOrigin(
  cursorPosition: { x: number; y: number },
  dragAnchor: AssetLibraryDragPayload['dragAnchor'] = CENTER_PLACEMENT_ANCHOR,
): { x: number; y: number } {
  return placementOrigin({ point: cursorPosition, anchor: dragAnchor }, getGenerationNodeDefaultSize('asset'))
}

function cleanBrowserAssetTitle(value: unknown, fallback: string): string {
  return typeof value === 'string' && value.trim() ? value.trim() : fallback
}

function cleanBrowserAssetPrompt(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

function normalizeBrowserAssetCanvasItem(item: unknown): BrowserAssetCanvasItem | null {
  if (!item || typeof item !== 'object') return null
  const asset = item as {
    id?: unknown
    type?: unknown
    title?: unknown
    subtitle?: unknown
    previewUrl?: unknown
    url?: unknown
    prompt?: unknown
    text?: unknown
    content?: unknown
  }
  const type =
    asset.type === 'video' ? 'video' : asset.type === 'image' ? 'image' : asset.type === 'prompt' ? 'prompt' : null
  if (!type) return null
  const title = cleanBrowserAssetTitle(
    asset.title,
    i18n.t(
      type === 'video'
        ? 'generationCommon.defaultTitles.referenceVideo'
        : type === 'image'
          ? 'generationCommon.defaultTitles.referenceImage'
          : 'generationCommon.defaultTitles.prompt',
    ),
  )
  if (type === 'prompt') {
    const prompt =
      cleanBrowserAssetPrompt(asset.prompt) ||
      cleanBrowserAssetPrompt(asset.text) ||
      cleanBrowserAssetPrompt(asset.content) ||
      cleanBrowserAssetPrompt(asset.subtitle) ||
      title
    return {
      id: typeof asset.id === 'string' ? asset.id : `browser-prompt-${title}`,
      type,
      title,
      prompt,
    }
  }
  const url =
    (typeof asset.previewUrl === 'string' ? asset.previewUrl.trim() : '') ||
    (typeof asset.url === 'string' ? asset.url.trim() : '')
  if (!url) return null
  return {
    id: typeof asset.id === 'string' ? asset.id : `browser-asset-${url}`,
    type,
    title,
    url,
  }
}

function parseBrowserAssetDrag(raw: string | null | undefined): BrowserAssetCanvasItem[] {
  if (!raw) return []
  try {
    const value = JSON.parse(raw) as unknown
    const items = Array.isArray(value) ? value : [value]
    return items.flatMap((item) => {
      const asset = normalizeBrowserAssetCanvasItem(item)
      return asset ? [asset] : []
    })
  } catch {
    return []
  }
}

export type BrowserAssetsToCanvasResult = {
  createdCount: number
  skippedCount: number
  nodeIds: string[]
}

type MediaSize = { width: number; height: number }

/** 落之前先知道图有多大：记着的直接用，没记的读一次；读不出来给 undefined（按默认大小落，不挡整批）。 */
async function readDroppedMediaSize(type: 'image' | 'video', url: string): Promise<MediaSize | undefined> {
  try {
    const size = type === 'video' ? (await readVideoMetadata(url))?.dimensions : await readImagePixelSize(url)
    return size ?? undefined
  } catch {
    return undefined
  }
}

/** 这张素材卡落下去以后在画布上占多大：问「一张卡占多大」的主人。 */
function droppedMediaCardSize(type: 'image' | 'video', url: string, dimensions: MediaSize | undefined): MediaSize {
  const meta = dimensions ? computeMediaMetaPatch({ resultType: type, meta: {}, ...dimensions })?.meta : undefined
  return occupiedSize({ kind: 'asset', meta, result: { id: '', type, url, createdAt: 0 } })
}

type DroppedCard = { size: MediaSize; create: (position: { x: number; y: number }) => string }

/** 一批卡一起落：按每张真正占的大小排开，整批一个撤销点、整批选中。落点不避让原有卡片（用户指定的点优先）。 */
function createDroppedBatch(basePosition: { x: number; y: number }, cards: readonly DroppedCard[]): string[] {
  if (!cards.length) return []
  const positions = layoutImportPositions(basePosition, cards.map((card) => card.size))
  pushUndoSnapshot()
  const nodeIds = withCanvasGestureContext(
    { source: 'user', txnId: `canvas-drop-${crypto.randomUUID()}`, suppressUndoBarriers: true },
    () => cards.map((card, index) => card.create(positions[index]!)),
  )
  useGenerationCanvasStore.getState().selectNodes(nodeIds)
  return nodeIds
}

function createBrowserPromptNode(asset: BrowserAssetCanvasItem, position: { x: number; y: number }, categoryId?: string): string {
  const store = useGenerationCanvasStore.getState()
  const node = store.addNode({
    kind: 'text',
    title: asset.title.replace(/\.[^.]+$/, '') || i18n.t('generationCommon.defaultTitles.prompt'),
    // 拖进来的字就是正文。文字卡的 prompt 是「要怎么改」，他还没写。
    prompt: '',
    position,
    categoryId,
    exactPosition: true,
    select: false,
    meta: { source: 'browser-asset', browserAssetId: asset.id, fileName: asset.title },
  })
  store.writeNodeBody(node.id, tiptapDocFromPlainText(asset.prompt || asset.title) as TiptapDocJson)
  return node.id
}

function createBrowserMediaNode(
  asset: BrowserAssetCanvasItem & { type: 'image' | 'video'; url: string },
  dimensions: MediaSize | undefined,
  position: { x: number; y: number },
  categoryId?: string,
): string {
  const sourceMeta = { source: 'browser-asset', browserAssetId: asset.id, fileName: asset.title }
  const store = useGenerationCanvasStore.getState()
  const node = store.addNode({
    kind: 'asset',
    title: asset.title.replace(/\.[^.]+$/, '') || (asset.type === 'video' ? '参考视频' : '参考图片'),
    prompt: '',
    position,
    categoryId,
    exactPosition: true,
    select: false,
    meta: sourceMeta,
  })
  const result = {
    id: `browser-asset-${node.id}-${Date.now()}`,
    type: asset.type,
    url: asset.url,
    createdAt: Date.now(),
  }
  // 量到的像素建卡时就写上：第一帧就是真实大小，不等卡面自己读完再长高。
  const mediaMeta = dimensions
    ? computeMediaMetaPatch({ resultType: asset.type, meta: node.meta || {}, ...dimensions })?.meta
    : undefined
  store.updateNode(node.id, {
    result,
    history: [result],
    status: 'success',
    meta: { ...(node.meta || {}), ...sourceMeta, ...(mediaMeta || {}) },
  })
  return node.id
}

/**
 * 内置浏览器素材 → 画布。落点在调用那一刻定下，读完尺寸再一次落齐（不先落后挪）。
 * 读的时候换了项目就什么都不写，返回 null。
 */
export async function importBrowserAssetsToGenerationCanvas(
  assets: readonly BrowserAssetCanvasImportItem[],
  options: { basePosition: { x: number; y: number }; categoryId?: string },
): Promise<BrowserAssetsToCanvasResult | null> {
  const project = withProjectAction((issued) => issued)
  if (!project) return null
  const normalized = assets.flatMap((asset) => {
    const item = normalizeBrowserAssetCanvasItem(asset)
    return item ? [item] : []
  })
  const limit = pLimit(IMPORT_CONCURRENCY)
  const cards = await Promise.all(normalized.map((asset) => limit(async (): Promise<DroppedCard | null> => {
    if (asset.type === 'prompt') {
      return { size: occupiedSize({ kind: 'text' }), create: (position) => createBrowserPromptNode(asset, position, options.categoryId) }
    }
    const { type, url } = asset
    if (!url) return null
    const dimensions = await readDroppedMediaSize(type, url)
    return {
      size: droppedMediaCardSize(type, url, dimensions),
      create: (position) => createBrowserMediaNode({ ...asset, type, url }, dimensions, position, options.categoryId),
    }
  })))
  if (!isProjectExecutionContextCurrent(project)) return null
  const nodeIds = createDroppedBatch(options.basePosition, cards.flatMap((card) => (card ? [card] : [])))

  return {
    createdCount: nodeIds.length,
    skippedCount: assets.length - nodeIds.length,
    nodeIds,
  }
}

/** 一条素材库条目（已是当前项目的引用：画布产物或项目文件）→ 一张画布素材卡。拖到画布与左「+」「从素材库添加…」共用这一条。 */
export function addAssetLibraryNode(
  assetDrag: Pick<AssetLibraryDragPayload, 'kind' | 'name' | 'renderUrl' | 'thumbUrl' | 'dimensions' | 'origin'>,
  position: { x: number; y: number },
  categoryId?: string,
  exactPosition = false,
): string {
  const store = useGenerationCanvasStore.getState()
  const node = store.addNode({
    kind: 'asset',
    title: assetDrag.name.replace(/\.[^.]+$/, '') || (assetDrag.kind === 'video' ? '参考视频' : '参考图片'),
    prompt: '',
    position,
    categoryId,
    exactPosition,
    select: false,
  })
  const result = {
    id: `asset-ref-${node.id}-${Date.now()}`,
    type: assetDrag.kind,
    url: assetDrag.renderUrl,
    // 画布挂落盘边界派生的预览；源留在 url 给编辑/导出/大图。跨项目复制来的条目由复制品的 DTO 重新派生，
    // 不会带着别的项目的封面地址（见 assetLibraryMaterialize）。
    ...(assetDrag.thumbUrl ? { thumbnailUrl: assetDrag.thumbUrl } : {}),
    createdAt: Date.now(),
  }
  const originMeta =
    assetDrag.origin.source === 'project'
      ? { source: 'workspace-file', fileName: assetDrag.name, workspaceRelativePath: assetDrag.origin.relativePath }
      : { source: 'asset-library', fileName: assetDrag.name, referencedNodeId: assetDrag.origin.nodeId }
  const mediaMeta = assetDrag.dimensions
    ? computeMediaMetaPatch({ resultType: result.type, meta: node.meta || {}, ...assetDrag.dimensions })?.meta
    : undefined
  store.updateNode(node.id, {
    result,
    history: [result],
    status: 'success',
    meta: { ...(node.meta || {}), ...originMeta, ...(mediaMeta || {}) },
  })
  return node.id
}

/** 素材库条目 → 画布素材卡。落点在松手时定下，缺尺寸的读完再一次落齐。 */
async function addAssetLibraryNodes(
  items: readonly AssetLibraryDragPayload[],
  basePosition: { x: number; y: number },
  project: ProjectExecutionContext,
  categoryId?: string,
): Promise<void> {
  const limit = pLimit(IMPORT_CONCURRENCY)
  const cards = await Promise.all(items.map((item) => limit(async (): Promise<DroppedCard> => {
    const type = item.kind === 'video' ? 'video' : 'image'
    const dimensions = item.dimensions ?? await readDroppedMediaSize(type, item.renderUrl)
    return {
      size: droppedMediaCardSize(type, item.renderUrl, dimensions),
      create: (position) => addAssetLibraryNode({ ...item, dimensions }, position, categoryId, true),
    }
  })))
  if (!isProjectExecutionContextCurrent(project)) return
  createDroppedBatch(basePosition, cards)
}

export function handleCanvasStageDrop(event: DragEvent<HTMLDivElement>, ctx: CanvasStageDropContext): void {
  if (ctx.readOnly) return
  // 用户松手的那一点就是落点：由内核换算成画布坐标（负坐标同样合法，不钳制），卡片压在光标下。
  const cursor = ctx.toCanvasPoint(event.clientX, event.clientY)
  const dropOrigin = resolveDropOrigin(cursor)

  // 0) 结果堆叠里 Alt/⌥ 拖出的某个版本：在松手点复制出一张独立素材卡（components/canvasResultDrag.ts）。
  const resultDrag = parseCanvasResultDrag(event.dataTransfer.getData(CANVAS_RESULT_DRAG_MIME))
  if (resultDrag) {
    event.preventDefault()
    event.stopPropagation()
    createNodeFromDraggedResult(resultDrag, cursor, ctx.activeCategoryId)
    return
  }

  // 1) 项目文件树拖入：文件已在项目里，直接用 nomi-local 协议引用，按 kind 建图片/视频 asset 节点。
  const workspaceDrag = parseWorkspaceFileDrag(event.dataTransfer.getData(WORKSPACE_FILE_DRAG_MIME))
  if (workspaceDrag) {
    event.preventDefault()
    event.stopPropagation()
    const kind: 'image' | 'video' = workspaceDrag.kind === 'video' ? 'video' : 'image'
    const url = buildWorkspaceFileUrl(workspaceDrag.projectId, workspaceDrag.relativePath)
    const store = useGenerationCanvasStore.getState()
    const node = store.addNode({
      kind: 'asset',
      title: workspaceDrag.name.replace(/\.[^.]+$/, '') || (kind === 'video' ? '本地视频' : '本地素材'),
      prompt: '',
      position: { x: Math.round(dropOrigin.x), y: Math.round(dropOrigin.y) },
      categoryId: ctx.activeCategoryId,
      exactPosition: true,
    })
    const result = { id: `workspace-${node.id}-${Date.now()}`, type: kind, url, createdAt: Date.now() }
    store.updateNode(node.id, {
      result,
      history: [result],
      status: 'success',
      meta: {
        ...(node.meta || {}),
        source: 'workspace-file',
        fileName: workspaceDrag.name,
        workspaceRelativePath: workspaceDrag.relativePath,
      },
    })
    return
  }

  // 2) 素材库拖入：画布只写当前项目自己的引用。别的项目的素材先由 materializeAssetLibraryItems
  // 复制进当前项目再落卡（不引用别的项目的文件，也不在这里另判一次归属）。
  const assetDragItems = parseAssetLibraryDragItems(event.dataTransfer.getData(ASSET_LIBRARY_DRAG_MIME))
  if (assetDragItems.length) {
    event.preventDefault()
    event.stopPropagation()
    // 放下即动作起点：签发此刻打开的项目；复制回来时项目已经换了就什么都不写。
    const project = withProjectAction((issued) => issued)
    if (!project) return
    const dragAnchor = assetDragItems.find((asset) => asset.dragAnchor)?.dragAnchor
    const anchoredPosition = resolveDropOrigin(cursor, dragAnchor)
    const feedback = { projectId: project.binding.projectId, identity: 'canvas-drop' }
    void materializeAssetLibraryItems(assetDragItems, project).then(({ items, failed }) => {
      if (!isProjectExecutionContextCurrent(project)) return
      if (failed > 0) reportCanvasFeedback(i18n.t('assetLibrary.copyIntoProjectFailed', { count: failed }), 'warning', { ...feedback, reason: 'copy-into-project-failed' })
      const mediaItems = items.filter((asset) => asset.kind !== 'audio')
      if (mediaItems.length < items.length) {
        reportCanvasFeedback(i18n.t('generationCommon.canvas.audioToTimeline'), 'info', { ...feedback, reason: 'audio-target', workspaceMode: 'preview' })
      }
      return addAssetLibraryNodes(mediaItems, anchoredPosition, project, ctx.activeCategoryId)
    })
    return
  }

  // 3) 浏览器素材盒拖入：图片/视频创建媒体 asset 节点；提示词创建 text 节点。
  const browserAssets = parseBrowserAssetDrag(event.dataTransfer.getData(BROWSER_ASSET_DRAG_MIME))
  if (browserAssets.length) {
    event.preventDefault()
    event.stopPropagation()
    void importBrowserAssetsToGenerationCanvas(
      browserAssets.map((asset) => ({
        id: asset.id,
        type: asset.type,
        title: asset.title,
        previewUrl: asset.url,
        prompt: asset.prompt,
      })),
      {
        basePosition: dropOrigin,
        categoryId: ctx.activeCategoryId,
      },
    )
    return
  }

  // 4) OS 文件拖入：复制进项目并上传，创建图片 / 视频素材节点（音频无可落节点，过滤）。
  const files = Array.from(event.dataTransfer.files || [])
  if (!files.length) return
  event.preventDefault()
  event.stopPropagation()
  // 系统文件的卡面尺寸要读完文件才知道（图片按像素比例），锚点交给导入适配器按真实尺寸换算。
  void importLocalFilesToGenerationCanvas(files, { basePosition: cursor, anchor: CENTER_PLACEMENT_ANCHOR, categoryId: ctx.activeCategoryId, exactPosition: true })
}

/**
 * 本地文件 → 画布素材节点的**唯一一条路**。拖进画布走它，左缘「导入」钮也走它——
 * 不为按钮另造一条建 asset 节点的路径（P1：无并行版）。
 * C5：超限截断 / 上传失败不再静默——聚合成一句人话提示（此前 >8 张悄悄丢、失败只在节点上红）。
 */
/** 返回这次建出来的素材卡 id（左「+」素材选择器上传后要把它们接进目标卡）。 */
export function importLocalFilesToGenerationCanvas(
  files: readonly File[],
  options: { basePosition: { x: number; y: number }; categoryId?: string; exactPosition?: boolean; anchor?: { xRatio: number; yRatio: number }; undoTxn?: string },
): Promise<string[]> {
  // 拖入 / 导入钮即动作起点：此刻签发原项目，下游全程只认它（没有打开的项目就什么都不做）。
  // 先同步签发、再挂 .catch：这个命令不会把拒绝丢给调用它的控件。
  const projectContext = withProjectAction((issued) => issued)
  if (!projectContext) return Promise.resolve([])
  return importLocalMediaFilesToGenerationCanvas([...files], { ...options, projectContext })
    .then((result) => {
      if (result.cancelled) return []
      const notes: string[] = []
      for (const message of mediaImportRejectionMessages(result.rejected)) notes.push(message)
      if (result.failedCount > 0) notes.push(i18n.t('generationCommon.canvas.importFailedCount', { count: result.failedCount }))
      if (notes.length) reportCanvasFeedback(notes.join(i18n.t('assetLibrary.listSeparator')), result.failedCount > 0 ? 'error' : 'warning', { projectId: projectContext.binding.projectId, identity: 'canvas-import', reason: 'import-incomplete', validWhile: result.decodeNotice })
      // 只返回导入**成功**的：失败的卡留在画布上（error，可重试），不算导入好了。
      return result.succeededNodeIds
    })
    .catch((error: unknown) => {
      // 整条导入链路抛异常：此前被吞掉，用户拖了没反应也没提示。换项目 / 项目失效是取消，不算失败。
      if (isProjectImportCancellation(error)) return []
      reportCanvasFeedback(i18n.t('generationCommon.canvas.importFailedAll'), 'error', { projectId: projectContext.binding.projectId, identity: 'canvas-import', reason: 'import-threw' })
      return []
    })
}
