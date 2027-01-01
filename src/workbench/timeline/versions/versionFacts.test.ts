import type { TFunction } from 'i18next'
import { describe, expect, it } from 'vitest'
import i18n from '../../../i18n'
import { editTimeline, type TimelineOperation } from '../kernel/timelineKernel'
import { loadTimeline } from '../kernel/timelineSavedForm'
import type { TimelineClip, TimelineState } from '../timelineTypes'
import { versionName, versionRowName } from './timelineVersionName'
import { versionFacts, versionMarks } from './versionFacts'

const [zh, en] = (['zh-CN', 'en'] as const).map((locale) => i18n.getFixedT(locale) as unknown as TFunction)
const clip = (type: TimelineClip['type'], id: string, startFrame: number, endFrame: number) => ({
  id, type, sourceNodeId: `node-${id}`, label: id, startFrame, endFrame, url: `nomi-local://asset/p/assets/${id}`,
  frameCount: type === 'image' ? endFrame - startFrame : 900, offsetStartFrame: type === 'image' ? 0 : 60, offsetEndFrame: type === 'image' ? 0 : 840 - endFrame + startFrame,
})
const caption = (id: string, startFrame: number, endFrame: number) => ({ id, text: `第${id}句`, style: 'caption', startFrame, endFrame })
/** 五镜各 90 帧，每镜一句字幕，镜 2 底下一句配音，整片一条配乐，两处转场。 */
const film = (): TimelineState => loadTimeline({
  version: 1, fps: 30, scale: 1, aspect: '9:16',
  tracks: [
    { id: 'imageTrack', type: 'image', clips: [] },
    { id: 'videoTrack', type: 'video', clips: [1, 2, 3, 4, 5].map((n) => clip('video', `s${n}`, (n - 1) * 90, n * 90)) },
    { id: 'audioTrack', type: 'audio', clips: [clip('audio', 'voice', 100, 170), clip('audio', 'music', 170, 450)] },
  ],
  textClips: [1, 2, 3, 4, 5].map((n) => caption(`c${n}`, (n - 1) * 90 + 10, n * 90 - 10)),
  transitions: [{ id: 't1', fromClipId: 's1', toClipId: 's2', type: 'dissolve', durationFrames: 15 }, { id: 't2', fromClipId: 's2', toClipId: 's3', type: 'dissolve', durationFrames: 15 }],
}).timeline
const called = (item: TimelineClip) => /^s\d/.test(item.id) ? { number: `0${item.id[1]}` } : { title: item.id }
const after = (...operations: TimelineOperation[]) => {
  const result = editTimeline(film(), operations)
  expect(result.ok, JSON.stringify(result.diagnostics)).toBe(true)
  return versionFacts(film(), result.timeline, called)
}
const empty = () => loadTimeline().timeline

describe('一版动了什么', () => {
  it.each<[string, TimelineOperation[], string]>([
    ['剪短一镜，后面跟着合拢的不算他挪的', [{ kind: 'trim', clipId: 's2', edge: 'right', deltaFrame: -30, ripple: true }], '剪短镜 02'],
    ['两镜都拉长', [{ kind: 'trim', clipId: 's1', edge: 'right', deltaFrame: 30, ripple: true }, { kind: 'trim', clipId: 's5', edge: 'right', deltaFrame: 30, ripple: true }], '拉长 2 镜'],
    ['删一镜，跟着没的字幕也说', [{ kind: 'remove', clipIds: ['s4'], ripple: true }], '删镜 04，去掉 1 句字幕'],
    ['切开一镜不是加了一镜', [{ kind: 'split', clipId: 's3', atFrame: 220 }], '切开镜 03'],
    ['加一句字幕', [{ kind: 'text', action: 'add', id: 'new', text: '新的', style: 'caption', startFrame: 200, endFrame: 230 }], '加 1 句字幕'],
    ['去掉一处转场', [{ kind: 'transition', action: 'remove', fromClipId: 's1', toClipId: 's2' }], '去掉 1 处转场'],
    ['加一处转场，换一处', [{ kind: 'transition', action: 'set', fromClipId: 's3', toClipId: 's4', type: 'fade' }, { kind: 'transition', action: 'set', fromClipId: 's1', toClipId: 's2', type: 'fade' }], '加 1 处转场，换 1 处转场'],
    ['调一镜的声音', [{ kind: 'clip-audio', clipId: 's2', audio: { gainDb: -6 } }], '调声音：镜 02'],
    ['调配乐', [{ kind: 'clip-audio', clipId: 'music', audio: { gainDb: -6 } }], '调配乐'],
    ['去掉那条配乐', [{ kind: 'remove', clipIds: ['music'], ripple: false }], zh('timelineVersions.done.musicRemoved')],
    ['调取景', [{ kind: 'clip-framing', clipId: 's2', framing: { scale: 1.5 } }], '调取景：镜 02'],
  ])('%s', (_what, operations, said) => {
    expect(versionName(after(...operations), zh)).toBe(said)
  })

  it('从空到有是第一遍，清空了就说清空', () => {
    expect(versionName(versionFacts(empty(), film(), called), zh)).toBe('剪出第一遍，5 镜')
    expect(versionName(versionFacts(film(), empty(), called), zh)).toBe(zh('timelineVersions.done.cleared'))
  })

  it('两版前两件事一样时，上面那行先说下面没有的那件；不一样、全一样的照旧', () => {
    const cut: TimelineOperation[] = [{ kind: 'trim', clipId: 's5', edge: 'right', deltaFrame: -30 }, { kind: 'remove', clipIds: ['c1'], ripple: false }]
    const older = after(...cut)
    const newer = after(...cut, { kind: 'clip-audio', clipId: 's2', audio: { gainDb: -6 } })
    expect(versionName(newer, zh, 2)).toBe(versionName(older, zh, 2))
    expect(versionRowName(newer, older, zh)).toBe('调声音：镜 02，剪短镜 05')
    expect(versionRowName(newer, older, en)).toBe('Adjust sound on Shot 02, shorten Shot 05')
    expect(versionRowName(newer, after(cut[0]), zh)).toBe('剪短镜 05，去掉 1 句字幕')
    expect(versionRowName(older, older, zh)).toBe('剪短镜 05，去掉 1 句字幕')
    expect(versionRowName(older, undefined, zh)).toBe('剪短镜 05，去掉 1 句字幕')
  })

  it('列表里最多说两样、不带「等」；回去以后会怎样全说（1 件 / 2 件 / 5 件）', () => {
    const one = after({ kind: 'trim', clipId: 's5', edge: 'right', deltaFrame: -30 })
    const two = after({ kind: 'trim', clipId: 's5', edge: 'right', deltaFrame: -30 }, { kind: 'remove', clipIds: ['c1'], ripple: false })
    const five = after(
      { kind: 'trim', clipId: 's5', edge: 'right', deltaFrame: -30 },
      { kind: 'remove', clipIds: ['c1', 'music'], ripple: false },
      { kind: 'clip-audio', clipId: 's2', audio: { gainDb: -6 } },
      { kind: 'transition', action: 'remove', fromClipId: 's1', toClipId: 's2' },
    )
    expect(five).toHaveLength(5)
    expect(versionName(one, zh, 2)).toBe('剪短镜 05')
    expect(versionName(two, zh, 2)).toBe('剪短镜 05，去掉 1 句字幕')
    expect(versionName(five, zh, 2)).toBe('剪短镜 05，去掉 1 句字幕')
    expect(versionName(five, zh)).toBe('剪短镜 05，去掉 1 句字幕，去掉 1 处转场，调声音：镜 02，去掉配乐')
    expect(versionName(one, en, 2)).toBe('Shorten Shot 05')
    expect(versionName(two, en, 2)).toBe('Shorten Shot 05, remove 1 caption')
    expect(versionName(five, en, 2)).toBe('Shorten Shot 05, remove 1 caption')
  })

  it('没有镜号用标题；画幅说横竖；更新的 Nomi 写下的事不编', () => {
    expect(versionName([{ what: 'shorter', count: 1, clip: { title: '开场' } }], zh)).toBe('剪短「开场」')
    expect(versionName([{ what: 'aspect', aspect: '16:9' }], zh)).toBe('换成横版 16:9')
    expect(versionName([{ what: 'somethingNewer', count: 3 }], zh)).toBe(zh('timelineVersions.done.other'))
    expect(versionName([], zh)).toBe(zh('timelineVersions.done.other'))
  })
})

describe('看旧版时框哪几段', () => {
  const trim = (clipId: string): TimelineOperation => ({ kind: 'trim', clipId, edge: 'right', deltaFrame: -30, ripple: true })
  it.each<[string, TimelineOperation[], string[]]>([
    ['后来剪短的那一镜框着，跟着合拢的不框', [trim('s2')], ['s2']],
    ['后来剪短的每一镜都框着', [trim('s1'), trim('s4')], ['s1', 's4']],
    ['后来删掉的那一镜框着，跟它一起没的字幕不再套一层', [{ kind: 'remove', clipIds: ['s4'], ripple: true }], ['s4']],
    ['后来改过的那句字幕框着', [{ kind: 'text', action: 'edit', clipId: 'c3', text: '改过了' }], ['c3']],
    ['后来去掉的转场框着接缝', [{ kind: 'transition', action: 'remove', fromClipId: 's1', toClipId: 's2' }], ['s2']],
    ['后来只调了声音，不框', [{ kind: 'clip-audio', clipId: 'music', audio: { gainDb: -6 } }], []],
  ])('%s', (_what, operations, boxed) => {
    const viewed = film()
    const now = editTimeline(film(), operations)
    expect(now.ok, JSON.stringify(now.diagnostics)).toBe(true)
    expect(versionMarks(now.timeline, viewed).map(({ clipId }) => clipId)).toEqual(boxed)
  })

  it('横跨两镜的那句字幕：两镜都框着就不再套一层，只框着一镜就照框', () => {
    const viewed = editTimeline(film(), [{ kind: 'text', action: 'edit', clipId: 'c3', startFrame: 240, endFrame: 300 }])
    expect(viewed.ok, JSON.stringify(viewed.diagnostics)).toBe(true)
    const boxed = (...clipIds: string[]) => {
      const now = editTimeline(viewed.timeline, [...clipIds.map((clipId): TimelineOperation => ({ kind: 'trim', clipId, edge: 'left', deltaFrame: 10, ripple: false })), { kind: 'text', action: 'edit', clipId: 'c3', text: '改过了' }])
      expect(now.ok, JSON.stringify(now.diagnostics)).toBe(true)
      return versionMarks(now.timeline, viewed.timeline).map(({ clipId }) => clipId)
    }
    expect(boxed('s3', 's4')).toEqual(['s3', 's4'])
    expect(boxed('s4')).toEqual(['c3', 's4'])
  })
})
