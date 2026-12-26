import { filmFrame } from '../../../electron/shared/filmFrameColors'
import { describeSurfaceFailure } from '../observability/classifyError'
import { SurfaceFailure } from '../observability/ErrorDetailsDisclosure'
import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { cn } from '../../utils/cn'
import { useFloatingOutsideDismiss } from '../../design'
import { useTimelineEditSession } from '../timeline/timelineGesture'
import { selectCompositionQuality, selectCompositionResolution } from '../timeline/composition'
import { useWorkbenchStore } from '../workbenchStore'
import { RELEASES_OUTSIDE_FOCUS_ATTRIBUTE } from '../shortcutSurface'
import type { TimelineClip, TimelineState } from '../timeline/timelineTypes'
import { computeTimelineDuration, isTimelineBlank, resolveActiveClipsAtFrame, resolveActiveTextClipsAtFrame, toFiniteNonNegativeInteger } from '../timeline/timelineMath'
import { timelineTimecodePrecise } from '../timeline/timelineTimecode'
import { resolveTextBox, resolveOverlayTransform } from '../timeline/textLayout'
import { resolveClipFraming } from '../timeline/clipFraming'
import { framingOfTarget, resolveFramingTarget } from '../timeline/framingTarget'
import { PreviewControlBar } from './PreviewControlBar'
import { framingToMediaStyle, hasNonIdentityFramingTransform, mediaFitClass, framingOffsetFromDrag } from './previewMediaFraming'
import { fitPreviewStageSize } from './previewStageLayout'
import OverlaySelectionBox from './OverlaySelectionBox'
import type { PreviewAspectRatio } from '../workbenchTypes'
import { findClipByType as findClip } from '../player/timelinePlayback'
import { PreviewAudioHost } from './PreviewMediaHost'
import { usePreviewBgmPlayback } from './usePreviewBgmPlayback'
import { resumePreviewAudioOutput } from './previewAudioOutput'
import { PREVIEW_RATIOS } from './previewAspectRatios'
import { exportFailureStands, exportTimelineToMp4, isExportCancelledError, readExportFailure, type ExportFailure, type ExportTimelineToMp4Options } from '../export/exportApi'
import { markChecklistStep } from '../onboarding/onboardingState'
import { reportPreviewExportFailure, reportPreviewExportSuccess } from './previewExportFeedback'
import { isProjectOpen, withProjectAction } from '../project/projectCanvasReadSurface'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import { selectStableCanvasNodes } from '../generationCanvas/store/canvasNodeProjection'
import { useMissingFiles } from '../timeline/timelineFiles'
import { usePlayableTimeline } from '../timeline/timelinePlaybackUrl'
import { useClipState } from '../timeline/useClipState'
import { PlayheadNotice } from './PlayheadNotice'
import type { PreviewVideoMediaClockBridge } from './previewMediaSync'
import { toggleTimelinePlayback } from '../timeline/useTimelinePlaybackClock'
import { PreviewVideoStage } from './PreviewVideoStage'
import { createPreviewVideoStagePlanner } from './previewVideoStagePlan'
import { findTimelineTransitionForClipType, resolveTimelineTransitionsAtFrame } from '../timeline/timelineTransition'
import { TimelineTransitionLayer } from './TimelineTransitionLayer'
import { isClickOnOwnSurface } from '../../design/ownSurfaceClick'
import {
  PREVIEW_EXPORT_EVENT,
  PREVIEW_EXPORT_IDLE,
  PREVIEW_FULLSCREEN_EVENT,
  PREVIEW_TEXT_EDIT_EVENT,
  canExportPreviewTimeline,
  getPreviewExportState,
  isPreviewExportBusy,
  previewExportStageKey,
  publishPreviewExportState,
  registerPreviewExportCancelHandler,
  usePreviewExportState,
} from './previewExportRequest'

type PreviewAudioTrackProps = {
  clip: TimelineClip
  playing: boolean
  playheadFrame: number
  fps: number
  seekEpoch: number
  volume: number
  muted: boolean
}

function PreviewAudioTrack({ clip, playing, playheadFrame, fps, seekEpoch, volume, muted }: PreviewAudioTrackProps): JSX.Element | null {
  const { audioRef, audioUrl } = usePreviewBgmPlayback(clip, { playing, playheadFrame, fps, seekEpoch })
  if (!audioUrl) return null
  return (
    <PreviewAudioHost
      ref={audioRef}
      stageRole="visible"
      clip={clip}
      playing={playing}
      playheadFrame={playheadFrame}
      volume={volume}
      muted={muted}
      src={audioUrl}
      preload="auto"
      className="hidden"
      aria-hidden="true"
    />
  )
}

type TimelinePreviewProps = {
  aspectRatio: PreviewAspectRatio
  fps: number
  playheadFrame: number
  timeline: TimelineState
  seekEpoch?: number
  mediaClockRef?: React.MutableRefObject<PreviewVideoMediaClockBridge>
}

export default function TimelinePreview({
  aspectRatio,
  fps,
  playheadFrame,
  timeline,
  seekEpoch = 0,
  mediaClockRef,
}: TimelinePreviewProps): JSX.Element {
  const { t } = useTranslation()
  const playerRef = React.useRef<HTMLDivElement | null>(null)
  const stageRef = React.useRef<HTMLDivElement | null>(null)
  const startEditSession = useTimelineEditSession()
  const [stageSize, setStageSize] = React.useState<{ width: number; height: number } | null>(null)
  // 导出阶段/进度的真相源在事件桥模块里（顶栏那颗按钮也读它），本组件不再私存一份（P1）。
  const { status: exportStatus, progress: exportProgress } = usePreviewExportState()
  // 说的是哪份时间轴导不出来：再点导出、或内容改了就收掉。网好了不收，创作者可能还没看见。
  const [exportError, setExportError] = React.useState<{ projectId: string; message: string; failure: ExportFailure } | null>(null)
  const [editingTextId, setEditingTextId] = React.useState('')
  const [editingDraft, setEditingDraft] = React.useState('')
  const [textMenuOpen, setTextMenuOpen] = React.useState(false)
  const textMenuRef = React.useRef<HTMLDivElement | null>(null)
  const [textSnapGuides, setTextSnapGuides] = React.useState<{ x: number | null; y: number | null }>({ x: null, y: null })
  // P2 播放器手感：音量/静音（clip 本就带音频，之前播放器读不到）+ 全屏（看成片整体）。
  const [volume, setVolume] = React.useState(1)
  const [muted, setMuted] = React.useState(false)
  const onVolumeChange = React.useCallback((next: number) => {
    setVolume(next)
    setMuted(next === 0)
  }, [])
  const [isFullscreen, setIsFullscreen] = React.useState(false)
  const addTimelineTextClip = useWorkbenchStore((state) => state.addTimelineTextClip)
  const updateTimelineTextClip = useWorkbenchStore((state) => state.updateTimelineTextClip)
  const updateTimelineTextClipTransform = useWorkbenchStore((state) => state.updateTimelineTextClipTransform)
  const selectTimelineClip = useWorkbenchStore((state) => state.selectTimelineClip)
  const exportResolution = useWorkbenchStore(selectCompositionResolution)
  const exportQuality = useWorkbenchStore(selectCompositionQuality)
  const setTimelineClipFraming = useWorkbenchStore((state) => state.setTimelineClipFraming)
  const selectedClipIds = useWorkbenchStore((state) => state.selectedTimelineClipIds)
  const setTimelineSelection = useWorkbenchStore((state) => state.setTimelineSelection)
  const playing = useWorkbenchStore((state) => state.timelinePlaying)
  const setTimelinePlaying = useWorkbenchStore((state) => state.setTimelinePlaying)
  const setTimelinePlayhead = useWorkbenchStore((state) => state.setTimelinePlayhead)
  // 导出要的节点（位置稳定投影：画布拖动期间成片预览不再被连坐重渲，suspect #1）。
  const generationNodes = useGenerationCanvasStore(selectStableCanvasNodes)
  const playable = usePlayableTimeline(timeline)
  const activeClips = React.useMemo(() => resolveActiveClipsAtFrame(playable, playheadFrame), [playable, playheadFrame])
  const imageClip = findClip(activeClips, 'image')
  const activeAudioSlots = React.useMemo(
    () => {
      const targetFrame = toFiniteNonNegativeInteger(playheadFrame, 0)
      return playable.tracks
        .filter((track) => track.type === 'audio')
        .flatMap((track) => track.clips
          .filter((clip) => clip.url && clip.startFrame <= targetFrame && targetFrame < clip.endFrame)
          .map((clip, index) => ({ key: index === 0 ? track.id : `${track.id}:${index}`, clip })))
    },
    [playable.tracks, playheadFrame],
  )
  const activeTransitions = React.useMemo(
    () => playable.transitions?.length ? resolveTimelineTransitionsAtFrame(playable, playheadFrame) : [],
    [playheadFrame, playable],
  )
  const imageTransition = findTimelineTransitionForClipType(activeTransitions, 'image')
  const videoTransition = findTimelineTransitionForClipType(activeTransitions, 'video')
  const missingFiles = useMissingFiles()
  const planVideoStage = React.useMemo(() => createPreviewVideoStagePlanner(playable, missingFiles), [playable, missingFiles])
  const videoPlan = planVideoStage(playheadFrame, videoTransition, playing)
  const videoClip = videoPlan.activeVideoSlot?.clip
  const activeRatio = PREVIEW_RATIOS.find((ratio) => ratio.value === aspectRatio) || PREVIEW_RATIOS[0]
  const imageUrl = useClipState(imageClip).url
  const hasMedia = Boolean(videoPlan.activeVideoSlot?.url || imageUrl)
  // 取景 per-clip（P0-5）。2026-08-03 根治「作用域跟播放头漂移」：
  //   · 渲染 → 仍按播放头取 activeClips，每个媒体用自己的 framing（下面 imageFraming/videoFraming 不变）
  //   · 编辑 → 只认用户**选中**的那一个媒体片段（resolveFramingTarget，纯函数+不变量测试钉死）
  // 原先编辑目标也从播放头推，导致播放头一动作用对象就换人、且空隙时静默失效。
  // 三家成熟剪辑器（FCP / Firefly / OpenCut）片段属性一律跟选中走，播放头只管渲染。
  const framingTarget = resolveFramingTarget(timeline, selectedClipIds)
  const framingClipId = framingTarget?.clipId ?? ''
  const framing = framingOfTarget(framingTarget)
  const imageFraming = resolveClipFraming(imageClip ?? undefined)
  const videoFraming = resolveClipFraming(videoClip ?? undefined)
  // 舞台上此刻看得见的那个媒体片段——拖拽取景以它为准（拖你看见的那张，不是选中的那张）。
  const visibleMediaClip = videoClip ?? imageClip
  const visibleFraming = videoClip ? videoFraming : imageFraming
  const isEmpty = isTimelineBlank(timeline)
  const totalFrames = computeTimelineDuration(timeline)
  const totalTime = timelineTimecodePrecise(totalFrames, timeline.fps)
  const exportBusy = isPreviewExportBusy(exportStatus)
  const exportPercent = Math.round(exportProgress * 100)
  const exportStageKey = previewExportStageKey(exportStatus)
  const exportStageLabel = exportStageKey ? t(exportStageKey) : ''
  const stopPlayback = React.useCallback(() => setTimelinePlaying(false), [setTimelinePlaying])
  const resumePlayback = React.useCallback(() => setTimelinePlaying(true), [setTimelinePlaying])

  // 全屏态跟随：用 fullscreenchange 同步图标，避免 document.fullscreenElement 在渲染期不反应。
  React.useEffect(() => {
    const onChange = () => setIsFullscreen(document.fullscreenElement === stageRef.current)
    document.addEventListener('fullscreenchange', onChange)
    return () => document.removeEventListener('fullscreenchange', onChange)
  }, [])

  const stepFrame = React.useCallback((delta: number) => {
    void resumePreviewAudioOutput()
    const baseFrame = useWorkbenchStore.getState().timelinePlayheadFrame
    setTimelinePlayhead(Math.max(0, Math.min(totalFrames, baseFrame + delta)))
  }, [setTimelinePlayhead, totalFrames])

  const toggleFullscreen = React.useCallback(() => {
    const el = stageRef.current
    if (!el) return
    if (document.fullscreenElement) void document.exitFullscreen()
    else void el.requestFullscreen?.()
  }, [])

  React.useEffect(() => {
    window.addEventListener(PREVIEW_FULLSCREEN_EVENT, toggleFullscreen)
    return () => window.removeEventListener(PREVIEW_FULLSCREEN_EVENT, toggleFullscreen)
  }, [toggleFullscreen])

  React.useLayoutEffect(() => {
    const target = playerRef.current
    if (!target || typeof window === 'undefined') return

    const measure = () => {
      const rect = target.getBoundingClientRect()
      const style = window.getComputedStyle(target)
      const paddingX = Number.parseFloat(style.paddingLeft || '0') + Number.parseFloat(style.paddingRight || '0')
      const paddingY = Number.parseFloat(style.paddingTop || '0') + Number.parseFloat(style.paddingBottom || '0')
      const next = fitPreviewStageSize({
        containerWidth: rect.width - paddingX,
        containerHeight: rect.height - paddingY,
        ratioWidth: activeRatio.width,
        ratioHeight: activeRatio.height,
      })
      setStageSize((prev) => {
        if (prev && prev.width === next.width && prev.height === next.height) return prev
        return next.width > 0 && next.height > 0 ? next : null
      })
    }

    measure()
    if (typeof ResizeObserver !== 'undefined') {
      const observer = new ResizeObserver(measure)
      observer.observe(target)
      return () => observer.disconnect()
    }
    window.addEventListener('resize', measure)
    return () => window.removeEventListener('resize', measure)
  }, [activeRatio.height, activeRatio.width])

  const addText = React.useCallback((style: 'caption' | 'title') => {
    const baseFrame = useWorkbenchStore.getState().timelinePlayheadFrame
    const id = addTimelineTextClip(style, baseFrame)
    setEditingTextId(id)
    setEditingDraft('')
    setTextMenuOpen(false)
  }, [addTimelineTextClip])

  // 文字预设菜单：点外部关闭
  useFloatingOutsideDismiss({
    open: textMenuOpen,
    floating: textMenuRef,
    isInside: () => !textMenuRef.current,
    onDismiss: () => setTextMenuOpen(false),
  })

  const beginEditText = React.useCallback((id: string, text: string) => {
    selectTimelineClip(id)
    setEditingTextId(id)
    setEditingDraft(text)
  }, [selectTimelineClip])

  React.useEffect(() => {
    const onEditText = (event: Event) => {
      const store = useWorkbenchStore.getState()
      const clip = store.timeline.textClips.find((item) => item.id === (event as CustomEvent<string>).detail)
      if (!clip) return
      // 右键点名时播放头可能在别处：先带过去，画面里才有这条字幕可打字。
      store.setTimelinePlaying(false)
      if (!resolveActiveTextClipsAtFrame(store.timeline, store.timelinePlayheadFrame).includes(clip)) store.setTimelinePlayhead(clip.startFrame)
      beginEditText(clip.id, clip.text)
    }
    window.addEventListener(PREVIEW_TEXT_EDIT_EVENT, onEditText)
    return () => window.removeEventListener(PREVIEW_TEXT_EDIT_EVENT, onEditText)
  }, [beginEditText])

  const commitEditText = React.useCallback((id: string) => {
    const text = editingDraft.trim()
    if (text) updateTimelineTextClip(id, text)
    setEditingTextId('')
  }, [editingDraft, updateTimelineTextClip])

  const activeExportAbortRef = React.useRef<AbortController | null>(null)
  const handleExport = React.useCallback(async () => {
    if (exportBusy || activeExportAbortRef.current || !canExportPreviewTimeline(timeline)) return
    // 导出是后台作业：点下去那一刻签发原项目，mp4 与失败提示都归它，之后切项目不改归属。
    const projectId = withProjectAction((project) => project.binding.projectId) ?? ''
    const controller = new AbortController()
    activeExportAbortRef.current = controller
    setExportError(null)
    const unregisterCancel = registerPreviewExportCancelHandler(() => {
      if (controller.signal.aborted) return
      const current = getPreviewExportState()
      if (isPreviewExportBusy(current.status)) {
        publishPreviewExportState({ ...current, cancelling: true })
      }
      controller.abort()
    })
    try {
      publishPreviewExportState({ status: 'preparing', progress: 0, cancelling: false })
      const result = await exportTimelineToMp4({
        timeline,
        aspectRatio,
        projectId,
        resolution: exportResolution,
        quality: exportQuality,
        generationNodes,
        signal: controller.signal,
        onProgress: (progress: Parameters<NonNullable<ExportTimelineToMp4Options['onProgress']>>[0]) => {
          if (controller.signal.aborted || activeExportAbortRef.current !== controller) return
          publishPreviewExportState({ status: progress.status, progress: progress.ratio, cancelling: false })
        },
      })
      // 上手清单第 4 步「导出成片」打勾（导出 fire-and-forget 无持久历史，靠这里标记）。
      markChecklistStep('exported')
      reportPreviewExportSuccess({
        projectId,
        relativePath: result.relativePath,
        selfCheck: result.selfCheck,
        actionLabel: t('timelinePreview.showExportedFile'),
      })
      if (activeExportAbortRef.current === controller) {
        publishPreviewExportState(PREVIEW_EXPORT_IDLE)
      }
    } catch (error) {
      if (activeExportAbortRef.current === controller) {
        publishPreviewExportState(PREVIEW_EXPORT_IDLE)
      }
      if (controller.signal.aborted || isExportCancelledError(error)) {
        return
      }
      // 已经写好哪一段、为什么、去哪改的，原样给创作者看；归类会把它吃成「生成失败」。
      // 途中切去了别的项目：store 里是别的片子，这一部没人动过。
      const failure = readExportFailure(error, timeline, isProjectOpen(projectId) ? useWorkbenchStore.getState().timeline : undefined)
      const message = failure.sentence ?? (error instanceof Error ? error.message : t('timelinePreview.exportFailed'))
      reportPreviewExportFailure({ projectId, message: failure.sentence ?? describeSurfaceFailure(message).reason, actionLabel: t('taskCenter.title'), hostConnected: Boolean(playerRef.current?.isConnected), present: () => setExportError({ projectId, message, failure }) })
    } finally {
      unregisterCancel()
      if (activeExportAbortRef.current === controller) {
        activeExportAbortRef.current = null
      }
    }
  }, [aspectRatio, exportBusy, exportQuality, exportResolution, generationNodes, timeline, t])

  React.useEffect(() => {
    const onExportRequest = () => { void handleExport() }
    window.addEventListener(PREVIEW_EXPORT_EVENT, onExportRequest)
    return () => window.removeEventListener(PREVIEW_EXPORT_EVENT, onExportRequest)
  }, [handleExport])

  // 预览页的唯一导出入口是应用顶栏右上那颗「导出 MP4」（合同 §2.2）；事件桥让 transport 与导出实现解耦。

  const beginDrag = React.useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    // 拖的是「舞台上看得见的那一段」，不是「当前选中的那一段」——否则会出现
    // 「拖你看见的画面、却改了另一段」。同时把它选中：编辑目标、时间轴高亮、控件读数三者从此指向同一段
    // （DaVinci 的 selection-follows-playhead 也是这么同步真实选中的，不是偷偷改一个隐藏目标）。
    const clipId = visibleMediaClip?.id ?? ''
    if (!clipId) return
    if (!isClickOnOwnSurface(event)) return
    event.preventDefault()
    if (clipId !== framingClipId) setTimelineSelection([clipId])
    const drag = {
      clipId,
      startX: event.clientX,
      startY: event.clientY,
      // 拖动起点时的取景偏移（归一化分数），拖动据此 + 像素位移 / stage 尺寸算新偏移
      originOffsetX: visibleFraming.offsetX,
      originOffsetY: visibleFraming.offsetY,
    }
    startEditSession({
      event,
      onMove: (move) => {
        if (!stageSize) return
        const next = framingOffsetFromDrag(drag, { x: move.clientX - drag.startX, y: move.clientY - drag.startY }, stageSize)
        setTimelineClipFraming(drag.clipId, next)
      },
    })
  }, [visibleMediaClip, visibleFraming.offsetX, visibleFraming.offsetY, framingClipId, setTimelineSelection, startEditSession, stageSize, setTimelineClipFraming])

  const imageStyle = framingToMediaStyle(imageFraming, stageSize)
  const hasImageTransform = hasNonIdentityFramingTransform(imageFraming)
  const imageFitClass = mediaFitClass(imageFraming)

  // 文字叠加层（字幕/标题卡）：当前帧 active 的文字 clip，按 stage 像素几何摆放。
  const activeTextClips = resolveActiveTextClipsAtFrame(timeline, playheadFrame)
  const visibleExportError = exportError && isProjectOpen(exportError.projectId) && exportFailureStands(exportError.failure, timeline) ? exportError : null
  return (
    <section className={cn(
      'workbench-preview-player',
      // h-full 是这条的关键：没有它 section 只有内容高，transport 会紧贴画面浮在列**顶部**
      // （合同 §2.2 要求它贴时间轴上沿）。padding 只给舞台区，transport 才能真正压到列底边。
      'relative h-full w-full min-w-0 min-h-0 flex flex-col bg-[var(--nomi-ink-05)]',
    )} aria-label={t('timelinePreview.player')}>
      {/* 按实际折行给失败清单留高。只有画面和控制条之外的空间用尽，正文才滚动。 */}
      {visibleExportError ? (
        <div
          role="status"
          data-preview-export-error
          className={cn('px-3 py-2 text-caption text-nomi-danger', visibleExportError.failure.sentence && 'flex min-h-0 flex-col')}
        >
          {visibleExportError.failure.sentence ? (
            <p className="m-0 overflow-y-auto whitespace-pre-line [overflow-wrap:anywhere]">{visibleExportError.message}</p>
          ) : (
            <SurfaceFailure raw={visibleExportError.message} title={() => t('timelinePreview.exportFailed')} />
          )}
        </div>
      ) : null}
      {/* 测量区：stage 居中于此（控制条之上的可用高度），控制条作为下方独立一行不再压住画面。 */}
      <div ref={playerRef} className={cn(
        'workbench-preview-player__stage-area min-w-0 flex-1 w-full grid place-items-center',
        visibleExportError?.failure.sentence ? 'min-h-32 px-6 py-3' : 'min-h-0 p-6',
      )}>
      <div
        ref={stageRef}
        className={cn(
          'workbench-preview-player__stage',
          'relative max-w-full max-h-full grid place-items-center overflow-hidden',
          'rounded-[var(--nomi-radius-lg)] border border-[var(--workbench-border)]',
          'shadow-workbench-md',
          'cursor-default touch-none',
          hasMedia && 'cursor-grab active:cursor-grabbing',
        )}
        {...{ [RELEASES_OUTSIDE_FOCUS_ATTRIBUTE]: true }}
        data-aspect-ratio={activeRatio.value}
        data-fit-mode={framing.fit}
        data-has-media={hasMedia ? 'true' : 'false'}
        style={{
          backgroundColor: isEmpty ? 'var(--nomi-paper)' : filmFrame.background,
          aspectRatio: activeRatio.css,
          ...(stageSize ? { width: `${stageSize.width}px`, height: `${stageSize.height}px` } : null),
        }}
        onPointerDown={beginDrag}
      >
        <div className={cn(
          'workbench-preview-player__canvas',
          'absolute inset-0 grid place-items-center pointer-events-none',
          isEmpty && 'bg-nomi-ink-05/40',
        )} aria-hidden={hasMedia ? 'true' : 'false'}>
          {!hasMedia ? <PlayheadNotice clip={videoClip ?? imageClip} empty={isEmpty} /> : null}
        </div>
        {imageClip && imageUrl && !imageTransition ? (
          <img className={cn(
            'workbench-preview-player__image',
            'absolute inset-0 z-[1] w-full h-full bg-transparent select-none',
            hasImageTransform && 'will-change-transform',
            imageFitClass,
          )} src={imageUrl} alt={imageClip.label || ''} style={imageStyle} />
        ) : null}
        {imageTransition ? (
          <TimelineTransitionLayer
            resolved={imageTransition}
            playing={playing}
            playheadFrame={playheadFrame}
            fps={fps}
            seekEpoch={seekEpoch}
            stageSize={stageSize}
            zIndex={1}
          />
        ) : null}
        <PreviewVideoStage
          plan={videoPlan}
          fps={fps}
          seekEpoch={seekEpoch}
          mediaClockRef={mediaClockRef}
          stageSize={stageSize}
          volume={volume}
          muted={muted}
          onPlaybackStop={stopPlayback}
          onPlaybackResume={resumePlayback}
          renderPlaybackFailure={raw => <SurfaceFailure surface="playback" raw={raw} />}
        />
        {activeAudioSlots.map(({ key, clip }) => (
          <PreviewAudioTrack
            key={key}
            clip={clip}
            playing={playing}
            playheadFrame={playheadFrame}
            fps={fps}
            seekEpoch={seekEpoch}
            volume={volume}
            muted={muted}
          />
        ))}
        {/* 文字叠加层（字幕/标题卡）：z 在媒体之上；容器不拦事件，仅文本框可点选/编辑。 */}
        {stageSize && activeTextClips.length > 0 ? (
          <div className="workbench-preview-player__text-layer absolute inset-0 z-[3] pointer-events-none" aria-hidden="false">
            {/* 中线吸附引导线（拖动中临时） */}
            {textSnapGuides.x !== null ? (
              <div className="absolute top-0 bottom-0 w-px bg-[var(--nomi-accent)] opacity-70 pointer-events-none" style={{ left: `${textSnapGuides.x * stageSize.width}px` }} aria-hidden="true" />
            ) : null}
            {textSnapGuides.y !== null ? (
              <div className="absolute left-0 right-0 h-px bg-[var(--nomi-accent)] opacity-70 pointer-events-none" style={{ top: `${textSnapGuides.y * stageSize.height}px` }} aria-hidden="true" />
            ) : null}
            {activeTextClips.map((clip) => {
              const box = resolveTextBox(clip, stageSize.width, stageSize.height)
              const transform = resolveOverlayTransform(clip)
              const editing = editingTextId === clip.id
              const selected = selectedClipIds.includes(clip.id)
              const contentStyle: React.CSSProperties = {
                maxWidth: `${box.maxWidthPx}px`,
                fontSize: `${box.fontSizePx}px`,
                fontFamily: box.fontFamily,
                fontWeight: box.fontWeight,
                lineHeight: String(box.lineHeight),
                textAlign: 'center',
                color: filmFrame.text,
                padding: box.hasBackdrop ? '0.32em 0.7em' : 0,
                background: box.hasBackdrop ? filmFrame.pill : 'transparent',
                border: box.hasBackdrop ? `1px solid ${filmFrame.stroke}` : 'none',
                borderRadius: 'var(--nomi-radius)',
                // 折行契约：预览用 CSS 原生折行，导出 canvas 用 textLayout.wrapTextToWidth 复刻同一语义
                // （white-space:pre-wrap + word-break:break-word ⇔ 显式换行 + 优先整词断 + 超长词逐字断）。
                // 两端共用 box 几何（resolveTextBox）与内边距（0.32em/0.7em ↔ 导出 fontSize*1.4 budget），断行一致。
                whiteSpace: 'pre-wrap',
                wordBreak: 'break-word',
              }
              const centerStyle: React.CSSProperties = {
                left: `${box.centerX}px`,
                top: `${box.centerY}px`,
                transform: 'translate(-50%, -50%)',
              }
              if (editing) {
                return (
                  <textarea
                    key={clip.id}
                    className="workbench-preview-player__text-edit absolute pointer-events-auto resize-none outline-none overflow-hidden"
                    style={{ ...centerStyle, ...contentStyle, boxShadow: '0 0 0 1px var(--nomi-ink-40)' }}
                    value={editingDraft}
                    placeholder={clip.text}
                    autoFocus
                    rows={1}
                    onFocus={(event) => event.currentTarget.select()}
                    onChange={(event) => setEditingDraft(event.target.value)}
                    onBlur={() => commitEditText(clip.id)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter' && !event.shiftKey) {
                        event.preventDefault()
                        event.currentTarget.blur()
                      }
                      if (event.key === 'Escape') {
                        event.preventDefault()
                        setEditingTextId('')
                      }
                    }}
                  />
                )
              }
              if (selected) {
                return (
                  <OverlaySelectionBox
                    key={clip.id}
                    centerNorm={transform.position}
                    scale={transform.scale}
                    stageWidth={stageSize.width}
                    stageHeight={stageSize.height}
                    onTransform={(patch) => updateTimelineTextClipTransform(clip.id, patch)}
                    onSnapGuides={setTextSnapGuides}
                    onDoubleClick={() => beginEditText(clip.id, clip.text)}
                  >
                    <div style={contentStyle} title={t('timelinePreview.moveResizeEdit')}>
                      {clip.text}
                    </div>
                  </OverlaySelectionBox>
                )
              }
              return (
                <div
                  key={clip.id}
                  className="workbench-preview-player__text-box absolute pointer-events-auto cursor-pointer select-none"
                  style={{ ...centerStyle, ...contentStyle }}
                  onPointerDown={(event) => { event.stopPropagation(); selectTimelineClip(clip.id) }}
                  onDoubleClick={(event) => { event.stopPropagation(); beginEditText(clip.id, clip.text) }}
                  title={t('timelinePreview.selectEdit')}
                >
                  {clip.text}
                </div>
              )
            })}
          </div>
        ) : null}
      </div>
      </div>
      {/* 控制条抽成 PreviewControlBar；属性面板承载整片与片段编辑。 */}
      {exportBusy ? (
        <div className="workbench-preview-player__export-progress absolute bottom-10 left-2 right-2 z-[4] flex flex-col gap-1">
          {/* 三个阶段本来就算出来了却从没渲染过：用户只看见一条无名进度条，不知道卡在哪一步。 */}
          <span className={cn('text-caption text-[var(--workbench-muted-soft)]')}>
            {t('timelinePreview.exportStageProgress', { stage: exportStageLabel, percent: exportPercent })}
          </span>
          <div
            className="h-1 overflow-hidden rounded-pill bg-[var(--workbench-border)]"
            role="progressbar"
            aria-label={t('timelinePreview.exportMp4')}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={exportPercent}
            aria-valuetext={t('timelinePreview.exportStageProgress', { stage: exportStageLabel, percent: exportPercent })}
          >
            <div className="h-full bg-[var(--workbench-accent)] transition-[width]" style={{ width: `${exportPercent}%` }} />
          </div>
        </div>
      ) : null}
      <PreviewControlBar
        playing={playing}
        isEmpty={totalFrames === 0}
        onTogglePlayback={toggleTimelinePlayback}
        onStepFrame={stepFrame}
        fps={timeline.fps}
        totalTime={totalTime}
        muted={muted}
        onMutedChange={setMuted}
        volume={volume}
        onVolumeChange={onVolumeChange}
        isFullscreen={isFullscreen}
        onToggleFullscreen={toggleFullscreen}
        textMenuRef={textMenuRef}
        textMenuOpen={textMenuOpen}
        onTextMenuOpenChange={setTextMenuOpen}
        onAddText={addText}
      />
    </section>
  )
}
