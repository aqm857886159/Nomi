import React from 'react'
import { useWorkbenchStore } from '../workbenchStore'
import { usePointerSession } from './timelineGesture'

// 时间轴空处按下：没拉开就是点一下，播放头过去、清掉选中；拉开就是框选。两件事从同一下按下开始，只在这里分。

type Box = { left: number; top: number; width: number; height: number }

/** 挪这么远以内还算点了一下。 */
const CLICK_SLOP = 4

const spanned = (a: { x: number; y: number }, b: { x: number; y: number }): Box =>
  ({ left: Math.min(a.x, b.x), top: Math.min(a.y, b.y), width: Math.abs(a.x - b.x), height: Math.abs(a.y - b.y) })
const meets = (a: Box, b: Box): boolean =>
  a.left < b.left + b.width && b.left < a.left + a.width && a.top < b.top + b.height && b.top < a.top + a.height

/**
 * 碰到框的都选上，横跨几行也行；按着 ⇧ 是接着加，Esc 回到按下之前的选中。
 * 位置都按内容层算（contentRef），时间轴自己滚过去，框的那个角还钉在按下的地方。
 */
export function useTimelineMarquee(contentRef: React.RefObject<HTMLElement | null>, onClick: (event: { clientX: number; onLane: boolean }) => void): {
  box: Box | null
  press: (event: React.PointerEvent<HTMLElement>) => void
} {
  const [box, setBox] = React.useState<Box | null>(null)
  const startSession = usePointerSession()
  const press = React.useCallback((event: React.PointerEvent<HTMLElement>) => {
    const content = contentRef.current
    const target = event.target as HTMLElement
    // 按在滚动条上的不算；行头、标尺、片段、接缝和按钮各有各的事。
    if (event.button !== 0 || !content?.contains(target)) return
    if (target.closest('[data-clip-id], [data-text-clip-id], [data-timeline-transition], [data-timeline-ruler], button, [role="menuitem"], [role="dialog"]')) return
    const { selectedTimelineClipIds: before, setTimelineSelection } = useWorkbenchStore.getState()
    const kept = event.shiftKey ? before : []
    setTimelineSelection(kept)
    if (target.closest('[data-track-head]')) return
    // 框着的时候谁都不动，内容多大、每段在哪，量一次就够。
    const origin = content.getBoundingClientRect()
    const from = { x: event.clientX - origin.left, y: event.clientY - origin.top }
    const clips = Array.from(content.querySelectorAll<HTMLElement>('[data-clip-id], [data-text-clip-id]'), (element) => {
      const { left, top, width, height } = element.getBoundingClientRect()
      return { id: element.dataset.clipId ?? element.dataset.textClipId ?? '', at: { left: left - origin.left, top: top - origin.top, width, height } }
    })
    const onLane = target.closest('.workbench-timeline-track__clips') !== null
    let pulled = false
    startSession({
      event,
      onMove: (_, travelled) => {
        if (!pulled && Math.max(Math.abs(travelled.x), Math.abs(travelled.y)) <= CLICK_SLOP) return
        pulled = true
        // 停在内容里：框不能把时间轴撑大，不然贴着边会一直滚下去。
        const to = { x: Math.max(0, Math.min(from.x + travelled.x, origin.width)), y: Math.max(0, Math.min(from.y + travelled.y, origin.height)) }
        const next = spanned(from, to)
        setBox(next)
        setTimelineSelection([...kept, ...clips.filter(({ at }) => meets(next, at)).map(({ id }) => id)])
      },
      onCommit: () => { if (!pulled) onClick({ clientX: event.clientX, onLane }) },
      onCancel: () => setTimelineSelection(before),
      onEnd: () => setBox(null),
    })
  }, [contentRef, onClick, startSession])
  return { box, press }
}
