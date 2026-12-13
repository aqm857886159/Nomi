import type { TimelineClip } from '../../../electron/shared/timeline/timelineTypes'
import {
  buildClipPlaybackSyncKey,
  resolveTimelineFrameFromMediaTime,
  resolveVideoClipMediaTimeSeconds,
} from '../player/timelinePlayback'

const MEDIA_SEEK_EPSILON_SECONDS = 0.001
const MEDIA_VOLUME_EPSILON = 0.001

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
  hasVideoTransition: boolean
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
    hasVideoTransition: false,
  }
}

export type MediaPlayheadSyncTracker = {
  element: HTMLMediaElement | null
  clipKey: string
  seekEpoch: number
  wasPlaying: boolean
}

export function createMediaPlayheadSyncTracker(): MediaPlayheadSyncTracker {
  return {
    element: null,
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
 * clip/URL identity change, element mount/handoff, or paused -> playing transition.
 */
export function syncMediaElementPlayhead(params: {
  media: HTMLMediaElement | null
  clip: TimelineClip | null | undefined
  mediaUrl: string
  playheadFrame: number
  fps: number
  playing: boolean
  seekEpoch: number
  tracker: MediaPlayheadSyncTracker
  bridge?: PreviewVideoMediaClockBridge
}): (() => void) | undefined {
  const { media, clip, mediaUrl, playheadFrame, fps, playing, seekEpoch, tracker, bridge } = params
  const clipKey = buildClipPlaybackSyncKey(clip, mediaUrl)

  if (!media || !clip || !clipKey) {
    tracker.element = null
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
  const startedPlaying = !tracker.wasPlaying && playing
  const explicitSeek = elementChanged || clipChanged || seekEpochChanged || startedPlaying
  const shouldSync = !playing || explicitSeek

  tracker.element = media
  tracker.clipKey = clipKey
  tracker.seekEpoch = seekEpoch
  tracker.wasPlaying = playing

  if (bridge) {
    bridge.video = media as HTMLVideoElement
    bridge.appliedElement = media as HTMLVideoElement
    bridge.appliedClipKey = clipKey
    bridge.appliedSeekEpoch = seekEpoch
  }

  if (!shouldSync) return undefined

  const nextTime = resolveVideoClipMediaTimeSeconds({ clip, playheadFrame, fps })
  if (!Number.isFinite(nextTime)) return undefined

  if (Math.abs(media.currentTime - nextTime) >= MEDIA_SEEK_EPSILON_SECONDS) {
    media.currentTime = nextTime
  }

  // Per WHATWG HTML §4.8.11.9, setting currentTime while readyState === HAVE_NOTHING (0) is ignored
  // by Chromium until metadata loads. Queue a one-shot loadedmetadata seek for non-zero offsets.
  if (media.readyState === 0 && nextTime > MEDIA_SEEK_EPSILON_SECONDS) {
    if (bridge) bridge.pendingMetadataSeek = true
    const onLoadedMetadata = () => {
      if (
        bridge
        && bridge.appliedElement === media
        && bridge.appliedClipKey === clipKey
        && bridge.appliedSeekEpoch === seekEpoch
      ) {
        bridge.pendingMetadataSeek = false
      }
      if (Math.abs(media.currentTime - nextTime) >= MEDIA_SEEK_EPSILON_SECONDS) {
        media.currentTime = nextTime
      }
    }
    media.addEventListener('loadedmetadata', onLoadedMetadata, { once: true })
    return () => {
      media.removeEventListener('loadedmetadata', onLoadedMetadata)
      if (bridge && bridge.appliedElement === media && bridge.appliedClipKey === clipKey) {
        bridge.pendingMetadataSeek = false
      }
    }
  }

  if (bridge) bridge.pendingMetadataSeek = false
  return undefined
}

/**
 * Pure media-clock state machine for `useTimelinePlaybackClock`:
 * - Non-video / gap / active video transition: `'wall-clock'`
 * - Active single <video> pending seek/handoff, seeking, paused, or `readyState < 2`: `'buffering'`
 *   (pauses wall-clock advance instead of racing ahead to trigger decoder flushes)
 * - Active single <video> playing (`!paused && !seeking && readyState >= 2`): `'media-time'`
 *   driven directly by `<video>.currentTime`.
 */
export function resolvePreviewMediaClockStatus(params: {
  bridge: PreviewVideoMediaClockBridge
  playheadFrame: number
  seekEpoch: number
  fps: number
}): PlaybackMediaClockStatus {
  const { bridge, playheadFrame, seekEpoch, fps } = params
  if (bridge.hasVideoTransition || !bridge.clip || !bridge.clipKey) {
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

/**
 * Idempotent HTMLMediaElement audio property writer: skips DOM writes when computed volume
 * is within 0.001 of current `media.volume` and `media.muted` already matches.
 */
export function syncMediaElementAudio(
  media: HTMLMediaElement,
  nextVolume: number,
  muted: boolean,
): boolean {
  const clamped = Number.isFinite(nextVolume) ? Math.max(0, Math.min(1, nextVolume)) : 0
  let changed = false
  if (Math.abs(media.volume - clamped) > MEDIA_VOLUME_EPSILON) {
    media.volume = clamped
    changed = true
  }
  if (media.muted !== muted) {
    media.muted = muted
    changed = true
  }
  return changed
}
