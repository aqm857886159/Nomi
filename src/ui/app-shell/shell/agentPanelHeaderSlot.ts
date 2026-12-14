// 面板头部右端那组按钮的「外壳插口」（10-08 外壳重设计：Agent 三形态）。
//
// 头部长相仍归本面板（品牌 · Context 环 …… 历史 · 形态切换）；但「收起之后变成什么」是外壳的事——
// 停靠、浮窗、收起（入口在顶栏）三种形态由外壳那一个 owner 管（src/ui/app-shell/shell/agentFormStore.ts）。
// 外壳给了这个插口，头部就用外壳的形态切换代替那颗「收起」；没给（设计实验室、单测）照旧。
// 面板窄（浮窗被拖小）时，历史和形态切换一起收进头部一颗「⋯」，菜单项由 menuItems 给。
import React from 'react'

/** disabled + disabledReason：此刻点不了、为什么（例如窄窗档里的「停靠」）。 */
export type AgentPanelHeaderSlotMenuItem = { id: string; label: string; onSelect: () => void; disabled?: boolean; disabledReason?: string }

export type AgentPanelDockDragHint = {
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

export const DOCK_HEADER_DRAG_HINT_SEEN_KEY = 'nomi:shell-agent-dock-drag-hint-seen:v1'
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

export function resetDockDragHintFallbackForTest(): void {
  dockDragHintSeenFallback = false
}

const HEADER_DRAG_THRESHOLD_PX = 4
const HEADER_NON_DRAG_SELECTOR = 'button, a, input, textarea, select, [contenteditable="true"], [role="button"], [role="menu"], [role="menuitem"], [role="group"], [role="radiogroup"]'

/** Attach one-shot drag-attempt tracking on a docked panel header press; returns cleanup or null when ignored. */
export function startDockedHeaderDragAttempt(
  event: { button: number; buttons: number; clientX: number; clientY: number; pointerId?: number; target: EventTarget | null },
  onAttempt: () => void,
): (() => void) | null {
  if (event.button !== 0) return null
  if (event.target instanceof Element && event.target.closest(HEADER_NON_DRAG_SELECTOR)) return null
  const startX = event.clientX
  const startY = event.clientY
  const pointerId = event.pointerId
  const startedWithPrimaryButton = (event.buttons & 1) === 1
  const matchesPointer = (ev: PointerEvent) => ev.pointerId === undefined || pointerId === undefined || ev.pointerId === pointerId
  const cleanup = () => {
    window.removeEventListener('pointermove', onMove)
    window.removeEventListener('pointerup', onEnd)
    window.removeEventListener('pointercancel', onEnd)
    window.removeEventListener('blur', cleanup)
  }
  const onMove = (ev: PointerEvent) => {
    if (!matchesPointer(ev)) return
    if (startedWithPrimaryButton && (ev.buttons & 1) === 0) { cleanup(); return }
    const dx = ev.clientX - startX
    const dy = ev.clientY - startY
    if (dx * dx + dy * dy < HEADER_DRAG_THRESHOLD_PX * HEADER_DRAG_THRESHOLD_PX) return
    cleanup()
    onAttempt()
  }
  const onEnd = (ev: PointerEvent) => { if (matchesPointer(ev)) cleanup() }
  window.addEventListener('pointermove', onMove)
  window.addEventListener('pointerup', onEnd)
  window.addEventListener('pointercancel', onEnd)
  window.addEventListener('blur', cleanup)
  return cleanup
}
