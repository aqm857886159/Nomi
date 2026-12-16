import type { TimelineClip } from '../timeline/timelineTypes'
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

export type PreviewVideoMediaClockBridge = {
  video: HTMLVideoElement | null
  clip: TimelineClip | null
  clipKey: string
  appliedElement: HTMLVideoElement | null
  appliedClipKey: string
  appliedSeekEpoch: number
  pendingMetadataSeek: boolean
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
  return {
    kind: 'media-time',
    frame: resolveTimelineFrameFromMediaTime({
      clip: bridge.clip,
      mediaTimeSeconds: video.currentTime,
      fps,
    }),
  }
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
