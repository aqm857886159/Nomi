// 声音卡的模型：新卡默认用哪个、菜单里列哪些、换掉停用的配音带过去什么。清单取内置目录的真种子（现装、老装机两种顺序）。
import { readFileSync } from 'node:fs'
import { MantineProvider } from '@mantine/core'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it } from 'vitest'
import { applyBuiltinSeeds } from '../../../../electron/catalog/seedBuiltins'
import type { CatalogState } from '../../../../electron/catalog/types'
import { BUILTIN_VOICE_SUCCESSORS } from '../../../../electron/shared/audioCapabilities/seedAudio15WireFacts'
import i18n from '../../../i18n'
import { seedModelCatalogForTests } from '../../../config/modelCatalogCache'
import { dedupeModelOptions } from '../../../config/modelIdentity'
import { toCatalogModelOptions } from '../../../config/modelOptionMappers'
import type { ModelOption } from '../../../config/models'
import type { ProfileKind } from '../../api/modelCatalogApi'
import { buildModelSelectOptions } from '../../common/useDedupedModelSelect'
import { useModelMenuOptions } from '../adapters/modelOptionsAdapter'
import { archetypeForNode } from '../agent/referenceEdgeCapability'
import { createGenerationNode } from '../model/graphOps'
import type { GenerationCanvasNode, GenerationNodeKind } from '../model/generationCanvasTypes'
import { buildNodeModelChangePatch } from './buildNodeModelChangePatch'
import { composerBarSummary } from './composerBarSummary'
import { fallbackSummaryParts } from './composerHeadlineSummary'
import InlineParameterBar from './InlineParameterBar'
import { isVoiceChoice, voiceMenu } from './controls/voiceControlModel'
import { parameterPlacement } from './controls/parameterControlModel'
import { resolveRenderedControls } from './nodeModelArchetype'
import { resolveAutoGenerationModel } from '../../../config/autoGenerationModel'
import { recommendationSnapshotForRows, recommendationRowsForOptions } from '../../../../tests/parity/generationRecommendations.testkit'

const NOW = '2026-12-27T00:00:00.000Z'
const oldCatalog = JSON.parse(readFileSync(new URL('../../../../tests/fixtures/old-user-data/curated/v0.24.1-apimart/model-catalog.json', import.meta.url), 'utf8')) as CatalogState
const CATALOGS = {
  现装: applyBuiltinSeeds({ version: 1, vendors: [], models: [], mappings: [] } as unknown as CatalogState, NOW).state,
  '0.24.1 老装机': applyBuiltinSeeds(oldCatalog, NOW).state,
}
type Catalog = keyof typeof CATALOGS

/** 接了 APIMart 的人在这种用途下看得到的行（顺序照目录原样）。 */
function audioOptions(name: Catalog, taskKind: 'text_to_audio' | 'transcribe'): ModelOption[] {
  const { models, mappings } = CATALOGS[name]
  return toCatalogModelOptions(models
    .filter((row) => row.vendorKey === 'apimart' && row.kind === 'audio' && row.enabled && mappings.some((mapping) => mapping.enabled && mapping.vendorKey === 'apimart' && mapping.modelKey === row.modelKey && mapping.taskKind === taskKind))
    .map((row) => ({ ...row, published: true, availability: { usable: true }, publishedModes: [taskKind] })) as never)
}

const HEALTH = { ok: true, counts: { vendors: 1, enabledVendors: 1, models: 2, enabledModels: 2, mappings: 0, enabledMappings: 0, enabledApiKeys: 1 }, byKind: [], issues: [] }
/** 声音卡此刻的模型菜单：行名照菜单真画的那样。 */
function menu(kind: GenerationNodeKind, requiredMode: ProfileKind, options: ModelOption[]): string[] {
  seedModelCatalogForTests(HEALTH as Parameters<typeof seedModelCatalogForTests>[0], [
    { kind: 'audio', requiredMode: 'text_to_audio', options: audioOptions('现装', 'text_to_audio') },
    { kind: 'audio', requiredMode: 'transcribe', options: audioOptions('现装', 'transcribe') },
  ])
  let listed: readonly ModelOption[] = []
  renderToStaticMarkup(createElement(function Probe() { listed = useModelMenuOptions(kind, requiredMode, options); return null }))
  return buildModelSelectOptions(dedupeModelOptions([...listed]), () => false).map((row) => String(row.label))
}

afterEach(async () => { await i18n.changeLanguage('zh-CN') })

describe('新声音卡默认用哪个', () => {
  it.each(Object.keys(CATALOGS) as Catalog[])('%s：Seed Audio 1.5（不是清单里碰巧排第一的配乐模型）', (name) => {
    const options = audioOptions(name, 'text_to_audio')
    expect(options.map((row) => row.modelKey)).not.toContain('nomi-audio')
    expect(resolveAutoGenerationModel({ taskKind: 'text_to_audio', options, recommendations: recommendationSnapshotForRows(recommendationRowsForOptions(options, 'audio')) })?.modelKey).toBe('seed-audio-1.5')
  })

  it('没接它的人照旧拿第一个能跑的，不留空', () => {
    const options = audioOptions('现装', 'text_to_audio').filter((row) => row.modelKey !== 'seed-audio-1.5')
    expect(resolveAutoGenerationModel({ taskKind: 'text_to_audio', options, recommendations: recommendationSnapshotForRows(recommendationRowsForOptions(options, 'audio')) })?.modelKey).toBe(options[0]!.modelKey)
  })
})

describe('声音卡的模型菜单', () => {
  const sound = audioOptions('现装', 'text_to_audio')
  const transcription = audioOptions('现装', 'transcribe')

  it.each([['zh-CN', '声音转文字'], ['en', 'speech to text']])('%s：把声音转成字的排在最后，行名写明；出声音的不带这句', async (locale, mark) => {
    await i18n.changeLanguage(locale)
    for (const labels of [menu('audio', 'text_to_audio', sound), menu('audio', 'transcribe', transcription)]) {
      expect(labels).toHaveLength(sound.length + transcription.length)
      expect(labels.slice(0, sound.length).some((label) => label.includes(mark))).toBe(false)
      expect(labels.slice(sound.length).every((label) => label.includes(mark))).toBe(true)
    }
  })

  it('一个能用的都没有时不拿转写的顶；别的卡原样', () => {
    expect(menu('audio', 'text_to_audio', [])).toEqual(buildModelSelectOptions([], () => false).map((row) => String(row.label)))
    expect(menu('image', 'text_to_image', sound)).toHaveLength(sound.length)
  })
})

describe('停用的配音卡换模型', () => {
  const oldCard = (archetype: Record<string, unknown>, meta: Record<string, unknown> = {}): GenerationCanvasNode => ({
    ...createGenerationNode({ id: 'voice', kind: 'audio' }), prompt: '海风轻拂。',
    meta: { modelKey: 'nomi-audio', modelVendor: 'apimart', archetype: { id: 'nomi-audio', ...archetype }, ...meta },
  } as GenerationCanvasNode)
  const change = (node: GenerationCanvasNode, modelKey: string) =>
    buildNodeModelChangePatch({ node, nodes: [node], edges: [], modelOptions: audioOptions('现装', 'text_to_audio'), value: modelKey, vendor: 'apimart' })

  it('换成后继：嗓子、语速一起过去，旧的两个参数不留；台词一个字不动', () => {
    const patch = change(oldCard({ modeId: 'speech' }, { voice: 'echo', speed: 1.5 }), 'seed-audio-1.5')
    expect(patch.meta).toMatchObject({ modelKey: 'seed-audio-1.5', modelVendor: 'apimart', preset_voice: 'speaker://zh_male_gaolengchenwen_uranus_bigtts', speech_rate: 50 })
    expect(patch.meta).not.toHaveProperty('voice')
    expect(patch.meta).not.toHaveProperty('speed')
    expect(patch).not.toHaveProperty('prompt')
  })

  it('因为下线才没成的，换掉就收走失败卡（有旧声音就回到旧声音）；别的失败照留', () => {
    const failed = (error: string, extra: Partial<GenerationCanvasNode> = {}) => change({ ...oldCard({ modeId: 'speech' }), status: 'error', error, ...extra }, 'seed-audio-1.5')
    const result = { id: 'r', type: 'audio', url: 'nomi-local://asset/p/a.mp3', createdAt: 1 } as GenerationCanvasNode['result']
    expect(failed('Model is retired: nomi-audio', { result })).toMatchObject({ status: 'success', error: undefined })
    expect(failed('Model is retired: nomi-audio')).toMatchObject({ status: 'idle', error: undefined })
    expect(failed('连不上网')).not.toHaveProperty('status')
  })

  it('反例：换成别的模型，或卡上本来就不是停用的配音 → 不替他选音色', () => {
    expect(change(oldCard({ modeId: 'speech' }, { voice: 'echo' }), 'suno-v6.1').meta.preset_voice).toBeUndefined()
    const music = { ...oldCard({}), meta: { modelKey: 'suno-v6.1', modelVendor: 'apimart' } } as GenerationCanvasNode
    const patch = change(music, 'seed-audio-1.5')
    expect(patch.meta.preset_voice).toBeUndefined()
  })

  it('老的转写卡认作转写模型，不认作配音卡', () => {
    expect(archetypeForNode(oldCard({ modeId: 'transcribe' }))?.id).toBe('apimart-whisper')
    expect(archetypeForNode(oldCard({ modeId: 'speech' }))).toBeFalsy()
  })
})

describe('声音卡底栏和参数面板：选谁念', () => {
  const [vivi, , , onyx] = Object.values(BUILTIN_VOICE_SUCCESSORS)
  const option = audioOptions('现装', 'text_to_audio').find((row) => row.modelKey === 'seed-audio-1.5')!
  const cardMeta = (extra: Record<string, unknown>) => ({ modelKey: 'seed-audio-1.5', modelVendor: 'apimart', archetype: { id: 'seed-audio-1.5', modeId: 'generate' }, ...extra })
  const controls = resolveRenderedControls(option, cardMeta({}), false, false, { plannedModeId: 'generate' })
  const pill = (extra: Record<string, unknown>) => fallbackSummaryParts(controls.filter((control) => parameterPlacement(control) === 'panel'), cardMeta(extra), '自动').map((part) => part.text).join(' · ')

  it.each([
    ['zh-CN', ['Vivi', '磁性解说男声 · 语速 +20', '音高 -3']],
    ['en', ['Vivi', 'Deep male narrator · Speed +20', 'Pitch -3']],
  ])('%s：参数那颗写音色名和动过的，没动过的数字不写；自己填的音色号不写', async (locale, [first, second, third]) => {
    await i18n.changeLanguage(locale)
    expect(pill({ preset_voice: vivi!.presetVoice, speech_rate: 0 })).toBe(first)
    expect(pill({ preset_voice: onyx!.presetVoice, speech_rate: 20 })).toBe(second)
    expect(pill({ preset_voice: 'file://voice-01ABC', pitch_rate: -3 })).toBe(third)
    expect(pill({})).toBe('')
  })

  it.each([['zh-CN', '字幕'], ['en', 'Subtitles']])('%s：底栏一行概括已选的字幕格式，关掉最后一种才消失', async (locale, label) => {
    await i18n.changeLanguage(locale)
    expect(pill({ include_srt: true })).toBe(`${label} SRT`)
    expect(pill({ include_jsonl: true })).toBe(`${label} JSONL`)
    expect(pill({ include_jsonl: true, include_srt: true })).toBe(`${label} SRT + JSONL`)
    expect(pill({ include_jsonl: false, include_srt: false })).toBe('')
  })

  const voiceControl = controls.find(isVoiceChoice)!
  const bar = (extra: Record<string, unknown>) => renderToStaticMarkup(createElement(MantineProvider, { env: 'test' } as never,
    createElement(InlineParameterBar, {
      modelOptions: [option], selectedModelOption: option, modelCatalogStatus: { status: 'ready', message: '' },
      archetype: null, renderedControls: controls, meta: cardMeta(extra), footer: { singleLine: true },
      onModelChange: () => undefined, onCatalogControlChange: () => undefined, onParameterControlChange: () => undefined,
    })))

  it.each(['zh-CN', 'en'])('%s：模型旁只报当前音色，默认不替用户点名，自填号不泄露', async locale => {
    await i18n.changeLanguage(locale)
    const voice = (extra: Record<string, unknown>) => voiceMenu(voiceControl, cardMeta(extra), i18n.t.bind(i18n))
    const voices = Object.values(BUILTIN_VOICE_SUCCESSORS)
    const empty = voice({})
    expect(empty.options).toHaveLength(voices.length)
    expect(empty.options.map(option => option.raw)).toEqual(voices.map(entry => entry.presetVoice))
    expect(empty.selected).toBeUndefined()
    expect(empty.label).toBe(i18n.t('generationCommon.parameters.pickVoice'))
    expect(empty.custom).toBe(false)
    expect(voice({ preset_voice: '' })).toEqual(empty)
    const closedTrigger = (html: string) => html.match(/data-voice-picker="preset_voice".*?<\/button>/s)?.[0] ?? ''
    const unchosen = closedTrigger(bar({}))
    expect(unchosen).toContain('data-voice-picker="preset_voice"')
    expect(unchosen).toContain(empty.label)
    expect(unchosen).not.toContain('>Vivi<')
    expect(unchosen).not.toContain('<audio')
    for (const entry of voices) {
      const extra = { preset_voice: entry.presetVoice }
      const selected = voice(extra).selected
      expect(selected?.raw).toEqual(entry.presetVoice)
      expect(selected?.label).toBe(locale === 'en' ? entry.en : entry.zh)
      expect(selected?.description).toBeTruthy()
      const current = bar(extra)
      expect(closedTrigger(current)).toContain('>' + selected!.label + '<')
      expect(current.match(/data-voice-picker=/g)).toHaveLength(1)
      expect(current.match(/data-parameter-summary="([^"]*)"/)?.[1] ?? '').not.toContain(selected!.label)
    }
    const custom = { preset_voice: 'file://voice-01ABC' }
    expect(voice(custom).selected).toBeUndefined()
    expect(voice(custom).custom).toBe(true)
    expect(bar(custom)).not.toContain(custom.preset_voice)
    expect(bar(custom)).toContain(i18n.t('generationCommon.parameters.customVoice'))
  })

  it.each([
    ['选了音色', { preset_voice: vivi!.presetVoice }, '海风轻拂。', '用 @音频1（Vivi）的音色朗读：“海风轻拂。”'],
    ['没选音色', {}, '海风轻拂。', undefined],
    ['放了参考（台词原样发）', { preset_voice: vivi!.presetVoice }, '', undefined],
  ])('面板里照实写发出去的整句：%s', (_name, extra, spokenLine, sent) => {
    const { controlNotices } = composerBarSummary({
      t: i18n.t as never, workflowParamCount: undefined, isImageLike: false, isVideoLike: false, controls, meta: cardMeta(extra), mode: null, sendCost: null, spokenLine,
    })
    expect(controlNotices?.preset_voice?.text).toBe(sent && i18n.t('generationCommon.parameters.sentAs', { line: sent }))
  })
})
