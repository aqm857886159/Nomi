import type { TimelineClip, TimelineState } from '../../../electron/shared/timeline/timelineTypes'
import { computeTimelineDuration, resolveActiveClipsAtFrame, resolveActiveTextClipsAtFrame } from '../../../electron/shared/timeline/timelineMath'
import type { PreviewAspectRatio } from '../workbenchTypes'
import { resolveVideoClipMediaTimeSeconds } from '../player/timelinePlayback'
import { drawTextBox } from '../timeline/textOverlayCanvas'
import { computeFramedRect, resolveClipFraming } from '../../../electron/shared/timeline/clipFraming'
import i18n from '../../i18n'
import { findTimelineTransitionForClipType, resolveTimelineTransitionsAtFrame } from '../timeline/timelineTransition'
import { ExportCancelledError } from '../../../electron/shared/contracts/exportTypes'

export type ExportStatus = 'idle' | 'preparing' | 'recording' | 'done' | 'error'

export type TimelineExportProgress = {
  status: Exclude<ExportStatus, 'idle'>
  frame: number
  totalFrames: number
  ratio: number
}

export type TimelineWebmExportOptions = {
  timeline: TimelineState
  aspectRatio: PreviewAspectRatio
  width?: number
  background?: string
  mimeType?: string
  autoDownload?: boolean
  signal?: AbortSignal
  onProgress?: (progress: TimelineExportProgress) => void
}

function createWebmCancelledError(): Error {
  return new ExportCancelledError()
}

function throwIfWebmCancelled(signal: AbortSignal | undefined): void {
  if (signal?.aborted) throw createWebmCancelledError()
}

type ExportCanvasSize = {
  width: number
  height: number
}

type TimelineAssetCache = {
  images: Map<string, HTMLImageElement>
  videos: Map<string, HTMLVideoElement>
}

type DrawTimelineFrameInput = {
  context: CanvasRenderingContext2D
  timeline: TimelineState
  frame: number
  size: ExportCanvasSize
  background: string
  assets: TimelineAssetCache
}

const RATIO_SIZE: Record<PreviewAspectRatio, { width: number; height: number }> = {
  '16:9': { width: 16, height: 9 },
  '9:16': { width: 9, height: 16 },
  '1:1': { width: 1, height: 1 },
  '4:5': { width: 4, height: 5 },
  '3:4': { width: 3, height: 4 },
  '4:3': { width: 4, height: 3 },
  '21:9': { width: 21, height: 9 },
}

const DEFAULT_EXPORT_WIDTH = 1280
// WYSIWYG 背景：与预览舞台一致（--nomi-paper = 纯白）。三引擎统一白底，止「WebM 米白 / filtergraph 黑边」分裂。
const DEFAULT_EXPORT_BACKGROUND = '#ffffff'

export function resolveExportCanvasSize(aspectRatio: PreviewAspectRatio, width = DEFAULT_EXPORT_WIDTH): ExportCanvasSize {
  const ratio = RATIO_SIZE[aspectRatio]
  const nextWidth = Math.max(320, Math.floor(width))
  return {
    width: nextWidth,
    height: Math.max(1, Math.round((nextWidth * ratio.height) / ratio.width)),
  }
}

function hasMediaSource(clip: TimelineClip): clip is TimelineClip & { url: string } {
  return typeof clip.url === 'string' && clip.url.trim().length > 0
}

function selectClip(clips: TimelineClip[], type: TimelineClip['type']): TimelineClip | null {
  return clips.find((clip) => clip.type === type) || null
}

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image()
    image.crossOrigin = 'anonymous'
    image.decoding = 'async'
    image.onload = () => resolve(image)
    image.onerror = () => reject(new Error(`无法加载导出图片素材：${url}`))
    image.src = url
  })
}

function loadVideo(url: string): Promise<HTMLVideoElement> {
  return new Promise((resolve, reject) => {
    const video = document.createElement('video')
    video.className = 'workbench-export__video-source'
    video.crossOrigin = 'anonymous'
    video.muted = true
    video.playsInline = true
    video.preload = 'auto'
    video.onloadedmetadata = () => resolve(video)
    video.onerror = () => reject(new Error(`无法加载导出视频素材：${url}`))
    video.src = url
    video.load()
  })
}

function waitForSeeked(video: HTMLVideoElement, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return Promise.reject(createWebmCancelledError())
  return Promise.race([
    new Promise<void>((resolve, reject) => {
      const cleanup = (): void => {
        video.removeEventListener('seeked', handleSeeked)
        video.removeEventListener('error', handleError)
        signal?.removeEventListener('abort', handleAbort)
      }
      const handleSeeked = (): void => { cleanup(); resolve() }
      const handleError = (): void => { cleanup(); reject(new Error('视频素材 seek 失败')) }
      const handleAbort = (): void => { cleanup(); reject(createWebmCancelledError()) }
      video.addEventListener('seeked', handleSeeked, { once: true })
      video.addEventListener('error', handleError, { once: true })
      signal?.addEventListener('abort', handleAbort, { once: true })
    }),
    new Promise<void>((_, reject) => setTimeout(() => reject(new Error('视频定位超时')), 5000)),
  ])
}

async function seekVideoToTime(video: HTMLVideoElement, time: number, signal?: AbortSignal): Promise<void> {
  throwIfWebmCancelled(signal)
  const nextTime = Math.max(0, time)
  if (Number.isFinite(video.currentTime) && Math.abs(video.currentTime - nextTime) < 0.04) return
  const seekPromise = waitForSeeked(video, signal)
  video.currentTime = nextTime
  await seekPromise
  throwIfWebmCancelled(signal)
  if (typeof video.requestVideoFrameCallback === 'function') {
    await new Promise<void>((resolve, reject) => {
      const onAbort = () => reject(createWebmCancelledError())
      signal?.addEventListener('abort', onAbort, { once: true })
      video.requestVideoFrameCallback(() => {
        signal?.removeEventListener('abort', onAbort)
        resolve()
      })
    })
  }
}

async function preloadTimelineAssets(timeline: TimelineState, signal?: AbortSignal): Promise<TimelineAssetCache> {
  throwIfWebmCancelled(signal)
  const imageUrls = new Set<string>()
  const videoClips: Array<TimelineClip & { url: string }> = []

  for (const track of timeline.tracks) {
    for (const clip of track.clips) {
      if (!hasMediaSource(clip)) continue
      if (clip.type === 'image') imageUrls.add(clip.url)
      if (clip.type === 'video') videoClips.push(clip)
    }
  }

  const images = new Map<string, HTMLImageElement>()
  const videos = new Map<string, HTMLVideoElement>()

  const loadPromise = (async () => {
    await Promise.all(Array.from(imageUrls, async (url) => {
      images.set(url, await loadImage(url))
    }))
    await Promise.all(videoClips.map(async (clip) => {
      videos.set(clip.id, await loadVideo(clip.url))
    }))
  })()

  if (!signal) {
    await loadPromise
    return { images, videos }
  }

  await new Promise<void>((resolve, reject) => {
    const onAbort = () => reject(createWebmCancelledError())
    signal.addEventListener('abort', onAbort, { once: true })
    void loadPromise.then(
      () => {
        signal.removeEventListener('abort', onAbort)
        resolve()
      },
      (error: unknown) => {
        signal.removeEventListener('abort', onAbort)
        reject(error)
      },
    )
  }).catch((error: unknown) => {
    for (const video of videos.values()) video.pause()
    throw error
  })
  throwIfWebmCancelled(signal)
  return { images, videos }
}

// 按 clip 取景把媒体画进帧：与预览 CSS / filtergraph 同一套公式（computeFramedRect）。
// 超出帧的部分由 canvas 自动裁切（cover/放大），帧内空白露出白底（contain/缩小）。
function drawFramedMedia(
  context: CanvasRenderingContext2D,
  source: CanvasImageSource,
  sourceWidth: number,
  sourceHeight: number,
  size: ExportCanvasSize,
  clip: TimelineClip,
): void {
  const rect = computeFramedRect(resolveClipFraming(clip), size.width, size.height, sourceWidth, sourceHeight)
  if (rect.width <= 0 || rect.height <= 0) return
  context.drawImage(source, rect.x, rect.y, rect.width, rect.height)
}

function drawClipMedia(
  context: CanvasRenderingContext2D,
  clip: TimelineClip,
  size: ExportCanvasSize,
  assets: TimelineAssetCache,
  opacity = 1,
): void {
  if (!hasMediaSource(clip) || opacity <= 0) return
  context.save()
  context.globalAlpha = Math.max(0, Math.min(1, opacity))
  if (clip.type === 'image') {
    const image = assets.images.get(clip.url)
    if (image) drawFramedMedia(context, image, image.naturalWidth, image.naturalHeight, size, clip)
  } else if (clip.type === 'video') {
    const video = assets.videos.get(clip.id)
    if (video && video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
      drawFramedMedia(context, video, video.videoWidth, video.videoHeight, size, clip)
    }
  }
  context.restore()
}

function fillFrame(context: CanvasRenderingContext2D, size: ExportCanvasSize, color: string): void {
  context.fillStyle = color
  context.fillRect(0, 0, size.width, size.height)
}

export function drawTimelineFrame(input: DrawTimelineFrameInput): void {
  const { context, timeline, frame, size, background, assets } = input
  const activeClips = resolveActiveClipsAtFrame(timeline, frame)
  const activeTransitions = resolveTimelineTransitionsAtFrame(timeline, frame)
  const videoClip = selectClip(activeClips, 'video')
  const imageClip = selectClip(activeClips, 'image')
  const imageTransition = findTimelineTransitionForClipType(activeTransitions, 'image')
  const videoTransition = findTimelineTransitionForClipType(activeTransitions, 'video')

  context.clearRect(0, 0, size.width, size.height)
  fillFrame(context, size, background)

  // 图片在下层、视频在上层（与预览 z-order 一致）：各按自己 clip 的取景绘制。
  if (imageTransition) {
    fillFrame(context, size, imageTransition.backdrop === 'black' ? '#000000' : background)
    drawClipMedia(context, imageTransition.fromClip, size, assets, imageTransition.outgoingOpacity)
    drawClipMedia(context, imageTransition.toClip, size, assets, imageTransition.incomingOpacity)
  } else if (imageClip) drawClipMedia(context, imageClip, size, assets)

  if (videoTransition) {
    fillFrame(context, size, videoTransition.backdrop === 'black' ? '#000000' : background)
    drawClipMedia(context, videoTransition.fromClip, size, assets, videoTransition.outgoingOpacity)
    drawClipMedia(context, videoTransition.toClip, size, assets, videoTransition.incomingOpacity)
  } else if (videoClip) drawClipMedia(context, videoClip, size, assets)

  // 文字叠加层（字幕/标题卡）：画在媒体之上，与预览 DOM 共用 textLayout 几何。
  for (const textClip of resolveActiveTextClipsAtFrame(timeline, frame)) {
    drawTextBox(context, textClip, size.width, size.height)
  }
}

function resolveRecorderMimeType(explicitMimeType?: string): string | undefined {
  if (explicitMimeType) {
    if (!MediaRecorder.isTypeSupported(explicitMimeType)) {
      throw new Error(i18n.t('runtime.export.unsupportedFormat', { format: explicitMimeType }))
    }
    return explicitMimeType
  }
  const candidates = [
    'video/webm;codecs=vp9',
    'video/webm;codecs=vp8',
    'video/webm',
  ]
  return candidates.find((candidate) => MediaRecorder.isTypeSupported(candidate))
}

export function downloadTimelineBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.className = 'workbench-export__download-link'
  link.href = url
  link.download = filename
  document.body.appendChild(link)
  link.click()
  link.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 5000)
}

export function createTimelineExportFilename(extension: 'webm' | 'mp4' = 'webm'): string {
  const now = new Date()
  const pad = (n: number) => String(n).padStart(2, '0')
  return `nomi-${now.getFullYear()}${pad(now.getMonth()+1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}.${extension}`
}

export async function exportTimelineToWebm(options: TimelineWebmExportOptions): Promise<Blob> {
  if (typeof document === 'undefined') throw new Error(i18n.t('runtime.export.browserOnly'))
  if (typeof MediaRecorder === 'undefined') throw new Error(i18n.t('runtime.export.mediaRecorderUnsupported'))

  const durationFrame = computeTimelineDuration(options.timeline)
  if (durationFrame <= 0) throw new Error(i18n.t('runtime.export.emptyTimeline'))

  throwIfWebmCancelled(options.signal)
  const size = resolveExportCanvasSize(options.aspectRatio, options.width)
  options.onProgress?.({ status: 'preparing', frame: 0, totalFrames: durationFrame, ratio: 0 })
  const assets = await preloadTimelineAssets(options.timeline, options.signal)
  throwIfWebmCancelled(options.signal)
  const canvas = document.createElement('canvas')
  canvas.className = 'workbench-export__canvas'
  canvas.width = size.width
  canvas.height = size.height
  const context = canvas.getContext('2d')
  if (!context) throw new Error(i18n.t('runtime.export.canvasUnavailable'))

  const stream = canvas.captureStream(options.timeline.fps)
  const stopStreamTracks = (): void => {
    for (const track of stream.getTracks?.() ?? []) {
      track.stop()
    }
  }
  const mimeType = resolveRecorderMimeType(options.mimeType)
  const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream)
  const chunks: BlobPart[] = []

  const recording = new Promise<Blob>((resolve, reject) => {
    recorder.ondataavailable = (event) => {
      if (event.data.size > 0) chunks.push(event.data)
    }
    recorder.onerror = () => reject(new Error('导出录制失败'))
    recorder.onstop = () => {
      resolve(new Blob(chunks, { type: recorder.mimeType || 'video/webm' }))
    }
  })

  for (const video of assets.videos.values()) {
    video.currentTime = 0
  }
  recorder.start()
  options.onProgress?.({ status: 'recording', frame: 0, totalFrames: durationFrame, ratio: 0 })

  const msPerFrame = 1000 / options.timeline.fps
  try {
    await new Promise<void>((resolve, reject) => {
      let frame = 0
      let settled = false
      let timerId: ReturnType<typeof setTimeout> | null = null
      const finish = (error?: unknown): void => {
        if (settled) return
        settled = true
        if (timerId !== null) clearTimeout(timerId)
        options.signal?.removeEventListener('abort', onAbort)
        if (error !== undefined) reject(error)
        else resolve()
      }
      const onAbort = (): void => finish(createWebmCancelledError())
      options.signal?.addEventListener('abort', onAbort, { once: true })
      if (options.signal?.aborted) {
        onAbort()
        return
      }
      const tick = async (): Promise<void> => {
        if (settled) return
        try {
          throwIfWebmCancelled(options.signal)
          const transitions = resolveTimelineTransitionsAtFrame(options.timeline, frame)
          const videoTransition = findTimelineTransitionForClipType(transitions, 'video')
          const activeClips = resolveActiveClipsAtFrame(options.timeline, frame)
          const videoSamples = videoTransition
            ? [
                { clip: videoTransition.fromClip, sampleFrame: Math.max(videoTransition.fromClip.startFrame, videoTransition.fromClip.endFrame - 1) },
                { clip: videoTransition.toClip, sampleFrame: frame },
              ]
            : [{ clip: selectClip(activeClips, 'video'), sampleFrame: frame }]
          for (const sample of videoSamples) {
            if (!sample.clip || !hasMediaSource(sample.clip)) continue
            const video = assets.videos.get(sample.clip.id)
            if (video) {
              const nextTime = resolveVideoClipMediaTimeSeconds({
                clip: sample.clip,
                playheadFrame: sample.sampleFrame,
                fps: options.timeline.fps,
              })
              await seekVideoToTime(video, nextTime, options.signal)
            }
          }
          throwIfWebmCancelled(options.signal)
          drawTimelineFrame({
            context,
            timeline: options.timeline,
            frame,
            size,
            background: options.background || DEFAULT_EXPORT_BACKGROUND,
            assets,
          })
          options.onProgress?.({
            status: 'recording',
            frame,
            totalFrames: durationFrame,
            ratio: Math.min(1, frame / durationFrame),
          })
          if (settled || options.signal?.aborted) {
            finish(createWebmCancelledError())
            return
          }
          if (frame >= durationFrame - 1) {
            finish()
            return
          }
          frame += 1
          timerId = setTimeout(() => void tick(), msPerFrame)
        } catch (error) {
          finish(error)
        }
      }
      timerId = setTimeout(() => void tick(), 0)
    })
  } catch (error) {
    if (recorder.state !== 'inactive') recorder.stop()
    stopStreamTracks()
    for (const video of assets.videos.values()) {
      video.pause()
    }
    throw error
  }

  recorder.stop()
  stopStreamTracks()
  for (const video of assets.videos.values()) {
    video.pause()
  }
  const blob = await recording
  throwIfWebmCancelled(options.signal)
  if (blob.size <= 0) throw new Error(i18n.t('runtime.export.emptyResult'))
  options.onProgress?.({ status: 'done', frame: durationFrame, totalFrames: durationFrame, ratio: 1 })
  const filename = createTimelineExportFilename('webm')
  if (options.autoDownload !== false) {
    downloadTimelineBlob(blob, filename)
  }
  return blob
}
