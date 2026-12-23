import { describe, expect, it } from 'vitest'
import { advanceTimelinePlayback } from './useTimelinePlaybackClock'
import { createPreviewVideoMediaClockBridge, resolvePreviewMediaClockStatus } from '../preview/previewMediaSync'
import { buildClipPlaybackSyncKey } from '../player/timelinePlayback'
import { createDefaultTimeline } from './kernel/timelineSavedForm'
import { resolveTimelineTransitionsAtFrame } from './timelineTransition'
import type { TimelineClip } from './timelineTypes'

const SAMPLE_VIDEO_CLIP: TimelineClip = {
  id: 'clip-1',
  type: 'video',
  sourceNodeId: 'node-1',
  label: 'Shot 1',
  url: 'nomi-local://shot-1.mp4',
  startFrame: 30,
  endFrame: 120,
  frameCount: 180,
  offsetStartFrame: 15,
  offsetEndFrame: 0,
}

describe('timeline playback clock', () => {
  it('advances one global playhead without resetting at clip boundaries', () => {
    const first = advanceTimelinePlayback({
      currentFrame: 149,
      durationFrame: 780,
      elapsedMs: 50,
      fps: 30,
      fractionalFrames: 0,
    })
    expect(first).toEqual({ frame: 150, fractionalFrames: 0.5, ended: false })

    const second = advanceTimelinePlayback({
      currentFrame: first.frame,
      durationFrame: 780,
      elapsedMs: 50,
      fps: 30,
      fractionalFrames: first.fractionalFrames,
    })
    expect(second).toEqual({ frame: 152, fractionalFrames: 0, ended: false })
  })

  it('clamps to the whole sequence end and reports completion', () => {
    expect(advanceTimelinePlayback({
      currentFrame: 779,
      durationFrame: 780,
      elapsedMs: 100,
      fps: 30,
      fractionalFrames: 0,
    })).toEqual({ frame: 780, fractionalFrames: 0, ended: true })
  })

  it('uses the bound incoming video from the first transparent frame through the 30 fps transition exit', () => {
    const timeline = createDefaultTimeline()
    timeline.fps = 30
    const from = { ...SAMPLE_VIDEO_CLIP, id: 'from', startFrame: 0, endFrame: 45 }
    const to = { ...SAMPLE_VIDEO_CLIP, startFrame: 45, offsetStartFrame: 0 }
    timeline.tracks.find(track => track.id === 'videoTrack')!.clips = [from, to]
    timeline.transitions = [{ type: 'fade', fromClipId: from.id, toClipId: to.id, durationFrames: 15 }]
    const [{ toClip, startFrame, endFrame }] = resolveTimelineTransitionsAtFrame(timeline, 45)
    const video = { currentTime: 0, readyState: 1, seeking: false, paused: false, ended: false } as HTMLVideoElement
    const clipKey = buildClipPlaybackSyncKey(toClip, toClip.url!)
    const bridge = {
      ...createPreviewVideoMediaClockBridge(), video, clip: toClip, clipKey,
      appliedElement: video, appliedClipKey: clipKey, appliedSeekEpoch: 0,
    }
    const read = (playheadFrame: number) => resolvePreviewMediaClockStatus({ bridge, playheadFrame, seekEpoch: 0, fps: timeline.fps })
    expect(read(startFrame)).toEqual({ kind: 'buffering' })
    Object.assign(video, { readyState: 2 })
    expect(read(startFrame)).toEqual({ kind: 'media-time', frame: startFrame })
    video.currentTime = 7 / 30
    expect(read(startFrame)).toEqual({ kind: 'media-time', frame: 52 })
    video.currentTime = 0.5
    expect(read(endFrame - 1)).toEqual({ kind: 'media-time', frame: 60 })
    expect(read(endFrame)).toEqual({ kind: 'media-time', frame: 60 })
  })

  it('switches between wall-clock, buffering pause, and video media-clock master cleanly', () => {
    const bridge = createPreviewVideoMediaClockBridge()
    expect(resolvePreviewMediaClockStatus({ bridge, playheadFrame: 30, seekEpoch: 0, fps: 30 })).toEqual({ kind: 'wall-clock' })

    const video = {
      currentTime: 1.5,
      readyState: 4,
      seeking: false,
      paused: false,
      ended: false,
    } as HTMLVideoElement
    bridge.clip = SAMPLE_VIDEO_CLIP
    bridge.clipKey = 'clip-1|nomi-local://shot-1.mp4|30|15'
    bridge.video = video
    bridge.appliedElement = video
    bridge.appliedClipKey = bridge.clipKey
    bridge.appliedSeekEpoch = 2

    // Active synced video drives timeline frame: startFrame(30) + round(1.5*30) - offsetStartFrame(15) = 60.
    expect(resolvePreviewMediaClockStatus({ bridge, playheadFrame: 45, seekEpoch: 2, fps: 30 })).toEqual({
      kind: 'media-time',
      frame: 60,
    })

    // Unapplied explicit seek holds steady in buffering instead of reading stale currentTime.
    expect(resolvePreviewMediaClockStatus({ bridge, playheadFrame: 45, seekEpoch: 3, fps: 30 })).toEqual({
      kind: 'buffering',
    })

    // Buffering (readyState < 2 or seeking) pauses wall-clock advance.
    Object.assign(video, { readyState: 1 })
    expect(resolvePreviewMediaClockStatus({ bridge, playheadFrame: 45, seekEpoch: 2, fps: 30 })).toEqual({
      kind: 'buffering',
    })
    Object.assign(video, { readyState: 4, seeking: true })
    expect(resolvePreviewMediaClockStatus({ bridge, playheadFrame: 45, seekEpoch: 2, fps: 30 })).toEqual({
      kind: 'buffering',
    })

    // Ended video falls back to wall-clock to clear remaining clip boundary cleanly.
    Object.assign(video, { seeking: false, ended: true })
    expect(resolvePreviewMediaClockStatus({ bridge, playheadFrame: 119, seekEpoch: 2, fps: 30 })).toEqual({
      kind: 'wall-clock',
    })
  })
})
