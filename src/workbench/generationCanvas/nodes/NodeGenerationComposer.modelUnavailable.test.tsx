// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '../../../i18n'
import { applyPushedCatalogSnapshot, resetCatalogStoreForTests, seedModelCatalogForTests } from '../../../config/modelCatalogCache'
import { hasUsableModelForGenerationNode } from '../adapters/modelOptionsAdapter'
import type { ModelOption } from '../../../config/models'
import type { ModelCatalogModelDto, ModelCatalogSnapshotDto } from '../../api/modelCatalogApi'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { composerWindow } from './composerBridgeTestUtils'

const mocks = vi.hoisted(() => ({
  startGenerationFromComposer: vi.fn(async () => undefined),
}))

vi.mock('../../common/useNomiRichTextEditor', () => ({ useNomiTiptapEditor: () => null }))
vi.mock('./composerRun', () => ({ startGenerationFromComposer: mocks.startGenerationFromComposer }))
vi.mock('./controls/useChannelCreateBody', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./controls/useChannelCreateBody')>()),
  useVendorMappingsReader: () => () => undefined,
}))
vi.mock('../../assets/AssetReference', () => ({ default: () => null }))
vi.mock('./NodeEffectRecommendations', () => ({ NodeEffectRecommendations: () => null }))

import NodeGenerationComposer from './NodeGenerationComposer'

const HEALTH = {
  ok: true,
  counts: { vendors: 2, enabledVendors: 1, models: 2, enabledModels: 1, mappings: 0, enabledMappings: 0, enabledApiKeys: 1 },
  byKind: [],
  issues: [],
} as Parameters<typeof seedModelCatalogForTests>[0]

const unavailableRow = (vendorKey: string, modelKey: string, labelZh: string, kind: 'image' | 'video'): ModelCatalogModelDto => ({
  vendorKey, modelKey, labelZh, kind, enabled: false, published: false, publishedModes: [],
  availability: { usable: false, reason: 'vendor_disabled' }, createdAt: '2026-01-01', updatedAt: '2026-01-01',
})

const usableOption = (kind: 'image' | 'video' | 'audio', modelKey: string, label: string, vendor = 'other-relay'): ModelOption => ({
  value: modelKey, label, vendor, vendorName: vendor === 'apimart' ? 'APIMart' : 'Other Relay', modelKey, kind,
} as ModelOption)

describe('NodeGenerationComposer：模型不在可用清单且参考齐全时，禁用原因报模型并指向模型钮', () => {
  let stage: HTMLDivElement
  let root: ReturnType<typeof createRoot>

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
    vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
    const bridge = composerWindow({}).desktopBridge
    Object.defineProperty(window, 'desktopBridge', { value: bridge, configurable: true, writable: true })
    mocks.startGenerationFromComposer.mockReset()
    resetCatalogStoreForTests()
    useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [], edges: [], groups: [], selectedNodeIds: [] })
    stage = document.body.appendChild(document.createElement('div'))
    root = createRoot(stage)
  })

  afterEach(async () => {
    await act(async () => root.unmount())
    stage.remove()
    resetCatalogStoreForTests()
    await i18n.changeLanguage('zh-CN')
    vi.unstubAllGlobals()
  })

  it.each(['zh-CN', 'en'] as const)('%s：旧稿即梦断连保留原名，同型号供应商须手动换，禁用发送键指向模型钮', async (lng) => {
    await i18n.changeLanguage(lng)
    const modelKey = 'dreamina-seedance-2.0'
    const originalLabel = 'Dreamina Seedance 2.0'
    const alternativeLabel = 'Seedance 2.0 (Relay)'
    const keyframe = {
      id: 'k1', kind: 'image', title: 'k1', position: { x: 0, y: 0 }, prompt: 'harbor',
      result: { id: 'r1', type: 'image', url: 'nomi-local://asset/p/harbor.png', createdAt: 1 },
    } as GenerationCanvasNode
    const videoShot = {
      id: 'v1', kind: 'video', title: 'v1', position: { x: 240, y: 0 }, prompt: 'waves rolling in',
      meta: {
        modelVendor: 'dreamina',
        modelKey,
        modelLabel: originalLabel,
        firstFrameUrl: 'nomi-local://asset/p/harbor.png',
      },
    } as GenerationCanvasNode

    useGenerationCanvasStore.getState().restoreSnapshot({
      nodes: [keyframe, videoShot],
      edges: [{ id: 'e1', source: 'k1', target: 'v1', mode: 'reference' } as never],
      groups: [],
      selectedNodeIds: ['v1'],
    })

    const dates = { createdAt: '2026-01-01', updatedAt: '2026-01-01' }
    const original: ModelCatalogModelDto = {
      ...dates, modelKey, vendorKey: 'dreamina', labelZh: originalLabel, kind: 'video',
      enabled: true, published: true, publishedModes: ['image_to_video', 'text_to_video'], availability: { usable: true },
    }
    const alternative = { ...original, vendorKey: 'apimart', labelZh: alternativeLabel }
    const connected: ModelCatalogSnapshotDto = {
      revision: 1,
      vendors: [
        { ...dates, key: 'dreamina', name: 'Dreamina', enabled: true, authType: 'none', hasApiKey: false },
        { ...dates, key: 'apimart', name: 'APIMart', enabled: true, authType: 'bearer', hasApiKey: true },
      ],
      models: [original, alternative], mappings: [], health: HEALTH,
    }
    expect(applyPushedCatalogSnapshot(connected)).toBe('applied')

    await act(async () => root.render(
      <MantineProvider env="test">
        <NodeGenerationComposer
          node={videoShot}
          visualSize={{ width: 340, height: 192 }}
          host="inline"
          onFeedback={vi.fn()}
        />
      </MantineProvider>,
    ))

    await act(async () => {
      expect(applyPushedCatalogSnapshot({
        ...connected,
        revision: 2,
        models: [{ ...original, availability: { usable: false, reason: 'connection_required' } }, alternative],
      } satisfies ModelCatalogSnapshotDto)).toBe('applied')
    })

    const expectedReason = i18n.t('generationCommon.composer.modelUnavailable')
    const sendButton = stage.querySelector<HTMLButtonElement>('button[data-composer-action="generate"]')
    const sendWrapper = sendButton?.parentElement as HTMLSpanElement | null
    const modelSegment = stage.querySelector<HTMLElement>('[data-bar-segment="model-params"]')
    const modelButton = modelSegment?.querySelector<HTMLButtonElement>('button')

    expect(sendButton).not.toBeNull()
    expect(sendButton!.disabled).toBe(true)
    expect(sendWrapper?.getAttribute('title')).toBe(expectedReason)
    expect(sendWrapper?.getAttribute('title')).not.toBe(i18n.t('generationCommon.composer.videoFirstFrameRequired'))
    expect(sendWrapper?.getAttribute('title')).not.toBe(i18n.t('generationCommon.composer.videoReferenceRequired'))
    expect(modelButton).not.toBeNull()
    expect(modelButton!.getAttribute('title')).toBe(expectedReason)
    expect(modelButton!.textContent).toContain(originalLabel)
    expect(useGenerationCanvasStore.getState().nodes.find(node => node.id === 'v1')?.meta).toMatchObject({ modelVendor: 'dreamina', modelKey })

    // 悬停禁用发送键 → 高亮左侧模型钮；移出取消高亮
    await act(async () => {
      sendWrapper!.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))
    })
    expect(modelSegment?.getAttribute('data-model-pointed')).toBe('true')
    expect(modelButton!.className).toContain('border-nomi-warning')

    await act(async () => {
      sendWrapper!.dispatchEvent(new MouseEvent('mouseout', { bubbles: true }))
    })
    expect(modelSegment?.getAttribute('data-model-pointed')).toBeNull()

    // 点击禁用发送键外层 → 不发起生成，焦点直接落到模型钮上
    await act(async () => {
      sendWrapper!.click()
    })
    expect(mocks.startGenerationFromComposer).not.toHaveBeenCalled()
    expect(document.activeElement).toBe(modelButton)
    expect(modelSegment?.getAttribute('data-model-pointed')).toBe('true')

    await act(async () => modelButton!.click())
    const modelRows = [...document.querySelectorAll<HTMLElement>('[data-nomi-select-dropdown] [role="option"]')]
    const savedRow = modelRows.find(option => option.textContent?.includes(originalLabel))
    const alternativeRow = modelRows.find(option => option.textContent?.includes(alternativeLabel))
    expect(savedRow?.hasAttribute('data-combobox-disabled')).toBe(true)
    expect(alternativeRow).toBeDefined()
    await act(async () => alternativeRow!.click())
    expect(useGenerationCanvasStore.getState().nodes.find(node => node.id === 'v1')?.meta).toMatchObject({ modelVendor: 'apimart', modelKey })
    expect(mocks.startGenerationFromComposer).not.toHaveBeenCalled()
  })

  it('图片卡参考齐全、保存的模型断连 → 发送键禁用原因为 modelUnavailable（不是缺参考图）', async () => {
    const imageShot = {
      id: 'i1', kind: 'image', title: 'i1', position: { x: 0, y: 0 }, prompt: 'poster',
      meta: {
        modelVendor: 'apimart',
        modelKey: 'gpt-image-2',
        modelLabel: 'GPT Image 2',
        archetype: { id: 'gpt-image-2', modeId: 'i2i' },
        referenceImageUrls: ['nomi-local://asset/p/ref.png'],
      },
    } as GenerationCanvasNode

    useGenerationCanvasStore.getState().restoreSnapshot({
      nodes: [imageShot],
      edges: [],
      groups: [],
      selectedNodeIds: ['i1'],
    })

    seedModelCatalogForTests(
      HEALTH,
      [{ kind: 'imageEdit', requiredMode: 'image_edit', options: [usableOption('image', 'seedream-5-5', 'Seedream 5.5')] }],
      [unavailableRow('apimart', 'gpt-image-2', 'GPT Image 2', 'image')],
    )

    await act(async () => root.render(
      <MantineProvider env="test">
        <NodeGenerationComposer
          node={imageShot}
          visualSize={{ width: 340, height: 192 }}
          host="inline"
          onFeedback={vi.fn()}
        />
      </MantineProvider>,
    ))

    const expectedReason = i18n.t('generationCommon.composer.modelUnavailable')
    const sendButton = stage.querySelector<HTMLButtonElement>('button[data-composer-action="generate"]')
    const sendWrapper = sendButton?.parentElement as HTMLSpanElement | null
    expect(sendButton?.disabled).toBe(true)
    expect(sendWrapper?.getAttribute('title')).toBe(expectedReason)
    expect(sendWrapper?.getAttribute('title')).not.toBe(i18n.t('generationCommon.composer.imageReferenceRequired'))
    expect(sendWrapper?.getAttribute('title')).not.toBe(i18n.t('generationCommon.composer.imageConnectionRequired'))
  })

  it('老项目已下线模型（nomi-audio）且原供应商已连接 → 不置灰发送键，交由执行侧落「已下线 / 换成后继」条', async () => {
    const retiredAudio = {
      id: 'a-retired', kind: 'audio', title: 'dub', position: { x: 0, y: 0 }, prompt: '海风轻拂',
      meta: { modelVendor: 'apimart', modelKey: 'nomi-audio' },
    } as GenerationCanvasNode

    useGenerationCanvasStore.getState().restoreSnapshot({
      nodes: [retiredAudio],
      edges: [],
      groups: [],
      selectedNodeIds: ['a-retired'],
    })

    seedModelCatalogForTests(
      HEALTH,
      [{ kind: 'audio', requiredMode: 'text_to_audio', options: [usableOption('audio', 'seed-audio-1.5', 'Seed Audio 1.5', 'apimart')] }],
    )

    await act(async () => root.render(
      <MantineProvider env="test">
        <NodeGenerationComposer
          node={retiredAudio}
          visualSize={{ width: 340, height: 80 }}
          host="inline"
          onFeedback={vi.fn()}
        />
      </MantineProvider>,
    ))

    const sendButton = stage.querySelector<HTMLButtonElement>('button[data-composer-action="generate"]')
    const sendWrapper = sendButton?.parentElement as HTMLSpanElement | null
    expect(sendButton).not.toBeNull()
    expect(sendButton!.disabled).toBe(false)
    expect(sendWrapper?.getAttribute('title')).not.toBe(i18n.t('generationCommon.composer.modelUnavailable'))
  })

  it('老项目已下线模型（nomi-audio）但原供应商断连（清单只有别家） → 仍置灰并报 modelUnavailable', async () => {
    const retiredAudio = {
      id: 'a-retired-disconnected', kind: 'audio', title: 'dub', position: { x: 0, y: 0 }, prompt: '海风轻拂',
      meta: { modelVendor: 'apimart', modelKey: 'nomi-audio' },
    } as GenerationCanvasNode

    useGenerationCanvasStore.getState().restoreSnapshot({
      nodes: [retiredAudio],
      edges: [],
      groups: [],
      selectedNodeIds: ['a-retired-disconnected'],
    })

    seedModelCatalogForTests(
      HEALTH,
      [{ kind: 'audio', requiredMode: 'text_to_audio', options: [usableOption('audio', 'other-tts', 'Other TTS', 'other-relay')] }],
    )

    await act(async () => root.render(
      <MantineProvider env="test">
        <NodeGenerationComposer
          node={retiredAudio}
          visualSize={{ width: 340, height: 80 }}
          host="inline"
          onFeedback={vi.fn()}
        />
      </MantineProvider>,
    ))

    const sendButton = stage.querySelector<HTMLButtonElement>('button[data-composer-action="generate"]')
    const sendWrapper = sendButton?.parentElement as HTMLSpanElement | null
    expect(sendButton?.disabled).toBe(true)
    expect(sendWrapper?.getAttribute('title')).toBe(i18n.t('generationCommon.composer.modelUnavailable'))
  })

  it('老项目已下线图片模型且有接替（gemini-2.5-flash-image-preview → gemini-nano-banana-2.1-ext）→ 不置灰发送键', async () => {
    const retiredImage = {
      id: 'i-retired-with-successor', kind: 'image', title: 'poster', position: { x: 0, y: 0 }, prompt: '雨夜霓虹街角',
      meta: { modelVendor: 'apimart', modelKey: 'gemini-2.5-flash-image-preview' },
    } as GenerationCanvasNode

    useGenerationCanvasStore.getState().restoreSnapshot({
      nodes: [retiredImage],
      edges: [],
      groups: [],
      selectedNodeIds: ['i-retired-with-successor'],
    })

    seedModelCatalogForTests(
      HEALTH,
      [{ kind: 'image', requiredMode: 'text_to_image', options: [usableOption('image', 'gemini-nano-banana-2.1-ext', 'Nano Banana 2.1 Ext', 'apimart')] }],
    )

    await act(async () => root.render(
      <MantineProvider env="test">
        <NodeGenerationComposer
          node={retiredImage}
          visualSize={{ width: 340, height: 192 }}
          host="inline"
          onFeedback={vi.fn()}
        />
      </MantineProvider>,
    ))

    const sendButton = stage.querySelector<HTMLButtonElement>('button[data-composer-action="generate"]')
    const sendWrapper = sendButton?.parentElement as HTMLSpanElement | null
    expect(sendButton).not.toBeNull()
    expect(sendButton!.disabled).toBe(false)
    expect(sendWrapper?.getAttribute('title')).not.toBe(i18n.t('generationCommon.composer.modelUnavailable'))
  })

  it.each([
    ['原模型改成文本', 'relay', true, true],
    ['凭据已移除', 'relay', false, false],
    ['同名但换了供应商', 'another', true, false],
  ] as const)('图片清单为空，%s：只让原连接进入类型诊断，不当作可计价模型', async (_label, key, hasApiKey, repairable) => {
    const node = {
      id: 'poster', kind: 'image', title: 'poster', position: { x: 0, y: 0 }, prompt: '海边灯塔',
      meta: { modelVendor: 'relay', modelKey: 'seedream-4-0' },
    } as GenerationCanvasNode
    useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [node], edges: [], groups: [], selectedNodeIds: [node.id] })
    const dates = { createdAt: '2026-01-01', updatedAt: '2026-01-01' }
    expect(applyPushedCatalogSnapshot({
      revision: 1,
      vendors: [{ ...dates, key, name: 'Relay', enabled: true, authType: 'bearer', hasApiKey }],
      models: [{
        ...dates, modelKey: 'seedream-4-0', vendorKey: key, labelZh: 'Seedream 4.0',
        kind: 'text', enabled: true, published: true, publishedModes: ['chat'],
        availability: hasApiKey ? { usable: true } : { usable: false, reason: 'credential_missing' },
      }],
      mappings: [],
      health: { ...HEALTH, byKind: [{ kind: 'image', enabledModels: 0, executableModels: 0 }] },
    } satisfies ModelCatalogSnapshotDto)).toBe('applied')
    await act(async () => root.render(
      <MantineProvider env="test">
        <NodeGenerationComposer node={node} visualSize={{ width: 340, height: 192 }} host="inline" onFeedback={vi.fn()} />
      </MantineProvider>,
    ))
    expect(hasUsableModelForGenerationNode(node)).toBe(false)
    expect(Boolean(stage.querySelector('button[data-composer-action="generate"]:enabled'))).toBe(repairable)
    expect(Boolean(stage.querySelector('[data-composer-connect]'))).toBe(!repairable)
    expect(mocks.startGenerationFromComposer).not.toHaveBeenCalled()
  })

  it('老项目已下线视频模型且有接替（doubao-seedance-2.0-fast → doubao-seedance-2.0）→ 不置灰发送键', async () => {
    const retiredVideo = {
      id: 'v-retired-with-successor', kind: 'video', title: 'shot', position: { x: 0, y: 0 }, prompt: '镜头缓推过雨夜巷口',
      meta: { modelVendor: 'apimart', modelKey: 'doubao-seedance-2.0-fast' },
    } as GenerationCanvasNode

    useGenerationCanvasStore.getState().restoreSnapshot({
      nodes: [retiredVideo],
      edges: [],
      groups: [],
      selectedNodeIds: ['v-retired-with-successor'],
    })

    seedModelCatalogForTests(
      HEALTH,
      [{ kind: 'video', requiredMode: 'text_to_video', options: [usableOption('video', 'doubao-seedance-2.0', 'Seedance 2.0', 'apimart')] }],
    )

    await act(async () => root.render(
      <MantineProvider env="test">
        <NodeGenerationComposer
          node={retiredVideo}
          visualSize={{ width: 340, height: 192 }}
          host="inline"
          onFeedback={vi.fn()}
        />
      </MantineProvider>,
    ))

    const sendButton = stage.querySelector<HTMLButtonElement>('button[data-composer-action="generate"]')
    const sendWrapper = sendButton?.parentElement as HTMLSpanElement | null
    expect(sendButton).not.toBeNull()
    expect(sendButton!.disabled).toBe(false)
    expect(sendWrapper?.getAttribute('title')).not.toBe(i18n.t('generationCommon.composer.modelUnavailable'))
  })

  it('老项目已下线但无接替（imagen-4.0-apimart，successor=null）→ 照 #2473 置灰并报 modelUnavailable', async () => {
    const retiredNoSuccessor = {
      id: 'i-retired-no-successor', kind: 'image', title: 'poster', position: { x: 0, y: 0 }, prompt: '海边灯塔',
      meta: { modelVendor: 'apimart', modelKey: 'imagen-4.0-apimart' },
    } as GenerationCanvasNode

    useGenerationCanvasStore.getState().restoreSnapshot({
      nodes: [retiredNoSuccessor],
      edges: [],
      groups: [],
      selectedNodeIds: ['i-retired-no-successor'],
    })

    seedModelCatalogForTests(
      HEALTH,
      [{ kind: 'image', requiredMode: 'text_to_image', options: [usableOption('image', 'gemini-nano-banana-2.1-ext', 'Nano Banana 2.1 Ext', 'apimart')] }],
    )

    await act(async () => root.render(
      <MantineProvider env="test">
        <NodeGenerationComposer
          node={retiredNoSuccessor}
          visualSize={{ width: 340, height: 192 }}
          host="inline"
          onFeedback={vi.fn()}
        />
      </MantineProvider>,
    ))

    const sendButton = stage.querySelector<HTMLButtonElement>('button[data-composer-action="generate"]')
    const sendWrapper = sendButton?.parentElement as HTMLSpanElement | null
    expect(sendButton?.disabled).toBe(true)
    expect(sendWrapper?.getAttribute('title')).toBe(i18n.t('generationCommon.composer.modelUnavailable'))
  })
})
