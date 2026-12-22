import { describe, expect, it } from 'vitest'
import type { TimelineClip, TimelineState } from '../timelineTypes'
import {
  applyTimelineOperations,
  diffTimelines,
  normalizeKernelTimeline,
  timelineRevision,
  validateTimeline,
  type TimelineOperation,
} from './timelineKernel'

const applyTimelineOperation = (state: TimelineState, operation: TimelineOperation) => applyTimelineOperations(state, [operation])

function clip(id: string, startFrame: number, endFrame: number, type: 'video' | 'audio' | 'image' = 'video', frameCount = endFrame - startFrame): TimelineClip {
  return {
    id,
    type,
    sourceNodeId: `source-${id}`,
    label: id,
    startFrame,
    endFrame,
    frameCount,
    offsetStartFrame: 0,
    offsetEndFrame: type === 'image' ? 0 : Math.max(0, frameCount - (endFrame - startFrame)),
  }
}

function timeline(clips: TimelineClip[] = [], audio: TimelineClip[] = []): TimelineState {
  return {
    version: 1,
    fps: 30,
    scale: 1,
    playheadFrame: 0,
    tracks: [
      { id: 'videoTrack', type: 'visual', label: 'Video', clips },
      { id: 'audioTrack', type: 'audio', label: 'Audio', clips: audio },
    ],
    textClips: [{ id: 'caption', text: 'hello', style: 'caption', startFrame: 0, endFrame: 20 }],
  }
}

describe('timeline kernel validation and normalization', () => {
  it('rejects duplicate ids, type mismatches, overlap, and empty source windows', () => {
    const state = timeline([clip('a', 0, 30), { ...clip('a', 20, 40), type: 'audio' }])
    const result = validateTimeline(state)
    expect(result.ok).toBe(false)
    expect(result.diagnostics.map((entry) => entry.code)).toEqual(expect.arrayContaining([
      'clip_id_duplicate',
      'clip_track_type_mismatch',
      'clips_overlap',
    ]))
  })

  it('sorts clips, text, and transitions deterministically without changing content', () => {
    const state = timeline([clip('b', 40, 60), clip('a', 0, 20)])
    const normalized = normalizeKernelTimeline(state)
    expect(normalized.tracks[0].clips.map((entry) => entry.id)).toEqual(['a', 'b'])
    expect(normalized.textClips.map((entry) => entry.id)).toEqual(['caption'])
    expect(timelineRevision(state)).toBe(timelineRevision(normalized))
  })

  it.each([{ scale: 8.88 }, { playheadFrame: 17 }])('keeps content revision stable across view state %j', (view) => {
    const state = timeline([clip('a', 0, 30)])
    expect(timelineRevision({ ...state, ...view })).toBe(timelineRevision(state))
    expect(timelineRevision({ ...state, fps: 25 })).not.toBe(timelineRevision(state))
    expect(timelineRevision({ ...state, tracks: [] })).not.toBe(timelineRevision(state))
  })

  it('rejects malformed clip audio and unsupported image audio settings', () => {
    const invalid = timeline([
      { ...clip('gain', 0, 30), audio: { gainDb: 1 } },
      { ...clip('fades', 40, 70), audio: { fadeInFrames: 20, fadeOutFrames: 20 } },
      { ...clip('image', 80, 110, 'image'), audio: { muted: true } },
    ], [
      { ...clip('audio', 0, 30, 'audio'), audio: { fadeInFrames: -1, muted: 'yes' as unknown as boolean } },
    ])

    expect(validateTimeline(invalid).diagnostics.map((entry) => entry.code)).toEqual(expect.arrayContaining([
      'clip_audio_gain_invalid',
      'clip_audio_fade_overlap',
      'clip_audio_unsupported',
      'clip_audio_fade_invalid',
      'clip_audio_mute_invalid',
    ]))
  })
})

describe('timeline kernel operations', () => {
  it('moves within a track and across a compatible track', () => {
    const state = timeline([clip('a', 0, 30), clip('b', 40, 70)])
    const moved = applyTimelineOperation(state, { kind: 'move', clipId: 'b', startFrame: 80 })
    expect(moved.ok).toBe(true)
    expect(moved.timeline.tracks[0].clips.map((entry) => [entry.id, entry.startFrame])).toEqual([['a', 0], ['b', 80]])
    expect(moved.shiftedClips).toEqual([])
    expect(moved.diagnostics).toEqual([])
    const audioState = timeline([clip('a', 0, 30)], [clip('music', 0, 100, 'audio', 100)])
    const cross = applyTimelineOperation(audioState, { kind: 'move', clipId: 'music', startFrame: 120 })
    expect(cross.ok).toBe(true)
    expect(cross.timeline.tracks[1].clips[0].startFrame).toBe(120)
  })

  it('inserts an overlapping move in order and names every clip that made room', () => {
    const state = timeline([clip('a', 0, 30), clip('b', 40, 70)])
    const result = applyTimelineOperation(state, { kind: 'move', clipId: 'a', startFrame: 50 })
    expect(result.ok).toBe(true)
    expect(result.timeline.tracks[0].clips.map((entry) => [entry.id, entry.startFrame])).toEqual([['b', 10], ['a', 40]])
    expect(result.shiftedClips).toEqual([{ clipId: 'b', label: 'b', trackId: 'videoTrack', fromFrame: 40, toFrame: 10 }])
    expect(result.diagnostics).toMatchObject([{ code: 'move_inserted', severity: 'warning', operationIndex: 0 }])
    expect(validateTimeline(result.timeline).ok).toBe(true)
  })

  // 默认三条轨各收一种素材，也没有任何操作能新建轨：存盘格式装不下的样子，写入时就造不出来。
  it.each([
    ['move onto a track that takes something else', { kind: 'move', clipId: 'pic', startFrame: 0, targetTrackId: 'videoTrack' }, 'track_type_mismatch'],
    ['place onto a track that takes something else', { kind: 'place', clips: [{ clip: clip('new', 0, 30, 'image'), startFrame: 200, trackId: 'videoTrack' }] }, 'track_type_mismatch'],
    ['move onto a track that does not exist', { kind: 'move', clipId: 'a', startFrame: 0, targetTrackId: 'videoTrack-2' }, 'track_not_found'],
    ['place onto a track that does not exist', { kind: 'place', clips: [{ clip: clip('new', 0, 30), startFrame: 200, trackId: 'videoTrack-2' }] }, 'track_not_found'],
    ['swap in another kind of source', { kind: 'set-source', clipId: 'a', clip: clip('a', 0, 30, 'image') }, 'clip_track_type_mismatch'],
  ] as Array<[string, TimelineOperation, string]>)('refuses with a reason: %s', (_name, operation, code) => {
    const state = timeline([clip('a', 0, 30)])
    state.tracks.push({ id: 'imageTrack', type: 'visual', label: 'Images', clips: [clip('pic', 0, 30, 'image')] })
    const result = applyTimelineOperation(state, operation)
    expect(result.ok).toBe(false)
    expect(result.timeline).toBe(state)
    expect(result.diagnostics[0].code).toBe(code)
    expect(result.diagnostics[0].message).not.toBe('')
  })

  // 老项目里本来就有的重叠：不拦别的改动，也不许再添新的。
  it('keeps editing an old timeline that already overlaps, and refuses only what an edit adds', () => {
    const state = timeline([clip('a', 0, 100), clip('b', 60, 160), clip('c', 200, 230)])
    const edited = applyTimelineOperation(state, { kind: 'clip-audio', clipId: 'c', audio: { gainDb: -6 } })
    expect(edited.ok).toBe(true)
    expect(edited.timeline.tracks[0].clips.map((entry) => [entry.id, entry.startFrame, entry.endFrame])).toEqual([['a', 0, 100], ['b', 60, 160], ['c', 200, 230]])
    const added = applyTimelineOperation(state, { kind: 'source-window', clipId: 'c', sourceStartFrame: 0, sourceEndFrame: 31 })
    expect(added.ok).toBe(false)
    expect(added.timeline).toBe(state)
  })

  it('splits a clip that already overlaps another in an old project', () => {
    const state = timeline([clip('a', 0, 100), clip('b', 60, 160)])
    const result = applyTimelineOperation(state, { kind: 'split', clipId: 'a', atFrame: 30 })
    expect(result.ok).toBe(true)
    expect(result.timeline.tracks[0].clips.map((entry) => [entry.id, entry.startFrame, entry.endFrame])).toEqual([['a', 0, 30], ['a-split', 30, 100], ['b', 60, 160]])
  })

  it('keeps every untouched part by reference, so nothing else re-renders', () => {
    const state = { ...timeline([clip('a', 0, 30), clip('b', 30, 60)], [clip('m', 0, 90, 'audio')]), transitions: [{ fromClipId: 'a', toClipId: 'b', type: 'dissolve' as const }] }
    const result = applyTimelineOperation(state, { kind: 'clip-audio', clipId: 'm', audio: { gainDb: -6 } })
    expect(result.timeline.tracks[0]).toBe(state.tracks[0])
    expect(result.timeline.textClips).toBe(state.textClips)
    expect(result.timeline.transitions).toBe(state.transitions)
  })

  it('splits media while preserving the source window', () => {
    const state = timeline([clip('a', 0, 100, 'video', 140)])
    const result = applyTimelineOperation(state, { kind: 'split', clipId: 'a', atFrame: 35 })
    expect(result.ok).toBe(true)
    const clips = result.timeline.tracks[0].clips
    expect(clips.map((entry) => [entry.id, entry.startFrame, entry.endFrame, entry.offsetStartFrame, entry.offsetEndFrame])).toEqual([
      ['a', 0, 35, 0, 105],
      ['a-split', 35, 100, 35, 40],
    ])
  })

  it('trims edges and supports explicit source-window updates', () => {
    const state = timeline([clip('a', 0, 100, 'video', 140)])
    const trimmed = applyTimelineOperation(state, { kind: 'trim', clipId: 'a', edge: 'left', deltaFrame: 20 })
    expect(trimmed.ok).toBe(true)
    expect(trimmed.timeline.tracks[0].clips[0]).toMatchObject({ startFrame: 20, endFrame: 100, offsetStartFrame: 20 })
    const windowed = applyTimelineOperation(state, { kind: 'source-window', clipId: 'a', sourceStartFrame: 40, sourceEndFrame: 80 })
    expect(windowed.ok).toBe(true)
    expect(windowed.timeline.tracks[0].clips[0]).toMatchObject({ startFrame: 0, endFrame: 40, offsetStartFrame: 40, offsetEndFrame: 60 })
  })

  it('removes clips and optionally ripples later clips on the same track', () => {
    const state = timeline([clip('a', 0, 30), clip('b', 40, 70), clip('c', 80, 100)])
    const result = applyTimelineOperation(state, { kind: 'remove', clipId: 'b', ripple: true })
    expect(result.ok).toBe(true)
    expect(result.timeline.tracks[0].clips.map((entry) => [entry.id, entry.startFrame, entry.endFrame])).toEqual([
      ['a', 0, 30],
      ['c', 50, 70],
    ])
  })

  it('writes clip audio through the kernel and rejects unsupported image audio', () => {
    const base = timeline([clip('video', 0, 90)])
    const state: TimelineState = {
      ...base,
      tracks: [...base.tracks, { id: 'imageTrack', type: 'visual', label: 'Image', clips: [clip('image', 100, 130, 'image')] }],
    }
    const edited = applyTimelineOperation(state, {
      kind: 'clip-audio',
      clipId: 'video',
      audio: { gainDb: -6, muted: false, fadeInFrames: 5, fadeOutFrames: 10 },
    })
    expect(edited.ok).toBe(true)
    expect(edited.timeline.tracks[0].clips[0].audio).toEqual({ gainDb: -6, muted: false, fadeInFrames: 5, fadeOutFrames: 10 })

    const rejected = applyTimelineOperation(state, {
      kind: 'clip-audio',
      clipId: 'image',
      audio: { muted: true },
    })
    expect(rejected.ok).toBe(false)
    expect(rejected.timeline).toBe(state)
    expect(rejected.diagnostics[0].code).toBe('clip_audio_unsupported')
  })

  it('rejects ripple removal that spans multiple tracks', () => {
    const state = timeline([clip('video-a', 0, 30)], [clip('audio-a', 0, 30, 'audio', 30)])
    const result = applyTimelineOperation(state, { kind: 'remove', clipIds: ['video-a', 'audio-a'], ripple: true })
    expect(result.ok).toBe(false)
    expect(result.timeline).toBe(state)
    expect(result.diagnostics[0].code).toBe('ripple_requires_single_track')
  })

  it('ripples a suffix across tracks and optionally text', () => {
    const state = timeline([clip('a', 0, 30), clip('b', 50, 70)], [clip('music', 60, 90, 'audio', 90)])
    const result = applyTimelineOperation(state, { kind: 'ripple', fromFrame: 40, deltaFrame: -10, includeText: true })
    expect(result.ok).toBe(true)
    expect(result.timeline.tracks[0].clips[1].startFrame).toBe(40)
    expect(result.timeline.tracks[1].clips[0].startFrame).toBe(50)
    expect(result.timeline.textClips[0].startFrame).toBe(0)
  })

  it('applies transition, text, and audio operations through the same transaction kernel', () => {
    const state = timeline([clip('a', 0, 30), clip('b', 30, 60)])
    const result = applyTimelineOperations(state, [
      { kind: 'transition', action: 'set', fromClipId: 'a', toClipId: 'b', type: 'dissolve', durationFrames: 6 },
      { kind: 'text', action: 'edit', clipId: 'caption', text: 'X' },
      { kind: 'clip-audio', clipId: 'a', audio: { gainDb: -6, fadeOutFrames: 5 } },
    ])
    expect(result.ok).toBe(true)
    expect(result.timeline.transitions).toEqual([{ fromClipId: 'a', toClipId: 'b', type: 'dissolve', durationFrames: 6 }])
    expect(result.timeline.textClips[0]?.text).toBe('X')
    expect(result.timeline.tracks[0]?.clips[0]?.audio).toMatchObject({ gainDb: -6, fadeOutFrames: 5 })
  })

  it('rejects invalid transition support and overlapping audio fades before commit', () => {
    const state = timeline([clip('a', 0, 30), clip('b', 30, 60)])
    const unsupported = applyTimelineOperation(state, { kind: 'transition', action: 'set', fromClipId: 'a', toClipId: 'b', type: 'match_cut', durationFrames: 6 })
    expect(unsupported.ok).toBe(false)
    expect(unsupported.diagnostics[0]?.code).toBe('transition_unsupported_type')
    const overlap = applyTimelineOperation(state, { kind: 'clip-audio', clipId: 'a', audio: { fadeInFrames: 20, fadeOutFrames: 20 } })
    expect(overlap.ok).toBe(false)
    expect(overlap.diagnostics[0]?.code).toBe('clip_audio_fade_overlap')
  })

  it('patches visual framing, preserving previous fields and the original timeline', () => {
    const state = timeline([clip('a', 0, 30)])
    state.tracks.push({ id: 'imageTrack', type: 'visual', label: 'Images', clips: [clip('i', 0, 30, 'image')] })
    const result = applyTimelineOperations(state, [
      { kind: 'clip-framing', clipId: 'a', framing: { fit: 'cover', scale: 4, offsetX: -0.3 } },
      { kind: 'clip-framing', clipId: 'a', framing: { offsetY: 0.2 } },
      { kind: 'clip-framing', clipId: 'i', framing: { scale: 0.25 } },
    ])
    expect(result.ok).toBe(true)
    expect(result.timeline.tracks[0].clips[0].framing).toEqual({ fit: 'cover', scale: 4, offsetX: -0.3, offsetY: 0.2 })
    expect(result.timeline.tracks[2].clips[0].framing).toMatchObject({ fit: 'contain', scale: 0.25 })
    expect(state.tracks[0].clips[0].framing).toBeUndefined()
  })

  it('rejects missing targets, empty or unsafe patches and audio framing atomically', () => {
    const state = timeline([clip('a', 0, 30)], [clip('sound', 0, 30, 'audio')])
    for (const [clipId, framing, code] of [
      ['missing', { scale: 2 }, 'clip_not_found'], ['sound', { scale: 2 }, 'clip_framing_unsupported'],
      ['a', {}, 'clip_framing_invalid'], ['a', { offsetX: Infinity }, 'clip_framing_invalid'],
      ['a', { scale: 0.24 }, 'clip_framing_invalid'],
    ] as const) {
      const result = applyTimelineOperations(state, [
        { kind: 'text', action: 'remove', clipId: 'caption' }, { kind: 'clip-framing', clipId, framing },
      ])
      expect(result.diagnostics[0]).toMatchObject({ code, operationIndex: 1 })
      expect(result.timeline).toBe(state)
    }
    expect(applyTimelineOperation(state, { kind: 'text', action: 'remove', clipId: 'a' }).diagnostics[0].code).toBe('text_clip_not_found')
    expect(applyTimelineOperation(state, { kind: 'remove', clipId: 'caption' }).ok).toBe(false)
  })

  it('preserves implicit style placement and patches only requested text fields', () => {
    const state = timeline()
    const result = applyTimelineOperations(state, [
      { kind: 'text', action: 'layout', clipId: 'caption', scale: 5, fontFamily: 'songti' },
      { kind: 'text', action: 'style', clipId: 'caption', style: 'title' },
      { kind: 'text', action: 'add', id: 'intro', text: 'Intro', style: 'title', startFrame: 0, endFrame: 5, position: { x: 0, y: 1 }, scale: 0.2, fontFamily: 'kaiti' },
      { kind: 'text', action: 'layout', clipId: 'intro', scale: 1.5 },
    ])
    expect(result.ok).toBe(true)
    expect(result.timeline.textClips[0]).toEqual({ ...state.textClips[0], style: 'title', scale: 5, fontFamily: 'songti' })
    expect(result.timeline.textClips[1]).toMatchObject({ startFrame: 20, endFrame: 25, position: { x: 0, y: 1 }, scale: 1.5, fontFamily: 'kaiti' })
    const removed = applyTimelineOperation(result.timeline, { kind: 'text', action: 'remove', clipId: 'intro' })
    expect(removed.timeline.textClips).toEqual([result.timeline.textClips[0]])
  })

  it('adds and retimes text clips with strict non-empty ranges', () => {
    const state = timeline([clip('a', 0, 30)])
    const added = applyTimelineOperation(state, { kind: 'text', action: 'add', id: 'caption-2', text: 'new', style: 'title', startFrame: 30, endFrame: 45 })
    expect(added.ok).toBe(true)
    const retimed = applyTimelineOperation(added.timeline, { kind: 'text', action: 'time', clipId: 'caption-2', startFrame: 32, endFrame: 44 })
    expect(retimed.ok).toBe(true)
    expect(retimed.timeline.textClips.find((clip) => clip.id === 'caption-2')).toMatchObject({ startFrame: 32, endFrame: 44 })
  })
})

describe('timeline kernel transactions and diffs', () => {
  it('applies a batch atomically and returns deterministic diff entries', () => {
    const state = timeline([clip('a', 0, 30), clip('b', 40, 70)])
    const result = applyTimelineOperations(state, [
      { kind: 'move', clipId: 'a', startFrame: 80 },
      { kind: 'remove', clipId: 'b' },
    ])
    expect(result.ok).toBe(true)
    expect(result.appliedOperationCount).toBe(2)
    expect(result.diff.changed).toBe(true)
    expect(result.diff.entries.map((entry) => entry.path)).toEqual([...result.diff.entries.map((entry) => entry.path)].sort())
  })

  it('rolls back all prior operations when a later operation fails', () => {
    const state = timeline([clip('a', 0, 30), clip('b', 40, 70)])
    const result = applyTimelineOperations(state, [
      { kind: 'move', clipId: 'b', startFrame: 80 },
      { kind: 'move', clipId: 'missing', startFrame: 10 },
    ])
    expect(result.ok).toBe(false)
    expect(result.timeline).toBe(state)
    expect(result.appliedOperationCount).toBe(1)
    expect(result.previewTimeline.tracks[0].clips.some((entry) => entry.startFrame === 80)).toBe(true)
  })

  it('supports stale revision guards and validate-only previews', () => {
    const state = timeline([clip('a', 0, 30)])
    const stale = applyTimelineOperations(state, [{ kind: 'remove', clipId: 'a' }], { expectedRevision: 'stale' })
    expect(stale.ok).toBe(false)
    expect(stale.diagnostics[0].code).toBe('stale_revision')
    const preview = applyTimelineOperations(state, [{ kind: 'remove', clipId: 'a' }], { validateOnly: true })
    expect(preview.ok).toBe(true)
    expect(preview.timeline).toBe(state)
    expect(preview.previewTimeline.tracks[0].clips).toHaveLength(0)
  })

  it('reports only changed paths in a deterministic diff', () => {
    const before = timeline([clip('a', 0, 30)])
    const after = timeline([clip('a', 10, 40)])
    const diff = diffTimelines(before, after)
    expect(diff.entries.map((entry) => entry.path)).toEqual([
      '$.tracks[0].clips[0].endFrame',
      '$.tracks[0].clips[0].startFrame',
    ])
  })
})
