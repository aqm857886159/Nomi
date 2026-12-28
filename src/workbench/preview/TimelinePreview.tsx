import { useShallow } from 'zustand/react/shallow'
import { filmFrame } from '../../../electron/shared/filmFrameColors'
import { describeSurfaceFailure } from '../observability/classifyError'
import { SurfaceFailure } from '../observability/ErrorDetailsDisclosure'
import React, { type JSX } from 'react'
import equal from 'fast-deep-equal'
import { useTranslation } from 'react-i18next'
import { cn } from '../../utils/cn'
import { useTimelineEditSession } from '../timeline/timelineGesture'
import { selectCompositionQuality, selectCompositionResolution } from '../timeline/composition'
import { useWorkbenchStore } from '../workbenchStore'
import { refusedWhileLookingBack } from '../timeline/timelineCommit'
import { RELEASES_OUTSIDE_FOCUS_ATTRIBUTE } from '../shortcutSurface'
import type { TimelineClip, TimelineState, TimelineTextClip } from '../timeline/timelineTypes'
import { computeTimelineDuration, isTimelineBlank, resolveActiveTextClipsAtFrame, shownFrameAt, toFiniteNonNegativeInteger } from '../timeline/timelineMath'
import { timelineTimecodePrecise } from '../timeline/timelineTimecode'
import { frameSize } from '../timeline/kernel/timelineReading'
import { drawTextBox } from '../timeline/textOverlayCanvas'
import { resolveTextBox, resolveOverlayTransform } from '../timeline/textLayout'
import { resolveClipFraming } from '../timeline/clipFraming'
import { framingOfTarget, resolveFramingTarget } from '../timeline/framingTarget'
import { PreviewControlBar } from './PreviewControlBar'
import { framingOffsetFromDrag } from './previewMediaFraming'
import { fitPreviewStageSize } from './previewStageLayout'
import OverlaySelectionBox from './OverlaySelectionBox'
import type { PreviewAspectRatio } from '../workbenchTypes'
import { PreviewAudioHost } from './PreviewMediaHost'
import { usePreviewBgmPlayback } from './usePreviewBgmPlayback'
import { resumePreviewAudioOutput } from './previewAudioOutput'
import { aspectName, previewRatioOf } from './previewAspectRatios'
import { exportFailureStands, exportTimelineToMp4, isExportCancelledError, readExportFailure, type ExportFailure, type ExportProgressStatus } from '../export/exportApi'
import { markChecklistStep } from '../onboarding/onboardingState'
import { reportPreviewExportFailure, reportPreviewExportSuccess } from './previewExportFeedback'
import { isProjectOpen, withProjectAction } from '../project/projectCanvasReadSurface'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import { selectStableCanvasNodes } from '../generationCanvas/store/canvasNodeProjection'
import { usePlayableTimeline } from '../timeline/timelinePlaybackUrl'
import { PlayheadNotice } from './PlayheadNotice'
import { ShotCover } from './ShotCover'
import { arrangeScope, listArrangeableShots } from '../timeline/arrangeableShots'
import type { PreviewVideoMediaClockBridge } from './previewMediaSync'
import { toggleTimelinePlayback } from '../timeline/useTimelinePlaybackClock'
import { PreviewVideoStage } from './PreviewVideoStage'
import { usePreviewStagePlan } from './usePreviewVideoPlayheadSync'
import { isClickOnOwnSurface } from '../../design/ownSurfaceClick'
import {
  PREVIEW_EXPORT_EVENT,
  PREVIEW_EXPORT_IDLE,
  PREVIEW_FULLSCREEN_EVENT,
  PREVIEW_TEXT_EDIT_EVENT,
  canExportPreviewTimeline,
  getPreviewExportState,
  isPreviewExportBusy,
  publishPreviewExportState,
  registerPreviewExportCancelHandler,
  takePreviewTextEdit,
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

export function CaptionLayer({ clip, width, height }: { clip: TimelineTextClip; width: number; height: number }): JSX.Element {
  const ref = React.useRef<HTMLCanvasElement>(null)
  React.useLayoutEffect(() => {
    const ctx = ref.current?.getContext('2d')
    if (!ctx) return
    ctx.clearRect(0, 0, width, height)
    drawTextBox(ctx, clip, width, height)
  }, [clip, width, height])
  return <canvas ref={ref} width={width} height={height} aria-hidden className="absolute inset-0 h-full w-full pointer-events-none" />
}

/** 按钮那一排窄于这个数，「文字」收成图标，画幅只写数。1440 的窗口两边都开着时是 668。 */
const ROOMY_ROW = 660

type TimelinePreviewProps = {
  aspectRatio: PreviewAspectRatio
  fps: number
  playheadFrame: number
  timeline: TimelineState
  seekEpoch?: number
  mediaClockRef?: React.MutableRefObject<PreviewVideoMediaClockBridge>
  /** 右下角站着纸人头。 */
  cornerTaken?: boolean
}

export default function TimelinePreview({
  aspectRatio,
  fps,
  playheadFrame,
  timeline,
  seekEpoch = 0,
  mediaClockRef,
  cornerTaken = false,
}: TimelinePreviewProps): JSX.Element {
  const { t } = useTranslation()
  const playerRef = React.useRef<HTMLDivElement | null>(null)
  const stageRef = React.useRef<HTMLDivElement | null>(null)
  const startEditSession = useTimelineEditSession()
  const roomRef = React.useRef<HTMLDivElement | null>(null)
  const [room, setRoom] = React.useState({ width: 0, height: 0 })
  // 说的是哪份时间轴导不出来：再点导出、或内容改了就收掉。网好了不收，创作者可能还没看见。
  const [exportError, setExportError] = React.useState<{ projectId: string; message: string; failure: ExportFailure } | null>(null)
  const [editingTextId, setEditingTextId] = React.useState('')
  const [editingDraft, setEditingDraft] = React.useState('')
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
  const { plan, hasMedia, visibleMediaClip } = usePreviewStagePlan(playable, shownFrameAt(timeline, playheadFrame), playing)
  const activeRatio = previewRatioOf(aspectRatio)
  const stageSize = React.useMemo(() => {
    const size = fitPreviewStageSize({ containerWidth: room.width, containerHeight: room.height, ratioWidth: activeRatio.width, ratioHeight: activeRatio.height })
    return size.width > 0 ? size : null
  }, [activeRatio, room])
  // 拖动取景跟随最上层画面，属性编辑跟随选中的片段。
  const framingTarget = resolveFramingTarget(timeline, selectedClipIds, aspectRatio)
  const framingClipId = framingTarget?.clipId ?? ''
  const framing = framingOfTarget(framingTarget)
  const visibleFraming = resolveClipFraming(visibleMediaClip, aspectRatio)
  const isEmpty = isTimelineBlank(timeline)
  const totalFrames = computeTimelineDuration(timeline)
  const readyScope = useWorkbenchStore(useShallow(arrangeScope))
  const firstReadyShot = useGenerationCanvasStore((state) => (
    totalFrames === 0 && timeline.textClips.length === 0 ? listArrangeableShots(state, readyScope).shots[0] : undefined
  ))
  const totalTime = timelineTimecodePrecise(totalFrames, timeline.fps)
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
    setTimelinePlayhead(baseFrame + delta)
  }, [setTimelinePlayhead])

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
    const target = roomRef.current
    if (!target) return
    const measure = () => setRoom((prev) => {
      const next = { width: target.clientWidth, height: target.clientHeight }
      return equal(prev, next) ? prev : next
    })
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(target)
    return () => observer.disconnect()
  }, [])
  const rewind = React.useCallback(() => setTimelinePlayhead(0), [setTimelinePlayhead])

  const addText = React.useCallback((style: 'caption' | 'title') => {
    if (refusedWhileLookingBack(useWorkbenchStore.getState())) return
    const baseFrame = useWorkbenchStore.getState().timelinePlayheadFrame
    const id = addTimelineTextClip(style, baseFrame)
    setEditingTextId(id)
    setEditingDraft('')
  }, [addTimelineTextClip])

  const beginEditText = React.useCallback((id: string, text: string) => {
    if (refusedWhileLookingBack(useWorkbenchStore.getState())) return
    selectTimelineClip(id)
    setEditingTextId(id)
    setEditingDraft(text)
  }, [selectTimelineClip])

  React.useEffect(() => {
    const onEditText = () => {
      const asked = takePreviewTextEdit()
      if (!asked) return
      const store = useWorkbenchStore.getState()
      if (refusedWhileLookingBack(store)) return
      const clip = store.timeline.textClips.find((item) => item.id === asked)
      if (!clip) return
      // 右键点名时播放头可能在别处：先带过去，画面里才有这条字幕可打字。
      store.setTimelinePlaying(false)
      if (!resolveActiveTextClipsAtFrame(store.timeline, shownFrameAt(store.timeline, store.timelinePlayheadFrame)).includes(clip)) store.setTimelinePlayhead(clip.startFrame)
      beginEditText(clip.id, clip.text)
    }
    onEditText()
    window.addEventListener(PREVIEW_TEXT_EDIT_EVENT, onEditText)
    return () => window.removeEventListener(PREVIEW_TEXT_EDIT_EVENT, onEditText)
  }, [beginEditText])

  const commitEditText = React.useCallback((id: string) => {
    const text = editingDraft.trim()
    if (text) updateTimelineTextClip(id, text)
    setEditingTextId('')
  }, [editingDraft, updateTimelineTextClip])

  const activeExportAbortRef = React.useRef<AbortController | null>(null)
  /** 勾了几种画幅就一条条导：同一个项目一次只能导一条，排队排在这里。哪条没导出来不耽误后面的；取消了，剩下的不再开始。 */
  const handleExport = React.useCallback(async (aspects: readonly PreviewAspectRatio[]) => {
    // 眼前是留过的那一版：导出来的会是它还是现在这版说不清，先回到这一版或不看了。
    if (refusedWhileLookingBack(useWorkbenchStore.getState(), 'export')) return
    if (isPreviewExportBusy(getPreviewExportState().status) || activeExportAbortRef.current || !canExportPreviewTimeline(timeline)) return
    // 导出是后台作业：点下去那一刻签发原项目，mp4 与失败提示都归它，之后切项目不改归属。
    const projectId = withProjectAction((project) => project.binding.projectId) ?? ''
    const controller = new AbortController()
    activeExportAbortRef.current = controller
    setExportError(null)
    const unregisterCancel = registerPreviewExportCancelHandler(() => {
      if (controller.signal.aborted) return
      publishPreviewExportState({ ...getPreviewExportState(), cancelling: true })
      controller.abort()
    })
    const count = aspects.length
    const failed: string[] = []
    try {
      for (const [index, aspect] of aspects.entries()) {
        let jobId: string | undefined
        const show = (status: Exclude<ExportProgressStatus, 'done'>, ratio: number): void => publishPreviewExportState({
          status, progress: (index + ratio) / count,
          run: { projectId, signal: controller.signal, ...(jobId ? { jobId } : {}) },
          ...(count > 1 ? { part: { index: index + 1, count } } : {}),
        })
        show('preparing', 0)
        try {
          const result = await exportTimelineToMp4({
            timeline, aspectRatio: aspect, projectId, outputName: `nomi-export-${aspect.replace(':', 'x')}`,
            resolution: exportResolution, quality: exportQuality, generationNodes, signal: controller.signal,
            onJobStarted: (job) => { jobId = job.jobId },
            onProgress: ({ status, ratio }) => { if (!controller.signal.aborted && status !== 'done') show(status, ratio) },
          })
          // 上手清单第 4 步「导出成片」打勾（导出 fire-and-forget 无持久历史，靠这里标记）。
          markChecklistStep('exported')
          reportPreviewExportSuccess({ projectId, relativePath: result.relativePath, selfCheck: result.selfCheck, actionLabel: t('timelinePreview.showExportedFile') })
        } catch (error) {
          if (controller.signal.aborted || isExportCancelledError(error)) return
          // 已经写好哪一段、为什么、去哪改的，原样给创作者看；归类会把它吃成「生成失败」。
          // 途中切去了别的项目：store 里是别的片子，这一部没人动过。
          const failure = readExportFailure(error, timeline, isProjectOpen(projectId) ? useWorkbenchStore.getState().timeline : undefined)
          const raw = failure.sentence ?? (error instanceof Error ? error.message : t('timelinePreview.exportFailed'))
          const reason = failure.sentence ?? describeSurfaceFailure(raw).reason
          // 导几条时说清是哪一条，前面没导出来的还列着。
          if (count > 1) failed.push(t('timelinePreview.exportPartFailed', { aspect: aspectName(t, aspect), reason }))
          const told = count > 1 ? failed.join('\n') : reason
          const shown = count > 1 ? { projectId, message: told, failure: { ...failure, sentence: told } } : { projectId, message: raw, failure }
          reportPreviewExportFailure({ projectId, message: told, actionLabel: t('taskCenter.title'), hostConnected: Boolean(playerRef.current?.isConnected), present: () => setExportError(shown) })
        }
      }
    } finally {
      unregisterCancel()
      activeExportAbortRef.current = null
      publishPreviewExportState(PREVIEW_EXPORT_IDLE)
    }
  }, [exportQuality, exportResolution, generationNodes, timeline, t])

  React.useEffect(() => {
    const onExportRequest = (event: Event) => { void handleExport((event as CustomEvent<readonly PreviewAspectRatio[]>).detail) }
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
        setTimelineClipFraming([drag.clipId], next)
      },
    })
  }, [visibleMediaClip, visibleFraming.offsetX, visibleFraming.offsetY, framingClipId, setTimelineSelection, startEditSession, stageSize, setTimelineClipFraming])

  // 文字叠加层（字幕/标题卡）：当前帧 active 的文字 clip，按 stage 像素几何摆放。
  const activeTextClips = resolveActiveTextClipsAtFrame(timeline, shownFrameAt(timeline, playheadFrame))
  const visibleExportError = exportError && isProjectOpen(exportError.projectId) && exportFailureStands(exportError.failure, timeline) ? exportError : null
  return (
    <section className={cn(
      'workbench-preview-player',
      'relative h-full w-full min-w-0 min-h-0 flex flex-col bg-nomi-paper',
    )} aria-label={t('timelinePreview.player')}>
      {/* 按实际折行给失败清单留高。只有画面和按钮之外的空间用尽，正文才滚动。 */}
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
      {/* 按钮一排在画面下面，剩下的都归画面。 */}
      <div ref={playerRef} className={cn(
        'workbench-preview-player__stage-area relative flex w-full min-w-0 flex-1 flex-col p-3',
        visibleExportError?.failure.sentence ? 'min-h-52' : 'min-h-0',
      )}>
      <div ref={roomRef} className="grid min-h-0 w-full flex-1 place-items-center">
      <div
        ref={stageRef}
        className={cn(
          'workbench-preview-player__stage',
          'relative max-w-full max-h-full grid place-items-center overflow-hidden rounded-field',
          'cursor-default touch-none',
          hasMedia && 'cursor-grab active:cursor-grabbing',
        )}
        {...{ [RELEASES_OUTSIDE_FOCUS_ATTRIBUTE]: true }}
        data-aspect-ratio={activeRatio.value}
        data-fit-mode={framing.fit}
        data-has-media={hasMedia ? 'true' : 'false'}
        style={{
          backgroundColor: isEmpty ? 'var(--nomi-ink-05)' : filmFrame.background,
          aspectRatio: activeRatio.css,
          ...(stageSize ? { width: `${stageSize.width}px`, height: `${stageSize.height}px` } : null),
        }}
        onPointerDown={beginDrag}
      >
        <div className={cn(
          'workbench-preview-player__canvas',
          'absolute inset-0 grid place-items-center pointer-events-none',
        )} aria-hidden={hasMedia ? 'true' : 'false'}>
          {!hasMedia ? <PlayheadNotice clip={visibleMediaClip} empty={isEmpty} /> : null}
        </div>
        {!hasMedia && firstReadyShot ? (
          <div className="pointer-events-none absolute inset-0" data-preview-ready-cover="true" aria-hidden="true">
            <ShotCover
              type={firstReadyShot.mediaType}
              url={firstReadyShot.url}
              thumbnailUrl={firstReadyShot.thumbnailUrl}
              fit={resolveClipFraming({ type: firstReadyShot.mediaType }, aspectRatio).fit}
            />
          </div>
        ) : null}
        <PreviewVideoStage
          aspectRatio={aspectRatio}
          plan={plan}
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
              const transform = resolveOverlayTransform(clip, stageSize.height > stageSize.width)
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
                background: editing || box.hasBackdrop ? filmFrame.pill : 'transparent',
                border: box.hasBackdrop ? `1px solid ${filmFrame.stroke}` : 'none',
                borderRadius: 'var(--nomi-radius)',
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
                      // 拼音还没选完字时的回车和 Esc 归输入法。
                      if (event.nativeEvent.isComposing) return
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
              // 原文件保留原 DOM 像素。显式预设按导出分辨率绘制，透明文字只负责命中和选择。
              const canvas = clip.style === 'caption' && clip.look
              if (canvas) contentStyle.opacity = 0
              return <React.Fragment key={clip.id}>
                {canvas && <CaptionLayer clip={clip} {...frameSize(exportResolution, aspectRatio)} />}
                {selected ? (
                  <OverlaySelectionBox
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
                ) : (
                  <div
                    className="workbench-preview-player__text-box absolute pointer-events-auto cursor-pointer select-none"
                    style={{ ...centerStyle, ...contentStyle }}
                    onPointerDown={(event) => { event.stopPropagation(); selectTimelineClip(clip.id) }}
                    onDoubleClick={(event) => { event.stopPropagation(); beginEditText(clip.id, clip.text) }}
                    title={t('timelinePreview.selectEdit')}
                  >
                    {clip.text}
                  </div>
                )}
              </React.Fragment>
            })}
          </div>
        ) : null}
      </div>
      </div>
      <PreviewControlBar
        narrow={room.width > 0 && room.width < ROOMY_ROW}
        cornerTaken={cornerTaken}
        clip={visibleMediaClip}
        playing={playing}
        isEmpty={totalFrames === 0}
        onTogglePlayback={toggleTimelinePlayback}
        onStepFrame={stepFrame}
        onRewind={rewind}
        fps={timeline.fps}
        totalTime={totalTime}
        muted={muted}
        onMutedChange={setMuted}
        volume={volume}
        onVolumeChange={onVolumeChange}
        isFullscreen={isFullscreen}
        onToggleFullscreen={toggleFullscreen}
        onAddText={addText}
      />
      </div>
    </section>
  )
}
