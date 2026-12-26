import { describe, expect, it } from 'vitest'
import { timelineOperationSchema } from '../../../../electron/shared/timeline/timelineOperations'
import { resolveTextBox } from '../textLayout'
import { computeTimelineDuration, resolveActiveTextClipsAtFrame } from '../timelineMath'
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

  it('整条挪走：保持时长，落到被占的位置就滑到最近的空位', () => {
    const base = add(add(createDefaultTimeline(), 'a', 'caption', 0), 'b', 'caption', 90)
    expect(spans(time(base, 'b', 200, 290).timeline)).toEqual([['a', 0, 90], ['b', 200, 290]])
    expect(spans(time(base, 'b', 1, 91).timeline)).toEqual([['a', 0, 90], ['b', 90, 180]])
    expect(time(base, 'b', -50, 40).ok).toBe(false)
  })

  it('move 写第几帧：整条挪走，和写两头一样；没有先后，写排在谁前面就拒绝', () => {
    const base = add(add(createDefaultTimeline(), 'a', 'caption', 0), 'b', 'title', 120)
    const move = (landing: { startFrame: number } | { beforeClipId: string }) => editTimeline(base, [{ kind: 'move', clipId: 'b', ...landing }])
    expect(spans(move({ startFrame: 200 }).timeline)).toEqual([['a', 0, 90], ['b', 200, 290]])
    expect(spans(move({ startFrame: 40 }).timeline)).toEqual([['a', 0, 90], ['b', 90, 180]])
    expect(move({ startFrame: 120 }).timeline).toBe(base)
    expect(move({ beforeClipId: 'a' }).diagnostics).toMatchObject([{ code: 'position_needs_picture', message: 'b is a title, and only pictures have an order. Next: write startFrame 0 instead of beforeClipId' }])
    expect(editTimeline(base, [{ kind: 'move', clipId: 'z', startFrame: 0 }]).diagnostics[0].message).toContain('Clip not found: z. The timeline has a, b')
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
    // 新位置和原来不挨着就还是整条挪走，长短照给的。
    expect(spans(time(base, 'b', 120, 200).timeline)).toEqual([['a', 0, 10], ['c', 110, 170], ['b', 170, 250]])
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
