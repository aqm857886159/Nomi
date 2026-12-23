// 时间轴滚动区的滚轮、系统缩放键、播放时跟随。
import React from 'react'
import { flushSync } from 'react-dom'
import { useWorkbenchStore } from '../workbenchStore'
import { pressedInEditingArea, shortcutSurfaceMayHandle } from '../shortcutSurface'
import { isTimelineGestureActive } from './timelineGesture'
import { frameToPixel } from './kernel/timelineGeometry'

const WHEEL_ZOOM_FACTOR = 1.24

export function useTimelineViewport(
  scrollerRef: React.RefObject<HTMLDivElement | null>,
  contentRef: React.RefObject<HTMLDivElement | null>,
  panelRef: React.RefObject<HTMLElement | null>,
  fullDensity: boolean,
): void {
  React.useEffect(() => {
    const scroller = scrollerRef.current
    if (!scroller) return
    // React 的 onWheel 是被动监听，preventDefault 无效，只能自己挂。
    const onWheel = (event: WheelEvent) => {
      if ((event.target as Element).closest('[role="dialog"], [role="menu"]')) return
      if (event.ctrlKey || event.metaKey) {
        event.preventDefault()
        const { timeline, setTimelineZoom } = useWorkbenchStore.getState()
        const x = Math.max(0, event.clientX - (contentRef.current?.getBoundingClientRect().left ?? event.clientX))
        flushSync(() => setTimelineZoom(timeline.scale * (event.deltaY < 0 ? WHEEL_ZOOM_FACTOR : 1 / WHEEL_ZOOM_FACTOR)))
        // 指针底下那一帧缩放前后停在原处。
        scroller.scrollLeft += (x / timeline.scale) * useWorkbenchStore.getState().timeline.scale - x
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
    const labelWidth = content.getBoundingClientRect().left - scroller.getBoundingClientRect().left + scroller.scrollLeft
    const visible = scroller.clientWidth - labelWidth
    const x = frameToPixel(state.timelinePlayheadFrame, state.timeline.scale)
    if (visible > 0 && (x < scroller.scrollLeft || x > scroller.scrollLeft + visible)) scroller.scrollLeft = Math.max(0, x - 8)
  }), [scrollerRef, contentRef])

  React.useEffect(() => window.nomiDesktop?.window?.onZoomShortcut?.((direction) => {
    const panel = panelRef.current
    // 生成页的时间轴和画布同屏：刚按在时间轴里才轮到它。
    if (!shortcutSurfaceMayHandle(panel) || (!fullDensity && !pressedInEditingArea(panel))) return
    const { timeline, setTimelineZoom } = useWorkbenchStore.getState()
    setTimelineZoom(timeline.scale * (direction > 0 ? 1.25 : 0.8))
  }), [panelRef, fullDensity])
}
