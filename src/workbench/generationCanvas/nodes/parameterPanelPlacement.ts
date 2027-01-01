import React from 'react'
import { resolveAnchoredPopoverPlacement } from '../../../design/anchoredPopoverPlacement'
import { shouldReduceMotion } from '../../../design/motion'
import { useModalEscapeHandler } from '../../../design/modalInputLayer'
import { workspaceInputSurfaceIsActive } from '../../shortcutSurface'

export function revealInScrollParent(el: HTMLElement): void {
  let scroller: HTMLElement | null = el.parentElement
  while (scroller) {
    const overflowY = getComputedStyle(scroller).overflowY
    if ((overflowY === 'auto' || overflowY === 'scroll') && scroller.scrollHeight > scroller.clientHeight + 1) break
    scroller = scroller.parentElement
  }
  if (!scroller) return
  const box = el.getBoundingClientRect()
  const view = scroller.getBoundingClientRect()
  const viewTop = view.top + scroller.clientTop
  const viewBottom = viewTop + scroller.clientHeight
  if (box.bottom <= viewBottom + 0.5 && box.top >= viewTop - 0.5) return
  const delta = box.height > scroller.clientHeight ? box.top - viewTop : box.bottom > viewBottom ? box.bottom - viewBottom : box.top - viewTop
  scroller.scrollBy({ top: delta, behavior: shouldReduceMotion() ? 'auto' : 'smooth' })
}

export const PANEL_MAX_WIDTH = 320
const PANEL_GAP = 6
const VIEWPORT_MARGIN = 8

export type ParameterPanelPlacement = {
  width: number
  left: number
  top: number
  maxHeight: number | undefined
  side: 'above' | 'below'
  measured: boolean
}

/**
 * 浏览器的可伸缩分段格（auto-fit）在 max-content 测量时只计算一列。
 * 暂时按同样的列规则展开所有候选，和其余真实控件一起测自然宽，再恢复正常折行。
 * 不另造一份控件，不猜中英文文本宽度；从真实面板只取一次尺寸。
 */
function measurePanel(panel: HTMLDivElement, scroller: HTMLElement): { width: number; height: number } {
  const previousWidth = panel.style.width
  const previousHeight = scroller.style.maxHeight
  const grids = [...panel.querySelectorAll<HTMLElement>('[role="radiogroup"]')]
    .filter(grid => grid.style.gridTemplateColumns.includes('auto-fit'))
    .map(grid => ({ grid, columns: grid.style.gridTemplateColumns }))
  // 选中项会加粗。按每项都可能被选中的宽度量，切换时无需增长或挤掉旁边的字。
  const selectable = [...panel.querySelectorAll<HTMLElement>('[role="radio"], [aria-pressed]')]
    .filter(item => !item.classList.contains('font-semibold'))
  for (const item of selectable) item.classList.add('font-semibold')
  panel.style.width = 'max-content'
  for (const { grid, columns } of grids) {
    grid.style.gridTemplateColumns = columns.replace('auto-fit', String(grid.childElementCount))
  }
  const width = panel.getBoundingClientRect().width
  for (const { grid, columns } of grids) grid.style.gridTemplateColumns = columns
  for (const item of selectable) item.classList.remove('font-semibold')
  panel.style.width = `${width}px`
  scroller.style.maxHeight = ''
  const height = panel.getBoundingClientRect().height
  scroller.style.maxHeight = previousHeight
  panel.style.width = previousWidth
  return { width, height }
}

/**
 * 参数浮层的静止定位：打开时按实际内容量尺寸并定位，选档、拖值、画布移动均不跟随；
 * 窗口尺寸变了才重测、重定位。点浮层外 / 按 Esc 关（Esc 不穿透到 Nomi 下拉）。
 */
export function useParameterPanelPlacement() {
  const [panelOpen, setPanelOpen] = React.useState(false)
  const [panelInit, setPanelInit] = React.useState<ParameterPanelPlacement | null>(null)
  const triggerRef = React.useRef<HTMLButtonElement | null>(null)
  const panelRef = React.useRef<HTMLDivElement | null>(null)
  const openPanel = (): void => {
    if (!triggerRef.current) return
    setPanelInit({ width: PANEL_MAX_WIDTH, left: 0, top: 0, maxHeight: undefined, side: 'above', measured: false })
    setPanelOpen(true)
  }
  React.useLayoutEffect(() => {
    if (!panelOpen) return
    const measure = () => {
      const trigger = triggerRef.current
      const panel = panelRef.current
      const scroller = panel?.firstElementChild as HTMLElement | null | undefined
      if (!trigger || !panel || !scroller) return
      const rect = trigger.getBoundingClientRect()
      const vh = window.innerHeight
      const work = trigger.closest('[data-shell-main]')?.getBoundingClientRect()
      const boundsTop = Math.max(0, work?.top ?? 0)
      const boundsBottom = Math.min(vh, work?.bottom ?? vh)
      const size = measurePanel(panel, scroller)
      const placed = resolveAnchoredPopoverPlacement(rect, size, 'center', PANEL_GAP, { width: window.innerWidth, height: boundsBottom - boundsTop, top: boundsTop }, 'top')
      const side: 'above' | 'below' = placed.top < rect.top ? 'above' : 'below'
      const edge = side === 'above' ? placed.top + Math.min(size.height, placed.maxHeight ?? size.height) : placed.top
      const room = side === 'above' ? edge - boundsTop - VIEWPORT_MARGIN : boundsBottom - VIEWPORT_MARGIN - edge
      setPanelInit({
        width: size.width,
        left: placed.left,
        top: side === 'above' ? vh - edge : edge,
        maxHeight: Math.max(0, room - 2),
        side,
        measured: true,
      })
    }
    measure()
    window.addEventListener('resize', measure)
    return () => window.removeEventListener('resize', measure)
  }, [panelOpen])
  const closePanel = React.useCallback((): void => {
    setPanelOpen(false)
    setPanelInit(null)
  }, [])
  useModalEscapeHandler(panelOpen, {
    canHandle: (event) =>
      workspaceInputSurfaceIsActive(triggerRef.current)
      && !(event?.target instanceof Element && event.target.closest('[data-nomi-select-dropdown], [data-mantine-stop-propagation="true"]')),
    onEscape: closePanel,
  })
  React.useEffect(() => {
    if (!panelOpen) return
    const onPointerDown = (event: PointerEvent): void => {
      if (!workspaceInputSurfaceIsActive(triggerRef.current) || !panelRef.current) return
      const target = event.target as Node
      if (panelRef.current.contains(target) || triggerRef.current?.contains(target)) return
      closePanel()
    }
    document.addEventListener('pointerdown', onPointerDown, true)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true)
    }
  }, [panelOpen, closePanel])
  return { panelOpen, panelInit, triggerRef, panelRef, openPanel, closePanel }
}
