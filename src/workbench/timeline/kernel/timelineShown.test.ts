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

describe('followShots general per-changed-shot fast path (#214)', () => {
  function makeMixedTimeline(count: number): TimelineState {
    const videos = Array.from({ length: count }, (_, i) => ({
      ...makeClip(i),
      startFrame: i * 60,
      endFrame: i * 60 + 60,
      offsetEndFrame: 0,
      frameCount: 60,
    }))
    const textClips = Array.from({ length: count }, (_, i) => ({
      id: `cap-${i}`,
      text: `Line ${i}`,
      style: 'caption' as const,
      startFrame: i * 60 + 6,
      endFrame: i * 60 + 54,
    }))
    const bgm: TimelineClip = {
      id: 'bgm-0',
      type: 'audio',
      sourceNodeId: 'bgm-src',
      label: 'BGM',
      url: 'nomi-local://bgm.mp3',
      startFrame: 0,
      endFrame: count * 60,
      offsetStartFrame: 0,
      offsetEndFrame: 0,
      frameCount: count * 60,
    }
    return {
      version: 1,
      fps: 24,
      scale: 2,
      playheadFrame: 0,
      tracks: [
        { id: 'v1', label: 'V1', type: 'visual', clips: videos },
        { id: 'a1', label: 'A1', type: 'audio', clips: [bgm] },
      ],
      textClips,
      transitions: [],
    }
  }

  it('returns after directly on mixed film (video + captions + BGM) when trim does not touch owned caption', () => {
    const before = makeMixedTimeline(40)
    const clips = before.tracks[0]!.clips.slice()
    clips[5] = { ...clips[5]!, endFrame: clips[5]!.endFrame - 4 }
    const after: TimelineState = { ...before, tracks: [{ ...before.tracks[0]!, clips }, before.tracks[1]!] }
    const notes: FollowNotes = { had: new Set(), yielded: new Map() }

    const result = followShots(before, { after, resized: true }, notes)
    expect(result).toBe(after)
    expect(result.tracks[1]).toBe(before.tracks[1])
    expect(notes.yielded.size).toBe(0)
  })

  it('trims only the owned caption (#249 fitCaption) while preserving all other captions and BGM by reference', () => {
    const before = makeMixedTimeline(20)
    const clips = before.tracks[0]!.clips.slice()
    // Shot 0 is [0, 60], caption 0 is [6, 54]. Shrink shot 0 to [0, 36] -> caption 0 trims to [6, 36].
    clips[0] = { ...clips[0]!, endFrame: 36 }
    const after: TimelineState = { ...before, tracks: [{ ...before.tracks[0]!, clips }, before.tracks[1]!] }
    const notes: FollowNotes = { had: new Set(), yielded: new Map() }

    const result = followShots(before, { after, resized: true }, notes)
    expect(result.tracks).toBe(after.tracks)
    expect(result.textClips[0]).toEqual({ ...before.textClips[0]!, startFrame: 6, endFrame: 36 })
    for (let i = 1; i < before.textClips.length; i += 1) {
      expect(result.textClips[i]).toBe(before.textClips[i])
    }
    expect(notes.yielded.get('cap-0')).toBe('shortened')
    expect(notes.yielded.size).toBe(1)
  })

  it('matches full followShots when a caption owned by a shifted shot collides with a neighbor', () => {
    const before = makeMixedTimeline(3)
    // Shift shot 0 right into gap/neighbor territory so caption 0 collides with caption 1 -> falls through cleanly.
    const clips = before.tracks[0]!.clips.slice()
    clips[0] = { ...clips[0]!, startFrame: 50, endFrame: 110 }
    const after: TimelineState = { ...before, tracks: [{ ...before.tracks[0]!, clips }, before.tracks[1]!] }
    const notes: FollowNotes = { had: new Set(), yielded: new Map() }

    const result = followShots(before, { after, resized: true }, notes)
    expect(result.textClips[0]!.endFrame).toBeLessThanOrEqual(result.textClips[1]!.startFrame)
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
