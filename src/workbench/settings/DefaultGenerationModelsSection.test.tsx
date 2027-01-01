// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '../../i18n'
import type { ModelCatalogModelDto } from '../api/modelCatalogApi'
import {
  getGenerationModelDefaults,
  loadGenerationModelDefaults,
  resetGenerationModelDefaultsForTest,
  type GenerationModelDefaultMap,
} from '../generationCanvas/model/generationModelDefaults'
import mainBySceneFile from '../../../tests/fixtures/old-user-data/generation-defaults/main-by-scene/generation-model-defaults.json'
import { DefaultGenerationModelsSection } from './DefaultGenerationModelsSection'
import { publishRecommendationCatalog } from '../../../tests/parity/generationRecommendations.testkit'
import { resetCatalogStoreForTests } from '../../config/modelCatalogCache'

const catalogRow = (
  overrides: Partial<ModelCatalogModelDto> & {
    vendorKey: string
    modelKey: string
    labelZh: string
    kind: 'image' | 'video'
  },
): ModelCatalogModelDto => ({
  enabled: true,
  published: true,
  publishedModes: overrides.kind === 'image' ? ['text_to_image', 'image_edit'] : ['text_to_video', 'image_to_video'],
  availability: { usable: true },
  createdAt: '2026-11-28T00:00:00Z',
  updatedAt: '2026-11-28T00:00:00Z',
  ...overrides,
})

describe('DefaultGenerationModelsSection (AutoModel board parity)', () => {
  let container: HTMLDivElement
  let root: ReturnType<typeof createRoot>
  let initialLanguage: string

  beforeEach(async () => {
    initialLanguage = i18n.language
    await i18n.changeLanguage('zh-CN')
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
    vi.stubGlobal('matchMedia', () => ({
      matches: false,
      addEventListener() {},
      removeEventListener() {},
      addListener() {},
      removeListener() {},
    }))
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
  })

  afterEach(async () => {
    await act(async () => root.unmount())
    container.remove()
    document.body.innerHTML = ''
    vi.unstubAllGlobals()
    await i18n.changeLanguage(initialLanguage)
  })

  const renderSection = async (
    models: readonly ModelCatalogModelDto[],
    defaults: GenerationModelDefaultMap = {},
    onChange: (next: GenerationModelDefaultMap) => void = () => {},
  ) => {
    await act(async () => {
      resetCatalogStoreForTests()
      publishRecommendationCatalog(models, { schemaVersion: 2, byKind: defaults })
      root.render(
        <MantineProvider env="test">
          <DefaultGenerationModelsSection
            models={models}
            vendorNameOf={(v) => (v === 'apimart' ? 'APIMart' : v === 'kie' ? 'Kie' : v)}
            defaults={defaults}
            onChange={onChange}
          />
        </MantineProvider>,
      )
    })
  }

  it('renders 2 rows (Image & Video), explicit Auto model names, caption, and picker top Auto row', async () => {
    const models = [
      catalogRow({ vendorKey: 'apimart', modelKey: 'gpt-image-2.6-sunburst', labelZh: 'GPT Image 2.6 Sunburst', kind: 'image' }),
      catalogRow({ vendorKey: 'apimart', modelKey: 'z-image-turbo', labelZh: 'Z-Image Turbo', kind: 'image', publishedModes: ['text_to_image'] }),
      catalogRow({ vendorKey: 'apimart', modelKey: 'doubao-seedance-2.5', labelZh: 'Seedance 2.5', kind: 'video' }),
    ]
    await renderSection(models)

    const imageRow = container.querySelector('[data-board="policy.default-image-row"]')!
    const videoRow = container.querySelector('[data-board="policy.default-video-row"]')!
    const caption = container.querySelector('[data-board="policy.auto-caption"]')!
    expect(imageRow, 'board:AutoModel/policy.default-image-row').toBeTruthy()
    expect(videoRow, 'board:AutoModel/policy.default-video-row').toBeTruthy()
    expect(caption, 'board:AutoModel/policy.auto-caption').toBeTruthy()

    expect(imageRow.textContent).toContain(i18n.t('settings.ai.defaultModels.image'))
    expect(imageRow.textContent).toContain(i18n.t('settings.ai.defaultModels.imageSubtitle'))
    expect(imageRow.querySelector('button')?.textContent).toBe(
      i18n.t('settings.ai.defaultModels.autoWithModel', { model: 'GPT Image 2.6 Sunburst' }),
    )

    expect(videoRow.textContent).toContain(i18n.t('settings.ai.defaultModels.video'))
    expect(videoRow.textContent).toContain(i18n.t('settings.ai.defaultModels.videoSubtitle'))
    expect(videoRow.querySelector('button')?.textContent).toBe(
      i18n.t('settings.ai.defaultModels.autoWithModel', { model: 'Seedance 2.5' }),
    )
    expect(caption.textContent).toBe(i18n.t('settings.ai.defaultModels.hint'))

    await act(async () => {
      imageRow.querySelector('button')!.click()
    })
    const autoOpt = document.body.querySelector('[data-board="policy.picker-auto-option"]')!
    expect(autoOpt, 'board:AutoModel/policy.picker-auto-option').toBeTruthy()
    expect(autoOpt.textContent).toContain(
      i18n.t('settings.ai.defaultModels.autoWithModel', { model: 'GPT Image 2.6 Sunburst' }),
    )
    expect(autoOpt.textContent).toContain(i18n.t('settings.ai.defaultModels.autoStrongest'))
  })

  it('renders vendor fallback when primary recommended model is unavailable locally', async () => {
    const kieOnly = [
      catalogRow({ vendorKey: 'kie', modelKey: 'gpt-image-2-5-sunburst-text-to-image', labelZh: 'GPT Image 2.5 Sunburst', kind: 'image' }),
      catalogRow({ vendorKey: 'kie', modelKey: 'bytedance/seedance-2-5', labelZh: 'Seedance 2.5', kind: 'video' }),
    ]
    await renderSection(kieOnly)

    const fallbackAnchor = container.querySelector('[data-board="edge.vendor-fallback"]')!
    expect(fallbackAnchor, 'board:AutoModel/edge.vendor-fallback').toBeTruthy()
    expect(fallbackAnchor.textContent).toBe('自动 · GPT Image 2.5 Sunburst')
    expect(container.textContent).not.toContain('2.6')
  })

  it('renders honest single-capability subtitle when a text-only model is manually selected', async () => {
    const models = [
      catalogRow({ vendorKey: 'apimart', modelKey: 'gpt-image-2.6-sunburst', labelZh: 'GPT Image 2.6 Sunburst', kind: 'image' }),
      catalogRow({ vendorKey: 'apimart', modelKey: 'z-image-turbo', labelZh: 'Z-Image Turbo', kind: 'image', publishedModes: ['text_to_image'] }),
      catalogRow({ vendorKey: 'apimart', modelKey: 'doubao-seedance-2.5', labelZh: 'Seedance 2.5', kind: 'video' }),
    ]
    await renderSection(models, { image: { vendorKey: 'apimart', modelKey: 'z-image-turbo' } })

    const singleCap = container.querySelector('[data-board="edge.single-capability-pick"]')!
    expect(singleCap, 'board:AutoModel/edge.single-capability-pick').toBeTruthy()
    expect(singleCap.textContent).toBe(
      i18n.t('settings.ai.defaultModels.singleCapability.text_to_image', { model: 'GPT Image 2.6 Sunburst' }),
    )
    expect(container.querySelector('[data-board="policy.default-image-row"] button')?.textContent).toBe('Z-Image Turbo')

    await act(async () => {
      await i18n.changeLanguage('en')
    })
    expect(container.querySelector('[data-board="edge.single-capability-pick"]')?.textContent).toBe(
      i18n.t('settings.ai.defaultModels.singleCapability.text_to_image', { model: 'GPT Image 2.6 Sunburst' }),
    )
  })

  it('old by-scene settings file (main before 12-05): only the two rows, showing the saved values; no by-scene block', async () => {
    // 主线那一版真函数落的旧文件原样交给渲染层（主进程读盘已丢掉细分；这里再证渲染层快照也只认两行）。
    vi.stubGlobal('nomiDesktop', { settings: { generationModelDefaults: { get: async () => mainBySceneFile } } })
    resetGenerationModelDefaultsForTest()
    try {
      const loaded = await loadGenerationModelDefaults()
      expect(Object.keys(loaded).sort()).toEqual(['image', 'video'])
      expect(getGenerationModelDefaults()).toEqual(mainBySceneFile.byKind)

      const models = [
        catalogRow({ vendorKey: 'apimart', modelKey: 'doubao-seedream-4.5', labelZh: 'Seedream 4.5', kind: 'image' }),
        catalogRow({ vendorKey: 'apimart', modelKey: 'gpt-image-2', labelZh: 'GPT Image 2', kind: 'image' }),
        catalogRow({ vendorKey: 'apimart', modelKey: 'kling-v3', labelZh: '可灵 3.0', kind: 'video' }),
        catalogRow({ vendorKey: 'apimart', modelKey: 'veo3.1-fast', labelZh: 'Veo 3.1', kind: 'video' }),
      ]
      await renderSection(models, loaded)

      const rows = [...container.querySelectorAll('[data-default-model-kind]')]
      expect(rows.map((row) => row.getAttribute('data-default-model-kind'))).toEqual(['image', 'video'])
      expect(container.querySelector('[data-board="policy.default-image-row"] button')?.textContent).toBe('Seedream 4.5')
      expect(container.querySelector('[data-board="policy.default-video-row"] button')?.textContent).toBe('可灵 3.0')
      expect(container.querySelector('[role="switch"], input[type="checkbox"]')).toBeNull()
      expect(container.textContent).not.toContain('GPT Image 2')
      expect(container.textContent).not.toContain('Veo 3.1')
    } finally {
      resetGenerationModelDefaultsForTest()
    }
  })

  it('renders none-available state and routes Connect a provider to Models tab', async () => {
    const opened: unknown[] = []
    const listener = (e: Event) => opened.push((e as CustomEvent).detail)
    window.addEventListener('nomi-open-settings', listener)
    try {
      await renderSection([])
      const imageRow = container.querySelector('[data-board="policy.default-image-row"]')!
      const videoRow = container.querySelector('[data-board="policy.default-video-row"]')!
      const noneRow = container.querySelector('[data-board="edge.none-available"]')!
      expect(noneRow, 'board:AutoModel/edge.none-available').toBeTruthy()
      expect(imageRow.querySelector('button')?.textContent).toBe(i18n.t('settings.ai.defaultModels.autoNone'))
      expect(videoRow.querySelector('button')?.textContent).toBe(i18n.t('settings.ai.defaultModels.autoNone'))
      expect(noneRow.textContent).toContain(i18n.t('settings.ai.defaultModels.connectProvider'))

      await act(async () => {
        noneRow.querySelector('button')!.click()
      })
      expect(opened).toEqual([{ tab: 'models' }])
    } finally {
      window.removeEventListener('nomi-open-settings', listener)
    }
  })

  describe('记着的默认图片模型已下架（2026-12-06 用户拍板 RetiredModels 板）', () => {
    const RETIRED_DEFAULT: GenerationModelDefaultMap = { image: { vendorKey: 'apimart', modelKey: 'gemini-2.5-flash-image-preview' } }
    const sunburst = catalogRow({ vendorKey: 'apimart', modelKey: 'gpt-image-2.6-sunburst', labelZh: 'GPT Image 2.6 Sunburst', kind: 'image' })
    const nanoBanana21Ext = catalogRow({ vendorKey: 'apimart', modelKey: 'gemini-nano-banana-2.1-ext', labelZh: 'Nano Banana 2.1 Ext', kind: 'image' })
    const imageTrigger = () => container.querySelector('[data-board="policy.default-image-row"] button')?.textContent
    const switchButton = () => container.querySelector<HTMLButtonElement>('[data-board="retired.settings-switch"]')

    it('正例：触发器写「已下线 · 用自动（X）」；后继在目录里 → 「换成 Nano Banana 2.1 Ext」，点了才改偏好', async () => {
      const onChange = vi.fn()
      await renderSection([sunburst, nanoBanana21Ext], RETIRED_DEFAULT, onChange)
      expect(imageTrigger()).toBe(i18n.t('settings.ai.defaultModels.retired', { model: 'GPT Image 2.6 Sunburst' }))
      expect(switchButton()?.textContent).toBe(i18n.t('settings.ai.defaultModels.switchTo', { model: 'Nano Banana 2.1 Ext' }))
      expect(onChange, '只看不改').not.toHaveBeenCalled()
      await act(async () => switchButton()!.click())
      expect(onChange).toHaveBeenCalledTimes(1)
      expect(onChange.mock.calls[0]![0].image).toEqual({ vendorKey: 'apimart', modelKey: 'gemini-nano-banana-2.1-ext' })
    })

    it('反例：后继不在目录里 → 只说已下线，没有「换成」钮', async () => {
      await renderSection([sunburst], RETIRED_DEFAULT)
      expect(imageTrigger()).toBe(i18n.t('settings.ai.defaultModels.retired', { model: 'GPT Image 2.6 Sunburst' }))
      expect(switchButton()).toBeNull()
    })

    it('反例：下架了但没后继（Imagen 4）→ 已下线，没有「换成」钮', async () => {
      await renderSection([sunburst, nanoBanana21Ext], { image: { vendorKey: 'apimart', modelKey: 'imagen-4.0-apimart' } })
      expect(imageTrigger()).toBe(i18n.t('settings.ai.defaultModels.retired', { model: 'GPT Image 2.6 Sunburst' }))
      expect(switchButton()).toBeNull()
    })

    it('反例：目录里没有、下架表也没登记 → 原样「已不可用」，没有「换成」钮', async () => {
      await renderSection([sunburst, nanoBanana21Ext], { image: { vendorKey: 'apimart', modelKey: 'some-unknown-model' } })
      expect(imageTrigger()).toBe(i18n.t('settings.ai.defaultModels.unavailable', { model: 'GPT Image 2.6 Sunburst' }))
      expect(switchButton()).toBeNull()
    })
  })
})
