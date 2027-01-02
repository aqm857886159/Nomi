import React from 'react'
import { watchMediaVisibility } from '../../media/useFilmstrip'
import { TIMELINE_RULER_HEIGHT } from './timelinePanelBounds'

/** 滚动区里真露着轨道的那一块（屏上的位置）：左边让开行头，上面让开标尺。 */
export function visibleLanes(scroller: HTMLElement): { left: number; right: number; top: number; bottom: number } {
  const box = scroller.getBoundingClientRect()
  const labels = Number.parseFloat(getComputedStyle(scroller).getPropertyValue('--workbench-timeline-label-width')) || 0
  const right = box.left + scroller.clientWidth
  return { left: Math.min(right, box.left + labels), right, top: box.top + TIMELINE_RULER_HEIGHT, bottom: box.top + scroller.clientHeight }
}

/**
 * 时间轴轨道区横向滚到哪、看得见多宽。片段名字要贴着看得见的左边，胶片条和标尺只画看得见的那一截，都从这里读。
 * 滚动不经过 React 状态：谁的结果变了谁才重画，滚一下不会让整条时间轴重渲。
 */
type TimelineViewport = { subscribe: (listener: () => void) => () => void; read: () => { left: number; width: number } }
export function createTimelineViewport(): TimelineViewport & { update: (left: number, width: number) => void } {
  const listeners = new Set<() => void>()
  let current = { left: 0, width: 0 }
  return {
    subscribe: (listener) => { listeners.add(listener); return () => { listeners.delete(listener) } },
    read: () => current,
    update: (left, width) => {
      if (left === current.left && width === current.width) return
      current = { left, width }
      for (const listener of listeners) listener()
    },
  }
}

/** 不在时间轴面板里（单独渲染一段）时，当作全都看得见。 */
const EVERYTHING = { left: 0, width: Number.MAX_SAFE_INTEGER }
export const TimelineViewportContext = React.createContext<TimelineViewport>({ subscribe: () => () => undefined, read: () => EVERYTHING })

/** 按真实边界排读取顺序，不用绘制时额外预留的两格。 */
export function useMediaViewport(url: string | undefined, bounds: () => { left: number; width: number }): void {
  const viewport = React.useContext(TimelineViewportContext)
  React.useLayoutEffect(() => (url ? watchMediaVisibility(url, () => { const v = viewport.read(); const c = bounds(); return v.width > 0 && c.left < v.left + v.width && c.left + c.width > v.left }) : undefined), [viewport, url, bounds])
}

/** 这一段开头滚出了左边、尾巴还在视口里：只有这一段需要 sticky 把字钉在左沿，其余段不挂 sticky 免生合成层。 */
export function usePinsToViewportLeft(left: number, width: number): boolean {
  const viewport = React.useContext(TimelineViewportContext)
  return React.useSyncExternalStore(viewport.subscribe, () => { const { left: x } = viewport.read(); return left < x && left + width > x })
}
/** 当前横向滚到哪里（像素）。字幕文字外置避让用来把滚出左沿的长字幕钉在视口左缘。 */
export function useViewportLeft(): number {
  const viewport = React.useContext(TimelineViewportContext)
  return React.useSyncExternalStore(viewport.subscribe, () => viewport.read().left)
}
/** 这一段有多少像素滚出了左边。 */
export function useHiddenLeft(left: number, width: number): number {
  const viewport = React.useContext(TimelineViewportContext)
  return React.useSyncExternalStore(viewport.subscribe, () => Math.round(Math.min(width, Math.max(0, viewport.read().left - left))))
}
/** 这一段有多少像素还在右边屏幕外面。 */
export function useHiddenRight(left: number, width: number): number {
  const viewport = React.useContext(TimelineViewportContext)
  return React.useSyncExternalStore(viewport.subscribe, () => { const now = viewport.read(); return Math.round(Math.min(width, Math.max(0, left + width - now.left - now.width))) })
}
/** 按这么宽一格取整：滚满一格才重画一次。 */
const SLICE_STEP = 512
/** 从 `left` 起 `width` 宽的一条里要画的那一截，前后多留至少一格；完全看不见时起止相同。 */
export function useVisibleSlice(left: number, width: number): { from: number; to: number } {
  const viewport = React.useContext(TimelineViewportContext)
  const slice = React.useSyncExternalStore(viewport.subscribe, () => {
    const now = viewport.read()
    if (now.width <= 0) return '0:0'
    const from = Math.max(0, Math.floor((now.left - left) / SLICE_STEP - 1) * SLICE_STEP)
    const to = Math.min(width, Math.ceil((now.left + now.width - left) / SLICE_STEP + 1) * SLICE_STEP)
    return from < to ? `${from}:${to}` : '0:0'
  })
  const [from, to] = slice.split(':').map(Number)
  return { from, to }
}
