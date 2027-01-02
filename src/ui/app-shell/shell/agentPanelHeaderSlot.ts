// 面板头部右端那组按钮的「外壳插口」（10-08 外壳重设计：Agent 三形态）。
//
// 头部长相仍归本面板（品牌 · Context 环 …… 历史 · 形态切换）；但「收起之后变成什么」是外壳的事——
// 停靠、浮窗、收起（入口在顶栏）三种形态由外壳那一个 owner 管（src/ui/app-shell/shell/agentFormStore.ts）。
// 外壳给了这个插口，头部就用外壳的形态切换代替那颗「收起」；没给（设计实验室、单测）照旧。
// 面板窄（浮窗被拖小）时，历史和形态切换一起收进头部一颗「⋯」，菜单项由 menuItems 给。
import React from 'react'
import { FORM_CONTROL_SELECTOR } from '../../../design/textEntry'

/** disabled + disabledReason：此刻点不了、为什么（例如窄窗档里的「停靠」）。 */
type AgentPanelHeaderSlotMenuItem = { id: string; label: string; onSelect: () => void; disabled?: boolean; disabledReason?: string }

type AgentPanelDockDragHint = {
  text: string
  dismissLabel: string
  onDismiss: () => void
}

export type AgentPanelHeaderSlot = {
  /** The shell keeps this panel mounted when it moves into its hidden portal. */
  collapsed?: boolean
  /** 代替「收起」钮的那组形态按钮。 */
  actions: React.ReactNode
  /** 窄头部收进「⋯」时，形态切换在菜单里的样子。 */
  menuItems?: readonly AgentPanelHeaderSlotMenuItem[]
  /** 头部可当拖动把手（浮窗形态）：加上这个类名，外壳的 react-rnd 用它当 dragHandleClassName。 */
  dragHandleClassName?: string
  /** 停靠态尝试拖动头部时触发（仅 dock 形态提供）。 */
  onDockedHeaderDragAttempt?: () => void
  /** 停靠态尝试拖动头部后显示的轻提示（只触发一次）。 */
  dockDragHint?: AgentPanelDockDragHint
}

export const AgentPanelHeaderSlotContext = React.createContext<AgentPanelHeaderSlot | null>(null)

/** 头部宽度低于这个数，历史与形态切换收进「⋯」（品牌 + Context 环 + ⋯ 仍放得下）。 */
export const AGENT_HEADER_COMPACT_WIDTH = 340

const DOCK_HEADER_DRAG_HINT_SEEN_KEY = 'nomi:shell-agent-dock-drag-hint-seen:v1'
let dockDragHintSeenFallback = false

export function hasSeenDockDragHint(): boolean {
  if (dockDragHintSeenFallback) return true
  try {
    return window.localStorage.getItem(DOCK_HEADER_DRAG_HINT_SEEN_KEY) === '1'
  } catch {
    return dockDragHintSeenFallback
  }
}

export function markDockDragHintSeen(): void {
  try {
    window.localStorage.setItem(DOCK_HEADER_DRAG_HINT_SEEN_KEY, '1')
    if (window.localStorage.getItem(DOCK_HEADER_DRAG_HINT_SEEN_KEY) !== '1') {
      dockDragHintSeenFallback = true
    }
  } catch {
    dockDragHintSeenFallback = true
  }
}

/** @internal 只给测试用 */
export function resetDockDragHintFallbackForTest(): void {
  dockDragHintSeenFallback = false
}

const HEADER_DRAG_THRESHOLD_PX = 4
const HEADER_NON_DRAG_SELECTOR = `${FORM_CONTROL_SELECTOR}, button, a, [role="button"], [role="menu"], [role="menuitem"], [role="group"], [role="radiogroup"]`

type HeaderDrag = {
  startX: number
  startY: number
  pointerId: number
  startedWithPrimaryButton: boolean
}

export function useDockedHeaderDragAttempt(onAttempt?: () => void) {
  const drag = React.useRef<HeaderDrag | null>(null)
  const attemptRef = React.useRef(onAttempt)
  React.useEffect(() => {
    attemptRef.current = onAttempt
    if (!onAttempt) drag.current = null
  }, [onAttempt])

  const handlers = React.useMemo(() => {
    const finish = (event: React.PointerEvent<HTMLElement>) => {
      if (drag.current?.pointerId !== event.pointerId) return
      drag.current = null
      try { event.currentTarget.releasePointerCapture?.(event.pointerId) } catch { /* Pointer already inactive. */ }
    }

    return {
      onPointerDown(event: React.PointerEvent<HTMLElement>) {
        if (event.button !== 0) return
        if (event.target instanceof Element && event.target.closest(HEADER_NON_DRAG_SELECTOR)) return
        drag.current = {
          startX: event.clientX,
          startY: event.clientY,
          pointerId: event.pointerId,
          startedWithPrimaryButton: (event.buttons & 1) === 1,
        }
        try { event.currentTarget.setPointerCapture?.(event.pointerId) } catch { /* The pointer may already be gone. */ }
      },
      onPointerMove(event: React.PointerEvent<HTMLElement>) {
        const active = drag.current
        if (!active || active.pointerId !== event.pointerId) return
        if (active.startedWithPrimaryButton && (event.buttons & 1) === 0) return finish(event)
        const dx = event.clientX - active.startX
        const dy = event.clientY - active.startY
        if (dx * dx + dy * dy < HEADER_DRAG_THRESHOLD_PX * HEADER_DRAG_THRESHOLD_PX) return
        finish(event)
        attemptRef.current?.()
      },
      onPointerUp: finish,
      onPointerCancel: finish,
      onLostPointerCapture() { drag.current = null },
    }
  }, [])

  return onAttempt ? handlers : undefined
}
