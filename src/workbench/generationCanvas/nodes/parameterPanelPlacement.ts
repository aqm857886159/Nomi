import React from 'react'
import { resolveAnchoredPopoverPlacement } from '../../../design/anchoredPopoverPlacement'
import { workspaceInputSurfaceIsActive } from '../../shortcutSurface'

export const PANEL_W = 320
const PANEL_GAP = 6

/**
 * 参数浮层的静止定位：点开时只定位一次（先量触发钮与浮层自然高，决定在上还是在下、最大高度），打开后绝不跟随；
 * 点浮层外 / 按 Esc 关（Esc 不穿透到 Nomi 下拉）。从 `InlineParameterBar` 原样搬出，只为守文件体积门岗。
 */
export function useParameterPanelPlacement() {
  const [panelOpen, setPanelOpen] = React.useState(false)
  const [panelInit, setPanelInit] = React.useState<{
    left: number
    top: number
    maxHeight: number | undefined
    side: 'above' | 'below'
    measured: boolean
  } | null>(null)
  const triggerRef = React.useRef<HTMLButtonElement | null>(null)
  const panelRef = React.useRef<HTMLDivElement | null>(null)
  const openPanel = (): void => {
    const rect = triggerRef.current?.getBoundingClientRect()
    if (!rect) return
    const vw = window.innerWidth
    const left = Math.min(Math.max(8, rect.left + rect.width / 2 - PANEL_W / 2), Math.max(8, vw - PANEL_W - 8))
    setPanelInit({ left, top: 0, maxHeight: undefined, side: 'above', measured: false })
    setPanelOpen(true)
  }
  React.useLayoutEffect(() => {
    if (!panelOpen || !panelInit || panelInit.measured) return
    const trigger = triggerRef.current
    const scroller = panelRef.current?.firstElementChild as HTMLElement | null | undefined
    if (!trigger || !scroller) return
    const rect = trigger.getBoundingClientRect()
    const vh = window.innerHeight
    const work = trigger.closest('[data-shell-main]')?.getBoundingClientRect()
    const boundsTop = Math.max(0, work?.top ?? 0)
    const boundsBottom = Math.min(vh, work?.bottom ?? vh)
    const natural = scroller.scrollHeight + 2
    const placed = resolveAnchoredPopoverPlacement(rect, { width: PANEL_W, height: natural }, 'center', PANEL_GAP, { width: window.innerWidth, height: boundsBottom - boundsTop, top: boundsTop }, 'top')
    const side: 'above' | 'below' = placed.top < rect.top ? 'above' : 'below'
    const room = side === 'above' ? rect.top - PANEL_GAP - boundsTop - 8 : boundsBottom - 8 - rect.bottom - PANEL_GAP
    setPanelInit({
      left: panelInit.left,
      top: side === 'above' ? vh - rect.top + PANEL_GAP : rect.bottom + PANEL_GAP,
      maxHeight: Math.max(0, room - 2),
      side,
      measured: true,
    })
  }, [panelOpen, panelInit])
  const closePanel = React.useCallback((): void => {
    setPanelOpen(false)
    setPanelInit(null)
  }, [])
  React.useEffect(() => {
    if (!panelOpen) return
    const onPointerDown = (event: PointerEvent): void => {
      if (!workspaceInputSurfaceIsActive(triggerRef.current) || !panelRef.current) return
      const target = event.target as Node
      if (panelRef.current.contains(target) || triggerRef.current?.contains(target)) return
      closePanel()
    }
    const onKeyDown = (event: KeyboardEvent): void => {
      if (!workspaceInputSurfaceIsActive(triggerRef.current) || event.key !== 'Escape') return
      if (event.target instanceof Element && event.target.closest('[data-nomi-select-dropdown], [data-mantine-stop-propagation="true"]')) return
      event.stopPropagation()
      closePanel()
    }
    document.addEventListener('pointerdown', onPointerDown, true)
    window.addEventListener('keydown', onKeyDown, true)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true)
      window.removeEventListener('keydown', onKeyDown, true)
    }
  }, [panelOpen, closePanel])
  return { panelOpen, panelInit, triggerRef, panelRef, openPanel, closePanel }
}
