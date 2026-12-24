import React, { type JSX } from 'react'
import { useTimelineEditSession } from './timelineGesture'
import { useTranslation } from 'react-i18next'
import { useWorkbenchStore } from '../workbenchStore'
import { requestPreviewTextEdit } from '../preview/previewExportRequest'
import { cn } from '../../utils/cn'
import { clientXToFrame, frameToPixel, pixelToFrame } from './kernel/timelineGeometry'
import { ClipHint } from './TimelineClipLayers'
import { TimelineTrackHead } from './TimelineTrackHead'
import { shortText } from './timelineClipFace'
import { TIMELINE_ROW_HEIGHT } from './timelinePanelBounds'
import { timelineTimecodePrecise } from './timelineTimecode'
import type { TimelineTextClip } from './timelineTypes'

/**
 * 文字轨：字幕/标题卡的时间轴行，一句都没有时不占行。只在预览标签出现（生成画布底部那条不传 showTextTrack）。
 * clip 显示文本内容；点选→选中并把 playhead 移到其起点（让预览叠加层显出来供编辑）；拖动改时间。
 */
export default function TimelineTextTrack(): JSX.Element | null {
  const { t } = useTranslation()
  const textClips = useWorkbenchStore((state) => state.timeline.textClips)
  const scale = useWorkbenchStore((state) => state.timeline.scale)
  const fps = useWorkbenchStore((state) => state.timeline.fps)
  const selectedClipIds = useWorkbenchStore((state) => state.selectedTimelineClipIds)
  const retimeTimelineTextClip = useWorkbenchStore((state) => state.retimeTimelineTextClip)
  const setTimelinePlayhead = useWorkbenchStore((state) => state.setTimelinePlayhead)
  const clipsRef = React.useRef<HTMLDivElement | null>(null)

  const startEditSession = useTimelineEditSession()
  const draggedRef = React.useRef(false)

  // 拖中间 = 整条挪走；拖左 / 右边缘 = 改长短，钉住对侧。
  const beginEdit = React.useCallback(
    (event: React.PointerEvent<HTMLElement>, { id, startFrame, endFrame }: TimelineTextClip, part: 'body' | 'left' | 'right') => {
      event.preventDefault()
      event.stopPropagation()
      draggedRef.current = false
      // 和镜头同一套点选：带修饰键加选 / 减选；按在选区里不动选区，拖的是整组。
      const store = useWorkbenchStore.getState()
      if (event.shiftKey || event.metaKey || event.ctrlKey) return store.selectTimelineClip(id, { additive: true })
      const selection = store.selectedTimelineClipIds
      const group = part === 'body' && selection.length > 1 && selection.includes(id)
      if (!selection.includes(id)) store.selectTimelineClip(id)
      const frameAt = (clientX: number) => {
        const rect = clipsRef.current?.getBoundingClientRect()
        return rect ? pixelToFrame(clientX - rect.left, scale) : startFrame
      }
      const pressedAt = frameAt(event.clientX)
      startEditSession({
        event,
        clickSlop: 3,
        onMove: (move) => {
          draggedRef.current = true
          const moved = frameAt(move.clientX) - pressedAt
          if (part === 'right') return retimeTimelineTextClip(id, startFrame, Math.max(endFrame + moved, startFrame + 1))
          const start = Math.max(0, startFrame + moved)
          if (part === 'left') return retimeTimelineTextClip(id, Math.min(start, endFrame - 1), endFrame)
          if (group) return useWorkbenchStore.getState().shiftTimelineClips(selection, moved)
          retimeTimelineTextClip(id, start, start + endFrame - startFrame)
        },
      })
    },
    [retimeTimelineTextClip, scale, startEditSession],
  )

  if (textClips.length === 0) return null
  return (
    <div className="workbench-timeline-track flex bg-workbench-lane" style={{ height: TIMELINE_ROW_HEIGHT.text }} data-testid="timeline-text-track" data-track-type="text">
      <TimelineTrackHead kind="text" />
      <div
        ref={clipsRef}
        className="workbench-timeline-track__clips relative h-full w-[var(--workbench-timeline-content-width)] flex-none cursor-crosshair"
        onPointerDown={(event) => {
          const rect = clipsRef.current?.getBoundingClientRect()
          if (rect) setTimelinePlayhead(clientXToFrame(event.clientX, rect.left, scale))
        }}
      >
        {textClips.map((clip) => {
          const width = Math.max(1, frameToPixel(clip.endFrame - clip.startFrame, scale) - 1)
          const selected = selectedClipIds.includes(clip.id)
          const text = clip.text || t('timelineEditor.textTrack.empty')
          const face = shortText(text, width)
          return (
            <ClipHint key={clip.id} hint={`${clip.style === 'title' ? t('timelineEditor.textTrack.titleCard') : t('timelineEditor.textTrack.caption')}\u3000${timelineTimecodePrecise(clip.endFrame - clip.startFrame, fps)}\n${text}`}>
              <button
                type="button"
                className={cn(
                  'workbench-timeline-text-clip',
                  'absolute inset-y-0 flex items-center overflow-clip rounded-nomi-sm p-0 text-left text-micro font-medium leading-4',
                  // 没写字的只画虚线框：窄到放不下字的那些是实底，一眼分得开。
                  clip.text ? 'border-0 bg-workbench-text-head text-nomi-ink' : 'border border-dashed border-nomi-ink-30 bg-transparent text-nomi-ink-60',
                  'cursor-grab touch-none active:cursor-grabbing hover:shadow-[inset_0_0_0_1.5px_var(--nomi-ink)]',
                  selected && 'shadow-[inset_0_0_0_1.5px_var(--nomi-ink)]',
                )}
                style={{ left: frameToPixel(clip.startFrame, scale), width }}
                data-text-clip-id={clip.id}
                aria-label={text}
                onPointerDown={(event) => beginEdit(event, clip, 'body')}
                onClick={(event) => {
                  if (draggedRef.current || event.shiftKey || event.metaKey || event.ctrlKey) return
                  useWorkbenchStore.getState().selectTimelineClip(clip.id)
                  setTimelinePlayhead(clip.startFrame)
                }}
                onDoubleClick={() => requestPreviewTextEdit(clip.id)}
              >
                {face.text ? <span className={cn('sticky left-[var(--workbench-timeline-label-width)] max-w-full flex-none truncate', face.centered ? 'mx-auto' : 'px-1.5')}>{face.text}</span> : null}
                <span
                  role="separator"
                  aria-label={t('timelineEditor.textTrack.resizeLeft')}
                  className="absolute inset-y-0 left-0 z-[2] w-1.5 max-w-[33%] cursor-ew-resize hover:bg-nomi-ink"
                  onPointerDown={(event) => beginEdit(event, clip, 'left')}
                  onClick={(event) => event.stopPropagation()}
                />
                <span
                  role="separator"
                  aria-label={t('timelineEditor.textTrack.resizeRight')}
                  className="absolute inset-y-0 right-0 z-[2] w-1.5 max-w-[33%] cursor-ew-resize hover:bg-nomi-ink"
                  onPointerDown={(event) => beginEdit(event, clip, 'right')}
                  onClick={(event) => event.stopPropagation()}
                />
              </button>
            </ClipHint>
          )
        })}
      </div>
    </div>
  )
}
