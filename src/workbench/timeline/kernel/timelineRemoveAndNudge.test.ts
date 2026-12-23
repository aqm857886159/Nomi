import { describe, expect, it } from 'vitest'
import type { TimelineClip, TimelineTransition } from '../timelineTypes'
import { clipsOfNodes } from '../timelineDetachedClips'
import { editTimeline, validateTimeline } from './timelineKernel'
import { loadTimeline, type KernelTimeline } from './timelineSavedForm'

function clip(id: string, startFrame: number, endFrame: number): TimelineClip {
  return {
    id,
    type: 'video',
    sourceNodeId: id,
    label: id,
    startFrame,
    endFrame,
    frameCount: endFrame - startFrame,
    offsetStartFrame: 0,
    offsetEndFrame: 0,
  }
}

const timeline = (clips: TimelineClip[], transitions?: TimelineTransition[]): KernelTimeline =>
  loadTimeline({ tracks: [{ id: 'videoTrack', type: 'video', clips }], ...(transitions ? { transitions } : {}) }).timeline
const remove = (state: KernelTimeline, clipIds: string[]) => editTimeline(state, [{ kind: 'remove', clipIds }]).timeline
const videoClips = (state: KernelTimeline) => state.tracks.find((track) => track.id === 'videoTrack')!.clips

describe('remove clip drops transitions referencing the removed clip', () => {
  const transition = (fromClipId: string, toClipId: string): TimelineTransition => ({ fromClipId, toClipId, type: 'dissolve' })

  it('clears transitions whose fromClipId/toClipId matches', () => {
    const base = timeline([clip('a', 0, 90), clip('b', 90, 180), clip('c', 180, 270)], [transition('a', 'b'), transition('b', 'c')])
    const after = remove(base, ['b'])
    expect(after.transitions).toEqual([])
  })

  it('keeps untouched transitions and keeps the original reference when nothing matches', () => {
    const base = timeline([clip('a', 0, 90), clip('b', 90, 180), clip('c', 180, 270)], [transition('a', 'b')])
    const after = remove(base, ['c'])
    expect(after.transitions).toBe(base.transitions)
  })

  it('clears transitions for all removed ids', () => {
    const base = timeline([clip('a', 0, 90), clip('b', 90, 180), clip('c', 180, 270)], [transition('a', 'b'), transition('b', 'c')])
    const after = remove(base, ['a', 'b'])
    expect(after.transitions).toEqual([])
  })

  it('clears transitions of the clips of a deleted canvas node (reconciliation path)', () => {
    const base = timeline([clip('a', 0, 90), clip('b', 90, 180), clip('c', 180, 270)], [transition('a', 'b'), transition('b', 'c')])
    const after = remove(base, clipsOfNodes(base, ['a'])!.clips.map((entry) => entry.clip.id))
    expect(after.transitions).toEqual([transition('b', 'c')])
  })
})

describe('timeline clip placement strategy', () => {
  const nudge = (state: KernelTimeline, clipId: string, deltaFrame: number) =>
    editTimeline(state, [{ kind: 'move', clipId, startFrame: videoClips(state).find((entry) => entry.id === clipId)!.startFrame + deltaFrame }]).timeline

  it('nudges by the same rule as dragging: free frames move it, a neighbour keeps it in place', () => {
    const before = timeline([clip('a', 0, 90), clip('b', 90, 180), clip('c', 200, 290)])
    expect(videoClips(nudge(before, 'b', 5)).map((entry) => [entry.id, entry.startFrame])).toEqual([['a', 0], ['b', 95], ['c', 200]])
    expect(nudge(before, 'b', -1)).toBe(before) // 前面紧挨着：停在原处，不往反方向跳
    expect(videoClips(nudge(before, 'b', 30)).map((entry) => [entry.id, entry.startFrame])).toEqual([['a', 0], ['b', 110], ['c', 200]])
  })

  it('nudging a clip that overlapped its neighbour in an old project leaves no overlap', () => {
    const before = timeline([clip('a', 0, 90), clip('b', 90, 180), clip('c', 170, 260)])
    expect(validateTimeline(before).ok).toBe(false)
    const after = nudge(before, 'b', -1)
    expect(validateTimeline(after).ok).toBe(true)
    expect(videoClips(after).map((entry) => entry.endFrame - entry.startFrame)).toEqual([90, 90, 90])
  })

  it('duplicates into the nearest legal slot when the preferred append position is occupied', () => {
    const before = timeline([clip('a', 0, 90), clip('b', 90, 180), clip('c', 170, 260)])
    const after = editTimeline(before, [{ kind: 'duplicate', clipId: 'b' }]).timeline
    const copy = videoClips(after).find((entry) => entry.id === 'b-copy')!
    expect(copy.startFrame).toBe(260)
    expect(copy.endFrame).toBe(350)
  })
})
