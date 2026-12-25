import { describe, it, expect } from 'vitest'
import { useWorkbenchStore } from '../../workbenchStore'
import type { TimelineClip } from '../timelineTypes'
import { editTimeline } from './timelineKernel'
import { loadTimeline, saveTimeline, type KernelTimeline } from './timelineSavedForm'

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
  editTimeline(timeline, videoClips(timeline).filter((item) => item.sourceNodeId === nodeId).map((item) => ({ kind: 'replace', clipId: item.id, clip: change(item), regenerated: true }))).timeline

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

describe('画布上重新生成：时间轴上那一镜换上新结果', () => {
  /** 第 30 帧开始的一镜，10 秒素材；上面压着字幕、配音和叠图。nextStart = 同轨下一镜从哪开始。 */
  const film = (shot: Partial<TimelineClip>, nextStart: number): KernelTimeline => loadTimeline({
    tracks: [
      { id: 'imageTrack', type: 'image', label: '图片轨', clips: [clip({ id: 'overlay', type: 'image', sourceNodeId: 'pic', startFrame: 200, endFrame: 280, frameCount: 80 })] },
      { id: 'videoTrack', type: 'video', label: '视频轨', clips: [
        clip({ id: 'shot', url: '10s.mp4', startFrame: 30, endFrame: 330, frameCount: 300, ...shot }),
        clip({ id: 'next', sourceNodeId: 'other', startFrame: nextStart, endFrame: nextStart + 100 }),
      ] },
      { id: 'audioTrack', type: 'audio', label: '音频轨', clips: [clip({ id: 'voice', type: 'audio', sourceNodeId: 'say', startFrame: 180, endFrame: 300, frameCount: 120 })] },
    ],
    textClips: [{ id: 'line', text: '一句', style: 'caption', startFrame: 220, endFrame: 290 }],
  }).timeline
  const regenerate = (timeline: KernelTimeline, seconds: number[]): KernelTimeline => {
    useWorkbenchStore.setState({ timeline })
    seconds.forEach((durationSeconds, index) => useWorkbenchStore.getState().reconcileTimelineForUpdatedNodes('n', { id: `r${index}`, type: 'video', createdAt: index, url: `${durationSeconds}s.mp4`, durationSeconds }))
    return useWorkbenchStore.getState().timeline
  }
  const TAIL_CUT = { endFrame: 150, offsetEndFrame: 180 }
  const HEAD_CUT = { endFrame: 180, offsetStartFrame: 150 }
  /** 没裁过的一镜，素材多长就放多长。 */
  const whole = (seconds: number) => ({ endFrame: 30 + seconds * 30, frameCount: seconds * 30 })

  it.each<[string, Partial<TimelineClip>, number, number[], string]>([
    ['变短：起点不动，后面留空', {}, 400, [4], '30-150 素材 0-120/120'],
    ['变长，后面有空当：放到素材末尾', {}, 700, [15], '30-480 素材 0-450/450'],
    ['变长，后面空当不够：到下一镜开头为止', {}, 400, [15], '30-400 素材 0-370/450'],
    ['变长，后面紧挨着：不压过去', {}, 330, [15], '30-330 素材 0-300/450'],
    ['本来就压着下一镜：最多还是现在这么长', {}, 200, [15], '30-330 素材 0-300/450'],
    ['裁掉过尾巴：新的更长也不拉长', TAIL_CUT, 400, [15], '30-150 素材 0-120/450'],
    ['裁掉尾巴 6 秒，换成 4 秒的：整条都在', TAIL_CUT, 400, [4], '30-150 素材 0-120/120'],
    ['裁掉开头 5 秒，换成 8 秒的：长短不变，起点往前借', HEAD_CUT, 400, [8], '30-180 素材 90-240/240'],
    ['裁掉开头 5 秒，换成 4 秒的：整条都在，不是 1 帧', HEAD_CUT, 400, [4], '30-150 素材 0-120/120'],
    ['紧挨着，4 秒换 9 秒再换 2 秒：露满 2 秒，不是 1 帧', whole(4), 150, [9, 2], '30-90 素材 0-60/60'],
    ['紧挨着，5 秒换 10 秒再换 5 秒：露满 5 秒', whole(5), 180, [10, 5], '30-180 素材 0-150/150'],
    ['裁到 4 秒，换 15 秒再换 8 秒：还是 4 秒', TAIL_CUT, 400, [15, 8], '30-150 素材 0-120/240'],
    ['裁到 4 秒，换 3 秒再换 15 秒，后面紧挨着：回到 4 秒，不多露', TAIL_CUT, 150, [3, 15], '30-150 素材 0-120/450'],
  ])('%s；下一镜、字幕、配音、叠图一帧不动', (_name, shot, nextStart, seconds, expected) => {
    const before = film(shot, nextStart)
    const after = regenerate(before, seconds)
    const now = videoClips(after).find((item) => item.id === 'shot')!
    expect(`${now.startFrame}-${now.endFrame} 素材 ${now.offsetStartFrame}-${now.frameCount - now.offsetEndFrame}/${now.frameCount}`).toBe(expected)
    expect(now.url).toBe(`${seconds.at(-1)}s.mp4`)
    const others = (timeline: KernelTimeline) => [...timeline.tracks.flatMap((track) => track.clips.filter((item) => item.id !== 'shot')), ...timeline.textClips]
    expect(others(after)).toEqual(others(before))
  })

  it.each([['有空当', 400], ['紧挨着下一镜', 330]])('10 秒换 4 秒再换回 10 秒，后面%s：整条和最初逐段相同', (_name, nextStart) => {
    const before = film({}, nextStart)
    expect(saveTimeline(regenerate(before, [4, 10]), null)).toEqual(saveTimeline(before, null))
  })
})
