import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { cn } from '../../utils/cn'
import { useWorkbenchStore } from '../workbenchStore'
import { clipVisibleFrames, frameToPixel, lastEndOf } from './kernel/timelineGeometry'
import { textWidth } from './timelineClipFace'
import { TimelineDragHint } from './TimelineClipLayers'
import type { TimelineEdge, TimelineLanded } from './timelineLanding'
import { newRowHeight } from './timelinePanelBounds'
import type { TimelineClip } from './timelineTypes'
import { useHiddenLeft, useHiddenRight } from './timelineViewport'

/** 一段的外框。home = 它原来在的地方，虚线；不然就是松手会落的地方，实线。note = 从外面拿进来的，手里没有片段可以带着字，写在框上。 */
export function TimelineClipOutline({ clip, scale, home = false, note }: { clip: TimelineClip; scale: number; home?: boolean; note?: string }): JSX.Element {
  return (
    <span
      className={cn('pointer-events-none absolute inset-y-0 rounded-nomi-sm border', home ? 'border-dashed border-nomi-ink-40' : 'z-[4] border-[1.5px] border-nomi-accent bg-nomi-paper/60')}
      style={{ left: frameToPixel(clip.startFrame, scale), width: Math.max(2, frameToPixel(clipVisibleFrames(clip), scale) - 1) }}
      data-timeline-outline={home ? 'home' : 'landing'}
      aria-hidden="true"
    >
      {note ? <TimelineDragHint>{note}</TimelineDragHint> : null}
    </span>
  )
}

/** 位置刚腾出来时滚到看得见：面板被拖矮了，要落的那一行可能露不全。上面留出标尺的高，下面贴着边就停。 */
const showNewRow = (row: HTMLElement | null) => row?.scrollIntoView?.({ block: 'nearest' })

/** 字和框之间、字和两边之间留的空。 */
const LABEL_GAP = 12

/** 上面盖住下面：往上放、往下放是两件事，字分开写。 */
const NEW_ROW_LABEL = { over: 'timelineEditor.track.newRowOver', under: 'timelineEditor.track.newRowUnder', sound: 'timelineEditor.track.newRow' } as const

/**
 * 松手会多出来的那一行。亮着 = 真的会多一行；没亮 = 那一行的位置腾着，这会儿不落在这儿。
 * between：插在两行中间时不腾位置，只在缝上亮一条线，行不在手底下跑。
 */
export function TimelineNewRow({ edge, landed, width, between = false, note }: { edge: TimelineEdge; landed: TimelineLanded | null; width: number; between?: boolean; note?: string }): JSX.Element {
  const { t } = useTranslation()
  const scale = useWorkbenchStore((state) => state.timeline.scale)
  const from = useHiddenLeft(0, width), to = width - useHiddenRight(0, width)
  const label = t(NEW_ROW_LABEL[edge])
  const room = textWidth(note ? `${label}\u3000${note}` : label)
  const box = landed ? { left: frameToPixel(landed.clips[0].startFrame, scale), right: frameToPixel(lastEndOf(landed.clips), scale) } : null
  const outlines = landed?.clips.map((clip) => <TimelineClipOutline key={clip.id} clip={clip} scale={scale} />)
  // 字放在看得见的这一截正中；框挡住了就挪到框的旁边。
  const middle = (from + to - room) / 2
  const covered = box && box.left < middle + room + LABEL_GAP && box.right > middle - LABEL_GAP
  const left = !covered ? middle : box.right + LABEL_GAP + room <= to ? box.right + LABEL_GAP : Math.max(from + LABEL_GAP, box.left - LABEL_GAP - room)
  const words = <span className={cn('absolute top-1/2 -translate-y-1/2 whitespace-nowrap text-caption leading-[18px]', between ? 'rounded-nomi-sm bg-nomi-accent px-2 text-nomi-paper' : 'text-nomi-accent')} style={{ left }}>{label}{note ? <span className="ml-[1em] tabular-nums">{note}</span> : null}</span>
  if (between) return (
    <div className="pointer-events-none absolute inset-x-0 -bottom-[2px] z-[19] h-0.5 pl-[var(--workbench-timeline-label-width)]" data-timeline-new-row="between" role="status">
      <div className="relative h-full bg-nomi-accent" style={{ width }}>
        {outlines}
        {words}
      </div>
    </div>
  )
  return (
    <div ref={showNewRow} className="flex flex-none scroll-mt-7" style={{ height: newRowHeight(edge) }} data-timeline-new-row={landed ? 'lit' : 'room'} role={landed ? 'status' : undefined}>
      <div className="sticky left-0 z-10 w-[var(--workbench-timeline-label-width)] flex-none bg-workbench-surface-solid" />
      <div className={cn('relative h-full flex-none rounded-nomi-sm', landed && 'bg-nomi-accent-soft')} style={{ width }}>
        {landed ? <>{outlines}{words}</> : null}
      </div>
    </div>
  )
}
