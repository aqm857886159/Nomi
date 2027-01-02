// 模型弹层的行数据：同名模型折成一行，留偏好序最靠前的那一家。
//
// 2026-09-06 打包版实测：弹层里是 17 行、每行标签都写「对话」、一个下拉都没有。
// 这份测试钉的是「17 行为什么该收成一行一类」的那一半——供应商去重。
import { describe, expect, it } from 'vitest'
import i18n from '../../../i18n'
import { labelForModel } from '../assistantModelIdentity'
import type { ModelCatalogModelDto } from '../../api/modelCatalogApi'
import { buildV4ModelRows, chatModelChoices, dedupeByModelKey, reasoningRow, selectedChatModelIcon } from './agentPanelV4ModelRows'
import { publishRecommendationCatalog } from '../../../../tests/parity/generationRecommendations.testkit'
import { resetCatalogStoreForTests } from '../../../config/modelCatalogCache'
import { resolveCatalogAutoGenerationModel } from '../../../config/autoGenerationModel'
import type { LaneThinkingLevel } from '../../../../electron/shared/agentLane/laneContracts'

const model = (vendorKey: string, modelKey: string, labelZh = modelKey): ModelCatalogModelDto =>
  ({
    vendorKey,
    modelKey,
    labelZh,
    kind: 'text',
    enabled: true,
    published: true,
    // 主进程算好的「现在能不能用」随行下发；图片/视频默认那两行也读它（2026-09-12 P0-10）。
    availability: { usable: true },
    publishedModes: [],
    createdAt: '2026-09-06',
    updatedAt: '2026-09-06',
  }) as unknown as ModelCatalogModelDto

describe('供应商去重：同一个模型经三家中转接进来，对用户仍然是一个模型', () => {
  it('折成一行，留下用户排在最前的那一家', () => {
    const rows = dedupeByModelKey(
      [model('kie', 'deepseek-v4-pro'), model('apimart', 'deepseek-v4-pro'), model('api-deepseek-com', 'deepseek-v4-pro')],
      ['api-deepseek-com', 'apimart', 'kie'],
    )
    expect(rows).toHaveLength(1)
    expect(rows[0]!.vendorKey).toBe('api-deepseek-com')
  })

  it('没排进偏好的家接在后面，不因此被扔掉', () => {
    const rows = dedupeByModelKey([model('unranked', 'm1'), model('ranked', 'm2')], ['ranked'])
    expect(rows.map((row) => row.vendorKey).sort()).toEqual(['ranked', 'unranked'])
  })

  it('不同模型不合并——去重的单位是模型键，不是供应商', () => {
    const rows = dedupeByModelKey([model('apimart', 'a'), model('apimart', 'b')], [])
    expect(rows).toHaveLength(2)
  })
})

describe('对话那一行的选项', () => {
  const encode = (m: ModelCatalogModelDto): string => `${m.vendorKey}/${m.modelKey}`

  it('值就是模型身份，标签走 labelForModel（同名才补供应商）', () => {
    const choices = chatModelChoices(
      [model('apimart', 'deepseek-v4-pro', 'DeepSeek V4 Pro'), model('minimax', 'MiniMax-M3', 'MiniMax M3')],
      { apimart: 'APIMart', minimax: 'MiniMax' },
      ['apimart', 'minimax'],
      encode,
      (cost) => `${cost} 积分`,
    )
    expect(choices.map((choice) => choice.value)).toEqual(['apimart/deepseek-v4-pro', 'minimax/MiniMax-M3'])
    expect(choices[0]!.label).toBe('DeepSeek V4 Pro')
    expect(choices[0]!.icon).toMatchObject({ kind: 'model', monochrome: true, fallback: 'D' })
    expect(choices[0]!.icon?.src).toBeTruthy()
    expect(choices[0]!.description).toBe('APIMart')
  })

  it('translated display collisions keep the real provider and model keys in the menu and selected name', async () => {
    const previous = i18n.language
    const models = [
      model('relay-a', 'same-a', '可灵 4.0'),
      model('relay-b', 'same-b', 'Kling 4.0'),
      model('relay-b', 'solo', 'Solo'),
    ]
    const names = { 'relay-a': 'My Relay', 'relay-b': 'My Relay' }
    try {
      await i18n.changeLanguage('en')
      const choices = chatModelChoices(models, names, [], encode, cost => String(cost))
      expect(choices.map(row => row.label)).toEqual(['Kling 4.0 · My Relay (relay-a)', 'Kling 4.0 · My Relay (relay-b)', 'Solo'])
      expect(choices.map(row => row.value)).toEqual(models.map(encode))
      expect(labelForModel(models[1], models, names)).toBe(choices[1].label)
    } finally {
      await i18n.changeLanguage(previous)
    }
  })

  it('视觉模型附带读图提示，且 selectedChatModelIcon 与菜单同源', () => {
    const vision = { ...model('apimart', 'claude-sonnet-5-5', 'Claude Sonnet 5.5'), meta: { supportsImageInput: true } } as ModelCatalogModelDto
    const [choice] = chatModelChoices([vision], { apimart: 'APIMart' }, ['apimart'], encode, (cost) => `${cost} 积分`, '读图')
    expect(choice?.description).toBe('APIMart · 读图')
    expect(choice?.icon?.src).toBeTruthy()
    expect(selectedChatModelIcon(vision, 'Claude Sonnet 5.5')).toEqual(choice?.icon)
    expect(selectedChatModelIcon(undefined)).toBeUndefined()
  })

  it('兼容协议的 Gemini 不标读图，原生 google-generative-ai 与非 Gemini 兼容行照常', () => {
    const compatGemini = { ...model('my-relay', 'google/gemini-4-neon', 'Gemini 4 Neon'), meta: { supportsImageInput: true, textProtocol: 'openai-compatible' } } as ModelCatalogModelDto
    const nativeGemini = { ...model('apimart', 'gemini-4-neon', 'Gemini 4 Neon'), meta: { supportsImageInput: true, textProtocol: 'google-generative-ai' } } as ModelCatalogModelDto
    const compatNonGemini = { ...model('my-relay', 'claude-sonnet-5-5', 'Claude Sonnet 5.5'), meta: { supportsImageInput: true } } as ModelCatalogModelDto
    const choices = chatModelChoices([compatGemini, nativeGemini, compatNonGemini], { apimart: 'APIMart', 'my-relay': 'Relay' }, ['apimart', 'my-relay'], encode, (cost) => `${cost} 积分`, '读图')
    expect(choices.map((choice) => choice.description)).toEqual(['Relay', 'APIMart · 读图', 'Relay · 读图'])
  })

  it('因为看不了图要换：看得了的排前面，没说的其次，看不了的最后；平时照目录的次序', async () => {
    const { buildV4ModelRows } = await import('./agentPanelV4ModelRows')
    const blind = { ...model('apimart', 'blind'), cannotSeePictures: true as const }
    const unknown = model('my-relay', 'unknown')
    const seeing = { ...model('apimart', 'seeing'), meta: { supportsImageInput: true } } as ModelCatalogModelDto
    const order = (seeingFirst: boolean) => buildV4ModelRows({ models: [blind, unknown, seeing], generationModels: [], vendors: {}, orderedVendorKeys: [], selectedModel: blind, modelLabel: 'blind', selectModel: () => {}, generationDefaults: {}, setGenerationDefault: () => {}, thinking: { supportedLevels: ['off'], level: 'off', canTurnOff: true } }, key => key, undefined, seeingFirst)
      .find(row => row.kind === 'chat')!.options!.map(option => option.value.split(/[/:]/).pop())
    expect(order(true)).toEqual(['seeing', 'unknown', 'blind'])
    expect(order(false)).toEqual(['blind', 'unknown', 'seeing'])
  })

  it('目录没写价就没有价——不印一个编出来的 ≈¥0.00', () => {
    const [plain] = chatModelChoices([model('apimart', 'm')], {}, [], encode, (cost) => `${cost} 积分`)
    expect(plain?.trailing).toBeUndefined()

    const priced = { ...model('apimart', 'p'), pricing: { enabled: true, cost: 3, specCosts: [] } } as ModelCatalogModelDto
    const [withPrice] = chatModelChoices([priced], {}, [], encode, (cost) => `${cost} 积分`)
    expect(withPrice?.trailing).toBe('3 积分')
  })
})

it('projects all three catalog kinds through the production row owner and preserves selection callbacks', async () => {
  const { buildV4ModelRows } = await import('./agentPanelV4ModelRows')
  const chat = model('catalog', 'chat')
  const image: ModelCatalogModelDto = { ...model('catalog', 'image'), kind: 'image', pricing: { enabled: true, cost: 3, specCosts: [] } }
  const video: ModelCatalogModelDto = { ...model('catalog', 'video'), kind: 'video' }
  let changed: unknown
  const rows = buildV4ModelRows({ models: [chat], generationModels: [image, video], vendors: {}, orderedVendorKeys: [], selectedModel: chat, modelLabel: chat.labelZh, selectModel: () => {}, generationDefaults: { image, video }, setGenerationDefault: (kind, identity) => { changed = { kind, identity } }, thinking: { supportedLevels: ['off'], level: 'off', canTurnOff: true } }, (key, args) => `${key}${args?.cost ?? ''}`)
  expect(rows.map(row => row.slot)).toEqual(['agentPanelV4.modelChat', 'agentPanelV4.imageDefault', 'agentPanelV4.videoDefault'])
  expect(rows.map(row => row.group)).toEqual(['agent', 'generation', 'generation'])
  expect(rows.every(row => row.options?.length)).toBe(true)
  expect(rows[1]?.cost).toBe('agentPanelV4.modelCredits3')
  expect(rows[2]?.cost).toBeUndefined()
  rows[2]?.onChange?.(rows[2].selectedValue!)
  expect(changed).toEqual({ kind: 'video', identity: { vendorKey: 'catalog', modelKey: 'video' } })
})

describe('推理那一行（档位并进模型菜单，2026-12-05 方案 A）', () => {
  const t = (key: string): string => key

  it('排在「对话」下面、两类默认上面，选档走传进来的写口', async () => {
    const { buildV4ModelRows } = await import('./agentPanelV4ModelRows')
    const chat = model('catalog', 'gpt-6.1-sol', 'GPT-6.1 Sol')
    const picked: LaneThinkingLevel[] = []
    const rows = buildV4ModelRows({ models: [chat], generationModels: [], vendors: {}, orderedVendorKeys: [], selectedModel: chat, modelLabel: chat.labelZh, selectModel: () => {}, generationDefaults: {}, setGenerationDefault: () => {}, thinking: { supportedLevels: ['low', 'medium', 'high', 'xhigh', 'max'], level: 'medium', canTurnOff: false } }, t, level => picked.push(level))
    expect(rows.map(row => row.slot)).toEqual(['agentPanelV4.modelChat', 'agentPanelV4.modelReasoning', 'agentPanelV4.imageDefault', 'agentPanelV4.videoDefault'])
    rows[1]?.onChange?.('xhigh')
    expect(picked).toEqual(['xhigh'])
  })

  it('模型只有一档（不支持推理）就没有这一行——不画一个点不动的灰下拉', () => {
    expect(reasoningRow({ supportedLevels: ['off'], level: 'off', canTurnOff: true }, undefined, t)).toBeUndefined()
    expect(reasoningRow(undefined, undefined, t)).toBeUndefined()
  })

  it('有几档出几档，只写档名，提示只在下拉顶上说一次', () => {
    const levels: LaneThinkingLevel[] = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']
    const row = reasoningRow({ supportedLevels: levels, level: 'off', canTurnOff: true }, undefined, t)!
    expect(row.group).toBe('agent')
    expect(row.options?.map(option => option.value)).toEqual(levels)
    expect(row.options?.every(option => option.description === undefined)).toBe(true)
    expect(row.heading).toBe('agentPanelV4.thinkingHint')
    expect(row.selectedValue).toBe('off')
  })

  it('选中只认模型真有的档：下拉回一个不在表里的值不写', () => {
    const picked: LaneThinkingLevel[] = []
    const row = reasoningRow({ supportedLevels: ['low', 'medium', 'high'], level: 'medium', canTurnOff: false }, level => picked.push(level), t)!
    row.onChange?.('high')
    row.onChange?.('max')
    expect(picked).toEqual(['high'])
  })
})



it('shows the same live automatic identity as settings and never saves the suggestion', () => {
  const image: ModelCatalogModelDto = { ...model('apimart', 'gpt-image-2.6-sunburst', 'GPT Image 2.6 Sunburst'), kind: 'image', publishedModes: ['text_to_image', 'image_edit'] }
  const choices = [image]
  const changes: unknown[] = []
  const t = (key: string, args?: Record<string, unknown>) => `${key} ${args?.model ?? ''}`
  resetCatalogStoreForTests()
  try {
    publishRecommendationCatalog(choices)
    const settings = resolveCatalogAutoGenerationModel({ mediaKind: 'image', models: choices, vendorNameOf: key => key })
    const row = buildV4ModelRows({ models: [], generationModels: choices, vendors: {}, orderedVendorKeys: [], selectedModel: undefined, modelLabel: '', selectModel: () => {}, generationDefaults: {}, setGenerationDefault: (...args) => changes.push(args), thinking: { supportedLevels: ['off'], level: 'off', canTurnOff: true } }, t).find(row => row.kind === 'image')!
    expect(settings?.modelKey).toBe(image.modelKey)
    expect(row.name).toBe(`agentPanelV4.modelAutoCurrent ${settings?.displayName}`)
    expect(row.options?.[0].description).toBe(row.name)
    expect(row.selectedValue).toBe('')
    expect(changes).toEqual([])
  } finally { resetCatalogStoreForTests() }
})
