import React from 'react'
import { CENTER_PLACEMENT_ANCHOR, type CanvasPlacement, type PasteViewportBounds } from '../model/canvasPlacement'
import { resolveFreeViewRect, type FocusViewRect } from './focusViewportRecovery'
import { collectCanvasOverlayRects } from '../../generation/workspaceBottomDocks'

type ClientPoint = { x: number; y: number }
type StageRect = Pick<DOMRect, 'left' | 'top' | 'right' | 'bottom' | 'width' | 'height'>

/**
 * Cmd/Ctrl+V 的落点：鼠标最后一次停在画布舞台里的那一点；鼠标不在舞台上（在侧栏、时间轴、窗口外）
 * 才回退到舞台中央。两种都以粘贴物的**中心**压在这一点（tldraw `putContentOntoCurrentPage` /
 * Excalidraw `addElementsFromPasteOrLibrary` 同一约定，见 docs/plan/2026-09-21-alt-drag-duplicate.md）。
 *
 * 屏幕→画布只经画布内核换算（`toCanvasPoint` = React Flow screenToFlowPosition），这里不手算 offset/zoom。
 */
export function resolvePastePlacement(input: {
  lastPointer: ClientPoint | null
  stageRect: StageRect | null
  freeRect?: FocusViewRect
  toCanvasPoint: (clientX: number, clientY: number) => { x: number; y: number }
}): (CanvasPlacement & { bounds: PasteViewportBounds }) | null {
  const { stageRect, toCanvasPoint } = input
  const client = resolveStageClientPoint(input.lastPointer, stageRect)
  if (!stageRect || !client) return null
  const view = input.freeRect ?? { left: 0, top: 0, width: stageRect.width, height: stageRect.height }
  const left = stageRect.left + view.left, top = stageRect.top + view.top
  const start = toCanvasPoint(left, top)
  const end = toCanvasPoint(left + view.width, top + view.height)
  const width = end.x - start.x, height = end.y - start.y
  if (!(width > 0 && height > 0)) return null
  return {
    point: toCanvasPoint(client.x, client.y), anchor: CENTER_PLACEMENT_ANCHOR,
    bounds: { visibleBounds: { ...start, width, height }, zoom: view.width / width },
  }
}

/**
 * 「键盘动作落在哪」的视口坐标：鼠标在舞台里 → 那一点；否则舞台中央；舞台没量到 → null。
 * 粘贴（Cmd+V）与新建（Tab 打开添加菜单）共用这一个判据，不各记一份指针。
 */
export function resolveStageClientPoint(lastPointer: ClientPoint | null, stageRect: StageRect | null): ClientPoint | null {
  if (!stageRect || stageRect.width <= 0 || stageRect.height <= 0) return null
  const pointerInStage = lastPointer
    && lastPointer.x >= stageRect.left && lastPointer.x <= stageRect.right
    && lastPointer.y >= stageRect.top && lastPointer.y <= stageRect.bottom
  return pointerInStage
    ? lastPointer
    : { x: stageRect.left + stageRect.width / 2, y: stageRect.top + stageRect.height / 2 }
}

export function useCanvasPastePlacement(
  hostRef: React.RefObject<HTMLElement | null>,
  toCanvasPoint: (clientX: number, clientY: number) => { x: number; y: number },
  pasteNodes: (point: CanvasPlacement['point'], anchor: CanvasPlacement['anchor'], bounds: PasteViewportBounds) => void,
) {
  // 最后一次在舞台里的指针位置；离开舞台即清空（离开后按 V 应回到舞台中央，而不是离开前那一点）。
  const lastPointerRef = React.useRef<ClientPoint | null>(null)
  React.useEffect(() => {
    const host = hostRef.current
    if (!host) return undefined
    const remember = (event: PointerEvent) => { lastPointerRef.current = { x: event.clientX, y: event.clientY } }
    const forget = () => { lastPointerRef.current = null }
    host.addEventListener('pointermove', remember, { capture: true, passive: true })
    host.addEventListener('pointerdown', remember, { capture: true, passive: true })
    host.addEventListener('pointerleave', forget)
    return () => {
      host.removeEventListener('pointermove', remember, { capture: true })
      host.removeEventListener('pointerdown', remember, { capture: true })
      host.removeEventListener('pointerleave', forget)
    }
  }, [hostRef])
  const getPastePlacement = React.useCallback((client?: ClientPoint) => {
    const host = hostRef.current
    if (!host) return null
    const stageRect = host.getBoundingClientRect()
    return resolvePastePlacement({
      lastPointer: client ?? lastPointerRef.current, stageRect, toCanvasPoint,
      freeRect: resolveFreeViewRect(stageRect, collectCanvasOverlayRects(host, stageRect)),
    })
  }, [hostRef, toCanvasPoint])
  const pasteAtClientPoint = React.useCallback((client?: ClientPoint) => {
    const placement = getPastePlacement(client)
    if (placement) pasteNodes(placement.point, placement.anchor, placement.bounds)
  }, [getPastePlacement, pasteNodes])
  const getStageClientPoint = React.useCallback(
    () => resolveStageClientPoint(lastPointerRef.current, hostRef.current?.getBoundingClientRect() ?? null),
    [hostRef],
  )
  return React.useMemo(() => ({ getPastePlacement, getStageClientPoint, pasteAtClientPoint }), [getPastePlacement, getStageClientPoint, pasteAtClientPoint])
}
