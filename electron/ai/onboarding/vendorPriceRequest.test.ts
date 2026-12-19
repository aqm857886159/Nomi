import { describe, expect, it } from 'vitest'
import { applyBuiltinSeeds } from '../../catalog/seedBuiltins'
import { classifyPriceKey, priceQueryFromFinalRequest, priceQueryFromRequest, renderFinalPriceRequest } from './vendorPriceRequest'
import { quoteFinalRequest, quoteReferenceSpec } from './vendorPricePreview'
import type { VendorPriceRequest } from '../../shared/contracts/vendorPricePreview'
import { sumPricesByUnit } from '../../shared/contracts/vendorPriceTotals'
import { createGenerationNode } from '../../../src/workbench/generationCanvas/model/graphOps'
import { priceRequest } from '../../../src/workbench/generationCanvas/spend/useNodePricePreview'

const seeded = () => applyBuiltinSeeds({ version: 3, vendors: [], models: [], mappings: [], apiKeysByVendor: {} }, '2026-11-08T00:00:00Z').state
const mini: VendorPriceRequest = {
  vendorKey: 'apimart',
  request: { kind: 'text_to_video', prompt: '', extras: {
    modelKey: 'doubao-seedance-2.0', archetype: { id: 'seedance-2-apimart', modeId: 't2v', variantId: 'mini' },
    archetypeInput: { resolution: '720p', duration: 5, generate_audio: false },
  } },
}
describe('public price preview uses the selected production mapping', () => {
  it('prices only the canonical Mini wire model and selected output parameters', () => {
    expect(priceQueryFromRequest(mini, seeded())).toMatchObject({ query: {
      modelId: 'seedance-2.0-mini', resolution: '720p', durationSec: 5, count: 1, referenceCount: 0,
    } })
  })
  it.each(['fast', 'quality'])('quotes Veo Ext %s at its fixed eight seconds, even with a stale duration', (variantId) => {
    const request: VendorPriceRequest = { vendorKey: 'apimart', request: { kind: 'text_to_video', prompt: 'sunrise',
      extras: { modelKey: 'veo3.1-fast', archetype: { id: 'veo-3.1', modeId: 't2v', variantId },
        archetypeInput: { resolution: '720p', duration: 4 } } } }
    expect(priceQueryFromRequest(request, seeded())).toMatchObject({ query: { modelId: `veo3.1-${variantId}`, durationSec: 8 } })
  })
  it('refuses other connections, custom transforms and disabled mappings; a mode with no mapping is not-listed', () => {
    expect(priceQueryFromRequest({ ...mini, vendorKey: 'kie' }, seeded())).toBeNull()
    const catalog = seeded()
    const mapping = catalog.mappings.find(m => m.vendorKey === mini.vendorKey && m.modelKey === mini.request.extras?.modelKey && m.taskKind === mini.request.kind)!
    mapping.create!.request_transform = 'custom-price-changing-operation'
    expect(priceQueryFromRequest(mini, catalog)).toBeNull()
    mapping.enabled = false
    expect(priceQueryFromRequest(mini, catalog)).toBeNull()
  })
})

it('projects the shipped GPT Image 2.6 Flare mapping for an explicit output size', () => {
  const catalog = seeded()
  const request: VendorPriceRequest = { vendorKey: 'apimart', request: {
    kind: 'text_to_image', prompt: 'A calico cat on a windowsill',
    extras: { modelKey: 'gpt-image-2.6-flare', archetype: { id: 'gpt-image-2.6-flare', modeId: 't2i' },
      archetypeInput: { size: '1:1', resolution: '1K', quality: 'medium', background: 'auto' } },
  } }
  expect(priceQueryFromRequest(request, catalog)).toMatchObject({ query: { kind: 'image', modelId: 'gpt-image-2.6-flare',
    size: '1:1', resolution: '1k', quality: 'medium', count: 1 } })
  const mapping = catalog.mappings.find(m => m.vendorKey === 'apimart' && m.modelKey === 'gpt-image-2.6-flare' && m.taskKind === 'text_to_image')!
  const body = mapping.create!.body as Record<string, unknown>
  // 会改价的键（background 非 auto）→ 读不成询价；带参考图 → 照样去问价目（价目主人判下限还是 input-media），不再在这里拦掉。
  mapping.create!.body = { ...body, background: 'transparent' }
  expect(priceQueryFromRequest(request, catalog)).toEqual({ reason: 'not-listed' })
  mapping.create!.body = { ...body, image_urls: ['reference.png'] }
  expect(priceQueryFromRequest(request, catalog)).toMatchObject({ query: { referenceCount: 1 } })
})

describe('Seedance 2.5 text-to-video shows a price (output_format / return_last_frame / nsfw_check do not change it)', () => {
  const seedance25: VendorPriceRequest = { vendorKey: 'apimart', request: { kind: 'text_to_video', prompt: '',
    extras: { modelKey: 'doubao-seedance-2.5', archetype: { id: 'seedance-2.5-apimart', modeId: 't2v' },
      archetypeInput: { resolution: '720p', duration: 5, generate_audio: true } } } }
  const create25 = (catalog: ReturnType<typeof seeded>) =>
    catalog.mappings.find(m => m.vendorKey === 'apimart' && m.modelKey === 'doubao-seedance-2.5' && m.taskKind === 'text_to_video')!.create!

  it('prices the body the catalog really renders for 2.5', () => {
    const catalog = seeded()
    // 前提：2.5 真的会把这三个键发给供应商（否则这条测试量不到目标）。
    expect(Object.keys(create25(catalog).body as object)).toEqual(expect.arrayContaining(['output_format', 'return_last_frame', 'nsfw_check']))
    expect(priceQueryFromRequest(seedance25, catalog)).toMatchObject({ query: {
      modelId: 'seedance-2.5', kind: 'video', resolution: '720p', durationSec: 5, hasAudio: true, count: 1, referenceCount: 0 } })
  })

  it('a 2.5 body that also carries reference images is still asked about — with the count, so the price owner decides lower-bound vs unknown', () => {
    const catalog = seeded()
    const create = create25(catalog)
    create.body = { ...(create.body as object), image_urls: ['reference.png'] }
    expect(priceQueryFromRequest(seedance25, catalog)).toMatchObject({ query: { modelId: 'seedance-2.5', referenceCount: 1, hasVideoInput: false } })
  })

  it('a 2.5 body that carries reference video is flagged as media input; one carrying a key nobody classified is not-listed', () => {
    const catalog = seeded()
    const create = create25(catalog)
    const body = { ...(create.body as object) }
    create.body = { ...body, reference_video_urls: ['clip.mp4'] }
    expect(priceQueryFromRequest(seedance25, catalog)).toMatchObject({ query: { hasVideoInput: true } })
    create.body = { ...body, zz_new_catalog_key: 'x' }
    expect(priceQueryFromRequest(seedance25, catalog)).toEqual({ reason: 'not-listed' })
  })
})

describe('image-to-video prices use the final image count and the selected input tier', () => {
  const catalog = seeded()
  const vendorKey = 'apimart'
  const frames = [{ url: 'a.png', role: 'first_frame' }, { url: 'b.png', role: 'last_frame' }]
  // 单独改变最终报文的一个键，避免同一方式默认带上的其他选项掩盖分类错误。
  const parse = (modelId: string, fields: Record<string, unknown>) => priceQueryFromFinalRequest({
    vendorKey, builtinVendor: vendorKey, kind: 'video', modelId,
    model: catalog.models.find(m => m.vendorKey === vendorKey && m.modelKey === modelId)!,
    request: { kind: 'image_to_video', prompt: 'Waves' },
    body: { model: modelId, duration: 5, ...fields },
  })
  const price = (modelId: string, fields: Record<string, unknown>) => {
    const result = parse(modelId, fields)
    if ('reason' in result) throw new Error(result.reason)
    return { query: result.query, quote: quoteReferenceSpec(result.query, catalog) }
  }

  it.each(['first_frame_image', 'last_frame_image'])('counts a nonempty %s as one still and rejects malformed frames', key => {
    for (const value of [undefined, null, '']) {
      expect(parse('magi-2', { [key]: value })).toMatchObject({ query: { referenceCount: 0, hasVideoInput: false } })
    }
    expect(parse('magi-2', { [key]: 'a.png' })).toMatchObject({ query: { referenceCount: 1, hasVideoInput: false } })
    for (const value of [false, 0, ['a.png'], { url: 'a.png' }]) {
      expect(parse('magi-2', { [key]: value })).toEqual({ reason: 'not-listed' })
    }
  })

  it('adds all supplied images and tracks audio and video independently of stills', () => {
    for (const value of [undefined, null, []]) {
      expect(parse('wan3.0-video', { image_with_roles: value })).toMatchObject({ query: { referenceCount: 0 } })
    }
    for (const value of ['', 'a.png', { url: 'a.png' }]) {
      expect(parse('wan3.0-video', { image_with_roles: value })).toEqual({ reason: 'not-listed' })
    }
    const stills = { first_frame_image: 'a.png', last_frame_image: 'b.png', image_urls: ['c.png'] }
    expect(parse('magi-2', stills)).toMatchObject({ query: { referenceCount: 3, hasVideoInput: false } })
    expect(parse('magi-2', { ...stills, audio_urls: ['sound.wav'] })).toMatchObject({ query: { referenceCount: 3, hasVideoInput: true } })
  })

  it('uses the same first frame for a reliable floor and an uncertain input tier', () => {
    const fields = { resolution: '720p', first_frame_image: 'a.png' }
    expect(price('kling-3.0-turbo', fields).quote).toMatchObject({ kind: 'lower-bound' })
    expect(price('kling-v4', fields).quote).toMatchObject({ kind: 'rough', basis: 'input-media-assumed' })
  })

  it('honors the published input tier even in isolation from the mode option', () => {
    const fields = { resolution: '720p', image_with_roles: frames }
    expect(price('happywan', fields).quote).toMatchObject({ kind: 'lower-bound' })
    expect(price('happywan-prime', fields).quote).toMatchObject({ kind: 'rough', basis: 'input-media-assumed' })
  })

  it.each(['wan3.0-video', 'wan3.0-video-prime'])('keeps %s frame pricing formal and video references outside the budget', modelKey => {
    const request = (modeId: string, archetypeInput: Record<string, unknown>): VendorPriceRequest => ({
      vendorKey, request: { kind: 'image_to_video', prompt: 'Waves', extras: { modelKey, modeId, archetypeInput } },
    })
    const stills = request('firstlast', { image_with_roles: frames })
    expect(renderFinalPriceRequest(stills, catalog)).toMatchObject({ body: { generation_type: 'frame', image_with_roles: frames } })
    const outcome = priceQueryFromRequest(stills, catalog)
    expect(outcome).toMatchObject({ query: { referenceCount: 2, hasVideoInput: false } })
    expect(outcome).not.toHaveProperty('query.assumedOptions')
    expect(quoteFinalRequest(stills, catalog)).toMatchObject({ kind: 'lower-bound' })
    const clip = request('ref', { video_urls: ['https://example.invalid/clip.mp4'] })
    expect(priceQueryFromRequest(clip, catalog)).toMatchObject({ query: { referenceCount: 0, hasVideoInput: true } })
    const preview = quoteFinalRequest(clip, catalog)
    expect(preview).toMatchObject({ kind: 'rough', basis: 'input-media-assumed' })
    expect(sumPricesByUnit([{ vendorKey, price: preview }])).toMatchObject({ subtotals: [], unknownCount: 1 })
  })

  it('keeps the verified reference mode formal and marks uncertain options as assumed', () => {
    const reference = { omni_reference_task_type: 'reference', image_urls: ['a.png'] }
    const verified = price('magi-2', reference)
    expect(verified.query).not.toHaveProperty('assumedOptions')
    expect(verified.quote).toMatchObject({ kind: 'lower-bound' })
    for (const result of [
      price('happywan', { generation_type: 'frame', image_with_roles: frames, resolution: '720p' }),
      price('kling-v4-flash', reference),
      price('kling-v4-flash', { audio_setting: 'origin', video_urls: ['clip.mp4'] }),
    ]) {
      expect(result.query.assumedOptions).toBe(true)
      expect(result.quote).toMatchObject({ kind: 'rough', basis: 'flag-assumed' })
    }
  })

  it('does not extend option estimates to moderation, unprojected drafts or unclassified keys', () => {
    for (const key of ['nsfw_check', 'draft', 'new_option']) {
      expect(parse('happywan', { generation_type: 'frame', [key]: true })).toEqual({ reason: 'not-listed' })
    }
  })
})

describe('image output format is ignored only for verified wire models', () => {
  // 2026-12-19 https://docs.apimart.ai/en/api-reference/images/seedream-5-0-pro/generation.md
  it('prices Seedream 5.0 Pro at its default 2K tier, but not when moderation is enabled', () => {
    const catalog = seeded()
    const request = (params: Record<string, unknown> = {}): VendorPriceRequest => ({
      vendorKey: 'apimart', request: { kind: 'text_to_image', prompt: 'x', extras: {
        modelKey: 'doubao-seedream-5-0-pro', archetype: { id: 'seedream-5-pro', modeId: 't2i' }, ...params,
      } },
    })
    expect(renderFinalPriceRequest(request(), catalog)).toMatchObject({
      body: { model: 'seedream-5-0-pro', resolution: '2K', output_format: 'jpeg', nsfw_check: false },
    })
    for (const payload of [request(), request({ output_format: 'png' })]) {
      expect(quoteFinalRequest(payload, catalog)).toMatchObject({ kind: 'estimate', unit: 'usd', usd: 0.072 })
    }
    expect(quoteFinalRequest(request({ nsfw_check: true }), catalog)).toMatchObject({ kind: 'unknown', reason: 'not-listed' })
  })

  it('does not widen the allowance to a model that carries the same keys without a checked billing page', () => {
    const catalog = seeded()
    const modelKey = 'seedream-5-5'
    expect(classifyPriceKey(modelKey, 'output_format')).toBe('unquotable')
    const mapping = catalog.mappings.find(m => m.vendorKey === 'apimart' && m.modelKey === modelKey && m.taskKind === 'text_to_image')!
    expect(Object.keys(mapping.create!.body as object)).toEqual(expect.arrayContaining(['output_format', 'nsfw_check']))
    const request: VendorPriceRequest = { vendorKey: 'apimart', request: { kind: 'text_to_image', prompt: 'x',
      extras: { modelKey, archetype: { id: 'seedream-5-5', modeId: 't2i' }, archetypeInput: { size: '1:1', resolution: '2K' } } } }
    expect(priceQueryFromRequest(request, catalog)).toMatchObject({ query: { assumedOptions: true } })
    expect(quoteFinalRequest(request, catalog)).toMatchObject({ kind: 'rough', basis: 'flag-assumed' })
  })
})

// 图层分离（设计卡 docs/plan/2026-11-26-layer-split.md ★9 第 8 条）：请求从渲染层发送键那一个取数口（priceRequest）来，
// 不手拼——节点 meta 怎么存、参考怎么解，和真发送同一条。
// 反例：把 priceQueryFromRequest 里「改图只有图层分离能算」那一行删掉 → 普通改图也去问价（第三条红）；
// 把层数上限的读法删掉 → 查询里没有 layerSplit（第一条红）。
describe('layer split asks for the reservation quote (layer cap + input image), nothing else in image edit does', () => {
  const layerNode = (meta: Record<string, unknown>) => {
    const node = createGenerationNode({ id: 'layer-node', kind: 'image', prompt: '' })
    node.meta = { modelVendor: 'apimart', vendor: 'apimart', referenceImageUrls: ['nomi-local://asset/source.png'], ...meta }
    return priceRequest(node, { nodes: [node], edges: [] })!
  }
  const seedream55 = { modelKey: 'seedream-5-5', archetype: { id: 'seedream-5-5', modeId: 'layers' } }

  it('defaults: 30 layers, auto tier, one input image', () => {
    const query = priceQueryFromRequest(layerNode(seedream55), seeded())
    expect(query).toMatchObject({ query: { kind: 'image', modelId: 'seedream-5-5', size: 'auto', count: 1, referenceCount: 1, layerSplit: { maxImages: 30 } } })
  })

  it('0 images yet (reference removed): still a layer-split query, so the greyed send key keeps its price', () => {
    const node = createGenerationNode({ id: 'layer-node', kind: 'image', prompt: '' })
    node.meta = { modelVendor: 'apimart', vendor: 'apimart', ...seedream55 }
    const query = priceQueryFromRequest(priceRequest(node, { nodes: [node], edges: [] })!, seeded())
    expect(query).toMatchObject({ query: { kind: 'image', modelId: 'seedream-5-5', referenceCount: 1, layerSplit: { maxImages: 30 } } })
  })

  it('reads the chosen layer cap and tier', () => {
    const query = priceQueryFromRequest(layerNode({ ...seedream55, layer_count: 8, layer_size: '1.5K' }), seeded())
    expect(query).toMatchObject({ query: { size: '1.5K', layerSplit: { maxImages: 8 } } })
  })

  it('a plain edit with an input image carries no layer cap, and 5.0 Pro layer split (no layer cap in the request): not-listed, never a made-up number', () => {
    expect(priceQueryFromRequest(layerNode({ ...seedream55, archetype: { id: 'seedream-5-5', modeId: 'edit' } }), seeded())).toEqual({ reason: 'not-listed' })
    const pro = layerNode({ modelKey: 'doubao-seedream-5-0-pro', archetype: { id: 'seedream-5-pro', modeId: 'layers' } })
    expect(pro.request.kind).toBe('image_edit')
    expect(priceQueryFromRequest(pro, seeded())).toEqual({ reason: 'not-listed' })
  })
})
