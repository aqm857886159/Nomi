import React from 'react'
import { getViewportForBounds } from '@xyflow/react'
import { useWorkbenchStore } from '../../workbenchStore'
import { collectCanvasOverlayRects } from '../../generation/workspaceBottomDocks'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { getUndoJournalGeneration } from '../events/canvasPatchHistory'
import { arrivalBounds, nextUnseenArrivals, resolveArrivalHint, type ArrivalHint } from '../components/canvasArrivalModel'
import { CANVAS_MIN_ZOOM, fitPaddingFromRatio, type CanvasFitRect } from '../model/canvasFitBounds'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { resolveFreeViewRect, type FocusViewRect } from './focusViewportRecovery'
import { fitEditingBounds, selectedEditor } from './selectionComposerViewport'

type FlowViewport = { x: number; y: number; zoom: number }

export function resolveArrivalViewport(input: {
  bounds: CanvasFitRect
  free: FocusViewRect
  maxZoom: number
  editor: Parameters<typeof fitEditingBounds>[2]
}): FlowViewport {
  const { bounds, free, maxZoom, editor } = input
  if (editor) return fitEditingBounds(bounds, free, editor, maxZoom)
  const fitted = getViewportForBounds(bounds, free.width, free.height, CANVAS_MIN_ZOOM, maxZoom, fitPaddingFromRatio(0.2))
  return { x: fitted.x + free.left, y: fitted.y + free.top, zoom: fitted.zoom }
}

/**
 * 画布边缘提示的宿主状态（纯逻辑在 components/canvasArrivalModel.ts）。
 *
 * 基线：「打开的是哪一张画布」用撤销日志的 generation 判（`getUndoJournalGeneration`：只在打开 / 切换 /
 * 清空画布时变）。它一变就重新登记全部节点当基线——打开项目时恢复出来的几十张卡不是「新到的」。
 *
 * 点提示 = 用户要它动：先切到那个分类（若不在），再用定位动画把那一批框进扣掉浮层后的自由区
 * （若包含当前唯一选中的节点，一并留出其生成框与顶部浮条空位，避免底栏压住左下角缩放条 / 底部工具条）；
 * 缩放不放大（只在装不下时缩小）。这是这个画布上仅有的几条「程序移动视口」之一，且只由这一次点击触发。
 */
export function useCanvasArrivalHint(input: {
  ready: boolean
  allNodes: readonly GenerationCanvasNode[]
  activeCategoryId: string
  getViewport: () => FlowViewport
  viewportSettleVersion: number
  stageSize: { width: number; height: number }
  animateViewportTo: (zoom: number, offset: { x: number; y: number }, duration?: number) => void
  hostRef?: React.RefObject<HTMLDivElement | null>
}): { hint: ArrivalHint | null; goToArrivals: () => void } {
  const { ready, allNodes, activeCategoryId, getViewport, viewportSettleVersion, stageSize, animateViewportTo, hostRef } = input
  const setActiveCategoryId = useWorkbenchStore((state) => state.setActiveCategoryId)
  const baselineRef = React.useRef<{ generation: number; ids: Set<string> } | null>(null)
  const [unseen, setUnseen] = React.useState<string[]>([])
  const unseenRef = React.useRef(unseen)
  unseenRef.current = unseen
  const visible = React.useMemo(() => {
    const liveViewport = getViewport()
    return stageSize.width > 0 && stageSize.height > 0 && liveViewport.zoom > 0
      ? { x: -liveViewport.x / liveViewport.zoom, y: -liveViewport.y / liveViewport.zoom, width: stageSize.width / liveViewport.zoom, height: stageSize.height / liveViewport.zoom }
      : null
  // viewportSettleVersion triggers recompute cleanly only after pan/zoom/animation settles.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [getViewport, stageSize.height, stageSize.width, viewportSettleVersion])

  React.useEffect(() => {
    if (!ready) {
      baselineRef.current = null
      setUnseen((previous) => (previous.length ? [] : previous))
      return
    }
    const generation = getUndoJournalGeneration()
    const baseline = baselineRef.current && baselineRef.current.generation === generation ? baselineRef.current.ids : null
    const next = nextUnseenArrivals({ previousIds: baseline, unseen: baseline ? unseenRef.current : [], nodes: allNodes, activeCategoryId, visible })
    baselineRef.current = { generation, ids: new Set(allNodes.map((node) => node.id)) }
    setUnseen((previous) => (previous.length === next.length && previous.every((id, index) => id === next[index]) ? previous : next))
  }, [activeCategoryId, allNodes, ready, visible])

  const hint = React.useMemo(
    () => resolveArrivalHint({ unseen, nodes: allNodes, activeCategoryId, visible }),
    [activeCategoryId, allNodes, unseen, visible],
  )

  // 点提示时若要先切分类：等切过去（那个分类记住的视口已由画布同步写好）再动画过去。
  const pendingGoRef = React.useRef<{ categoryId: string; nodeIds: string[] } | null>(null)
  const animateToArrivals = React.useCallback((nodeIds: readonly string[]) => {
    const bounds = arrivalBounds(nodeIds, allNodes)
    if (!bounds || !(stageSize.width > 0 && stageSize.height > 0)) return
    const host = hostRef?.current ?? null
    const stageRect = host?.getBoundingClientRect()
    const free: FocusViewRect = host && stageRect
      ? resolveFreeViewRect(stageRect, collectCanvasOverlayRects(host, stageRect))
      : { left: 0, top: 0, width: stageSize.width, height: stageSize.height }
    const currentViewport = getViewport()
    const maxZoom = Math.max(CANVAS_MIN_ZOOM, currentViewport.zoom || 1)
    const selectedIds = useGenerationCanvasStore.getState().selectedNodeIds
    const selectedArrival = selectedIds.length === 1 && nodeIds.includes(selectedIds[0]!)
      ? allNodes.find((node) => node.id === selectedIds[0])
      : undefined
    const editor = host && selectedArrival ? selectedEditor(host, selectedArrival, currentViewport.zoom || 1) : null
    const next = resolveArrivalViewport({ bounds, free, maxZoom, editor })
    if (![next.x, next.y, next.zoom].every(Number.isFinite)) return
    animateViewportTo(next.zoom, { x: next.x, y: next.y }, 220)
  }, [allNodes, animateViewportTo, getViewport, hostRef, stageSize.height, stageSize.width])

  React.useEffect(() => {
    const pending = pendingGoRef.current
    if (!pending || pending.categoryId !== activeCategoryId) return
    pendingGoRef.current = null
    animateToArrivals(pending.nodeIds)
  }, [activeCategoryId, animateToArrivals])

  const goToArrivals = React.useCallback(() => {
    if (!hint) return
    if (hint.categoryId !== activeCategoryId) {
      pendingGoRef.current = { categoryId: hint.categoryId, nodeIds: hint.nodeIds }
      setActiveCategoryId(hint.categoryId)
      return
    }
    animateToArrivals(hint.nodeIds)
  }, [activeCategoryId, animateToArrivals, hint, setActiveCategoryId])

  return { hint, goToArrivals }
}
