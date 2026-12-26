import { describe, expect, it, vi } from 'vitest'
import * as clipAudio from '../clipAudio'
import * as clipFraming from '../clipFraming'
import type { TimelineClip, TimelineState } from '../timelineTypes'
import { looksSame } from './timelineShown'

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
