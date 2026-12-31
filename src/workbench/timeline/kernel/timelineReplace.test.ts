import { describe, it, expect } from 'vitest'
import { createTimelineHistory } from '../../history/historyMiddleware'
import { clearHistory } from '../../generationCanvas/events/canvasPatchHistory'
import { useGenerationCanvasStore } from '../../generationCanvas/store/generationCanvasStore'
import { switchNodeMainVersion } from '../../generationCanvas/nodes/versionCards/switchNodeMainVersion'
import { resolveTimelineClipPreviewMedia } from '../timelineClipPreview'
import { clipPlayback } from '../clipPlayback'
import { computeTimelineDuration } from '../timelineMath'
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

  it('换上更长的一版，后面有空当：这一段不变长，画面怎么放还照它原来调的，不带新片自己的', () => {
    const placed = state([
      clip({ id: 'a', sourceNodeId: 'n1', startFrame: 0, endFrame: 100 }),
      clip({ id: 'b', sourceNodeId: 'n1', startFrame: 200, endFrame: 300 }),
    ])
    const s = editTimeline(placed, [{ kind: 'clip-framing', clipId: 'a', framing: { fit: 'contain', scale: 1.5 } }]).timeline
    const mine = videoClips(s)[0].framings
    expect(mine).toMatchObject({ '16:9': { fit: 'contain', scale: 1.5 } })
    const theirs = { '9:16': { fit: 'cover' as const, scale: 3, offsetX: 0.2, offsetY: 0 } }
    const [a, b] = videoClips(replace(s, 'n1', (c) => ({ ...c, endFrame: c.startFrame + 160, frameCount: 160, framings: theirs })))
    expect([a.startFrame, a.endFrame, b.startFrame, b.endFrame]).toEqual([0, 100, 200, 300])
    expect(a.framings).toEqual(mine)
    expect(b).not.toHaveProperty('framings')
  })

  it('新产物自带的编号、位置不算数：编号和起点还是原来那段的', () => {
    const s = state([clip({ id: 'a', sourceNodeId: 'n1', startFrame: 40, endFrame: 140 })])
    const next = replace(s, 'n1', () => clip({ id: 'fresh', sourceNodeId: 'n1', startFrame: 0, endFrame: 60, frameCount: 60, url: 'new.mp4' }))
    expect(videoClips(next)).toMatchObject([{ id: 'a', startFrame: 40, endFrame: 140, url: 'new.mp4' }])
  })

  it.each([
    [100, 1, 0], [105, 1, 0], [99, 0.99, 0], [98, 0.98, 0], [90, 0.9, 0], [89, 1, 11], [1, 1, 99],
  ])('100 帧换成 %i 帧，存盘重开仍然刚好占满原位', (frameCount, playbackRate, holdFrames) => {
    const next = replace(state([clip({})]), 'n', (c) => ({ ...c, frameCount, url: 'take.mp4' }))
    const [shot] = videoClips(loadTimeline(saveTimeline(next, null)).timeline)
    expect(shot).toMatchObject({ url: 'take.mp4', startFrame: 0, endFrame: 100, frameCount })
    expect(clipPlayback(shot)).toEqual({ sourceFrames: Math.min(frameCount, 100), playbackRate, holdFrames })
  })

  it('去掉停格只裁播放位置，后一镜和它的字一起合拢，原素材一帧不丢', () => {
    const before = loadTimeline({
      tracks: [{ id: 'videoTrack', type: 'video', clips: [clip({}), clip({ id: 'b', sourceNodeId: 'later', startFrame: 100, endFrame: 200 })] }],
      textClips: [{ id: 'line', text: '下一镜', style: 'caption', startFrame: 110, endFrame: 180 }],
    }).timeline
    const next = replace(before, 'n', (c) => ({ ...c, frameCount: 40 }))
    const result = editTimeline(next, [{ kind: 'trim', clipId: 'c', edge: 'right', deltaFrame: -60, ripple: true }])
    expect(result.diagnostics).toEqual([])
    expect(videoClips(result.timeline)).toMatchObject([
      { startFrame: 0, endFrame: 40, offsetEndFrame: 0 }, { startFrame: 40, endFrame: 140 },
    ])
    expect(result.timeline.textClips).toMatchObject([{ startFrame: 50, endFrame: 120 }])
    expect(clipPlayback(videoClips(result.timeline)[0])).toEqual({ sourceFrames: 40, playbackRate: 1, holdFrames: 0 })
  })

  it.each([[40, 70, 39, 0], [90, 50, 45, 45]])('把补满的 %i 帧素材切开，切口两边都留有正确的素材窗口', (frameCount, atFrame, from, hidden) => {
    const next = replace(state([clip({})]), 'n', (c) => ({ ...c, frameCount }))
    const result = editTimeline(next, [{ kind: 'split', clipId: 'c', atFrame }])
    expect(result.diagnostics).toEqual([])
    expect(videoClips(result.timeline)).toMatchObject([{ offsetEndFrame: hidden }, { offsetStartFrame: from }])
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
    useWorkbenchStore.setState({ timeline, timelineHistory: createTimelineHistory(), timelinePlayheadFrame: 0 })
    seconds.forEach((durationSeconds, index) => useWorkbenchStore.getState().reconcileTimelineForUpdatedNodes('n', { id: `r${index}`, type: 'video', createdAt: index, url: `${durationSeconds}s.mp4`, durationSeconds }))
    return useWorkbenchStore.getState().timeline
  }
  const TAIL_CUT = { endFrame: 150, offsetEndFrame: 180 }
  const HEAD_CUT = { endFrame: 180, offsetStartFrame: 150 }
  /** 没裁过的一镜，素材多长就放多长。 */
  const whole = (seconds: number) => ({ endFrame: 30 + seconds * 30, frameCount: seconds * 30 })

  it.each<[string, Partial<TimelineClip>, number, number[], string]>([
    ['变短：镜头仍占原来的位置', {}, 400, [4], '30-330 素材 0-120/120'],
    ['变长，后面有空当：不占空当', {}, 700, [15], '30-330 素材 0-300/450'],
    ['变长，后面空当不够：保留原镜长度', {}, 400, [15], '30-330 素材 0-300/450'],
    ['变长，后面紧挨着：不压过去', {}, 330, [15], '30-330 素材 0-300/450'],
    ['本来就压着下一镜：最多还是现在这么长', {}, 200, [15], '30-330 素材 0-300/450'],
    ['裁掉过尾巴：新的更长也不拉长', TAIL_CUT, 400, [15], '30-150 素材 0-120/450'],
    ['裁掉尾巴 6 秒，换成 4 秒的：整条都在', TAIL_CUT, 400, [4], '30-150 素材 0-120/120'],
    ['裁掉开头 5 秒，换成 8 秒的：长短不变，起点往前借', HEAD_CUT, 400, [8], '30-180 素材 90-240/240'],
    ['裁掉开头 5 秒，换成 4 秒的：整条都在，不是 1 帧', HEAD_CUT, 400, [4], '30-180 素材 0-120/120'],
    ['紧挨着，4 秒换 9 秒再换 2 秒：露满 2 秒，不是 1 帧', whole(4), 150, [9, 2], '30-150 素材 0-60/60'],
    ['紧挨着，5 秒换 10 秒再换 5 秒：露满 5 秒', whole(5), 180, [10, 5], '30-180 素材 0-150/150'],
    ['裁到 4 秒，换 15 秒再换 8 秒：还是 4 秒', TAIL_CUT, 400, [15, 8], '30-150 素材 0-120/240'],
    ['裁到 4 秒，换 3 秒再换 15 秒，后面紧挨着：保持 4 秒', TAIL_CUT, 150, [3, 15], '30-150 素材 0-120/450'],
  ])('%s；下一镜、字幕、配音、叠图一帧不动', (_name, shot, nextStart, seconds, expected) => {
    const before = film(shot, nextStart)
    const after = regenerate(before, seconds)
    const now = videoClips(after).find((item) => item.id === 'shot')!
    expect(`${now.startFrame}-${now.endFrame} 素材 ${now.offsetStartFrame}-${now.frameCount - now.offsetEndFrame}/${now.frameCount}`).toBe(expected)
    expect(now.url).toBe(`${seconds.at(-1)}s.mp4`)
    const others = (timeline: KernelTimeline) => [...timeline.tracks.flatMap((track) => track.clips.filter((item) => item.id !== 'shot')), ...timeline.textClips]
    expect(others(after)).toEqual(others(before))
  })

  it.each([['有空当', 400], ['紧挨着下一镜', 330]])('10 秒换 4 秒，后面%s：撤销后整条和最初逐段相同', (_name, nextStart) => {
    const before = film({}, nextStart)
    const after = regenerate(before, [4])
    expect(videoClips(after)[0].endFrame).toBe(330)
    useWorkbenchStore.getState().undoTimeline()
    expect(saveTimeline(useWorkbenchStore.getState().timeline, null)).toEqual(saveTimeline(before, null))
  })
})

describe('换镜与设为主图共用一步历史，且清掉旧预览图', () => {
  const store = useWorkbenchStore.getState
  const canvas = useGenerationCanvasStore.getState
  const old = { id: 'old', type: 'video' as const, url: 'old.mp4', durationSeconds: 10, createdAt: 1 }
  const fresh = { ...old, id: 'fresh', url: 'fresh.mp4', durationSeconds: 15, createdAt: 2 }
  const node = { id: 'n', kind: 'video' as const, title: 'shot', position: { x: 0, y: 0 }, result: old, history: [old] }
  const open = (clips: TimelineClip[]) => {
    clearHistory()
    useGenerationCanvasStore.setState({ nodes: [node], edges: [], groups: [] })
    const timeline = state(clips)
    useWorkbenchStore.setState({ timeline, timelineHistory: createTimelineHistory(), timelinePlayheadFrame: 0 })
    return timeline
  }

  it.each([
    ['裁头', 60, 0, false],
    ['裁尾', 0, 60, false],
    ['末镜裁头', 60, 0, true],
    ['末镜裁尾', 0, 60, true],
    ['未裁剪直接重新生成', 0, 0, true],
  ] as const)('%s 后替换，长度不变，一次撤销恢复原片', (_name, head, tail, last) => {
    const shot = clip({ url: old.url, frameCount: 300, endFrame: 300 - head - tail, offsetStartFrame: head, offsetEndFrame: tail })
    const next = clip({ id: 'other', sourceNodeId: 'other', startFrame: 500, endFrame: 600 })
    const before = open(last ? [shot] : [shot, next])
    store().reconcileTimelineForUpdatedNodes('n', fresh)
    expect(videoClips(store().timeline)[0]).toMatchObject({
      url: fresh.url, startFrame: 0, endFrame: shot.endFrame, offsetStartFrame: head, frameCount: 450,
    })
    expect(computeTimelineDuration(store().timeline)).toBe(computeTimelineDuration(before))
    expect(store().timelineHistory.entries.pastStates).toHaveLength(1)
    store().undoTimeline()
    expect(videoClips(store().timeline)).toEqual(videoClips(before))
  })

  it('新版没有时长数据时保留原窗口，不拿默认五秒截短', () => {
    open([clip({ url: old.url, endFrame: 240, frameCount: 300, offsetStartFrame: 60 })])
    store().reconcileTimelineForUpdatedNodes('n', { ...fresh, durationSeconds: undefined })
    expect(videoClips(store().timeline)[0]).toMatchObject({ url: fresh.url, endFrame: 240, offsetStartFrame: 60 })
  })

  it('旧版有缩略图、新版无缩略图时，手动替换和再生成同步都不残留旧图；新版有图则显示新图', () => {
    const before = state([clip({ url: old.url, thumbnailUrl: 'old-poster.jpg' })])
    const manualNoPoster = editTimeline(before, [{
      kind: 'replace', clipId: 'c', clip: clip({ id: 'fresh-clip', url: fresh.url, frameCount: 450, endFrame: 450 }),
    }])
    expect(manualNoPoster.ok).toBe(true)
    expect(videoClips(manualNoPoster.timeline)[0].thumbnailUrl).toBeUndefined()
    expect(resolveTimelineClipPreviewMedia(videoClips(manualNoPoster.timeline)[0])).toEqual({ kind: 'placeholder' })

    open([clip({ url: old.url, thumbnailUrl: 'old-poster.jpg' })])
    store().reconcileTimelineForUpdatedNodes('n', fresh)
    const regenNoPoster = videoClips(store().timeline)[0]
    expect(regenNoPoster.thumbnailUrl).toBeUndefined()
    expect(resolveTimelineClipPreviewMedia(regenNoPoster)).toEqual({ kind: 'placeholder' })

    store().reconcileTimelineForUpdatedNodes('n', { ...fresh, id: 'fresh-with-poster', thumbnailUrl: 'new-poster.jpg' })
    const regenWithPoster = videoClips(store().timeline)[0]
    expect(regenWithPoster.thumbnailUrl).toBe('new-poster.jpg')
    expect(resolveTimelineClipPreviewMedia(regenWithPoster)).toEqual({ kind: 'image', src: 'new-poster.jpg' })
  })

  it('版本卡设为主图同步所有引用，撤销从快照恢复原素材', async () => {
    const short = { ...fresh, durationSeconds: 1 }
    const before = open([
      clip({ url: old.url, thumbnailUrl: 'old.jpg' }),
      clip({ id: 'second', url: old.url, startFrame: 100, endFrame: 200 }),
    ])
    useGenerationCanvasStore.setState({ nodes: [{ ...node, history: [short, old] }] })
    expect(await switchNodeMainVersion('n', fresh.id)).toBe(true)
    expect(videoClips(store().timeline).map((item) => [item.url, item.endFrame, item.thumbnailUrl])).toEqual([
      [fresh.url, 100, undefined],
      [fresh.url, 200, undefined],
    ])
    canvas().undo()
    expect(videoClips(store().timeline)).toEqual(videoClips(before))
    expect(store().timelineHistory.entries.pastStates).toHaveLength(0)
  })
})
