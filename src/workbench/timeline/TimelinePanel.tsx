import { useStore } from 'zustand'
import React, { type JSX } from 'react'
import { usePointerSession, useTimelineGestureActive } from './timelineGesture'
import { useTranslation } from 'react-i18next'
import {
  IconArrowBackUp,
  IconArrowForwardUp,
  IconCopy,
  IconTrash,
  IconWand,
  IconMagnet,
  IconZoomOut,
  IconViewportWide,
  IconZoomIn,
  IconScissors,
  IconChevronDown,
} from '@tabler/icons-react'
import { useWorkbenchStore } from '../workbenchStore'
import { WorkbenchIconButton } from '../../design'
import { TooltipProvider } from '../../design/tooltip'
import { cn } from '../../utils/cn'
import { clipSource } from './clipSource'
import { computeTimelineDuration } from './timelineMath'
import TimelineTrack from './TimelineTrack'
import TimelineTextTrack from './TimelineTextTrack'
import { TimelineSecondaryAddRow } from './TimelineSecondaryAddRow'
import { TimelineRuler } from './TimelineRuler'
import { createTimelineViewport, TimelineViewportContext, useHiddenLeft } from './timelineViewport'
import { readTimelineIncoming, type TimelineIncoming } from './timelineDragPayload'
import { trackAccepts, trackForClipType } from './timelineTypes'
import { fitTimelineScale, frameToPixel, pixelToFrame, resolveTimelineRulerEndFrame } from './kernel/timelineGeometry'
import { buildSnapPoints, resolveSnap, pixelThresholdToFrames, snapLabel } from './snapping'
import { notify } from '../../ui/notificationPolicy'
import { reportAdoptionOutcome } from '../adoption/adoptionReceipt'
import { dispatchTimelineShortcut, executeTimelinePanelShortcutAction, registerTimelineHistoryShortcut, isTimelineShortcutsHelpKey } from './timelineShortcuts'
import { shortcutSurfaceMayHandle } from '../shortcutSurface'
import { groupTimelineTransitionFeedbackByTrack } from './timelineVisualFeedback'
import { TimelineContextMenu, type TimelineContextTarget } from './TimelineContextMenu'
import { TimelineShortcutsDialog } from './TimelineShortcutsDialog'
import { openTimelineTransitionPicker } from './openTransitionPicker'
import { ControlGroup } from '../preview/PreviewControlBar'

const WHEEL_ZOOM_FACTOR = 1.24

type TimelinePanelProps = {
  density?: 'compact' | 'full'
  regionLabel: string
  actionLabelPrefix: string
  /** 是否显示文字轨（字幕/标题卡）。仅预览标签传 true；生成画布底部不传。 */
  showTextTrack?: boolean
  /**
   * 传了就在工具条行尾渲染「收起时间轴」钮（生成画布传；预览面的时间轴是
   * react-resizable-panels 的一格，没有折叠态，故不传）。
   * 2026-09-10 之前这个 prop 被接进一个下划线形参从不使用 —— 面板内没有任何收起入口，
   * 只能靠画布底部把手，用户真机反馈「时间轴无法向下缩」。
   */
  onCollapse?: () => void
}

function TimelinePlayheadOverlay({
  scale,
  hoverFrame,
  onBeginScrub,
}: {
  scale: number
  hoverFrame: number | null
  onBeginScrub: (event: React.PointerEvent<HTMLElement>) => void
}): JSX.Element {
  const { t } = useTranslation()
  const playheadFrame = useWorkbenchStore((state) => state.timelinePlayheadFrame)
  const ghostLeft = frameToPixel(hoverFrame ?? 0, scale)
  const left = frameToPixel(playheadFrame, scale)
  // 滚出左边的不画：否则竖线会压在行头上。
  const hidden = useHiddenLeft(left, 1) > 0
  return (
    <>
      {/* hover 幽灵播放头：半透明预告线，点击即落此处（真播放头由下方实线表达） */}
      {hoverFrame != null && hoverFrame !== playheadFrame ? (
        <div
          className="workbench-timeline__ghost-playhead pointer-events-none absolute inset-y-0 left-[var(--workbench-timeline-label-width)] z-[5] w-px bg-workbench-accent opacity-35"
          style={{ transform: `translateX(${ghostLeft}px)` }}
          aria-hidden="true"
        />
      ) : null}
      {/* 播放头：竖线不拦事件；顶部把手可拖 scrub，上下滚时钉在标尺里 */}
      <div
        className={cn('workbench-timeline__playhead pointer-events-none absolute inset-y-0 left-[var(--workbench-timeline-label-width)] z-30 -ml-[0.75px] w-[1.5px] bg-workbench-accent', hidden && 'invisible')}
        style={{ transform: `translateX(${left}px)` }}
        data-timeline-playhead
        aria-hidden="true"
      >
        <button
          type="button"
          className="workbench-timeline__playhead-handle pointer-events-auto sticky top-0 -ml-[4.25px] block h-3 w-2.5 cursor-ew-resize touch-none rounded-b-[5px] rounded-t-[3px] border-0 bg-workbench-accent p-0 after:absolute after:-inset-1 after:content-['']"
          aria-label={t('timelineEditor.dragPlayhead')}
          title={t('timelineEditor.dragPlayhead')}
          onPointerDown={onBeginScrub}
        />
      </div>
    </>
  )
}

const CLIP_TOOL_CLASS =
  'workbench-timeline__tool w-auto min-w-[30px] h-[var(--workbench-control-size)] px-2 inline-grid place-items-center border-0 rounded-[var(--workbench-control-radius)] bg-transparent text-[var(--workbench-muted)] shadow-none cursor-pointer enabled:hover:bg-[var(--workbench-hover)] disabled:text-nomi-ink-30 disabled:opacity-100'

export default function TimelinePanel({ density = 'compact', regionLabel, actionLabelPrefix, showTextTrack = false, onCollapse }: TimelinePanelProps): JSX.Element {
  const { t } = useTranslation()
  const timeline = useWorkbenchStore((state) => state.timeline)
  const selectedClipIds = useWorkbenchStore((state) => state.selectedTimelineClipIds)
  const selectedTextClipId = useWorkbenchStore((state) => state.selectedTextClipId)
  const removeTimelineTextClip = useWorkbenchStore((state) => state.removeTimelineTextClip)
  const snapGuide = useWorkbenchStore((state) => state.timelineSnapGuide)
  const duplicateTimelineClip = useWorkbenchStore((state) => state.duplicateTimelineClip)
  const nudgeTimelineClip = useWorkbenchStore((state) => state.nudgeTimelineClip)
  const removeSelectedTimelineClips = useWorkbenchStore((state) => state.removeSelectedTimelineClips)
  const setTimelineZoom = useWorkbenchStore((state) => state.setTimelineZoom)
  const splitMode = useWorkbenchStore((state) => state.timelineSplitMode)
  const setTimelineSplitMode = useWorkbenchStore((state) => state.setTimelineSplitMode)
  const history = useWorkbenchStore(state => state.timelineHistory.temporal)
  const canUndo = useStore(history, state => state.pastStates.length > 0)
  const undoTimeline = useWorkbenchStore((state) => state.undoTimeline)
  const canRedo = useStore(history, state => state.futureStates.length > 0)
  const redoTimeline = useWorkbenchStore((state) => state.redoTimeline)
  // 单片工具（分割/复制/微调）作用于"最后选中"的 primary
  const primaryClipId = selectedClipIds.length > 0 ? selectedClipIds[selectedClipIds.length - 1] : ''
  const hasSelection = selectedClipIds.length > 0
  const activeStoryboardId = useWorkbenchStore((state) => state.activeStoryboardId)
  // 吸附归 store（见 editingPanelLayoutSlice 里的说明）：两个 TimelinePanel 同时挂载，
  // 局部 state 会让键盘和工具条各翻各的。
  const snapEnabled = useWorkbenchStore((state) => state.timelineSnapEnabled)
  const setSnapEnabled = useWorkbenchStore((state) => state.setTimelineSnapEnabled)
  const [contextMenu, setContextMenu] = React.useState<{ target: TimelineContextTarget; x: number; y: number } | null>(null)
  const [shortcutsOpen, setShortcutsOpen] = React.useState(false)
  const [feedback, setFeedback] = React.useState('')
  const presentFeedback = React.useCallback((message: string) => {
    notify({ identity: `timeline-panel:${density}`, reason: 'editing-action', level: 'inline', type: 'error', message, present: setFeedback })
  }, [density])

  // AI 拼片仍保留在时间轴工具栏；移除空态里的大号「一键拼成初稿」促销条，
  // 避免在用户尚未准备好时抢占工作区。Agent 后续可在对话中按状态给出建议。
  const handleAiArrange = React.useCallback(() => {
    setFeedback('')
    void import('../generationCanvas/agent/sendStoryboardToTimeline').then(({ arrangeStoryboardToTimeline }) => {
      return arrangeStoryboardToTimeline(activeStoryboardId ? { storyboardDesignId: activeStoryboardId } : {}).then((result) => {
        if (result.scopeError) {
          presentFeedback(t('timelineEditor.storyboardScopeRequired'))
          return
        }
        if (result.total === 0) {
          presentFeedback(t('timelineEditor.noShots'))
          return
        }
        reportAdoptionOutcome(result.outcome, {
          level: 'inline', present: setFeedback,
          successMessage: result.sent.length > 0
            ? t('timelineEditor.arranged', { count: result.sent.length })
            : undefined,
        })
      })
    }).catch((error: unknown) => presentFeedback(error instanceof Error ? error.message : t('timelineEditor.adoption.failedRecovered')))
  }, [activeStoryboardId, presentFeedback, t])

  const setTimelinePlayhead = useWorkbenchStore((state) => state.setTimelinePlayhead)
  const splitTimelineClip = useWorkbenchStore((state) => state.splitTimelineClip)
  const durationFrame = computeTimelineDuration(timeline)
  const transitionFeedbackByTrack = React.useMemo(
    () => groupTimelineTransitionFeedbackByTrack(timeline.tracks, timeline.transitions),
    [timeline.tracks, timeline.transitions],
  )
  const rulerPlayheadExtension = useWorkbenchStore((state) => {
    const minEnd = Math.max(Math.max(1, state.timeline.fps) * 10, computeTimelineDuration(state.timeline))
    return state.timelinePlayheadFrame > minEnd ? state.timelinePlayheadFrame : 0
  })
  const rulerEndFrame = React.useMemo(
    () => resolveTimelineRulerEndFrame({
      durationFrame,
      playheadFrame: rulerPlayheadExtension,
      fps: timeline.fps,
    }),
    [durationFrame, rulerPlayheadExtension, timeline.fps],
  )
  const tracksRef = React.useRef<HTMLDivElement | null>(null)
  const panelRef = React.useRef<HTMLElement | null>(null)
  const [tracksViewportWidth, setTracksViewportWidth] = React.useState(0)
  const contentViewportWidth = tracksViewportWidth
  const rulerWidth = Math.max(frameToPixel(rulerEndFrame, timeline.scale), contentViewportWidth)
  const [viewport] = React.useState(createTimelineViewport)
  React.useEffect(() => {
    const element = tracksRef.current
    if (!element) return
    const update = () => {
      const labelWidth = Number.parseFloat(getComputedStyle(element).getPropertyValue('--workbench-timeline-label-width')) || 0
      const width = Math.max(0, element.clientWidth - labelWidth)
      setTracksViewportWidth(width)
      viewport.update(element.scrollLeft, width)
    }
    update()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(update)
    observer.observe(element)
    return () => observer.disconnect()
  }, [viewport])
  // 自动 fit 只在内容时长/视口宽度变化时执行——**不订阅 timeline.scale**。旧版把 scale
  // 放进依赖，用户手动缩放（⌘±/滚轮）改 scale 即重跑本 effect、立即弹回 fittedScale，
  // 手动缩放形同虚设。去掉 scale 依赖后：缩放不被回退；加片/删片/窗口 resize 仍自动 refit。
  // 手势进行中冻结：拖末段会改总时长，比例跟着变就让片段跟不住鼠标（甚至被判回滚）；松手后再适配。
  // 「上次按什么适配」存在 store（与 scale 同处、两个面板共读一份）：只有本面板的时长 / 宽度与它不同才重新适配——否则每次拖播放头、拉把手都会把手动缩放弹回去，切面板宽度变了则会重新适配。
  const gestureActive = useTimelineGestureActive()
  const fitTimelineToViewport = useWorkbenchStore((state) => state.fitTimelineToViewport)
  React.useEffect(() => {
    if (!gestureActive) fitTimelineToViewport(durationFrame, contentViewportWidth)
  }, [contentViewportWidth, durationFrame, fitTimelineToViewport, gestureActive])
  React.useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      // 预览(full)与生成(compact)两个 TimelinePanel 因 keep-alive 同时挂载，各注册一个 window keydown。
      // 不去重会双触发（⌘Z 撤销两步、方向键 playhead 走两帧、Delete 删两次）。本处理的每条分支都会
      // preventDefault，故第二个监听器见 defaultPrevented 即跳过 → 单一真相、零重复（不动 keep-alive 架构）。
      dispatchTimelineShortcut(event, {
        hasSelection,
        hasPrimaryClip: Boolean(primaryClipId),
        hasSelectedTextClip: Boolean(selectedTextClipId),
        splitMode,
      }, (action) => executeTimelinePanelShortcutAction(action, {
        primaryClipId,
        selectedTextClipId,
        scale: timeline.scale,
        fitScale: fitTimelineScale(durationFrame, contentViewportWidth),
        playheadFrame: useWorkbenchStore.getState().timelinePlayheadFrame,
        tracks: timeline.tracks,
        setTimelineSplitMode,
        setTimelinePlayhead,
        removeTimelineTextClip,
        removeSelectedTimelineClips,
        splitTimelineClip,
        duplicateTimelineClip,
        nudgeTimelineClip,
        toggleSnap: () => setSnapEnabled((enabled) => !enabled),
        setTimelineZoom,
        removeTimelineClips: useWorkbenchStore.getState().removeTimelineClips,
      }), panelRef.current)
    }
    const unregisterHistory = registerTimelineHistoryShortcut(() => panelRef.current, undoTimeline, redoTimeline)
    window.addEventListener('keydown', onKeyDown)
    return () => { unregisterHistory(); window.removeEventListener('keydown', onKeyDown) }
  }, [
    duplicateTimelineClip,
    undoTimeline,
    redoTimeline,
    hasSelection,
    nudgeTimelineClip,
    primaryClipId,
    removeSelectedTimelineClips,
    removeTimelineTextClip,
    selectedTextClipId,
    setTimelineSplitMode,
    setTimelinePlayhead,
    splitMode,
    splitTimelineClip,
    setSnapEnabled,
    setTimelineZoom,
    contentViewportWidth,
    durationFrame,
    timeline.scale,
    timeline.tracks,
  ])

  const rulerContentRef = React.useRef<HTMLDivElement | null>(null)
  // hover 幽灵播放头：预告点击落点的半透明竖线。拖动中（buttons>0）与剪刀模式下隐藏（后者有 clip 级切点线）。
  const [hoverFrame, setHoverFrame] = React.useState<number | null>(null)
  // 正拖进来的素材：收得下它的那一行亮起来；那一行本来没有东西、没画出来的，这时也画出来。
  const [incoming, setIncoming] = React.useState<TimelineIncoming | null>(null)
  const landingTrack = incoming ? trackForClipType(timeline, incoming.kind) : undefined

  const frameFromClientX = React.useCallback((clientX: number): number => {
    const rect = rulerContentRef.current?.getBoundingClientRect()
    if (!rect) return 0
    return Math.max(0, pixelToFrame(clientX - rect.left, useWorkbenchStore.getState().timeline.scale))
  }, [])

  // 可拖 playhead scrub：拖把手或在标尺上按下都能 scrub；吸附到片段边/起点；Shift 关吸附。
  const startSession = usePointerSession()
  const beginScrub = React.useCallback((event: React.PointerEvent<HTMLElement>) => {
    event.preventDefault()
    event.stopPropagation()

    const applyAt = (clientX: number, shiftKey: boolean) => {
      const store = useWorkbenchStore.getState()
      let frame = frameFromClientX(clientX)
      if (!shiftKey && snapEnabled) {
        const points = buildSnapPoints(store.timeline)
        const snap = resolveSnap(frame, points, pixelThresholdToFrames(store.timeline.scale))
        if (snap) {
          frame = snap.frame
          store.setTimelineSnapGuide({ frame: snap.frame, label: snapLabel(snap.point) })
        } else {
          store.setTimelineSnapGuide(null)
        }
      } else {
        store.setTimelineSnapGuide(null)
      }
      store.setTimelinePlayhead(frame)
    }

    applyAt(event.clientX, event.shiftKey)
    startSession({
      event,
      onMove: (moveEvent) => applyAt(moveEvent.clientX, moveEvent.shiftKey),
      // 松手与被系统打断（触控手势 / alt-tab / 失焦）都清掉吸附线；播放头停在最后一个位置，本就是非破坏性的。
      onEnd: () => useWorkbenchStore.getState().setTimelineSnapGuide(null),
    })
  }, [frameFromClientX, snapEnabled, startSession])

  React.useEffect(() => {
    const onHelp = (event: KeyboardEvent) => {
      if (!shortcutSurfaceMayHandle(panelRef.current)) return
      // 与上面的 dispatchTimelineShortcut 同款去重：预览/生成两个 TimelinePanel 因 keep-alive 同时挂载、各注册一个 window keydown。
      // 面只负责打开：帮助框是模态，开着时这里收不到键，再按 `?` 和 Esc 的关闭都归帮助框自己。
      // Escape 幂等（各关各的菜单，执行两次无副作用），不参与去重，否则第二面板的菜单就关不掉了。
      if (isTimelineShortcutsHelpKey(event)) {
        if (event.defaultPrevented) return
        event.preventDefault()
        setShortcutsOpen(true)
      }
      if (event.key === 'Escape') setContextMenu(null)
    }
    window.addEventListener('keydown', onHelp)
    return () => window.removeEventListener('keydown', onHelp)
  }, [])

  const handleContextMenu = React.useCallback((event: React.MouseEvent<HTMLElement>) => {
    event.preventDefault()
    setFeedback('')
    const element = event.target as HTMLElement
    const clip = element.closest<HTMLElement>('[data-clip-id]')
    const text = element.closest<HTMLElement>('[data-text-clip-id]')
    const transition = element.closest<HTMLElement>('[data-timeline-transition]')
    const track = element.closest<HTMLElement>('[data-track-id]')
    const target: TimelineContextTarget | null = clip && track
      ? { kind: 'clip', clipId: clip.dataset.clipId ?? '', trackId: track.dataset.trackId ?? '' }
      : text
        ? { kind: 'text', textClipId: text.dataset.textClipId ?? '' }
        : transition
          ? { kind: 'transition', fromClipId: transition.dataset.transitionFrom ?? '', toClipId: transition.dataset.transitionTo ?? '' }
          : track
            ? { kind: 'track', trackId: track.dataset.trackId ?? '' }
            : null
    if (target) setContextMenu({ target, x: event.clientX, y: event.clientY })
  }, [])
  const handleRegenerate = React.useCallback((clipId: string) => {
    const clip = useWorkbenchStore.getState().timeline.tracks.flatMap((track) => track.clips).find((item) => item.id === clipId)
    const source = clip ? clipSource(clip) : null
    if (source?.kind !== 'canvas-node') return
    void import('../generationCanvas/runner/generationRunController').then(({ regenerateNodeInPlace }) => regenerateNodeInPlace(source.nodeId, { initiator: 'user' }))
  }, [])
  const handleChangeTransition = React.useCallback((fromClipId: string, toClipId: string) => {
    openTimelineTransitionPicker(fromClipId, toClipId)
  }, [])

  const showAudioChip = timeline.tracks.every((track) => track.type !== 'audio' || track.clips.length === 0)
  const showTextChip = showTextTrack

  return (
    <TimelineViewportContext.Provider value={viewport}>
    <TooltipProvider delayDuration={250} disableHoverableContent>
    <section
      ref={panelRef}
      data-shortcut-surface="timeline"
      onFocusCapture={() => useWorkbenchStore.getState().timelineHistory.activate()}
      onPointerDownCapture={() => useWorkbenchStore.getState().timelineHistory.activate()}
      className={cn(
        'workbench-timeline',
        'relative min-w-0 min-h-0 h-full grid grid-rows-[auto_minmax(0,1fr)]',
        'bg-[var(--workbench-surface-solid)] border-t border-nomi-line-soft',
        'shadow-[0_-1px_0_var(--workbench-bevel)] overflow-hidden',
        density === 'full' ? 'px-[18px] pt-[10px] pb-5' : 'px-4 pt-3 pb-4',
      )}
      data-density={density}
      aria-label={regionLabel}
      style={{ '--workbench-timeline-content-width': `${rulerWidth}px` } as React.CSSProperties}
    >
      {/*
        工具条是**独立头部行**，不是浮层。2026-09-10 真机反馈「右上角的功能栏和下面有遮挡」：
        原写法 `absolute top right z-[8]`，标尺与首轨从没给它留过行，面板一窄就压在内容上。
        近邻做法同形：OpenCut `apps/web/src/timeline/components/timeline-toolbar.tsx:71-72`
        也是「可横向滚动的容器 + 一行 flex」，由 `index.tsx:439` 当兄弟节点排在轨道区之上。
        簇内不换行（ControlGroup 自带 flex-none），整行放不下时横向滚动。
      */}
      {/*
        行尾那一槽（帮助 + 收起）**钉住**，只有三簇工具在滚。
        2026-09-13 真机反馈「不小心点了下面的时间轴收不回去了」：收起钮自 09-10 起就在，
        但它排在十几颗同款 icon 钮之后、住在这条 `overflow-x-auto` 里——面板一窄它第一个
        被滚出视口，用户能看见的就只有「收不回去」。属「说坏了其实是找不到」那一族
        （docs/lessons/group-says-broken-usually-means-undiscoverable.md）。
        修在这一层而不是「把行做宽」：滚动是三簇工具的正当行为，**面板级动作不该跟着滚**。
      */}
      <div className={cn(
        'workbench-timeline__controls-row',
        'flex min-w-0 items-stretch gap-2',
      )}>
      <div className={cn(
        'workbench-timeline__controls',
        'flex min-w-0 flex-1 items-center gap-2 pt-2 pb-2',
        'overflow-x-auto overflow-y-hidden',
        '[scrollbar-width:none] [&::-webkit-scrollbar]:hidden',
      )} role="toolbar" aria-label={t('timelineEditor.toolbarLabel')} data-timeline-toolbar-row="true">
        <div className="workbench-timeline__clip-tools flex-none">
        <ControlGroup label={t('timelineEditor.toolbar.thisSegment')} tone="clip" disabled={!hasSelection} disabledReason={t('timelineEditor.clipToolsHint')}>
          <WorkbenchIconButton className={CLIP_TOOL_CLASS} label={t('timelineEditor.context.split')} title={t('timelineEditor.context.splitShortcut')} icon={<IconScissors size={14} />} disabled={!primaryClipId} onClick={() => primaryClipId && splitTimelineClip(primaryClipId, useWorkbenchStore.getState().timelinePlayheadFrame)} />
          <WorkbenchIconButton className={CLIP_TOOL_CLASS} label={t('timelineEditor.context.duplicate')} title={t('timelineEditor.context.duplicateShortcut')} icon={<IconCopy size={14} />} disabled={!primaryClipId} onClick={() => duplicateTimelineClip(primaryClipId)} />
          <WorkbenchIconButton className={CLIP_TOOL_CLASS} label={t('timelineEditor.context.delete')} title={t('timelineEditor.context.deleteShortcut')} icon={<IconTrash size={14} />} disabled={!hasSelection} onClick={() => removeSelectedTimelineClips()} />
        </ControlGroup>
        </div>
        <ControlGroup label={t('timelineEditor.toolbar.wholeFilm')}>
          <WorkbenchIconButton className={CLIP_TOOL_CLASS} label={t('timelineEditor.aiArrange')} title={t('timelineEditor.aiArrangeShortcut')} icon={<IconWand size={14} />} onClick={handleAiArrange} />
          <WorkbenchIconButton className={CLIP_TOOL_CLASS} label={t('timelineEditor.undo')} title={t('timelineEditor.undoShortcut')} icon={<IconArrowBackUp size={14} />} disabled={!canUndo} onClick={() => undoTimeline()} />
          <WorkbenchIconButton className={CLIP_TOOL_CLASS} label={t('timelineEditor.redo')} title={t('timelineEditor.redoShortcut')} icon={<IconArrowForwardUp size={14} />} disabled={!canRedo} onClick={() => redoTimeline()} />
        </ControlGroup>
        <ControlGroup label={t('timelineEditor.toolbar.view')}>
          <WorkbenchIconButton className={cn(CLIP_TOOL_CLASS, snapEnabled && 'bg-[var(--workbench-accent-soft)] text-[var(--workbench-accent)]')} label={t('timelineEditor.snapToggle')} title={t('timelineEditor.snapShortcut')} icon={<IconMagnet size={14} />} onClick={() => setSnapEnabled((value) => !value)} />
          <WorkbenchIconButton className={CLIP_TOOL_CLASS} label={t('timelineEditor.zoomOut', { prefix: actionLabelPrefix })} title={t('timelineEditor.zoomOutShortcut')} icon={<IconZoomOut size={14} />} onClick={() => setTimelineZoom(timeline.scale / 1.25)} />
          <WorkbenchIconButton className={CLIP_TOOL_CLASS} label={t('timelineEditor.resetZoom')} title={t('timelineEditor.fitShortcut')} icon={<IconViewportWide size={14} />} onClick={() => setTimelineZoom(fitTimelineScale(durationFrame, contentViewportWidth))} />
          <WorkbenchIconButton className={CLIP_TOOL_CLASS} label={t('timelineEditor.zoomIn', { prefix: actionLabelPrefix })} title={t('timelineEditor.zoomInShortcut')} icon={<IconZoomIn size={14} />} onClick={() => setTimelineZoom(timeline.scale * 1.25)} />
          <span className="min-w-8 text-center text-micro tabular-nums opacity-60">{Math.round(timeline.scale * 100)}%</span>
        </ControlGroup>
      </div>
      <div className={cn(
        'workbench-timeline__controls-tail',
        'flex flex-none items-center gap-1 pt-2 pb-2 pl-2',
        'border-l border-[var(--nomi-line-soft)]',
      )} data-timeline-toolbar-tail="true">
        <button type="button" className="grid h-7 w-7 flex-none place-items-center rounded-[var(--nomi-radius-sm)] text-micro text-[var(--workbench-muted)] hover:bg-[var(--workbench-hover)]" aria-label={t('timelineEditor.shortcuts.open')} title={t('timelineEditor.shortcuts.open')} onClick={() => setShortcutsOpen(true)}>?</button>
        {/* 面板内的收起入口。只有真有折叠态的宿主才传 onCollapse，所以预览面不会长出
            一个按了没反应的钮。09-13 之前它是**无文字的 chevron**，排在一排同款 icon 钮
            之后——截图里它就在那儿、用户仍然报「收不回去」（公认图形≠这一颗在说什么）。
            所以补上现役动作词「收起」：一颗带文字的动作钮，不再是一个像「更多」的尖角。 */}
        {onCollapse ? (
          <button
            type="button"
            className={cn(
              'inline-flex h-7 flex-none items-center gap-1 rounded-[var(--nomi-radius-sm)] px-2',
              'border-0 bg-transparent cursor-pointer font-inherit text-micro',
              'text-[var(--workbench-muted)] transition-colors',
              'hover:bg-[var(--workbench-hover)] hover:text-[var(--workbench-ink)]',
            )}
            data-timeline-collapse="true"
            aria-label={t('timelineEditor.collapsePanel')}
            title={t('timelineEditor.collapsePanel')}
            onClick={onCollapse}
          >
            <IconChevronDown size={16} aria-hidden="true" />
            <span>{t('timelineEditor.collapse')}</span>
          </button>
        ) : null}
      </div>
      </div>
      <div
        className={cn(
          'workbench-timeline__tracks',
          'relative min-w-0 min-h-0 block bg-transparent',
          // 不给这层加 padding：轨道区高度归零（面板缩到只剩头部行）时，padding 会让它的
          // padding-box 仍有几层像素，标尺就从下边缘露出半行被切掉的刻度字。
          // 底部留白由外层 section 的 pb 负责，不必在滚动容器里再留一次。
          'overflow-x-auto overflow-y-auto',
          'scrollbar-thin scrollbar-color-transparent',
          'hover:scrollbar-color-[color-mix(in_srgb,var(--nomi-ink)_22%,transparent)]',
        )}
        ref={tracksRef}
        onContextMenu={handleContextMenu}
        /*
         * 点轨道区空白处取消选中 —— 全站唯一一条「回到整片属性」的路。
         * 在这之前，一旦选中过任何片段，属性面板就永远停在那一段上：画幅、导出分辨率、
         * 配乐音量（合同 §2.3 的整片态）再也回不去了，除非把片段删掉或重开项目。
         * 这是所有 NLE 的通用手势，不需要额外的「取消选中」按钮。
         */
        onPointerDown={(event) => {
          const target = event.target as HTMLElement
          if (target.closest('[data-clip-id], [data-text-clip-id], [data-timeline-transition], button, [role="menuitem"], [role="dialog"], .workbench-timeline__ruler-content')) return
          useWorkbenchStore.getState().setTimelineSelection([])
          useWorkbenchStore.getState().selectTimelineTextClip('')
        }}
        onWheel={(e) => {
          if (!e.ctrlKey && !e.metaKey) return
          e.preventDefault()
          const factor = e.deltaY < 0 ? WHEEL_ZOOM_FACTOR : 1 / WHEEL_ZOOM_FACTOR
          setTimelineZoom(timeline.scale * factor)
        }}
        onPointerMove={(e) => {
          if (e.buttons !== 0 || splitMode || (e.target as HTMLElement).closest('[data-track-head], .workbench-timeline__ruler-spacer')) {
            setHoverFrame(null)
            return
          }
          setHoverFrame(frameFromClientX(e.clientX))
        }}
        onPointerLeave={() => setHoverFrame(null)}
        onScroll={(e) => viewport.update(e.currentTarget.scrollLeft, contentViewportWidth)}
        onDragEnter={(e) => {
          const next = readTimelineIncoming(e.dataTransfer.types)
          setIncoming((current) => (current?.kind === next?.kind && current?.seconds === next?.seconds ? current : next))
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as globalThis.Node | null)) setIncoming(null)
        }}
        onDrop={() => setIncoming(null)}
      >
        {/* 内容层和最宽的一行一样宽、至少和看得见的一样高：播放头和吸附线一直画到底，标尺和行头钉得住。 */}
        <div className="relative min-h-full w-max min-w-full">
          <TimelineRuler contentRef={rulerContentRef} width={rulerWidth} fps={timeline.fps} scale={timeline.scale} onBeginScrub={beginScrub} />
          {/* 吸附辅助线（虚线 + 标签），仅拖动中临时出现 */}
          {snapGuide ? (
            <div
              className="workbench-timeline__snap-guide pointer-events-none absolute inset-y-0 left-[var(--workbench-timeline-label-width)] z-[25] w-0"
              style={{ transform: `translateX(${frameToPixel(snapGuide.frame, timeline.scale)}px)` }}
              aria-hidden="true"
            >
              <div className="absolute inset-y-0 left-0 w-px -translate-x-1/2 bg-[repeating-linear-gradient(var(--nomi-snap)_0_4px,transparent_4px_8px)]" />
              <span className="sticky top-0 ml-1 block w-max rounded-nomi-sm bg-nomi-ink px-2 py-[3px] text-caption leading-[18px] text-nomi-paper">{snapGuide.label}</span>
            </div>
          ) : null}
          <TimelinePlayheadOverlay scale={timeline.scale} hoverFrame={hoverFrame} onBeginScrub={beginScrub} />
          {/* 所有行自成一层。不然播放头每动一下，浏览器都要把每一段的名字、画面、波形和别处的层重新比一遍，48 段的片主线程要多忙一倍。
              写 will-change 也能成层，但会另起一套叠放次序，裁剪提示就被标尺盖住了。 */}
          <div className="pt-1 [backface-visibility:hidden]">
            {/* 轨道列表里有几条就画几行，次序照列表；空的那条不占位置。 */}
            {timeline.tracks.filter((track) => track.clips.length > 0 || track === landingTrack).map((track) => (
              <TimelineTrack
                key={track.id}
                track={track}
                transitionFeedback={transitionFeedbackByTrack.get(track.id)}
                incoming={incoming && trackAccepts(track, incoming.kind) ? incoming : null}
              />
            ))}
            {showTextTrack ? <TimelineTextTrack /> : null}
            {showAudioChip || showTextChip ? <TimelineSecondaryAddRow showAudio={showAudioChip} showText={showTextChip} /> : null}
          </div>
        </div>
        {feedback ? <p role="status" data-timeline-action-feedback className="py-1 text-caption text-workbench-danger">{feedback}</p> : null}
        {contextMenu ? <TimelineContextMenu target={contextMenu.target} x={contextMenu.x} y={contextMenu.y} onClose={() => setContextMenu(null)} onRegenerate={handleRegenerate} onChangeTransition={handleChangeTransition} onArrange={handleAiArrange} onFeedback={presentFeedback} /> : null}
        <TimelineShortcutsDialog opened={shortcutsOpen} onClose={() => setShortcutsOpen(false)} />
      </div>
    </section>
    </TooltipProvider>
    </TimelineViewportContext.Provider>
  )
}
