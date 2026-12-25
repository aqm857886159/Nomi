import { describe, expect, it, vi } from 'vitest'
import * as clipAudio from '../clipAudio'
import * as clipFraming from '../clipFraming'
import type { TimelineClip, TimelineState } from '../timelineTypes'
import { followShots } from './timelineFollow'
import { looksSame } from './timelineShown'

type FollowNotes = Parameters<typeof followShots>[2]

function makeClip(index: number): TimelineClip {
  return {
    id: `c-${index}`,
    type: 'video',
    sourceNodeId: `node-${index}`,
    label: `Shot ${index}`,
    url: `nomi-local://clip-${index}.mp4`,
    startFrame: index * 30,
    endFrame: index * 30 + 30,
    offsetStartFrame: 0,
    offsetEndFrame: 30,
    frameCount: 60,
  }
}

function makeTimeline(count: number): TimelineState {
  return {
    version: 1,
    fps: 30,
    scale: 2,
    playheadFrame: 0,
    tracks: [{ id: 'v1', label: 'V1', type: 'visual', clips: Array.from({ length: count }, (_, i) => makeClip(i)) }],
    textClips: [],
    transitions: [],
  }
}

describe('looksSame reference-preserving fast path (#214)', () => {
  it('short-circuits immediately for identical timeline reference', () => {
    const framingSpy = vi.spyOn(clipFraming, 'resolveClipFraming')
    const audioSpy = vi.spyOn(clipAudio, 'resolveClipAudio')
    const timeline = makeTimeline(400)
    framingSpy.mockClear()
    audioSpy.mockClear()

    expect(looksSame(timeline, timeline)).toBe(true)
    expect(framingSpy).not.toHaveBeenCalled()
    expect(audioSpy).not.toHaveBeenCalled()
    framingSpy.mockRestore()
    audioSpy.mockRestore()
  })

  it('stops at the single trimmed clip without normalizing 399 untouched clips', () => {
    const framingSpy = vi.spyOn(clipFraming, 'resolveClipFraming')
    const audioSpy = vi.spyOn(clipAudio, 'resolveClipAudio')
    const before = makeTimeline(400)
    const clips = before.tracks[0]!.clips.slice()
    clips[200] = { ...clips[200]!, endFrame: clips[200]!.endFrame - 5 }
    const after: TimelineState = {
      ...before,
      tracks: [{ ...before.tracks[0]!, clips }],
    }
    framingSpy.mockClear()
    audioSpy.mockClear()

    expect(looksSame(before, after)).toBe(false)
    expect(framingSpy).toHaveBeenCalledTimes(2)
    expect(audioSpy).toHaveBeenCalledTimes(2)
    framingSpy.mockRestore()
    audioSpy.mockRestore()
  })

  it('treats unseen-only or explicit default framing/audio changes as visually identical', () => {
    const before = makeTimeline(10)
    const clips = before.tracks[0]!.clips.slice()
    clips[3] = {
      ...clips[3]!,
      framing: clipFraming.resolveClipFraming(clips[3]!),
      audio: clipAudio.resolveClipAudio(undefined, 30),
    }
    const after: TimelineState = {
      ...before,
      tracks: [{ ...before.tracks[0]!, clips }],
    }
    expect(looksSame(before, after)).toBe(true)

    const unseenClips = clips.slice()
    unseenClips[3] = { ...unseenClips[3]!, unseen: { futureFlag: true } }
    const withUnseen: TimelineState = {
      ...after,
      tracks: [{ ...after.tracks[0]!, clips: unseenClips }],
    }
    expect(looksSame(before, withUnseen)).toBe(true)
  })
})

describe('followShots video-only fast path (#214)', () => {
  it('returns after directly when both timelines are video-only with no text clips and no removed ids', () => {
    const before = makeTimeline(20)
    const clips = before.tracks[0]!.clips.slice()
    clips[5] = { ...clips[5]!, endFrame: clips[5]!.endFrame - 4 }
    const after: TimelineState = { ...before, tracks: [{ ...before.tracks[0]!, clips }] }
    const notes: FollowNotes = { had: new Set(), yielded: new Map() }

    expect(followShots(before, { after, resized: true }, notes)).toBe(after)
    expect(notes.yielded.size).toBe(0)
  })

  it('still falls through when a video clip id is removed while transitions exist', () => {
    const before = makeTimeline(2)
    const after: TimelineState = {
      ...before,
      tracks: [{ ...before.tracks[0]!, clips: [before.tracks[0]!.clips[0]!, { ...before.tracks[0]!.clips[1]!, id: 'c-new' }] }],
      transitions: [{ fromClipId: 'c-0', toClipId: 'c-1', type: 'fade', durationFrames: 6 }],
    }
    const notes: FollowNotes = { had: new Set(), yielded: new Map() }

    const result = followShots(before, { after, resized: true }, notes)
    expect(result.transitions).toEqual([])
  })
})
