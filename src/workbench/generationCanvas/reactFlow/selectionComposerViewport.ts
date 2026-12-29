import { collectBottomDockRects, collectCanvasOverlayRects, resolveUsableBottomAboveDocks } from '../../generation/workspaceBottomDocks'
import { CANVAS_MIN_ZOOM, unionCanvasFitBounds, type CanvasFitRect } from '../model/canvasFitBounds'
import { composerCanvasPlacement, composerInitialFootprint } from '../nodes/composerCanvasPlacement'
import { resolveNodeVisualSize, safeNodePosition } from '../nodes/nodeSizing'
import { isRegionEditOpen } from '../regionEdit/regionEditSession'
import type { GenerationCanvasEdge, GenerationCanvasNode } from '../model/generationCanvasTypes'
import { CANVAS_FOCUS_MAX_ZOOM, CANVAS_FOCUS_PADDING, resolveFreeViewRect, type FocusViewRect } from './focusViewportRecovery'

type Viewport = { x: number; y: number; zoom: number }
type Editor = {
  node: CanvasFitRect
  composer: { width: number; height: number; initialHeight?: number; gap: number }
  above?: { label: number; toolbarGap: number; toolbarHeight: number }
}
// Initial layout of NodeLabelRow and FloatingToolbarShell, before the selected DOM mounts.
const initialAbove = { label: 34, toolbarGap: 40, toolbarHeight: 38 }

/** NodeLabelRow (h-7 + 6px) scales with its node. Group headers are already inside bounds. */
export function overviewBounds(bounds: CanvasFitRect, nodes: CanvasFitRect): CanvasFitRect {
  if (nodes.height <= 0 || nodes.y - initialAbove.label >= bounds.y) return bounds
  const labeledNodes = { ...nodes, y: nodes.y - initialAbove.label, height: nodes.height + initialAbove.label }
  return unionCanvasFitBounds([bounds, labeledNodes])!
}

export function measureEditingView(host: HTMLElement, editor?: Editor | null, options?: { forInsertion: boolean }) {
  const rect = host.getBoundingClientRect()
  const stage = { width: rect.width, height: rect.height }
  const overlays = collectCanvasOverlayRects(host, rect, options)
  return { stage, overlays, free: resolveFreeViewRect(stage, overlays, editor?.composer) }
}

export function editingView(host: HTMLElement, editor?: Editor | null): FocusViewRect {
  return measureEditingView(host, editor).free
}

/** 整个舞台（舞台坐标，和 `editingView` 同一套）：生成框伸出这块才真的被裁掉，停靠条会给它让位。 */
export function stageView(host: HTMLElement): FocusViewRect {
  const stage = host.getBoundingClientRect()
  return { left: 0, top: 0, width: stage.width, height: stage.height }
}

const composerHostIn = (card: Element | null | undefined) => card?.querySelector('[data-composer-host="canvas"]') ?? null

/** 这个节点的生成框挂上画布了没有（没挂上时 `selectedEditor` 只能按刚建出来的高估）。 */
export function composerMounted(host: HTMLElement, id: string, region = false): boolean {
  const composer = composerHostIn(host.querySelector(`.react-flow__node[data-id="${CSS.escape(id)}"]`))
  return Boolean(region ? composer?.querySelector('[data-region-composer]') : composer)
}

export function selectedEditor(host: HTMLElement, node: GenerationCanvasNode | undefined, zoom: number): Editor | null {
  if (!node) return null
  // 素材卡平时没有生成框；「改一块」开着时它下面挂的是同一个位置、同样宽的写字框。
  const footprint = composerInitialFootprint(node.kind) ?? (isRegionEditOpen(node.id) ? composerInitialFootprint('image') : null)
  if (!footprint) return null
  const size = resolveNodeVisualSize(node)
  const card = host.querySelector(`.react-flow__node[data-id="${CSS.escape(node.id)}"]`)
  const measured = composerHostIn(card)?.getBoundingClientRect()
  const toolbar = card?.querySelector<HTMLElement>('[data-node-floating-toolbar]')
  const label = card?.querySelector<HTMLElement>('[data-node-label-row]')
  const placement = composerCanvasPlacement(size, zoom, node.kind === 'text' ? 'match-node' : 'standard')
  // offsetTop ignores the toolbar's clamp translation and inverse scale. Its bottom gap scales
  // with the card, whereas its visible height (including wrapping) stays in screen pixels.
  const above = {
    label: label ? -label.offsetTop : initialAbove.label,
    toolbarGap: toolbar ? Math.max(0, -toolbar.offsetTop - toolbar.offsetHeight) : initialAbove.toolbarGap,
    toolbarHeight: toolbar ? (toolbar.offsetTop < 0 ? toolbar.offsetHeight : 0) : initialAbove.toolbarHeight,
  }
  return { node: { ...safeNodePosition(node), ...size }, above, composer: {
    width: measured?.width || placement.width, height: measured?.height || footprint.height, initialHeight: footprint.height, gap: footprint.gap + belowRowSpace(card, size.height),
  } }
}

/** 节点下方那一行（样片行）占的画布高度（含缝）：读同一行的 DOM，offsetTop / offsetHeight 不受画布缩放影响。没有这一行 = 0。 */
function belowRowSpace(card: Element | null | undefined, nodeHeight: number): number {
  const row = card?.querySelector<HTMLElement>('[data-sample-row]')
  return row ? Math.max(0, row.offsetTop + row.offsetHeight - nodeHeight) : 0
}

/** The composer pinned below its node, in screen pixels at `zoom`, before viewport translation. */
function composerSpan(editor: Editor, zoom: number, mounting: boolean) {
  const { node, composer } = editor
  const center = (node.x + node.width / 2) * zoom
  const top = (node.y + node.height + composer.gap) * zoom
  return {
    left: center - composer.width / 2,
    right: center + composer.width / 2,
    top,
    bottom: top + Math.max(composer.height, mounting ? composer.initialHeight ?? 0 : 0),
  }
}

/** Screen-pixel union at the proposed zoom, before viewport translation. */
function editingFootprint(bounds: CanvasFitRect, zoom: number, editor: Editor | null, mounting: boolean) {
  let left = bounds.x * zoom
  let right = (bounds.x + bounds.width) * zoom
  let top = bounds.y * zoom
  let bottom = (bounds.y + bounds.height) * zoom
  if (editor) {
    const { node, above = initialAbove } = editor
    const span = composerSpan(editor, zoom, mounting)
    left = Math.min(left, span.left)
    right = Math.max(right, span.right)
    top = Math.min((bounds.y - above.label) * zoom, (node.y - above.toolbarGap) * zoom - above.toolbarHeight)
    bottom = Math.max(bottom, span.bottom)
  }
  return { left, top, width: right - left, height: bottom - top }
}

/**
 * 选中节点的生成框此刻在舞台上的屏幕矩形（舞台坐标）。与「点边缘提示过去」框进来的那一块同一套算式（`composerSpan`），
 * 边缘提示判「生成框在不在空地里」只读它，提示说的和点了框进来的不会对不上。高度用量到的真实高（还没挂上时按刚建出来的高）。
 */
export function composerScreenRect(viewport: Viewport, editor: Editor): FocusViewRect {
  const span = composerSpan(editor, viewport.zoom, false)
  return { left: span.left + viewport.x, top: span.top + viewport.y, width: span.right - span.left, height: span.bottom - span.top }
}

/** 「改一块」替换已有生成框时，只补偿实际压住的底栏，不重新取景。 */
export function revealRegionAboveDock(host: HTMLElement, viewport: Viewport, editor: Editor): Viewport | null {
  const rect = composerScreenRect(viewport, editor)
  const stage = host.getBoundingClientRect()
  const end = Math.min(rect.top + rect.height, stage.height)
  const bottom = resolveUsableBottomAboveDocks({
    viewport: { top: 0, bottom: end },
    span: { left: rect.left, right: rect.left + rect.width },
    docks: collectBottomDockRects(host, stage).filter(dock => dock.bottom > rect.top),
  })
  return bottom < end ? { ...viewport, y: viewport.y + bottom - (rect.top + rect.height) } : null
}

export function editingBoundsFitInView(bounds: CanvasFitRect, view: FocusViewRect, editor: Editor | null): boolean {
  const rect = editingFootprint(bounds, CANVAS_MIN_ZOOM, editor, true)
  return rect.width <= view.width && rect.height <= view.height
}

export function fitEditingBounds(bounds: CanvasFitRect, view: FocusViewRect, editor: Editor | null, maxZoom = CANVAS_FOCUS_MAX_ZOOM) {
  const width = Math.max(editor?.composer.width ?? 1, view.width - 2 * CANVAS_FOCUS_PADDING)
  const height = Math.max(1, view.height - 2 * CANVAS_FOCUS_PADDING)
  let zoom = maxZoom
  let content = editingFootprint(bounds, zoom, editor, true)
  if (content.width > width || content.height > height) {
    // Each span is monotone in zoom. Fit the union, including fixed-pixel controls at both ends.
    let low = CANVAS_MIN_ZOOM
    let high = maxZoom
    for (let step = 0; step < 24; step++) {
      const mid = (low + high) / 2
      const rect = editingFootprint(bounds, mid, editor, true)
      if (rect.width <= width && rect.height <= height) low = mid
      else high = mid
    }
    zoom = low
    content = editingFootprint(bounds, zoom, editor, true)
  }
  // 开场全览即使缩到下限仍装不下时，从第一张开始看。恰好装得下仍居中。
  if (!editor && zoom === CANVAS_MIN_ZOOM && (content.width > view.width || content.height > view.height)) {
    return { zoom, x: view.left + CANVAS_FOCUS_PADDING - content.left, y: view.top + CANVAS_FOCUS_PADDING - content.top }
  }
  const boundsLeft = bounds.x * zoom
  const boundsWidth = bounds.width * zoom
  let x = view.left + (view.width - boundsWidth) / 2 - boundsLeft
  if (content.width <= view.width) {
    if (x + content.left < view.left) x = view.left - content.left
    else if (x + content.left + content.width > view.left + view.width) {
      x = view.left + view.width - (content.left + content.width)
    }
  }
  const spareHeight = view.height - content.height
  return {
    zoom, x,
    y: view.top + Math.min(spareHeight, spareHeight / 2) - content.top,
  }
}

export function composerSelectionPan(rect: FocusViewRect, view: FocusViewRect) {
  const dx = rect.left < view.left ? view.left - rect.left : Math.min(0, view.left + view.width - rect.left - rect.width)
  // Bottom first when the complete block is taller than the view.
  const bottom = view.top + view.height - rect.top - rect.height
  const dy = bottom < 0 ? bottom : Math.min(bottom, Math.max(0, view.top - rect.top))
  return dx || dy ? { x: dx, y: dy } : null
}

export function selectionRevealMode(
  id: string,
  previousNodes: readonly Pick<GenerationCanvasNode, 'id'>[],
  edges: readonly Pick<GenerationCanvasEdge, 'target'>[],
): 'pan' | 'fit' | null {
  if (previousNodes.some(node => node.id === id)) return 'pan'
  return edges.some(edge => edge.target === id) ? 'fit' : null
}

/** Opening and derivation may fit the complete editor. Ordinary selection preserves zoom. */
export function revealEditor(viewport: Viewport, view: FocusViewRect, editor: Editor, fit: boolean, count: number, dragging: boolean): Viewport | null {
  if (count !== 1 || dragging || !view.width || !view.height) return null
  const { zoom } = viewport
  const rect = editingFootprint(editor.node, zoom, editor, fit)
  // Keep a small top margin even on an otherwise fully visible remembered view.
  const visible = { ...view, top: view.top + 6, height: view.height - 6 }
  const translated = { ...rect, left: rect.left + viewport.x, top: rect.top + viewport.y }
  if (fit && (rect.height > visible.height || rect.width > visible.width)) return fitEditingBounds(editor.node, view, editor, zoom)
  if (rect.width > view.width) {
    translated.left = viewport.x + (editor.node.x + editor.node.width / 2) * zoom - editor.composer.width / 2
    translated.width = editor.composer.width
  }
  const delta = composerSelectionPan(translated, visible)
  if (!delta) return null
  if (fit) return fitEditingBounds(editor.node, view, editor, zoom)
  return { zoom, x: viewport.x + delta.x, y: viewport.y + delta.y }
}
