import { pulseSnap } from '../../timeline/pulseSnap'
import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { IconPlus } from '@tabler/icons-react'
import { WorkbenchIconButton } from '../../../design/actions'
import { useFilmstrip } from '../../../media/useFilmstrip'
import { cn } from '../../../utils/cn'
import { canvasDragExceededThreshold } from '../components/canvasPointerGestureModel'
import { usePointerSession } from '../../timeline/timelineGesture'
import { acceptsClipDropTypes, readClipDropPayload, type ClipDropPayload } from './clipNodeDrop'
import { startEdgeAutoScroll } from './clipNodeEdgeScroll'
import type { TimelineClip, TimelineState } from '../../timeline/timelineTypes'
import { resolveTimelineClipPlaybackUrl, useSavedLinks } from '../../timeline/timelinePlaybackUrl'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import type { SnapResult } from '../../timeline/snapping'
import {
  resolveClipNodeFilmstripStyle,
  resolveClipNodeTimelineLayout,
  resolveClipNodeTimelineViewport,
} from './clipNodeTimelineLayout'
import {
  clipNodeClientDeltaToFrames,
  resolveClipNodeDragTarget,
  resolveClipNodeResizeTarget,
  type ClipNodeResizeTarget,
} from './clipNodeDragModel'
import { formatClipNodeDuration } from './clipNodeVisual'
import { clientXToDesignPx, clipHandleHitWidth, clipHitPadWidth, clipLabelInset, playheadHitWidth, resolveClipNodeDropFrame } from './clipNodeGestureModel'
import { NODE_SCROLL_REGION_CLASS_NAME } from './nodeScrollRegionClassName'

type ClipNodeTimelineProps = {
  timeline: TimelineState
  canvasZoom: number
  selectedClipId?: string
  onSelectClip: (clipId: string, frame: number) => void
  /** 手势按下的那一刻调：节点与片段的选中态要先跟上手势（clipId 为 null = 只选节点，不改片段）。 */
  onAdmitGesture?: (clipId: string | null) => void
  onMoveClip: (clipId: string, startFrame: number) => void
  onResizeClip: (clipId: string, edge: 'left' | 'right', deltaFrame: number) => void
  onScrubPlayhead?: (frame: number) => void
  /** 拖手柄的每一帧：当前预览的入点 / 出点（松手或被打断 = null）。读数（「入点 0:06.0」）跟着它走，不去读 DOM。 */
  onResizeLive?: (live: { edge: 'left' | 'right'; startFrame: number; endFrame: number } | null) => void
  onAddMaterial?: () => void
  /** 素材（画布节点 / 素材库）落在轴上：boundaryFrame 是插入指示画的那一帧，也是松手要插的那一帧。 */
  onDropMedia?: (payload: ClipDropPayload, boundaryFrame: number) => void
  /** 还没有片段时轨道里放什么（ClipNode 给「把视频节点连进来」+「在画布上点选」）。 */
  emptyState?: React.ReactNode
}

type ClipDragPreview = {
  clipId: string
  startFrame: number
  snap: SnapResult | null
}

type ClipResizePreview = ClipNodeResizeTarget & {
  clipId: string
  edge: 'left' | 'right'
}

function ClipThumb({ clip, pxPerFrame }: { clip: TimelineClip; pxPerFrame: number }): JSX.Element {
  const saved = useSavedLinks((state) => state.local)
  const url = useGenerationCanvasStore((state) => clip.thumbnailUrl ? '' : resolveTimelineClipPlaybackUrl(clip, state.nodes, saved))
  const filmstrip = useFilmstrip(clip.type === 'video' ? url : '')
  if (clip.type === 'image' && (clip.thumbnailUrl || url)) {
    return <img src={clip.thumbnailUrl || url} alt="" className="absolute inset-0 size-full object-cover" draggable={false} />
  }
  if (clip.type === 'video' && clip.thumbnailUrl) {
    return <img src={clip.thumbnailUrl} alt="" className="absolute inset-0 size-full object-cover" draggable={false} />
  }
  if (clip.type === 'video' && filmstrip?.status === 'ready') {
    const filmstripStyle = resolveClipNodeFilmstripStyle(clip, pxPerFrame)
    return (
      <span
        className="absolute inset-0 bg-nomi-ink-05"
        style={{
          backgroundImage: `url(${JSON.stringify(filmstrip.url)})`,
          ...filmstripStyle,
          backgroundRepeat: 'no-repeat',
        }}
        data-clip-filmstrip="true"
        aria-hidden="true"
      />
    )
  }
  return <span className="absolute inset-0 bg-nomi-ink-10" aria-hidden="true" />
}

function ClipHandle({
  edge,
  canvasZoom,
  clipWidth,
  selected,
  onPointerDown,
}: {
  edge: 'left' | 'right'
  canvasZoom: number
  clipWidth: number
  selected: boolean
  onPointerDown: (event: React.PointerEvent<HTMLButtonElement>, edge: 'left' | 'right') => void
}): JSX.Element {
  const { t } = useTranslation()
  const hitWidth = clipHandleHitWidth({ clipWidth, canvasZoom, selected })
  const label = edge === 'left' ? t('generationCommon.clipNode.resizeStart') : t('generationCommon.clipNode.resizeEnd')

  return (
    <button
      type="button"
      data-clip-handle="true"
      data-clip-handle-edge={edge}
      // 手柄常驻、悬停片段或选中后显形：命中不依赖「先选中」，显隐只管外观。
      className={cn(
        'absolute inset-y-0 z-30 grid cursor-ew-resize place-items-center border-0 bg-nomi-accent/25 p-0 transition-[opacity,background-color] hover:bg-nomi-accent/45 focus-visible:bg-nomi-accent/45 focus-visible:opacity-100 focus-visible:outline-none',
        selected ? 'opacity-100' : 'opacity-0 group-hover/clip:opacity-100',
        edge === 'left' ? 'left-0' : 'right-0',
      )}
      style={{ width: hitWidth }}
      tabIndex={selected ? 0 : -1}
      aria-hidden={selected ? undefined : true}
      aria-label={label}
      title={label}
      onPointerDown={(event) => onPointerDown(event, edge)}
    >
      <span className="block h-6 w-1 rounded-full bg-nomi-paper shadow-nomi-sm" aria-hidden="true" />
    </button>
  )
}

function ClipItem({
  clip,
  selected,
  timeline,
  pxPerFrame,
  canvasZoom,
  left,
  width,
  previewStartFrame,
  resizePreview,
  onSelectClip,
  onAdmitGesture,
  onMoveClip,
  onResizeClip,
  onDragPreview,
  onResizePreview,
  getScroller,
}: Pick<ClipNodeTimelineProps, 'onSelectClip' | 'onAdmitGesture' | 'onMoveClip' | 'onResizeClip'> & {
  getScroller: () => HTMLElement | null
  clip: TimelineClip
  selected: boolean
  timeline: TimelineState
  pxPerFrame: number
  canvasZoom: number
  left: number
  width: number
  previewStartFrame?: number
  resizePreview?: ClipResizePreview
  onDragPreview: (preview: ClipDragPreview | null) => void
  onResizePreview: (preview: ClipResizePreview | null) => void
}): JSX.Element {
  const ref = React.useRef<HTMLDivElement | null>(null)
  const [dragging, setDragging] = React.useState(false)
  const [resizingEdge, setResizingEdge] = React.useState<'left' | 'right' | null>(null)
  const didDragRef = React.useRef(false)
  const lastSnapKeyRef = React.useRef<string | null>(null)
  const { t } = useTranslation()

  const startSession = usePointerSession()

  const beginDrag = (event: React.PointerEvent<HTMLDivElement>): void => {
    if (event.button !== 0 || (event.target as HTMLElement).closest('[data-clip-handle]')) return
    event.preventDefault()
    event.stopPropagation()
    onAdmitGesture?.(clip.id)
    const originX = event.clientX
    const originY = event.clientY
    const originStart = clip.startFrame
    let lastTarget = { startFrame: originStart, snap: null as SnapResult | null }
    let didDrag = false
    didDragRef.current = false
    lastSnapKeyRef.current = null
    const scroller = getScroller()
    const scrollOrigin = scroller?.scrollLeft ?? 0
    let lastPoint = { clientX: originX, shiftKey: false }
    let stopEdgeScroll: (() => void) | null = null

    // 落点 = 指针位移 + 拖动中轴自己滚过的距离（滚动不产生指针事件，所以位置由这里统一重算）。
    const applyPoint = () => {
      const screenPxPerFrame = pxPerFrame * Math.max(0.1, canvasZoom)
      const scrolledFrames = Math.round(((scroller?.scrollLeft ?? 0) - scrollOrigin) / Math.max(0.01, pxPerFrame))
      const desiredStartFrame = originStart + clipNodeClientDeltaToFrames(lastPoint.clientX - originX, pxPerFrame, canvasZoom) + scrolledFrames
      const resolved = resolveClipNodeDragTarget({
        timeline,
        clipId: clip.id,
        desiredStartFrame,
        pxPerFrame: screenPxPerFrame,
        snapping: !lastPoint.shiftKey,
      })
      if (!resolved) return
      lastTarget = resolved
      const snapKey = resolved.snap ? `${resolved.snap.frame}:${resolved.snap.point.type}` : null
      if (snapKey && snapKey !== lastSnapKeyRef.current) pulseSnap(ref.current)
      lastSnapKeyRef.current = snapKey
      onDragPreview({ clipId: clip.id, ...resolved })
    }

    startSession({
      event,
      onMove: (moveEvent) => {
        if (!didDrag && !canvasDragExceededThreshold(originX, originY, moveEvent.clientX, moveEvent.clientY)) return
        moveEvent.preventDefault()
        lastPoint = { clientX: moveEvent.clientX, shiftKey: moveEvent.shiftKey }
        if (!didDrag) {
          didDrag = true
          didDragRef.current = true
          setDragging(true)
          stopEdgeScroll = startEdgeAutoScroll({ scroller, canvasZoom, getClientX: () => lastPoint.clientX, onScrolled: applyPoint })
        }
        applyPoint()
      },
      onCommit: () => {
        if (didDrag && lastTarget.startFrame !== originStart) onMoveClip(clip.id, lastTarget.startFrame)
      },
      onEnd: () => {
        stopEdgeScroll?.()
        setDragging(false)
        onDragPreview(null)
        lastSnapKeyRef.current = null
        if (didDrag) window.setTimeout(() => { didDragRef.current = false }, 0)
      },
    })
  }

  const beginResize = (event: React.PointerEvent<HTMLButtonElement>, edge: 'left' | 'right'): void => {
    if (event.button !== 0) return
    event.preventDefault()
    event.stopPropagation()
    onAdmitGesture?.(clip.id)
    const originX = event.clientX
    let lastTarget: ClipNodeResizeTarget | null = null
    let didResize = false
    didDragRef.current = false
    let animationFrame = 0
    let pendingMove: { clientX: number; shiftKey: boolean } | null = null
    lastSnapKeyRef.current = null
    const scroller = getScroller()
    const scrollOrigin = scroller?.scrollLeft ?? 0
    let lastPoint = { clientX: originX, shiftKey: false }
    let stopEdgeScroll: (() => void) | null = null

    const applyMove = (move: { clientX: number; shiftKey: boolean }) => {
      const scrolledFrames = Math.round(((scroller?.scrollLeft ?? 0) - scrollOrigin) / Math.max(0.01, pxPerFrame))
      const desiredDeltaFrame = clipNodeClientDeltaToFrames(move.clientX - originX, pxPerFrame, canvasZoom) + scrolledFrames
      if (!didResize && Math.abs(move.clientX - originX) < 2) return
      const screenPxPerFrame = pxPerFrame * Math.max(0.1, canvasZoom)
      const resolved = resolveClipNodeResizeTarget({
        timeline,
        clipId: clip.id,
        edge,
        desiredDeltaFrame,
        pxPerFrame: screenPxPerFrame,
        snapping: !move.shiftKey,
      })
      if (!resolved) return
      didResize = true
      didDragRef.current = true
      stopEdgeScroll ??= startEdgeAutoScroll({ scroller, canvasZoom, getClientX: () => lastPoint.clientX, onScrolled: () => applyMove(lastPoint) })
      lastTarget = resolved
      setResizingEdge(edge)
      const snapKey = resolved.snap ? `${resolved.snap.frame}:${resolved.snap.point.type}` : null
      if (snapKey && snapKey !== lastSnapKeyRef.current) pulseSnap(ref.current)
      lastSnapKeyRef.current = snapKey
      onResizePreview({ clipId: clip.id, edge, ...resolved })
    }

    const flushPendingMove = () => {
      if (animationFrame) window.cancelAnimationFrame(animationFrame)
      animationFrame = 0
      if (!pendingMove) return
      const move = pendingMove
      pendingMove = null
      applyMove(move)
    }

    startSession({
      event,
      onMove: (moveEvent) => {
        moveEvent.preventDefault()
        lastPoint = { clientX: moveEvent.clientX, shiftKey: moveEvent.shiftKey }
        pendingMove = lastPoint
        if (animationFrame) return
        animationFrame = window.requestAnimationFrame(() => {
          animationFrame = 0
          if (!pendingMove) return
          const move = pendingMove
          pendingMove = null
          applyMove(move)
        })
      },
      onCommit: () => {
        flushPendingMove()
        if (didResize && lastTarget && lastTarget.deltaFrame !== 0) onResizeClip(clip.id, edge, lastTarget.deltaFrame)
      },
      onEnd: () => {
        stopEdgeScroll?.()
        if (animationFrame) window.cancelAnimationFrame(animationFrame)
        animationFrame = 0
        pendingMove = null
        setResizingEdge(null)
        onResizePreview(null)
        lastSnapKeyRef.current = null
        // 裁剪后跟来的 click 不算「点了片段」（与拖动同一个抑制标记）；被打断没有 click，下一拍就清掉。
        if (didResize) window.setTimeout(() => { didDragRef.current = false }, 0)
      },
    })
  }

  const handleClick = (event: React.MouseEvent<HTMLDivElement>): void => {
    event.stopPropagation()
    if (didDragRef.current) {
      didDragRef.current = false
      return
    }
    const rect = ref.current?.getBoundingClientRect()
    const ratio = rect?.width ? Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width)) : 0
    const visibleFrames = Math.max(1, clip.endFrame - clip.startFrame)
    onSelectClip(clip.id, Math.min(clip.endFrame - 1, clip.startFrame + Math.floor(ratio * visibleFrames)))
  }

  const resizeDurationDelta = resizePreview
    ? (resizePreview.clip.endFrame - resizePreview.clip.startFrame) - (clip.endFrame - clip.startFrame)
    : 0
  const resizeDuration = resizePreview ? (resizePreview.clip.endFrame - resizePreview.clip.startFrame) / Math.max(1, timeline.fps || 30) : 0
  const resizeDurationLabel = `${resizeDurationDelta >= 0 ? '+' : '-'}${Math.abs(resizeDurationDelta / Math.max(1, timeline.fps || 30)).toFixed(1)}s · ${resizeDuration.toFixed(1)}s`

  // 窄片段的点击下限：片段本身窄于 24 屏幕像素时，两侧各补一条看不见的命中垫（垫在片段之下，邻居的手柄不被盖）。
  const hitPad = clipHitPadWidth({ clipWidth: width, canvasZoom })

  return (
    <>
    {hitPad > 0 ? (['left', 'right'] as const).map((side) => (
      <div
        key={side}
        data-clip-hit-pad={side}
        className="absolute inset-y-1 z-[9] cursor-grab touch-none"
        style={{ left: side === 'left' ? left - hitPad : left + width, width: hitPad }}
        onPointerDown={beginDrag}
        onClick={handleClick}
        aria-hidden="true"
      />
    )) : null}
    <div
      ref={ref}
      role="button"
      tabIndex={0}
      data-testid="clip-node-clip"
      data-clip-id={clip.id}
      data-start-frame={resizePreview?.clip.startFrame ?? previewStartFrame ?? clip.startFrame}
      data-end-frame={resizePreview?.clip.endFrame ?? clip.endFrame}
      data-persisted-start-frame={clip.startFrame}
      data-persisted-end-frame={clip.endFrame}
      data-selected={selected ? 'true' : 'false'}
      data-dragging={dragging ? 'true' : 'false'}
      data-resizing={resizingEdge ?? 'false'}
      data-resize-limited={resizePreview?.limited ? 'true' : 'false'}
      className={cn(
        'group/clip absolute inset-y-1 overflow-hidden rounded-nomi-sm border text-left shadow-nomi-sm',
        'cursor-grab select-none touch-none active:cursor-grabbing',
        clip.type === 'video' ? 'border-workbench-video/60 bg-workbench-video-soft' : 'border-nomi-accent/60 bg-nomi-accent-soft',
        selected ? 'ring-1 ring-inset ring-nomi-ink' : 'ring-1 ring-inset ring-transparent',
        dragging || resizingEdge ? 'z-40 opacity-90' : 'z-10',
      )}
      style={{ left, width }}
      onPointerDown={beginDrag}
      onClick={handleClick}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault()
          onSelectClip(clip.id, clip.startFrame)
        }
      }}
    >
      <ClipThumb clip={clip} pxPerFrame={pxPerFrame} />
      {dragging ? (
        <span className="pointer-events-none absolute right-1 top-1 z-20 rounded-nomi-sm bg-nomi-ink-80 px-1 py-px font-mono text-micro tabular-nums text-nomi-paper">
          {formatClipNodeDuration(previewStartFrame ?? clip.startFrame, timeline.fps || 30)}
        </span>
      ) : null}
      {resizingEdge && resizePreview ? (
        <span className="pointer-events-none absolute right-1 top-1 z-20 rounded-nomi-sm bg-nomi-ink-80 px-1 py-px font-mono text-micro tabular-nums text-nomi-paper">
          {resizeDurationLabel}
        </span>
      ) : null}
      {/* 标签两侧让出的宽度读 clipLabelInset（和手柄同源）：手柄压在片段边缘，标签自己不让就会盖住首字符。 */}
      <span data-clip-label="true" className="absolute inset-x-0 bottom-0 truncate bg-nomi-paper/80 py-1 text-micro font-medium text-nomi-ink" style={{ paddingInline: clipLabelInset({ clipWidth: width, canvasZoom }) }}>{clip.label || t('generationCommon.clipNode.timeline')}</span>
      <ClipHandle edge="left" canvasZoom={canvasZoom} clipWidth={width} selected={selected} onPointerDown={beginResize} />
      <ClipHandle edge="right" canvasZoom={canvasZoom} clipWidth={width} selected={selected} onPointerDown={beginResize} />
    </div>
    </>
  )
}

export default function ClipNodeTimeline({
  timeline,
  canvasZoom,
  selectedClipId,
  onSelectClip,
  onAdmitGesture,
  onMoveClip,
  onResizeClip,
  onScrubPlayhead,
  onResizeLive,
  onAddMaterial,
  onDropMedia,
  emptyState,
}: ClipNodeTimelineProps): JSX.Element {
  const { t } = useTranslation()
  const track = timeline.tracks[0]
  const clips = track?.clips ?? []
  const [axisWidth, setAxisWidth] = React.useState(420)
  const [dragPreview, setDragPreview] = React.useState<ClipDragPreview | null>(null)
  const [resizePreview, setResizePreview] = React.useState<ClipResizePreview | null>(null)
  const axisRef = React.useRef<HTMLDivElement | null>(null)
  React.useLayoutEffect(() => {
    const axis = axisRef.current
    if (!axis) return
    const update = () => setAxisWidth(Math.max(160, axis.clientWidth))
    update()
    if (typeof ResizeObserver !== 'undefined') {
      const observer = new ResizeObserver(update)
      observer.observe(axis)
      return () => observer.disconnect()
    }
    window.addEventListener('resize', update)
    return () => window.removeEventListener('resize', update)
  }, [])

  const viewport = React.useMemo(
    () => resolveClipNodeTimelineViewport({ viewportWidth: axisWidth, timeline }),
    [axisWidth, timeline],
  )
  const layouts = React.useMemo(() => resolveClipNodeTimelineLayout(timeline, viewport), [timeline, viewport])
  const ticks = React.useMemo(() => {
    const fps = Math.max(1, timeline.fps || 30)
    const tickCount = Math.floor(viewport.axisEndSeconds / 10)
    return Array.from({ length: tickCount + 1 }, (_, index) => {
      const seconds = index * 10
      const frame = Math.round(seconds * fps)
      return { frame, pixel: viewport.frameToPixel(frame), label: formatClipNodeDuration(frame, fps) }
    })
  }, [timeline.fps, viewport])

  const startSession = usePointerSession()
  const getScroller = React.useCallback(() => axisRef.current, [])
  // 素材拖进来时的插入指示：画在哪一帧，松手就插在哪一帧（同一个 resolveClipNodeDropFrame）。
  const [dropFrame, setDropFrame] = React.useState<number | null>(null)

  const dropFrameAtClientX = (clientX: number): number => {
    const content = axisRef.current?.firstElementChild
    if (!(content instanceof HTMLElement)) return 0
    const localPixel = clientXToDesignPx(clientX, content.getBoundingClientRect().left, canvasZoom)
    return resolveClipNodeDropFrame(clips, viewport.pixelToFrame(localPixel))
  }

  const handleDragOver = (event: React.DragEvent<HTMLDivElement>): void => {
    if (!onDropMedia || !acceptsClipDropTypes(event.dataTransfer.types)) return
    // 轴自己接：不让事件冒泡到画布舞台（舞台会把同一个素材载荷变成一个新的素材节点）。
    event.preventDefault()
    event.stopPropagation()
    event.dataTransfer.dropEffect = 'copy'
    setDropFrame(dropFrameAtClientX(event.clientX))
  }

  const handleDragLeave = (event: React.DragEvent<HTMLDivElement>): void => {
    if (event.currentTarget.contains(event.relatedTarget as globalThis.Node | null)) return
    setDropFrame(null)
  }

  const handleDrop = (event: React.DragEvent<HTMLDivElement>): void => {
    if (!onDropMedia || !acceptsClipDropTypes(event.dataTransfer.types)) return
    event.preventDefault()
    event.stopPropagation()
    const boundary = dropFrameAtClientX(event.clientX)
    setDropFrame(null)
    const payload = readClipDropPayload(event.dataTransfer)
    if (payload) onDropMedia(payload, boundary)
  }

  const scrubAtClientX = (clientX: number): void => {
    const content = axisRef.current?.firstElementChild
    if (!(content instanceof HTMLElement)) return
    const localPixel = clientXToDesignPx(clientX, content.getBoundingClientRect().left, canvasZoom)
    const frame = Math.min(viewport.timelineEndFrame, viewport.pixelToFrame(localPixel))
    onScrubPlayhead?.(frame)
  }

  // 拖播放头的唯一入口：空白轨道、标尺、播放头抓取带都走这里。
  // grabOffsetPx 是按下点离播放头线的屏幕距离——抓取带比线宽，抓偏了也不让播放头先跳一下。
  const beginScrub = (event: React.PointerEvent<HTMLElement>, grabOffsetPx = 0): void => {
    if (event.button !== 0) return
    event.preventDefault()
    event.stopPropagation()
    onAdmitGesture?.(null)
    scrubAtClientX(event.clientX - grabOffsetPx)
    let lastClientX = event.clientX
    const stopEdgeScroll = startEdgeAutoScroll({
      scroller: axisRef.current,
      canvasZoom,
      getClientX: () => lastClientX,
      onScrolled: () => scrubAtClientX(lastClientX - grabOffsetPx),
    })
    startSession({
      event,
      onMove: (moveEvent) => {
        lastClientX = moveEvent.clientX
        scrubAtClientX(moveEvent.clientX - grabOffsetPx)
      },
      onEnd: stopEdgeScroll,
    })
  }

  const beginLaneScrub = (event: React.PointerEvent<HTMLDivElement>): void => {
    // 片段、手柄、播放头抓取带各自接管自己的像素；这里只收空白轨道与标尺。
    if ((event.target as HTMLElement).closest('[data-testid="clip-node-clip"], button')) return
    beginScrub(event)
  }

  const beginPlayheadScrub = (event: React.PointerEvent<HTMLSpanElement>): void => {
    const lineClientX = event.currentTarget.getBoundingClientRect().left + event.currentTarget.getBoundingClientRect().width / 2
    beginScrub(event, event.clientX - lineClientX)
  }

  const playheadPixel = viewport.frameToPixel(timeline.playheadFrame)
  const playheadHitPx = playheadHitWidth(canvasZoom)

  const activeSnap = dragPreview?.snap ?? resizePreview?.snap ?? null

  return (
    <section className="grid gap-1.5" aria-label={t('generationCommon.clipNode.timeline')}>
      {/* 画布用 d3-zoom 原生监听器处理 wheel 缩放，比 React 合成事件更早——onWheel 里
          stopPropagation 拦不住它（见 nodeScrollRegionClassName.ts），真正管用的是 nowheel。 */}
      <div
        ref={axisRef}
        className={cn(NODE_SCROLL_REGION_CLASS_NAME, 'relative h-20 min-w-0 overflow-x-auto overflow-y-hidden overscroll-contain rounded-nomi-sm border border-nomi-line bg-nomi-bg')}
      >
        <div
          className="relative h-full"
          style={{ width: viewport.contentWidth, minWidth: '100%' }}
          onPointerDown={beginLaneScrub}
          onDragEnter={handleDragOver}
          onDragOver={handleDragOver}
          onDragLeave={handleDragLeave}
          onDrop={handleDrop}
          data-testid="clip-node-axis-content"
        >
          {dropFrame != null ? (
            <div
              className="pointer-events-none absolute inset-y-0 z-[46] w-0.5 -translate-x-1/2 rounded-full bg-[var(--workbench-accent)] opacity-80"
              style={{ left: viewport.frameToPixel(dropFrame) }}
              data-testid="clip-node-drop-caret"
              aria-hidden="true"
            />
          ) : null}
          <div className="absolute top-1.5 h-5" style={{ left: viewport.leadingSlotWidth + viewport.axisInset, width: viewport.timelineWidth }} data-testid="clip-node-ruler" aria-label={t('generationCommon.clipNode.scrub')}>
            {ticks.map((tick, index) => (
              <span
                key={`${tick.frame}-${index}`}
                className={cn(
                  'absolute top-0 text-micro text-nomi-ink/55',
                  index === 0 ? 'translate-x-0' : '-translate-x-1/2',
                )}
                style={{ left: tick.pixel - viewport.leadingSlotWidth - viewport.axisInset }}
              >
                {tick.label}
              </span>
            ))}
          </div>
          <div className="pointer-events-none absolute top-7 h-1 border-t border-nomi-paper/15" style={{ left: viewport.leadingSlotWidth + viewport.axisInset, width: viewport.timelineWidth }} aria-hidden="true">
            {ticks.map((tick) => (
              <span key={`mark-${tick.frame}`} className="absolute top-0 h-2 border-l border-nomi-paper/20" style={{ left: tick.pixel - viewport.leadingSlotWidth - viewport.axisInset }} />
            ))}
          </div>
          <div className="absolute bottom-2 h-10" style={{ left: viewport.leadingSlotWidth + viewport.axisInset, width: viewport.timelineWidth }} data-testid="clip-node-media-lane">
            <span
              className="pointer-events-none absolute inset-y-0 z-20 w-px bg-nomi-accent"
              style={{ left: Math.max(0, viewport.frameToPixel(timeline.playheadFrame) - viewport.leadingSlotWidth - viewport.axisInset) }}
              data-testid="clip-node-playhead"
              aria-hidden="true"
            />
            {clips.map((clip) => {
              const layout = layouts.find((item) => item.id === clip.id)
              if (!layout) return null
              const previewStartFrame = dragPreview?.clipId === clip.id ? dragPreview.startFrame : undefined
              const clipResizePreview = resizePreview?.clipId === clip.id ? resizePreview : undefined
              const previewLeft = clipResizePreview
                ? Math.round(clipResizePreview.clip.startFrame * viewport.pxPerFrame)
                : previewStartFrame == null
                  ? layout.left
                  : Math.round(previewStartFrame * viewport.pxPerFrame)
              const previewWidth = clipResizePreview
                ? Math.max(4, Math.round((clipResizePreview.clip.endFrame - clipResizePreview.clip.startFrame) * viewport.pxPerFrame))
                : layout.width
              return (
                <ClipItem
                  key={clip.id}
                  clip={clip}
                  selected={clip.id === selectedClipId}
                  timeline={timeline}
                  pxPerFrame={viewport.pxPerFrame}
                  canvasZoom={canvasZoom}
                  left={previewLeft}
                  width={previewWidth}
                  previewStartFrame={previewStartFrame}
                  resizePreview={clipResizePreview}
                  onSelectClip={onSelectClip}
                  getScroller={getScroller}
                  onAdmitGesture={onAdmitGesture}
                  onMoveClip={onMoveClip}
                  onResizeClip={onResizeClip}
                  onDragPreview={(preview) => {
                    setResizePreview(null)
                    setDragPreview(preview)
                  }}
                  onResizePreview={(preview) => {
                    setDragPreview(null)
                    setResizePreview(preview)
                    onResizeLive?.(preview ? { edge: preview.edge, startFrame: preview.clip.startFrame, endFrame: preview.clip.endFrame } : null)
                  }}
                />
              )
            })}
            {!clips.length && emptyState ? <div className="pointer-events-none absolute inset-0 grid place-items-center">{emptyState}</div> : null}
          </div>
          {/* 播放头抓取带：永远压在片段之上（z 高于拖动中的片段 z-40），线本身仍是 1px 不变。 */}
          <span
            className="absolute inset-y-0 z-[45] cursor-ew-resize touch-none"
            style={{ left: playheadPixel - playheadHitPx / 2, width: playheadHitPx }}
            data-testid="clip-node-playhead-hit"
            onPointerDown={beginPlayheadScrub}
            aria-hidden="true"
          />
          {activeSnap ? (
            <div
              className="pointer-events-none absolute inset-y-0 z-50 w-0"
              style={{ left: viewport.frameToPixel(activeSnap.frame) }}
              data-testid="clip-node-snap-guide"
              aria-hidden="true"
            >
              <span className="absolute inset-y-0 left-0 w-px -translate-x-1/2 bg-[repeating-linear-gradient(var(--nomi-snap)_0_4px,transparent_4px_8px)]" />
              <span className="absolute left-1 top-0.5 whitespace-nowrap rounded-nomi-sm bg-nomi-ink-80 px-1 font-mono text-micro leading-[14px] text-nomi-paper">
                {activeSnap.point.label}
              </span>
            </div>
          ) : null}
          {onAddMaterial ? (
            <WorkbenchIconButton
              label={t('generationCommon.clipNode.addMaterial')}
              icon={<IconPlus size={20} />}
              className="absolute bottom-2 left-2 size-12 rounded-nomi-sm border border-nomi-line bg-nomi-paper text-nomi-ink hover:bg-nomi-accent hover:text-nomi-paper"
              onClick={onAddMaterial}
            />
          ) : null}
        </div>
      </div>
    </section>
  )
}
