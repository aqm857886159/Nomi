import React from 'react'
import { useReactFlow, useReactFlowStoreApi, getViewportForBounds, type Viewport } from '@xyflow/react'
import { fitPaddingFromRatio, unionCanvasFitBounds } from '../model/canvasFitBounds'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { isZoomedOutForLightweight } from '../components/canvasNodeLevelOfDetail'
import type { CanvasGroupBox } from '../components/GroupFrame'
import { useAutoFitOnLoad } from '../components/useAutoFitOnLoad'
import { useGenerationViewStore } from '../../generation/list/generationViewStore'
import { useWorkbenchStore } from '../../workbenchStore'
import { resolveNodeVisualSize } from '../nodes/nodeSizing'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { nodeSelectedModelAddress } from '../nodes/controls/parameterControlModel'
import { CANVAS_FOCUS_MAX_ZOOM } from './focusViewportRecovery'
import { editingBoundsFitInView, editingView, fitEditingBounds, overviewBounds, revealEditor, selectedEditor, selectionRevealMode } from './selectionComposerViewport'

/** One reveal per selection change. Viewport motion, node edits and drag frames do not trigger reveals. */
export function useSelectionComposerPan(
  hostRef: React.RefObject<HTMLDivElement | null>,
  renderedNodesRef: React.MutableRefObject<readonly Pick<GenerationCanvasNode, 'id'>[]>,
  dragging: React.RefObject<boolean>,
  getViewport: () => Viewport,
  animate: (zoom: number, offset: { x: number; y: number }, duration: number, settled: () => void) => void,
  cancel: () => void,
  readOnly: boolean,
) {
  const frame = React.useRef(0)
  const cancelPending = React.useCallback(() => {
    cancelAnimationFrame(frame.current)
    frame.current = 0
  }, [])
  const takeViewport = React.useCallback(() => {
    cancelPending()
    cancel()
  }, [cancelPending, cancel])
  React.useEffect(() => {
    if (readOnly) return
    let animating = false
    let pointerDownOnPane = false
    const hasMarqueeSelection = (el: HTMLDivElement) =>
      typeof el.querySelector === 'function' && Boolean(el.querySelector('.react-flow__selection'))
    const stop = () => {
      cancelPending()
      if (animating) cancel()
      animating = false
    }
    const handlePointerDown = (event: Event) => {
      const target = event.target as Element | null
      pointerDownOnPane = Boolean(typeof target?.closest === 'function' && target.closest('.react-flow__pane'))
      stop()
    }
    const clearPanePointer = () => { pointerDownOnPane = false }
    const host = hostRef.current
    host?.addEventListener('pointerdown', handlePointerDown, true)
    host?.addEventListener('wheel', stop, { capture: true, passive: true })
    const win = typeof window === 'undefined' ? null : window
    win?.addEventListener('pointerup', clearPanePointer, true)
    win?.addEventListener('pointercancel', clearPanePointer, true)
    const unsubscribe = useGenerationCanvasStore.subscribe((state, previous) => {
      const [id] = state.selectedNodeIds
      if (state.selectedNodeIds === previous.selectedNodeIds ||
        (state.selectedNodeIds.length === 1 && previous.selectedNodeIds.length === 1 && previous.selectedNodeIds[0] === id)) return
      // A plan may also wire its last card before the first frame. That is not a user derivation.
      const insertion = state.insertionReveal !== previous.insertionReveal ? state.insertionReveal : null
      if (insertion?.kind === 'background') return
      stop()
      if (!id || state.selectedNodeIds.length !== 1 || dragging.current || pointerDownOnPane || (host && hasMarqueeSelection(host))) return
      const manual = insertion?.kind === 'manual' ? new Set(insertion.ids) : null
      const previousNodes = renderedNodesRef.current
      const deadline = performance.now() + 500
      const reveal = (derived: boolean) => {
        const host = hostRef.current
        const latest = useGenerationCanvasStore.getState()
        if (!host || dragging.current || pointerDownOnPane || hasMarqueeSelection(host) || host.dataset.dragging === 'true' ||
          latest.selectedNodeIds.length !== 1 || latest.selectedNodeIds[0] !== id) return
        const node = latest.nodes.find(candidate => candidate.id === id)
        if (!node || (node.categoryId || 'shots') !== useWorkbenchStore.getState().activeCategoryId) return
        // A new video acquires its first-frame aspect with its model. An unavailable model or a virtualized
        // card must still be reachable, so waiting for the initial layout has a bounded lifetime.
        if (derived && node.kind === 'video' && !nodeSelectedModelAddress(node.meta).modelKey && performance.now() < deadline) {
          frame.current = requestAnimationFrame(() => reveal(derived))
          return
        }
        const viewport = getViewport()
        const editor = selectedEditor(host, node, viewport.zoom)
        const view = editingView(host)
        if (!view.width || !view.height) return
        const bounds = manual ? unionCanvasFitBounds(latest.nodes
          .filter(card => manual.has(card.id) && (card.categoryId || 'shots') === (node.categoryId || 'shots'))
          .map(card => ({ ...card.position, ...resolveNodeVisualSize(card) }))) : null
        let next: Viewport | null = null
        if (bounds) {
          const fittingEditor = editingBoundsFitInView(bounds, view, editor) ? editor : null
          next = fitEditingBounds(bounds, view, fittingEditor, viewport.zoom)
        } else if (editor) {
          next = revealEditor(viewport, view, editor, derived, latest.selectedNodeIds.length, dragging.current)
        }
        if (next) {
          animating = true
          animate(next.zoom, next, 200, () => { animating = false })
        }
      }
      frame.current = requestAnimationFrame(() => {
        // A derivation adds and connects the card in separate synchronous store writes.
        // Use the graph at the first frame, before waiting for the editor or model.
        const mode = selectionRevealMode(id, previousNodes, useGenerationCanvasStore.getState().edges)
        if (manual || mode) frame.current = requestAnimationFrame(() => reveal(mode === 'fit'))
      })
    })
    return () => {
      host?.removeEventListener('pointerdown', handlePointerDown, true)
      host?.removeEventListener('wheel', stop, true)
      win?.removeEventListener('pointerup', clearPanePointer, true)
      win?.removeEventListener('pointercancel', clearPanePointer, true)
      unsubscribe()
      stop()
    }
  }, [hostRef, renderedNodesRef, dragging, getViewport, animate, cancel, cancelPending, readOnly])
  return takeViewport
}

type OpenFit = Pick<Parameters<typeof useAutoFitOnLoad>[0], 'nodes' | 'activeCategoryId' | 'hasRememberedViewport' | 'ready' | 'zoomRef' | 'offsetRef'>

export function useCanvasEditingFit({
  hostRef, nodes, nodeById, groupBoxes, activeCategoryId, hasRememberedViewport, ready, readOnly, zoomRange: [minZoom, maxZoom],
  draggingRef, zoomRef, offsetRef, animateViewportTo, cancelViewportAnimation, rememberManualViewport,
}: OpenFit & {
  hostRef: React.RefObject<HTMLDivElement | null>
  nodeById: ReadonlyMap<string, GenerationCanvasNode>
  groupBoxes: readonly CanvasGroupBox[]
  readOnly: boolean
  zoomRange: readonly [min: number, max: number]
  draggingRef: React.RefObject<boolean>
  animateViewportTo: (zoom: number, offset: Viewport, duration: number) => void
  rememberManualViewport: (settled: Viewport) => void
  cancelViewportAnimation: () => void
}) {
  const flow = useReactFlow()
  const flowStore = useReactFlowStoreApi()
  // 全览计入节点外置标题，定位单组只取组框。框名已包含在框内，编辑模式另量标题和浮条。
  // 「适应」= 让我看全（09-07），所以每一支都框进同一块现量空地 editingView(host)：舞台扣掉此刻的底部停靠条和浮动 Agent 窗。
  // 手动适应时，先用 getViewportForBounds 在这块空地里按留白 0.12 算出 overview。无单选编辑器时保留全览。
  // 多节点画布若全览缩放低于 LIGHTWEIGHT_NODE_ZOOM_THRESHOLD（isZoomedOutForLightweight），
  // 或空地容不下 bounds ∪ editor，也保留 overview。
  // 单选可编辑卡时，单节点画布或全览可读且能容纳编辑器的多节点画布与首进共用 fitEditingBounds(bounds, view, editor)。
  const fitView = React.useCallback((animate = false, opening = false, frame?: CanvasGroupBox) => {
    if (!nodes.length) return
    const host = hostRef.current
    if (!host) return
    const view = editingView(host)
    if (!view.width || !view.height) return
    const nodeBounds = frame ? null : flow.getNodesBounds(flow.getNodes())
    const bounds = frame ? { x: frame.left, y: frame.top, width: frame.width, height: frame.height } : unionCanvasFitBounds([
      nodeBounds,
      ...groupBoxes.map((box) => ({ x: box.left, y: box.top, width: box.width, height: box.height })),
    ])
    if (!bounds) return
    const target = nodeBounds ? overviewBounds(bounds, nodeBounds) : bounds
    const inView = getViewportForBounds(target, view.width, view.height, minZoom, Math.min(maxZoom, CANVAS_FOCUS_MAX_ZOOM), fitPaddingFromRatio(0.12))
    const overview = { x: inView.x + view.left, y: inView.y + view.top, zoom: inView.zoom }
    const ids = useGenerationCanvasStore.getState().selectedNodeIds
    const editor = ids.length === 1 ? selectedEditor(host, nodeById.get(ids[0]!), flow.getViewport().zoom) : null
    const fitEditor = !frame && Boolean(editor && (nodes.length === 1 || (!isZoomedOutForLightweight(overview.zoom) && editingBoundsFitInView(bounds, view, editor))))
    const next = opening || fitEditor
      ? fitEditingBounds(bounds, view, editor)
      : overview
    if (![next.x, next.y, next.zoom].every((value) => Number.isFinite(value))) return
    cancelViewportAnimation()
    if (animate) {
      animateViewportTo(next.zoom, next, 200)
      return
    }
    void flow.setViewport(next, { duration: 0 })
    if (!opening) rememberManualViewport(flow.getViewport())
  }, [animateViewportTo, cancelViewportAnimation, flow, groupBoxes, hostRef, maxZoom, minZoom, nodeById, nodes.length, rememberManualViewport])
  useAutoFitOnLoad({
    ready,
    nodes,
    activeCategoryId,
    hasRememberedViewport,
    fitView,
    revealRememberedSelection: () => {
      const host = hostRef.current
      const ids = useGenerationCanvasStore.getState().selectedNodeIds
      if (!host || ids.length !== 1 || readOnly || draggingRef.current) return
      const current = flow.getViewport()
      const editor = selectedEditor(host, nodeById.get(ids[0]!), current.zoom)
      if (!editor) return
      const view = editingView(host)
      const next = revealEditor(current, view, editor, true, ids.length, draggingRef.current)
      if (next) animateViewportTo(next.zoom, next, 200)
    },
    stageRef: hostRef,
    zoomRef,
    offsetRef,
    hasFlowNode: (id) => flowStore.nodesStore.getState().nodeLookup.has(id),
  })
  const reveal = useGenerationViewStore((state) => state.reveal)
  React.useEffect(() => {
    if (!ready || readOnly || reveal?.view !== 'canvas') return
    const frame = groupBoxes.find((box) => box.group.id === reveal.key)
    if (!frame || !hostRef.current?.clientWidth) return
    fitView(true, false, frame)
    useGenerationViewStore.setState({ reveal: null })
  }, [fitView, groupBoxes, hostRef, readOnly, ready, reveal])
  return fitView
}
