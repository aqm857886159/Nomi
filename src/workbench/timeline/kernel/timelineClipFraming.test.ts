import { describe, expect, it } from 'vitest'
import type { ClipFraming } from '../clipFraming'
import type { TimelineClip } from '../timelineTypes'
import { editTimeline } from './timelineKernel'
import { loadTimeline, type KernelTimeline } from './timelineSavedForm'

function clip(id: string): TimelineClip {
  return {
    id,
    type: 'image',
    sourceNodeId: `node-${id}`,
    label: id,
    startFrame: 0,
    endFrame: 30,
    frameCount: 30,
    offsetStartFrame: 0,
    offsetEndFrame: 30,
  }
}

const timeline = (clips: object[]): KernelTimeline =>
  loadTimeline({ tracks: [{ id: 'imageTrack', type: 'image', label: '图片轨', clips }] }).timeline
const framingsOf = (state: KernelTimeline) => state.tracks.flatMap((track) => track.clips).map((item) => item.framings)
const setFraming = (state: KernelTimeline, clipId: string, framing: Partial<ClipFraming>) =>
  editTimeline(state, [{ kind: 'clip-framing', clipId, framing }])
const setClipFraming = (state: KernelTimeline, clipId: string, framing: Partial<ClipFraming>) => setFraming(state, clipId, framing).timeline

describe('clip-framing：画面取景', () => {
  it('writes a full sanitized framing onto the target clip, leaving others untouched', () => {
    const base = timeline([clip('a'), { ...clip('b'), startFrame: 30, endFrame: 60 }])
    const next = setClipFraming(base, 'a', { fit: 'cover' })
    expect(next).not.toBe(base)
    expect(framingsOf(next)).toEqual([{ '16:9': { fit: 'cover', scale: 1, offsetX: 0, offsetY: 0 } }, undefined])
  })

  it('merges a patch onto an existing framing', () => {
    const base = setClipFraming(timeline([clip('a')]), 'a', { fit: 'cover', scale: 2 })
    const next = setClipFraming(base, 'a', { offsetX: 0.3 })
    expect(framingsOf(next)[0]?.['16:9']).toEqual({ fit: 'cover', scale: 2, offsetX: 0.3, offsetY: 0 })
  })

  it('never holds a scale outside the preview range: an edit is refused with a reason, a saved file is clamped', () => {
    const base = timeline([clip('a')])
    const refused = setFraming(base, 'a', { scale: 99 })
    expect(refused.timeline).toBe(base)
    expect(refused.diagnostics[0].code).toBe('clip_framing_invalid')
    const opened = timeline([{ ...clip('a'), framing: { fit: 'cover', scale: 99, offsetX: 0, offsetY: 0 } }])
    expect(framingsOf(opened)[0]?.['16:9']?.scale).toBe(4)
  })

  it('returns the same reference when the framing does not change', () => {
    const base = setClipFraming(timeline([clip('a')]), 'a', { fit: 'cover' })
    const next = setClipFraming(base, 'a', { fit: 'cover' })
    expect(next).toBe(base)
  })

  it('returns the same reference when the clip id is missing', () => {
    const base = timeline([clip('a')])
    expect(setClipFraming(base, 'nope', { fit: 'cover' })).toBe(base)
    expect(setClipFraming(base, '', { fit: 'cover' })).toBe(base)
  })
})
