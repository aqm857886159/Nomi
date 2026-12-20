import { describe, expect, it } from 'vitest'
import { MODEL_ARCHETYPES } from '../../electron/shared/modelArchetypes/builtInCatalog'
import type { DedupedModel } from './modelIdentity'
import {
  catalogModelBrandIcon,
  chatModelBrandIcon,
  modelBrandIcon,
  modelFamilyOf,
  modelNameInitial,
  registeredModelFamilies,
} from './modelFamilyIcons'

function model(archetypeId?: string, label = 'Custom Model', modelKey = 'custom-model'): DedupedModel {
  return {
    canonicalId: label.toLowerCase().replaceAll(' ', '-'),
    label,
    recognized: Boolean(archetypeId),
    providers: [{
      vendor: 'custom-provider',
      modelKey,
      option: { value: `custom-provider:${modelKey}`, label, modelKey, vendor: 'custom-provider', ...(archetypeId ? { meta: { archetypeId } } : {}) },
    }],
  }
}

describe('modelBrandIcon（家族 → 品牌图的唯一对照表）', () => {
  it('认得家族的模型画单色品牌图，同家族的不同版本共用一枚', () => {
    const a = modelBrandIcon(model('seedance-2.5-apimart', 'Seedance 2.5'))
    const b = modelBrandIcon(model('seedream', 'Seedream 4.5'))
    expect(a).toMatchObject({ kind: 'model', monochrome: true, fallback: 'S' })
    expect(a.src).toBeTruthy()
    expect(a.src).toBe(b.src)
  })

  it('对照表里没登记的家族 → 名字首字母字块（没图、不借别家的图）', () => {
    expect(modelBrandIcon(model('agnes-image', 'Agnes Image 2.0'))).toEqual({ kind: 'model', fallback: 'A' })
    expect(modelBrandIcon(model('higgsfield-dop', 'DoP'))).toEqual({ kind: 'model', fallback: 'D' })
  })

  it('自定义模型即使名字像别人家的，也不借牌子', () => {
    expect(modelBrandIcon(model(undefined, 'Seedream lookalike'))).toEqual({ kind: 'model', fallback: 'S' })
    expect(modelBrandIcon(model(undefined, '可灵仿品'))).toEqual({ kind: 'model', fallback: '可' })
  })

  it('字块首字：英文大写、汉字取首字、空名不画字', () => {
    expect(modelNameInitial('wan 3.0')).toBe('W')
    expect(modelNameInitial('万相 2.7')).toBe('万')
    expect(modelNameInitial('  ')).toBe('')
  })

  it('对照表里每一项都对应一个真实存在的档案家族（改名 / 删档案时这里会红）', () => {
    const families = new Set(MODEL_ARCHETYPES.map((archetype) => archetype.family))
    expect(registeredModelFamilies().filter((family) => !families.has(family))).toEqual([])
  })

  it('视频 / 图片默认菜单里的主力家族都登记了图（缺一项 → 掉成字块，这里能看见）', () => {
    for (const id of ['seedance-2.5-apimart', 'wan-3.0-apimart', 'kling-v4', 'minimax-h3-apimart', 'happyhorse-1.1', 'veo-3.1', 'hailuo-2.3', 'viduq3-pro', 'gpt-image-2.6-flare', 'gemini-nano-banana-2.1', 'gemini-image-3-pro', 'seedream-5-pro', 'flux-3-image', 'qwen-image-3', 'z-image-turbo']) {
      expect(modelBrandIcon(model(id, id)).src, id).toBeTruthy()
    }
    expect(modelFamilyOf(model('kling-v4'))).toBe('kling')
  })

  it('只靠型号名认出档案的行（别的通道上的同一个模型，没写档案 id）也画同一枚品牌图', () => {
    const declared = modelBrandIcon(model('seedance-2-apimart', 'Seedance 2.0', 'doubao-seedance-2.0'))
    const byPattern = modelBrandIcon(model(undefined, '某个通道上的 Seedance', 'doubao-seedance-2.0'))
    expect(declared.src).toBeTruthy()
    expect(byPattern.src).toBe(declared.src)
    expect(modelFamilyOf(model(undefined, 'x', 'kling-v4'))).toBe('kling')
    expect(modelBrandIcon(model(undefined, 'Foo Bar', 'foo-bar-unknown'))).toEqual({ kind: 'model', fallback: 'F' })
  })

  it('对话模型严格按规范 modelKey 映射真实单色品牌图，绝不按显示名借牌子', () => {
    for (const [label, key] of [
      ['GPT-6 Astra', 'gpt-6-astra'],
      ['OpenAI o3', 'openai/o3-mini'],
      ['Claude Opus 5.5', 'claude-opus-5-5'],
      ['Gemini 4 Argon', 'gemini-4-argon'],
      ['DeepSeek R1', 'deepseek-r1'],
      ['Qwen 3 Max', 'qwen-3-max'],
      ['Doubao Pro', 'doubao-1-5-pro'],
      ['Grok 4', 'grok-4'],
      ['MiniMax M1', 'minimax-m1'],
      ['Kimi K3', 'kimi-k3'],
      ['Moonshot v1', 'moonshot-v1-128k'],
      ['GLM 5.3', 'glm-5.3'],
      ['Step 3.7 Flash', 'step-3.7-flash'],
      ['Mistral Large', 'mistral-large-latest'],
      ['Hunyuan TurboS', 'hunyuan-turbos'],
      ['Llama 3.3', 'meta-llama/llama-3.3-70b-instruct'],
    ] as const) {
      const icon = modelBrandIcon(model(undefined, label, key))
      expect(icon.src, key).toBeTruthy()
      expect(icon.monochrome, key).toBe(true)
      expect(chatModelBrandIcon({ label, modelKey: key })).toEqual(icon)
    }
    expect(catalogModelBrandIcon({ label: 'Seedance 2.5', modelKey: 'doubao-seedance-2.5', meta: { archetypeId: 'seedance-2.5-apimart' } }).src).toBeTruthy()
    // 守住 2026-09-14 不变量：显示名像 GPT / Claude / Kimi / GLM / Seedream，但 modelKey 不是官方型号键，一律不借牌子。
    expect(modelBrandIcon(model(undefined, 'GPT lookalike', 'custom-model'))).toEqual({ kind: 'model', fallback: 'G' })
    expect(modelBrandIcon(model(undefined, 'Claude clone', 'my-local-llm'))).toEqual({ kind: 'model', fallback: 'C' })
    expect(chatModelBrandIcon({ label: 'Kimi lookalike', modelKey: 'custom-model' })).toEqual({ kind: 'model', fallback: 'K' })
    expect(chatModelBrandIcon({ label: 'GLM clone', modelKey: 'custom-model' })).toEqual({ kind: 'model', fallback: 'G' })
    expect(modelBrandIcon(model(undefined, 'Seedream lookalike', 'custom-model'))).toEqual({ kind: 'model', fallback: 'S' })
  })
})
