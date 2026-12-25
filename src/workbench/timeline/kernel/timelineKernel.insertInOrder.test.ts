import { beforeEach, describe, expect, it } from 'vitest'
import { timelineReceipt } from '../agent/timelineReceipt'
import { createTimelineHistory } from '../../history/historyMiddleware'
import { useWorkbenchStore } from '../../workbenchStore'
import type { TimelineClip, TimelineState } from '../timelineTypes'
import { editTimeline } from './timelineKernel'
import { loadTimeline, type KernelTimeline } from './timelineSavedForm'

function clip(id: string, startFrame: number, endFrame: number, type: 'video' | 'audio' = 'video'): TimelineClip {
  return { id, type, sourceNodeId: `source-${id}`, label: id, startFrame, endFrame, frameCount: endFrame - startFrame, offsetStartFrame: 0, offsetEndFrame: 0 }
}

function world(video: TimelineClip[], audio: TimelineClip[] = [], transitions?: Array<{ fromClipId: string; toClipId: string; type: 'dissolve'; durationFrames: number }>): KernelTimeline {
  return loadTimeline({
    version: 1, fps: 30, scale: 1, playheadFrame: 7,
    tracks: [
      { id: 'videoTrack', type: 'video', label: 'Video', clips: video },
      { id: 'audioTrack', type: 'audio', label: 'Audio', clips: audio },
    ],
    textClips: [{ id: 'caption', text: 'hello', style: 'caption', startFrame: 100, endFrame: 130 }],
    ...(transitions ? { transitions } : {}),
  }).timeline
}
const trackOf = (state: TimelineState, id: string) => state.tracks.find((track) => track.id === id)!

function insert(state: KernelTimeline, clipId: string, startFrame: number): KernelTimeline {
  const result = editTimeline(state, [{ kind: 'move', clipId, startFrame }])
  expect(result.diagnostics.filter((item) => item.severity === 'error')).toEqual([])
  return result.timeline
}

const spans = (state: TimelineState, trackId = 'videoTrack'): Array<[string, number, number]> =>
  [...trackOf(state, trackId).clips].sort((a, b) => a.startFrame - b.startFrame).map((item) => [item.id, item.startFrame, item.endFrame])

describe('move: insert in order', () => {
  const packed = (): KernelTimeline => world([clip('a', 0, 30), clip('b', 30, 60), clip('c', 60, 90), clip('d', 90, 120)])

  it('packed track: dragging b past d closes its hole and appends, no gap left', () => {
    expect(spans(insert(packed(), 'b', 105))).toEqual([['a', 0, 30], ['c', 30, 60], ['d', 60, 90], ['b', 90, 120]])
  })

  it('packed track: dragging b far past the end appends right after the last clip', () => {
    expect(spans(insert(packed(), 'b', 400))).toEqual([['a', 0, 30], ['c', 30, 60], ['d', 60, 90], ['b', 90, 120]])
  })

  it('packed track: dropping b on the left half of c inserts it before c', () => {
    expect(spans(insert(packed(), 'd', 50))).toEqual([['a', 0, 30], ['b', 30, 60], ['d', 60, 90], ['c', 90, 120]])
  })

  it('beforeClipId "end": the clip goes after the last picture and the rest closes up', () => {
    const last = (state: KernelTimeline, clipId: string) => editTimeline(state, [{ kind: 'move', clipId, beforeClipId: 'end' }])
    expect(spans(last(packed(), 'b').timeline)).toEqual([['a', 0, 30], ['c', 30, 60], ['d', 60, 90], ['b', 90, 120]])
    const state = packed()
    expect(last(state, 'd').timeline).toBe(state)
    const alone = world([clip('a', 0, 30)])
    expect(last(alone, 'a').timeline).toBe(alone)
  })

  it('names what has no order, and where to go instead', () => {
    const state = world([clip('a', 0, 30), clip('b', 30, 60)], [clip('m', 0, 90, 'audio')])
    const refused = (clipId: string, beforeClipId: string) => editTimeline(state, [{ kind: 'move', clipId, beforeClipId }]).diagnostics
    expect(refused('m', 'b')).toMatchObject([{ code: 'position_needs_picture', message: 'm is sound, and only pictures have an order. Next: write startFrame 30 instead of beforeClipId' }])
    expect(refused('m', 'end')).toMatchObject([{ code: 'position_needs_picture', message: 'm is sound, and only pictures have an order. Next: write startFrame 60 instead of beforeClipId' }])
    expect(refused('b', 'm')).toMatchObject([{ code: 'before_needs_picture', message: 'm is sound, and only pictures have an order. Next: name a picture as beforeClipId' }])
  })

  // c① 只补被拖片段自己那段长度；别处已有的空位一帧不动
  it('track with gaps: only the dragged clip length is closed / pushed, other gaps stay exactly as they were', () => {
    const gappy = world([clip('a', 0, 30), clip('b', 40, 70), clip('c', 100, 130), clip('d', 200, 230)])
    // b 拖到 d 后面：b 原位置之后的 c、d 前移 30；a-b、b-c、c-d 之间的空位（10 / 30 / 70）里，b 两侧的 10 + 30 合成 40，其余不变
    expect(spans(insert(gappy, 'b', 215))).toEqual([['a', 0, 30], ['c', 70, 100], ['d', 170, 200], ['b', 200, 230]])
    // a 的末尾还没过 c 的中点：排在 c 前面，b 补上 a 原来的 30 帧，c 不动
    expect(spans(insert(gappy, 'a', 80))).toEqual([['b', 10, 40], ['a', 70, 100], ['c', 100, 130], ['d', 200, 230]])
    // 末尾到了 c 的中点：排到 c 后面，停在离落点最近的地方
    expect(spans(insert(gappy, 'a', 85))).toEqual([['b', 10, 40], ['c', 70, 100], ['a', 100, 130], ['d', 200, 230]])
  })

  it('dropping into a gap just places it and moves nothing else', () => {
    const gappy = world([clip('a', 0, 30), clip('b', 40, 70), clip('d', 200, 230)])
    expect(spans(insert(gappy, 'b', 120))).toEqual([['a', 0, 30], ['b', 120, 150], ['d', 200, 230]])
  })

  it('the last clip dragged right into the free tail is just placed there', () => {
    const state = world([clip('a', 0, 30), clip('b', 30, 60)])
    expect(spans(insert(state, 'b', 500))).toEqual([['a', 0, 30], ['b', 500, 530]])
  })

  // c④ 铺底配乐、片尾之后的字幕和播放头不动；归某一镜的怎么跟，见 timelineFollow.test.ts
  it('leaves the music bed, a caption past the last shot and the playhead untouched', () => {
    const state = world([clip('a', 0, 30), clip('b', 30, 60), clip('c', 60, 90)], [clip('m', 0, 90, 'audio')])
    const next = insert(state, 'a', 80)
    expect(spans(next)).toEqual([['b', 0, 30], ['c', 30, 60], ['a', 60, 90]])
    expect(trackOf(next, 'audioTrack')).toBe(trackOf(state, 'audioTrack'))
    expect(next.textClips).toEqual(state.textClips)
    expect(next.playheadFrame).toBe(7)
  })

  // c③ 跨轨：今天的拖动不跨轨，操作只认被拖片段自己所在的轨
  it('never moves a clip to another track', () => {
    const state = world([clip('a', 0, 30), clip('b', 30, 60)], [clip('m', 0, 90, 'audio')])
    const next = insert(state, 'a', 45)
    expect(trackOf(next, 'audioTrack').clips.map((item) => item.id)).toEqual(['m'])
    expect(trackOf(next, 'videoTrack').clips.map((item) => item.id).sort()).toEqual(['a', 'b'])
  })

  // 比的是边和中点，和被挪的那段多长没关系：往后挪看它的末尾，往前挪、从别的轨过来看它的开头。边正好到了中点，算越过。
  it.each([
    ['长的挪到短的前面', [clip('s', 0, 150), clip('L', 150, 450)], 'L', 0, 'L 0-300 | s 300-450'],
    ['短的挪到长的前面', [clip('L', 0, 300), clip('s', 300, 450)], 's', 0, 's 0-150 | L 150-450'],
    ['往后挪，末尾差 1 帧到中点', [clip('s', 0, 150), clip('L', 150, 450)], 's', 149, 's 0-150 | L 150-450'],
    ['往后挪，末尾正好到中点', [clip('s', 0, 150), clip('L', 150, 450)], 's', 150, 'L 0-300 | s 300-450'],
    ['往前挪，开头差 1 帧到中点', [clip('L', 0, 300), clip('s', 300, 450)], 's', 151, 'L 0-300 | s 300-450'],
    ['往前挪，开头正好到中点', [clip('L', 0, 300), clip('s', 300, 450)], 's', 150, 's 0-150 | L 150-450'],
    ['后面有空位，换过去停在落点上', [clip('a', 0, 120), clip('b', 120, 240), clip('c', 300, 420)], 'a', 120, 'b 0-120 | a 120-240 | c 300-420'],
    ['前面有空位，换过去停在落点上', [clip('a', 60, 180), clip('b', 180, 300)], 'b', 0, 'b 0-120 | a 180-300'],
    ['老项目里叠着的，前后之间放不下：后面的只让到放得下它', [clip('a', 0, 90), clip('b', 90, 180), clip('c', 170, 260)], 'b', 89, 'a 0-90 | b 90-180 | c 180-270'],
  ])('order by the moving edge: %s', (_name, clips, id, start, expected) => {
    expect(spans(insert(world(clips), id, start)).map(([name, from, to]) => `${name} ${from}-${to}`).join(' | ')).toBe(expected)
  })

  it('keeps existing transition records whose seam survives', () => {
    const state = world([clip('a', 0, 30), clip('b', 30, 60), clip('c', 60, 90), clip('d', 90, 120)], [], [{ fromClipId: 'a', toClipId: 'b', type: 'dissolve', durationFrames: 6 }])
    expect(insert(state, 'c', 0).transitions).toEqual(state.transitions) // 拖 c 到最前，a-b 仍首尾相接，转场保留
  })

  // 前面紧挨着、后面有空档的一段，往前拖一点：以前会往反方向跳到贴着后一段（a 0–90、b 90–180、c 200–290，b 拖到 89 落在 110）
  it('keeps the order: a clip pushed into its neighbour stops beside it and nothing else moves', () => {
    const state = world([clip('a', 0, 90), clip('b', 90, 180), clip('c', 200, 290)])
    expect(insert(state, 'b', 89)).toBe(state)
    expect(spans(insert(state, 'b', 130))).toEqual([['a', 0, 90], ['b', 110, 200], ['c', 200, 290]])
    const loose = world([clip('a', 0, 90), clip('b', 100, 190), clip('c', 210, 300)])
    expect(spans(insert(loose, 'b', 95))).toEqual([['a', 0, 90], ['b', 95, 185], ['c', 210, 300]]) // 有空位就真的挪过去
    expect(spans(insert(loose, 'b', 80))).toEqual([['a', 0, 90], ['b', 90, 180], ['c', 210, 300]])
  })

  // Agent 回执里「顺带挪动了哪几段」：不多不少，也不含被拖的那段
  it('reports exactly the clips that moved along', () => {
    const state = packed()
    const operations = [{ kind: 'move' as const, clipId: 'b', startFrame: 105 }]
    expect(timelineReceipt(state, editTimeline(state, operations).timeline, operations, editTimeline(state, operations), [])).toMatchObject({
      changed: [{ op: 'move', clipId: 'b', startFrame: 90 }],
      pushed: [{ clipId: 'c', startFrame: 30, wasStartFrame: 60 }, { clipId: 'd', startFrame: 60, wasStartFrame: 90 }],
    })
  })

  it('moving to the same place is a no-op', () => {
    const state = packed()
    expect(spans(insert(state, 'b', 30))).toEqual(spans(state))
  })

  // 老项目里叠着的：挪哪一段、挪到哪都做得成，被挪的那段不再压着别人
  it.each(['p', 'c', 'n', 'q', 'z'])('a stacked track from an old project never refuses a move of %s', (id) => {
    const stacked = world([clip('p', 0, 200), clip('c', 50, 100), clip('n', 110, 160), clip('q', 150, 240), clip('z', 230, 250)])
    for (let start = 0; start <= 300; start += 1) {
      const rows = spans(insert(stacked, id, start))
      const [, from, to] = rows.find((item) => item[0] === id)!
      if (start !== spans(stacked).find((item) => item[0] === id)![1]) expect(rows.filter((item) => item[0] !== id && item[1] < to && item[2] > from), `${id} → ${start}`).toEqual([])
    }
  })

  // 类级检查：每种轨道形状（紧排 / 带空位 / 长短不一）× 每个片段 × 一串落点，都满足同一组不变式（遍历登记的形状清单，不是单个场景）
  const SHAPES: Array<[string, () => KernelTimeline]> = [
    ['packed', () => world([clip('a', 0, 30), clip('b', 30, 60), clip('c', 60, 90), clip('d', 90, 120)])],
    ['gappy', () => world([clip('a', 10, 40), clip('b', 70, 100), clip('c', 100, 130), clip('d', 200, 230)])],
    ['uneven', () => world([clip('a', 20, 40), clip('b', 40, 130), clip('c', 190, 200), clip('d', 200, 260)])],
  ]
  const cases = SHAPES.flatMap(([name, build]) => ['a', 'b', 'c', 'd'].flatMap((id) => Array.from({ length: 28 }, (_, i) => [name, build, id, i * 11] as const)))
  it.each(cases)('invariants hold: %s track, drag %s to %i', (_name, build, id, start) => {
    const before = build()
    const result = editTimeline(before, [{ kind: 'move', clipId: id, startFrame: start }])
    expect(result.ok).toBe(true)
    const after = spans(result.timeline)
    const prior = spans(before)
    // 同一批片段、长度不变、互不重叠
    expect([...after].map((item) => item[0]).sort()).toEqual([...prior].map((item) => item[0]).sort())
    for (const [clipId, from, to] of after) expect(to - from).toBe(prior.find((item) => item[0] === clipId)![2] - prior.find((item) => item[0] === clipId)![1])
    after.forEach((item, i) => { if (i > 0) expect(item[1]).toBeGreaterThanOrEqual(after[i - 1][2]) })
    // 停在离落点最近的地方：没停在落点上，就一定是被紧挨着的那一段挡住了
    const at = after.findIndex((item) => item[0] === id)
    const before0 = after[at - 1]?.[2] ?? 0
    if (after[at][1] < start) expect(after[at][at < after.length - 1 ? 2 : 1]).toBe(after[at + 1]?.[1] ?? before0)
    if (after[at][1] > start) expect(after[at][1]).toBe(before0)
    // 只补、只推它自己那段长度：不是最后一段、也没直接落进空位的，片尾不动，总空位就没变
    const length = after[at][2] - after[at][1]
    const free = prior.every((item) => item[0] === id || start >= item[2] || item[1] >= start + length)
    if (id !== 'd' && !free) expect(after.at(-1)![2]).toBe(prior.at(-1)![2])
    // 别的片段的先后顺序不变；空的声音轨与播放头不动；字幕还压在它原来那一镜的同一处
    expect(after.map((item) => item[0]).filter((clipId) => clipId !== id)).toEqual(prior.map((item) => item[0]).filter((clipId) => clipId !== id))
    expect(trackOf(result.timeline, 'audioTrack')).toBe(trackOf(before, 'audioTrack'))
    const [host, from] = prior.find((item) => item[1] <= 100 && 100 < item[2])!
    expect(result.timeline.textClips.map((item) => item.startFrame)).toEqual([100 + after.find((item) => item[0] === host)![1] - from])
    expect(result.timeline.playheadFrame).toBe(before.playheadFrame)
  })
})

describe('insert-in-order through the workbench drag action', () => {
  const open = (timeline: KernelTimeline): KernelTimeline => {
    useWorkbenchStore.setState({ timeline, timelinePlayheadFrame: timeline.playheadFrame, timelineHistory: createTimelineHistory() })
    return timeline
  }
  /** 一次按住拖动：经过这些落点，松手。 */
  const drag = (clipId: string, ...starts: number[]): void => {
    const token = useWorkbenchStore.getState().captureTimelineUndo()
    for (const start of starts) useWorkbenchStore.getState().dragTimelineClipTo(clipId, start)
    useWorkbenchStore.getState().commitTimelineGesture(token)
    useWorkbenchStore.getState().timelineHistory.finishGesture(token)
  }

  beforeEach(() => { open(world([clip('a', 0, 30), clip('b', 30, 60), clip('c', 60, 90)])) })

  // 转场跟着接缝走：拖动让两端不再首尾相接的转场在同一次结果里删掉；原来就不成立的不碰；撤销整步一起回来
  it('drops transitions whose seam this drag broke, keeps the rest, and one undo brings them back', () => {
    const timeline = open(world([clip('a', 0, 30), clip('b', 30, 60), clip('c', 60, 90), clip('d', 100, 130)], [], [
      { fromClipId: 'a', toClipId: 'b', type: 'dissolve', durationFrames: 6 },
      { fromClipId: 'b', toClipId: 'c', type: 'dissolve', durationFrames: 6 },
      { fromClipId: 'c', toClipId: 'd', type: 'dissolve', durationFrames: 6 },
    ]))
    drag('b', 140)
    const moved = useWorkbenchStore.getState().timeline
    expect(spans(moved)).toEqual([['a', 0, 30], ['c', 30, 60], ['d', 70, 100], ['b', 100, 130]])
    // a-b、b-c 的接缝没了 → 删；c-d 原来就不相接（有空位）→ 不碰
    expect(moved.transitions).toEqual([timeline.transitions![2]])
    useWorkbenchStore.getState().undoTimeline()
    expect(useWorkbenchStore.getState().timeline.transitions).toEqual(timeline.transitions)
    expect(spans(useWorkbenchStore.getState().timeline)).toEqual(spans(timeline))
  })

  it('a transition that stays contiguous is kept, and later drags still move', () => {
    const timeline = open(world([clip('a', 0, 30), clip('b', 30, 60), clip('c', 60, 90)], [], [{ fromClipId: 'a', toClipId: 'b', type: 'dissolve', durationFrames: 6 }]))
    drag('c', 0)
    const first = useWorkbenchStore.getState().timeline
    expect(spans(first)).toEqual([['c', 0, 30], ['a', 30, 60], ['b', 60, 90]])
    expect(first.transitions).toEqual(timeline.transitions)
    drag('c', 95)
    expect(spans(useWorkbenchStore.getState().timeline)).toEqual([['a', 0, 30], ['b', 30, 60], ['c', 60, 90]])
  })

  // c② 一次拖动 = 一步撤销，撤销后完全复原
  it('one drag is one undo step and undo restores the whole timeline', () => {
    const original = useWorkbenchStore.getState().timeline
    drag('a', 10, 40, 70, 95, 80, 62)
    expect(spans(useWorkbenchStore.getState().timeline)).toEqual([['b', 0, 30], ['c', 30, 60], ['a', 60, 90]])
    expect(useWorkbenchStore.getState().timelineHistory.entries.pastStates).toHaveLength(1)
    useWorkbenchStore.getState().undoTimeline()
    expect(useWorkbenchStore.getState().timeline.tracks).toEqual(original.tracks)
  })

  // 拿按下时的位置比：邻居让开以后，不会因为它挪了位置又换回来
  it.each([
    ['一样长', [clip('a', 0, 60), clip('b', 60, 120)], 'a', 1, 30],
    ['长的往后推短的', [clip('L', 0, 200), clip('s', 200, 220)], 'L', 1, 10],
    ['短的往后推长的', [clip('s', 0, 20), clip('L', 20, 220)], 's', 1, 100],
    ['长的往前推短的', [clip('s', 0, 20), clip('L', 20, 220)], 'L', -1, 10],
    ['短的往前推长的', [clip('L', 0, 200), clip('s', 200, 220)], 's', -1, 100],
  ])('pushing one frame at a time trades places once each way: %s', (_name, clips, id, step, swapAt) => {
    open(world(clips))
    const token = useWorkbenchStore.getState().captureTimelineUndo()
    const from = clips.find((item) => item.id === id)!.startFrame
    const order = (pushed: number): string => {
      useWorkbenchStore.getState().dragTimelineClipTo(id, from + pushed * step)
      return spans(useWorkbenchStore.getState().timeline).map((item) => item[0]).join()
    }
    const there = Array.from({ length: 180 }, (_, pushed) => order(pushed))
    const back = Array.from({ length: 180 }, (_, pushed) => order(179 - pushed)).reverse()
    expect(there.flatMap((now, pushed) => pushed > 0 && now !== there[pushed - 1] ? [pushed] : [])).toEqual([swapAt])
    expect(back).toEqual(there)
    useWorkbenchStore.getState().commitTimelineGesture(token)
    useWorkbenchStore.getState().timelineHistory.finishGesture(token)
  })

  it('dragging back to the start position restores the original layout (pushed clips return)', () => {
    const original = useWorkbenchStore.getState().timeline
    drag('a', 80, 0)
    expect(useWorkbenchStore.getState().timeline.tracks).toEqual(original.tracks)
    expect(useWorkbenchStore.getState().timelineHistory.entries.pastStates).toHaveLength(0) // 拖回原位等于没拖过
  })

  // c③ 多选成组拖动今天不走插入，沿用按位置整组平移
  it('group move keeps today\'s behaviour: positions are applied as given, no reorder', () => {
    useWorkbenchStore.getState().shiftTimelineClips(['b', 'c'], 100)
    expect(spans(useWorkbenchStore.getState().timeline)).toEqual([['a', 0, 30], ['b', 130, 160], ['c', 160, 190]])
  })
})
