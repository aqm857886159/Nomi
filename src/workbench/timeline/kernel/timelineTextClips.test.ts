import { describe, expect, it } from 'vitest'
import { timelineOperationSchema } from '../../../../electron/shared/timeline/timelineOperations'
import { resolveTextBox } from '../textLayout'
import { computeTimelineDuration, resolveActiveTextClipsAtFrame } from '../timelineMath'
import { createTimelineHistory } from '../../history/historyMiddleware'
import { useWorkbenchStore } from '../../workbenchStore'
import { timelineReceipt } from '../agent/timelineReceipt'
import { editTimeline, type TimelineOperation } from './timelineKernel'
import { createDefaultTimeline, type KernelTimeline } from './timelineSavedForm'

type Text = Extract<TimelineOperation, { kind: 'text' }>
const edit = (timeline: KernelTimeline, operation: Text) => editTimeline(timeline, [operation])
const add = (timeline: KernelTimeline, id: string, style: 'caption' | 'title', startFrame: number, duration = 90): KernelTimeline =>
  edit(timeline, { kind: 'text', action: 'add', id, text: id, style, startFrame, endFrame: startFrame + duration }).timeline
const time = (timeline: KernelTimeline, clipId: string, startFrame: number, endFrame: number) =>
  edit(timeline, { kind: 'text', action: 'edit', clipId, startFrame, endFrame })
const spans = (timeline: KernelTimeline) => timeline.textClips.map((clip) => [clip.id, clip.startFrame, clip.endFrame])

describe('timeline 文字 clip 编辑', () => {
  it('新字幕放进去，原来那份不变', () => {
    const base = createDefaultTimeline()
    const next = add(base, 'a', 'title', 30)
    expect(next.textClips).toMatchObject([{ id: 'a', style: 'title', startFrame: 30, endFrame: 120 }])
    expect(base.textClips).toHaveLength(0) // 不可变
  })

  it('改文字只改点名的那一条，无变化返回同引用', () => {
    const base = [0, 1, 2, 3, 4].reduce<KernelTimeline>((timeline, i) => add(timeline, `t${i}`, 'caption', i * 100), createDefaultTimeline())
    const next = edit(base, { kind: 'text', action: 'edit', clipId: 't0', text: '只改第一条' }).timeline
    expect(next.textClips.map((clip) => clip.text)).toEqual(['只改第一条', 't1', 't2', 't3', 't4'])
    expect(edit(next, { kind: 'text', action: 'edit', clipId: 't0', text: '只改第一条' }).timeline).toBe(next)
  })

  it('复制：字、样式、位置、字体、大小都和原来一样，排在后面最近的空位；前面更近的空当不去', () => {
    const base = [['a', 0], ['b', 190], ['c', 280], ['d', 370]].reduce<KernelTimeline>((timeline, [id, at]) => add(timeline, String(id), 'title', Number(at)), createDefaultTimeline())
    const styled = edit(base, { kind: 'text', action: 'layout', clipId: 'b', position: { x: 0.2, y: 0.3 }, scale: 1.5, fontFamily: 'songti' }).timeline
    const { timeline: next, ok } = editTimeline(styled, [{ kind: 'duplicate', clipId: 'b' }])
    expect(ok).toBe(true)
    expect(spans(next)).toEqual([['a', 0, 90], ['b', 190, 280], ['c', 280, 370], ['d', 370, 460], ['b-copy', 460, 550]])
    expect(next.textClips[4]).toEqual({ ...next.textClips[1], id: 'b-copy', startFrame: 460, endFrame: 550 })
    expect(next.textClips[1]).toEqual(styled.textClips[1])
  })

  it('整条挪走：按次序插入，越过中点换位，没越过停在邻居边上', () => {
    const base = add(add(createDefaultTimeline(), 'a', 'caption', 0), 'b', 'caption', 90)
    expect(spans(time(base, 'b', 200, 290).timeline)).toEqual([['a', 0, 90], ['b', 200, 290]])
    expect(spans(time(base, 'b', 1, 91).timeline)).toEqual([['b', 0, 90], ['a', 90, 180]])
    expect(spans(time(base, 'b', 50, 140).timeline)).toEqual([['a', 0, 90], ['b', 90, 180]])
    expect(time(base, 'b', -50, 40).ok).toBe(false)
  })

  it('move 写第几帧：与写两头走同一条按次序插入；没有先后，写排在谁前面就拒绝', () => {
    const base = add(add(createDefaultTimeline(), 'a', 'caption', 0), 'b', 'title', 120)
    const move = (landing: { startFrame: number } | { beforeClipId: string }) => editTimeline(base, [{ kind: 'move', clipId: 'b', ...landing }])
    expect(spans(move({ startFrame: 200 }).timeline)).toEqual([['a', 0, 90], ['b', 200, 290]])
    expect(spans(move({ startFrame: 40 }).timeline)).toEqual([['b', 0, 90], ['a', 90, 180]])
    expect(spans(move({ startFrame: 50 }).timeline)).toEqual([['a', 0, 90], ['b', 90, 180]])
    expect(move({ startFrame: 120 }).timeline).toBe(base)
    expect(move({ beforeClipId: 'a' }).diagnostics).toMatchObject([{ code: 'position_needs_picture', message: 'b is a title, and only pictures have an order. Next: write startFrame 0 instead of beforeClipId' }])
    expect(editTimeline(base, [{ kind: 'move', clipId: 'z', startFrame: 0 }]).diagnostics[0].message).toContain('Clip not found: z. The timeline has a, b')
  })

  it('同一批里对调两条字幕、三条轮换都落对，回执无偏位，一次撤销全退', () => {
    const two = add(add(createDefaultTimeline(), 't1', 'caption', 0, 60), 't2', 'caption', 60, 60)
    for (const ops of [
      [{ kind: 'move', clipId: 't1', startFrame: 60 }, { kind: 'move', clipId: 't2', startFrame: 0 }],
      [{ kind: 'move', clipId: 't2', startFrame: 0 }, { kind: 'move', clipId: 't1', startFrame: 60 }],
      [{ kind: 'text', action: 'edit', clipId: 't1', startFrame: 60, endFrame: 120 }, { kind: 'text', action: 'edit', clipId: 't2', startFrame: 0, endFrame: 60 }],
    ] as TimelineOperation[][]) {
      const res = editTimeline(two, ops)
      expect(res.ok).toBe(true)
      expect(spans(res.timeline)).toEqual([['t2', 0, 60], ['t1', 60, 120]])
      expect(timelineReceipt(two, res.timeline, ops, res, []).notes).toBeUndefined()
    }

    const uneven = add(add(createDefaultTimeline(), 'short', 'caption', 0, 30), 'long', 'caption', 30, 90)
    const swappedUneven = editTimeline(uneven, [
      { kind: 'move', clipId: 'short', startFrame: 30 },
      { kind: 'move', clipId: 'long', startFrame: 0 },
    ])
    expect(spans(swappedUneven.timeline)).toEqual([['long', 0, 90], ['short', 90, 120]])

    const three = add(add(add(createDefaultTimeline(), 't1', 'caption', 0, 60), 't2', 'caption', 60, 60), 't3', 'caption', 120, 60)
    const forwardOps: TimelineOperation[] = [
      { kind: 'move', clipId: 't1', startFrame: 60 },
      { kind: 'move', clipId: 't2', startFrame: 120 },
      { kind: 'move', clipId: 't3', startFrame: 0 },
    ]
    const forward = editTimeline(three, forwardOps)
    expect(spans(forward.timeline)).toEqual([['t3', 0, 60], ['t1', 60, 120], ['t2', 120, 180]])
    expect(timelineReceipt(three, forward.timeline, forwardOps, forward, []).notes).toBeUndefined()

    const backwardOps: TimelineOperation[] = [
      { kind: 'text', action: 'edit', clipId: 't1', startFrame: 120, endFrame: 180 },
      { kind: 'text', action: 'edit', clipId: 't2', startFrame: 0, endFrame: 60 },
      { kind: 'text', action: 'edit', clipId: 't3', startFrame: 60, endFrame: 120 },
    ]
    const backward = editTimeline(three, backwardOps)
    expect(spans(backward.timeline)).toEqual([['t2', 0, 60], ['t3', 60, 120], ['t1', 120, 180]])
    expect(timelineReceipt(three, backward.timeline, backwardOps, backward, []).notes).toBeUndefined()

    useWorkbenchStore.setState({ timeline: two, timelineHistory: createTimelineHistory(), timelinePlayheadFrame: 0 })
    useWorkbenchStore.getState().retimeTimelineTextClip('t1', 60, 120)
    expect(spans(useWorkbenchStore.getState().timeline)).toEqual([['t2', 0, 60], ['t1', 60, 120]])
    expect(useWorkbenchStore.getState().timelineHistory.entries.pastStates).toHaveLength(1)
    useWorkbenchStore.getState().undoTimeline()
    expect(spans(useWorkbenchStore.getState().timeline)).toEqual([['t1', 0, 60], ['t2', 60, 120]])
  })

  it.each([10, 15, 30, 45, 60])('带空隙（%i 帧）的三条字幕轮换落位准确且回执无偏位', (gap) => {
    const duration = 30
    const [p0, p1, p2] = [0, duration + gap, (duration + gap) * 2]
    const gapped = add(add(add(createDefaultTimeline(), 't1', 'caption', p0, duration), 't2', 'caption', p1, duration), 't3', 'caption', p2, duration)

    const forwardMove: TimelineOperation[] = [
      { kind: 'move', clipId: 't1', startFrame: p1 },
      { kind: 'move', clipId: 't2', startFrame: p2 },
      { kind: 'move', clipId: 't3', startFrame: p0 },
    ]
    const forward = editTimeline(gapped, forwardMove)
    expect(forward.ok).toBe(true)
    expect(spans(forward.timeline)).toEqual([['t3', p0, p0 + duration], ['t1', p1, p1 + duration], ['t2', p2, p2 + duration]])
    expect(timelineReceipt(gapped, forward.timeline, forwardMove, forward, []).notes).toBeUndefined()

    const forwardEdit: TimelineOperation[] = [
      { kind: 'text', action: 'edit', clipId: 't1', startFrame: p1, endFrame: p1 + duration },
      { kind: 'text', action: 'edit', clipId: 't2', startFrame: p2, endFrame: p2 + duration },
      { kind: 'text', action: 'edit', clipId: 't3', startFrame: p0, endFrame: p0 + duration },
    ]
    const edited = editTimeline(gapped, forwardEdit)
    expect(spans(edited.timeline)).toEqual([['t3', p0, p0 + duration], ['t1', p1, p1 + duration], ['t2', p2, p2 + duration]])
    expect(timelineReceipt(gapped, edited.timeline, forwardEdit, edited, []).notes).toBeUndefined()

    const backwardMove: TimelineOperation[] = [
      { kind: 'move', clipId: 't1', startFrame: p2 },
      { kind: 'move', clipId: 't2', startFrame: p0 },
      { kind: 'move', clipId: 't3', startFrame: p1 },
    ]
    const backward = editTimeline(gapped, backwardMove)
    expect(spans(backward.timeline)).toEqual([['t2', p0, p0 + duration], ['t3', p1, p1 + duration], ['t1', p2, p2 + duration]])
    expect(timelineReceipt(gapped, backward.timeline, backwardMove, backward, []).notes).toBeUndefined()
  })

  it.each([30, 45, 60])('带空隙（%i 帧）先移中段再移首尾（t2→p2, t1→p1, t3→p0）不把已就位字幕推偏', (gap) => {
    const duration = 30
    const [p0, p1, p2] = [0, duration + gap, (duration + gap) * 2]
    const gapped = add(add(add(createDefaultTimeline(), 't1', 'caption', p0, duration), 't2', 'caption', p1, duration), 't3', 'caption', p2, duration)
    const expectedForward = [['t3', p0, p0 + duration], ['t1', p1, p1 + duration], ['t2', p2, p2 + duration]]
    const expectedBackward = [['t2', p0, p0 + duration], ['t3', p1, p1 + duration], ['t1', p2, p2 + duration]]

    const sequences: Array<{ ops: TimelineOperation[]; expected: typeof expectedForward }> = [
      {
        ops: [
          { kind: 'move', clipId: 't2', startFrame: p2 },
          { kind: 'move', clipId: 't1', startFrame: p1 },
          { kind: 'move', clipId: 't3', startFrame: p0 },
        ],
        expected: expectedForward,
      },
      {
        ops: [
          { kind: 'text', action: 'edit', clipId: 't2', startFrame: p2, endFrame: p2 + duration },
          { kind: 'text', action: 'edit', clipId: 't1', startFrame: p1, endFrame: p1 + duration },
          { kind: 'text', action: 'edit', clipId: 't3', startFrame: p0, endFrame: p0 + duration },
        ],
        expected: expectedForward,
      },
      {
        ops: [
          { kind: 'text', action: 'edit', clipId: 't1', startFrame: p2, endFrame: p2 + duration },
          { kind: 'text', action: 'edit', clipId: 't2', startFrame: p0, endFrame: p0 + duration },
          { kind: 'text', action: 'edit', clipId: 't3', startFrame: p1, endFrame: p1 + duration },
        ],
        expected: expectedBackward,
      },
    ]

    for (const { ops, expected } of sequences) {
      const batch = editTimeline(gapped, ops)
      expect(batch.ok).toBe(true)
      expect(spans(batch.timeline)).toEqual(expected)
      expect(timelineReceipt(gapped, batch.timeline, ops, batch, []).notes).toBeUndefined()

      const sequential = ops.reduce<KernelTimeline>((state, op) => {
        const step = editTimeline(state, [op])
        expect(step.ok).toBe(true)
        return step.timeline
      }, gapped)
      expect(spans(sequential)).toEqual(expected)
    }
  })

  it.each([200, 215])('挪到最后一条字幕后面的空处（第 %i 帧）：说几帧就几帧，中间的字幕一条不动', (startFrame) => {
    const base = add(add(add(createDefaultTimeline(), 'a', 'caption', 0, 60), 'b', 'title', 90, 30), 'c', 'caption', 150, 50)
    const landed = [['b', 90, 120], ['c', 150, 200], ['a', startFrame, startFrame + 60]]
    expect(spans(editTimeline(base, [{ kind: 'move', clipId: 'a', startFrame }]).timeline)).toEqual(landed)
    expect(spans(time(base, 'a', startFrame, startFrame + 60).timeline)).toEqual(landed)
  })

  it('只动一头 = 改长短：碰到相邻字幕停住，不改另一头，至少留 1 帧', () => {
    const base = add(add(createDefaultTimeline(), 'a', 'caption', 0), 'b', 'caption', 120)
    expect(spans(time(base, 'a', 0, 45).timeline)).toEqual([['a', 0, 45], ['b', 120, 210]])
    expect(spans(time(base, 'a', 30, 90).timeline)).toEqual([['a', 30, 90], ['b', 120, 210]])
    expect(spans(time(base, 'a', 0, 999).timeline)).toEqual([['a', 0, 120], ['b', 120, 210]])
    expect(spans(time(base, 'b', 10, 210).timeline)).toEqual([['a', 0, 90], ['b', 90, 210]])
    expect(time(base, 'a', 90, 90).ok).toBe(false)
  })

  it('两头一起改长短（对齐到所在镜头）：留在原处，两头各自碰到相邻字幕停住', () => {
    const base = add(add(add(createDefaultTimeline(), 'a', 'caption', 0, 10), 'b', 'caption', 20, 50), 'c', 'caption', 110, 60)
    expect(spans(time(base, 'b', 0, 150).timeline)).toEqual([['a', 0, 10], ['b', 10, 110], ['c', 110, 170]])
    expect(spans(time(base, 'b', 15, 100).timeline)).toEqual([['a', 0, 10], ['b', 15, 100], ['c', 110, 170]])
    // 新位置和原来不挨着就按次序插入，长短照给的。
    expect(spans(time(base, 'b', 120, 200).timeline)).toEqual([['a', 0, 10], ['c', 60, 120], ['b', 120, 200]])
  })

  it('新字幕落在别的字幕上：接在它后面', () => {
    const base = add(add(createDefaultTimeline(), 'a', 'caption', 0), 'b', 'caption', 1)
    expect(spans(base)).toEqual([['a', 0, 90], ['b', 90, 180]])
  })

  it('删除；没有这一条就什么都不动', () => {
    const base = add(createDefaultTimeline(), 'a', 'title', 0)
    expect(edit(base, { kind: 'text', action: 'remove', clipId: 'a' }).timeline.textClips).toHaveLength(0)
    expect(edit(base, { kind: 'text', action: 'remove', clipId: 'nope' }).timeline).toBe(base)
  })

  it('位置只写一个方向：另一个留原来的，没调过的留这种字幕本来的地方', () => {
    const base = add(add(createDefaultTimeline(), 'a', 'caption', 0), 'b', 'title', 120)
    const put = (timeline: KernelTimeline, clipId: string, position: { x?: number; y?: number }) => edit(timeline, { kind: 'text', action: 'edit', clipId, position })
    expect(put(base, 'a', { y: 0.2 }).timeline.textClips[0].position).toEqual({ x: 0.5, y: 0.2 })
    expect(put(base, 'b', { x: 0.1 }).timeline.textClips[1].position).toEqual({ x: 0.1, y: 0.5 })
    expect(put(put(base, 'a', { x: 0.2, y: 0.3 }).timeline, 'a', { y: 0.9 }).timeline.textClips[0].position).toEqual({ x: 0.2, y: 0.9 })
    expect(put(base, 'a', { y: 3 }).diagnostics[0].message).toMatch(/Next: write x and y from 0 to 1, and scale or fontFamily within their limits$/)
  })

  it('换位置、缩放、字体；空补丁不动', () => {
    const base = add(createDefaultTimeline(), 'a', 'caption', 0)
    const moved = edit(base, { kind: 'text', action: 'edit', clipId: 'a', position: { x: 0.2, y: 0.3 }, scale: 2, fontFamily: 'songti' }).timeline
    expect(moved.textClips[0]).toMatchObject({ position: { x: 0.2, y: 0.3 }, scale: 2, fontFamily: 'songti' })
    expect(edit(moved, { kind: 'text', action: 'edit', clipId: 'a', fontFamily: 'songti' }).timeline).toBe(moved) // 同值无变化返回同引用
    expect(edit(base, { kind: 'text', action: 'edit', clipId: 'a' }).timeline).toBe(base)
  })
})

describe('外部客户端照 0.25.1 的说明写', () => {
  const C = { id: 'c', text: '开场', style: 'caption', startFrame: 0, endFrame: 30 } as const
  const D = { id: 'd', text: '回望', style: 'caption', startFrame: 60, endFrame: 90 } as const
  // 右边是 0.25.1 的内核对同一句话给出的结果。
  it.each([
    [{ action: 'style', style: 'title' }, [{ ...C, style: 'title' }, D]],
    [{ action: 'time', startFrame: 10, endFrame: 50 }, [{ ...C, startFrame: 10, endFrame: 50 }, D]],
    [{ action: 'layout', position: { x: 0.5, y: 0.2 }, scale: 2, fontFamily: 'kaiti' }, [{ ...C, position: { x: 0.5, y: 0.2 }, scale: 2, fontFamily: 'kaiti' }, D]],
    [{ action: 'edit', text: '新的开场' }, [{ ...C, text: '新的开场' }, D]],
    [{ action: 'remove' }, [D]],
  ])('%o', (fields, after) => {
    const base = { ...createDefaultTimeline(), textClips: [C, D] } as KernelTimeline
    const result = editTimeline(base, [timelineOperationSchema.parse({ kind: 'text', clipId: 'c', ...fields }) as TimelineOperation])
    expect(result.diagnostics).toEqual([])
    expect(result.timeline.textClips).toEqual(after)
  })
})

describe('读字幕', () => {
  it('resolveActiveTextClipsAtFrame 按区间筛', () => {
    const base = add(add(createDefaultTimeline(), 'a', 'caption', 0), 'b', 'title', 100)
    expect(resolveActiveTextClipsAtFrame(base, 10).map((clip) => clip.style)).toEqual(['caption'])
    expect(resolveActiveTextClipsAtFrame(base, 95)).toHaveLength(0)
    expect(resolveActiveTextClipsAtFrame(base, 150).map((clip) => clip.style)).toEqual(['title'])
  })

  it('computeTimelineDuration 末尾文字 clip 撑出时长', () => {
    expect(computeTimelineDuration(add(createDefaultTimeline(), 'a', 'title', 200))).toBe(290)
  })
})

it('defaults new captions to 01 at 5.6% of the short edge, with an adaptive portrait anchor', () => {
  const base = add(createDefaultTimeline(), 'a', 'caption', 0)
  const clip = base.textClips[0]
  expect(clip.look).toEqual({ preset: 'classic-white-stroke' })
  expect(resolveTextBox(clip, 1000, 1800)).toMatchObject({ fontSizePx: 56, centerY: 1404, hasBackdrop: false })
  expect(resolveTextBox(clip, 1800, 1000)).toMatchObject({ fontSizePx: 56, centerY: 860 })
  const moved = editTimeline(base, [{ kind: 'caption-look', clipId: 'a', applyToAll: false, edit: { y: 0.86 } }])
  expect(resolveTextBox(moved.timeline.textClips[0], 1000, 1800).centerY).toBe(1548)
})
