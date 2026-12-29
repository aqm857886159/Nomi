import React from 'react'
import { useReactFlow, useReactFlowStoreApi, getViewportForBounds, type Viewport } from '@xyflow/react'
import { fitPaddingFromRatio, unionCanvasFitBounds } from '../model/canvasFitBounds'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { isZoomedOutForLightweight } from '../components/canvasNodeLevelOfDetail'
import type { CanvasGroupBox } from '../components/GroupFrame'
import { useAutoFitOnLoad } from '../components/useAutoFitOnLoad'
import { useGenerationViewStore } from '../../generation/list/generationViewStore'
import { useWorkbenchStore } from '../../workbenchStore'
import { getActiveCanvasGestureContext } from '../events/canvasGestureContext'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { shouldMountGenerationComposer } from '../nodes/generationComposerVisibility'
import { nodeHasGenerationComposer } from '../nodes/resolveRenderKind'
import { isRegionEditOpen, useRegionEditSession } from '../regionEdit/regionEditSession'
import { nodeSelectedModelAddress } from '../nodes/controls/parameterControlModel'
import { CANVAS_FOCUS_MAX_ZOOM } from './focusViewportRecovery'
import { composerMounted, editingBoundsFitInView, editingView, fitEditingBounds, overviewBounds, revealEditor, revealRegionAboveDock, selectedEditor, selectionRevealMode } from './selectionComposerViewport'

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
  const flowStore = useReactFlowStoreApi() // multiSelectionActive = Shift held: the next card to pick must not slide away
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
    let pressedSelection: { id: string; x: number; y: number } | undefined
    const hasMarqueeSelection = (el: HTMLDivElement) =>
      typeof el.querySelector === 'function' && Boolean(el.querySelector('.react-flow__selection'))
    const stop = () => {
      pressedSelection = undefined
      cancelPending()
      if (animating) cancel()
      animating = false
    }
    const handlePointerDown = (event: Event) => {
      stop()
      const target = event.target as Element | null
      const mouse = event as Partial<MouseEvent>
      // The pane wraps every card. Only a press directly on the background starts a marquee.
      pointerDownOnPane = target?.matches?.('.react-flow__pane') ?? false
      const card = target?.closest?.<HTMLElement>('.react-flow__node')
      const selection = useGenerationCanvasStore.getState().selectedNodeIds
      if ((!mouse.button || mouse.button === 0) && selection.length === 1 && card?.dataset.id === selection[0]) {
        pressedSelection = { id: selection[0], x: mouse.clientX ?? 0, y: mouse.clientY ?? 0 }
      }
    }
    const clearPanePointer = () => { pointerDownOnPane = false }
    const host = hostRef.current
    host?.addEventListener('pointerdown', handlePointerDown, true)
    host?.addEventListener('wheel', stop, { capture: true, passive: true })
    const win = typeof window === 'undefined' ? null : window
    win?.addEventListener('pointerup', clearPanePointer, true)
    win?.addEventListener('pointercancel', clearPanePointer, true)
    const scheduleReveal = (id: string, regionOnly = false) => {
      if (!useGenerationCanvasStore.getState().nodes.some(node => node.id === id && shouldMountGenerationComposer(node))) return
      const previousNodes = renderedNodesRef.current
      const deadline = performance.now() + 500
      const reveal = (derived: boolean) => {
        const host = hostRef.current
        const latest = useGenerationCanvasStore.getState()
        if (!host || dragging.current || pointerDownOnPane || hasMarqueeSelection(host) || host.dataset.dragging === 'true' ||
          flowStore.optionsStore.getState().multiSelectionActive || latest.selectedNodeIds.length !== 1 || latest.selectedNodeIds[0] !== id) return
        const node = latest.nodes.find(candidate => candidate.id === id)
        if (!node || (node.categoryId || 'shots') !== useWorkbenchStore.getState().activeCategoryId || !shouldMountGenerationComposer(node)) return
        if (regionOnly && !isRegionEditOpen(id)) return
        const viewport = getViewport()
        const editor = selectedEditor(host, node, viewport.zoom)
        if (!editor) return
        // Derived videos wait for model aspect; existing cards wait for deferred composer mount to measure true height.
        const awaitingLayout = derived
          ? node.kind === 'video' && !nodeSelectedModelAddress(node.meta).modelKey
          : !composerMounted(host, id, regionOnly)
        if (awaitingLayout && performance.now() < deadline) {
          frame.current = requestAnimationFrame(() => reveal(derived))
          return
        }
        if (regionOnly && awaitingLayout) return
        const next = regionOnly
          ? revealRegionAboveDock(host, viewport, editor)
          : revealEditor(viewport, editingView(host, editor), editor, derived, latest.selectedNodeIds.length, dragging.current)
        if (next) {
          animating = true
          animate(next.zoom, next, 200, () => { animating = false })
        }
      }
      frame.current = requestAnimationFrame(() => {
        const mode = selectionRevealMode(id, previousNodes, useGenerationCanvasStore.getState().edges)
        if (mode) frame.current = requestAnimationFrame(() => reveal(mode === 'fit'))
      })
    }
    const unsubscribe = useGenerationCanvasStore.subscribe((state, previous) => {
      const [id] = state.selectedNodeIds
      if (state.selectedNodeIds === previous.selectedNodeIds ||
        (state.selectedNodeIds.length === 1 && previous.selectedNodeIds.length === 1 && previous.selectedNodeIds[0] === id)) return
      const added = state.nodes.length - previous.nodes.length
      if (added > 1 || (added === 1 && (getActiveCanvasGestureContext()?.source ?? 'user') !== 'user')) return
      stop()
      if (!id || state.selectedNodeIds.length !== 1 || dragging.current || pointerDownOnPane || (host && hasMarqueeSelection(host))) return
      scheduleReveal(id)
    })
    // 素材卡首次挂框沿用选卡让位。图片卡点菜单会打断选卡平移，换成局部编辑框后只补底栏相交的那一段。
    const unsubscribeRegionEdit = useRegionEditSession.subscribe(({ open }, { open: before }) => {
      const { selectedNodeIds: [id], nodes } = useGenerationCanvasStore.getState()
      if (open === before || !id || !(id in open) || id in before) return
      stop()
      scheduleReveal(id, nodeHasGenerationComposer(nodes.find(node => node.id === id)?.kind ?? ''))
    })
    // Fit View or panel resizes can push an already-selected editor off-screen; clicking the card reveals it again.
    const handleClick = (event: Event) => {
      const pressed = pressedSelection
      pressedSelection = undefined
      const target = event.target as Element | null
      const mouse = event as Partial<MouseEvent>
      if (!pressed || !target || dragging.current || host?.dataset.dragging === 'true') return
      if (Math.hypot((mouse.clientX ?? 0) - pressed.x, (mouse.clientY ?? 0) - pressed.y) > 4) return
      if (target.closest?.<HTMLElement>('.react-flow__node')?.dataset.id !== pressed.id) return
      if (target.closest?.('button, input, textarea, select, [contenteditable], [data-composer-host], [data-node-floating-toolbar]')) return
      scheduleReveal(pressed.id)
    }
    host?.addEventListener('click', handleClick, true)
    return () => {
      host?.removeEventListener('click', handleClick, true)
      host?.removeEventListener('pointerdown', handlePointerDown, true)
      host?.removeEventListener('wheel', stop, true)
      win?.removeEventListener('pointerup', clearPanePointer, true)
      win?.removeEventListener('pointercancel', clearPanePointer, true)
      unsubscribe()
      unsubscribeRegionEdit()
      stop()
    }
  }, [hostRef, renderedNodesRef, dragging, getViewport, animate, cancel, cancelPending, flowStore, readOnly])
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
  // 全览计入外置标题，单组取组框；每支都框进现量空地 editingView(host)（扣掉底部停靠条、时间轴与助手面板）。
  // 手动适应先算 0.12 留白 overview；单选且可读可容纳编辑器时，与首进共用 fitEditingBounds(bounds, view, editor)。
  const fitView = React.useCallback((animate = false, opening = false, frame?: CanvasGroupBox) => {
    if (!nodes.length || !hostRef.current) return
    const host = hostRef.current
    const ids = useGenerationCanvasStore.getState().selectedNodeIds
    const editor = !frame && ids.length === 1 ? selectedEditor(host, nodeById.get(ids[0]!), flow.getViewport().zoom) : null
    const view = editingView(host, editor)
    if (!view.width || !view.height) return
    const nodeBounds = frame ? null : flow.getNodesBounds(flow.getNodes())
    const bounds = frame
      ? { x: frame.left, y: frame.top, width: frame.width, height: frame.height }
      : unionCanvasFitBounds([nodeBounds, ...groupBoxes.map((b) => ({ x: b.left, y: b.top, width: b.width, height: b.height }))])
    if (!bounds) return
    const target = nodeBounds ? overviewBounds(bounds, nodeBounds) : bounds
    const inView = getViewportForBounds(target, view.width, view.height, minZoom, Math.min(maxZoom, CANVAS_FOCUS_MAX_ZOOM), fitPaddingFromRatio(0.12))
    const overview = { x: inView.x + view.left, y: inView.y + view.top, zoom: inView.zoom }
    const fitEditor = !frame && Boolean(editor && (nodes.length === 1 || (!isZoomedOutForLightweight(overview.zoom) && editingBoundsFitInView(bounds, view, editor))))
    const next = opening || fitEditor ? fitEditingBounds(bounds, view, editor) : overview
    if (![next.x, next.y, next.zoom].every(Number.isFinite)) return
    cancelViewportAnimation()
    if (animate) { animateViewportTo(next.zoom, next, 200); return }
    void flow.setViewport(next, { duration: 0 })
    if (!opening) rememberManualViewport(flow.getViewport())
  }, [animateViewportTo, cancelViewportAnimation, flow, groupBoxes, hostRef, maxZoom, minZoom, nodeById, nodes.length, rememberManualViewport])
  useAutoFitOnLoad({
    ready, nodes, activeCategoryId, hasRememberedViewport, fitView, stageRef: hostRef, zoomRef, offsetRef,
    hasFlowNode: (id) => flowStore.nodesStore.getState().nodeLookup.has(id),
    revealRememberedSelection: () => {
      const host = hostRef.current
      const ids = useGenerationCanvasStore.getState().selectedNodeIds
      if (!host || ids.length !== 1 || readOnly || draggingRef.current) return
      const current = flow.getViewport()
      const editor = selectedEditor(host, nodeById.get(ids[0]!), current.zoom)
      const next = editor ? revealEditor(current, editingView(host, editor), editor, true, ids.length, draggingRef.current) : null
      if (next) animateViewportTo(next.zoom, next, 200)
    },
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
