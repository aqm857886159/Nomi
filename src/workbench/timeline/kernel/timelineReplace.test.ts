import { describe, it, expect } from 'vitest'
import type { TimelineClip } from '../timelineTypes'
import { editTimeline } from './timelineKernel'
import { loadTimeline, type KernelTimeline } from './timelineSavedForm'

function clip(over: Partial<TimelineClip>): TimelineClip {
  return {
    id: 'c',
    type: 'video',
    sourceNodeId: 'n',
    label: '',
    startFrame: 0,
    endFrame: 100,
    frameCount: 100,
    offsetStartFrame: 0,
    offsetEndFrame: 0,
    ...over,
  }
}

const state = (clips: TimelineClip[]): KernelTimeline => loadTimeline({ tracks: [{ id: 'videoTrack', type: 'video', label: '视频轨', clips }] }).timeline
const videoClips = (timeline: KernelTimeline) => timeline.tracks.find((track) => track.id === 'videoTrack')!.clips
/** 这个节点换了新产物：它的每一段都换上新的来源。 */
const replace = (timeline: KernelTimeline, nodeId: string, change: (clip: TimelineClip) => TimelineClip) =>
  editTimeline(timeline, videoClips(timeline).filter((item) => item.sourceNodeId === nodeId).map((item) => ({ kind: 'replace', clipId: item.id, clip: change(item), whenShort: 'shorten' }))).timeline

describe('replace：片段换上新的产物', () => {
  it('只改点名的 clip', () => {
    const s = state([
      clip({ id: 'a', sourceNodeId: 'n1', startFrame: 0, endFrame: 100 }),
      clip({ id: 'b', sourceNodeId: 'n2', startFrame: 100, endFrame: 200 }),
    ])
    const next = replace(s, 'n1', (c) => ({ ...c, label: '改了' }))
    const a = videoClips(next).find((c) => c.id === 'a')
    const b = videoClips(next).find((c) => c.id === 'b')
    expect(a?.label).toBe('改了')
    expect(b).toBe(videoClips(s).find((c) => c.id === 'b'))
  })

  it('回填变长会撞下一片 → endFrame 夹到邻片起点、不重叠、startFrame 不变', () => {
    const s = state([
      clip({ id: 'a', sourceNodeId: 'n1', startFrame: 0, endFrame: 100, frameCount: 100 }),
      clip({ id: 'b', sourceNodeId: 'n2', startFrame: 100, endFrame: 200 }),
    ])
    // transform 把 a 变长到 endFrame 180（frameCount 180）
    const next = replace(s, 'n1', (c) => ({ ...c, endFrame: 180, frameCount: 180 }))
    const a = videoClips(next).find((c) => c.id === 'a')!
    expect(a.startFrame).toBe(0)
    expect(a.endFrame).toBe(100) // 夹到 b.startFrame，不重叠
    expect(a.offsetEndFrame).toBe(80) // 收回的 80 帧记进 offsetEnd（video 模型）
  })

  it('新产物自带的编号、位置不算数：编号和起点还是原来那段的', () => {
    const s = state([clip({ id: 'a', sourceNodeId: 'n1', startFrame: 40, endFrame: 140 })])
    const next = replace(s, 'n1', () => clip({ id: 'fresh', sourceNodeId: 'n1', startFrame: 0, endFrame: 60, frameCount: 60, url: 'new.mp4' }))
    expect(videoClips(next)).toMatchObject([{ id: 'a', startFrame: 40, endFrame: 100, url: 'new.mp4' }])
  })

  it('无命中、或换上的和原来一样 → 返回同一引用', () => {
    const s = state([clip({ id: 'a', sourceNodeId: 'n1' })])
    expect(replace(s, 'nope', (c) => ({ ...c, label: 'x' }))).toBe(s)
    expect(replace(s, 'n1', (c) => ({ ...c }))).toBe(s)
  })
})
