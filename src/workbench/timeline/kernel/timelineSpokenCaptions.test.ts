import { describe, expect, it } from 'vitest'
import { spokenCaptionsAffectedByReplacement } from './timelineFollow'
import type { TimelineClip, TimelineTextClip } from '../timelineTypes'
import { copyOf, cutOf, editTimeline, type TimelineOperation } from './timelineKernel'
import { loadTimeline, saveTimeline, type KernelTimeline } from './timelineSavedForm'

// 听出来的字幕跟着话走：话在哪一帧响，字幕就在哪一帧；话没了，字幕就没了。手写的字幕还是老规矩，一帧不变。

/** 一段会说话的：编号、素材、在时间轴上的位置、从素材第几帧放起。素材都是 300 帧。 */
type Talk = [id: string, source: string, startFrame: number, endFrame: number, from?: number]
const SOURCE = 300
const clip = (type: TimelineClip['type'], [id, source, startFrame, endFrame, from = 0]: Talk): TimelineClip =>
  ({ id, type, sourceNodeId: source, label: id, startFrame, endFrame, frameCount: SOURCE, offsetStartFrame: from, offsetEndFrame: SOURCE - from - (endFrame - startFrame) })
type Line = [text: string, source: string | null, startFrame: number, endFrame: number]
const film = (videos: Talk[], lines: Line[], sounds: Talk[] = []): KernelTimeline => loadTimeline({
  tracks: [{ id: 'v', type: 'video', clips: videos.map((item) => clip('video', item)) }, { id: 's', type: 'audio', clips: sounds.map((item) => clip('audio', item)) }],
  textClips: lines.map(([text, source, startFrame, endFrame]) => ({ id: text, text, style: 'caption', startFrame, endFrame, ...(source ? { sourceNodeId: source, spoken: true } : {}) })),
}).timeline
const captions = (clips: readonly TimelineTextClip[]) => [...clips].sort((left, right) => left.startFrame - right.startFrame).map((item) => `${item.text} ${item.startFrame}-${item.endFrame}`).join(' | ')
const after = (base: KernelTimeline, ...operations: TimelineOperation[]) => {
  const result = editTimeline(base, operations)
  expect(result.diagnostics).toEqual([])
  return captions(result.timeline.textClips)
}

/** 第 1 镜 a 说三句，第 2 镜 b 说两句。 */
const TWO = film([['a', 'A', 0, 300], ['b', 'B', 300, 600]], [['a1', 'A', 20, 80], ['a2', 'A', 100, 180], ['a3', 'A', 200, 280], ['b1', 'B', 320, 380], ['b2', 'B', 420, 560]])

describe('加完字幕再剪', () => {
  it('裁尾：裁掉的那几句没了，裁到一半的跟着裁，后面的镜头不受影响', () => {
    expect(after(TWO, { kind: 'trim', clipId: 'a', edge: 'right', deltaFrame: -150 })).toBe('a1 20-80 | a2 100-150 | b1 320-380 | b2 420-560')
    expect(after(TWO, { kind: 'trim', clipId: 'a', edge: 'right', deltaFrame: -150, ripple: true })).toBe('a1 20-80 | a2 100-150 | b1 170-230 | b2 270-410')
  })
  it('裁头：留下的几句还在说它的那一帧，不往新开头挤', () => {
    expect(after(TWO, { kind: 'trim', clipId: 'a', edge: 'left', deltaFrame: 120 })).toBe('a2 120-180 | a3 200-280 | b1 320-380 | b2 420-560')
    expect(after(TWO, { kind: 'trim', clipId: 'a', edge: 'left', deltaFrame: 120, ripple: true })).toBe('a2 0-60 | a3 80-160 | b1 200-260 | b2 300-440')
  })
  it('只剩一眨眼的不留；句子再多也不挡着裁短', () => {
    expect(after(TWO, { kind: 'trim', clipId: 'a', edge: 'right', deltaFrame: -195 })).toBe('a1 20-80 | b1 320-380 | b2 420-560')
    const chatty = film([['a', 'A', 0, 300]], Array.from({ length: 10 }, (_, index): Line => [`t${index}`, 'A', index * 30, index * 30 + 30]))
    const cut = editTimeline(chatty, [{ kind: 'trim', clipId: 'a', edge: 'right', deltaFrame: -296 }]).timeline
    expect([cut.tracks.flatMap((track) => track.clips).map((item) => item.endFrame), captions(cut.textClips)]).toEqual([[4], ''])
  })
  it('挪走：整段的字幕跟着去，别的镜头换位也各跟各的', () => {
    expect(after(TWO, { kind: 'move', clipId: 'a', beforeClipId: 'end' })).toBe('b1 20-80 | b2 120-260 | a1 320-380 | a2 400-480 | a3 500-580')
  })
  it('删掉：收空当、留空当都跟着没', () => {
    expect(after(TWO, { kind: 'remove', clipIds: ['a'], ripple: true })).toBe('b1 20-80 | b2 120-260')
    expect(after(TWO, { kind: 'remove', clipIds: ['a'] })).toBe('b1 320-380 | b2 420-560')
  })
  it('切一刀：一句不少。再删后半段，跨过刀口的那句裁到刀口', () => {
    const split: TimelineOperation = { kind: 'split', clipId: 'a', atFrame: 130, rightClipId: 'tail' }
    expect(after(TWO, split)).toBe(captions(TWO.textClips))
    expect(after(TWO, split, { kind: 'remove', clipIds: ['tail'] })).toBe('a1 20-80 | a2 100-130 | b1 320-380 | b2 420-560')
    expect(after(TWO, split, { kind: 'remove', clipIds: ['a'], ripple: true })).toBe('a2 0-50 | a3 70-150 | b1 190-250 | b2 290-430')
    expect(after(TWO, split, { kind: 'trim', clipId: 'tail', edge: 'right', deltaFrame: -120 })).toBe('a1 20-80 | a2 100-180 | b1 320-380 | b2 420-560')
  })
  it('换看哪一截、换素材：话挪到哪字幕到哪，话没了字幕没。原位重拍保留全部字幕', () => {
    expect(after(TWO, { kind: 'source-window', clipId: 'a', sourceStartFrame: 90, sourceEndFrame: 290 })).toBe('a2 10-90 | a3 110-190 | b1 320-380 | b2 420-560')
    const media = (source: string) => clip('video', ['next', source, 0, 300])
    expect(after(TWO, { kind: 'replace', clipId: 'a', clip: media('C') })).toBe('b1 320-380 | b2 420-560')
    expect(after(TWO, { kind: 'replace', clipId: 'a', clip: media('A'), regenerated: true })).toBe(captions(TWO.textClips))
    expect(after(TWO, { kind: 'replace', clipId: 'a', clip: { ...media('A'), url: 'nomi-local://take-2.mp4' }, regenerated: true })).toBe(captions(TWO.textClips))
  })
  it('配音的字幕跟着配音走，不跟它底下的画面', () => {
    const voiced = film([['a', 'A', 0, 300], ['b', 'B', 300, 600]], [['v1', 'V', 130, 180], ['v2', 'V', 220, 290]], [['v', 'V', 100, 300]])
    expect(after(voiced, { kind: 'trim', clipId: 'v', edge: 'right', deltaFrame: -100 })).toBe('v1 130-180')
    expect(after(voiced, { kind: 'move', clipId: 'v', startFrame: 320 })).toBe('v1 350-400 | v2 440-510')
    expect(after(voiced, { kind: 'remove', clipIds: ['v'] })).toBe('')
  })
  it('创作者自己拖长到下一镜的那头不收；改过字的照样跟着走', () => {
    const kept = film([['a', 'A', 0, 100], ['b', 'B', 100, 200]], [['a1', 'A', 60, 130]])
    expect(after(kept, { kind: 'trim', clipId: 'b', edge: 'right', deltaFrame: -20 })).toBe('a1 60-130')
    expect(after(TWO, { kind: 'text', action: 'edit', clipId: 'a2', text: '改过' }, { kind: 'trim', clipId: 'a', edge: 'left', deltaFrame: 120, ripple: true })).toBe('改过 0-60 | a3 80-160 | b1 200-260 | b2 300-440')
  })
  it('手写的字幕混在里面：老规矩不变，留空当删时不动；裁得太短挤到一起，照老规矩平分', () => {
    const mixed = film([['a', 'A', 0, 300], ['b', 'B', 300, 600]], [['a1', 'A', 20, 80], ['手写', null, 100, 160], ['b1', 'B', 320, 380]])
    expect(after(mixed, { kind: 'remove', clipIds: ['a'] })).toBe('手写 100-160 | b1 320-380')
    expect(after(mixed, { kind: 'trim', clipId: 'a', edge: 'right', deltaFrame: -240 })).toBe('a1 0-30 | 手写 30-60 | b1 320-380')
  })
  it('剪走再贴、复制一份：字幕还跟着它，贴出来的再裁也对', () => {
    const cutAway = editTimeline(TWO, [{ kind: 'remove', clipIds: ['a'], ripple: true }]).timeline
    expect(after(cutAway, { kind: 'paste', clipboard: cutOf(TWO, cutAway)!, atFrame: 300 })).toBe('b1 20-80 | b2 120-260 | a1 320-380 | a2 400-480 | a3 500-580')
    const twice = editTimeline(TWO, [{ kind: 'paste', clipboard: copyOf(TWO, ['b', 'b1', 'b2'])!, atFrame: 600 }]).timeline
    expect(captions(twice.textClips)).toBe('a1 20-80 | a2 100-180 | a3 200-280 | b1 320-380 | b2 420-560 | b1 620-680 | b2 720-860')
    expect(after(twice, { kind: 'trim', clipId: 'b-copy', edge: 'right', deltaFrame: -150 })).toBe('a1 20-80 | a2 100-180 | a3 200-280 | b1 320-380 | b2 420-560 | b1 620-680 | b2 720-750')
  })
})

it('一次上齐：各占各的编号，存盘再打开还认得是听出来的，和手写的同一个样子', () => {
  const base = film([['a', 'A', 0, 300]], [])
  const added = editTimeline(base, [{ kind: 'spoken-captions', lines: [{ text: '你好', sourceNodeId: 'A', startFrame: 10, endFrame: 50 }, { text: '再见', sourceNodeId: 'A', startFrame: 60, endFrame: 90 }] }]).timeline
  const typed = editTimeline(base, [{ kind: 'text', action: 'add', id: 'typed', text: '你好', style: 'caption', startFrame: 10, endFrame: 50 }]).timeline.textClips[0]
  const reopened = loadTimeline(JSON.parse(JSON.stringify(saveTimeline(added, null)))).timeline
  expect(captions(reopened.textClips)).toBe('你好 10-50 | 再见 60-90')
  expect(new Set(reopened.textClips.map((item) => item.id)).size).toBe(2)
  expect(reopened.textClips[0]).toMatchObject({ ...typed, id: reopened.textClips[0].id, spoken: true, sourceNodeId: 'A' })
  expect(after(reopened, { kind: 'trim', clipId: 'a', edge: 'right', deltaFrame: -240 })).toBe('你好 10-50')
})

it.each(['short first', 'long first'])('keeps directly joined speech independent of audio row order (%s)', order => {
  const short = clip('audio', ['short', 'V', 99, 100, 99])
  const long = clip('audio', ['long', 'V', 50, 100, 50])
  const owner = clip('audio', ['owner', 'V', 100, 200, 100])
  const remote = clip('audio', ['remote', 'V', 260, 310, 230])
  const first = { id: 'short-row', type: 'audio', clips: [short, owner, remote] }
  const second = { id: 'long-row', type: 'audio', clips: [long] }
  const timeline = loadTimeline({
    fps: 30, tracks: order === 'short first' ? [first, second] : [second, first],
    textClips: [{ id: 'crossing', style: 'caption', text: 'Corrected', spoken: true, sourceNodeId: 'V', startFrame: 97, endFrame: 104 }],
  }).timeline
  for (const target of [remote, short, long]) {
    const affected = target.id === 'long'
    const current = timeline.tracks.flatMap(track => track.clips).find(item => item.id === target.id)!
    expect(spokenCaptionsAffectedByReplacement(timeline, current).map(line => line.id)).toEqual(affected ? ['crossing'] : [])
    const result = editTimeline(timeline, [{
      kind: 'replace', clipId: target.id, clip: clip('audio', ['new', 'W', target.startFrame, target.endFrame, target.offsetStartFrame]),
    }])
    expect(result.diagnostics).toEqual([])
    expect(result.timeline.tracks.flatMap(track => track.clips).find(item => item.id === target.id)?.sourceNodeId).toBe('W')
    expect(captions(result.timeline.textClips)).toBe(affected ? '' : 'Corrected 97-104')
  }
})
