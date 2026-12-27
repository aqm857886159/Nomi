import { describe, expect, it } from 'vitest'
import { BUILTIN_VOICE_SUCCESSORS, carrySpokenLine, spokenLineOf, spokenLinePrompt, spokenLineSeconds, voiceSuccessorFor } from './seedAudio15WireFacts'

const VOICES = Object.values(BUILTIN_VOICE_SUCCESSORS)
/** 旧自带配音菜单里的六个音色，一个都不能少（少了的老卡会悄悄落到默认嗓子上）。 */
const OLD_VOICES = ['alloy', 'echo', 'fable', 'onyx', 'nova', 'shimmer']

describe('旧自带配音的音色 → Seed Audio 1.5', () => {
  it('六个音色各有一个，互不重复，都是写得进 audio_urls 的地址', () => {
    expect(Object.keys(BUILTIN_VOICE_SUCCESSORS)).toEqual(OLD_VOICES)
    expect(new Set(VOICES.map((voice) => voice.presetVoice)).size).toBe(OLD_VOICES.length)
    for (const voice of VOICES) expect(voice.presetVoice).toMatch(/^speaker:\/\/(zh|en)_(male|female)_[a-z]+_uranus_bigtts$/)
  })

  it('没存音色、存的认不出，都按旧默认（第一行）', () => {
    for (const stored of [undefined, '', 'cedar', 3]) expect(voiceSuccessorFor(BUILTIN_VOICE_SUCCESSORS, stored)).toBe(VOICES[0])
    expect(voiceSuccessorFor(BUILTIN_VOICE_SUCCESSORS, ' echo ')).toBe(BUILTIN_VOICE_SUCCESSORS.echo)
  })
})

describe('台词的写法：写进去和认出来是一对', () => {
  it.each([
    ['中文', '海风轻拂。', /^用 @音频1/],
    ['英文', 'The harbor was quiet.', /^Use the voice in @音频1/],
    ['带引号和换行', '他说：“走吧。”\n她没有动。', /^用 @音频1/],
    ['英文里带引号', 'She said “go” and left.', /^Use the voice/],
  ])('%s：六个嗓子都写得进、认得回', (_name, line, head) => {
    for (const voice of VOICES) {
      const prompt = spokenLinePrompt(voice, line)
      expect(prompt).toMatch(head)
      expect(spokenLineOf(prompt)).toBe(line)
    }
  })

  it('空台词不写；不是这种写法就是整段', () => {
    expect(spokenLinePrompt(VOICES[0]!, '  ')).toBe('  ')
    expect(spokenLineOf(' 雨声，远处有雷。 ')).toBe('雨声，远处有雷。')
  })
})

describe('旧卡带过去的东西', () => {
  it.each([[undefined, 0], [1, 0], ['1.2', 20], [0.25, -50], [0.5, -50], [2, 100], [4, 100], [0, 0], ['x', 0]])('旧语速 %s → 新语速 %s', (speed, rate) => {
    expect(carrySpokenLine(BUILTIN_VOICE_SUCCESSORS, { meta: { speed }, prompt: '走吧。' }).meta.speech_rate).toBe(rate)
  })

  it('旧的两个参数摘掉，别的不动', () => {
    const { meta, prompt } = carrySpokenLine(BUILTIN_VOICE_SUCCESSORS, { meta: { voice: 'nova', speed: 1, modelKey: 'seed-audio-1.5' }, prompt: undefined })
    expect(meta).toEqual({ modelKey: 'seed-audio-1.5', preset_voice: BUILTIN_VOICE_SUCCESSORS.nova!.presetVoice, speech_rate: 0 })
    expect(prompt).toBeUndefined()
  })
})

describe('念完一句大约几秒', () => {
  it.each([
    ['中文四个字一秒，加两成', '一二三四五六七八九十一二三四五六七八九十', 0, 6],
    ['数字一个算一个字', '2027年1月6日', 0, 3],
    ['英文两个半词一秒', 'The harbor was quiet that night and nobody called her name', 0, 6],
    ['慢一半，时间翻倍', '一二三四五六七八九十一二三四五六七八九十', -50, 12],
    ['快一倍，时间减半', '一二三四五六七八九十一二三四五六七八九十', '100', 3],
    ['再短也按两秒', '走。', 0, 2],
  ])('%s', (_name, line, rate, seconds) => {
    expect(spokenLineSeconds(line, rate)).toBe(seconds)
  })

  it('写法那一圈说明不算进去', () => {
    const line = '海风轻拂，她终于回到了这座小城。'
    for (const voice of VOICES) expect(spokenLineSeconds(spokenLinePrompt(voice, line), 0)).toBe(spokenLineSeconds(line, 0))
  })
})
