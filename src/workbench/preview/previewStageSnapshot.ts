import type { TimelineState } from '../../../electron/shared/timeline/timelineTypes'
import { resolveActiveClipsAtFrame, resolveActiveTextClipsAtFrame } from '../../../electron/shared/timeline/timelineMath'
import { resolveTimelineTransitionsAtFrame } from '../timeline/timelineTransition'
import { clipAudioGainAtFrame } from '../../../electron/shared/timeline/clipAudio'

const TRANSITION_PROGRESS_BUCKETS = 60
const AUDIO_GAIN_SCALE = 1000

/**
 * Builds a primitive render key representing only the discrete stage state that requires
 * `PreviewStagePlayer` / `TimelinePreview` to re-render:
 * - active clip IDs (video/image/audio)
 * - quantized audio fade gain (constant outside fade-in/fade-out windows)
 * - active transition visibility & quantized progress bucket
 * - active text clip IDs
 * - explicit `seekEpoch` (user scrub/step/jump) and `playing` state
 * - exact frame only while paused (`!playing`)
 *
 * Returning a primitive string allows Zustand's `Object.is` selector check to skip React
 * re-renders completely during steady single-clip playback.
 */
export function buildPreviewStageRenderKey(params: {
  timeline: TimelineState
  playheadFrame: number
  seekEpoch: number
  playing: boolean
}): string {
  const { timeline, playheadFrame, seekEpoch, playing } = params
  const activeClips = resolveActiveClipsAtFrame(timeline, playheadFrame)
  const clipsKey = activeClips
    .map((clip) => {
      if (clip.type === 'image') return `i:${clip.id}`
      const gainBucket = Math.round(clipAudioGainAtFrame(clip, playheadFrame) * AUDIO_GAIN_SCALE)
      return `${clip.type[0]}:${clip.id}:${gainBucket}`
    })
    .join(',')
  const transitions = resolveTimelineTransitionsAtFrame(timeline, playheadFrame)
  const transitionsKey = transitions
    .map((item) => `${item.transition.fromClipId}>${item.transition.toClipId}:${Math.round(item.progress * TRANSITION_PROGRESS_BUCKETS)}`)
    .join(',')
  const textKey = resolveActiveTextClipsAtFrame(timeline, playheadFrame)
    .map((clip) => clip.id)
    .join(',')
  const pausedFrame = playing ? -1 : playheadFrame
  return `${playing ? 1 : 0}|${seekEpoch}|${pausedFrame}|${clipsKey}|${transitionsKey}|${textKey}`
}
