// @vitest-environment jsdom
// 「已下线」失败卡（2026-12-06 用户拍板 RetiredModels 板）：后继只取下架表写明的那一个、且它此刻在节点模型清单里；
// 主按钮「换成 〈后继〉」点一下只换节点模型、不起生成。没下架 / 没后继 / 后继不在清单 → 原样「换个模型」。
// 走真的 NodeErrorReport + 真 store + 真目录缓存（只种最外面那次取数），不传任何下架专用 props。
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '../../../i18n'
import { seedModelCatalogForTests } from '../../../config/modelCatalogCache'
import type { ModelOption } from '../../../config/models'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { NodeErrorReport } from './NodeErrorReport'

const HEALTH = { ok: true, counts: { vendors: 1, enabledVendors: 1, models: 2, enabledModels: 2, mappings: 0, enabledMappings: 0, enabledApiKeys: 1 }, byKind: [], issues: [] }
const option = (modelKey: string, label: string): ModelOption => ({ value: modelKey, label, vendor: 'apimart', modelKey, kind: 'image' } as ModelOption)
const NANO_BANANA_21_EXT = option('gemini-nano-banana-2.1-ext', 'Nano Banana 2.1 Ext')
const GPT_IMAGE = option('gpt-image-2', 'GPT Image 2')
const SEED_AUDIO = { ...option('seed-audio-1.5', 'Seed Audio 1.5'), kind: 'audio', meta: { archetypeId: 'seed-audio-1.5' } } as ModelOption

function seed(options: ModelOption[]): void {
  seedModelCatalogForTests(HEALTH as Parameters<typeof seedModelCatalogForTests>[0], [
    { kind: 'image', requiredMode: 'text_to_image', options },
    { kind: 'image', requiredMode: 'image_edit', options },
    { kind: 'audio', requiredMode: 'text_to_audio', options },
  ])
}

const node = (modelKey: string): GenerationCanvasNode => ({
  id: 'n1', kind: 'image', categoryId: 'shots', title: '雨夜街口', prompt: '', position: { x: 0, y: 0 }, size: { width: 340, height: 255 },
  status: 'error', error: `Model is retired: ${modelKey}`, meta: { modelKey, modelVendor: 'apimart' },
} as GenerationCanvasNode)

describe('「已下线」失败卡：换成后继', () => {
  let container: HTMLDivElement
  let root: ReturnType<typeof createRoot>

  beforeEach(async () => {
    await i18n.changeLanguage('zh-CN')
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
    vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }))
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
  })

  afterEach(async () => {
    await act(async () => root.unmount())
    container.remove()
    vi.unstubAllGlobals()
  })

  async function render(modelKey: string, options: ModelOption[], onRetry = vi.fn(), card: Partial<GenerationCanvasNode> = {}) {
    seed(options)
    const seeded = { ...node(modelKey), ...card }
    useGenerationCanvasStore.setState({ nodes: [seeded], edges: [] })
    await act(async () => {
      root.render(
        <MantineProvider env="test">
          <NodeErrorReport message={seeded.error!} meta={seeded.meta} nodeId={seeded.id} onRetry={onRetry} />
        </MantineProvider>,
      )
    })
    const primary = Array.from(container.querySelectorAll<HTMLButtonElement>('[role="alert"] [data-decision-group] button')).at(-1)
    return { primary, onRetry }
  }

  it('正例：Nano Banana 第一代、后继 Nano Banana 2.1 Ext 在清单里 → 主按钮「换成 Nano Banana 2.1 Ext」，点了只换模型、不起生成', async () => {
    const { primary, onRetry } = await render('gemini-2.5-flash-image-preview', [GPT_IMAGE, NANO_BANANA_21_EXT])
    const label = i18n.t('generationCommon.observability.action.switchSameCapability.main', { model: 'Nano Banana 2.1 Ext' })
    expect(primary?.textContent).toBe(label)
    expect(container.textContent).toContain(i18n.t('generationCommon.observability.error.modelRetired.hintSuccessor', { model: 'Nano Banana 2.1 Ext' }))
    await act(async () => primary!.click())
    expect(useGenerationCanvasStore.getState().nodes[0]!.meta).toMatchObject({ modelKey: 'gemini-nano-banana-2.1-ext', modelVendor: 'apimart' })
    expect(onRetry).not.toHaveBeenCalled()
  })

  it.each(['zh-CN', 'en'] as const)('%s：停用的自带配音 → 换之前就说清换成谁、嗓子换成哪一个；点了音色、语速带过去，台词不动，失败卡收走，不起生成', async (locale) => {
    await i18n.changeLanguage(locale)
    const { primary, onRetry } = await render('nomi-audio', [SEED_AUDIO], vi.fn(), {
      kind: 'audio', prompt: '海风轻拂。', meta: { modelKey: 'nomi-audio', modelVendor: 'apimart', archetype: { id: 'nomi-audio', modeId: 'speech' }, voice: 'onyx', speed: 1.2 },
    })
    expect(primary?.textContent).toBe(i18n.t('generationCommon.observability.action.switchSameCapability.main', { model: 'Seed Audio 1.5' }))
    expect(container.textContent).toContain(i18n.t('generationCommon.observability.error.modelRetired.hintSuccessorVoice', { model: 'Seed Audio 1.5', voice: locale === 'en' ? 'Deep male narrator' : '磁性解说男声' }))
    await act(async () => primary!.click())
    const [switched] = useGenerationCanvasStore.getState().nodes
    expect(switched!.meta).toMatchObject({ modelKey: 'seed-audio-1.5', preset_voice: 'speaker://zh_male_cixingjieshuonan_uranus_bigtts', speech_rate: 20 })
    expect(switched!.prompt).toBe('海风轻拂。')
    expect([switched!.status, switched!.error]).toEqual(['idle', undefined])
    expect(onRetry).not.toHaveBeenCalled()
  })

  const switchModel = () => i18n.t('generationCommon.observability.action.switchModel.main')

  it('反例：后继不在清单里 → 原样「换个模型」（不拿同能力第一个顶）', async () => {
    const { primary } = await render('gemini-2.5-flash-image-preview', [GPT_IMAGE])
    expect(primary?.textContent).toBe(switchModel())
  })

  it('反例：下架了但没有后继（Imagen 4）→ 原样「换个模型」', async () => {
    const { primary } = await render('imagen-4.0-apimart', [GPT_IMAGE, NANO_BANANA_21_EXT])
    expect(primary?.textContent).toBe(switchModel())
  })

  it('反例：没下架（下架表里没有这一行）→ 原样「换个模型」', async () => {
    const { primary } = await render('some-unknown-model', [GPT_IMAGE, NANO_BANANA_21_EXT])
    expect(primary?.textContent).toBe(switchModel())
  })
})
