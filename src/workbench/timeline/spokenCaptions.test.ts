import { describe, expect, it } from 'vitest'
import type { HeardSegment } from '../../../electron/shared/localSpeech/listenResult'
import { editTimeline } from './kernel/timelineKernel'
import { loadTimeline } from './kernel/timelineSavedForm'
import { spokenLines } from './spokenCaptions'
import type { TimelineClip } from './timelineTypes'

// 每秒 30 帧。话在素材的第几秒说，字幕就在时间轴上那一秒响的地方。

type Clip = Partial<TimelineClip> & { url: string; startFrame: number; endFrame: number }
const clipOf = (type: TimelineClip['type'], { startFrame, endFrame, offsetStartFrame = 0, url, ...rest }: Clip): TimelineClip =>
  ({ id: `${type}-${startFrame}`, type, url, sourceNodeId: url, label: url, startFrame, endFrame, offsetStartFrame, frameCount: 900, offsetEndFrame: 900 - offsetStartFrame - endFrame + startFrame, ...rest })
type Film = { videos?: Clip[]; voice?: Clip[]; music?: Clip[]; captions?: [startFrame: number, endFrame: number, style?: 'title'][] }
const film = ({ videos = [], voice = [], music = [], captions = [] }: Film) => loadTimeline({
  fps: 30,
  tracks: [
    { id: 'v', type: 'video', clips: videos.map((clip) => clipOf('video', clip)) },
    { id: 'a', type: 'audio', audioRole: 'voiceover', clips: voice.map((clip) => clipOf('audio', clip)) },
    { id: 'm', type: 'audio', audioRole: 'bgm', clips: music.map((clip) => clipOf('audio', clip)) },
  ],
  textClips: captions.map(([startFrame, endFrame, style = 'caption']) => ({ id: `c${startFrame}`, text: '手写', style, startFrame, endFrame })),
}).timeline

/** 一句话：几个字、从第几秒说起、每个字说多久。中文一个字算一个词，英文按空格分。 */
const say = (text: string, start: number, each = 0.2): HeardSegment => {
  const words = (/[a-z]/i.test(text) ? text.split(' ') : (text.match(/.[，。？！、]?/gu) ?? [])).map((word, index) => ({ text: word, start: start + index * each, end: start + (index + 1) * each }))
  return { text, start, end: words[words.length - 1].end, words }
}
const heard = (byUrl: Record<string, HeardSegment[]>) => new Map(Object.entries(byUrl))
const shown = (base: ReturnType<typeof film>, byUrl: Record<string, HeardSegment[]>) => spokenLines(base, heard(byUrl)).map((line) => `${line.text} ${line.startFrame}-${line.endFrame}`)

describe('字幕落在话响的那一帧', () => {
  const talk = { a: [say('大家好', 1), say('今天讲三件事。', 10)] }
  it('从素材中间放起、放在片子后面的一段：按它在片子里响的时间上', () => {
    expect(shown(film({ videos: [{ url: 'a', startFrame: 0, endFrame: 900 }] }), talk)).toEqual(['大家好 30-54', '今天讲三件事 300-336'])
    expect(shown(film({ videos: [{ url: 'b', startFrame: 0, endFrame: 100 }, { url: 'a', startFrame: 100, endFrame: 200, offsetStartFrame: 270 }] }), talk)).toEqual(['今天讲三件事 130-166'])
  })
  it('没露出来的话不上；说到一半被裁掉的只上露出来的那几个字', () => {
    expect(shown(film({ videos: [{ url: 'a', startFrame: 0, endFrame: 318 }] }), talk)).toEqual(['大家好 30-54', '今天讲 300-318'])
    expect(shown(film({ videos: [{ url: 'a', startFrame: 0, endFrame: 100, offsetStartFrame: 60 }] }), talk)).toEqual([])
  })
  it('同一份素材用两次，两处都上', () => {
    expect(shown(film({ videos: [{ url: 'a', startFrame: 0, endFrame: 90 }, { url: 'a', startFrame: 90, endFrame: 180 }] }), talk)).toEqual(['大家好 30-54', '大家好 120-144'])
  })
  it('配音也上；配乐、静音的、没听过的不上', () => {
    const muted = { gainDb: 0, muted: true, fadeInFrames: 0, fadeOutFrames: 0 }
    expect(shown(film({ videos: [{ url: 'a', startFrame: 0, endFrame: 90, audio: muted }, { url: 'z', startFrame: 90, endFrame: 200 }], voice: [{ url: 'v', startFrame: 0, endFrame: 90 }], music: [{ url: 'a', startFrame: 0, endFrame: 90 }] }), { ...talk, v: [say('配的音', 0)] })).toEqual(['配的音 0-24'])
  })
})

describe('一句一行', () => {
  const whole = film({ videos: [{ url: 'a', startFrame: 0, endFrame: 900 }] })
  const texts = (segment: HeardSegment) => spokenLines(whole, heard({ a: [segment] })).map(({ text }) => text)
  it('太长的句子断在标点上；逗号句号不写出来，句中的换成空格，问号留着', () => {
    expect(texts(say('先把素材都听一遍，再挑出能用的几句。', 0))).toEqual(['先把素材都听一遍', '再挑出能用的几句'])
    expect(texts(say('你真的想好了吗？', 0))).toEqual(['你真的想好了吗？'])
    expect(texts(say('先听一遍，再剪。', 0))).toEqual(['先听一遍 再剪'])
    // 识别引擎给中文写的是半角逗号；夹着的英文，挨着汉字的那一头也换掉。
    expect(texts({ start: 0, end: 2, text: '先听,再剪AI, 最后导出3.5版,' })).toEqual(['先听 再剪AI 最后导出3.5版'])
  })
  it('没有标点就断在换气的地方，再没有就断在一个词说完的地方，词不拆开', () => {
    const breath = say('我们先看第一个镜头然后再看后面的', 0)
    const later = breath.words!.map((word, index) => index < 9 ? word : { ...word, start: word.start + 0.25, end: word.end + 0.25 })
    expect(texts({ ...breath, end: breath.end + 0.25, words: later })).toEqual(['我们先看第一个镜头', '然后再看后面的'])
    const lines = texts(say('这个产品的包装设计非常适合年轻的消费者', 0))
    expect(lines.join('')).toBe('这个产品的包装设计非常适合年轻的消费者')
    expect(lines).toHaveLength(2)
    expect(lines.some((line) => /包$|设$|适$|年$|消$|费$/u.test(line))).toBe(false)
  })
  it('英文按词分行，每行都放得下，一个词不丢', () => {
    const text = 'First we listen to every clip and then we keep only the lines that really matter.'
    const lines = texts(say(text, 0))
    expect(lines.join(' ')).toBe(text)
    expect(lines.every((line) => line.length <= 28)).toBe(true)
  })
  it('每行接着上一行说，时间不叠；一两个字的多停一会儿，不压到下一句', () => {
    const lines = spokenLines(whole, heard({ a: [say('先把素材都听一遍，再挑出能用的几句。', 0), say('好', 5), say('走', 5.5)] }))
    expect(lines.every((line, index) => index === 0 || line.startFrame >= lines[index - 1].endFrame)).toBe(true)
    expect(lines.slice(-2).map(({ startFrame, endFrame }) => [startFrame, endFrame])).toEqual([[150, 165], [165, 189]])
  })
})

describe('已经有字幕的地方不再上', () => {
  const talk = { a: [say('第一句话说完', 0), say('第二句话说完', 3)] }
  const videos = [{ url: 'a', startFrame: 0, endFrame: 300 }]
  it('手写过的那句跳过；只盖住一点的让开它；标题不算字幕', () => {
    expect(shown(film({ videos, captions: [[0, 60]] }), talk)).toEqual(['第二句话说完 90-126'])
    expect(shown(film({ videos, captions: [[80, 100]] }), talk)).toEqual(['第一句话说完 0-36', '第二句话说完 100-126'])
    expect(shown(film({ videos, captions: [[0, 300, 'title']] }), talk)).toHaveLength(2)
  })
  it('再点一次什么都不多；删掉一句再点，只补那一句', () => {
    const base = film({ videos }), added = editTimeline(base, [{ kind: 'spoken-captions', lines: spokenLines(base, heard(talk)) }]).timeline
    expect(added.textClips).toHaveLength(2)
    expect(shown(added, talk)).toEqual([])
    const fewer = editTimeline(added, [{ kind: 'text', action: 'remove', clipId: added.textClips[0].id }]).timeline
    expect(shown(fewer, talk)).toEqual(['第一句话说完 0-36'])
  })
  it('画面和配音同时说话：两句不叠在一起', () => {
    const both = film({ videos, voice: [{ url: 'v', startFrame: 0, endFrame: 300 }] })
    expect(shown(both, { a: talk.a, v: [say('配音同时在说', 0), say('配音后来说', 6)] })).toEqual(['第一句话说完 0-36', '第二句话说完 90-126', '配音后来说 180-210'])
  })
})
