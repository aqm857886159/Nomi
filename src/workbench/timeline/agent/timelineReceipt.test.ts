import { describe, expect, it } from 'vitest'
import { editTimeline, type TimelineOperation } from '../kernel/timelineKernel'
import { loadTimeline } from '../kernel/timelineSavedForm'
import { timelineReceipt } from './timelineReceipt'

// 三段视频首尾相接，和真模型评测用的那条片子一样。原操作照抄真模型当时发的。
const video = (id: string, startFrame: number, endFrame: number, frameCount: number, offsetStartFrame = 0) => ({
  id, type: 'video', sourceNodeId: `node-${id.at(-1)}`, label: id, startFrame, endFrame, frameCount, offsetStartFrame, offsetEndFrame: frameCount - offsetStartFrame - endFrame + startFrame, url: `nomi-local://x/${id}.mp4`,
})
const caption = (id: string, startFrame: number, endFrame: number) => ({ id, text: id, style: 'caption', startFrame, endFrame })
const film = (textClips: ReturnType<typeof caption>[] = []) => loadTimeline({
  tracks: [{ id: 'videoTrack', type: 'video', clips: [video('clip-a', 0, 240, 240), video('clip-b', 240, 360, 120), video('clip-c', 360, 480, 900, 300)] }, { id: 'audioTrack', type: 'audio', clips: [] }],
  textClips,
}).timeline
const CAPTIONED = [caption('caption-b', 270, 330), caption('caption-c', 390, 450)]

function edit(base: ReturnType<typeof film>, operations: TimelineOperation[]) {
  const result = editTimeline(base, operations)
  const spans = Object.fromEntries([...result.timeline.tracks.flatMap((track) => track.clips), ...result.timeline.textClips].map((item) => [item.id, `${item.startFrame}-${item.endFrame}`]))
  return { result, spans, receipt: timelineReceipt(base, result.timeline, operations, result, []) }
}
const changedIds = ({ changed = [] }: ReturnType<typeof timelineReceipt>) => changed.map(({ clipId }) => clipId)

describe('要的位置和落下的位置', () => {
  it('时间轴以实际小数帧率换算，移除时说原位置，跟随时说新位置', () => {
    const base = { ...film(CAPTIONED), fps: 24000 / 1001 }
    const operations: TimelineOperation[] = [{ kind: 'remove', clipIds: ['clip-b'], ripple: true }]
    const result = editTimeline(base, operations)
    const receipt = timelineReceipt(base, result.timeline, operations, result, [], undefined, id => id === 'node-b' ? '镜 08' : '镜 09')
    expect(receipt.captionsRemoved).toMatchObject([{ clipId: 'caption-b', shot: '镜 08', time: '11.26–13.76 s' }])
    expect(receipt.captionsMoved).toMatchObject([{ clipId: 'caption-c', shot: '镜 09', time: '11.26–13.76 s', startFrame: 270, wasStartFrame: 390 }])
  })

  it('挪了没挪动：说要哪几秒、停在哪几秒、谁占着；没变的不算改过', () => {
    const { receipt, spans } = edit(film(), [
      { kind: 'trim', clipId: 'clip-a', edge: 'left', deltaFrame: 30 },
      { kind: 'move', clipId: 'clip-b', startFrame: 210 },
      { kind: 'move', clipId: 'clip-c', startFrame: 330 },
    ])
    expect(spans).toEqual({ 'clip-a': '30-240', 'clip-b': '240-360', 'clip-c': '360-480' })
    expect(receipt.notes).toEqual(['Not as asked (2): clip-b is at 8.00–12.00 s, not 7.00–11.00 s: clip-a (1.00–8.00 s) is there; clip-c is at 12.00–16.00 s, not 11.00–15.00 s: clip-b (8.00–12.00 s) is there'])
    expect(changedIds(receipt)).toEqual(['clip-a'])
  })

  it('当步没落到、后面的步骤让它落到了：一句不说', () => {
    const early: TimelineOperation = { kind: 'move', clipId: 'clip-b', startFrame: 150 }
    expect(edit(film(), [early]).receipt.notes).toContain('Not as asked (1): clip-b is at 8.00–12.00 s, not 5.00–9.00 s: clip-a (0.00–8.00 s) is there')
    const { receipt, spans } = edit(film(), [early, { kind: 'trim', clipId: 'clip-a', edge: 'right', deltaFrame: -90, ripple: true }])
    expect(spans).toEqual({ 'clip-a': '0-150', 'clip-b': '150-270', 'clip-c': '270-390' })
    expect(receipt.notes).toBeUndefined()
  })

  it('三段倒着排，每一段都落在说的那一帧：一句不说', () => {
    const { receipt, spans } = edit(film(), [
      { kind: 'move', clipId: 'clip-c', startFrame: 0 },
      { kind: 'move', clipId: 'clip-a', startFrame: 120 },
      { kind: 'move', clipId: 'clip-b', startFrame: 360 },
    ])
    expect(spans).toEqual({ 'clip-c': '0-120', 'clip-a': '120-360', 'clip-b': '360-480' })
    expect(receipt.notes).toBeUndefined()
    expect(changedIds(receipt).sort()).toEqual(['clip-a', 'clip-b', 'clip-c'])
  })

  it('当步正好落到、后面插进来的一镜把它推开：不算没落到', () => {
    const { receipt } = edit(film(), [{ kind: 'move', clipId: 'clip-b', startFrame: 0 }, { kind: 'move', clipId: 'clip-c', startFrame: 0 }])
    expect(receipt.notes).toBeUndefined()
  })

  it('当步正好落到、后面挪别的字幕顺带把它拉偏：回执如实报偏位', () => {
    const gapped = film([caption('t1', 0, 30), caption('t2', 60, 90), caption('t3', 120, 150)])
    const { receipt, spans } = edit(gapped, [
      { kind: 'move', clipId: 't1', startFrame: 60 },
      { kind: 'move', clipId: 't2', startFrame: 120 },
    ])
    expect(spans).toMatchObject({ t1: '30-60', t3: '90-120', t2: '120-150' })
    expect(receipt.notes).toContain('Not as asked (1): t1 is at 1.00–2.00 s, not 2.00–3.00 s: that place was taken then and is free now')
  })

  it('三条带空隙的字幕轮着换，最后一条挪到末尾之后：每条都落在说的那一帧，一句不说', () => {
    const { receipt, spans } = edit(film([caption('t1', 0, 30), caption('t2', 60, 90), caption('t3', 120, 150)]), [
      { kind: 'move', clipId: 't2', startFrame: 0 },
      { kind: 'move', clipId: 't3', startFrame: 60 },
      { kind: 'move', clipId: 't1', startFrame: 120 },
    ])
    expect(spans).toMatchObject({ t2: '0-30', t3: '60-90', t1: '120-150' })
    expect(receipt.notes).toBeUndefined()
  })

  it.each([
    ['片尾以后', film(), { kind: 'move', clipId: 'clip-a', startFrame: 1000 }, 'clip-a is at 8.00–16.00 s, not 33.33–41.33 s: the last one closes up to the one before it'],
    ['字幕要的地方有别的字幕', film(CAPTIONED), { kind: 'text', action: 'add', id: 'note', text: '到了', style: 'caption', startFrame: 300, endFrame: 360 }, 'note is at 11.00–13.00 s, not 10.00–12.00 s: caption-b (9.00–11.00 s) is there'],
    ['字幕拉长碰到下一条', film(CAPTIONED), { kind: 'text', action: 'edit', clipId: 'caption-b', endFrame: 420 }, 'caption-b is at 9.00–13.00 s, not 9.00–14.00 s: caption-c (13.00–15.00 s) is there'],
    ['素材不够长', film(), { kind: 'trim', clipId: 'clip-a', edge: 'right', deltaFrame: 60 }, 'clip-a got 0.00 s of the requested 2.00 s longer: the source ends there'],
    ['前面有一段挡着', film(), { kind: 'trim', clipId: 'clip-c', edge: 'left', deltaFrame: -60 }, 'clip-c got 0.00 s of the requested 2.00 s longer: clip-b (8.00–12.00 s) was in the way. Write ripple:true to make the later shots follow'],
    ['说裁到多长、素材不够', film(), { kind: 'trim', clipId: 'clip-b', durationFrames: 180, ripple: true }, 'clip-b got 0.00 s of the requested 2.00 s longer: the source ends there'],
    ['字幕整条挪到片尾以后', film(CAPTIONED), { kind: 'move', clipId: 'caption-b', startFrame: 400 }, 'caption-b is at 13.00–15.00 s, not 13.33–15.33 s: the last one closes up to the one before it'],
    ['字幕整条挪、没过前一条中点', film(CAPTIONED), { kind: 'move', clipId: 'caption-c', startFrame: 305 }, 'caption-c is at 11.00–13.00 s, not 10.17–12.17 s: caption-b (9.00–11.00 s) is there'],
    ['至少留一帧', film(), { kind: 'trim', clipId: 'clip-b', edge: 'right', deltaFrame: -500 }, 'clip-b got 3.97 s of the requested 16.67 s shorter: the clip and its captions need a minimum duration'],
  ] as [string, ReturnType<typeof film>, TimelineOperation, string][])('%s', (_name, base, operation, note) => {
    expect(edit(base, [operation]).receipt.notes).toContain(`Not as asked (1): ${note}`)
  })

  it('说裁到多长、正好那么长：一句不说；字幕整条挪过去算改了它', () => {
    const { receipt, spans } = edit(film(CAPTIONED), [{ kind: 'trim', clipId: 'clip-a', durationFrames: 90, ripple: true }, { kind: 'move', clipId: 'caption-b', startFrame: 130 }])
    expect(spans).toMatchObject({ 'clip-a': '0-90', 'clip-b': '90-210', 'caption-b': '130-190' })
    expect(receipt.notes).toBeUndefined()
    expect(receipt.changed).toContainEqual({ op: 'move', clipId: 'caption-b', startFrame: 130, endFrame: 190, time: '4.33–6.33 s' })
  })

  it('什么都没变：直说', () => {
    const { receipt } = edit(film(), [{ kind: 'trim', clipId: 'clip-a', edge: 'right', deltaFrame: 60 }])
    expect(receipt.changed).toBeUndefined()
    expect(receipt.notes).toContain('Nothing on the timeline changed')
  })
})

describe('旁注说的是整批做完的样子', () => {
  it('半路上被压短、后来又删掉的字幕不提', () => {
    const squeeze: TimelineOperation[] = [{ kind: 'trim', clipId: 'clip-b', edge: 'right', deltaFrame: -90 }]
    expect(edit(film(CAPTIONED), squeeze).receipt.notes?.join()).toContain('caption-b')
    expect(edit(film(CAPTIONED), [...squeeze, { kind: 'remove', clipIds: ['caption-b'] }]).receipt.notes).toBeUndefined()
  })

  it('接缝断了、转场跟着去掉就说；后面又加回来就不说', () => {
    const joined = editTimeline(film(), [{ kind: 'transition', action: 'set', fromClipId: 'clip-b', toClipId: 'clip-c', type: 'dissolve', durationFrames: 15 }]).timeline
    const apart: TimelineOperation[] = [{ kind: 'move', clipId: 'clip-c', startFrame: 0 }]
    expect(edit(joined, apart).receipt.notes).toEqual(['Removed with their cut (1): clip-b>clip-c dissolve'])
    expect(edit(joined, [...apart, { kind: 'move', clipId: 'clip-c', startFrame: 360 }, { kind: 'transition', action: 'set', fromClipId: 'clip-b', toClipId: 'clip-c', type: 'dissolve', durationFrames: 15 }]).receipt.notes).toEqual(['Nothing on the timeline changed'])
  })
})

describe('remove 收片段编号，也收字幕编号', () => {
  it('镜头和它的字幕一批删掉，后一镜和字幕挪到要的地方', () => {
    const { spans, receipt } = edit(film(CAPTIONED), [
      { kind: 'remove', clipIds: ['clip-b'] },
      { kind: 'move', clipId: 'clip-c', startFrame: 240 },
      { kind: 'remove', clipIds: ['caption-b'] },
      { kind: 'text', action: 'edit', clipId: 'caption-c', startFrame: 270, endFrame: 330 },
    ])
    expect(spans).toEqual({ 'clip-a': '0-240', 'clip-c': '240-360', 'caption-c': '270-330' })
    expect(changedIds(receipt).sort()).toEqual(['caption-b', 'caption-c', 'clip-b', 'clip-c'])
    expect(receipt.notes).toBeUndefined()
  })

  it('先删字幕再删镜头，后面整体往前', () => {
    const { spans } = edit(film(CAPTIONED), [{ kind: 'remove', clipId: 'caption-b' }, { kind: 'remove', clipId: 'clip-b' }, { kind: 'ripple', fromFrame: 240, deltaFrame: -120 }])
    expect(spans).toEqual({ 'clip-a': '0-240', 'clip-c': '240-360', 'caption-c': '270-330' })
  })

  it('前一步已经连字幕一起带走：算做到了，回执写明删了它', () => {
    const { result, receipt } = edit(film(CAPTIONED), [{ kind: 'remove', clipIds: ['clip-b'], ripple: true }, { kind: 'remove', clipIds: ['caption-b'] }])
    expect(result.ok).toBe(true)
    expect(receipt.changed).toContainEqual({ op: 'remove', clipId: 'caption-b', time: '9.00–11.00 s' })
  })

  it('从没有过的编号：一处不动，列出现有的片段和字幕', () => {
    const base = film(CAPTIONED)
    const { result } = edit(base, [{ kind: 'remove', clipIds: ['clip-b'] }, { kind: 'remove', clipIds: ['caption-b', 'caption-z'] }])
    expect(result.ok).toBe(false)
    expect(result.timeline).toBe(base)
    expect(result.diagnostics).toMatchObject([{ code: 'clip_not_found', operationIndex: 1 }])
    expect(result.diagnostics[0].message).toContain('caption-z. The timeline has clip-a, clip-c, caption-b, caption-c')
  })
})

describe('aspect 回执', () => {
  it('改到新画幅时报出目标画幅和会露黑边的片段，已在目标画幅时直接说明没改动', () => {
    const base = film()
    const ratios = new Map([['clip-a', 16 / 9], ['clip-c', 16 / 9]])
    const ops: TimelineOperation[] = [{ kind: 'aspect', aspectRatio: '9:16' }]
    const changed = editTimeline(base, ops)
    const receipt = timelineReceipt(base, changed.timeline, ops, changed, [], ratios)
    expect(receipt.aspectRatio).toBe('9:16')
    expect(receipt.notes?.[0]).toContain('Aspect ratio changed to 9:16.')
    expect(receipt.notes?.[0]).toContain('2 clips show top/bottom black bars')
    expect(receipt.notes?.[0]).toContain('clip-a, clip-c')
    // b 没量到，不能和已量到且没有黑边的 b 都从回执里消失。
    expect(receipt.notes?.join(' ')).toContain('Source dimensions unavailable for: clip-b')
    const measured = timelineReceipt(base, changed.timeline, ops, changed, [], new Map(ratios).set('clip-b', 9 / 16))
    expect(measured.notes?.join(' ')).not.toContain('clip-b')

    const noop = editTimeline(changed.timeline, ops)
    expect(noop.timeline).toBe(changed.timeline)
    const noopReceipt = timelineReceipt(changed.timeline, noop.timeline, ops, noop, [], ratios)
    expect(noopReceipt.aspectRatio).toBeUndefined()
    expect(noopReceipt.notes).toEqual(['Already 9:16; nothing on the timeline changed'])
  })
})
