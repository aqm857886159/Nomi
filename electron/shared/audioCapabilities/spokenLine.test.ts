import { describe, expect, it } from 'vitest'
import { BUILTIN_VOICE_SUCCESSORS, carryVoiceSettings, seedAudioGenerateParams, spokenLinePrompt, spokenLineSeconds, voiceSuccessorFor } from './seedAudio15WireFacts'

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

describe('发出去的那一句：台词外面加上「用谁的嗓子」', () => {
  it.each([
    ['中文', '海风轻拂。', '用 @音频1（Vivi）的音色朗读：“海风轻拂。”'],
    ['英文（官方示例的写法，不带名字）', 'The harbor was quiet.', 'Use the voice in @音频1 to say “The harbor was quiet.”'],
    ['英文台词自带直引号', 'He said "go", and she stayed.', 'Use the voice in @音频1 to say “He said "go", and she stayed.”'],
    ['英文台词自带弯引号', 'He said “go”, and she stayed.', 'Use the voice in @音频1 to say “He said “go”, and she stayed.”'],
    ['带引号和换行', '他说：“走吧。”\n她没有动。', '用 @音频1（Vivi）的音色朗读：“他说：“走吧。”\n她没有动。”'],
  ])('%s：台词原文整段在里面', (_name, line, sent) => {
    expect(spokenLinePrompt(line, VOICES[0]!.presetVoice)).toBe(sent)
  })

  it('自己填的音色号没有名字，照样能用', () => {
    expect(spokenLinePrompt('走吧。', 'file://voice-01ABC')).toBe('用 @音频1的音色朗读：“走吧。”')
  })

  it.each([
    ['没写台词', '  ', VOICES[0]!.presetVoice],
    ['台词里自己写了 @', '让 @音频1 低声说：“走吧。”', VOICES[0]!.presetVoice],
    ['没选音色', '雨声，远处有雷。', undefined],
    ['填的不是音色号', '走吧。', '甜妹'],
  ])('%s → 一个字不动', (_name, line, voice) => {
    expect(spokenLinePrompt(line, voice)).toBe(line)
  })

  it('拼过的那句再拼一次还是它自己（批准时拼一次、上网前再拼一次）', () => {
    for (const { presetVoice } of VOICES) {
      const sent = spokenLinePrompt('海风轻拂。', presetVoice)
      expect(spokenLinePrompt(sent, presetVoice)).toBe(sent)
    }
  })

  it('声音卡「音色」里能点的就是这六个', () => {
    const control = seedAudioGenerateParams().find((param) => param.key === 'preset_voice')
    expect(control?.presets).toEqual(VOICES.map((voice) => ({ value: voice.presetVoice, label: voice.zh })))
  })
})

describe('旧卡带过去的东西', () => {
  it.each([[undefined, 0], [1, 0], ['1.2', 20], [0.25, -50], [0.5, -50], [2, 100], [4, 100], [0, 0], ['x', 0]])('旧语速 %s → 新语速 %s', (speed, rate) => {
    expect(carryVoiceSettings(BUILTIN_VOICE_SUCCESSORS, { speed }).speech_rate).toBe(rate)
  })

  it('旧的两个参数摘掉，别的不动', () => {
    expect(carryVoiceSettings(BUILTIN_VOICE_SUCCESSORS, { voice: 'nova', speed: 1, modelKey: 'seed-audio-1.5' }))
      .toEqual({ modelKey: 'seed-audio-1.5', preset_voice: BUILTIN_VOICE_SUCCESSORS.nova!.presetVoice, speech_rate: 0 })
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
})
