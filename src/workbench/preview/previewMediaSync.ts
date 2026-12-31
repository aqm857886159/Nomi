import type { TimelineClip } from '../timeline/timelineTypes'
import { clipPlayback } from '../timeline/clipPlayback'
import {
  buildClipPlaybackSyncKey,
  isContinuousClipSplit,
  resolveTimelineFrameFromMediaTime,
  resolveVideoClipMediaTimeSeconds,
} from '../player/timelinePlayback'

const MEDIA_SEEK_EPSILON_SECONDS = 0.001
const MEDIA_VOLUME_EPSILON = 0.001

/**
 * `video.play()` 被拒的原因分流（舞台层与转场层共用这一份）：
 * AbortError = 被我们自己的换源 / 暂停 / 元素卸载打断，不是播不了——换元素后同步逻辑会重新 play，什么都不做；
 * 其余（NotAllowedError、NotSupportedError……）才是真失败，停播并报错。
 */
export function isPlayInterruption(error: unknown): boolean {
  return error instanceof DOMException && error.name === 'AbortError'
}

export type PlaybackMediaClockStatus =
  | { kind: 'wall-clock' }
  | { kind: 'buffering' }
  | { kind: 'media-time'; frame: number }

export type PlaybackRefresh = { now: number; intervalMs: number }

export type PreviewVideoMediaClockBridge = {
  video: HTMLVideoElement | null
  clip: TimelineClip | null
  clipKey: string
  appliedElement: HTMLVideoElement | null
  appliedClipKey: string
  appliedSeekEpoch: number
  pendingMetadataSeek: boolean
  presentedFrame: Pick<VideoFrameCallbackMetadata, 'mediaTime' | 'expectedDisplayTime'> | null
}

export function createPreviewVideoMediaClockBridge(): PreviewVideoMediaClockBridge {
  return {
    video: null,
    clip: null,
    clipKey: '',
    appliedElement: null,
    appliedClipKey: '',
    appliedSeekEpoch: -1,
    pendingMetadataSeek: false,
    presentedFrame: null,
  }
}

export type MediaPlayheadSyncTracker = {
  element: HTMLMediaElement | null
  clip?: TimelineClip | null
  mediaUrl?: string
  clipKey: string
  seekEpoch: number
  wasPlaying: boolean
}

export function createMediaPlayheadSyncTracker(): MediaPlayheadSyncTracker {
  return {
    element: null,
    clip: null,
    mediaUrl: '',
    clipKey: '',
    seekEpoch: -1,
    wasPlaying: false,
  }
}

/**
 * Single shared HTMLMediaElement playhead-seek gate used by main <video>, transition <video>,
 * ClipNodePreview <video>, TimelineMiniPreview <video>, and BGM <audio>.
 *
 * Never assigns `media.currentTime` from wall-clock drift during steady playback (`playing === true`).
 * Writes `media.currentTime` only when paused (`playing === false`), on explicit `seekEpoch` change,
 * discontinuous clip/URL change, element mount/handoff, or paused -> playing transition.
 */
export function syncMediaElementPlayhead(params: {
  media: HTMLMediaElement | null
  clip: TimelineClip | null | undefined
  mediaUrl: string
  playheadFrame: number
  fps: number
  playing: boolean
  seekEpoch: number
  /** 播放中交出画面的出片停在已解码帧。拖动或换源仍需定位到指定帧。 */
  preserveCurrentFrameOnPause?: boolean
  tracker: MediaPlayheadSyncTracker
  bridge?: PreviewVideoMediaClockBridge
  /** 暂停立即执行，起播只在当前定位生效后执行。 */
  syncPlayback?: (media: HTMLMediaElement) => void
}): (() => void) | undefined {
  const { media, clip, mediaUrl, playheadFrame, fps, playing, seekEpoch, tracker, bridge } = params
  const clipKey = buildClipPlaybackSyncKey(clip, mediaUrl)

  if (!media || !clip || !clipKey) {
    tracker.element = null
    tracker.clip = null
    tracker.mediaUrl = ''
    tracker.clipKey = ''
    tracker.seekEpoch = -1
    tracker.wasPlaying = playing
    if (bridge) {
      bridge.video = null
      bridge.appliedElement = null
      bridge.appliedClipKey = ''
      bridge.pendingMetadataSeek = false
    }
    return undefined
  }

  const elementChanged = tracker.element !== media
  const clipChanged = tracker.clipKey !== clipKey
  const seekEpochChanged = tracker.seekEpoch !== seekEpoch
  const previous = tracker.clip
  const seamlessSplit = previous && isContinuousClipSplit(previous, clip, tracker.mediaUrl ?? '', mediaUrl)
  const wasPlayingHere = tracker.wasPlaying && !elementChanged && !seekEpochChanged
  const continuous = playing && wasPlayingHere && (!clipChanged || seamlessSplit)
  const holdCurrentFrame = params.preserveCurrentFrameOnPause && !playing && wasPlayingHere && !clipChanged
  const playbackChanged = elementChanged || clipChanged || playing !== tracker.wasPlaying

  tracker.element = media
  tracker.clip = clip
  tracker.mediaUrl = mediaUrl
  tracker.clipKey = clipKey
  tracker.seekEpoch = seekEpoch
  tracker.wasPlaying = playing

  if (bridge) {
    bridge.video = media as HTMLVideoElement
    bridge.appliedElement = media as HTMLVideoElement
    bridge.appliedClipKey = clipKey
    bridge.appliedSeekEpoch = seekEpoch
  }

  if (continuous) return undefined
  if (elementChanged || clipChanged) {
    const { playbackRate } = clipPlayback(clip)
    if (media.playbackRate !== playbackRate) media.playbackRate = playbackRate
    if (playbackRate !== 1) media.preservesPitch = true
  }
  if (holdCurrentFrame) {
    params.syncPlayback?.(media)
    return undefined
  }

  const nextTime = resolveVideoClipMediaTimeSeconds({ clip, playheadFrame, fps })
  if (!Number.isFinite(nextTime)) return undefined

  const seek = () => {
    if (Math.abs(media.currentTime - nextTime) >= MEDIA_SEEK_EPSILON_SECONDS) media.currentTime = nextTime
  }
  seek()

  // HAVE_NOTHING 只能指定默认起点。元数据到达后再核对实际位置。
  const waitForMetadata = media.readyState === 0 && nextTime > MEDIA_SEEK_EPSILON_SECONDS
  if (bridge) bridge.pendingMetadataSeek = waitForMetadata
  if (playbackChanged && (!playing || !waitForMetadata)) params.syncPlayback?.(media)
  if (!waitForMetadata) return undefined

  let pending = true
  const onLoadedMetadata = () => {
    pending = false
    seek()
    if (bridge) bridge.pendingMetadataSeek = false
    if (playing) params.syncPlayback?.(media)
  }
  media.addEventListener('loadedmetadata', onLoadedMetadata, { once: true })
  return () => {
    media.removeEventListener('loadedmetadata', onLoadedMetadata)
    // 同片段内重新挂载 effect 也必须接续尚未完成的定位。
    if (pending) {
      tracker.element = null
      if (bridge) bridge.pendingMetadataSeek = false
    }
  }
}

/**
 * Pure media-clock state machine for `useTimelinePlaybackClock`:
 * - Non-video / gap / ended video: `'wall-clock'`
 * - Bound <video> pending seek/handoff, seeking, paused, or `readyState < 2`: `'buffering'`
 *   (pauses wall-clock advance instead of racing ahead to trigger decoder flushes)
 * - Playing <video>: `'media-time'` from the incoming clip, even while fully transparent.
 */
export function resolvePreviewMediaClockStatus(params: {
  bridge: PreviewVideoMediaClockBridge
  refresh?: PlaybackRefresh
  playheadFrame: number
  seekEpoch: number
  fps: number
}): PlaybackMediaClockStatus {
  const { bridge, playheadFrame, seekEpoch, fps } = params
  if (!bridge.clip || !bridge.clipKey) {
    return { kind: 'wall-clock' }
  }
  if (playheadFrame < bridge.clip.startFrame || playheadFrame >= bridge.clip.endFrame) {
    return { kind: 'buffering' }
  }
  const video = bridge.video
  if (!video) return { kind: 'buffering' }
  if (
    bridge.appliedElement !== video
    || bridge.appliedClipKey !== bridge.clipKey
    || bridge.appliedSeekEpoch !== seekEpoch
    || bridge.pendingMetadataSeek
  ) {
    return { kind: 'buffering' }
  }
  if (video.ended) return { kind: 'wall-clock' }
  if (video.seeking || video.readyState < 2 || video.paused) {
    return { kind: 'buffering' }
  }
  const clip = bridge.clip
  const currentTime = video.currentTime
  const position = resolveTimelineFrameFromMediaTime({ clip, mediaTimeSeconds: currentTime, fps })
  const { presentedFrame } = bridge
  if (!presentedFrame) return { kind: 'media-time', frame: position }

  // 取整可能提前半帧抵达出点。入片下次刷新才参与合成，若预计出点还隔两次
  // 或更多刷新，本轮先保留末帧。媒体已到出点则直接交接，不等回调。
  const { refresh } = params
  if (position === clip.endFrame && refresh && refresh.intervalMs > 0) {
    const endTime = resolveVideoClipMediaTimeSeconds({ clip, playheadFrame: clip.endFrame, fps })
    const displayEnd = presentedFrame.expectedDisplayTime + (endTime - presentedFrame.mediaTime) * 1000 / clipPlayback(clip).playbackRate
    if (currentTime < endTime && Math.round((displayEnd - refresh.now) / refresh.intervalMs) > 1) {
      return { kind: 'media-time', frame: clip.endFrame - 1 }
    }
  }
  // 视频提交可早于本轮 rAF 读到的媒体位置。片内进度跟上已提交画面，
  // 但预先提交的下一帧不能提前切走当前片段（包括同源拆分）。
  const presented = resolveTimelineFrameFromMediaTime({ clip, mediaTimeSeconds: presentedFrame.mediaTime, fps })
  return { kind: 'media-time', frame: Math.max(position, Math.min(presented, clip.endFrame - 1)) }
}

export function clampMediaVolume(value: number): number {
  return Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 0
}

/** Skip tiny changes between frames but always reach exact silence and unity. */
export function shouldWriteMediaVolume(current: number, target: number): boolean {
  return Math.abs(current - target) > MEDIA_VOLUME_EPSILON ||
    (target === 0 && current !== 0) || (target === 1 && current !== 1)
}

export function syncMediaElementAudio(
  media: HTMLMediaElement,
  nextVolume: number,
  muted: boolean,
): boolean {
  const clamped = clampMediaVolume(nextVolume)
  let changed = false
  if (shouldWriteMediaVolume(media.volume, clamped)) {
    media.volume = clamped
    changed = true
  }
  if (media.muted !== muted) {
    media.muted = muted
    changed = true
  }
  return changed
}
