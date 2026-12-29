import { describe, it, expect } from 'vitest'
import type { TimelineClip } from '../timelineTypes'
import { clipsOfNodes } from '../timelineDetachedClips'
import { editTimeline } from './timelineKernel'
import { loadTimeline, type KernelTimeline } from './timelineSavedForm'

function clip(id: string, start: number, end: number, type: TimelineClip['type'] = 'image'): TimelineClip {
  return {
    id, type, sourceNodeId: `node-${id}`, label: id,
    startFrame: start, endFrame: end, frameCount: end - start,
    offsetStartFrame: 0, offsetEndFrame: 0,
  }
}

function timeline(imageClips: TimelineClip[], videoClips: TimelineClip[] = []): KernelTimeline {
  return loadTimeline({
    tracks: [
      { id: 'imageTrack', type: 'image', label: '图片轨', clips: imageClips },
      { id: 'videoTrack', type: 'video', label: '媒体轨', clips: videoClips },
    ],
  }).timeline
}

const shift = (t: KernelTimeline, clipIds: string[], deltaFrame: number) => editTimeline(t, [{ kind: 'shift', clipIds, deltaFrame }]).timeline
const startOf = (t: KernelTimeline, id: string) => t.tracks.flatMap((track) => track.clips).find((c) => c.id === id)!.startFrame

describe('shift：选中的几段一起平移，碰到没选中的就停', () => {
  it('无非选中阻挡时，正向 delta 原样通过', () => {
    expect(startOf(shift(timeline([clip('a', 0, 30)]), ['a'], 50), 'a')).toBe(50)
  })

  it('夹住正向位移，使选中不越过右侧非选中 clip', () => {
    const t = timeline([clip('a', 0, 30), clip('b', 60, 90)]) // b 非选中，在右侧
    // a 想右移 100，但 b.start=60，a.end=30 → 最多 +30 顶到 b
    const next = shift(t, ['a'], 100)
    expect(startOf(next, 'a')).toBe(30)
    expect(startOf(next, 'b')).toBe(60)
  })

  it('夹住负向位移，不越过 0 也不压非选中左邻', () => {
    expect(startOf(shift(timeline([clip('a', 50, 80)]), ['a'], -100), 'a')).toBe(0) // 顶到 0
    expect(startOf(shift(timeline([clip('x', 0, 20), clip('a', 50, 80)]), ['a'], -100), 'a')).toBe(20)
  })

  it('成组：取所有成员中最紧的边界', () => {
    const t = timeline([clip('a', 0, 30), clip('b', 40, 70), clip('x', 80, 100)]) // x 非选中
    // 组 {a,b} 右移：b.end=70，x.start=80 → 整组最多 +10
    const next = shift(t, ['a', 'b'], 100)
    expect([startOf(next, 'a'), startOf(next, 'b'), startOf(next, 'x')]).toEqual([10, 50, 80])
  })

  it('跨轨一起平移，保持各自的可见时长', () => {
    const a = clip('a', 50, 80) // 垫在 b 下面
    const b = clip('b', 40, 100, 'video')
    const t = timeline([a], [b])
    const next = shift(t, ['a', 'b'], 10)
    const na = next.tracks[0].clips.find((c) => c.id === 'a')!
    const nb = next.tracks[1].clips.find((c) => c.id === 'b')!
    expect([na.startFrame, na.endFrame]).toEqual([60, 90])   // 时长 30 不变
    expect([nb.startFrame, nb.endFrame]).toEqual([50, 110])  // 时长 60 不变
  })

  it('什么都没选、或一步都挪不动时原样返回（引用不变）', () => {
    const t = timeline([clip('a', 0, 30)])
    expect(shift(t, [], 10)).toBe(t)
    expect(shift(t, ['a'], -10)).toBe(t)
  })
})

const removeClips = (t: KernelTimeline, clipIds: string[]) => editTimeline(t, [{ kind: 'remove', clipIds }]).timeline

describe('remove：批量删除', () => {
  it('批量删除多个 clip（跨轨）', () => {
    const t = timeline([clip('a', 0, 30), clip('b', 40, 70)], [clip('c', 0, 50, 'video')])
    const next = removeClips(t, ['a', 'c'])
    expect(next.tracks[0].clips.map((c) => c.id)).toEqual(['b'])
    expect(next.tracks[1].clips.map((c) => c.id)).toEqual([])
  })

  it('空 ids 原样返回（引用不变）', () => {
    const t = timeline([clip('a', 0, 30)])
    expect(removeClips(t, [])).toBe(t)
  })
})

describe('删画布节点时从时间轴摘下它的片段', () => {
  // clip() 的 sourceNodeId = node-<id>，据此构造删节点对账场景
  const detach = (t: KernelTimeline, nodeIds: string[]) => removeClips(t, clipsOfNodes(t, nodeIds)!.clips.map((entry) => entry.clip.id))

  it('删画布节点 → 移除时间轴上所有引用该 sourceNodeId 的 clip（跨轨、含同节点多产物）', () => {
    const keep = clip('keep', 0, 30) // sourceNodeId=node-keep
    // 同一节点 node-x 的两段产物，分别落图片轨/媒体轨
    const xImg = { ...clip('x-img', 40, 70), sourceNodeId: 'node-x' }
    const xVid = { ...clip('x-vid', 0, 50, 'video'), sourceNodeId: 'node-x' }
    const t = timeline([keep, xImg], [xVid])
    const next = detach(t, ['node-x'])
    expect(next.tracks[0].clips.map((c) => c.id)).toEqual(['keep'])
    expect(next.tracks[1].clips.map((c) => c.id)).toEqual([])
  })

  it('批量删多个节点', () => {
    const a = { ...clip('a', 0, 30), sourceNodeId: 'node-a' }
    const b = { ...clip('b', 40, 70), sourceNodeId: 'node-b' }
    const c = { ...clip('c', 80, 110), sourceNodeId: 'node-c' }
    const t = timeline([a, b, c])
    const next = detach(t, ['node-a', 'node-c'])
    expect(next.tracks.flatMap((track) => track.clips).map((cl) => cl.id)).toEqual(['b'])
  })

  it('无匹配节点、或没给节点时没有要摘的（store 据此跳过 persistRevision 自增）', () => {
    const t = timeline([clip('a', 0, 30)])
    expect(clipsOfNodes(t, ['node-missing'])).toBeNull()
    expect(clipsOfNodes(t, [])).toBeNull()
  })
})
