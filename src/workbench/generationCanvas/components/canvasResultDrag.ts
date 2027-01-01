/**
 * 结果堆叠里「Alt/⌥ 拖出一个版本 → 松手处出一张独立素材卡」（2026-09-21，LibTV「Option + 拖动」同款）。
 *
 * 拖拽走 HTML5 拖放：来源是铺开的一张版本卡（nodes/versionCards/NodeVersionCards.tsx），落点是画布舞台的
 * `onDrop`（components/canvasStageDrop.ts）——舞台落点的屏幕→画布换算只有那一处，由画布内核
 * screenToFlowPosition 提供，这里不再手算坐标。新卡以**中心**压在松手点（与系统文件拖入同一约定）。
 *
 * 只在按着 Alt/⌥ 时生效；不按时拖版本卡 = 拖整组（交给画布内核拖节点），点一下 = 预览。
 * 原节点与它的版本不变——这是**复制**，不是搬走。
 */
import type { DragEvent } from 'react'
import { canvasResultMediaSize, storedDurationSeconds } from '../../assets/assetTypes'
import type { GenerationCanvasNode, GenerationNodeResult } from '../model/generationCanvasTypes'
import { listNodeResultVersions, resultIdentity } from '../model/nodeResultLifecycle'
import { CENTER_PLACEMENT_ANCHOR, placementOrigin } from '../model/canvasPlacement'
import { getGenerationNodeDefaultSize } from '../model/generationNodeKinds'
import { computeMediaMetaPatch, readMediaDimensions, resolveNodeVisualSize } from '../nodes/nodeSizing'
import type { VersionCardEntry } from '../nodes/versionCards/NodeVersionCards'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { withCanvasGestureContext } from '../events/canvasGestureContext'

export const CANVAS_RESULT_DRAG_MIME = 'application/x-nomi-canvas-result'

export type CanvasResultDragPayload = {
  sourceNodeId: string
  resultIdentity: string
  /** 只有原图能提供像素尺寸。独立预览只带比例，供落点排版用。 */
  width?: number
  height?: number
  previewAspectRatio?: number
}

export function encodeCanvasResultDrag(payload: CanvasResultDragPayload): string {
  return JSON.stringify(payload)
}

/**
 * 版本卡上按着 Alt/⌥ 起拖：拖影和画幅都取自这张卡。
 * 没按 Alt（或这一版没有地址）就取消这次 HTML5 拖放——那一下交给画布内核拖整组。
 */
export function beginCanvasResultCopyDrag(event: DragEvent<HTMLElement>, sourceNodeId: string, entry: VersionCardEntry): boolean {
  if (!event.altKey || !entry.url || !event.dataTransfer) {
    event.preventDefault()
    return false
  }
  event.stopPropagation()
  // React 的 currentTarget 才是版本卡；原生事件指向委托根。换图时还可能留着上一张 img。
  const thumb = Array.from(event.currentTarget.querySelectorAll('img')).find(img => img.getAttribute('src') === entry.previewUrl)
  const payload: CanvasResultDragPayload = { sourceNodeId, resultIdentity: entry.identity }
  if (entry.type === 'image' && thumb && thumb.naturalWidth > 0 && thumb.naturalHeight > 0) {
    if (entry.previewUrl === entry.url) {
      payload.width = thumb.naturalWidth
      payload.height = thumb.naturalHeight
    } else {
      payload.previewAspectRatio = thumb.naturalWidth / thumb.naturalHeight
    }
  }
  event.dataTransfer.effectAllowed = 'copy'
  event.dataTransfer.setData(CANVAS_RESULT_DRAG_MIME, encodeCanvasResultDrag(payload))
  if (thumb) event.dataTransfer.setDragImage(thumb, thumb.width / 2, thumb.height / 2)
  return true
}

export function parseCanvasResultDrag(raw: string): CanvasResultDragPayload | null {
  if (!raw) return null
  try {
    const value = JSON.parse(raw) as Partial<CanvasResultDragPayload>
    if (typeof value.sourceNodeId !== 'string' || !value.sourceNodeId) return null
    if (typeof value.resultIdentity !== 'string' || !value.resultIdentity) return null
    const payload = { sourceNodeId: value.sourceNodeId, resultIdentity: value.resultIdentity }
    const { width, height, previewAspectRatio } = value
    const dimensions = typeof width === 'number' && typeof height === 'number' && readMediaDimensions(width, height)
    if (dimensions) return { ...payload, ...dimensions }
    return typeof previewAspectRatio === 'number' && Number.isFinite(previewAspectRatio) && previewAspectRatio > 0
      ? { ...payload, previewAspectRatio }
      : payload
  } catch {
    return null
  }
}

function copiedMediaMeta(source: GenerationCanvasNode, entry: GenerationNodeResult, payload: CanvasResultDragPayload): Record<string, unknown> {
  const stored = canvasResultMediaSize(source, entry)
  const dimensions = readMediaDimensions(payload.width, payload.height) ?? stored.dimensions
  const durationSeconds = storedDurationSeconds(source, entry)
  const base = { source: 'result-stack-copy', referencedNodeId: source.id, ...(durationSeconds ? { videoDuration: durationSeconds } : {}) }
  if (dimensions) {
    return computeMediaMetaPatch({ resultType: entry.type, meta: base, ...dimensions })?.meta ?? base
  }
  // 预览像素可能取整，只用它的比例排版，不能当成原图尺寸。视频封面也不能代表视频。
  const ratio = stored.aspectRatio ?? (entry.type === 'image' ? payload.previewAspectRatio : undefined)
  return ratio ? { ...base, [entry.type === 'video' ? 'videoAspectRatio' : 'imageAspectRatio']: ratio } : base
}

/** 在 `cursor`（画布坐标，已由内核换算）处建出这个版本的独立素材卡；返回新节点 id。一次撤销点。 */
export function createNodeFromDraggedResult(
  payload: CanvasResultDragPayload,
  cursor: { x: number; y: number },
  fallbackCategoryId?: string,
): string | null {
  const store = useGenerationCanvasStore.getState()
  const source = store.nodes.find((node) => node.id === payload.sourceNodeId)
  if (!source) return null
  const entry = listNodeResultVersions(source).find((candidate) => resultIdentity(candidate) === payload.resultIdentity)
  if (!entry?.url) return null
  const createdAt = Date.now()
  // 复制出来的是一张新素材卡的第 1 版：版本号属于原节点，不跟着走（否则新卡一出生就叫「第 5 版」）。
  const { versionNo: sourceVersionNo, ...copied } = entry
  const result: GenerationNodeResult = { ...copied, id: `result-copy-${source.id}-${createdAt}` }
  const meta = copiedMediaMeta(source, entry, payload)
  // 定位和建卡用同一份卡面大小，包含竖图触及高度上限时的宽度变化。
  const size = resolveNodeVisualSize({ kind: 'asset', size: getGenerationNodeDefaultSize('asset'), meta, result })
  const origin = placementOrigin({ point: cursor, anchor: CENTER_PLACEMENT_ANCHOR }, size)
  // 建卡 + 填结果是两次 store 写入；第一次放行撤销点，第二次压住——⌘Z 一次撤掉整张卡（同切图 useNodeImageEditing）。
  const created = withCanvasGestureContext({ source: 'user', txnId: result.id }, () => store.addNode({
    kind: 'asset',
    title: `${source.title || ''} · ${sourceVersionNo}`.trim(),
    prompt: '',
    position: { x: Math.round(origin.x), y: Math.round(origin.y) },
    categoryId: source.categoryId || fallbackCategoryId,
    meta,
    size,
    exactPosition: true,
  }))
  withCanvasGestureContext({ source: 'user', txnId: result.id, suppressUndoBarriers: true }, () => {
    useGenerationCanvasStore.getState().updateNode(created.id, {
      result,
      history: [result],
      status: 'success',
      meta: { ...(created.meta || {}), ...meta },
    })
  })
  return created.id
}
