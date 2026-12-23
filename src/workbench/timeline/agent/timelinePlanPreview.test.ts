import { describe, expect, it } from 'vitest'
import { previewTimelinePlan, timelineEditBands, timelinePlanOperations } from './timelinePlanPreview'
import { timelinePlanLines } from './timelinePlanSummary'
import type { TimelineState } from '../timelineTypes'

const clip = (id: string, label: string, startFrame: number, endFrame: number): TimelineState['tracks'][number]['clips'][number] => ({
  id,
  type: 'video',
  sourceNodeId: `node-${id}`,
  label,
  startFrame,
  endFrame,
  frameCount: endFrame - startFrame,
  offsetStartFrame: 0,
  offsetEndFrame: 0,
})

const timeline = (): TimelineState => ({
  version: 1,
  fps: 30,
  scale: 1,
  playheadFrame: 0,
  tracks: [
    { id: 'imageTrack', type: 'visual', label: '图片轨', clips: [] },
    { id: 'videoTrack', type: 'visual', label: '视频轨', clips: [clip('clip-a', '开场', 0, 60), clip('clip-b', '推门', 60, 120)] },
    { id: 'audioTrack', type: 'audio', label: '音频轨', clips: [] },
  ],
  textClips: [{ id: 'caption-2', text: '旧字幕', style: 'caption', startFrame: 60, endFrame: 90 }],
  transitions: [],
})

// 色带是「改完之后」画的：拿改动前和内核真应用出来的结果对比。
const bandsAfter = (operations: ReturnType<typeof timelinePlanOperations>) => {
  const before = timeline()
  const preview = previewTimelinePlan(before, operations)
  return preview ? timelineEditBands(before, preview, operations) : []
}

describe('timeline edit highlight', () => {
  it('rejects operation shapes the kernel cannot execute instead of drawing something', () => {
    expect(timelinePlanOperations(undefined)).toEqual([])
    expect(timelinePlanOperations([{ kind: 'teleport' }])).toEqual([])
    expect(timelinePlanOperations([{ kind: 'remove', clipId: 'clip-a' }])).toHaveLength(1)
  })

  it('keeps recognized entries and highlights framing, layout, font and text removal', () => {
    const frame = { kind: 'clip-framing', clipId: 'clip-b', framing: { fit: 'cover' } }
    for (const patch of [{ position: { x: 0.3, y: 0.7 } }, { scale: 2 }, { fontFamily: 'songti' }]) {
      const layout = { kind: 'text', action: 'layout', clipId: 'caption-2', ...patch }
      const ops = timelinePlanOperations([frame, { kind: 'future' }, { kind: 'text', action: 'layout' }, layout])
      expect(ops).toEqual([frame, layout])
      expect(bandsAfter(ops)).toEqual([
        { kind: 'changed', clipId: 'clip-b', startFrame: 60, endFrame: 120 },
        { kind: 'changed', clipId: 'caption-2', startFrame: 60, endFrame: 90 },
      ])
    }
    expect(bandsAfter([{ kind: 'text', action: 'remove', clipId: 'caption-2' }]))
      .toEqual([{ kind: 'removed', clipId: 'caption-2', startFrame: 60, endFrame: 61 }])
  })

  it('marks a trimmed clip at its new length and a removed clip as a one-frame mark at the cut', () => {
    expect(bandsAfter(timelinePlanOperations([{ kind: 'trim', clipId: 'clip-b', edge: 'right', deltaFrame: -15 }])))
      .toEqual([{ kind: 'changed', clipId: 'clip-b', startFrame: 60, endFrame: 105 }])
    expect(bandsAfter(timelinePlanOperations([{ kind: 'remove', clipIds: ['clip-a'] }]))[0])
      .toEqual({ kind: 'removed', clipId: 'clip-a', startFrame: 0, endFrame: 1 })
  })

  it('marks clips that only moved when nothing else changed', () => {
    expect(bandsAfter(timelinePlanOperations([{ kind: 'move', clipId: 'clip-b', startFrame: 300 }])).map((band) => band.clipId))
      .toContain('clip-b')
    expect(timelineEditBands(timeline(), timeline(), [])).toEqual([])
  })

  // 三段挨着：开场 0–60、推门 60–120、回望 120–180。
  const threeClips = (): TimelineState => {
    const state = timeline()
    state.tracks[1]!.clips.push(clip('clip-c', '回望', 120, 180))
    return state
  }
  const marksAfter = (operations: unknown[], before = threeClips()) => {
    const parsed = timelinePlanOperations(operations)
    expect(parsed).toHaveLength(operations.length)
    return timelineEditBands(before, previewTimelinePlan(before, parsed)!, parsed).map(band => [band.kind, band.clipId, band.startFrame])
  }

  it('marks the clip the Agent moved even when the same turn removed and added, not the ones pushed along', () => {
    expect(marksAfter([
      { kind: 'remove', clipIds: ['clip-a'], ripple: true },
      { kind: 'move', clipId: 'clip-c', startFrame: 300 },
      { kind: 'text', action: 'add', id: 'intro', text: 'Intro', style: 'title', startFrame: 400, endFrame: 430 },
    ])).toEqual([['removed', 'clip-a', 0], ['changed', 'clip-c', 300], ['added', 'intro', 400]])
    // 只删开头：后面两段前移、字幕跟着走，一处都不算它挪的。
    expect(marksAfter([{ kind: 'remove', clipIds: ['clip-a'], ripple: true }])).toEqual([['removed', 'clip-a', 0]])
  })

  it('puts the earliest mark, where the playhead lands, on a clip moved to the opening', () => {
    expect(marksAfter([
      { kind: 'move', clipId: 'clip-c', startFrame: 0 },
      { kind: 'text', action: 'add', id: 'intro', text: 'Intro', style: 'title', startFrame: 400, endFrame: 430 },
    ])[0]).toEqual(['changed', 'clip-c', 0])
  })

  it('marks a named caption retime and a clip moved to another track at the same time', () => {
    const before = threeClips()
    before.tracks[1]!.clips[2]!.type = 'image'
    expect(marksAfter([
      { kind: 'text', action: 'time', clipId: 'caption-2', startFrame: 120, endFrame: 150 },
      { kind: 'move', clipId: 'clip-c', startFrame: 120, targetTrackId: 'imageTrack' },
    ], before)).toEqual([['changed', 'caption-2', 120], ['changed', 'clip-c', 120]])
  })

  it('marks where an asked-for shift starts, not every clip after it', () => {
    expect(marksAfter([{ kind: 'ripple', fromFrame: 60, deltaFrame: 30, trackId: 'videoTrack' }])).toEqual([['changed', 'clip-b', 90]])
  })

  it('places a new transition on the incoming clip head for its own duration', () => {
    const bands = bandsAfter(timelinePlanOperations([
      { kind: 'transition', action: 'set', fromClipId: 'clip-a', toClipId: 'clip-b', type: 'dissolve', durationFrames: 12 },
    ]))
    expect(bands).toEqual([{ kind: 'added', clipId: 'clip-b', startFrame: 60, endFrame: 72 }])
  })

  it('reports settings-only edits as a change over the clip rather than as geometry', () => {
    const bands = bandsAfter(timelinePlanOperations([
      { kind: 'clip-audio', clipId: 'clip-b', audio: { gainDb: -6, fadeOutFrames: 15 } },
      { kind: 'text', action: 'edit', clipId: 'caption-2', text: 'X' },
    ]))
    expect(bands).toEqual([
      { kind: 'changed', clipId: 'clip-b', startFrame: 60, endFrame: 120 },
      { kind: 'changed', clipId: 'caption-2', startFrame: 60, endFrame: 90 },
    ])
  })

  it('marks nothing when the plan would be rejected by the kernel', () => {
    expect(bandsAfter(timelinePlanOperations([
      { kind: 'transition', action: 'set', fromClipId: 'clip-a', toClipId: 'missing', type: 'dissolve', durationFrames: 6 },
    ]))).toEqual([])
  })
})

describe('timeline plan summary', () => {
  // The card must never show raw operation JSON, so the assertion here is that
  // every line resolves a key and carries the user-facing unit, not frames.
  const t = (key: string, values?: Record<string, unknown>): string => `${key}(${JSON.stringify(values ?? {})})`

  it('describes placed time and actual text settings in review order', () => {
    const lines = timelinePlanLines([
      { kind: 'text', action: 'add', id: 'intro', text: 'Intro', style: 'title', startFrame: 85, endFrame: 100, scale: 1.2 },
      { kind: 'text', action: 'layout', clipId: 'intro', fontFamily: 'yuanti' },
      { kind: 'clip-framing', clipId: 'clip-b', framing: { fit: 'cover', offsetX: -0.2 } },
      { kind: 'text', action: 'remove', clipId: 'caption-2' },
    ], timeline(), timeline(), t)
    expect(lines[0].text).toContain('0:03.00')
    expect(lines[0].text).toContain('120%')
    expect(lines[1].text).toContain('Intro')
    expect(lines[1].text).toContain('fonts.yuanti')
    expect(lines[2].text).toContain('-20%')
    expect(lines[3].text).toContain('textRemove')
  })

  it('names the clip the user sees and states durations in seconds', () => {
    const lines = timelinePlanLines(timelinePlanOperations([
      { kind: 'trim', clipId: 'clip-b', edge: 'right', deltaFrame: -15 },
      { kind: 'transition', action: 'set', fromClipId: 'clip-a', toClipId: 'clip-b', type: 'dissolve', durationFrames: 12 },
      { kind: 'text', action: 'edit', clipId: 'caption-2', text: 'X' },
      { kind: 'clip-audio', clipId: 'clip-b', audio: { gainDb: -6, fadeOutFrames: 15 } },
    ]), timeline(), timeline(), t)
    expect(lines[0]?.text).toContain('trimShortenEnd')
    expect(lines[0]?.text).toContain('"clip":"推门"')
    expect(lines[0]?.text).toContain('"seconds":"0.50"')
    expect(lines[1]?.text).toContain('transitionSet')
    expect(lines[2]?.text).toContain('"text":"X"')
    expect(lines[3]?.text).toContain('audioGain')
    expect(lines[3]?.text).toContain('audioFadeOut')
    expect(lines.every((line) => line.technical.startsWith('{'))).toBe(true)
  })
})
