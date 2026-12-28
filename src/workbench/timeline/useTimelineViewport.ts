// 时间轴滚动区的滚轮、系统缩放键、播放时跟随。
import React from 'react'
import { flushSync } from 'react-dom'
import { useWorkbenchStore } from '../workbenchStore'
import { shownTimeline } from './timelineCommit'
import { pressedInEditingArea, shortcutSurfaceMayHandle } from '../shortcutSurface'
import { isTimelineGestureActive } from './timelineGesture'
import { frameToPixel } from './kernel/timelineGeometry'

const WHEEL_ZOOM_FACTOR = 1.24

/** 改缩放，frame 这一帧前后停在屏幕原处。滚轮给指针底下那一帧，键和按钮给播放头。 */
function zoomAroundFrame(scroller: HTMLElement, frame: number, nextScale: number): void {
  const before = shownTimeline(useWorkbenchStore.getState()).scale
  flushSync(() => useWorkbenchStore.getState().setTimelineZoom(nextScale))
  scroller.scrollLeft += frame * (shownTimeline(useWorkbenchStore.getState()).scale - before)
}

/** 时间轴内容露出来多宽（不算左边的轨道名）。 */
const visibleWidth = (scroller: HTMLElement, content: HTMLElement): number =>
  scroller.clientWidth - (content.getBoundingClientRect().left - scroller.getBoundingClientRect().left + scroller.scrollLeft)

export function useTimelineViewport(
  scrollerRef: React.RefObject<HTMLDivElement | null>,
  contentRef: React.RefObject<HTMLDivElement | null>,
  panelRef: React.RefObject<HTMLElement | null>,
  fullDensity: boolean,
): (nextScale: number) => void {
  // 键和按钮缩放：播放头在视野里就原地不动，不在就滚到它那里。
  const zoomAtPlayhead = React.useCallback((nextScale: number) => {
    const scroller = scrollerRef.current
    const content = contentRef.current
    if (!scroller || !content) return
    const { timeline, timelinePlayheadFrame: frame } = useWorkbenchStore.getState()
    const visible = visibleWidth(scroller, content)
    const x = frame * timeline.scale
    const seen = x >= scroller.scrollLeft && x <= scroller.scrollLeft + visible
    zoomAroundFrame(scroller, frame, nextScale)
    if (!seen) scroller.scrollLeft = Math.max(0, frame * shownTimeline(useWorkbenchStore.getState()).scale - visible / 2)
  }, [scrollerRef, contentRef])

  React.useEffect(() => {
    const scroller = scrollerRef.current
    if (!scroller) return
    // React 的 onWheel 是被动监听，preventDefault 无效，只能自己挂。
    const onWheel = (event: WheelEvent) => {
      if ((event.target as Element).closest('[role="dialog"], [role="menu"]')) return
      if (event.ctrlKey || event.metaKey) {
        event.preventDefault()
        const { scale } = shownTimeline(useWorkbenchStore.getState())
        const x = Math.max(0, event.clientX - (contentRef.current?.getBoundingClientRect().left ?? event.clientX))
        zoomAroundFrame(scroller, x / scale, scale * (event.deltaY < 0 ? WHEEL_ZOOM_FACTOR : 1 / WHEEL_ZOOM_FACTOR))
      } else if (!event.shiftKey && Math.abs(event.deltaY) > Math.abs(event.deltaX) && scroller.scrollHeight <= scroller.clientHeight) {
        event.preventDefault()
        scroller.scrollLeft += event.deltaY
      }
    }
    scroller.addEventListener('wheel', onWheel, { passive: false })
    return () => scroller.removeEventListener('wheel', onWheel)
  }, [scrollerRef, contentRef])

  // 播放头走出可见范围就翻一页（播放、跳剪切点、Home/End 都走这里）；手正按着拖的时候不抢。
  React.useEffect(() => useWorkbenchStore.subscribe((state, previous) => {
    const scroller = scrollerRef.current
    const content = contentRef.current
    if (state.timelinePlayheadFrame === previous.timelinePlayheadFrame || !scroller || !content || isTimelineGestureActive()) return
    const visible = visibleWidth(scroller, content)
    const x = frameToPixel(state.timelinePlayheadFrame, shownTimeline(state).scale)
    if (visible > 0 && (x < scroller.scrollLeft || x > scroller.scrollLeft + visible)) scroller.scrollLeft = Math.max(0, x - 8)
  }), [scrollerRef, contentRef])

  React.useEffect(() => window.nomiDesktop?.window?.onZoomShortcut?.((direction) => {
    const panel = panelRef.current
    // 生成页的时间轴和画布同屏：刚按在时间轴里才轮到它。
    if (!shortcutSurfaceMayHandle(panel) || (!fullDensity && !pressedInEditingArea(panel))) return
    zoomAtPlayhead(shownTimeline(useWorkbenchStore.getState()).scale * (direction > 0 ? 1.25 : 0.8))
  }), [panelRef, fullDensity, zoomAtPlayhead])

  return zoomAtPlayhead
}
