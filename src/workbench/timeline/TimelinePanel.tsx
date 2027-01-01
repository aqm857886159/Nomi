import { assetPlacementFailureText } from './addAssetToTimeline'
import React, { type JSX } from 'react'
import { usePointerSession, useTimelineGestureActive } from './timelineGesture'
import { useTranslation } from 'react-i18next'
import { useWorkbenchStore } from '../workbenchStore'
import { isLookingBack, refusedWhileLookingBack, shownTimeline } from './timelineCommit'
import { TooltipProvider } from '../../design/tooltip'
import { cn } from '../../utils/cn'
import { EditingImportContext, isEditingFileDrag } from '../assets/assetEditingImport'
import type { AssetKind } from '../assets/assetTypes'
import { ASSET_KIND_FILTER_VALUES } from '../assets/assetLibraryPanelFilters'
import { clipSource } from './clipSource'
import { useTimelineFilePicker } from './useTimelineFilePicker'
import { clampTimelinePlayhead, computeTimelineDuration } from './timelineMath'
import { dropReading } from './timelineTimecode'
import { captionsRidingWith } from './kernel/timelineFollow'
import TimelineTrack from './TimelineTrack'
import TimelineTextTrack from './TimelineTextTrack'
import { TimelineEmpty } from './TimelineEmpty'
import { TimelineRuler } from './TimelineRuler'
import { createTimelineViewport, TimelineViewportContext, useHiddenLeft, visibleLanes } from './timelineViewport'
import { readTimelineIncoming } from './timelineDragPayload'
import { photosWanted, swapPhotos } from '../onboarding/firstFilmPhotoSwap'
import { createEditingFileLanding, incomingFileKind } from './editingFileLanding'
import { carryOverTimeline, dropDataOnTimeline, dropOnTimeline, leaveTimeline } from './timelineDropIn'
import { landedIn, landingOn, rowsOnScreen, timelineOnScreen } from './timelineLanding'
import { TimelineNewRow } from './TimelineNewRow'
import type { TimelineTrack as TimelineTrackData } from './timelineTypes'
import { frameToPixel, pixelToFrame, primaryClipIdOf, resolveTimelineRulerEndFrame } from './kernel/timelineGeometry'
import { buildSnapPoints, resolveSnap, pixelThresholdToFrames, snapLabel } from './snapping'
import { notify } from '../../ui/notificationPolicy'
import { reportAdoptionOutcome } from '../adoption/adoptionReceipt'
import { dispatchTimelineShortcut, executeTimelinePanelShortcutAction, registerTimelineClipboard, registerTimelineHistoryShortcut, isTimelineShortcutsHelpKey, type TimelineShortcutAction } from './timelineShortcuts'
import { shortcutSurfaceMayHandle } from '../shortcutSurface'
import { createDragSnapSwitch } from './snapping/dragSnapSwitch'
import { useTimelineViewport } from './useTimelineViewport'
import { useTimelineMarquee } from './useTimelineMarquee'
import { groupTimelineTransitionFeedbackByTrack } from './timelineVisualFeedback'
import { TimelineContextMenu, type TimelineContextTarget } from './TimelineContextMenu'
import { TimelineShortcutsDialog } from './TimelineShortcutsDialog'
import { TimelineToolbar } from './TimelineToolbar'
import { openTimelineTransitionPicker } from './openTransitionPicker'
import { useWatchTimelineFiles } from './timelineFiles'
import { arrangedMessage } from './arrangeableShots'
import { isShortcutTextTarget } from '../../design/textEntry'

type TimelinePanelProps = {
  density?: 'compact' | 'full'
  regionLabel: string
  /** 是否显示文字轨（字幕/标题卡）。仅预览标签传 true；生成画布底部不传。 */
  showTextTrack?: boolean
  /**
   * 传了工具条最右边才有「收起时间轴」（生成画布传；预览面的时间轴是
   * react-resizable-panels 的一格，没有折叠态，故不传）。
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

export default function TimelinePanel({ density = 'compact', regionLabel, showTextTrack = false, onCollapse }: TimelinePanelProps): JSX.Element {
  const { t } = useTranslation()
  useWatchTimelineFiles()
  const timeline = useWorkbenchStore(shownTimeline)
  const selectedClipIds = useWorkbenchStore((state) => state.selectedTimelineClipIds)
  const snapGuide = useWorkbenchStore((state) => state.timelineSnapGuide)
  const splitMode = useWorkbenchStore((state) => state.timelineSplitMode)
  // 单片工具（分割/复制/微调）作用于"最后选中"的 primary
  const primaryClipId = primaryClipIdOf(selectedClipIds, timeline.tracks)
  // 看留过的那一版时选不了东西，要选中才管用的键照样接：按下去说一句先回到这一版，不能没反应。
  const lookingBack = useWorkbenchStore(isLookingBack)
  const hasSelection = selectedClipIds.length > 0 || lookingBack
  const [contextMenu, setContextMenu] = React.useState<{ target: TimelineContextTarget; x: number; y: number } | null>(null)
  const [shortcutsOpen, setShortcutsOpen] = React.useState(false)
  const openShortcuts = React.useCallback(() => setShortcutsOpen(true), [])
  const [feedback, setFeedback] = React.useState('')
  const presentFeedback = React.useCallback((message: string) => {
    notify({ identity: `timeline-panel:${density}`, reason: 'editing-action', level: 'inline', type: 'error', message, present: setFeedback })
  }, [density])

  /** 把已经出片、还没排上的镜头按镜号接在后面：工具条「更多」、空轨右键都走这里。 */
  const handleArrange = React.useCallback(() => {
    setFeedback('')
    const { activeStoryboardId, activeCategoryId } = useWorkbenchStore.getState()
    void import('../generationCanvas/agent/sendStoryboardToTimeline').then(({ arrangeStoryboardToTimeline }) => {
      return arrangeStoryboardToTimeline({
        ...(activeStoryboardId ? { storyboardDesignId: activeStoryboardId } : {}),
        categoryId: activeCategoryId,
      }).then((result) => {
        // 没有可排的时候这一项点不了；点得了却一个都没排上，是那几镜的文件读不出来。
        if (result.outcome.status === 'nothing_to_adopt') {
          presentFeedback(t('timelineEditor.adoption.failedRecovered'))
          return
        }
        reportAdoptionOutcome(result.outcome, {
          level: 'inline', present: setFeedback,
          successMessage: result.sent.length > 0 ? arrangedMessage(result.sent.length) : undefined,
        })
      })
    }).catch((error: unknown) => presentFeedback(assetPlacementFailureText(error)))
  }, [presentFeedback, t])

  /** 配乐和别的素材都从最左边那一列的「素材」里点进来；在生成页点，就先去剪辑页。 */
  const openAssets = React.useCallback((kinds: readonly AssetKind[] = ASSET_KIND_FILTER_VALUES) => {
    const { askTimelineAssets, setWorkspaceMode } = useWorkbenchStore.getState()
    setWorkspaceMode('preview')
    askTimelineAssets(kinds)
  }, [])
  const openMusic = React.useCallback(() => openAssets(['audio']), [openAssets])

  const durationFrame = React.useMemo(() => computeTimelineDuration(timeline), [timeline])
  const transitionFeedbackByTrack = React.useMemo(
    () => groupTimelineTransitionFeedbackByTrack(timeline.tracks, timeline.transitions),
    [timeline.tracks, timeline.transitions],
  )
  const tracksRef = React.useRef<HTMLDivElement | null>(null)
  const panelRef = React.useRef<HTMLElement | null>(null)
  const rulerContentRef = React.useRef<HTMLDivElement | null>(null)
  const zoomAtPlayhead = useTimelineViewport(tracksRef, rulerContentRef, panelRef, density === 'full')
  const [contentViewportWidth, setContentViewportWidth] = React.useState(0)
  const [viewport] = React.useState(createTimelineViewport)
  React.useLayoutEffect(() => { // 首批媒体请求在微任务里取名额，先把实际视口交给它们。
    const element = tracksRef.current
    if (!element) return
    const update = () => {
      const lanes = visibleLanes(element), width = lanes.right - lanes.left
      setContentViewportWidth(width)
      viewport.update(element.scrollLeft, width)
    }
    update()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(update)
    observer.observe(element)
    return () => observer.disconnect()
  }, [viewport])
  // 没亲手缩放过：片子长得看不全、或面板宽一变，就重新看全片。缩放过就不动（规矩在 store 的 fitTimelineToViewport）。
  // 依赖里不放 timeline.scale。拖着的时候不动，松手那一下也不动：比例一变，刚放下的那一段就从手底下跑开。
  const gestureActive = useTimelineGestureActive()
  const lit = useWorkbenchStore((state) => state.timelineLanding)
  const landing = landingOn(timeline, lit)
  const dragging = gestureActive || landing !== null
  const settledWidth = React.useRef<number | null>(null)
  const fitTimelineToViewport = useWorkbenchStore((state) => state.fitTimelineToViewport)
  React.useEffect(() => {
    if (dragging) { settledWidth.current = contentViewportWidth; return }
    const justReleased = settledWidth.current === contentViewportWidth
    settledWidth.current = null
    if (!justReleased) fitTimelineToViewport(durationFrame, contentViewportWidth)
  }, [contentViewportWidth, dragging, durationFrame, fitTimelineToViewport])
  /** 键盘和工具条按钮共用的执行口；不点名哪一段就作用在选中的那段。按下那一刻才去读时间轴，不为它订阅。 */
  const runAction = React.useCallback((action: TimelineShortcutAction, clipId?: string) => {
    executeTimelinePanelShortcutAction(action, {
      clipId,
      fit: () => fitTimelineToViewport(durationFrame, contentViewportWidth, true),
      zoom: zoomAtPlayhead,
      toggleSnap: () => useWorkbenchStore.getState().setTimelineSnapEnabled((enabled) => !enabled),
      showsCaptions: showTextTrack,
    })
  }, [contentViewportWidth, durationFrame, fitTimelineToViewport, showTextTrack, zoomAtPlayhead])
  React.useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      // 预览(full)与生成(compact)两个 TimelinePanel 因 keep-alive 同时挂载，各注册一个 window keydown。
      // 不去重会双触发（⌘Z 撤销两步、方向键 playhead 走两帧、Delete 删两次）。本处理的每条分支都会
      // preventDefault，故第二个监听器见 defaultPrevented 即跳过 → 单一真相、零重复（不动 keep-alive 架构）。
      dispatchTimelineShortcut(event, {
        hasSelection,
        hasPrimaryClip: Boolean(primaryClipId) || lookingBack,
        splitMode,
        hasPlayer: density === 'full',
      }, runAction, panelRef.current)
    }
    const { undoTimeline, redoTimeline } = useWorkbenchStore.getState()
    const byHand = (travel: () => void) => () => { if (!refusedWhileLookingBack(useWorkbenchStore.getState())) travel() }
    const unregisterHistory = registerTimelineHistoryShortcut(() => panelRef.current, byHand(undoTimeline), byHand(redoTimeline))
    const unregisterClipboard = registerTimelineClipboard(() => panelRef.current)
    window.addEventListener('keydown', onKeyDown)
    return () => { unregisterClipboard(); unregisterHistory(); window.removeEventListener('keydown', onKeyDown) }
  }, [density, hasSelection, lookingBack, primaryClipId, runAction, splitMode])

  // hover 幽灵播放头：预告点击落点的半透明竖线。拖动中（buttons>0）与剪刀模式下隐藏（后者有 clip 级切点线）。
  const [hoverFrame, setHoverFrame] = React.useState<number | null>(null)
  // 手里拎着一段去别的行、或者从外面拿来一份：画着哪几行见 rowsOnScreen，里面的东西照松手以后的样子。
  const pressed = landing?.before ?? timeline
  const shown = timelineOnScreen(timeline, landing)
  const landed = landing ? landedIn(pressed, shown, landing.clipId) : null
  const rulerWidth = Math.max(frameToPixel(resolveTimelineRulerEndFrame({ durationFrame: computeTimelineDuration(shown), fps: timeline.fps }), timeline.scale), contentViewportWidth)
  const nowIn = (track: TimelineTrackData) => landing ? shown.tracks.find((item) => item.id === track.id) ?? { ...track, clips: [] } : track
  const heldFrom = landing ? pressed.tracks.flatMap((track) => track.clips).find((clip) => clip.id === (landing.fromId ?? landing.clipId)) : undefined
  const heldIn = (track: TimelineTrackData) => {
    if (!landing || !landed || landed.trackId === track.id) return null
    const inHand = landed.clips.flatMap((clip) => {
      const copy = Boolean(landing.fromId) && clip === landed.clip, from = copy ? heldFrom : track.clips.find(({ id }) => id === clip.id)
      return from && track.clips.includes(from) ? [{ clip: copy ? { ...clip, id: from.id } : clip, from, copy }] : []
    })
    return inHand.length > 0 ? inHand : null
  }
  const note = landing && landed ? dropReading(t, timeline.fps, { start: landed.clip.startFrame, copy: Boolean(landing.fromId), ...(heldFrom ? { moved: landed.clip.startFrame - heldFrom.startFrame, captions: captionsRidingWith(shown, landed.clips.map((clip) => clip.id)) } : {}) }).join('\u3000') : undefined

  const frameFromClientX = React.useCallback((clientX: number): number => {
    const rect = rulerContentRef.current?.getBoundingClientRect()
    if (!rect) return 0
    return Math.max(0, pixelToFrame(clientX - rect.left, shownTimeline(useWorkbenchStore.getState()).scale))
  }, [])

  // 空处点一下：播放头过去。剪刀模式下不动，这时点是为了切。
  const contentRef = React.useRef<HTMLDivElement | null>(null)
  const marquee = useTimelineMarquee(contentRef, React.useCallback(({ clientX, onLane }) => {
    const store = useWorkbenchStore.getState()
    if (onLane && !store.timelineSplitMode) store.setTimelinePlayhead(frameFromClientX(clientX))
  }, [frameFromClientX]))

  // 可拖 playhead scrub：拖把手或在标尺上按下都能 scrub；吸附到片段边/起点，跟着磁铁开关走。
  const startSession = usePointerSession()
  const beginScrub = React.useCallback((event: React.PointerEvent<HTMLElement>) => {
    event.preventDefault()
    event.stopPropagation()

    const snaps = createDragSnapSwitch(event)
    const applyAt = (clientX: number, snapping: boolean) => {
      const store = useWorkbenchStore.getState()
      let frame = frameFromClientX(clientX)
      if (snapping) {
        const shown = shownTimeline(store)
        const snap = resolveSnap(frame, buildSnapPoints(shown), pixelThresholdToFrames(shown.scale))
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

    applyAt(event.clientX, snaps(event))
    startSession({
      event,
      onMove: (moveEvent) => applyAt(moveEvent.clientX, snaps(moveEvent)),
      // 松手与被系统打断（触控手势 / alt-tab / 失焦）都清掉吸附线；播放头停在最后一个位置，本就是非破坏性的。
      onEnd: () => useWorkbenchStore.getState().setTimelineSnapGuide(null),
    })
  }, [frameFromClientX, startSession])

  React.useEffect(() => {
    const onHelp = (event: KeyboardEvent) => {
      if (!shortcutSurfaceMayHandle(panelRef.current)) return
      // 与上面的 dispatchTimelineShortcut 同款去重：预览/生成两个 TimelinePanel 因 keep-alive 同时挂载、各注册一个 window keydown。
      // 面只负责打开：帮助框是模态，开着时这里收不到键，再按 `?` 和 Esc 的关闭都归帮助框自己。
      // Escape 幂等（各关各的菜单，执行两次无副作用），不参与去重，否则第二面板的菜单就关不掉了。
      if (isTimelineShortcutsHelpKey(event) && !isShortcutTextTarget(event.target)) {
        if (event.defaultPrevented) return
        event.preventDefault()
        setShortcutsOpen(true)
      }
      if (event.key === 'Escape') {
        setContextMenu(null)
        leaveTimeline()
      }
    }
    window.addEventListener('keydown', onHelp)
    return () => window.removeEventListener('keydown', onHelp)
  }, [])

  const handleContextMenu = React.useCallback((event: React.MouseEvent<HTMLElement>) => {
    event.preventDefault()
    if (refusedWhileLookingBack(useWorkbenchStore.getState())) return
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
            ? { kind: 'track', trackId: track.dataset.trackId ?? '', frame: frameFromClientX(event.clientX) }
            : null
    if (target) setContextMenu({ target, x: event.clientX, y: event.clientY })
  }, [frameFromClientX])
  const filePicker = useTimelineFilePicker(presentFeedback)
  const handleRegenerate = React.useCallback((clipId: string) => {
    const clip = shownTimeline(useWorkbenchStore.getState()).tracks.flatMap((track) => track.clips).find((item) => item.id === clipId)
    const source = clip ? clipSource(clip) : null
    if (source?.kind !== 'canvas-node') return
    void import('../generationCanvas/runner/generationRunController').then(({ regenerateNodeInPlace }) => regenerateNodeInPlace(source.nodeId, { initiator: 'user' }))
  }, [])

  /** 拖着文件、素材或镜头到了时间轴上面：亮出会落在哪。不是能放进来的就不接；看留过的那一版时哪一行都不收。 */
  const batch = React.useContext(EditingImportContext)
  const handleCarry = (event: React.DragEvent<HTMLElement>) => {
    const data = event.dataTransfer
    // 随包片子等着换画面时，拖照片进来就是换掉原来那三段，不预告落在哪一格。
    const dragTypes = event.type === 'drop'
      ? Array.from(data.files ?? [], (file) => file.type)
      : Array.from(data.items ?? [], (item) => item.type)
    if (density === 'full' && isEditingFileDrag(data) && photosWanted(dragTypes)) {
      event.preventDefault()
      event.stopPropagation()
      leaveTimeline()
      if (event.type === 'drop') swapPhotos(Array.from(data.files ?? []), setFeedback)
      else data.dropEffect = 'copy'
      return
    }
    const files = density === 'full' && isEditingFileDrag(data) ? batch : null
    const carried = files ? { kind: incomingFileKind(data) } : readTimelineIncoming(data.types)
    if (!carried) return
    event.preventDefault()
    if (files) event.stopPropagation()
    const store = useWorkbenchStore.getState()
    if ((event.type === 'dragenter' ? isLookingBack(store) : refusedWhileLookingBack(store)) || files?.value.busy) {
      data.dropEffect = 'none'
      return leaveTimeline()
    }
    data.dropEffect = 'copy'
    const drop = carryOverTimeline(event.currentTarget, event, carried)
    if (event.type !== 'drop') return
    if (files) {
      dropOnTimeline(files.drop(data, project => createEditingFileLanding(project, drop)))
    } else {
      dropDataOnTimeline(data, drop, setFeedback, (error) => presentFeedback(assetPlacementFailureText(error)))
    }
  }
  React.useEffect(() => {
    window.addEventListener('blur', leaveTimeline)
    window.addEventListener('dragend', leaveTimeline)
    return () => {
      window.removeEventListener('blur', leaveTimeline)
      window.removeEventListener('dragend', leaveTimeline)
      leaveTimeline()
    }
  }, [])

  return (
    <TimelineViewportContext.Provider value={viewport}>
    <TooltipProvider delayDuration={250} disableHoverableContent>
    <section
      ref={panelRef}
      data-shortcut-surface="timeline"
      tabIndex={-1}
      onFocusCapture={() => useWorkbenchStore.getState().timelineHistory.activate()}
      onPointerDownCapture={(event) => {
        setFeedback('')
        useWorkbenchStore.getState().timelineHistory.activate()
        // 片段和把手会吃掉默认的取焦点，光标就留在聊天输入框里，接着按 ⌘Z 退的是打的字。
        const { activeElement } = document
        if (isShortcutTextTarget(activeElement) && !event.currentTarget.contains(activeElement)
          && event.currentTarget.contains(event.target as Node)) event.currentTarget.focus({ preventScroll: true })
      }}
      className={cn(
        'workbench-timeline',
        'relative min-w-0 min-h-0 h-full grid grid-rows-[auto_minmax(0,1fr)] outline-none',
        'bg-[var(--workbench-surface-solid)] border-t border-nomi-line-soft',
        'shadow-[0_-1px_0_var(--workbench-bevel)] overflow-hidden pb-2',
      )}
      data-density={density}
      aria-label={regionLabel}
      style={{ '--workbench-timeline-content-width': `${rulerWidth}px` } as React.CSSProperties}
    >
      {filePicker.input}
      <TimelineToolbar
        run={runAction}
        viewportWidth={contentViewportWidth}
        onRegenerate={handleRegenerate}
        onArrange={handleArrange}
        onAddMusic={density === 'compact' ? openMusic : undefined}
        onOpenShortcuts={openShortcuts}
        onCollapse={onCollapse}
      />
      <div
        className={cn(
          'workbench-timeline__tracks',
          'relative min-w-0 min-h-0 block bg-transparent',
          // 不给这层加 padding：轨道区高度归零（面板缩到只剩头部行）时，padding 会让它的
          // padding-box 仍有几层像素，标尺就从下边缘露出半行被切掉的刻度字。
          // 底部留白由外层 section 的 pb 负责，不必在滚动容器里再留一次。
          'overflow-x-auto overflow-y-auto',
          // 轨道高度按全局 6px 滚动条预留。两项都设为 auto，避免 Chromium 用系统 thin 覆盖它、裁掉末行。
          '[scrollbar-width:auto] [scrollbar-color:auto]',
        )}
        ref={tracksRef}
        onContextMenu={handleContextMenu}
        /*
         * 点轨道区空白处取消选中，拉开就是框选 —— 点一下是全站唯一一条「回到整片属性」的路。
         * 在这之前，一旦选中过任何片段，属性面板就永远停在那一段上：画幅、导出分辨率、
         * 配乐音量（合同 §2.3 的整片态）再也回不去了，除非把片段删掉或重开项目。
         * 这是所有 NLE 的通用手势，不需要额外的「取消选中」按钮。
         */
        onPointerDown={marquee.press}
        onPointerMove={(e) => {
          if (e.buttons !== 0 || splitMode || (e.target as HTMLElement).closest('[data-track-head], .workbench-timeline__ruler-spacer')) {
            setHoverFrame(null)
            return
          }
          setHoverFrame(clampTimelinePlayhead(timeline, frameFromClientX(e.clientX)))
        }}
        onPointerLeave={() => setHoverFrame(null)}
        onScroll={(e) => viewport.update(e.currentTarget.scrollLeft, contentViewportWidth)}
        onDragEnter={handleCarry}
        onDragOver={handleCarry}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as globalThis.Node | null)) leaveTimeline()
        }}
        onDrop={handleCarry}
      >
        {/* 内容层和最宽的一行一样宽、至少和看得见的一样高：播放头和吸附线一直画到底，标尺和行头钉得住。
            上下只算行的高：手里拎着的那一段伸到下沿外面，不能把这里撑高，不然会往上滚一截，松手又弹回来。 */}
        <div ref={contentRef} className="relative flex min-h-full w-max min-w-full flex-col overflow-y-clip" data-timeline-content>
          {/* 框选的框：在片段上面、在行头和标尺下面。 */}
          {marquee.box ? <div className="workbench-timeline__marquee pointer-events-none absolute z-[9] rounded-nomi-sm border border-nomi-ink-60 bg-nomi-ink/10" style={marquee.box} aria-hidden="true" /> : null}
          <TimelineRuler contentRef={rulerContentRef} width={rulerWidth} fps={timeline.fps} scale={timeline.scale} onBeginScrub={beginScrub} onAdd={openAssets} />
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
          <TimelinePlayheadOverlay scale={timeline.scale} hoverFrame={durationFrame > 0 ? hoverFrame : null} onBeginScrub={beginScrub} />
          {/* 所有行自成一层。不然播放头每动一下，浏览器都要把每一段的名字、画面、波形和别处的层重新比一遍，48 段的片主线程要多忙一倍。
              写 will-change 也能成层，但会另起一套叠放次序，裁剪提示就被标尺盖住了。 */}
          <div className="flex flex-1 flex-col gap-0.5 pt-1 [backface-visibility:hidden]">
            {/* 字幕在最上面，和预览里字压在画面上一个次序；下面轨道列表里有几条就画几行。空的那条不占位置。 */}
            {showTextTrack ? <TimelineTextTrack /> : null}
            {rowsOnScreen(timeline, landing).map((shownRow, index) => {
              if (shownRow.role === 'room') return <TimelineNewRow key={`${shownRow.edge}-${index}`} edge={shownRow.edge} landed={landed?.outermost && landed.edge === shownRow.edge ? landed : null} width={rulerWidth} note={note} />
              const { track, role, layer } = shownRow
              // 插在两行中间：线画在上面那一行的下沿。盖在上面的，上面那行就是它自己要让开的那一行；别的，是它里面那一行。
              const upper = landed && { over: landed.layer, under: landed.layer + 1, sound: landed.layer - 1 }[landed.edge]
              const between = landed?.opens && !landed.outermost && role !== 'backdrop' && landed.kind === (role === 'sound' ? 'sound' : 'picture') && layer === upper
              return (
                <div key={track.id} className="relative">
                  <TimelineTrack
                    track={nowIn(track)}
                    role={role}
                    layer={layer}
                    held={heldIn(track)}
                    landing={landed?.trackId === track.id && !(heldFrom && track.clips.includes(heldFrom)) ? { clips: landed.clips, heldId: landed.clip.id, note: landing?.after && note } : null}
                    waiting={track.clips.length === 0}
                    carrying={dragging}
                    transitionFeedback={transitionFeedbackByTrack.get(track.id)}
                    onFeedback={setFeedback}
                  />
                  {between ? <TimelineNewRow between edge={landed.edge} landed={landed} width={rulerWidth} note={note} /> : null}
                </div>
              )
            })}
            {/* 拎着东西进来就让位：这时只亮能落的那一行。 */}
            {durationFrame === 0 && !landing ? <TimelineEmpty onCanvas={Boolean(onCollapse)} onArrange={handleArrange} viewportWidth={contentViewportWidth} /> : null}
          </div>
        </div>
        {contextMenu ? <TimelineContextMenu target={contextMenu.target} x={contextMenu.x} y={contextMenu.y} onClose={() => setContextMenu(null)} onRegenerate={handleRegenerate} onChooseFile={choice => { setFeedback(''); filePicker.open(choice) }} onChangeTransition={openTimelineTransitionPicker} onArrange={handleArrange} onAddAssets={openAssets} onFeedback={presentFeedback} /> : null}
        <TimelineShortcutsDialog opened={shortcutsOpen} onClose={() => setShortcutsOpen(false)} />
      </div>
      {/* 面板贴着内容高，再排一行就在下沿外面；浮在底下才一定看得见，也不把别的行顶走。 */}
      {feedback ? <p role="status" data-timeline-action-feedback className="pointer-events-none absolute bottom-3 left-1/2 z-[30] w-max max-w-[calc(100%-24px)] -translate-x-1/2 rounded-nomi-sm bg-nomi-ink px-2 py-[3px] text-caption leading-[18px] text-nomi-paper">{feedback}</p> : null}
    </section>
    </TooltipProvider>
    </TimelineViewportContext.Provider>
  )
}
