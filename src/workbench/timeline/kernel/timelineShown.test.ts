import { describe, expect, it, vi } from 'vitest'
import * as clipAudio from '../clipAudio'
import * as clipFraming from '../clipFraming'
import type { TimelineClip, TimelineState } from '../timelineTypes'
import { resolveFramingTarget } from '../framingTarget'
import { editTimeline } from './timelineKernel'
import { loadTimeline, saveTimeline } from './timelineSavedForm'
import { readTimeline } from './timelineReading'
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

  it.each(['contain', 'cover'] as const)('keeps authored %s distinct across edits, save, reload and aspect changes', (fit) => {
    const source = { ...makeClip(0), sourceAspectRatio: 480 / 832 }
    const { timeline, unread } = loadTimeline({ aspect: '9:16', tracks: [{ id: 'videoTrack', type: 'video', clips: [source] }] })
    const target = (state: TimelineState) => resolveFramingTarget(state, [source.id])?.framing
    expect(target(timeline)?.fit).toBe('cover')
    expect(readTimeline(timeline).tracks.flatMap(track => track.clips)[0].framing.fit).toBe('cover')
    expect(saveTimeline(timeline, unread).tracks.flatMap(track => track.clips ?? [])[0]).not.toHaveProperty('framing')
    const edit = editTimeline(timeline, [{ kind: 'clip-framing', clipId: source.id, framing: { fit } }])
    expect(edit.ok).toBe(true)
    expect(edit.timeline).not.toBe(timeline)
    const reopened = loadTimeline(saveTimeline(edit.timeline, unread)).timeline
    expect(target(reopened)?.fit).toBe(fit)
    expect(readTimeline(reopened, { aspectRatio: '16:9' }).tracks.flatMap(track => track.clips)[0].framing.fit).toBe(fit)
    expect(looksSame(timeline, reopened)).toBe(false)
  })

  it('starts zoom and drag from the actual automatic fit', () => {
    const timeline = loadTimeline({ aspect: '9:16', tracks: [{ id: 'videoTrack', type: 'video', clips: [{ ...makeClip(0), sourceAspectRatio: 480 / 832 }] }] }).timeline
    expect(editTimeline(timeline, [{ kind: 'clip-framing', clipId: 'c-0', framing: { offsetX: 0 } }]).timeline).toBe(timeline)
    const result = editTimeline(timeline, [
      { kind: 'clip-framing', clipId: 'c-0', framing: { scale: 1.25 } },
      { kind: 'clip-framing', clipId: 'c-0', framing: { offsetX: 0.1, offsetY: -0.2 } },
    ])
    expect(result.ok).toBe(true)
    expect(resolveFramingTarget(result.timeline, ['c-0'])?.framing).toEqual({ fit: 'cover', scale: 1.25, offsetX: 0.1, offsetY: -0.2 })
  })

  it('treats unseen-only and explicit default audio changes as identical', () => {
    const before = makeTimeline(10)
    const clips = before.tracks[0]!.clips.slice()
    clips[3] = {
      ...clips[3]!,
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
