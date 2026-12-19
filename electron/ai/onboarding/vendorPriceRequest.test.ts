import { describe, expect, it } from 'vitest'
import { applyBuiltinSeeds } from '../../catalog/seedBuiltins'
import { classifyPriceKey, priceQueryFromRequest, renderFinalPriceRequest } from './vendorPriceRequest'
import { quoteFinalRequest } from './vendorPricePreview'
import type { VendorPriceRequest } from '../../shared/contracts/vendorPricePreview'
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
    expect(priceQueryFromRequest(request, catalog)).toEqual({ reason: 'not-listed' })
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

describe('first / last frame image-to-video is priced at the standard rate where the billing page says so', () => {
  // kling-v4 计费：docs.apimart.ai/en/api-reference/videos/kling-v4/generation.md 2026-12-20 取 ——
  // 「Text-to-video, image-to-video … | Output seconds」「Other modes use the standard generation rate」：首帧 / 尾帧不换档、不另收。
  const frames = (modelKey: string, archetypeId: string, urls: string[], archetypeInput: Record<string, unknown>) => {
    const node = createGenerationNode({ id: `${modelKey}-frames`, kind: 'video', prompt: 'go' })
    node.meta = { modelVendor: 'apimart', vendor: 'apimart', modelKey, referenceImageUrls: urls,
      archetype: { id: archetypeId, modeId: 'i2v' }, ...archetypeInput }
    return priceRequest(node, { nodes: [node], edges: [] })!
  }

  it.each([
    [['nomi-local://asset/first.png'], ['first_frame_image']],
    [['nomi-local://asset/first.png', 'nomi-local://asset/last.png'], ['first_frame_image', 'last_frame_image']],
  ])('kling-v4 with %j frames: estimate, not 估不出 (old code: not-listed)', (urls, keys) => {
    const catalog = seeded()
    const payload = frames('kling-v4', 'kling-v4', urls, { resolution: '720p', duration: 5 })
    expect(payload.request.kind).toBe('image_to_video')
    // 前提：渲染出的发送体真带首帧 / 尾帧键（否则量不到目标）。
    const final = renderFinalPriceRequest(payload, catalog)
    expect(final).toHaveProperty('body.model', 'kling-v4')
    for (const key of keys) expect(final).toHaveProperty(`body.${key}`)
    expect(quoteFinalRequest(payload, catalog)).toMatchObject({ kind: 'estimate', origin: 'snapshot', unit: 'usd', usd: expect.closeTo(0.7, 6) })
  })
})

describe('Kling 4.5 Preview and Seedance 2.6: every default request of every mode asks the price list', () => {
  const node = (modelKey: string, archetypeId: string, modeId: string, archetypeInput: Record<string, unknown>, urls: string[] = []) => {
    const n = createGenerationNode({ id: `${modelKey}-${modeId}`, kind: 'video', prompt: 'go' })
    n.meta = { modelVendor: 'apimart', vendor: 'apimart', modelKey, referenceImageUrls: urls, archetype: { id: archetypeId, modeId }, ...archetypeInput }
    return priceRequest(n, { nodes: [n], edges: [] })!
  }

  it('Kling 4.5 Preview: text and first / first+last frame all quote 秒数 × 档位单价 (文生图生同价)', () => {
    const catalog = seeded()
    const t2v = node('kling-v4.5-preview', 'kling-v4.5-preview', 't2v', { resolution: '1080p', duration: 5, aspect_ratio: '16:9', nsfw_check: false })
    expect(renderFinalPriceRequest(t2v, catalog)).toMatchObject({ body: { model: 'kling-v4.5-preview', aspect_ratio: '16:9', nsfw_check: false } })
    expect(quoteFinalRequest(t2v, catalog)).toMatchObject({ kind: 'estimate', usd: expect.closeTo(0.992648, 6) })
    for (const urls of [['nomi-local://asset/a.png'], ['nomi-local://asset/a.png', 'nomi-local://asset/b.png']]) {
      const i2v = node('kling-v4.5-preview', 'kling-v4.5-preview', 'i2v', { resolution: '480p', duration: 45, nsfw_check: false }, urls)
      const final = renderFinalPriceRequest(i2v, catalog)
      expect(final).toHaveProperty('body.first_frame_image')
      expect(final).not.toHaveProperty('body.aspect_ratio')
      expect(quoteFinalRequest(i2v, catalog)).toMatchObject({ kind: 'estimate', usd: expect.closeTo(0.0529416 * 45, 6) })
    }
    // 提交前内容审核打开：文档没写审核费，照旧口径不报价。
    const moderated = node('kling-v4.5-preview', 'kling-v4.5-preview', 't2v', { resolution: '1080p', duration: 5, nsfw_check: true })
    expect(quoteFinalRequest(moderated, catalog)).toMatchObject({ kind: 'unknown', reason: 'not-listed' })
  })

  it('Seedance 2.6: text / first / first+last quote the per-second reservation; images floor, video input and web search unknown', () => {
    const catalog = seeded()
    const base = { resolution: '720p', duration: 5, generate_audio: true, return_last_frame: false, watermark: false, output_format: 'mp4', nsfw_check: false, web_search: false }
    const t2v = node('seedance-2-6', 'seedance-2-6-apimart', 't2v', { ...base, size: 'adaptive' })
    // 前提：发送体就是线上名，且 web_search / output_format / return_last_frame 真的发出去了。
    expect(renderFinalPriceRequest(t2v, catalog)).toMatchObject({ body: { model: 'seedance-2-6', web_search: false, output_format: 'mp4', return_last_frame: false } })
    expect(quoteFinalRequest(t2v, catalog)).toMatchObject({ kind: 'estimate', usd: expect.closeTo(1.2636, 6) })
    expect(quoteFinalRequest(node('seedance-2-6', 'seedance-2-6-apimart', 't2v', { ...base, resolution: '4k', duration: 10 }), catalog))
      .toMatchObject({ kind: 'estimate', usd: expect.closeTo(10.1088, 6) })
    for (const [modeId, urls] of [['first', ['nomi-local://asset/a.png']], ['firstlast', ['nomi-local://asset/a.png', 'nomi-local://asset/b.png']]] as const) {
      const framed = node('seedance-2-6', 'seedance-2-6-apimart', modeId, { ...base, resolution: '1080p' }, [...urls])
      expect(renderFinalPriceRequest(framed, catalog)).toHaveProperty('body.image_with_roles')
      expect(quoteFinalRequest(framed, catalog)).toMatchObject({ kind: 'estimate', usd: expect.closeTo(3.1104, 6) })
    }
    expect(quoteFinalRequest(node('seedance-2-6', 'seedance-2-6-apimart', 'omni', base, ['nomi-local://asset/a.png']), catalog))
      .toMatchObject({ kind: 'lower-bound', usd: expect.closeTo(1.2636, 6) })
    expect(quoteFinalRequest(node('seedance-2-6', 'seedance-2-6-apimart', 't2v', { ...base, web_search: true }), catalog))
      .toMatchObject({ kind: 'unknown', reason: 'not-listed' })
  })
})
