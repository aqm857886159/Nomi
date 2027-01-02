import { useMediaViewport } from './timelineViewport'
import { pulseSnap } from './pulseSnap'
import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { PointedOnClip } from '../ai/pointer/PointedOnClip'
import { cn } from '../../utils/cn'
import type { TimelineClipName } from '../generation/list/storyboardLabels'
import { useWorkbenchStore } from '../workbenchStore'
import { shownTimeline } from './timelineCommit'
import { captionsRidingWith } from './kernel/timelineFollow'
import { clipHoldFrames, clipVisibleFrames, frameToPixel, pixelToFrame, sourceLeft } from './kernel/timelineGeometry'
import { buildSnapPoints, heldSnap, resolveSnap, pixelThresholdToFrames, snapEnds, snapLabel, type SnapResult } from './snapping'
import { createDragSnapSwitch } from './snapping/dragSnapSwitch'
import type { TimelineClip as TimelineClipData, TimelineRowRole } from './timelineTypes'
import { aimAtRows, landedIn, measureTimelineRows } from './timelineLanding'
import { ClipHint, TimelineHoldNotice, TimelineClipDissolve, TimelineClipHead, TimelineClipPicture, TimelineClipWave, TimelineDragHint, type ClipHintTarget } from './TimelineClipLayers'
import { TimelineGenerationFeedback } from './TimelineGenerationFeedback'
import { useClipSound, type ClipSound } from './useClipSound'
import { useClipState, type ClipState } from './useClipState'
import { CLIP_HANDLES_MIN_WIDTH, fullClipName } from './timelineClipFace'
import { TIMELINE_CLIP_LAYERS, TIMELINE_ROW_HEIGHT } from './timelinePanelBounds'
import { usePlayableClip } from './timelinePlaybackUrl'
import { useTimelineEditSession } from './timelineGesture'
import { dropReading, signedTimecode, timelineTimecodePrecise } from './timelineTimecode'
import { useTimelineClipName } from './useTimelineClipName'

type ClipHandleProps = {
  edge: 'left' | 'right'
  label: string
  /** 名字条多高：没选中时把手从它下面画起，不压名字。 */
  height: number
  selected: boolean
  /** 段够宽，画得下两边的把手。 */
  shown: boolean
  /** 正往外拉，这一头的素材已经到头。 */
  spent: boolean
  splitMode: boolean
  width: number
  /** 从把手往里还能抓多宽。 */
  grab: number
  onTrim: (event: React.PointerEvent<HTMLButtonElement>, edge: 'left' | 'right') => void
}

/** 把手看得见的那条宽 8，能抓的地方每侧 16；窄段各让出三分之一，中间留给点选和拖动。 */
const TimelineClipHandle = React.memo(function TimelineClipHandle({ edge, label, height, selected, shown, spent, splitMode, width, grab, onTrim }: ClipHandleProps): JSX.Element {
  const left = edge === 'left'
  return (
    <button
      type="button"
      tabIndex={selected ? 0 : -1}
      aria-hidden={selected ? undefined : true}
      className={cn(
        'workbench-timeline-clip__handle',
        'absolute inset-y-0 z-[2] m-0 border-0 bg-transparent p-0 appearance-none cursor-ew-resize',
        'after:absolute after:inset-y-0 after:w-[var(--timeline-grab)]',
        left ? 'workbench-timeline-clip__handle--left left-0 after:left-full' : 'workbench-timeline-clip__handle--right right-0 after:right-full',
        // 选中时两边都亮；没选中时指针靠近哪一侧亮哪一侧。命中不依赖「先选中」。
        shown && selected ? 'opacity-100' : 'opacity-0',
        shown && !splitMode && (left
          ? 'focus-visible:opacity-100 group-hover/tlclip:group-data-[near=left]/tlclip:opacity-100'
          : 'focus-visible:opacity-100 group-hover/tlclip:group-data-[near=right]/tlclip:opacity-100'),
        // 剪刀模式：点击 = 在光标处分割，边缘的手柄不抢这一下。
        splitMode && 'pointer-events-none',
      )}
      style={{ width, '--timeline-grab': `${grab}px` } as React.CSSProperties}
      aria-label={label}
      onPointerDown={(event) => onTrim(event, edge)}
    >
      {/* 整条都抓得住；没选中时从名字条下面画起，不压名字。 */}
      <span className={cn('pointer-events-none absolute inset-x-0 bottom-0', spent ? 'bg-nomi-danger' : 'bg-nomi-ink')} style={{ top: selected ? 0 : height }} aria-hidden="true" />
      <span className={cn('pointer-events-none absolute bottom-0 w-px bg-nomi-paper', left ? '-right-px' : '-left-px')} style={{ top: height }} aria-hidden="true" />
      <span className="pointer-events-none absolute left-[2.5px] top-1/2 h-4 w-0.5 -translate-y-1/2 rounded-full bg-nomi-paper" aria-hidden="true" />
    </button>
  )
})

type TimelineClipProps = {
  clip: TimelineClipData
  /** 画在哪种行里：多高、怎么分层都照行，不照它是图片还是视频。 */
  role: TimelineRowRole
  /** 开头有多少帧和前一段叠在一起。 */
  enterFrames?: number
  /** 叠的是哪一段；没有就是从黑场进来。 */
  enterFrom?: TimelineClipData
  /** 正被拎去别的行，跟着指针上下走。节点一直留在原来那一行里：挪了父节点浏览器就丢捕获，手势当场断掉。 */
  lifted?: boolean
}

const EDGE_FIELD = { left: 'startFrame', right: 'endFrame' } as const
/** 这一段此刻停在哪：拖动中内核可能让它换了位、停在别处。 */
const clipNow = (pressed: TimelineClipData): TimelineClipData =>
  useWorkbenchStore.getState().timeline.tracks.flatMap((track) => track.clips).find((item) => item.id === pressed.id) ?? pressed

type ClipBodyProps = TimelineClipProps & {
  /** 这一段放的那份文件；画面和声音照它画，改动仍落在 `clip` 上。 */
  played: TimelineClipData
  fps: number
  name: TimelineClipName
  duration: string
  sound: ClipSound
  state: ClipState
  hold?: { frames: number; message: string; action: string }
  startLabel: string
  endLabel: string
}

/** 真实时长有多宽就多宽，段和段之间露 1 像素缝。 */
const clipBounds = (clip: TimelineClipData, scale: number) => ({ left: frameToPixel(clip.startFrame, scale), width: Math.max(1, frameToPixel(clipVisibleFrames(clip), scale) - 1) })
/** 跟着比例走的都在这里：缩放时每一段只重画这一层。 */
function ClipBody({ clip, role, played, enterFrames, enterFrom, lifted, fps, name, duration, sound, state, hold, startLabel, endLabel, ...hint }: ClipBodyProps & ClipHintTarget): JSX.Element {
  const scale = useWorkbenchStore((state) => shownTimeline(state).scale)
  // 仅订阅"本 clip 是否选中"（布尔），避免选区变化时所有 clip 重渲染
  const isSelected = useWorkbenchStore((state) => state.selectedTimelineClipIds.includes(clip.id))
  const splitMode = useWorkbenchStore((state) => state.timelineSplitMode)

  const [isDragging, setIsDragging] = React.useState(false)
  const [landing, setLanding] = React.useState<{ start: number; moved: number; captions: number; copy: boolean } | null>(null)
  const { t } = useTranslation()
  // 剪刀模式：悬停时切点线相对本 clip 左缘的像素位置（null = 不在切点范围/未悬停）
  const [cutPx, setCutPx] = React.useState<number | null>(null)
  // 裁剪提示「裁完多长，少了多少」，只在拖边时出现。
  // 裁左合拢后起点不动，变化量看实际露出的长度；spent = 还在往外拉，可素材到头了。
  const [trimming, setTrimming] = React.useState<{ edge: 'left' | 'right'; length: number; spent: boolean } | null>(null)
  const grownFrames = trimming ? clipVisibleFrames(clip) - trimming.length : 0
  const clipRef = React.useRef<HTMLDivElement | null>(null)
  // 手里那一段说离这一行多高，写在这一行上：一起拎着的几段都照它走。
  const [lift, setLift] = React.useState<{ clientY: number; grab: number } | null>(null)
  React.useLayoutEffect(() => {
    const row = clipRef.current?.parentElement?.parentElement
    if (!row || !lift) return
    row.style.setProperty('--timeline-lift', `${lift.clientY - lift.grab - row.getBoundingClientRect().top}px`)
    return () => { row.style.removeProperty('--timeline-lift') }
  })
  const lastSnapLabelRef = React.useRef<string | null>(null)
  const didDragRef = React.useRef(false)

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
      const pressed = useWorkbenchStore.getState().timeline
      const from = clip[EDGE_FIELD[edge]]
      const trim = { edge, length: clipVisibleFrames(clip) }
      const excludeClipIds = new Set([clip.id])
      let cachedPlayhead = Number.NaN
      let cachedSnapPoints: ReturnType<typeof buildSnapPoints> = []
      let lastDeltaFrame: number | null = null
      let lastKeepGap = false
      let lastSnapEnabled: boolean | null = null
      lastSnapLabelRef.current = null
      const snaps = createDragSnapSwitch(event)

      startEditSession({
        event,
        onMove: (moveEvent, travelled) => {
          const store = useWorkbenchStore.getState()
          const { scale: scaleNow } = store.timeline
          let deltaFrame = Math.round(travelled.x / scaleNow)
          const playheadFrame = store.timelinePlayheadFrame
          const playheadChanged = playheadFrame !== cachedPlayhead
          if (playheadChanged) {
            cachedPlayhead = playheadFrame
            cachedSnapPoints = buildSnapPoints(pressed, { excludeClipIds, playheadFrame })
          }
          const targets = { excludeClipIds, playheadFrame }
          const snapEnabled = snaps(moveEvent)
          const snap = snapEnabled ? resolveSnap(from + deltaFrame, cachedSnapPoints, pixelThresholdToFrames(scaleNow)) : null
          if (snap) deltaFrame = snap.frame - from
          const keepGap = moveEvent.altKey
          if (!playheadChanged && deltaFrame === lastDeltaFrame && snapEnabled === lastSnapEnabled && keepGap === lastKeepGap) return
          lastKeepGap = keepGap
          lastDeltaFrame = deltaFrame
          lastSnapEnabled = snapEnabled
          store.resizeTimelineClip(clip.id, edge, deltaFrame, { keepGap })
          const now = clipNow(clip), reached = now[EDGE_FIELD[edge]]
          const wantedGrow = edge === 'left' ? -deltaFrame : deltaFrame
          const actualGrow = clipVisibleFrames(now) - trim.length
          const spent = wantedGrow > actualGrow && sourceLeft(now, edge) <= 0
          const arrived = from + (edge === 'left' ? -actualGrow : actualGrow)
          applySnapGuide(heldSnap(snap, [arrived], useWorkbenchStore.getState().timeline, targets))
          // 刚按下、还没挪出一帧时不算在裁。裁开了再拖回原处也接着显示，大画面一直看着手里这一头。
          if (deltaFrame === 0 && useWorkbenchStore.getState().timelineTrimFrame === null) return
          setTrimming((was) => was?.spent === spent ? was : { ...trim, spent })
          store.setTimelineTrimFrame(edge === 'left' ? reached : reached - 1)
        },
        onEnd: () => {
          useWorkbenchStore.getState().setTimelineTrimFrame(null)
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
      // 拖出时间轴外，落点提示收起来。
      const panel = (event.currentTarget as Element).closest('.workbench-timeline')
      const area = panel?.getBoundingClientRect()
      const aim = panel ? aimAtRows(() => measureTimelineRows(panel)) : undefined
      const grab = event.clientY - event.currentTarget.getBoundingClientRect().top
      const home = pressed.tracks.find((track) => track.clips.some((item) => item.id === clip.id))

      setIsDragging(true)

      startEditSession({
        event,
        clickSlop: 3,
        onMove: dragTo,
        // 被系统打断：没有 click 会跟来，别让「刚拖过」的标记吞掉用户下一次真点击。
        onCancel: () => { didDragRef.current = false },
        onEnd: () => {
          setIsDragging(false)
          setLanding(null)
          setLift(null)
          useWorkbenchStore.getState().setTimelineSnapGuide(null)
          useWorkbenchStore.getState().setTimelineLanding(null)
        },
      })

      /** ⌥ 按着 = 拖走一份新的；松开变回挪动。两条都从按下之前重算，撤销只有一次。 */
      function dragTo(moveEvent: Pick<PointerEvent, 'clientX' | 'clientY' | 'altKey' | 'metaKey' | 'ctrlKey'>, travelled: { x: number }) {
        if (adding && !didDragRef.current) useWorkbenchStore.getState().selectTimelineClip(clip.id, { additive: true })
        didDragRef.current = true
        const now = useWorkbenchStore.getState()
        const { scale: scaleNow } = now.timeline
        let desiredStart = Math.max(0, clip.startFrame + Math.round(travelled.x / scaleNow))
        let guide: SnapResult | null = null
        // 排除整个选区（成组同速平移，不互相吸附）
        const targets = { excludeClipIds: selectionSet, playheadFrame: now.timelinePlayheadFrame }
        if (snaps(moveEvent)) {
          const held = snapEnds(desiredStart, length, buildSnapPoints(pressed, targets), pixelThresholdToFrames(scaleNow))
          desiredStart = held.start
          guide = held.snap
        }
        // 去指针所在的那一行，按序插入（落空位原样放下，压到别的片段 / 越过片尾就插进顺序位置）；选中的几段一起去。
        const { clientX, clientY, altKey } = moveEvent
        const target = aim?.(clip.type === 'audio' ? 'sound' : 'picture', clientY)
        if (altKey) now.dragCopyTimelineClips(selection, desiredStart - clip.startFrame, target)
        else now.dragTimelineClipTo(clip.id, desiredStart, target, selection)

        // 下面写的、画的都是内核这次排完的结果：手里那一段（或它的副本）落在哪、跟着几条字幕。
        const { timeline, selectedTimelineClipIds: landed, timelineLanding } = useWorkbenchStore.getState()
        const starts = (of: typeof timeline, ids: readonly string[]) => of.tracks.flatMap((track) => track.clips).filter((item) => ids.includes(item.id)).sort((a, b) => a.startFrame - b.startFrame)
        const held = starts(timeline, landed)[starts(pressed, selection).findIndex((item) => item.id === clip.id)]
        const away = Boolean(held) && !timeline.tracks.find((track) => track.id === home?.id)?.clips.includes(held)
        setLift(away ? { clientY, grab } : null)
        applySnapGuide(held ? heldSnap(guide, [held.startFrame, held.endFrame], timeline, { ...targets, excludeClipIds: new Set([...selection, ...landed]) }) : null)
        const outside = area?.height && (clientX < area.left || clientX > area.right || clientY < area.top || clientY > area.bottom)
        // 要多出一行时，这几句写在那一条上：手里这一段可能有半截伸到面板外面。
        const opens = held && timelineLanding && landedIn(timelineLanding.before, timeline, held.id)?.opens
        if (outside || opens) setLanding(null)
        else if (held) setLanding({ start: held.startFrame, moved: held.startFrame - clip.startFrame, captions: captionsRidingWith(timeline, landed), copy: altKey })
      }
    },
    [applySnapGuide, clip, startEditSession],
  )

  const { left, width } = clipBounds(clip, scale)
  const layers = TIMELINE_CLIP_LAYERS[role]
  const height = TIMELINE_ROW_HEIGHT[role]
  // 文件丢了的视频问不出有没有声音，也不用问：画面补满，只说素材找不到。
  const waveHeight = sound.wave === 'none' || (sound.wave === 'unknown' && state.kind === 'lost') ? 0 : layers.wave
  const showHandles = width >= CLIP_HANDLES_MIN_WIDTH
  // 窄得只剩几个像素的段，选中的框往两边让出来，不然找不到选中的是哪一段。
  const ring = isSelected && !showHandles ? Math.min(0, (width - 10) / 2) : null
  const corner = width < 15 ? { borderRadius: Math.max(1.5, width / 3) } : undefined
  const layer = { clip: played, left, width }
  const picture = { top: layers.head, height: height - layers.head - waveHeight }
  const handle = { height: layers.head, selected: isSelected, shown: showHandles, splitMode, width: Math.min(7, width / 3), grab: Math.max(0, Math.min(8, width / 3 - 7)), onTrim: beginResize }

  return (
    <div
      {...hint}
      className="workbench-timeline-clip group/tlclip absolute cursor-grab select-none active:cursor-grabbing"
      role="group"
      aria-label={fullClipName(name)}
      data-testid="timeline-clip"
      data-clip-id={clip.id}
      data-clip-type={clip.type}
      data-source-start-frame={clip.offsetStartFrame}
      data-source-end-frame={clip.frameCount - clip.offsetEndFrame}
      data-selected={isSelected ? 'true' : 'false'}
      data-dragging={isDragging ? 'true' : 'false'}
      data-clip-state={state.kind === 'ready' ? undefined : state.kind}
      style={{
        left,
        top: 0,
        width,
        height,
        zIndex: isDragging || lifted ? 5 : ring !== null ? 4 : undefined,
        opacity: lifted ? 0.8 : undefined,
        translate: lifted ? '0 var(--timeline-lift, 0px)' : undefined,
        cursor: splitMode ? 'col-resize' : isDragging ? 'grabbing' : undefined,
      }}
      onClick={(event) => {
        hint.onClick?.(event)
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
      onPointerMove={(event) => {
        hint.onPointerMove?.(event)
        const px = event.clientX - event.currentTarget.getBoundingClientRect().left
        // 靠近哪一侧就亮哪一侧的把手（样式按这个标记走，不触发重渲染）。
        event.currentTarget.dataset.near = px < width / 2 ? 'left' : 'right'
        if (!splitMode) return
        // 只在可切范围（离两端 >3 帧）才显切点线
        const frameInto = pixelToFrame(px, scale)
        setCutPx(frameInto > 3 && frameInto < clipVisibleFrames(clip) - 3 ? px : null)
      }}
      onPointerLeave={(event) => {
        hint.onPointerLeave?.(event)
        setCutPx(null)
      }}
      onPointerDown={(event) => {
        hint.onPointerDown?.(event)
        beginDrag(event)
      }}
    >
      <div ref={clipRef} className={cn('absolute inset-0 overflow-clip rounded-nomi-sm', clip.type === 'audio' ? 'bg-workbench-audio-wave-bg' : 'bg-workbench-video-wave-bg', isSelected && showHandles && 'shadow-[0_0_0_1.5px_var(--nomi-ink)]')} style={corner}>
        {layers.picture ? <TimelineClipPicture key={state.kind === 'lost' ? 'lost' : 'here'} {...layer} {...picture} /> : null}
        {enterFrames ? <TimelineClipDissolve left={left} from={enterFrom} width={Math.min(width, Math.max(6, frameToPixel(enterFrames, scale)))} {...picture} /> : null}
        {layers.picture && state.kind === 'generating' ? <TimelineGenerationFeedback text={state.detail} percent={state.percent} left={left} width={width} {...picture} /> : null}
        {waveHeight > 0 ? <TimelineClipWave {...layer} height={waveHeight} sound={sound} /> : null}
        <TimelineClipHead {...layer} height={layers.head} name={name} duration={duration} selected={isSelected} state={state} thumb={role === 'overlay'} />
        {hold && !splitMode && !trimming ? <TimelineHoldNotice
          left={left} width={width} top={layers.picture ? picture.top : 0} height={layers.picture ? picture.height : height} head={layers.picture ? undefined : name}
          message={hold.message} action={hold.action}
          onShorten={() => useWorkbenchStore.getState().resizeTimelineClip(clip.id, 'right', -hold.frames)}
        /> : null}
        <TimelineClipHandle edge="left" label={startLabel} spent={trimming?.edge === 'left' && trimming.spent} {...handle} />
        <TimelineClipHandle edge="right" label={endLabel} spent={trimming?.edge === 'right' && trimming.spent} {...handle} />
      </div>
      <PointedOnClip clip={clip} top={layers.head} />
      {ring !== null ? <span className="pointer-events-none absolute inset-y-0 rounded-nomi-sm border-2 border-nomi-ink" style={{ ...corner, left: ring, right: ring }} aria-hidden="true" /> : null}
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
      {landing ? (
        <TimelineDragHint offset={frameToPixel(landing.start - clip.startFrame, scale)}>
          {dropReading(t, fps, landing).map((words, index) => <span key={index} className={cn(index > 0 && 'ml-[1em]')}>{words}</span>)}
        </TimelineDragHint>
      ) : null}
      {trimming ? (
        <span
          className={cn(
            'workbench-timeline-clip__trim-tag',
            'pointer-events-none absolute bottom-full z-30 whitespace-nowrap rounded-nomi-sm px-2 py-[3px] text-caption leading-[18px] tabular-nums text-nomi-paper',
            trimming.spent ? 'bg-nomi-danger' : 'bg-nomi-ink',
            trimming.edge === 'left' ? 'left-0' : 'right-0',
          )}
          data-source-spent={trimming.spent}
          aria-hidden="true"
        >
          {[duration, signedTimecode(grownFrames, fps), trimming.spent && t(trimming.edge === 'left' ? 'timelineEditor.clip.sourceStart' : 'timelineEditor.clip.sourceEnd')].filter(Boolean).join('\u3000')}
        </span>
      ) : null}
    </div>
  )
}

/** 名字、多长、声音这些跟比例无关的在这一层算好，缩放时不重算，提示也不跟着重画。 */
function TimelineClip({ clip, role, enterFrames, enterFrom, lifted }: TimelineClipProps): JSX.Element {
  const { t } = useTranslation()
  const fps = useWorkbenchStore((state) => shownTimeline(state).fps) || 30
  const name = useTimelineClipName(clip)
  const duration = timelineTimecodePrecise(clipVisibleFrames(clip), fps)
  const played = usePlayableClip(clip)
  const playedFrom = usePlayableClip(enterFrom)
  useMediaViewport(played.url, React.useCallback(() => clipBounds(clip, shownTimeline(useWorkbenchStore.getState()).scale), [clip]))
  const sound = useClipSound(played, fps)
  const state = useClipState(clip)
  // 停不到 0.1 秒的几格不出字：老项目里常有，看不出来，也没什么可缩的。
  const holdFrames = clipHoldFrames(clip)
  const hold = holdFrames * 10 >= fps && state.kind === 'ready' ? {
    frames: holdFrames,
    message: t('timelineEditor.clip.heldTime', { seconds: (holdFrames / fps).toFixed(1) }),
    action: t(role === 'main' ? 'timelineEditor.clip.shortenRipple' : 'timelineEditor.clip.shorten'),
  } : undefined
  // 停上去：哪一镜、多长；全名；这一段怎么了；波形没读出来时说一声。
  const hint = [
    `${name.shot ? fullClipName({ ...name, title: '' }) : name.title}\u3000${duration}`,
    name.shot && name.title,
    hold && [hold.message, hold.action].join(' · '),
    state.kind !== 'ready' && state.kind !== 'generating' && [state.title, state.detail].filter(Boolean).join('\u3000'),
    state.kind !== 'lost' && !clip.audio?.muted && (sound.wave === 'unreadable' ? t('generationCommon.audio.waveformUnreadable') : sound.wave === 'unknown' && t('generationCommon.audio.waveformUnknown')),
  ].filter(Boolean).join('\n')
  return (
    <ClipHint hint={hint}>
      <ClipBody clip={clip} role={role} played={played} enterFrames={enterFrames} enterFrom={playedFrom} lifted={lifted} fps={fps} name={name} duration={duration} sound={sound} state={state} hold={hold} startLabel={t('timelineEditor.clip.resizeStart')} endLabel={t('timelineEditor.clip.resizeEnd')} />
    </ClipHint>
  )
}

// 播放推进每帧换 timeline 引用 → 父轨道每帧重渲；但 immer 下未变的 clip 引用稳定，
// memo 后未变 clip 跳过重渲（选中/scale/splitMode 仍由组件内细粒度订阅各自触发）。
export default React.memo(TimelineClip)
