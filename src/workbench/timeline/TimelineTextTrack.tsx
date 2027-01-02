import React, { type JSX } from 'react'
import { useTimelineEditSession } from './timelineGesture'
import { useTranslation } from 'react-i18next'
import { useWorkbenchStore } from '../workbenchStore'
import { shownTimeline } from './timelineCommit'
import { requestPreviewTextEdit } from '../preview/previewExportRequest'
import { cn } from '../../utils/cn'
import { captionRows } from './kernel/timelineCaptions'
import { buildSnapPoints, heldSnap, pixelThresholdToFrames, resolveSnap, snapEnds, snapLabel, type SnapResult } from './snapping'
import { createDragSnapSwitch } from './snapping/dragSnapSwitch'
import { ClipHint } from './TimelineClipLayers'
import { TimelineTrackHead } from './TimelineTrackHead'
import { layoutCaptionRow, type CaptionBarGeometry } from './timelineCaptionLayout'
import { timelineOnScreen } from './timelineLanding'
import { captionRowBottom, captionRowsHeight, TIMELINE_ROW_HEIGHT } from './timelinePanelBounds'
import { timelineTimecodePrecise } from './timelineTimecode'
import type { TimelineTextClip } from './timelineTypes'
import { useViewportLeft } from './timelineViewport'

type BeginTextClipEdit = (event: React.PointerEvent<HTMLElement>, clip: TimelineTextClip, part: 'body' | 'left' | 'right') => void
type TimelineTextClipItemProps = {
  clip: TimelineTextClip; row: number; geometry: CaptionBarGeometry; fps: number; selected: boolean
  emptyText: string; titleCardLabel: string; captionLabel: string; resizeLeftLabel: string; resizeRightLabel: string
  beginEdit: BeginTextClipEdit; onClickClip: (event: React.MouseEvent<HTMLButtonElement>, clip: TimelineTextClip) => void
}

const TimelineTextClipItem = React.memo(function TimelineTextClipItem({
  clip, row, geometry, fps, selected, emptyText, titleCardLabel, captionLabel, resizeLeftLabel, resizeRightLabel, beginEdit, onClickClip,
}: TimelineTextClipItemProps): JSX.Element {
  const { barLeft, barWidth, labelLeft, labelMaxWidth } = geometry
  const bottom = captionRowBottom(row)
  const text = clip.text || emptyText
  return (
    <>
      <ClipHint hint={`${clip.style === 'title' ? titleCardLabel : captionLabel}\u3000${timelineTimecodePrecise(clip.endFrame - clip.startFrame, fps)}\n${text}`}>
        <button
          type="button"
          className={cn(
            'workbench-timeline-text-clip absolute z-[6] rounded-nomi-sm p-0 cursor-grab touch-none active:cursor-grabbing hover:shadow-[0_0_0_1.5px_var(--nomi-ink)]',
            // 没写字的只画虚线框；实底严格按真实时长画宽，文字独立画在条子外面不截断。
            clip.text ? 'border-0 bg-workbench-text-head' : 'border border-dashed border-nomi-ink-30 bg-transparent',
            selected && 'z-[7] shadow-[0_0_0_1.5px_var(--nomi-ink)]',
          )}
          style={{ left: barLeft, width: barWidth, bottom, height: TIMELINE_ROW_HEIGHT.text }}
          data-text-clip-id={clip.id}
          aria-label={text}
          onPointerDown={(event) => beginEdit(event, clip, 'body')}
          onClick={(event) => onClickClip(event, clip)}
          onDoubleClick={() => requestPreviewTextEdit(clip.id)}
        >
          <span role="separator" aria-label={resizeLeftLabel} className="absolute inset-y-0 left-0 z-[2] w-1.5 max-w-[33%] cursor-ew-resize hover:bg-nomi-ink" onPointerDown={(event) => beginEdit(event, clip, 'left')} onClick={(event) => event.stopPropagation()} />
          <span role="separator" aria-label={resizeRightLabel} className="absolute inset-y-0 right-0 z-[2] w-1.5 max-w-[33%] cursor-ew-resize hover:bg-nomi-ink" onPointerDown={(event) => beginEdit(event, clip, 'right')} onClick={(event) => event.stopPropagation()} />
        </button>
      </ClipHint>
      <span
        data-text-clip-label={clip.id}
        aria-hidden="true"
        className={cn(
          'pointer-events-none absolute z-[7] flex items-center whitespace-nowrap overflow-hidden text-ellipsis text-micro leading-4',
          clip.text ? 'text-nomi-ink' : 'text-nomi-ink-60',
          selected ? 'font-semibold' : 'font-medium',
        )}
        style={{
          left: labelLeft,
          bottom,
          height: TIMELINE_ROW_HEIGHT.text,
          ...(labelMaxWidth !== undefined ? { maxWidth: labelMaxWidth } : {}),
        }}
      >
        {text}
      </span>
    </>
  )
})

/** 字幕行长高了，下面的行留在原处：面板够高时它自己往上长；不够高、又正停在最上面时，把轨道区往下滚同样多。滚过一截的，浏览器自己会补。 */
function keepRowsBelow(track: HTMLElement | null, grown: number): void {
  const scroller = track?.closest('.workbench-timeline__tracks')
  if (scroller && grown > 0 && scroller.scrollTop === 0) scroller.scrollTop = grown
}

/** 文字轨：一句都没有时不占行，只在预览标签出现；点选把 playhead 移到起点供编辑，拖动改时间。同一刻有两条就多画一层，两条都看得见。 */
export default function TimelineTextTrack(): JSX.Element | null {
  const { t } = useTranslation()
  const shown = useWorkbenchStore((state) => timelineOnScreen(shownTimeline(state), state.timelineLanding))
  const { textClips } = shown, rows = captionRows(shown)
  const height = captionRowsHeight(Math.max(rows.count, useWorkbenchStore((state) => state.timelineCaptionRowsHeld)))
  const scale = useWorkbenchStore((state) => shownTimeline(state).scale)
  const fps = useWorkbenchStore((state) => shownTimeline(state).fps)
  const selectedClipIds = useWorkbenchStore((state) => state.selectedTimelineClipIds)
  const viewportLeft = useViewportLeft()
  const retimeTimelineTextClip = useWorkbenchStore((state) => state.retimeTimelineTextClip)
  const setTimelinePlayhead = useWorkbenchStore((state) => state.setTimelinePlayhead)
  const clipsRef = React.useRef<HTMLDivElement | null>(null)
  const drawnHeight = React.useRef(height)
  React.useLayoutEffect(() => {
    if (drawnHeight.current > 0) keepRowsBelow(clipsRef.current, height - drawnHeight.current)
    drawnHeight.current = height
  }, [height])
  const startEditSession = useTimelineEditSession()
  const draggedRef = React.useRef(false)

  const onClickClip = React.useCallback((event: React.MouseEvent<HTMLButtonElement>, clip: TimelineTextClip) => {
    if (draggedRef.current || event.shiftKey || event.metaKey || event.ctrlKey) return
    useWorkbenchStore.getState().selectTimelineClip(clip.id)
    setTimelinePlayhead(clip.startFrame)
  }, [setTimelinePlayhead])

  // 拖中间 = 整条挪走；拖左 / 右边缘 = 改长短，钉住对侧。
  const beginEdit = React.useCallback<BeginTextClipEdit>(
    (event, { id, startFrame, endFrame }, part) => {
      event.preventDefault()
      event.stopPropagation()
      draggedRef.current = false
      // 和镜头同一套点选：带修饰键加选 / 减选；按在选区里不动选区，拖的是整组。
      const store = useWorkbenchStore.getState()
      if (event.shiftKey || event.metaKey || event.ctrlKey) return store.selectTimelineClip(id, { additive: true })
      const selection = store.selectedTimelineClipIds
      const group = part === 'body' && selection.length > 1 && selection.includes(id)
      if (!selection.includes(id)) store.selectTimelineClip(id)
      const pressed = store.timeline
      const length = endFrame - startFrame
      const excludeClipIds = new Set(group ? selection : [id])
      const snaps = createDragSnapSwitch(event)
      let cachedPlayhead = Number.NaN
      let points: ReturnType<typeof buildSnapPoints> = []
      startEditSession({
        event,
        clickSlop: 3,
        onMove: (move, travelled) => {
          draggedRef.current = true
          const live = useWorkbenchStore.getState()
          const scaleNow = live.timeline.scale
          const moved = Math.round(travelled.x / scaleNow)
          const playheadFrame = live.timelinePlayheadFrame
          const targets = { excludeClipIds, playheadFrame, includeText: true }
          const enabled = snaps(move)
          if (enabled && playheadFrame !== cachedPlayhead) {
            cachedPlayhead = playheadFrame
            points = buildSnapPoints(pressed, targets)
          }
          const threshold = pixelThresholdToFrames(scaleNow)
          let snap: SnapResult | null = null

          if (part === 'body') {
            let start = Math.max(0, startFrame + moved)
            if (enabled) {
              const held = snapEnds(start, length, points, threshold)
              start = held.start
              snap = held.snap
            }
            if (group) live.dragTimelineClipTo(id, start, undefined, selection)
            else retimeTimelineTextClip(id, start, start + length)
          } else {
            const wanted = (part === 'left' ? startFrame : endFrame) + moved
            if (enabled) snap = resolveSnap(wanted, points, threshold)
            const edge = snap?.frame ?? wanted
            if (part === 'left') {
              retimeTimelineTextClip(id, Math.max(0, Math.min(edge, endFrame - 1)), endFrame)
            } else {
              retimeTimelineTextClip(id, startFrame, Math.max(edge, startFrame + 1))
            }
          }

          const after = useWorkbenchStore.getState()
          const now = after.timeline.textClips.find((item) => item.id === id)
          const edges = !now ? [] : part === 'body'
            ? [now.startFrame, now.endFrame]
            : [part === 'left' ? now.startFrame : now.endFrame]
          const held = heldSnap(snap, edges, after.timeline, targets)
          after.setTimelineSnapGuide(held ? { frame: held.frame, label: snapLabel(held.point) } : null)
          if (part !== 'body') {
            after.setTimelineTrimFrame(now ? (part === 'left' ? now.startFrame : now.endFrame - 1) : null)
          }
        },
        onEnd: () => {
          const live = useWorkbenchStore.getState()
          live.setTimelineTrimFrame(null)
          live.setTimelineSnapGuide(null)
        },
      })
    },
    [retimeTimelineTextClip, startEditSession],
  )

  const [emptyText, titleCardLabel, captionLabel, resizeLeftLabel, resizeRightLabel] = [
    t('timelineEditor.textTrack.empty'), t('timelineEditor.textTrack.titleCard'), t('timelineEditor.textTrack.caption'),
    t('timelineEditor.textTrack.resizeLeft'), t('timelineEditor.textTrack.resizeRight'),
  ]
  const selectedSet = React.useMemo(() => new Set(selectedClipIds), [selectedClipIds])
  const geometries = React.useMemo(() => {
    const byRow = new Map<number, TimelineTextClip[]>()
    for (const clip of textClips) {
      const row = rows.rowOf(clip.id)
      const list = byRow.get(row)
      if (list) list.push(clip)
      else byRow.set(row, [clip])
    }
    const merged = new Map<string, CaptionBarGeometry>()
    for (const list of byRow.values()) {
      for (const [id, geom] of layoutCaptionRow(list, { scale, viewportLeft, selectedIds: selectedSet, emptyText })) {
        merged.set(id, geom)
      }
    }
    return merged
  }, [emptyText, rows, scale, selectedSet, textClips, viewportLeft])
  if (textClips.length === 0) return null
  return (
    <div className="workbench-timeline-track flex bg-workbench-lane" style={{ height }} data-testid="timeline-text-track" data-track-type="text">
      <TimelineTrackHead kind="text" />
      <div
        ref={clipsRef}
        className="workbench-timeline-track__clips relative h-full w-[var(--workbench-timeline-content-width)] flex-none cursor-crosshair"
      >
        {textClips.map((clip) => (
          <TimelineTextClipItem key={clip.id} clip={clip} row={rows.rowOf(clip.id)} geometry={geometries.get(clip.id)!} fps={fps} selected={selectedSet.has(clip.id)} emptyText={emptyText} titleCardLabel={titleCardLabel} captionLabel={captionLabel} resizeLeftLabel={resizeLeftLabel} resizeRightLabel={resizeRightLabel} beginEdit={beginEdit} onClickClip={onClickClip} />
        ))}
      </div>
    </div>
  )
}
