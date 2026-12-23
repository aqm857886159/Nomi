import { describe, expect, it } from 'vitest'
import { resolveVideoClipMediaTimeSeconds } from '../player/timelinePlayback'
import { createDefaultTimeline } from '../timeline/kernel/timelineSavedForm'
import { resolveTimelineClipPlaybackUrl } from '../timeline/timelinePlaybackUrl'
import { resolveTimelineTransitionsAtFrame } from '../timeline/timelineTransition'
import type { TimelineClip, TimelineTransition } from '../timeline/timelineTypes'
import { createPreviewVideoStagePlanner } from './previewVideoStagePlan'

function clip(id: string, startFrame: number, overrides: Partial<TimelineClip> = {}): TimelineClip {
  return {
    id, type: 'video', label: id, sourceNodeId: 'source', url: 'a.mp4',
    startFrame, endFrame: startFrame + 30, frameCount: 300, offsetStartFrame: startFrame, offsetEndFrame: 0,
    ...overrides,
  }
}

function setup(clips: TimelineClip[], transitions: TimelineTransition[] = []) {
  const timeline = createDefaultTimeline()
  timeline.tracks.find(track => track.id === 'videoTrack')!.clips = clips
  timeline.transitions = transitions
  const plan = createPreviewVideoStagePlanner(timeline)
  return (frame: number, playing = true) => plan(frame, resolveTimelineTransitionsAtFrame(timeline, frame)[0] ?? null, playing)
}

const a = clip('a', 0)
const b = clip('b', 30)
const c = clip('c', 60)
const next = clip('d', 90, { url: 'd.mp4', offsetStartFrame: 15 })

describe('continuous video stage', () => {
  it('keys an entire split run by its first clip and pre-seeks only the first clip of the next segment', () => {
    const plan = setup([next, b, a, c])
    for (const active of [a, b, c]) {
      const frame = active.startFrame + 4
      const { slots, activeVideoSlot } = plan(frame)
      expect(slots).toHaveLength(2)
      expect(slots[0]).toBe(activeVideoSlot)
      expect(activeVideoSlot).toMatchObject({
        segKey: 'seg:a', clip: active, stageRole: 'visible', playing: true, playheadFrame: frame, bindMediaClock: true, opacity: 1,
      })
      expect(slots[1]).toMatchObject({
        segKey: 'seg:d', clip: next, stageRole: 'standby', playing: false, playheadFrame: 90, bindMediaClock: false, opacity: 0,
      })
      expect(resolveVideoClipMediaTimeSeconds({ ...slots[1], fps: 30 })).toBe(0.5)
    }
    expect(plan(90, false).slots.map(s => [s.segKey, s.playing])).toEqual([['seg:d', false]])
  })

  it.each([{ url: 'other.mp4' }, { offsetStartFrame: 29 }, { sourceNodeId: 'other' }, { sourceNodeId: '' }])(
    'starts a new segment for %o', change => {
      const plan = setup([a, { ...b, ...change }])
      expect(plan(0).slots.map(s => s.segKey)).toEqual(['seg:a', 'seg:b'])
      expect(plan(30).activeVideoSlot?.segKey).toBe('seg:b')
    },
  )

  it('compares resolved sources and accepts matching clips without node IDs', () => {
    const saved = new Map([['a.mp4', 'resolved.mp4'], ['alias.mp4', 'resolved.mp4']])
    const resolved = [a, { ...b, url: 'alias.mp4' }].map(item => ({ ...item, url: resolveTimelineClipPlaybackUrl(item, [], saved) }))
    expect(setup(resolved)(30).activeVideoSlot).toMatchObject({ segKey: 'seg:a', url: 'resolved.mp4' })
    expect(setup([a, b].map(item => ({ ...item, sourceNodeId: '' })))(30).activeVideoSlot?.segKey).toBe('seg:a')
  })

  it('holds the upcoming segment through a gap and mounts nothing past the end', () => {
    const plan = setup([a, clip('later', 40, { offsetStartFrame: 30 })])
    expect(plan(29).slots.map(s => s.segKey)).toEqual(['seg:a', 'seg:later'])
    for (const frame of [30, 39]) {
      expect(plan(frame).activeVideoSlot).toBeNull()
      expect(plan(frame).slots).toMatchObject([{
        segKey: 'seg:later', stageRole: 'standby', playheadFrame: 40, playing: false, bindMediaClock: false, opacity: 0,
      }])
    }
    expect(plan(40).activeVideoSlot?.segKey).toBe('seg:later')
    expect(plan(70).slots).toEqual([])
    expect(setup([])(0).slots).toEqual([])
  })

  it.each(['cut', 'match_cut', 'whip_pan', 'fade', 'dissolve'] as const)('ignores non-renderable %s metadata', type => {
    const durationFrames = type === 'fade' || type === 'dissolve' ? 30 : 12
    const plan = setup([a, b], [{ fromClipId: a.id, toClipId: b.id, type, durationFrames }])
    expect(plan(30).slots.map(s => s.segKey)).toEqual(['seg:a'])
  })

  it('uses the first split key for an outgoing tail and starts the next standby after the entire run', () => {
    const plan = setup([a, b, c, next], [{ type: 'fade', fromClipId: 'b', toClipId: 'c' }])
    expect(plan(59).slots.map(s => s.segKey)).toEqual(['seg:a', 'seg:c'])
    expect(plan(60).slots[0]).toMatchObject({ segKey: 'seg:a', clip: b, playheadFrame: 59, playing: false })
    const overlap = clip('overlap', 45, { endFrame: 55, url: 'overlap.mp4' })
    expect(setup([a, b, overlap, next])(0).slots.map(s => s.segKey)).toEqual(['seg:a', 'seg:d'])
  })

  it.each(['dissolve', 'fade'] as const)('splits at a renderable %s, keeps adjacent roles keyed and bounds every frame', type => {
    const plan = setup([a, b, c, next, clip('e', 120)], [
      { type, fromClipId: 'a', toClipId: 'b', durationFrames: 12 },
    ])
    expect(plan(29).slots.map(s => s.segKey)).toEqual(['seg:a', 'seg:b'])
    const { slots, transition, activeVideoSlot } = plan(33)
    expect(slots).toMatchObject([
      { segKey: 'seg:a', clip: a, stageRole: 'standby', playing: false, playheadFrame: 29, bindMediaClock: false, opacity: transition!.outgoingOpacity * (1 - transition!.incomingOpacity) },
      { segKey: 'seg:b', clip: b, stageRole: 'visible', playing: true, playheadFrame: 33, bindMediaClock: true, opacity: 1 },
      { segKey: 'seg:d', clip: next, stageRole: 'standby', playing: false, playheadFrame: 90, bindMediaClock: false, opacity: 0 },
    ])
    expect(activeVideoSlot).toBe(slots[1])
    expect(plan(33, false).slots.every(s => !s.playing)).toBe(true)
    expect(plan(42).slots.map(s => [s.segKey, s.opacity])).toEqual([['seg:b', 1], ['seg:d', 0]])
    for (let frame = 0; frame <= 150; frame++) {
      const state = plan(frame)
      expect(state.slots.length).toBeLessThanOrEqual(state.transition ? 3 : 2)
      expect(new Set(state.slots.map(s => s.segKey)).size).toBe(state.slots.length)
      expect(state.slots.filter(s => s.bindMediaClock)).toHaveLength(frame < 150 ? 1 : 0)
    }
  })
})
