import { describe, expect, it } from 'vitest'
import type { TimelineClip, TimelineTrack, TimelineTransition } from './timelineTypes'
import {
  groupTimelineTransitionFeedbackByTrack,
  resolveOpenSeams,
  resolveTimelineTransitionFeedback,
} from './timelineVisualFeedback'

function clip(id: string, startFrame: number, endFrame: number, overrides: Partial<TimelineClip> = {}): TimelineClip {
  return {
    id,
    type: 'video',
    sourceNodeId: `node-${id}`,
    label: id,
    startFrame,
    endFrame,
    frameCount: endFrame - startFrame,
    offsetStartFrame: 0,
    offsetEndFrame: 0,
    ...overrides,
  }
}

function track(id: string, clips: TimelineClip[]): TimelineTrack {
  return { id, type: 'visual', label: id, clips }
}

function feedback(tracks: TimelineTrack[], transition: TimelineTransition) {
  return resolveTimelineTransitionFeedback(tracks, [transition])[0]
}

describe('resolveTimelineTransitionFeedback', () => {
  const a = clip('a', 0, 60)
  const b = clip('b', 60, 120)
  const videoTrack = track('video', [a, b])

  it('marks a connected cut as consistent in preview and export', () => {
    expect(feedback([videoTrack], { fromClipId: 'a', toClipId: 'b', type: 'cut' })).toMatchObject({
      placementTrackId: 'video',
      boundaryFrame: 60,
      connected: true,
      reason: null,
    })
  })

  it.each(['dissolve', 'fade'] as const)('marks connected %s as consistent in preview and export', (type) => {
    expect(feedback([videoTrack], { fromClipId: 'a', toClipId: 'b', type, durationFrames: 12 })).toMatchObject({
      connected: true,
      reason: null,
    })
  })

  it.each(['match_cut', 'whip_pan'] as const)('keeps authored %s markers visible but unsupported', (type) => {
    expect(feedback([videoTrack], { fromClipId: 'a', toClipId: 'b', type, durationFrames: 12 })).toMatchObject({
      connected: true,
      reason: 'unsupported_type',
    })
  })

  it('uses the renderer default duration for a supported blend', () => {
    expect(feedback([videoTrack], { fromClipId: 'a', toClipId: 'b', type: 'dissolve' }).durationFrames).toBe(15)
  })

  it('rejects a duration that is not shorter than both clips', () => {
    expect(feedback([videoTrack], { fromClipId: 'a', toClipId: 'b', type: 'fade', durationFrames: 60 })).toMatchObject({
      connected: true,
      reason: 'invalid_duration',
    })
  })

  it('distinguishes gaps, cross-track endpoints, and missing endpoints', () => {
    const gapped = track('gapped', [a, { ...b, startFrame: 80, endFrame: 140 }])
    expect(feedback([gapped], { fromClipId: 'a', toClipId: 'b', type: 'cut' }).reason).toBe('not_contiguous')
    expect(
      feedback([track('one', [a]), track('two', [b])], { fromClipId: 'a', toClipId: 'b', type: 'cut' }).reason,
    ).toBe('different_track')
    expect(feedback([videoTrack], { fromClipId: 'a', toClipId: 'missing', type: 'cut' })).toMatchObject({
      placementTrackId: 'video',
      reason: 'missing_endpoint',
    })
  })

  it('marks a second blend using the same outgoing edge as ambiguous', () => {
    const c = clip('c', 120, 180)
    const resolved = resolveTimelineTransitionFeedback(
      [track('video', [a, b, c])],
      [
        { fromClipId: 'a', toClipId: 'b', type: 'dissolve', durationFrames: 10 },
        { fromClipId: 'a', toClipId: 'b', type: 'fade', durationFrames: 10 },
      ],
    )
    expect(resolved.map((entry) => entry.reason)).toEqual([null, 'duplicate_connection'])
  })

  it('groups visible markers by their deterministic placement track', () => {
    const grouped = groupTimelineTransitionFeedbackByTrack(
      [videoTrack],
      [{ fromClipId: 'a', toClipId: 'b', type: 'dissolve', durationFrames: 8 }],
    )
    expect(grouped.get('video')).toHaveLength(1)
  })
})

describe('resolveOpenSeams', () => {
  const clips = [clip('a', 0, 60), clip('b', 60, 70), clip('c', 70, 130), clip('d', 160, 220)]

  it('只给放得下的那几条缝：没挨着的不算，太短放不下这么长的也不算', () => {
    const seams = (durationFrames?: number) => resolveOpenSeams(track('video', clips), { type: 'dissolve', durationFrames }).map(({ transition }) => `${transition.fromClipId}-${transition.toClipId}`)
    expect(seams(8)).toEqual(['a-b', 'b-c'])
    expect(seams(12)).toEqual([])
    expect(seams()).toEqual(['a-b', 'b-c'])
  })

  it('配乐之间没有转场', () => {
    const music = { ...track('audio', clips.map((item) => ({ ...item, type: 'audio' as const }))), type: 'audio' as const }
    expect(resolveOpenSeams(music, { type: 'dissolve' })).toEqual([])
  })
})
