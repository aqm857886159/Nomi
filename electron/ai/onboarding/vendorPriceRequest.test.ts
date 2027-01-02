import { describe, expect, it } from 'vitest'
import { buildProfileHttpRequest, validateProfileRequestBeforeSpend } from '../../catalog/profileHttpRequest'
import { modelHasPublishedExecution } from '../../shared/modelPublication'
import { applyBuiltinSeeds } from '../../catalog/seedBuiltins'
import { OPENAI_MULTIPART_IMAGE_EDIT_OP } from '../../catalog/newapiTransport'
import { classifyPriceKey, priceQueryFromFinalRequest, priceQueryFromRequest, renderFinalPriceRequest, selectPriceRequest } from './vendorPriceRequest'
import { quoteFinalRequest, quoteReferenceSpec, resolveCatalogShotPrice } from './vendorPricePreview'
import { parsePriceSnapshot } from '../../catalog/priceSnapshotShape'
import priceSnapshotJson from '../../catalog/priceSnapshot.json'
import type { VendorPriceRequest } from '../../shared/contracts/vendorPricePreview'
import { sumPricesByUnit } from '../../shared/contracts/vendorPriceTotals'
import { createGenerationNode } from '../../../src/workbench/generationCanvas/model/graphOps'
import { priceCandidateOf, priceRequest } from '../../../src/workbench/generationCanvas/spend/useNodePricePreview'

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

  it('uses the same first frame for a reliable floor and verified free-frame estimate', () => {
    const fields = { resolution: '720p', first_frame_image: 'a.png' }
    expect(price('kling-3.0-turbo', fields).quote).toMatchObject({ kind: 'lower-bound' })
    expect(price('kling-v4', fields).quote).toMatchObject({ kind: 'estimate' })
  })

  it('honors the published input tier even in isolation from the mode option', () => {
    const fields = { resolution: '720p', image_with_roles: frames }
    expect(price('happywan', fields).quote).toMatchObject({ kind: 'lower-bound' })
    // 2026-12-25 核对 APIMart 价目：happywan-prime 新增 billing_tiers（4K-HDR / 4K-HDR-input），归一为分档参考价。
    expect(price('happywan-prime', fields).quote).toMatchObject({ kind: 'rough', basis: 'official-tier' })
  })

  it('happywan-prime defaults omitted resolution to 1080p, prices 4K HDR via quoteFinalRequest, and rejects invalid HDR combos', () => {
    const omitted = quoteFinalRequest({ vendorKey, request: { kind: 'text_to_video', prompt: 'Waves', extras: { modelKey: 'happywan-prime', duration: 5 } } }, catalog)
    expect(omitted && omitted.kind !== 'unknown' && omitted.kind !== 'local' ? omitted.usd : 0).toBeCloseTo(1.285716, 6)
    const hdr = quoteFinalRequest({ vendorKey, request: { kind: 'text_to_video', prompt: 'Waves', extras: { modelKey: 'happywan-prime', duration: 5, resolution: '4K', dynamic_range: 'hdr' } } }, catalog)
    expect(hdr && hdr.kind !== 'unknown' && hdr.kind !== 'local' ? hdr.usd : 0).toBeCloseTo(2.794116, 6)
    const sdr = quoteFinalRequest({ vendorKey, request: { kind: 'text_to_video', prompt: 'Waves', extras: { modelKey: 'happywan-prime', duration: 5, resolution: '4K', dynamic_range: 'sdr' } } }, catalog)
    expect(sdr && sdr.kind !== 'unknown' && sdr.kind !== 'local' ? sdr.usd : 0).toBeCloseTo(2.426472, 6)
    // 非法的 720P + HDR（包括标准 happywan）以及省略 resolution 配 mode="4K" + HDR 必须拒绝为 not-listed（含顶层与 archetypeInput 两条入口）。
    const apimartSnapshot = parsePriceSnapshot(priceSnapshotJson).vendors.apimart!
    expect(priceQueryFromFinalRequest({ vendorKey, modelId: 'happywan', kind: 'video', body: { model: 'happywan', duration: 5, resolution: '720P', dynamic_range: 'hdr' } }, apimartSnapshot)).toEqual({ reason: 'not-listed' })
    expect(priceQueryFromFinalRequest({ vendorKey, modelId: 'happywan-prime', kind: 'video', body: { model: 'happywan-prime', duration: 5, resolution: '720P', dynamic_range: 'hdr' } }, apimartSnapshot)).toEqual({ reason: 'not-listed' })
    expect(priceQueryFromFinalRequest({ vendorKey, modelId: 'happywan-prime', kind: 'video', body: { model: 'happywan-prime', duration: 5, dynamic_range: 'hdr' } }, apimartSnapshot)).toEqual({ reason: 'not-listed' })
    expect(priceQueryFromFinalRequest({ vendorKey, modelId: 'happywan-prime', kind: 'video', body: { model: 'happywan-prime', duration: 5, mode: '4K', dynamic_range: 'hdr' } }, apimartSnapshot)).toEqual({ reason: 'not-listed' })
    // 通过 quoteFinalRequest 直接核对（阻止模板省略或粗估兜底返回错误金额）。
    for (const [modelKey, params] of [
      ['happywan', { duration: 5, resolution: '720P', dynamic_range: 'hdr' }],
      ['happywan', { duration: 5, archetypeInput: { resolution: '720P', dynamic_range: 'hdr' } }],
      ['happywan-prime', { duration: 5, resolution: '720P', dynamic_range: 'hdr' }],
      ['happywan-prime', { duration: 5, archetypeInput: { resolution: '720P', dynamic_range: 'hdr' } }],
      ['happywan-prime', { duration: 5, dynamic_range: 'hdr' }],
      ['happywan-prime', { duration: 5, archetypeInput: { dynamic_range: 'hdr' } }],
      ['happywan-prime', { duration: 5, mode: '4K', dynamic_range: 'hdr' }],
    ] as const) {
      expect(quoteFinalRequest({ vendorKey, request: { kind: 'text_to_video', prompt: 'Waves', extras: { modelKey, ...params } } }, catalog))
        .toMatchObject({ kind: 'unknown', reason: 'not-listed' })
    }
    const hdrNested = quoteFinalRequest({ vendorKey, request: { kind: 'text_to_video', prompt: 'Waves', extras: { modelKey: 'happywan-prime', duration: 5, archetypeInput: { resolution: '4K', dynamic_range: 'hdr' } } } }, catalog)
    expect(hdrNested && hdrNested.kind !== 'unknown' && hdrNested.kind !== 'local' ? hdrNested.usd : 0).toBeCloseTo(2.794116, 6)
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
    expect(verified.quote).toMatchObject({ kind: 'estimate', usd: 0.4 })
    for (const result of [
      price('happywan', { generation_type: 'frame', image_with_roles: frames, resolution: '720p' }),
      price('happywan', { ...reference, resolution: '720p' }),
      price('happywan', { audio_setting: 'origin', video_urls: ['clip.mp4'], resolution: '720p' }),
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

it.each([1, 2, 4])('prices every Wan image in one canvas request (n=%i)', (n) => {
  const node = createGenerationNode({ id: 'paid-images', kind: 'image', prompt: 'landscape' })
  node.meta = { modelVendor: 'apimart', modelKey: 'wan2.7-image', n }
  const payload = priceRequest(node, { nodes: [node], edges: [] })!
  expect(priceQueryFromRequest(payload, seeded())).toMatchObject({ query: { count: n } })
  expect(quoteFinalRequest(payload, seeded())).toMatchObject({ kind: 'estimate', usd: expect.closeTo(0.0216 * n, 8) })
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

  it('uses the verified output tier for Seedream 5.5 without ignoring format for unrelated models', () => {
    const catalog = seeded()
    const modelKey = 'seedream-5-5'
    expect(classifyPriceKey(modelKey, 'output_format')).toBe('ignored')
    expect(classifyPriceKey('gemini-nano-banana-3', 'output_format')).toBe('unquotable')
    const mapping = catalog.mappings.find(m => m.vendorKey === 'apimart' && m.modelKey === modelKey && m.taskKind === 'text_to_image')!
    expect(Object.keys(mapping.create!.body as object)).toEqual(expect.arrayContaining(['output_format', 'nsfw_check']))
    const request: VendorPriceRequest = { vendorKey: 'apimart', request: { kind: 'text_to_image', prompt: 'x',
      extras: { modelKey, archetype: { id: 'seedream-5-5', modeId: 't2i' }, archetypeInput: { size: '1:1', resolution: '2K' } } } }
    expect(priceQueryFromRequest(request, catalog)).not.toHaveProperty('query.assumedOptions')
    expect(quoteFinalRequest(request, catalog)).toMatchObject({ kind: 'estimate', usd: 0.028 })
  })

  it('prices Seedream 5.5 from exact pixels without putting the 4K tier on the wire', () => {
    const catalog = seeded()
    const modelKey = 'seedream-5-5'
    const payload: VendorPriceRequest = { vendorKey: 'apimart', request: { kind: 'text_to_image', prompt: 'x',
      extras: { modelKey, archetype: { id: modelKey, modeId: 't2i' }, archetypeInput: { size: '4:3', resolution: '4K' } } } }
    const final = renderFinalPriceRequest(payload, catalog)
    expect(final).toHaveProperty('body.size', '3264x2448')
    expect(final).not.toHaveProperty('body.resolution')
    expect(priceQueryFromRequest(payload, catalog)).toMatchObject({ query: { size: '3264x2448', resolution: '4K', referenceCount: 0 } })
    expect(quoteFinalRequest(payload, catalog)).toMatchObject({ kind: 'estimate', usd: 0.0632 })

    // 旧连接还在直传 size 和 resolution 时，不得封存会发出 4K 字面值的报文。
    const mapping = catalog.mappings.find(m => m.vendorKey === 'apimart' && m.modelKey === modelKey && m.taskKind === 'text_to_image')!
    mapping.create = { ...mapping.create!, paramMap: undefined }
    expect(renderFinalPriceRequest(payload, catalog)).toEqual({ reason: 'auto-param' })
  })

  it.each([
    { problem: 'lost tier', fields: { size: '{{request.params.size}}' } },
    { problem: 'wrong aspect', fields: { size: '2448x3264' } },
    { problem: 'conflicting tier', fields: { size: '3264x2448', resolution: '2K' } },
  ])('rejects an independent Seedream 5.5 template before pricing and spend ($problem)', async ({ fields }) => {
    const state = seeded()
    const vendorKey = 'apimart--studio'
    const modelKey = 'seedream-5-5'
    const vendor = state.vendors.find(v => v.key === 'apimart')!
    const model = state.models.find(m => m.vendorKey === vendor.key && m.modelKey === modelKey)!
    const mapping = state.mappings.find(m => m.vendorKey === vendor.key && m.modelKey === modelKey && m.taskKind === 'text_to_image')!
    const body = { model: '{{model.modelKey}}', prompt: '{{request.prompt}}', ...fields }
    const create = { ...mapping.create, paramMap: undefined, body }
    state.vendors.push({ ...vendor, key: vendorKey })
    state.models.push({ ...model, vendorKey })
    state.mappings.push({ ...mapping, vendorKey, id: 'studio-t2i', create })
    const catalog = applyBuiltinSeeds(state, '2026-12-27T00:00:00Z').state
    const payload: VendorPriceRequest = { vendorKey, request: { kind: 'text_to_image', prompt: 'x',
      extras: { modelKey, size: '1:1', resolution: '2K', archetype: { id: modelKey, modeId: 't2i' },
        archetypeInput: { size: '4:3', resolution: '4K' } } } }
    const selected = selectPriceRequest(payload, catalog)!
    expect(selected.filled).toBe(true)
    expect(modelHasPublishedExecution(selected.model, catalog)).toBe(true)
    expect(selected.operation.body).toEqual(body)
    expect(selected.operation.request_transform).toBeUndefined()
    expect(renderFinalPriceRequest(payload, catalog)).toEqual({ reason: 'auto-param' })
    expect(quoteFinalRequest(payload, catalog)).toMatchObject({ kind: 'unknown', reason: 'auto-param' })
    await expect(validateProfileRequestBeforeSpend({ ...selected, apiKey: '' })).rejects.toThrow()

    const repaired = catalog.mappings.find(m => m.id === 'studio-t2i')!
    repaired.create = mapping.create
    expect(quoteFinalRequest(payload, catalog)).toMatchObject({ kind: 'estimate', usd: 0.0632 })
    await expect(validateProfileRequestBeforeSpend({ ...selected, operation: repaired.create, apiKey: '' })).resolves.toBeUndefined()
  })

  it('keeps search surcharges and unknown options out of formal image quotes', () => {
    const catalog = seeded()
    const quote = (modelKey: string, params: Record<string, unknown>) => quoteFinalRequest({
      vendorKey: 'apimart', request: { kind: 'text_to_image', prompt: 'x', extras: { modelKey, ...params } },
    }, catalog)
    expect(quote('gemini-nano-banana-3-ext', {})).toMatchObject({ kind: 'estimate', usd: 0.012 })
    for (const key of ['google_search', 'image_search']) {
      expect(quote('gemini-nano-banana-3-ext', { [key]: true })).toMatchObject({ kind: 'rough', basis: 'flag-assumed' })
    }
    expect(quote('flux-3-image', { grounding: false, resolution: '2k' })).toMatchObject({ kind: 'estimate', usd: 0.1 })
    expect(classifyPriceKey('gemini-nano-banana-3-ext', 'grounding')).toBe('unquotable')
  })
})

// 图层分离（设计卡 docs/plan/2026-11-26-layer-split.md ★9 第 8 条）：请求从渲染层发送键那一个取数口（priceRequest）来，
// 不手拼——节点 meta 怎么存、参考怎么解，和真发送同一条。
// 普通改图不能套用拆层上限，拆层没有合法上限也不能按普通改图报价。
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

  it('includes the verified input-image fee once on a 4K edit', () => {
    const edit = layerNode({ ...seedream55, archetype: { id: 'seedream-5-5', modeId: 'edit' }, size: '21:9', resolution: '4K' })
    const catalog = seeded()
    expect(priceQueryFromRequest(edit, catalog)).toMatchObject({ query: { size: '4368x1872', resolution: '4K', referenceCount: 1 } })
    expect(quoteFinalRequest(edit, catalog)).toMatchObject({ kind: 'estimate', usd: expect.closeTo(0.0696, 6) })
  })

  it('includes the verified input-image fee for a plain edit, and rejects a layer split without a cap', () => {
    const edit = layerNode({ ...seedream55, archetype: { id: 'seedream-5-5', modeId: 'edit' } })
    expect(priceQueryFromRequest(edit, seeded())).not.toHaveProperty('query.layerSplit')
    // seedream-5-5 实测 input_image_first_free=false, input_image_paid_price=0.0064 → 2K ($0.028) + 1 图 ($0.0064) = $0.0344。
    expect(quoteFinalRequest(edit, seeded())).toMatchObject({ kind: 'estimate', usd: expect.closeTo(0.0344, 6) })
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
      expect(quoteFinalRequest(framed, catalog)).toMatchObject({ kind: 'lower-bound', usd: expect.closeTo(3.1104, 6) })
    }
    expect(quoteFinalRequest(node('seedance-2-6', 'seedance-2-6-apimart', 'omni', base, ['nomi-local://asset/a.png']), catalog))
      .toMatchObject({ kind: 'lower-bound', usd: expect.closeTo(1.2636, 6) })
    expect(quoteFinalRequest(node('seedance-2-6', 'seedance-2-6-apimart', 't2v', { ...base, web_search: true }), catalog))
      .toMatchObject({ kind: 'rough', basis: 'flag-assumed' })
  })
})

it('classifies Agnes Videos billing aliases only in the verified model contract', () => {
  for (const key of ['seconds', 'first_frame', 'last_frame', 'videos']) {
    expect(classifyPriceKey('agnes-video-2.5', key)).toBe('query')
    expect(classifyPriceKey('unverified-video-model', key)).toBe('unclassified')
  }
})

it.each([['wan2.7-image', 4], ['gemini-nano-banana-2.1-ext', 1]] as const)(
  'uses the count rendered by %s for catalog prices and authorization', (modelKey, count) => {
    const catalog = seeded()
    const model = catalog.models.find(row => row.vendorKey === 'apimart' && row.modelKey === modelKey)!
    model.pricing = { enabled: true, cost: 3, specCosts: [] }
    const node = createGenerationNode({ id: 'priced-images', kind: 'image', prompt: 'landscape' })
    node.meta = { modelVendor: 'apimart', modelKey, n: 4 }
    const payload = priceRequest(node, { nodes: [node], edges: [] })!
    expect(quoteFinalRequest(payload, catalog)).toMatchObject({ origin: 'catalog', credits: 3 * count })
    expect(resolveCatalogShotPrice(payload, catalog)).toEqual({ known: true, amount: 3 * count })
  },
)

it.each([
  { n: '3', expected: 6 },
  { n: undefined, expected: 2 },
])('prices multipart image edit outputs (n=$n -> $expected) in both preview and authorization', ({ n, expected }) => {
  const catalog = seeded()
  const vendorKey = 'apimart', modelKey = 'gemini-3-pro-image-preview'
  catalog.models.find(m => m.vendorKey === vendorKey && m.modelKey === modelKey)!.pricing =
    { enabled: true, cost: 2, specCosts: [] }
  catalog.mappings.find(m => m.vendorKey === vendorKey && m.modelKey === modelKey && m.taskKind === 'image_edit')!.create =
    OPENAI_MULTIPART_IMAGE_EDIT_OP
  const payload: VendorPriceRequest = {
    vendorKey,
    request: {
      kind: 'image_edit',
      prompt: 'landscape',
      extras: { modelKey, ...(n ? { n } : {}), reference_image_urls: ['https://example.invalid/ref.png'] },
    },
  }
  expect(quoteFinalRequest(payload, catalog)).toMatchObject({ origin: 'catalog', credits: expected })
  expect(resolveCatalogShotPrice(payload, catalog)).toEqual({ known: true, amount: expected })
})

it('refuses to fall back to raw snapshot pricing when a seeded catalog model is disabled', () => {
  const catalog = seeded()
  const model = catalog.models.find(row => row.vendorKey === 'apimart' && row.modelKey === 'wan2.7-image')!
  model.enabled = false
  const node = createGenerationNode({ id: 'disabled-image', kind: 'image', prompt: 'landscape' })
  node.meta = { modelVendor: 'apimart', modelKey: 'wan2.7-image', n: 4 }
  const payload = priceRequest(node, { nodes: [node], edges: [] })!
  expect(quoteFinalRequest(payload, catalog)).toMatchObject({ kind: 'unknown', reason: 'not-listed' })
  expect(resolveCatalogShotPrice(payload, catalog)).toEqual({ known: false })
})

it('prices every rendered Runway output in both the catalog preview and authorization', () => {
  const catalog = seeded()
  const model = catalog.models.find(row => row.vendorKey === 'runway' && row.modelKey === 'muse_image')!
  model.pricing = { enabled: true, cost: 3, specCosts: [] }
  const payload: VendorPriceRequest = { vendorKey: 'runway', request: {
    kind: 'text_to_image', prompt: 'landscape', extras: {
      modelKey: model.modelKey, archetype: { id: 'runway-muse-image', modeId: 't2i' },
      aspect_ratio: '1600:1600', output_count: 4,
    },
  } }
  const selected = selectPriceRequest(payload, catalog)!
  expect(selected.filled).toBe(true)
  expect(buildProfileHttpRequest({ ...selected, apiKey: '' }).body).toMatchObject({ outputCount: 4 })
  expect({
    preview: quoteFinalRequest(payload, catalog),
    authorization: resolveCatalogShotPrice(payload, catalog),
  }).toMatchObject({
    preview: { origin: 'catalog', credits: 12 },
    authorization: { known: true, amount: 12 },
  })
})

it('counts all outputs on the confirmation for one 14-image upscale, just as its quote does', () => {
  const node = createGenerationNode({ id: 'batch-upscale', kind: 'image', prompt: 'studio' })
  const modelKey = 'gemini-nano-banana-3'
  const refs = Array.from({ length: 14 }, (_, i) => 'nomi-local://asset/ref-' + i + '.png')
  node.meta = { modelVendor: 'apimart', vendor: 'apimart', modelKey,
    archetype: { id: modelKey, modeId: 'upscale' }, referenceImageUrls: refs, resolution: '8K' }
  const candidate = priceCandidateOf(node, { nodes: [node], edges: [] })
  const catalog = seeded()
  expect(renderFinalPriceRequest(candidate.request!, catalog)).toMatchObject({ body: { task: 'upscale', image_urls: refs } })
  expect({
    quote: quoteFinalRequest(candidate.request!, catalog),
    confirmedImages: candidate.outputCount ?? 1,
  }).toMatchObject({
    // #2478 adds Nano Banana 3 input-image reservation cost (1120 tokens × $1.2 / 1M per reference image).
    quote: { kind: 'rough', usd: expect.closeTo(0.27216 * 14 + 14 * (1120 * 1.2) / 1e6, 6) },
    confirmedImages: 14,
  })
})

it('prices unmapped custom-priced image models by the same output_count / n as the confirmation count', () => {
  const catalog = seeded()
  catalog.vendors.push({ key: 'custom-relay', name: 'Custom Relay', enabled: true, baseUrlHint: 'https://relay.example.invalid' } as never)
  catalog.models.push({
    vendorKey: 'custom-relay', modelKey: 'relay-multi-image', kind: 'image', enabled: true,
    customCall: { enabled: true }, pricing: { enabled: true, cost: 3, specCosts: [] },
  } as never)
  const node = createGenerationNode({ id: 'custom-multi', kind: 'image', prompt: 'poster' })
  node.meta = { modelVendor: 'custom-relay', modelKey: 'relay-multi-image', output_count: 4 }
  const candidate = priceCandidateOf(node, { nodes: [node], edges: [] })
  expect(candidate.outputCount).toBe(4)
  expect(quoteFinalRequest(candidate.request!, catalog)).toMatchObject({ origin: 'catalog', credits: 12 })
  expect(resolveCatalogShotPrice(candidate.request!, catalog)).toEqual({ known: true, amount: 12 })
})

it('prices a custom-unit-price 14-image upscale identically in preview, authorization, and confirmation', () => {
  const catalog = seeded()
  const modelKey = 'gemini-nano-banana-3'
  const model = catalog.models.find(row => row.vendorKey === 'apimart' && row.modelKey === modelKey)!
  model.pricing = { enabled: true, cost: 2.5, specCosts: [] }
  const refs = Array.from({ length: 14 }, (_, i) => 'nomi-local://asset/ref-' + i + '.png')
  const node = createGenerationNode({ id: 'custom-upscale-14', kind: 'image', prompt: 'studio' })
  node.meta = { modelVendor: 'apimart', vendor: 'apimart', modelKey,
    archetype: { id: modelKey, modeId: 'upscale' }, referenceImageUrls: refs, resolution: '8K' }
  const candidate = priceCandidateOf(node, { nodes: [node], edges: [] })
  expect(candidate.outputCount).toBe(14)
  expect(quoteFinalRequest(candidate.request!, catalog)).toMatchObject({ origin: 'catalog', credits: 35 })
  expect(resolveCatalogShotPrice(candidate.request!, catalog)).toEqual({ known: true, amount: 35 })
})

it.each(['text_to_image', 'image_edit'] as const)('renders the same priced %s request through the Pro Ext catalog alias', (kind) => {
  const catalog = seeded()
  const render = (modelKey: string) => renderFinalPriceRequest({ vendorKey: 'apimart', request: { kind, prompt: 'landscape',
    extras: { modelKey, size: '21:9', resolution: '4K', ...(kind === 'image_edit' ? { reference_image_urls: ['https://example.invalid/ref.png'] } : {}) },
  } }, catalog)
  const canonical = render('gemini-3-pro-image-preview')
  expect(canonical).toMatchObject({ body: { model: 'gemini-3-pro-image-preview', size: '21:9', resolution: '4K',
    ...(kind === 'image_edit' ? { image_urls: ['https://example.invalid/ref.png'] } : {}) } })
  const alias = render('nano-banana-pro-ext')
  expect(alias && 'body' in alias && alias.body).toEqual(canonical && 'body' in canonical && canonical.body)
})

it('does not price automatic Muse playback as the fixed 10-second default', () => {
  const catalog = seeded()
  const payload: VendorPriceRequest = {
    vendorKey: 'apimart', request: { kind: 'text_to_video', prompt: 'waves', extras: { modelKey: 'muse-video-ext', duration: 'auto' } },
  }
  expect(renderFinalPriceRequest(payload, catalog)).toMatchObject({ body: { duration: 'auto' } })
  expect(quoteFinalRequest(payload, catalog)).toMatchObject({ kind: 'unknown', reason: 'auto-param' })
})

it('does not guess a Muse attachment fee from the output-only snapshot', () => {
  const modelId = 'muse-video-ext'
  const body = { model: modelId, duration: 8, resolution: '720p' }
  const request = { vendorKey: 'apimart', kind: 'video' as const, modelId, body }
  expect(priceQueryFromFinalRequest(request)).toMatchObject({ query: { assumedOptions: true } })
  expect(priceQueryFromFinalRequest({ ...request, body: { ...body, document_urls: undefined } }))
    .toEqual(priceQueryFromFinalRequest(request))
  expect(priceQueryFromFinalRequest({ ...request, body: { ...body, document_urls: ['https://example.invalid/brief.pdf'] } }))
    .toEqual({ reason: 'not-listed' })
})
