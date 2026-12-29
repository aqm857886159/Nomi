import { describe, expect, it } from 'vitest'
import { NEWAPI_IMAGE_CREATE_OP, NEWAPI_IMAGE_EDIT_OP, OPENAI_MULTIPART_IMAGE_EDIT_OP } from '../../../../../electron/catalog/newapiTransport'
import { readModeChannelBody, vendorMappingsReader } from './useChannelCreateBody'
import { optionValue } from './parameterControlModel'
import { nodeReferenceCapacity } from './nodeCrossFieldConstraints'
import { resolveRenderedControls } from '../nodeModelArchetype'
import { MINIMAX_H3_APIMART_ARCHETYPE } from '../../../../../electron/shared/videoCapabilities/minimaxH3Apimart'
import type { GenerationCanvasNode } from '../../model/generationCanvasTypes'
import type { ModelOption } from '../../../../config/models'

const base: GenerationCanvasNode = { id: 'target', kind: 'video', title: '', categoryId: 'shots', position: { x: 0, y: 0 } }
const refMode = MINIMAX_H3_APIMART_ARCHETYPE.modes.find(mode => mode.id === 'ref')!
const urls = (prefix: string, count: number) => Array.from({ length: count }, (_, index) => `https://example.com/${prefix}${index}`)

describe('renderer cross-field boundary', () => {
  it('projects Hailuo options from current metadata through production model resolution', () => {
    const option = { value: 'MiniMax-Hailuo-2.3', modelKey: 'MiniMax-Hailuo-2.3', vendor: 'apimart', label: 'Hailuo 2.3' } as ModelOption
    for (const variantId of ['standard', 'fast']) {
      const meta = { resolution: '1080p', duration: 10, archetype: { id: 'hailuo-2.3', modeId: 'i2v', variantId } }
      const duration = resolveRenderedControls(option, meta, false, true).find(control => control.key === 'duration')
      expect(duration?.options).toEqual([{ value: 6, label: '6' }])
    }
  })
  it('counts pending connected videos alongside uploaded images and audio', () => {
    const target = { ...base, meta: { modelKey: 'MiniMax-H3', vendor: 'apimart', archetype: { id: 'minimax-h3-apimart', modeId: 'ref' }, referenceImageUrls: urls('image', 8), referenceAudioUrls: urls('audio', 3) } }
    const source = { ...base, id: 'source' }
    const nodes = [target, source]
    expect(nodeReferenceCapacity(refMode, target, nodes, [])).toBe(1)
    expect(nodeReferenceCapacity(refMode, target, nodes, [{ id: 'pending-video', source: 'source', target: 'target', mode: 'reference' }])).toBe(0)
  })
})

describe('image ratio controls follow the selected create operation', () => {
  it.each(['nano-banana-2', 'nano-banana-2-lite', 'gemini_image3.1_flash'])('keeps native choices and narrows the same %s on an OpenAI-size route', modelKey => {
    const vendor = 'local-image'
    const model: ModelOption = { vendor, value: modelKey, modelKey, label: modelKey, kind: 'image' }
    const meta = { modelKey, modelVendor: vendor, aspect_ratio: '4:1' }
    const node: GenerationCanvasNode = { ...base, kind: 'image', meta }
    const graph = { nodes: [node], edges: [] }
    const images = { vendorKey: vendor, modelKey, taskKind: 'text_to_image', modeId: 't2i', enabled: true }
    const mapping = { ...images, create: NEWAPI_IMAGE_CREATE_OP }
    const direct = { ...images, create: { body: { size: '{{request.params.aspect_ratio}}' } } }
    const values = (list?: unknown[]) => {
      const channel = readModeChannelBody(vendor, modelKey, 'text_to_image', 't2i', vendorMappingsReader(list))
      return resolveRenderedControls(model, meta, true, false, { node, graph, channel })
        .find(control => control.key === 'aspect_ratio')?.options.map(optionValue)
    }
    const wide = modelKey === 'gemini_image3.1_flash' ? '1024:256' : '4:1'
    expect(values()).toContain(wide)
    expect(values([{ ...mapping, modelKey: undefined }, direct])).toContain(wide)
    expect(values([mapping])).not.toContain(wide)
    expect(values([mapping])).toContain(modelKey === 'gemini_image3.1_flash' ? '1024:1024' : '16:9')
    expect(values([direct])).toEqual(values())
    expect(meta.aspect_ratio).toBe('4:1')
  })

  it('only the operation using pixel conversion narrows the edit menu', () => {
    const mapping = { vendorKey: 'local-image', modelKey: 'nano-banana-2', taskKind: 'image_edit', modeId: 'edit', enabled: true }
    const allowed = (create: typeof NEWAPI_IMAGE_EDIT_OP) => readModeChannelBody(mapping.vendorKey,
      mapping.modelKey, mapping.taskKind, mapping.modeId, vendorMappingsReader([{ ...mapping, create }]))?.allowOption
    expect(allowed(OPENAI_MULTIPART_IMAGE_EDIT_OP)?.('aspect_ratio', '1:8')).toBe(false)
    expect(allowed(NEWAPI_IMAGE_EDIT_OP)).toBeUndefined()
  })
})
