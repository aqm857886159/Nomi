// 声音卡的模型：新卡默认用哪个、菜单里列哪些、换掉停用的配音带过去什么。清单取内置目录的真种子（现装、老装机两种顺序）。
import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it } from 'vitest'
import { applyBuiltinSeeds } from '../../../../electron/catalog/seedBuiltins'
import type { CatalogState } from '../../../../electron/catalog/types'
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
import { chooseDefaultModelOption } from './nodeModelArchetype'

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
function menu(kind: GenerationNodeKind, requiredMode: ProfileKind, options: readonly ModelOption[]): string[] {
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
    expect(chooseDefaultModelOption(options, false, false)?.modelKey).toBe('seed-audio-1.5')
  })

  it('没接它的人照旧拿第一个能跑的，不留空', () => {
    const options = audioOptions('现装', 'text_to_audio').filter((row) => row.modelKey !== 'seed-audio-1.5')
    expect(chooseDefaultModelOption(options, false, false)?.modelKey).toBe(options[0]!.modelKey)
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

  it('换成后继：嗓子、语速、台词写法一起过去，旧的两个参数不留', () => {
    const patch = change(oldCard({ modeId: 'speech' }, { voice: 'echo', speed: 1.5 }), 'seed-audio-1.5')
    expect(patch.meta).toMatchObject({ modelKey: 'seed-audio-1.5', modelVendor: 'apimart', preset_voice: 'speaker://zh_male_gaolengchenwen_uranus_bigtts', speech_rate: 50 })
    expect(patch.meta).not.toHaveProperty('voice')
    expect(patch.meta).not.toHaveProperty('speed')
    expect(patch.prompt).toBe('用 @音频1（高冷沉稳）的音色朗读：“海风轻拂。”')
  })

  it('反例：换成别的模型，或卡上本来就不是停用的配音 → 台词一个字不动', () => {
    expect(change(oldCard({ modeId: 'speech' }, { voice: 'echo' }), 'suno-v6')).not.toHaveProperty('prompt')
    const music = { ...oldCard({}), meta: { modelKey: 'suno-v6', modelVendor: 'apimart' } } as GenerationCanvasNode
    const patch = change(music, 'seed-audio-1.5')
    expect(patch).not.toHaveProperty('prompt')
    expect(patch.meta.preset_voice).toBeUndefined()
  })

  it('老的转写卡认作转写模型，不认作配音卡', () => {
    expect(archetypeForNode(oldCard({ modeId: 'transcribe' }))?.id).toBe('apimart-whisper')
    expect(archetypeForNode(oldCard({ modeId: 'speech' }))).toBeFalsy()
  })
})
