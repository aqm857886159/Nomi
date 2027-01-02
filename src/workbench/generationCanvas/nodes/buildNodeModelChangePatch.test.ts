import { describe, expect, it } from 'vitest'
import type { ModelOption } from '../../../config/models'
import { createGenerationNode } from '../model/graphOps'
import type { GenerationCanvasEdge, GenerationCanvasNode } from '../model/generationCanvasTypes'
import { EVERY_VARIANT, resolveModelArchetype } from '../../../../electron/shared/modelArchetypes'
import { ASPECT_EXPLICIT_META_KEY } from '../../../../electron/shared/canvas/aspectExplicit'
import { HAPPYHORSE_MODEL_SEED } from '../../../../electron/catalog/kieHappyhorse'
import { KLING_V4 } from '../../../../electron/catalog/apimartVideosKling'
import { taskTemplateParams } from '../../../../electron/catalog/taskParams'
import { toCatalogModelOptions } from '../../../config/modelOptionMappers'
import { buildModeSwitchMeta, buildNodeModelChangePatch } from './buildNodeModelChangePatch'
import { archetypeForNode } from '../agent/referenceEdgeCapability'
import { buildArchetypeInputParams, effectiveArchetypeMode } from './controls/archetypeMeta'
import { resolveGenerationReferences } from '../runner/generationReferenceResolver'
import { buildCatalogTaskRequest } from '../runner/catalogTaskActions'

/** 换完模型这次真按哪种方式发（方式按输入现算，换模型不替节点挑方式，2026-11-12）。 */
function sendModeAfter(node: GenerationCanvasNode, meta: Record<string, unknown>, nodes: GenerationCanvasNode[], edges: GenerationCanvasEdge[]) {
  const next = { ...node, meta }
  return effectiveArchetypeMode(archetypeForNode(next)!, next, { nodes: nodes.map((item) => (item.id === node.id ? next : item)), edges }).mode
}

function option(partial: Partial<ModelOption> & Pick<ModelOption, 'value' | 'label'>): ModelOption {
  return partial
}

describe('buildNodeModelChangePatch', () => {
  const catalogSeed = { kind: 'video' as const, enabled: true, published: true, availability: { usable: true as const }, createdAt: '', updatedAt: '' }
  const seededVideoOptions = toCatalogModelOptions([
    { ...catalogSeed, ...HAPPYHORSE_MODEL_SEED, vendorKey: 'kie', publishedModes: ['text_to_video'] },
    { ...catalogSeed, ...KLING_V4, vendorKey: 'apimart', publishedModes: KLING_V4.mappings.map(mapping => mapping.taskKind), meta: { archetypeId: KLING_V4.archetypeId } },
  ])

  it.each([5, 30])('可灵参考切编辑：旧的 %s 秒改为跟随原片，默认声音跟随目标方式', duration => {
    const source = { ...createGenerationNode({ id: 'clip', kind: 'asset' }), result: { id: 'clip-result', type: 'video' as const, url: 'https://example.com/video.mp4', createdAt: 1 } }
    const node = { ...createGenerationNode({ id: 'video', kind: 'video' }), prompt: '晨光', meta: {
      modelKey: KLING_V4.modelKey, modelVendor: 'apimart', archetype: { id: KLING_V4.archetypeId, modeId: 'reference', modeChosenBy: 'human' },
      duration, audio_setting: 'auto', resolution: '1080p', keep_me: 1,
    } }
    const graph = { nodes: [source, node], edges: [{ id: 'edge', source: source.id, target: node.id, mode: 'reference' as const }] }
    const kling = seededVideoOptions[1]!
    const mode = archetypeForNode(node)!
    const meta = buildModeSwitchMeta(node, mode, 'edit', graph, kling)
    expect(meta).not.toHaveProperty('duration')
    expect(meta).toMatchObject({ audio_setting: 'origin', resolution: '1080p', keep_me: 1 })
    const edited = { ...node, meta }
    const editGraph = { nodes: [source, edited], edges: graph.edges }
    expect(buildCatalogTaskRequest(edited, { references: resolveGenerationReferences(edited, editGraph) }).request.extras).not.toHaveProperty('duration')
    const sameMode = { ...edited, meta: { ...meta, duration: 14 } }
    expect(buildModeSwitchMeta(sameMode, mode, 'edit', { ...graph, nodes: [source, sameMode] }, kling).duration).toBe(14)
    const back = buildModeSwitchMeta(edited, mode, 'reference', editGraph, kling)
    expect(back.audio_setting).toBe('auto')
    const unrecorded = { ...node, meta: { ...node.meta, archetype: undefined } }
    const afterUnrecorded = buildModeSwitchMeta(unrecorded, mode, 'edit', { ...graph, nodes: [source, unrecorded] }, kling)
    expect(afterUnrecorded).not.toHaveProperty('duration')
    expect(afterUnrecorded.audio_setting).toBe('origin')
  })

  it('可灵编辑跟随源视频时旧目录的时长兼容键也不能重新变成发送时长', () => {
    const source = { ...createGenerationNode({ id: 'clip', kind: 'asset' }), result: { id: 'clip-result', type: 'video' as const, url: 'https://example.com/video.mp4', createdAt: 1 } }
    const node = { ...createGenerationNode({ id: 'video', kind: 'video' }), prompt: '晨光', meta: {
      modelKey: KLING_V4.modelKey, modelVendor: 'apimart', archetype: { id: KLING_V4.archetypeId, modeId: 'reference', modeChosenBy: 'human' },
      duration: 5, durationSeconds: 5, videoDuration: 9,
    } }
    const edges = [{ id: 'edge', source: source.id, target: node.id, mode: 'reference' as const }]
    const meta = buildModeSwitchMeta(node, archetypeForNode(node)!, 'edit', { nodes: [source, node], edges }, seededVideoOptions[1]!)
    const edited = { ...node, meta }
    const request = buildCatalogTaskRequest(edited, { references: resolveGenerationReferences(edited, { nodes: [source, edited], edges }) }).request
    expect(taskTemplateParams(request).duration).toBeUndefined()
    expect(meta).not.toHaveProperty('durationSeconds')
    expect(meta.videoDuration).toBe(9)
  })

  it.each(['gemini-nano-banana-3', 'gemini-nano-banana-3-ext'])('%s 放大方式的默认清晰度不盖住普通改图默认', modelKey => {
    const model = option({ value: modelKey, modelKey, label: modelKey, vendor: 'apimart' })
    const node = { ...createGenerationNode({ id: 'image', kind: 'image' }), meta: {
      modelKey, modelVendor: 'apimart', archetype: { id: modelKey, modeId: 'upscale', modeChosenBy: 'human' }, resolution: '2K', referenceImageUrls: ['https://example.com/image.png'],
    } }
    const archetype = archetypeForNode(node)!
    const meta = buildModeSwitchMeta(node, archetype, 'i2i', { nodes: [node], edges: [] }, model)
    expect(meta.resolution).toBe('1K')
  })

  it('视频编辑换到可灵 4.0，按仍生效的编辑方式铺参数，默认时长跟源视频', () => {
    const source: GenerationCanvasNode = {
      ...createGenerationNode({ id: 'source', kind: 'asset' }),
      result: { id: 'clip', type: 'video', url: 'https://example.com/source.mp4', createdAt: 1 },
    }
    const node: GenerationCanvasNode = {
      ...createGenerationNode({ id: 'edit', kind: 'video' }),
      meta: {
        modelKey: HAPPYHORSE_MODEL_SEED.modelKey, modelVendor: 'kie',
        archetype: { id: 'happyhorse', modeId: 'edit', modeChosenBy: 'human' },
        resolution: '1080p', seed: 100, audio_setting: 'auto', keep_me: 1,
        aspect_ratio: '9:16', [ASPECT_EXPLICIT_META_KEY]: true, referenceImageUrls: ['https://example.com/reference.png'],
      },
    }
    const edge: GenerationCanvasEdge = { id: 'video-edge', source: source.id, target: node.id, mode: 'reference' }
    const { meta } = buildNodeModelChangePatch({ node, nodes: [source, node], edges: [edge], modelOptions: seededVideoOptions, value: KLING_V4.modelKey, vendor: 'apimart' })
    const mode = sendModeAfter(node, meta, [source, node], [edge])
    expect(mode.id).toBe('edit')
    expect(meta).not.toHaveProperty('duration')
    expect(meta).not.toHaveProperty('aspect_ratio')
    expect(meta).not.toHaveProperty(ASPECT_EXPLICIT_META_KEY)
    expect(meta).not.toHaveProperty('seed')
    expect(meta).toMatchObject({ resolution: '720p', audio_setting: 'origin', nsfw_check: false, keep_me: 1, referenceImageUrls: ['https://example.com/reference.png'] })
    expect(buildArchetypeInputParams(meta, mode, { referenceVideos: [source.result!.url!] })).not.toHaveProperty('duration')
  })

  it('文生方式换模型也清理旧方式留下的隐藏参数，不给新模型其他方式留下旧值', () => {
    const node: GenerationCanvasNode = {
      ...createGenerationNode({ id: 'text', kind: 'video' }),
      meta: {
        modelKey: HAPPYHORSE_MODEL_SEED.modelKey, modelVendor: 'kie',
        archetype: { id: 'happyhorse', modeId: 't2v', modeChosenBy: 'human' },
        audio_setting: 'origin', seed: 100, duration: 9, keep_me: 1,
      },
    }
    const { meta } = buildNodeModelChangePatch({ node, nodes: [node], edges: [], modelOptions: seededVideoOptions, value: KLING_V4.modelKey, vendor: 'apimart' })
    expect(sendModeAfter(node, meta, [node], []).id).toBe('t2v')
    expect(meta).not.toHaveProperty('audio_setting')
    expect(meta).not.toHaveProperty('seed')
    expect(meta).toMatchObject({ duration: 5, resolution: '720p', nsfw_check: false, keep_me: 1 })
  })

  it('同型号换供应商也重铺参数，新旧目录都声明的可选字段先让位，公共字段保留', () => {
    const old = option({ value: 'same-model', vendor: 'a', label: 'A', meta: { parameterControls: [
      { key: 'old_only', label: 'Old only', type: 'text', options: [] },
    ] } })
    const next = option({ value: 'same-model', vendor: 'b', label: 'B', meta: { parameterControls: [
      { key: 'new_optional', label: 'New optional', type: 'text', options: [] },
      { key: 'quality', label: 'Quality', type: 'select', options: [{ value: 'high', label: 'High' }], defaultValue: 'high' },
    ] } })
    const node = { ...createGenerationNode({ id: 'same', kind: 'image' }), meta: {
      modelKey: old.value, modelVendor: old.vendor, old_only: 'old', new_optional: 'stale', keep_me: 1,
    } }
    const { meta } = buildNodeModelChangePatch({ node, nodes: [node], edges: [], modelOptions: [old, next], value: next.value, vendor: next.vendor })
    expect(meta).toMatchObject({ modelKey: next.value, modelVendor: next.vendor, quality: 'high', keep_me: 1 })
    expect(meta).not.toHaveProperty('old_only')
    expect(meta).not.toHaveProperty('new_optional')
  })

  it('reconciles stale parameters when selecting a model on a node without a previous archetype', () => {
    const node = { ...createGenerationNode({ id: 'video', kind: 'video' }), meta: { modelKey: 'custom-video', modelVendor: 'custom', size: '960P' } }
    const next = option({ value: 'agnes-video-2.5', modelKey: 'agnes-video-2.5', label: 'Agnes Video 2.5', vendor: 'agnes' })
    const patch = buildNodeModelChangePatch({ node, nodes: [node], edges: [], modelOptions: [next], value: next.value, vendor: next.vendor })
    expect(patch.meta).toMatchObject({ modelKey: next.modelKey, size: '720P', archetype: { id: next.modelKey, modeId: 'text' } })
  })
  it('projects ordered reference declarations with the selected model identity and replaces stale declarations', () => {
    const node = createGenerationNode({ id: 'video', kind: 'video' })
    const next = option({ value: 'three', vendor: 'custom', label: 'Three', meta: {
      parameters: ['a', 'b', 'c'].map((key) => ({ key, label: key, type: 'image-url' })),
    } })
    const patch = buildNodeModelChangePatch({ node, nodes: [node], edges: [], modelOptions: [next], value: 'three', vendor: 'custom' })
    expect(patch.meta.parameterReferenceSlots).toEqual({ modelKey: 'three', vendorKey: 'custom', slots: [
      { key: 'a', label: 'a', group: 'reference' }, { key: 'b', label: 'b', group: 'reference' }, { key: 'c', label: 'c', group: 'reference' },
    ] })
    const changed = buildNodeModelChangePatch({
      node: { ...node, meta: { ...patch.meta, a: 'https://old.test/a.png' } }, nodes: [node], edges: [],
      modelOptions: [next, option({ value: 'plain', label: 'Plain', vendor: 'custom' })], value: 'plain', vendor: 'custom',
    })
    expect(changed.meta.parameterReferenceSlots).toBeUndefined()
    expect(changed.meta.a).toBeUndefined()
  })

  it('removes previous controls and writes the complete next model address and defaults', () => {
    const current = option({
      value: 'old',
      label: 'Old',
      vendor: 'old-vendor',
      meta: {
        parameterControls: [
          { key: 'old_only', label: 'Old only', type: 'select', options: [{ value: 'x', label: 'x' }], defaultValue: 'x' },
        ],
      },
    })
    const next = option({
      value: 'next-value',
      modelKey: 'next-key',
      modelAlias: 'next-alias',
      label: 'Next model',
      vendor: 'next-vendor',
      meta: {
        parameterControls: [
          { key: 'quality', label: 'Quality', type: 'select', options: [{ value: 'high', label: 'High' }], defaultValue: 'high' },
        ],
      },
    })
    const node: GenerationCanvasNode = {
      ...createGenerationNode({ id: 'image', kind: 'image' }),
      meta: { modelKey: 'old', modelVendor: 'old-vendor', old_only: 'x', keep_me: 1 },
    }

    const patch = buildNodeModelChangePatch({
      node,
      nodes: [node],
      edges: [],
      modelOptions: [current, next],
      value: 'next-value',
      vendor: 'next-vendor',
    })

    expect(patch.meta).toMatchObject({
      keep_me: 1,
      quality: 'high',
      modelKey: 'next-key',
      modelAlias: 'next-alias',
      modelVendor: 'next-vendor',
      vendor: 'next-vendor',
      modelLabel: 'Next model',
      imageModel: 'next-value',
      imageModelVendor: 'next-vendor',
    })
    expect(patch.meta.old_only).toBeUndefined()

  })

  it('retains compatible defaults and resets incompatible values', () => {
    const current = option({ value: 'old', label: 'Old', vendor: 'v', meta: {
      parameterControls: [
        { key: 'quality', label: 'Quality', type: 'select', options: [{ value: 'high', label: 'High' }], defaultValue: 'high' },
        { key: 'ratio', label: 'Ratio', type: 'select', options: [{ value: 'wide', label: 'Wide' }], defaultValue: 'wide' },
      ],
    } })
    const next = option({ value: 'next', label: 'Next', vendor: 'v', meta: {
      parameterControls: [
        { key: 'quality', label: 'Quality', type: 'select', options: [{ value: 'standard', label: 'Standard' }], defaultValue: 'standard' },
        { key: 'ratio', label: 'Ratio', type: 'select', options: [{ value: 'wide', label: 'Wide' }], defaultValue: 'wide' },
      ],
    } })
    const node = { ...createGenerationNode({ id: 'image', kind: 'image' }), meta: { modelKey: 'old', modelVendor: 'v', quality: 'low', ratio: 'wide' } }
    const patch = buildNodeModelChangePatch({ node, nodes: [node], edges: [], modelOptions: [current, next], value: 'next', vendor: 'v' })
    expect(patch.meta).toMatchObject({ ratio: 'wide', quality: 'standard' })
  })

  it('uses the video product aspect default; the first-frame edge makes it send as the first-frame mode', () => {
    const source: GenerationCanvasNode = {
      ...createGenerationNode({ id: 'source', kind: 'image' }),
      result: { id: 'result', type: 'image', url: 'https://example.com/source.png', createdAt: 0 },
      meta: { aspect_ratio: '9:16', imageWidth: 720, imageHeight: 1280 },
    }
    const video: GenerationCanvasNode = createGenerationNode({ id: 'video', kind: 'video' })
    const edge: GenerationCanvasEdge = { id: 'edge', source: source.id, target: video.id, mode: 'first_frame' }
    const next = option({
      value: 'seedance-2',
      modelKey: 'seedance-2',
      label: 'Seedance 2',
      vendor: 'apimart',
      meta: {
        archetypeId: 'seedance-2',
        parameterControls: [
          {
            key: 'aspect_ratio',
            label: 'Aspect',
            type: 'select',
            options: [{ value: '16:9', label: '16:9' }, { value: '9:16', label: '9:16' }],
            defaultValue: '16:9',
          },
        ],
      },
    })

    const patch = buildNodeModelChangePatch({
      node: video,
      nodes: [source, video],
      edges: [edge],
      modelOptions: [next],
      value: next.value,
      vendor: next.vendor,
    })

    expect(patch.meta.aspect_ratio).toBe('9:16')
    expect(sendModeAfter(video, patch.meta, [source, video], [edge]).id).toBe('first')
  })

  describe('换模型时上传放进槽里的图跟着走（验收阻断 2）', () => {
    const seedance = option({ value: 'seedance-2', modelKey: 'seedance-2', vendor: 'apimart', label: 'Seedance 2.0' })
    const archetypeKeys = ['wan-2.7', 'veo-3.1', 'kling-3.0', 'grok-imagine-1.5-video', 'seedance-2-apimart']
    const targets = archetypeKeys
      .map((key) => ({ key, found: resolveModelArchetype({ modelKey: key, vendorKey: 'apimart', meta: {} } as never, { variant: EVERY_VARIANT }) }))
      .filter((row) => row.found)
    const swapTo = (key: string, meta: Record<string, unknown>) => {
      const node: GenerationCanvasNode = { ...createGenerationNode({ id: 'v', kind: 'video' }), meta: { modelKey: 'seedance-2', modelVendor: 'apimart', vendor: 'apimart', archetype: { id: 'seedance-2', modeId: meta.__mode ?? 'firstlast' }, ...meta } }
      const next = option({ value: key, modelKey: key, vendor: 'apimart', label: key })
      return buildNodeModelChangePatch({ node, nodes: [node], edges: [], modelOptions: [seedance, next], value: key, vendor: 'apimart' })
    }

    it.each(targets.map((row) => [row.key]))('上传的两张首尾帧换到 %s：节点不会掉成文生，图落在该方式的槽里', (key) => {
      const result = swapTo(key, { firstFrameUrl: 'a', lastFrameUrl: 'b' })
      const node = { ...createGenerationNode({ id: 'v', kind: 'video' }) }
      const mode = sendModeAfter(node, result.meta, [node], [])
      expect(mode.intent, `${key} 换完按 ${mode.id} 发`).not.toBe('text')
      const kinds = new Set(mode.slots.map((slot) => slot.kind))
      // 参考列表不动：旧的首 / 尾帧键落成规范的一份有序列表，首帧在前（一张不少、顺序不变）
      expect(result.meta.referenceImageUrls).toEqual(['a', 'b'])
      expect(result.meta.firstFrameUrl).toBeUndefined()
      expect(kinds.has('first_frame') || kinds.has('image_ref'), key).toBe(true)
    })

    it('时长选了「自动」（-1）换到没有自动档的模型（可灵 4.5 Preview）：-1 不跟过去', () => {
      const node: GenerationCanvasNode = { ...createGenerationNode({ id: 'v-auto', kind: 'video' }),
        meta: { modelKey: 'doubao-seedance-2.5', modelVendor: 'apimart', vendor: 'apimart', archetype: { id: 'seedance-2.5-apimart', modeId: 't2v' }, duration: -1 } }
      const from = option({ value: 'doubao-seedance-2.5', modelKey: 'doubao-seedance-2.5', vendor: 'apimart', label: 'Seedance 2.5' })
      const to = option({ value: 'kling-v4.5-preview', modelKey: 'kling-v4.5-preview', vendor: 'apimart', label: '可灵 4.5 Preview' })
      const patch = buildNodeModelChangePatch({ node, nodes: [node], edges: [], modelOptions: [from, to], value: 'kling-v4.5-preview', vendor: 'apimart' })
      expect(patch.meta.duration).not.toBe(-1)
    })

    it('新模型一个能收图的方式都没有：图留在参考列表里（不丢），不删', () => {
      const textOnly = resolveModelArchetype({ modelKey: 'minimax-h3-regeneration', vendorKey: 'apimart', meta: {} } as never, { variant: EVERY_VARIANT })
      if (!textOnly) return
      const result = swapTo('minimax-h3-regeneration', { firstFrameUrl: 'a', lastFrameUrl: 'b' })
      expect(result.meta.referenceImageUrls).toEqual(['a', 'b'])
    })

    it('从带视频编辑偏好的模型换到可灵 4.0 Flash：沿用编辑方式且不把比例硬铺成 16:9', () => {
      const sourceVideo: GenerationCanvasNode = {
        ...createGenerationNode({ id: 'src-vid', kind: 'asset' }),
        meta: { aspect_ratio: '1:1' },
        result: { id: 'src-vid-res', type: 'video', url: 'https://example.com/src.mp4', createdAt: 1 },
      }
      const node: GenerationCanvasNode = {
        ...createGenerationNode({ id: 'v-edit', kind: 'video' }),
        meta: {
          modelKey: 'doubao-seedance-2.5',
          modelVendor: 'apimart',
          vendor: 'apimart',
          archetype: { id: 'seedance-2.5-apimart', modeId: 'edit', modeChosenBy: 'human' },
        },
      }
      const edge: GenerationCanvasEdge = { id: 'e-v', source: sourceVideo.id, target: node.id, mode: 'reference' }
      const fromOption = option({ value: 'doubao-seedance-2.5', modelKey: 'doubao-seedance-2.5', vendor: 'apimart', label: 'Seedance 2.5' })
      const kling = option({
        value: 'kling-v4-flash', modelKey: 'kling-v4-flash', vendor: 'apimart', label: '可灵 4.0 Flash',
        meta: {
          parameterControls: [{
            key: 'aspect_ratio', label: '比例', type: 'select',
            options: ['16:9', '9:16', '1:1', '21:9'].map((v) => ({ value: v, label: v })),
            defaultValue: '16:9',
          }],
        },
      })
      const patch = buildNodeModelChangePatch({
        node, nodes: [sourceVideo, node], edges: [edge], modelOptions: [fromOption, kling], value: 'kling-v4-flash', vendor: 'apimart',
      })
      expect(sendModeAfter(node, patch.meta, [sourceVideo, node], [edge]).id).toBe('edit')
      expect(patch.meta.aspect_ratio).toBeUndefined()
    })
  })
})
