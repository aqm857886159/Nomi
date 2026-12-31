import React from 'react'
import { useTranslation } from 'react-i18next'
import type { ReactFlowInstance, Viewport } from '@xyflow/react'
import { getDesktopBridge } from '../../../desktop/bridge'
import {
  subscribeBrowserAssetsImportToCanvas,
  type BrowserAssetCanvasImportItem,
} from '../../../ui/browser/overlay/globalAssetPopoverEvents'
import { toast } from '../../../ui/toast'
import { useWorkbenchStore } from '../../workbenchStore'
import { importBrowserAssetsToGenerationCanvas } from '../components/canvasStageDrop'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { composerFocusFootprint } from '../nodes/composerCanvasPlacement'
import { FOCUS_GENERATION_NODE_EVENT, resolveNodeVisualSize, safeNodePosition } from '../nodes/nodeSizing'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { readCanvasView, registerCanvasViewMeasure } from '../store/canvasVisibleArea'
import type { GenerationFlowEdge, GenerationFlowNode } from './generationCanvasReactFlowAdapter'
import { resolveCanvasBatchViewport, resolveCanvasFocusViewport, resolvePendingCanvasFocus, type PendingCanvasFocus } from './focusViewportRecovery'
import { editingView, measureEditingView, overviewBounds, selectedEditor } from './selectionComposerViewport'
import { EXTERNAL_FLASH_MS, useNodeExternalHighlightStore } from '../store/nodeExternalHighlightStore'

type HostEffectsArgs = {
  animateViewportTo: (zoom: number, offset: { x: number; y: number }, duration?: number) => void
  cancelViewportAnimation: () => void
  activeCategoryId: string
  flow: ReactFlowInstance<GenerationFlowNode, GenerationFlowEdge>
  hostRef: React.RefObject<HTMLDivElement | null>
  nodes: GenerationCanvasNode[]
  allNodes: GenerationCanvasNode[]
  setStageSize: React.Dispatch<React.SetStateAction<{ width: number; height: number }>>
  onViewportSettled?: (viewport: { x: number; y: number; zoom: number }) => void
  setFocusFlashNodeId: React.Dispatch<React.SetStateAction<string | null>>
}

export function useGenerationCanvasReactFlowHostEffects({
  activeCategoryId,
  animateViewportTo,
  cancelViewportAnimation,
  flow,
  hostRef,
  nodes,
  allNodes,
  setStageSize,
  onViewportSettled,
  setFocusFlashNodeId,
}: HostEffectsArgs): void {
  const { t } = useTranslation()
  const setActiveCategoryId = useWorkbenchStore((state) => state.setActiveCategoryId)
  const selectNode = useGenerationCanvasStore((state) => state.selectNode)
  const pendingFocusRef = React.useRef<PendingCanvasFocus | null>(null)
  // 对焦请求的“门铃”：同分类、节点没变时（再点一次侧栏 / 出成片回来），下面那个 effect 的其它依赖都不变，
  // 光写 pendingFocusRef 没人来取——对焦请求必须自己触发一次评估。
  const [focusRequest, setFocusRequest] = React.useState(0)
  const focusFlashTimerRef = React.useRef<number | null>(null)
  const liveViewportRef = React.useRef({ activeCategoryId, flow })
  liveViewportRef.current = { activeCategoryId, flow }

  React.useEffect(() => {
    const handleFocusNode = (event: Event) => {
      const detail = (event as CustomEvent<{ nodeId?: unknown; nodeIds?: readonly string[]; select?: unknown }>).detail
      const batch = detail?.nodeIds
      const nodeId = batch ? batch[0] : detail?.nodeId
      // 「跳到这个节点」和「选中它」是两件事。默认两件一起做（「跳到源节点」「刚建好的那一个」
      // 都要接着就编辑），但**带我去看一批东西**的入口必须能只跳不选——选中会浮出那张
      // composer，把旁边的镜头盖住（golden 走查量到「第 2 镜没有可点中的位置」就是这么来的）。
      const select = detail?.select !== false
      if (typeof nodeId !== 'string' || !nodeId) return
      const target = useGenerationCanvasStore.getState().nodes.find((node) => node.id === nodeId)
      if (!target) {
        toast(t('generationCommon.node.sourceNoLongerExists'), 'warning')
        return
      }
      const viewport = flow.getViewport()
      const focus: PendingCanvasFocus = {
        nodeId,
        ...(batch ? { batch } : {}),
        categoryId: target.categoryId || 'shots',
        viewport: { x: viewport.x, y: viewport.y, zoom: viewport.zoom },
      }
      pendingFocusRef.current = focus
      setFocusRequest((count) => count + 1)
      setActiveCategoryId(target.categoryId || 'shots')
      if (select) selectNode(nodeId)
      // 显式对焦接管本次视口过渡：selectNode 会同步触发 useSelectionComposerPan 预约双帧平移（沿用当前缩放），
      // 必须立即取消它，否则两帧后会把对焦的缩回全貌动画覆盖回旧缩放（canvas-focus-composer-visible）。
      cancelViewportAnimation()
    }
    window.addEventListener(FOCUS_GENERATION_NODE_EVENT, handleFocusNode)
    return () => window.removeEventListener(FOCUS_GENERATION_NODE_EVENT, handleFocusNode)
  }, [cancelViewportAnimation, flow, selectNode, setActiveCategoryId, t])

  React.useEffect(() => {
    const pending = pendingFocusRef.current
    const decision = resolvePendingCanvasFocus(
      pending,
      activeCategoryId,
      nodes,
      allNodes,
    )
    if (decision.type === 'wait') return
    pendingFocusRef.current = null
    if (decision.type === 'restore') {
      onViewportSettled?.(decision.viewport)
      // 直写前先取消在飞的自动让位（我们自己的 rAF 调度器），再以 duration=0 直写。
      cancelViewportAnimation()
      void flow.setViewport(decision.viewport, { duration: 0 })
      return
    }
    if (pending?.batch) {
      const inBatch = new Set(pending.batch)
      const cards = nodes.filter((node) => inBatch.has(node.id)).sort((a, b) => Number(b.id === decision.node.id) - Number(a.id === decision.node.id))
      useNodeExternalHighlightStore.getState().flashNodes(cards.map((node) => node.id))
      const next = hostRef.current && resolveCanvasBatchViewport(cards.map((node) => {
        const box = { ...safeNodePosition(node), ...resolveNodeVisualSize(node) }
        return overviewBounds(box, box)
      }), editingView(hostRef.current))
      if (!next) return
      cancelViewportAnimation()
      animateViewportTo(next.zoom, { x: next.x, y: next.y }, 220)
      return
    }
    const size = resolveNodeVisualSize(decision.node)
    setFocusFlashNodeId(decision.node.id)
    if (focusFlashTimerRef.current !== null) window.clearTimeout(focusFlashTimerRef.current)
    focusFlashTimerRef.current = window.setTimeout(() => {
      setFocusFlashNodeId((current) => current === decision.node.id ? null : current)
      focusFlashTimerRef.current = null
    }, EXTERNAL_FLASH_MS)
    // 聚焦跳转也走我们自己的调度器：React Flow 的 setCenter({ duration }) 同样是 d3 过渡，
    // 撞上 pane 那一帧 0×0 的 extent 缓存就会算出 NaN 视口，被打断时 promise 也永不结算。
    const host = hostRef.current
    if (host) {
      // 对焦框住的是「节点 + 选中后出现的生成框」，可见区要扣掉浮层（浮动 Agent 窗、迷你画面窗、缩放条、工具条）。
      // 生成框只在选中时出现：只去看、没选中的，不给它留位置。
      const selected = useGenerationCanvasStore.getState().selectedNodeIds
      const editing = selected.length === 1 && selected[0] === decision.node.id
      const view = editingView(host, editing ? selectedEditor(host, decision.node, flow.getViewport().zoom) : null)
      const position = safeNodePosition(decision.node)
      const next = resolveCanvasFocusViewport({
        node: { x: position.x, y: position.y, width: size.width, height: size.height },
        composer: composerFocusFootprint(decision.node.kind),
        view,
        editing,
      })
      cancelViewportAnimation()
      animateViewportTo(next.zoom, { x: next.x, y: next.y }, 220)
    }
    return
  }, [activeCategoryId, allNodes, animateViewportTo, cancelViewportAnimation, flow, focusRequest, hostRef, nodes, onViewportSettled, setFocusFlashNodeId])

  React.useEffect(() => () => {
    if (focusFlashTimerRef.current !== null) window.clearTimeout(focusFlashTimerRef.current)
  }, [])

  // 以前这里还有一段「撤销掉被聚焦的节点 → 把视口退回聚焦前」：它是给「复制变体后程序自动聚焦过去」配的撤销对称。
  // 2026-09-25 起复制 / 落地都不再自动聚焦，聚焦只剩用户自己点的定位；撤销不再替他挪画布（程序不主动移动画布）。

  React.useEffect(() => {
    const host = hostRef.current
    if (!host) return undefined
    // 新东西落在可见区要知道「可见区多大」：store 层的 addNode 够不到这个组件，要用时现调这里登记的量法（canvasVisibleArea）。
    // 同一趟测量既给出通用空地，也保留新卡正下方实际需要避让的浮层。
    const unregister = registerCanvasViewMeasure(() => {
      const measured = measureEditingView(host, null, { forInsertion: true })
      const { activeCategoryId: categoryId, flow: currentFlow } = liveViewportRef.current
      const viewport = currentFlow.getViewport()
      return Number.isFinite(viewport.zoom) && viewport.zoom > 0 && Number.isFinite(viewport.x) && Number.isFinite(viewport.y)
        ? { ...measured, viewport: { categoryId, zoom: viewport.zoom, offset: { x: viewport.x, y: viewport.y } } }
        : measured
    })
    const updateSize = () => {
      const rect = host.getBoundingClientRect()
      setStageSize({ width: rect.width, height: rect.height })
      // 尺寸一变就量一次：画布随后被藏起来时，「最后一次在屏上量到的」至少和最后的尺寸一致。
      readCanvasView()
    }
    updateSize()
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(updateSize)
    observer?.observe(host)
    return () => {
      observer?.disconnect()
      unregister()
    }
  }, [hostRef, setStageSize])

  React.useEffect(() => {
    const host = hostRef.current
    if (!host) return undefined
    const aliases: Array<[string, string]> = [
      ['.react-flow__viewport', 'generation-canvas-v2__canvas'],
      ['.react-flow__edges', 'generation-canvas-v2__edges'],
      ['.react-flow__nodes', 'generation-canvas-v2__nodes'],
    ]
    const applyAliases = () => {
      for (const [selector, className] of aliases) host.querySelector(selector)?.classList.add(className)
    }
    applyAliases()
    const observer = new MutationObserver(applyAliases)
    observer.observe(host, { childList: true, subtree: true })
    return () => observer.disconnect()
  }, [hostRef])
}

type BrowserAssetImportEffectsArgs = {
  activeCategoryId: string
  getInsertionPosition: () => { x: number; y: number }
  readOnly: boolean
}

export function useBrowserAssetImportEffects({
  activeCategoryId,
  getInsertionPosition,
  readOnly,
}: BrowserAssetImportEffectsArgs): void {
  const { t } = useTranslation()
  const handleImport = React.useCallback((assets: readonly BrowserAssetCanvasImportItem[]) => {
    if (readOnly) return
    void importBrowserAssetsToGenerationCanvas(assets, {
      basePosition: getInsertionPosition(),
      categoryId: activeCategoryId,
    }).then((result) => {
      if (!result) return
      if (result.createdCount === 0) {
        toast(t('generationCommon.canvas.noImportableAssets'), 'info')
        return
      }
      toast(
        result.createdCount === 1
          ? t('generationCommon.canvas.importedOne')
          : t('generationCommon.canvas.importedMany', { count: result.createdCount }),
        'success',
      )
    })
  }, [activeCategoryId, getInsertionPosition, readOnly, t])

  React.useEffect(() => subscribeBrowserAssetsImportToCanvas(handleImport), [handleImport])

  React.useEffect(() => {
    const bridge = getDesktopBridge()?.browser?.assetOverlay
    if (!bridge?.onImportToCanvas) return undefined
    return bridge.onImportToCanvas((payload) => {
      const assets = Array.isArray(payload?.assets) ? payload.assets as BrowserAssetCanvasImportItem[] : []
      handleImport(assets)
    })
  }, [handleImport])
}

/**
 * 把 store 记住的视口同步给 React Flow（仅在切分类或外部还原真不一致时直接写入），
 * 并识别紧随其后的无来源事件 onMoveEnd 回声。
 */
export function useFlowViewportStoreSync(input: {
  rememberManualViewport: (viewport: Viewport) => void
  storeSyncEchoRef: React.RefObject<Viewport | null>
  activeCategoryId: string
  viewport: Viewport
  flow: Pick<ReactFlowInstance<GenerationFlowNode, GenerationFlowEdge>, 'getViewport' | 'setViewport' | 'zoomTo' | 'setCenter'>
  cancelViewportAnimation: () => void
  onSynced: (viewport: Viewport) => void
}) {
  const { activeCategoryId, viewport, flow, cancelViewportAnimation, onSynced, rememberManualViewport, storeSyncEchoRef } = input
  const appliedViewportKeyRef = React.useRef(`${activeCategoryId}:${viewport.x}:${viewport.y}:${viewport.zoom}`)
  const zoomTo = React.useCallback((nextZoom: number) => {
    cancelViewportAnimation()
    void flow.zoomTo(nextZoom, { duration: 0 })
    rememberManualViewport(flow.getViewport())
  }, [flow, cancelViewportAnimation, rememberManualViewport])
  const handleMinimapJump = React.useCallback((point: { x: number; y: number }) => {
    cancelViewportAnimation()
    void flow.setCenter(point.x, point.y, { zoom: flow.getViewport().zoom, duration: 0 })
    rememberManualViewport(flow.getViewport())
  }, [flow, cancelViewportAnimation, rememberManualViewport])
  const handleZoomByStep = React.useCallback((direction: -1 | 1) => {
    const current = flow.getViewport().zoom
    zoomTo(current * (direction > 0 ? 1.1 : 1 / 1.1))
  }, [flow, zoomTo])

  const isStoreSyncEcho = React.useCallback((next: Viewport) => {
    const echo = storeSyncEchoRef.current
    storeSyncEchoRef.current = null
    return Boolean(echo) && Math.abs(echo!.x - next.x) < 0.5 && Math.abs(echo!.y - next.y) < 0.5 && Math.abs(echo!.zoom - next.zoom) < 1e-3
  }, [storeSyncEchoRef])

  React.useEffect(() => {
    const nextKey = `${activeCategoryId}:${viewport.x}:${viewport.y}:${viewport.zoom}`
    if (appliedViewportKeyRef.current === nextKey) return
    appliedViewportKeyRef.current = nextKey
    onSynced(viewport)
    const current = flow.getViewport()
    if (Math.abs(current.x - viewport.x) < 0.5 && Math.abs(current.y - viewport.y) < 0.5 && Math.abs(current.zoom - viewport.zoom) < 1e-3) return
    cancelViewportAnimation()
    storeSyncEchoRef.current = viewport
    void flow.setViewport(viewport, { duration: 0 })
  }, [activeCategoryId, cancelViewportAnimation, flow, onSynced, storeSyncEchoRef, viewport])

  return { isStoreSyncEcho, zoomTo, handleMinimapJump, handleZoomByStep }
}
