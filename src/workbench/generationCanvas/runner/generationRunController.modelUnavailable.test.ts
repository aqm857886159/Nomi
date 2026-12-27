import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import i18n from '../../../i18n'
import { resetCatalogStoreForTests, seedModelCatalogForTests } from '../../../config/modelCatalogCache'
import type { ModelOption } from '../../../config/models'
import { createProjectSessionTestHarness, type ProjectSessionTestHarness } from '../../project/projectSessionTestHarness'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { useGenerationQueueStore } from './generationQueueStore'
import { runGenerationNode } from './generationRunController'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'

const health = {
  ok: true,
  counts: { vendors: 1, enabledVendors: 1, models: 1, enabledModels: 1, mappings: 0, enabledMappings: 0, enabledApiKeys: 1 },
  byKind: [],
  issues: [],
} as Parameters<typeof seedModelCatalogForTests>[0]

const option = (kind: 'image' | 'video', modelKey: string, vendor = 'other-relay'): ModelOption => ({
  value: modelKey, label: modelKey, vendor, modelKey, kind,
} as ModelOption)

describe('runGenerationNode：模型不在可用清单时报错指向模型而不是缺首帧', () => {
  let session: ProjectSessionTestHarness

  beforeEach(() => {
    resetCatalogStoreForTests()
    session = createProjectSessionTestHarness()
    useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [], edges: [], groups: [], selectedNodeIds: [] })
    useGenerationQueueStore.setState({ entries: [], batches: {} })
  })

  afterEach(async () => {
    resetCatalogStoreForTests()
    session.dispose()
    await i18n.changeLanguage('zh-CN')
  })

  it.each(['zh-CN', 'en'] as const)('%s：视频卡参考齐全但保存的模型不在可用清单 → 报 modelUnavailable，不报缺上游首帧', async (lng) => {
    await i18n.changeLanguage(lng)
    const target = await session.open('project-model-unavailable')
    const keyframe = {
      id: 'k1', kind: 'image', title: 'k1', position: { x: 0, y: 0 }, prompt: 'boat',
      result: { id: 'r1', type: 'image', url: 'nomi-local://asset/p/boat.png', createdAt: 1 },
    } as GenerationCanvasNode
    const videoShot = {
      id: 'v1', kind: 'video', title: 'v1', position: { x: 240, y: 0 }, prompt: 'rainy harbor',
      meta: {
        modelVendor: 'apimart',
        modelKey: 'doubao-seedance-2.0',
        archetype: { id: 'seedance-2-apimart', modeId: 'i2v' },
        firstFrameUrl: 'nomi-local://asset/p/boat.png',
      },
    } as GenerationCanvasNode
    useGenerationCanvasStore.getState().restoreSnapshot({
      nodes: [keyframe, videoShot],
      edges: [{ id: 'e1', source: 'k1', target: 'v1', mode: 'reference' } as never],
      groups: [],
      selectedNodeIds: ['v1'],
    })

    seedModelCatalogForTests(health, [
      { kind: 'video', requiredMode: 'image_to_video', options: [option('video', 'other-video-model')] },
    ])

    const expected = i18n.t('generationCommon.composer.modelUnavailable')
    const upstreamMsg = i18n.t('generationCommon.runner.videoNodeNeedsUpstream')
    expect(expected).not.toBe(upstreamMsg)
    await expect(runGenerationNode('v1', { target })).rejects.toThrow(expected)
  })

  it('图片卡参考齐全但模型不在可用清单 → 报 modelUnavailable（不是 unsupportedNodeKind）', async () => {
    const target = await session.open('project-image-model-unavailable')
    const imageShot = {
      id: 'i1', kind: 'image', title: 'i1', position: { x: 0, y: 0 }, prompt: 'poster',
      meta: {
        modelVendor: 'apimart',
        modelKey: 'gpt-image-2',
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

    seedModelCatalogForTests(health, [
      { kind: 'imageEdit', requiredMode: 'image_edit', options: [option('image', 'other-image-model')] },
    ])

    await expect(runGenerationNode('i1', { target })).rejects.toThrow(i18n.t('generationCommon.composer.modelUnavailable'))
  })

  it('正例：模型可用但仅图生视频模型确实缺参考 → 仍报 videoNodeNeedsUpstream', async () => {
    const target = await session.open('project-video-missing-ref')
    const videoShot = {
      id: 'v2', kind: 'video', title: 'v2', position: { x: 0, y: 0 }, prompt: 'wave',
      meta: {
        modelVendor: 'apimart',
        modelKey: 'runway-gen4-turbo',
        archetype: { id: 'runway-gen4-turbo', modeId: 'i2v' },
      },
    } as GenerationCanvasNode
    useGenerationCanvasStore.getState().restoreSnapshot({
      nodes: [videoShot],
      edges: [],
      groups: [],
      selectedNodeIds: ['v2'],
    })

    seedModelCatalogForTests(health, [
      { kind: 'video', requiredMode: 'image_to_video', options: [option('video', 'runway-gen4-turbo', 'apimart')] },
      { kind: 'video', requiredMode: 'text_to_video', options: [option('video', 'runway-gen4-turbo', 'apimart')] },
    ])

    await expect(runGenerationNode('v2', { target })).rejects.toThrow(i18n.t('generationCommon.runner.videoNodeNeedsUpstream'))
  })
})
