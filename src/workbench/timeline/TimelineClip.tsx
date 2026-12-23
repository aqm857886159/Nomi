import { pulseSnap } from './pulseSnap'
import React, { type JSX } from 'react'
import { TimelineGenerationFeedback } from './TimelineGenerationFeedback'
import { useTranslation } from 'react-i18next'
import { IconCrop } from '@tabler/icons-react'
import { cn } from '../../utils/cn'
import { NomiImage } from '../../design/media'
import { useWorkbenchStore } from '../workbenchStore'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import { storyboardLabelSource, timelineClipDisplayName } from '../generation/list/storyboardLabels'
import { clipVisibleFrames, frameToPixel, pixelToFrame } from './kernel/timelineGeometry'
import { buildSnapPoints, heldSnap, resolveSnap, pixelThresholdToFrames, snapLabel, type SnapResult } from './snapping'
import { createDragSnapSwitch } from './snapping/dragSnapSwitch'
import { clipSourceNode } from './clipSource'
import type { TimelineClip as TimelineClipData } from './timelineTypes'
import { resolveTimelineClipPreviewMedia } from './timelineClipPreview'
import { useFilmstrip } from '../../media/useFilmstrip'
import { resolveTimelineSourceWindow } from './timelineVisualFeedback'
import { useTimelineEditSession } from './timelineGesture'

type TimelineClipProps = {
  clip: TimelineClipData
  transitionLaneRows?: number
}

const EDGE_FIELD = { left: 'startFrame', right: 'endFrame' } as const
/** 这一段此刻停在哪：拖动中内核可能让它换了位、停在别处。 */
const clipNow = (pressed: TimelineClipData): TimelineClipData =>
  useWorkbenchStore.getState().timeline.tracks.flatMap((track) => track.clips).find((item) => item.id === pressed.id) ?? pressed

function TimelineClip({ clip, transitionLaneRows = 0 }: TimelineClipProps): JSX.Element {
  const { t } = useTranslation()
  const scale = useWorkbenchStore((state) => state.timeline.scale)
  // 仅订阅"本 clip 是否选中"（布尔），避免选区变化时所有 clip 重渲染
  const isSelected = useWorkbenchStore((state) => state.selectedTimelineClipIds.includes(clip.id))
  const splitMode = useWorkbenchStore((state) => state.timelineSplitMode)

  const [isDragging, setIsDragging] = React.useState(false)
  // 剪刀模式：悬停时切点线相对本 clip 左缘的像素位置（null = 不在切点范围/未悬停）
  const [cutPx, setCutPx] = React.useState<number | null>(null)
  // P1 trim 气泡：拖边裁剪中浮「Δ帧 · 时长」（仅拖动瞬时显示，用 snap-tag 暖橙——与吸附同语义层）。
  // 只记从哪条边、哪一帧开始裁；显示的数按片段现在真实的边算（可能被相邻片段或素材长度挡住）。
  const [trimming, setTrimming] = React.useState<{ edge: 'left' | 'right'; from: number; fps: number } | null>(null)
  const trimmedFrames = trimming ? clip[EDGE_FIELD[trimming.edge]] - trimming.from : 0
  const trimText = trimming ? `${trimmedFrames >= 0 ? '+' : '−'}${Math.abs(trimmedFrames)}f · ${(clipVisibleFrames(clip) / trimming.fps).toFixed(1)}s` : ''
  const clipRef = React.useRef<HTMLDivElement | null>(null)
  const lastSnapLabelRef = React.useRef<string | null>(null)
  const didDragRef = React.useRef(false)

  // 来自分镜镜头的片段叫分镜号（「镜 03」/「<分镜名> · 镜 03」），与画布、列表、Agent 同一个名字。
  const sourceNode = useGenerationCanvasStore((state) => clipSourceNode(clip, state.nodes))
  const designs = useWorkbenchStore((state) => state.storyboardDesignsByDocumentId)
  const title = timelineClipDisplayName(clip, sourceNode, storyboardLabelSource(designs), t)
  const sourceWindow = resolveTimelineSourceWindow(clip)
  const sourceWindowLabel = sourceWindow.trimmed
    ? t('timelineEditor.clip.sourceWindow', {
        start: sourceWindow.sourceStartFrame,
        end: sourceWindow.sourceEndFrame,
        left: sourceWindow.trimmedStartFrames,
        right: sourceWindow.trimmedEndFrames,
      })
    : ''
  const previewMedia = resolveTimelineClipPreviewMedia(clip)
  // 视频 clip 全员真帧：后台抽 16 帧胶片条（同源共享缓存），未就绪/失败回退静态图或占位色块
  const filmstrip = useFilmstrip(clip.type === 'video' ? clip.url : '')

  // 吸附"咔哒"微反馈：WAAPI 实现，免改全局 CSS（规则 10）；不与 React 的 style.left 冲突。
  const applySnapGuide = React.useCallback(
    (snap: SnapResult | null) => {
      const store = useWorkbenchStore.getState()
      if (snap) {
        const label = snapLabel(snap.point)
        store.setTimelineSnapGuide({ frame: snap.frame, label })
        if (label !== lastSnapLabelRef.current) {
          lastSnapLabelRef.current = label
          pulseSnap(clipRef.current)
        }
      } else {
        store.setTimelineSnapGuide(null)
        lastSnapLabelRef.current = null
      }
    },
    [],
  )

  const startEditSession = useTimelineEditSession()

  const beginResize = React.useCallback(
    (event: React.PointerEvent<HTMLButtonElement>, edge: 'left' | 'right') => {
      event.preventDefault()
      event.stopPropagation()
      const startX = event.clientX
      const pressed = useWorkbenchStore.getState().timeline
      const trim = { edge, from: clip[EDGE_FIELD[edge]], fps: pressed.fps || 30 }
      lastSnapLabelRef.current = null
      const snaps = createDragSnapSwitch(event)

      startEditSession({
        event,
        onMove: (moveEvent) => {
          const store = useWorkbenchStore.getState()
          const { scale: scaleNow } = store.timeline
          let deltaFrame = Math.round((moveEvent.clientX - startX) / scaleNow)
          const targets = { excludeClipIds: new Set([clip.id]), playheadFrame: store.timelinePlayheadFrame }
          const snap = snaps(moveEvent) ? resolveSnap(trim.from + deltaFrame, buildSnapPoints(pressed, targets), pixelThresholdToFrames(scaleNow)) : null
          if (snap) deltaFrame = snap.frame - trim.from
          store.resizeTimelineClip(clip.id, edge, deltaFrame)
          applySnapGuide(heldSnap(snap, [clipNow(clip)[EDGE_FIELD[edge]]], useWorkbenchStore.getState().timeline, targets))
          if (deltaFrame !== 0) setTrimming(trim)
        },
        onEnd: () => {
          useWorkbenchStore.getState().setTimelineSnapGuide(null)
          setTrimming(null)
        },
      })
    },
    [applySnapGuide, clip, startEditSession],
  )

  const beginDrag = React.useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      // 剪刀模式下不拖动（点击 = 在光标处分割，由 onClick 处理）
      if (useWorkbenchStore.getState().timelineSplitMode) return
      // 点在 resize 手柄上不触发整体拖动
      if ((event.target as HTMLElement).closest('.workbench-timeline-clip__handle')) return
      // Shift 用于多选切换，不启动拖动（交给 onClick 处理）
      if (event.shiftKey) return
      event.preventDefault()
      const startX = event.clientX
      didDragRef.current = false
      lastSnapLabelRef.current = null

      // 确保被拖 clip 在选区里：不在则单选它
      const store = useWorkbenchStore.getState()
      let selection = store.selectedTimelineClipIds
      // ⌘ / Ctrl 按下是加选：只点一下交给 onClick 加进选区；真拖起来才在这里加。
      const adding = !selection.includes(clip.id) && (event.metaKey || event.ctrlKey)
      if (!selection.includes(clip.id)) {
        if (!adding) store.selectTimelineClip(clip.id)
        selection = adding ? [...selection, clip.id] : [clip.id]
      }
      const snaps = createDragSnapSwitch(event)
      const selectionSet = new Set(selection)
      const pressed = store.timeline
      const length = Math.max(1, clipVisibleFrames(clip))

      setIsDragging(true)

      let lastMove: PointerEvent | null = null
      // 鼠标没动、只按下或松开 ⌥ 也要立刻换过来。
      const watchAlt = (key: KeyboardEvent) => {
        if (key.key !== 'Alt' || !lastMove) return
        dragTo({ clientX: lastMove.clientX, altKey: key.type === 'keydown', metaKey: key.metaKey, ctrlKey: key.ctrlKey })
      }
      const stopWatchingAlt = () => { window.removeEventListener('keydown', watchAlt); window.removeEventListener('keyup', watchAlt) }
      window.addEventListener('keydown', watchAlt)
      window.addEventListener('keyup', watchAlt)

      startEditSession({
        event,
        clickSlop: 3,
        onMove: (moveEvent) => {
          lastMove = moveEvent
          dragTo(moveEvent)
        },
        // 被系统打断：没有 click 会跟来，别让「刚拖过」的标记吞掉用户下一次真点击。
        onCancel: () => { didDragRef.current = false },
        onEnd: () => {
          stopWatchingAlt()
          setIsDragging(false)
          useWorkbenchStore.getState().setTimelineSnapGuide(null)
        },
      })

      /** ⌥ 按着 = 拖走一份新的；松开变回挪动。两条都从按下之前重算，撤销只有一次。 */
      function dragTo(moveEvent: Pick<PointerEvent, 'clientX' | 'altKey' | 'metaKey' | 'ctrlKey'>) {
        if (adding && !didDragRef.current) useWorkbenchStore.getState().selectTimelineClip(clip.id, { additive: true })
        didDragRef.current = true
        const now = useWorkbenchStore.getState()
        const { scale: scaleNow } = now.timeline
        let desiredStart = Math.max(0, clip.startFrame + Math.round((moveEvent.clientX - startX) / scaleNow))
        let guide: SnapResult | null = null
        // 排除整个选区（成组同速平移，不互相吸附）
        const targets = { excludeClipIds: selectionSet, playheadFrame: now.timelinePlayheadFrame }
        if (snaps(moveEvent)) {
          const points = buildSnapPoints(pressed, targets)
          const threshold = pixelThresholdToFrames(scaleNow)
          const snapStart = resolveSnap(desiredStart, points, threshold)
          const snapEnd = resolveSnap(desiredStart + length, points, threshold)
          if (snapStart && (!snapEnd || Math.abs(snapStart.deltaFrame) <= Math.abs(snapEnd.deltaFrame))) {
            desiredStart = Math.max(0, snapStart.frame)
            guide = snapStart
          } else if (snapEnd) {
            desiredStart = Math.max(0, snapEnd.frame - length)
            guide = snapEnd
          }
        }
        // 多选整组平移，碰到没选中的就停；单片按序插入（落空位原样放下，压到别的片段 / 越过片尾就插进顺序位置）。
        if (moveEvent.altKey) {
          now.dragCopyTimelineClips(selection.includes(clip.id) ? selection : [clip.id], desiredStart - clip.startFrame)
          now.setTimelineSnapGuide(null)
          return
        }
        if (selection.length > 1) now.shiftTimelineClips(selection, desiredStart - clip.startFrame)
        else now.dragTimelineClipTo(clip.id, desiredStart)
        const { startFrame, endFrame } = clipNow(clip)
        applySnapGuide(heldSnap(guide, [startFrame, endFrame], useWorkbenchStore.getState().timeline, targets))
      }
    },
    [applySnapGuide, clip, startEditSession],
  )

  const clipWidth = Math.max(36, frameToPixel(clipVisibleFrames(clip), scale))
  const showSourceWindowIcon = sourceWindow.trimmed && clipWidth >= 64

  const thumbContent =
    clip.type === 'video' && filmstrip?.status === 'ready' ? (
      <div
        className={cn(
          'workbench-timeline-clip__thumb workbench-timeline-clip__filmstrip',
          'absolute inset-0 rounded-[inherit] bg-[var(--nomi-ink-10)]',
        )}
        style={{
          backgroundImage: `url(${JSON.stringify(filmstrip.url)})`,
          backgroundRepeat: 'no-repeat',
          // 条图横向映射整个源时长；裁剪(offset)即背景位移——所见帧段=真实帧段
          backgroundSize: `${Math.max(1, frameToPixel(clip.frameCount, scale))}px 100%`,
          backgroundPosition: `-${frameToPixel(clip.offsetStartFrame, scale)}px 0`,
        }}
        aria-hidden="true"
      />
    ) : previewMedia.kind === 'image' ? (
      <NomiImage
        className={cn(
          'workbench-timeline-clip__thumb',
          'block absolute inset-0 w-full h-full object-cover rounded-[inherit] bg-[var(--nomi-ink-10)]',
        )}
        src={previewMedia.src}
        alt=""
      />
    ) : null

  const clipBaseClasses = cn(
    'workbench-timeline-clip',
    'group/tlclip absolute bottom-[5px] flex items-center gap-0 p-0',
    'rounded text-[var(--workbench-ink)] text-micro font-medium',
    'shadow-[inset_0_1px_0_var(--workbench-bevel)] cursor-grab select-none active:cursor-grabbing',
    clip.type === 'image' &&
      'border border-nomi-line bg-[var(--workbench-accent-soft)]',
    clip.type === 'video' &&
      'border border-[color-mix(in_srgb,var(--workbench-video)_24%,transparent)] bg-[var(--workbench-video-soft)]',
    // audio clip 视觉（紫色调 --workbench-audio，与图=蓝/视频=青区分）
    clip.type === 'audio' &&
      'border border-[color-mix(in_srgb,var(--workbench-audio)_24%,transparent)] bg-[var(--workbench-audio-soft)]',
  )

  const selectedClasses = isSelected
    ? cn(
        clip.type === 'video' &&
          'border-[color-mix(in_srgb,var(--workbench-video)_56%,transparent)] bg-[color-mix(in_srgb,var(--workbench-video)_16%,var(--workbench-surface))] shadow-[0_0_0_1.5px_color-mix(in_srgb,var(--workbench-video)_13%,transparent),0_8px_18px_var(--workbench-video-soft)]',
        clip.type === 'audio' &&
          'border-[color-mix(in_srgb,var(--workbench-audio)_56%,transparent)] bg-[color-mix(in_srgb,var(--workbench-audio)_16%,var(--workbench-surface))] shadow-[0_0_0_1.5px_color-mix(in_srgb,var(--workbench-audio)_13%,transparent),0_8px_18px_var(--workbench-audio-soft)]',
        clip.type === 'image' &&
          'border-nomi-ink-60 bg-[color-mix(in_srgb,var(--workbench-accent)_16%,var(--workbench-surface))] shadow-nomi-md',
      )
    : ''

  // trim 手柄：专门的等宽对称握把（非按钮原语，避免 px/min-width 撑开导致左右不一致）
  const handleClasses = cn(
    'workbench-timeline-clip__handle',
    'absolute top-0 bottom-0 z-[2] w-4 p-0 m-0 border-0 bg-transparent appearance-none',
    'inline-flex items-center justify-center cursor-ew-resize transition-opacity',
    // 手柄常驻、悬停片段或选中后显形：命中不依赖「先选中」（与画布剪辑节点同一规矩）。
    isSelected ? 'opacity-100' : 'opacity-0 group-hover/tlclip:opacity-100 focus-visible:opacity-100',
    // 剪刀模式：点击 = 在光标处分割，边缘的手柄不抢这一下。
    splitMode && 'pointer-events-none',
  )
  const gripClasses = cn(
    'block w-[3px] h-3.5 rounded-full pointer-events-none',
    'shadow-[0_0_0_1px_oklch(1_0_0/0.72)]',
    clip.type === 'video' && 'bg-[var(--workbench-video)]',
    clip.type === 'audio' && 'bg-[var(--workbench-audio)]',
    clip.type === 'image' && 'bg-[var(--workbench-accent)]',
  )

  return (
    <div
      ref={clipRef}
      className={cn(clipBaseClasses, selectedClasses)}
      data-testid="timeline-clip"
      data-clip-id={clip.id}
      data-clip-type={clip.type}
      title={sourceWindow.trimmed ? `${title} · ${sourceWindowLabel}` : title}
      data-selected={isSelected ? 'true' : 'false'}
      data-dragging={isDragging ? 'true' : 'false'}
      style={{
        left: frameToPixel(clip.startFrame, scale),
        top: transitionLaneRows > 0 ? transitionLaneRows * 20 + 1 : 5,
        width: clipWidth,
        zIndex: isDragging ? 5 : undefined,
        cursor: splitMode ? 'col-resize' : isDragging ? 'grabbing' : undefined,
      }}
      onClick={(event) => {
        // 剪刀模式：点击 = 在光标帧处分割（不选中、不移 playhead）
        if (splitMode) {
          event.stopPropagation()
          const rect = clipRef.current?.getBoundingClientRect()
          if (!rect) return
          const splitFrame = clip.startFrame + pixelToFrame(event.clientX - rect.left, scale)
          useWorkbenchStore.getState().splitTimelineClip(clip.id, splitFrame)
          setCutPx(null)
          return
        }
        // 片段上的点击一律不冒泡到轨道空白点击（否则 playhead 跳到松手处）；刚拖过的这次也不当点击。
        event.stopPropagation()
        if (didDragRef.current) {
          didDragRef.current = false
          return
        }
        const store = useWorkbenchStore.getState()
        if (event.shiftKey || event.metaKey || event.ctrlKey) {
          // 多选：切换本 clip 的选中，不移动 playhead
          store.selectTimelineClip(clip.id, { additive: true })
          return
        }
        store.selectTimelineClip(clip.id)
        // 点哪播放头落哪（clip 内光标帧），不再一律跳 clip 头——预览随手可见点击处画面
        const rect = clipRef.current?.getBoundingClientRect()
        const frameInto = rect ? pixelToFrame(event.clientX - rect.left, scale) : 0
        store.setTimelinePlayhead(clip.startFrame + Math.min(Math.max(0, clipVisibleFrames(clip) - 1), frameInto))
      }}
      onPointerMove={
        splitMode
          ? (event) => {
              const rect = clipRef.current?.getBoundingClientRect()
              if (!rect) return
              const px = event.clientX - rect.left
              // 只在可切范围（离两端 >3 帧）才显切点线
              const frameInto = pixelToFrame(px, scale)
              setCutPx(frameInto > 3 && frameInto < clipVisibleFrames(clip) - 3 ? px : null)
            }
          : undefined
      }
      onPointerLeave={splitMode ? () => setCutPx(null) : undefined}
      onPointerDown={beginDrag}
    >
      <button
        type="button"
        tabIndex={isSelected ? 0 : -1}
        aria-hidden={isSelected ? undefined : true}
        className={cn(handleClasses, 'workbench-timeline-clip__handle--left', 'left-0 rounded-l-[5px]')}
        aria-label={t('timelineEditor.clip.resizeStart')}
        title={t('timelineEditor.clip.resizeStart')}
        onPointerDown={(event) => beginResize(event, 'left')}
      >
        <span className={gripClasses} aria-hidden="true" />
      </button>
      {thumbContent}
      {sourceWindow.trimmed ? (
        <span
          className={cn(
            'workbench-timeline-clip__source-window',
            'absolute left-1 right-1 top-1 z-[1] h-1 overflow-hidden rounded-full',
            'bg-[color-mix(in_oklch,var(--nomi-ink)_18%,transparent)] pointer-events-none',
          )}
          data-timeline-source-window="true"
          data-source-start-frame={sourceWindow.sourceStartFrame}
          data-source-end-frame={sourceWindow.sourceEndFrame}
          role="img"
          aria-label={sourceWindowLabel}
          title={sourceWindowLabel}
        >
          <span
            className={cn(
              'absolute inset-y-0 rounded-full',
              clip.type === 'video' ? 'bg-[var(--workbench-video)]' : 'bg-[var(--workbench-audio)]',
            )}
            style={{ left: `${sourceWindow.startPercent}%`, width: `${sourceWindow.widthPercent}%` }}
            aria-hidden="true"
          />
        </span>
      ) : null}
      {/* 标签始终显示（含有缩略图时也压在其上）：宽参考图 object-cover 只见局部，光看图认不出哪一镜 */}
      <span
        className={cn(
          'workbench-timeline-clip__label',
          'absolute bottom-0 left-0 z-[1] inline-flex min-w-0 max-w-full items-center gap-0.5 overflow-hidden whitespace-nowrap',
          'rounded-nomi-sm text-[var(--nomi-ink)] backdrop-blur-[8px]',
          'mx-1 px-[5px] py-0.5 bg-[color-mix(in_oklch,var(--nomi-paper)_72%,transparent)]',
        )}
      >
        {showSourceWindowIcon ? (
          <IconCrop
            className="flex-none"
            size={11}
            stroke={1.5}
            data-timeline-source-window-icon="true"
            aria-hidden="true"
          />
        ) : null}
        <span className="min-w-0 overflow-hidden text-ellipsis">{title}</span>
        <TimelineGenerationFeedback nodeId={clip.sourceNodeId} />
      </span>
      {/* 剪刀模式切点线：橙色虚线 + 剪刀图标，跟随光标 */}
      {splitMode && cutPx !== null ? (
        <span
          className={cn(
            'workbench-timeline-clip__cut-line',
            'absolute top-0 bottom-0 z-[3] w-0 pointer-events-none',
            'border-l border-dashed border-[var(--workbench-danger)]',
          )}
          style={{ left: `${cutPx}px` }}
          aria-hidden="true"
        />
      ) : null}
      <button
        type="button"
        tabIndex={isSelected ? 0 : -1}
        aria-hidden={isSelected ? undefined : true}
        className={cn(handleClasses, 'workbench-timeline-clip__handle--right', 'right-0 rounded-r-[5px]')}
        aria-label={t('timelineEditor.clip.resizeEnd')}
        title={t('timelineEditor.clip.resizeEnd')}
        onPointerDown={(event) => beginResize(event, 'right')}
      >
        <span className={gripClasses} aria-hidden="true" />
      </button>
      {trimming ? (
        <span
          className={cn(
            'workbench-timeline-clip__trim-tag',
            'absolute -top-[19px] z-[4] pointer-events-none whitespace-nowrap',
            'px-[5px] py-px rounded-nomi-sm text-micro tabular-nums',
            'bg-[var(--nomi-snap-tag)] text-[var(--nomi-paper)]',
            trimming.edge === 'left' ? 'left-0' : 'right-0',
          )}
          aria-hidden="true"
        >
          {trimText}
        </span>
      ) : null}
    </div>
  )
}

// 播放推进每帧换 timeline 引用 → 父轨道每帧重渲；但 immer 下未变的 clip 引用稳定，
// memo 后未变 clip 跳过重渲（选中/scale/splitMode 仍由组件内细粒度订阅各自触发）。
export default React.memo(TimelineClip)
