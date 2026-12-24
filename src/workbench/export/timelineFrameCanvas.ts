import { filmFrame } from '../../../electron/shared/filmFrameColors'
import type { TimelineClip, TimelineState } from '../timeline/timelineTypes'
import { computeTimelineDuration, resolveActiveClipsAtFrame, resolveActiveTextClipsAtFrame } from '../timeline/timelineMath'
import type { PreviewAspectRatio } from '../workbenchTypes'
import { resolveVideoClipMediaTimeSeconds } from '../player/timelinePlayback'
import { drawTextBox } from '../timeline/textOverlayCanvas'
import { computeFramedRect, resolveClipFraming } from '../timeline/clipFraming'
import i18n from '../../i18n'
import { findTimelineTransitionForClipType, resolveTimelineTransitionsAtFrame } from '../timeline/timelineTransition'
import { ExportCancelledError } from '../../../electron/shared/contracts/exportTypes'

function throwIfCancelled(signal: AbortSignal | undefined): void {
  if (signal?.aborted) throw new ExportCancelledError()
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

// A seeked event means seeking finished; HAVE_CURRENT_DATA and dimensions
// additionally guarantee drawImage can consume the decoded frame. Paused,
// detached videos need never receive another compositor presentation callback.
function waitForMedia(
  media: HTMLVideoElement | HTMLImageElement, event: 'load' | 'loadedmetadata' | 'seeked',
  start: () => void, signal?: AbortSignal,
): Promise<void> {
  throwIfCancelled(signal)
  return new Promise((resolve, reject) => {
    const finish = (error?: unknown) => {
      clearTimeout(timer)
      media.removeEventListener(event, ready)
      media.removeEventListener('error', failed)
      signal?.removeEventListener('abort', cancelled)
      if (error) reject(error)
      else resolve()
    }
    const ready = () => finish()
    const failed = () => finish(new Error('Timeline media unavailable'))
    const cancelled = () => finish(new ExportCancelledError())
    const timer = setTimeout(() => finish(new Error('Timeline media timeout')), 5000)
    media.addEventListener(event, ready)
    media.addEventListener('error', failed)
    signal?.addEventListener('abort', cancelled, { once: true })
    try { start() } catch (error) { finish(error) }
  })
}

function releaseAssets(assets: TimelineAssetCache): void {
  for (const video of assets.videos.values()) {
    video.pause()
    video.removeAttribute('src')
    video.load()
  }
  for (const image of assets.images.values()) image.removeAttribute('src')
}

async function loadAssets(clips: TimelineClip[], signal?: AbortSignal): Promise<TimelineAssetCache> {
  const assets: TimelineAssetCache = { images: new Map(), videos: new Map() }
  const lifetime = new AbortController()
  const loading = signal ? AbortSignal.any([signal, lifetime.signal]) : lifetime.signal
  try {
    await Promise.all(clips.map(async clip => {
      if (!hasMediaSource(clip)) return
      if (clip.type === 'image' && !assets.images.has(clip.url)) {
        const image = new Image()
        assets.images.set(clip.url, image)
        image.crossOrigin = 'anonymous'
        image.decoding = 'async'
        await waitForMedia(image, 'load', () => { image.src = clip.url }, loading)
        if (!image.naturalWidth || !image.naturalHeight) throw new Error('Invalid image')
      } else if (clip.type === 'video') {
        const video = document.createElement('video')
        assets.videos.set(clip.id, video)
        video.crossOrigin = 'anonymous'
        video.muted = true
        video.playsInline = true
        video.preload = 'auto'
        await waitForMedia(video, 'loadedmetadata', () => { video.src = clip.url; video.load() }, loading)
      }
    }))
    throwIfCancelled(signal)
    return assets
  } catch (error) {
    lifetime.abort()
    releaseAssets(assets)
    throw error
  }
}

function frameLayers(timeline: TimelineState, frame: number) {
  const active = resolveActiveClipsAtFrame(timeline, frame)
  const transitions = resolveTimelineTransitionsAtFrame(timeline, frame)
  return (['image', 'video'] as const).map(type => {
    const transition = findTimelineTransitionForClipType(transitions, type)
    const clip = selectClip(active, type)
    const samples = transition ? [
      { clip: transition.fromClip, sampleFrame: Math.max(transition.fromClip.startFrame, transition.fromClip.endFrame - 1) },
      { clip: transition.toClip, sampleFrame: frame },
    ] : clip ? [{ clip, sampleFrame: frame }] : []
    return { transition, samples }
  })
}

async function seekFrame(timeline: TimelineState, frame: number, assets: TimelineAssetCache, signal?: AbortSignal) {
  await Promise.all(frameLayers(timeline, frame).flatMap(layer => layer.samples).map(async ({ clip, sampleFrame }) => {
    const video = assets.videos.get(clip.id)
    if (!video) return
    // Container timestamps may round the start up (e.g. 1/60 s -> 17 ms).
    // Sample just inside the interval, never at a rounded boundary.
    const start = resolveVideoClipMediaTimeSeconds({ clip, playheadFrame: sampleFrame, fps: timeline.fps })
    const time = start + Math.min(0.001, 0.25 / timeline.fps)
    await waitForMedia(video, 'seeked', () => { video.currentTime = time }, signal)
    if (video.seeking || video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA ||
        !video.videoWidth || !video.videoHeight || Math.abs(video.currentTime - time) >= 0.5 / timeline.fps) {
      throw new Error('Timeline frame unavailable')
    }
  }))
  throwIfCancelled(signal)
}

export async function renderTimelineFrame(
  timeline: TimelineState, frame: number, aspectRatio: PreviewAspectRatio, signal: AbortSignal,
) {
  throwIfCancelled(signal)
  if (!Number.isSafeInteger(frame) || frame < 0 || frame >= computeTimelineDuration(timeline)) {
    throw new RangeError('Frame outside timeline')
  }
  const clips = frameLayers(timeline, frame).flatMap(layer => layer.samples.map(sample => sample.clip))
  if (clips.some(clip => !hasMediaSource(clip))) throw new Error('Timeline media unavailable')
  const lifetime = new AbortController()
  const active = AbortSignal.any([signal, lifetime.signal])
  const assets = await loadAssets(clips, active)
  try {
    await seekFrame(timeline, frame, assets, active)
    const ratio = RATIO_SIZE[aspectRatio]
    const size = resolveExportCanvasSize(aspectRatio, 768 * Math.min(1, ratio.width / ratio.height))
    const canvas = document.createElement('canvas')
    canvas.width = size.width
    canvas.height = size.height
    const context = canvas.getContext('2d')
    if (!context) throw new Error(i18n.t('runtime.export.canvasUnavailable'))
    drawTimelineFrame({ context, timeline, frame, size, assets })
    const data = await encodeCanvasToJpegBase64(canvas, 0.82)
    return { ...size, image: { type: 'image' as const, mimeType: 'image/jpeg' as const, data } }
  } finally {
    lifetime.abort()
    releaseAssets(assets)
  }
}

async function encodeCanvasToJpegBase64(canvas: HTMLCanvasElement, quality: number): Promise<string> {
  const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/jpeg', quality))
  if (!blob) throw new Error('Failed to encode timeline preview frame')
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => (typeof reader.result === 'string' ? resolve(reader.result) : reject(new Error('Failed to read encoded timeline preview frame')))
    reader.onerror = () => reject(reader.error ?? new Error('Failed to read encoded timeline preview frame'))
    reader.readAsDataURL(blob)
  })
  return (dataUrl.split(',')[1] || '').trim()
}

// 按 clip 取景把媒体画进帧：与预览 CSS / filtergraph 同一套公式（computeFramedRect）。
// 超出帧的部分由 canvas 自动裁切（cover/放大），帧内空白露出黑底（contain/缩小）。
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
      // Pin the decoded frame. A detached video element may still present
      // its poster on its first draw even after the seek has completed.
      const decoded = new VideoFrame(video)
      try {
        drawFramedMedia(context, decoded, decoded.displayWidth, decoded.displayHeight, size, clip)
      } finally {
        decoded.close()
      }
    }
  }
  context.restore()
}

function fillFrame(context: CanvasRenderingContext2D, size: ExportCanvasSize): void {
  context.fillStyle = filmFrame.background
  context.fillRect(0, 0, size.width, size.height)
}

export function drawTimelineFrame(input: DrawTimelineFrameInput): void {
  const { context, timeline, frame, size, assets } = input
  context.clearRect(0, 0, size.width, size.height)
  fillFrame(context, size)

  // Image below video. Preparation and drawing consume the same ordered layers.
  for (const { transition, samples } of frameLayers(timeline, frame)) {
    if (transition) {
      fillFrame(context, size)
      drawClipMedia(context, transition.fromClip, size, assets, transition.outgoingOpacity)
      drawClipMedia(context, transition.toClip, size, assets, transition.incomingOpacity)
    } else if (samples.length) drawClipMedia(context, samples[0].clip, size, assets)
  }

  // 文字叠加层（字幕/标题卡）：画在媒体之上，与预览 DOM 共用 textLayout 几何。
  for (const textClip of resolveActiveTextClipsAtFrame(timeline, frame)) {
    drawTextBox(context, textClip, size.width, size.height)
  }
}
