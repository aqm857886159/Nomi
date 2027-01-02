// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MantineProvider } from '@mantine/core'
import type { ModelOption } from '../../../../config/models'
import { seedModelCatalogForTests } from '../../../../config/modelCatalogCache'
import type { ModelCatalogModelDto } from '../../../api/modelCatalogApi'
import { RETIRED_MODELS } from '../../../../../electron/shared/modelRetirement'
import i18n from '../../../../i18n'
import { enStoryboardEditor, zhStoryboardEditor } from '../../../../i18n/locales/storyboardEditor'
import { KLING_4_ARCHETYPE } from '../../../../../electron/shared/videoCapabilities/kling4'
import type { PlanShot } from '../../../generationCanvas/agent/storyboardPlan'
import type { ShotFrame } from '../../../../../electron/shared/storyboard/shotFrames'
import { resolveShotFrameDisplay, resolveTemporalFrameCapability } from '../../../../../electron/shared/storyboard/shotFrameResolver'
import { ShotHeadingBar } from './ShotTransitionEditor'
import ShotFrameEditorBar from './ShotFrameEditorBar'
import { StoryboardRowWidthContext } from './storyboardRowDensity'

let currentLocale: 'zh-CN' | 'en' = 'zh-CN'

function lookupLocale(dict: Record<string, unknown>, path: string, params?: Record<string, unknown>): string {
  const parts = path.split('.')
  let node: unknown = dict
  for (const part of parts) {
    if (node && typeof node === 'object' && part in (node as Record<string, unknown>)) {
      node = (node as Record<string, unknown>)[part]
    } else {
      node = undefined
      break
    }
  }
  if (node === undefined && params && typeof params.count === 'number') {
    const suffix = params.count === 1 ? '_one' : '_other'
    let pluralNode: unknown = dict
    for (let i = 0; i < parts.length; i += 1) {
      const key = i === parts.length - 1 ? `${parts[i]}${suffix}` : parts[i]!
      if (pluralNode && typeof pluralNode === 'object' && key in (pluralNode as Record<string, unknown>)) {
        pluralNode = (pluralNode as Record<string, unknown>)[key]
      } else {
        pluralNode = undefined
        break
      }
    }
    node = pluralNode
  }
  if (typeof node !== 'string') return path
  return node.replace(/\{\{(\w+)\}\}/g, (_, k: string) => String(params?.[k] ?? ''))
}

const zhCopy = (path: string, params?: Record<string, unknown>) =>
  lookupLocale(zhStoryboardEditor as unknown as Record<string, unknown>, path, params)
const enCopy = (path: string, params?: Record<string, unknown>) =>
  lookupLocale(enStoryboardEditor as unknown as Record<string, unknown>, path, params)

vi.mock('react-i18next', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react-i18next')>()),
  useTranslation: () => ({
    t: (key: string, params?: Record<string, unknown>) => {
      if (key.startsWith('storyboardEditor.')) {
        const dict = currentLocale === 'en' ? enStoryboardEditor : zhStoryboardEditor
        return lookupLocale(dict as unknown as Record<string, unknown>, key.slice('storyboardEditor.'.length), params)
      }
      return i18n.t(key, { lng: currentLocale, ...params })
    },
  }),
}))

const IMAGE_MODELS: ModelOption[] = [
  { value: 'nano-banana-2', label: 'Nano Banana 2', vendor: 'kie', modelKey: 'nano-banana-2', kind: 'image', meta: { archetypeId: 'nano-banana-2' } },
]

const SAMPLE_FRAME: ShotFrame = {
  id: 'frame-1',
  source: { kind: 'generate', prompt: 'Rainy platform' },
}

const PREV_TAIL = {
  shotId: 'shot-0',
  shotIndex: 0,
  nodeId: 'node-0',
  resultId: 'res-0',
  url: 'https://example.com/tail.png',
}

let container: HTMLDivElement | null = null
let root: Root | null = null

beforeEach(() => {
  currentLocale = 'zh-CN'
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  if (typeof globalThis.ResizeObserver === 'undefined') {
    globalThis.ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    } as unknown as typeof ResizeObserver
  }
  if (!window.matchMedia) {
    Object.defineProperty(window, 'matchMedia', {
      writable: true,
      value: vi.fn().mockImplementation((query: string) => ({
        matches: false,
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      })),
    })
  }
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})

afterEach(async () => {
  if (root) {
    await act(async () => {
      root?.unmount()
    })
  }
  container?.remove()
  root = null
  container = null
})

describe('分镜多帧计数与单帧底栏收口', () => {
  it('降级张数与取上镜尾帧文案（中英文）：只发 2 张 / Sends 2 of 5、From previous shot 及完整悬停说明', async () => {
    const fiveShot: PlanShot = {
      index: 1,
      shotId: 'shot-1',
      title: '雨夜站台',
      shotKind: 'video',
      durationSec: 5,
      anchorIds: [],
      modelKey: 'kling-v4',
      modelVendor: 'apimart',
      modeId: 'i2v',
      prompt: '推镜',
      frames: Array.from({ length: 5 }, (_, idx) => ({
        id: `frame-${idx + 1}`,
        source: { kind: 'generate', prompt: `第 ${idx + 1} 张` },
      })),
    }
    const display = resolveShotFrameDisplay(fiveShot, resolveTemporalFrameCapability(KLING_4_ARCHETYPE))

    // 中文
    currentLocale = 'zh-CN'
    await act(async () => {
      root!.render(
        <MantineProvider>
          <ShotHeadingBar shot={fiveShot} display={display} />
          <ShotFrameEditorBar
            frame={SAMPLE_FRAME}
            frameIndex={0}
            frameCount={5}
            imageModelOptions={IMAGE_MODELS}
            previousShotTail={PREV_TAIL}
            onPatchGeneratedPlan={() => {}}
            onPickAsset={() => {}}
            onUsePreviousTail={() => {}}
            onSwitchToGenerate={() => {}}
            onMoveLeft={() => {}}
            onMoveRight={() => {}}
            onDeleteFrame={() => {}}
            onGenerateImage={() => {}}
          />
        </MantineProvider>,
      )
    })
    const zhCount = container!.querySelector('[data-storyboard-frame-count="1"]')!
    expect(zhCount.textContent?.trim()).toBe(zhCopy('frames.countDowngraded', { sent: 2, total: 5 }))
    expect(zhCount.getAttribute('title')).toBe(zhCopy('frames.countDowngradedTooltip', { count: 5, max: 2, sent: 2 }))
    const zhPrev = container!.querySelector('[data-shot-frame-prev-tail="true"]')!
    expect(zhPrev.textContent?.trim()).toBe(zhCopy('frames.usePreviousTail'))
    expect(zhPrev.getAttribute('aria-description')).toBe(zhCopy('frames.usePreviousTailTooltip'))

    // 英文
    currentLocale = 'en'
    await act(async () => {
      root!.render(
        <MantineProvider>
          <ShotHeadingBar key="en-h" shot={fiveShot} display={display} />
          <ShotFrameEditorBar
            key="en-b"
            frame={SAMPLE_FRAME}
            frameIndex={0}
            frameCount={5}
            imageModelOptions={IMAGE_MODELS}
            previousShotTail={PREV_TAIL}
            onPatchGeneratedPlan={() => {}}
            onPickAsset={() => {}}
            onUsePreviousTail={() => {}}
            onSwitchToGenerate={() => {}}
            onMoveLeft={() => {}}
            onMoveRight={() => {}}
            onDeleteFrame={() => {}}
            onGenerateImage={() => {}}
          />
        </MantineProvider>,
      )
    })
    const enCount = container!.querySelector('[data-storyboard-frame-count="1"]')!
    expect(enCount.textContent?.trim()).toBe(enCopy('frames.countDowngraded', { sent: 2, total: 5 }))
    expect(enCount.getAttribute('title')).toBe(enCopy('frames.countDowngradedTooltip', { count: 5, max: 2, sent: 2 }))
    const enPrev = container!.querySelector('[data-shot-frame-prev-tail="true"]')!
    expect(enPrev.textContent?.trim()).toBe(enCopy('frames.usePreviousTail'))
    expect(enPrev.getAttribute('aria-description')).toBe(enCopy('frames.usePreviousTailTooltip'))
  })

  it('英文窄底栏永远不折行：放不下时选已有图与取上镜尾帧一起收成纯图标，悬停与读屏保留全名', async () => {
    currentLocale = 'en'
    // 窄底栏（1280 窗口开助手面板，行宽约 760px → 内容列约 458px）：不折行，且两颗按钮一起只留图标
    await act(async () => {
      root!.render(
        <MantineProvider>
          <StoryboardRowWidthContext.Provider value={760}>
            <ShotFrameEditorBar
              frame={SAMPLE_FRAME}
              frameIndex={0}
              frameCount={5}
              imageModelOptions={IMAGE_MODELS}
              previousShotTail={PREV_TAIL}
              onPatchGeneratedPlan={() => {}}
              onPickAsset={() => {}}
              onUsePreviousTail={() => {}}
              onSwitchToGenerate={() => {}}
              onMoveLeft={() => {}}
              onMoveRight={() => {}}
              onDeleteFrame={() => {}}
              onGenerateImage={() => {}}
            />
          </StoryboardRowWidthContext.Provider>
        </MantineProvider>,
      )
    })

    const bar = container!.querySelector<HTMLElement>('[data-shot-frame-composer-bar="true"]')!
    expect(bar.className).toContain('flex-nowrap')
    expect(bar.className).not.toContain('flex-wrap')

    const chooseBtn = container!.querySelector<HTMLElement>('[data-shot-frame-choose-image="true"]')!
    const prevBtn = container!.querySelector<HTMLElement>('[data-shot-frame-prev-tail="true"]')!
    expect(chooseBtn.hasAttribute('data-icon-only')).toBe(true)
    expect(prevBtn.hasAttribute('data-icon-only')).toBe(true)
    expect(chooseBtn.textContent?.trim()).toBe('')
    expect(prevBtn.textContent?.trim()).toBe('')
    expect(chooseBtn.getAttribute('aria-label')).toBe(enCopy('frames.chooseImage'))
    expect(chooseBtn.getAttribute('aria-description')).toBe(enCopy('frames.chooseImage'))
    expect(prevBtn.getAttribute('aria-label')).toBe(enCopy('frames.usePreviousTail'))
    expect(prevBtn.getAttribute('aria-description')).toBe(enCopy('frames.usePreviousTailTooltip'))

    // 宽底栏（行宽 1050px → 内容列约 748px）：两颗按钮一起展开显示完整文字
    await act(async () => {
      root!.render(
        <MantineProvider>
          <StoryboardRowWidthContext.Provider value={1050}>
            <ShotFrameEditorBar
              key="wide"
              frame={SAMPLE_FRAME}
              frameIndex={0}
              frameCount={5}
              imageModelOptions={IMAGE_MODELS}
              previousShotTail={PREV_TAIL}
              onPatchGeneratedPlan={() => {}}
              onPickAsset={() => {}}
              onUsePreviousTail={() => {}}
              onSwitchToGenerate={() => {}}
              onMoveLeft={() => {}}
              onMoveRight={() => {}}
              onDeleteFrame={() => {}}
              onGenerateImage={() => {}}
            />
          </StoryboardRowWidthContext.Provider>
        </MantineProvider>,
      )
    })
    const wideChoose = container!.querySelector<HTMLElement>('[data-shot-frame-choose-image="true"]')!
    const widePrev = container!.querySelector<HTMLElement>('[data-shot-frame-prev-tail="true"]')!
    expect(wideChoose.hasAttribute('data-icon-only')).toBe(false)
    expect(widePrev.hasAttribute('data-icon-only')).toBe(false)
    expect(wideChoose.textContent?.trim()).toBe(enCopy('frames.chooseImage'))
    expect(widePrev.textContent?.trim()).toBe(enCopy('frames.usePreviousTail'))
  })

  it.each([
    { name: '无后继', saved: { modelVendor: 'apimart', modelKey: 'imagen-4.0-apimart' }, blocked: true },
    { name: '后继未接入', saved: { modelVendor: 'apimart', modelKey: 'gemini-3.1-flash-image-preview' }, blocked: true },
    { name: '后继在当前清单', saved: { modelVendor: 'kie', modelKey: 'nano-banana' }, blocked: false },
    { name: '跟随可用默认', saved: {}, blocked: false },
  ])('单帧下架判据：$name', async ({ saved, blocked }) => {
    const onGenerateImage = vi.fn()
    const onPatchGeneratedPlan = vi.fn()
    await act(async () => {
      root!.render(
        <MantineProvider>
          <ShotFrameEditorBar
            frame={{ id: 'frame-1', source: { kind: 'generate', prompt: 'x', ...saved } }}
            frameIndex={0}
            frameCount={1}
            imageModelOptions={IMAGE_MODELS}
            defaultImageModel={{ modelVendor: 'kie', modelKey: 'nano-banana-2' }}
            onPatchGeneratedPlan={onPatchGeneratedPlan}
            onPickAsset={() => {}}
            onUsePreviousTail={() => {}}
            onSwitchToGenerate={() => {}}
            onMoveLeft={() => {}}
            onMoveRight={() => {}}
            onDeleteFrame={() => {}}
            onGenerateImage={onGenerateImage}
          />
        </MantineProvider>,
      )
    })
    const generate = container!.querySelector<HTMLButtonElement>('[data-shot-frame-generate="frame-1"]')!
    await act(async () => { generate.click() })
    expect(onGenerateImage).toHaveBeenCalledTimes(blocked ? 0 : 1)
    expect(generate.disabled).toBe(blocked)
    expect(onPatchGeneratedPlan).not.toHaveBeenCalled()
  })

  it('单帧底栏复用共享 ModelPicker：展示下架与暂停角标，并支持 +N 展开选到第四家供应商', async () => {
    currentLocale = 'zh-CN'
    const row = (vendorKey: string, modelKey: string, labelZh: string): ModelCatalogModelDto => ({
      vendorKey, modelKey, labelZh, kind: 'image', enabled: true, published: false, publishedModes: [],
      availability: { usable: false, reason: 'model_paused' }, createdAt: '2026-01-01', updatedAt: '2026-01-01',
    })
    seedModelCatalogForTests(
      { ok: true, counts: { vendors: 1, enabledVendors: 1, models: 1, enabledModels: 1, mappings: 0, enabledMappings: 0, enabledApiKeys: 1 }, byKind: [], issues: [] },
      [],
      [row('relay', 'paused-img', 'Stopped Paint')],
    )

    // 1. 已下架模型：与画布共用 useSavedModelChip + ModelPicker 锚点与展示名
    const retired = RETIRED_MODELS.find((item) => item.kind === 'image' && item.label)!
    await act(async () => {
      root!.render(
        <MantineProvider>
          <ShotFrameEditorBar
            key="retired"
            frame={{ id: 'f-retired', source: { kind: 'generate', prompt: 'x', modelKey: retired.modelKey, modelVendor: retired.vendorKey } }}
            frameIndex={0}
            frameCount={1}
            imageModelOptions={IMAGE_MODELS}
            onPatchGeneratedPlan={() => {}}
            onPickAsset={() => {}}
            onUsePreviousTail={() => {}}
            onSwitchToGenerate={() => {}}
            onMoveLeft={() => {}}
            onMoveRight={() => {}}
            onDeleteFrame={() => {}}
            onGenerateImage={() => {}}
          />
        </MantineProvider>,
      )
    })
    const retiredChip = container!.querySelector('[data-board="retired.node-model-chip"]')
    expect(retiredChip?.textContent).toContain(retired.label!)

    // 2. 已暂停模型：显示暂停锚点且禁用单帧生成钮
    await act(async () => {
      root!.render(
        <MantineProvider>
          <ShotFrameEditorBar
            key="paused"
            frame={{ id: 'f-paused', source: { kind: 'generate', prompt: 'x', modelKey: 'paused-img', modelVendor: 'relay' } }}
            frameIndex={0}
            frameCount={1}
            imageModelOptions={IMAGE_MODELS}
            onPatchGeneratedPlan={() => {}}
            onPickAsset={() => {}}
            onUsePreviousTail={() => {}}
            onSwitchToGenerate={() => {}}
            onMoveLeft={() => {}}
            onMoveRight={() => {}}
            onDeleteFrame={() => {}}
            onGenerateImage={() => {}}
          />
        </MantineProvider>,
      )
    })
    const pausedChip = container!.querySelector('[data-board="paused.model-chip"]')
    expect(pausedChip?.textContent).toContain('Stopped Paint')
    expect(container!.querySelector<HTMLButtonElement>('[data-shot-frame-generate="f-paused"]')?.disabled).toBe(true)

    // 3. 四家供应商：点开下拉 → 点「+1」展开第四家 → 选中第四家写回 modelVendor
    const fourVendors: ModelOption[] = ['v1', 'v2', 'v3', 'v4'].map((vendor) => ({
      value: 'nano-banana-2',
      label: 'Nano Banana 2',
      vendor,
      vendorName: `Vendor ${vendor}`,
      modelKey: 'nano-banana-2',
      kind: 'image',
      meta: { archetypeId: 'nano-banana-2' },
    }))
    const onPatch = vi.fn()
    Element.prototype.scrollIntoView ??= () => undefined
    await act(async () => {
      root!.render(
        <MantineProvider env="test">
          <ShotFrameEditorBar
            key="four-vendors"
            frame={{ id: 'f-vendors', source: { kind: 'generate', prompt: 'x', modelKey: 'nano-banana-2', modelVendor: 'v1' } }}
            frameIndex={0}
            frameCount={1}
            imageModelOptions={fourVendors}
            onPatchGeneratedPlan={onPatch}
            onPickAsset={() => {}}
            onUsePreviousTail={() => {}}
            onSwitchToGenerate={() => {}}
            onMoveLeft={() => {}}
            onMoveRight={() => {}}
            onDeleteFrame={() => {}}
            onGenerateImage={() => {}}
          />
        </MantineProvider>,
      )
    })
    const trigger = container!.querySelector<HTMLButtonElement>('[data-shot-frame-model-slot="true"] button[aria-haspopup="listbox"]')!
    await act(async () => { trigger.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })) })
    const btnByText = (text: string) => [...document.querySelectorAll('button')].find((el) => el.textContent?.trim() === text)
    expect(btnByText('Vendor v4')).toBeUndefined()
    expect(btnByText('+1')).toBeTruthy()
    await act(async () => { btnByText('+1')?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })) })
    expect(btnByText('Vendor v4')).toBeTruthy()
    await act(async () => { btnByText('Vendor v4')?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })) })
    expect(onPatch).toHaveBeenCalledWith(expect.objectContaining({ modelKey: 'nano-banana-2', modelVendor: 'v4' }))
  })

  it('型号是设置里的默认给的，悬停仍说「跟随默认」；卡上自己有型号就不说', async () => {
    const sentence = zhCopy('defaultModelNow', { name: 'Nano Banana 2' })
    const render = async (followsDefault: boolean) => {
      await act(async () => {
        root!.render(
          <MantineProvider env="test">
            <ShotFrameEditorBar
              key={String(followsDefault)}
              frame={SAMPLE_FRAME}
              frameIndex={0}
              frameCount={1}
              imageModelOptions={IMAGE_MODELS}
              defaultImageModel={{ modelKey: 'nano-banana-2', modelVendor: 'kie' }}
              effectiveChoice={{ modelKey: 'nano-banana-2', modelVendor: 'kie' }}
              followsDefault={followsDefault}
              onPatchGeneratedPlan={() => {}}
              onPickAsset={() => {}}
              onUsePreviousTail={() => {}}
              onSwitchToGenerate={() => {}}
              onMoveLeft={() => {}}
              onMoveRight={() => {}}
              onDeleteFrame={() => {}}
              onGenerateImage={() => {}}
            />
          </MantineProvider>,
        )
      })
      return container!.querySelector(`[data-shot-frame-model-slot="true"] [title="${sentence}"]`)
    }
    expect(await render(true)).not.toBeNull()
    expect(await render(false)).toBeNull()
  })
})
