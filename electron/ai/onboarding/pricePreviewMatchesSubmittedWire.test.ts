import { afterEach, beforeAll, expect, it, onTestFinished, vi } from 'vitest'
import { createGenerationNode } from '../../../src/workbench/generationCanvas/model/graphOps'
import { buildCatalogTaskRequest } from '../../../src/workbench/generationCanvas/runner/catalogTaskActions'
import { resolveGenerationReferences } from '../../../src/workbench/generationCanvas/runner/generationReferenceResolver'
import { priceRequest } from '../../../src/workbench/generationCanvas/spend/useNodePricePreview'
import { buildWorld } from '../../../tests/world'
import { normalizeApimartCanonicalModelId } from '../../catalog/apimartModelIds'
import { readCatalog } from '../../catalog/catalogStore'
import { compileProfileOperationSync, profileBodySnapshot } from '../../catalog/profileHttpRequest'
import { ledgerShotPriceOf } from '../../productionRun/shotPricing'
import { runTask, taskCache } from '../../runtime'
import { archetypeForNode } from '../../shared/canvas/edgeAdmission'
import { priceStillApproved } from '../../shared/contracts/shotPricingRule'
import type { VendorPricePreview, VendorPriceRequest } from '../../shared/contracts/vendorPricePreview'
import { sumPricesByUnit } from '../../shared/contracts/vendorPriceTotals'
import { encodeMention } from '../../shared/storyboard/promptMentions'
import { approvedSend } from '../../tasks/approvedRunTestUtils'
import { registerRequestTransform } from '../../tasks/requestTransforms'
import { quoteFinalRequest, quoteReferenceSpec, quoteSpendLine, resolveCatalogShotPrice } from './vendorPricePreview'
import { catalogPriceSelection, priceQueryFromRequest, renderFinalPriceRequest, selectPriceRequest } from './vendorPriceRequest'

const modelKey = 'doubao-seedance-2.5'
const sampleKey = 'doubao-seedance-2.5-sample'
const sampleArchetype = { id: 'seedance-2.5-apimart-sample', modeId: 't2v' }
const vendorKey = 'apimart'
const archetypeId = 'seedance-2.5-apimart'
const staleModel = { videoModelVendor: 'kie', videoModel: 'bytedance/seedance-2-5' }
const legacy = { videoModelVendor: vendorKey, videoModel: modelKey }
const conflicting = { ...staleModel, modelVendor: vendorKey, modelKey }
const params = { resolution: '1080p', duration: 8, size: '9:16', generate_audio: false }

beforeAll(() => {
  const world = buildWorld({
    projects: [],
    catalog: {
      vendors: [{ key: vendorKey, authType: 'none' }],
      models: [{ vendorKey, modelKey, pricing: {
        enabled: true, cost: 2, specCosts: [
          { specKey: 'resolution:1080p', enabled: true, cost: 5 },
          { specKey: 'duration:8', enabled: true, cost: 3 },
        ],
      } }],
    },
  })
  const restore = world.activate()
  return () => {
    restore()
    world.cleanup()
  }
})

afterEach(() => { vi.unstubAllGlobals() })

function video(identity: Record<string, string>, resolution = params.resolution) {
  const node = createGenerationNode({ id: 'parity-video', kind: 'video', prompt: 'Waves breaking' })
  node.meta = { ...identity, ...params, resolution }
  return node
}

/**
 * 卡片和批量条看到的价：两者每一镜问的都是 `priceRequest(node, graph)` 那一份请求，经 IPC
 * `nomi:onboarding:vendor-price-preview` 交给价目主人 `quoteFinalRequest(payload, readCatalog())`（发送键同一条）。
 */
function preview(node: ReturnType<typeof video>) {
  const payload = priceRequest(node, { nodes: [node], edges: [] })!
  expect(payload).toMatchObject({ vendorKey, request: { kind: 'text_to_video', extras: { modelKey } } })
  const outcome = priceQueryFromRequest(payload, readCatalog())!
  expect(outcome).toHaveProperty('query')
  const query = (outcome as Extract<typeof outcome, { query: unknown }>).query
  expect(query).toMatchObject({ vendorKey, count: 1, referenceCount: 0 })
  const price = quoteFinalRequest(payload, readCatalog())
  if (!price || price.kind === 'unknown' || price.kind === 'local') throw new Error('Missing catalog estimate')
  // 批量条：同一份价经唯一的按单位合计函数，一镜的合计就是这一镜的价（同一个单位、同一个数）。
  const [subtotal] = sumPricesByUnit([{ vendorKey: payload.vendorKey, price }]).subtotals
  expect(subtotal).toMatchObject({ unit: price.unit, usd: price.usd, credits: price.credits })
  return { model: query.modelId, resolution: query.resolution, duration: query.durationSec,
    size: query.size, generate_audio: query.hasAudio, price }
}

async function submit(node: ReturnType<typeof video>, price: VendorPricePreview) {
  const archetype = archetypeForNode(node)
  expect(archetype?.id).toBe(archetypeId)
  const references = resolveGenerationReferences(node, { nodes: [node], edges: [] })
  const textToVideo = archetype!.modes.find(mode => mode.id === 't2v')!
  expect(references.archetypeMode?.mode).toBe(textToVideo)
  const { vendor, request } = buildCatalogTaskRequest(node, { references })
  expect({ vendor, request }).toMatchObject({
    vendor: vendorKey, request: { kind: 'text_to_video', extras: { modelKey, archetype: { id: archetypeId, modeId: 't2v' } } },
  })

  const fetch = vi.fn(async (_url: RequestInfo | URL, _init?: RequestInit) =>
    Response.json({ code: 200, data: [{ task_id: node.id }] }))
  vi.stubGlobal('fetch', fetch)
  const result = await runTask(...approvedSend({ vendor, request }))
  const admitted = taskCache.get(result.id)!
  taskCache.delete(result.id)
  expect(admitted).toMatchObject({ vendor: vendorKey, model: { modelKey } })
  // 价目主人对真放行的那份请求报的价。发之前重报一次、和他点头时看到的比，用的就是这两步：差一点都不算还是那个价。
  const charge = quoteSpendLine({ vendorKey: admitted.vendor, modelKey: admitted.model!.modelKey, request: admitted.request }, readCatalog())
  const agreed = ledgerShotPriceOf(price)
  if (!agreed.known) throw new Error('expected a catalog price')
  expect(priceStillApproved(agreed, ledgerShotPriceOf(charge.price))).toBe(true)
  for (const off of [-1, 1]) expect(priceStillApproved({ known: true, amount: agreed.amount + off }, ledgerShotPriceOf(charge.price))).toBe(false)
  // 封印（画布单镜）记进 Run 账本的数：同一份报价里用户填的那个目录数。
  expect(ledgerShotPriceOf(charge.price)).toEqual({ known: true, amount: (charge.price as { credits: number }).credits })
  expect(result).toMatchObject({ id: node.id, status: 'queued' })
  expect(fetch).toHaveBeenCalledTimes(1)
  const [[url, init]] = fetch.mock.calls
  expect(String(url)).toBe('https://api.apimart.ai/v1/videos/generations')
  expect(init?.method).toBe('POST')
  const { model, resolution, duration, size, generate_audio } = JSON.parse(String(init?.body))
  return { model, resolution, duration, size, generate_audio, price: charge.price }
}

function assertEstimatedMatchesSubmitted(estimate: ReturnType<typeof preview>, submitted: Awaited<ReturnType<typeof submit>>) {
  expect(submitted).toEqual(estimate)
}

it.each([
  ['legacy-only', legacy],
  ['canonical with conflicting legacy fields', conflicting],
] as const)('matches preview to paid submission (%s)', async (_name, identity) => {
  const node = video(identity)
  const estimate = preview(node)
  expect(estimate).toMatchObject({ model: 'seedance-2.5', ...params, price: { origin: 'catalog', credits: 10 } })
  assertEstimatedMatchesSubmitted(estimate, await submit(node, estimate.price))
})

it('detects a resolution and charge changed between preview and submission', async () => {
  const estimate = preview(video(conflicting))
  const changed = preview(video(conflicting, '480p'))
  const submitted = await submit(video(conflicting, '480p'), changed.price)
  expect(submitted).toMatchObject({ resolution: '480p', price: { credits: 5 } })
  expect(() => assertEstimatedMatchesSubmitted(estimate, submitted)).toThrow()
})

// D-1220-duration-auto：时长选「自动」（-1）走真发的整条路（发送准入 → 付费闸 → 供应商请求体），-1 原样发出去，
// 不被哪一层钳回最短 / 换成默认；询价那头按最长 30 秒问（官方价目的上限口径）。
it('sends automatic duration as -1 through admission and the spend gate; the price query asks for the longest 30 s', async () => {
  const node = video(legacy)
  node.meta = { ...node.meta, duration: -1 }
  const estimate = preview(node)
  expect(estimate.duration).toBe(30)
  const submitted = await submit(node, estimate.price)
  expect(submitted).toMatchObject({ model: 'seedance-2.5', duration: -1 })
})

function samplePreview() {
  const node = video({ modelVendor: vendorKey, modelKey: sampleKey }, '480p')
  node.meta = { ...node.meta, archetype: sampleArchetype }
  return priceRequest(node, { nodes: [node], edges: [] })!
}

it('preserves user pricing for a sample and its declared billing row', () => {
  const payload = samplePreview()
  const quote = quoteFinalRequest(payload, readCatalog())
  expect(quote).toMatchObject({ kind: 'estimate', origin: 'catalog', credits: 5 })
  expect(quoteSpendLine({ ...payload, modelKey: sampleKey }, readCatalog()).price).toEqual(quote)

  const catalog = structuredClone(readCatalog())
  const sample = catalog.models.find(m => m.vendorKey === vendorKey && m.modelKey === sampleKey)!
  sample.pricing = { enabled: true, cost: 7, specCosts: [] }
  expect(quoteFinalRequest(payload, catalog)).toMatchObject({ kind: 'estimate', origin: 'catalog', credits: 7 })
})

function shippedCatalog() {
  // The other cases set a custom parent rate. Use the shipped catalog here to check the public rate.
  const world = buildWorld({ projects: [] })
  const restore = world.activate()
  onTestFinished(() => { restore(); world.cleanup() })
  return readCatalog()
}

it('uses one 480p parent quote for raw sample drafts, renderer previews and spend lines, keeping the sample identity', () => {
  const catalog = shippedCatalog()
  const renderer = samplePreview()
  const parentNode = video(conflicting, '480p')
  const parent = priceRequest(parentNode, { nodes: [parentNode], edges: [] })!
  const expected = quoteFinalRequest(parent, catalog)
  expect(expected).toMatchObject({ kind: 'estimate', origin: 'snapshot', unit: 'usd', usd: 8 * 0.09608 })
  // 设置页的参考规格先把目录键规范化为线上型号，再交给 quoteReferenceSpec。
  const wire = normalizeApimartCanonicalModelId({ model: sampleKey }) as { model: string }
  expect(quoteReferenceSpec({ vendorKey, modelId: wire.model, kind: 'video', resolution: '480p',
    durationSec: 8, count: 1, referenceCount: 0 }, catalog)).toEqual(expected)
  const raw: VendorPriceRequest = { vendorKey, request: { kind: 'text_to_video', prompt: 'Waves breaking',
    extras: { modelKey: sampleKey, archetype: sampleArchetype, draft: true, duration: 8, resolution: '480p' } } }
  const headless: VendorPriceRequest = { vendorKey, request: { ...raw.request, extras: { modelKey: sampleKey, draft: true, duration: 8 } } }
  for (const payload of [raw, headless, renderer]) {
    expect(quoteFinalRequest(payload, catalog)).toEqual(expected)
    expect(quoteSpendLine({ ...payload, modelKey: sampleKey }, catalog)).toEqual({ vendorKey, modelKey: sampleKey, price: expected })
    expect(payload.request.extras?.modelKey).toBe(sampleKey)
  }
})

it.each(['1080p', '4k'])('quotes a raw sample draft at 480p despite a %s archetypeInput resolution', resolution => {
  const catalog = shippedCatalog()
  const payload: VendorPriceRequest = { vendorKey, request: { kind: 'text_to_video', prompt: 'Waves breaking', extras: {
    modelKey: sampleKey, archetype: sampleArchetype, draft: true, duration: 8, resolution: '480p', archetypeInput: { resolution },
  } } }
  const quote = quoteFinalRequest(payload, catalog)
  expect(quoteSpendLine({ ...payload, modelKey: sampleKey }, catalog)).toEqual({ vendorKey, modelKey: sampleKey, price: quote })
  expect(quote).toMatchObject({ kind: 'estimate', origin: 'snapshot', unit: 'usd', usd: 8 * 0.09608 })
  expect(renderFinalPriceRequest(payload, catalog)).toMatchObject({ body: { resolution: '480p' } })
})

it('keeps sample-final on its draft_task_id mapping for both preview and spend', () => {
  const payload: VendorPriceRequest = { vendorKey, request: { kind: 'text_to_video', prompt: '', extras: {
    modelKey: sampleKey, archetype: { ...sampleArchetype, modeId: 'sample-final' },
    draft_task_id: 'draft-1', resolution: '1080p',
  } } }
  expect(renderFinalPriceRequest(payload, readCatalog())).toMatchObject({
    body: { model: 'seedance-2.5', draft_task_id: 'draft-1', resolution: '1080p' },
  })
  const quote = quoteFinalRequest(payload, readCatalog())
  expect(quote).toMatchObject({ kind: 'unknown', reason: 'token' })
  expect(quoteSpendLine({ ...payload, modelKey: sampleKey }, readCatalog())).toEqual({ vendorKey, modelKey: sampleKey, price: quote })
})

it('keeps flat upload references for a legacy ComfyUI vendor despite a stored archetype', () => {
  const node = video({ videoModelVendor: 'comfyui-local-studio', videoModel: 'workflow' })
  const input = 'https://assets.example/frame.png'
  node.meta = { ...node.meta, archetype: { id: archetypeId }, referenceImages: [input] }
  // ComfyUI is declared-only, so without a customCapabilityContract, stale meta.archetype is ignored.
  expect(archetypeForNode(node)).toBeNull()
  const resolved = resolveGenerationReferences(node)
  expect(resolved.archetypeMode).toBeUndefined()
  expect(resolved.referenceImages).toEqual([input])
})

it.each([
  ['modelKey alias', { modelKey: 'nano-banana-pro-ext', size: '21:9', resolution: '4K' }],
  ['modelAlias only', { modelAlias: 'nano-banana-pro-ext', size: '21:9', resolution: '4K' }],
] as const)('compiles and submits the exact same curated mapping wire body via %s', async (_label, extras) => {
  const request = { kind: 'text_to_image' as const, prompt: 'sunrise over cliffs', extras }
  const quoted = renderFinalPriceRequest({ vendorKey, request }, readCatalog())
  expect(quoted).toMatchObject({
    body: { model: 'gemini-3-pro-image-preview', prompt: 'sunrise over cliffs', size: '21:9', resolution: '4K' },
  })
  const fetch = vi.fn<typeof globalThis.fetch>(async () => Response.json({ code: 200, data: [{ task_id: 'alias-wire-1' }] }))
  vi.stubGlobal('fetch', fetch)
  const result = await runTask(...approvedSend({ vendor: vendorKey, request: structuredClone(request) }))
  taskCache.delete(result.id)
  expect(fetch).toHaveBeenCalledTimes(1)
  const [[url, init]] = fetch.mock.calls
  expect(String(url)).toBe('https://api.apimart.ai/v1/images/generations')
  expect(JSON.parse(String(init?.body))).toEqual((quoted as { body: unknown }).body)
})

it('applies request_transform to catalog output count and rejects invalid transform combinations in pricing', () => {
  registerRequestTransform('test-81-triple-output', (body) => ({ ...(body as Record<string, unknown>), n: 3 }))
  const catalog = structuredClone(shippedCatalog())
  const model = catalog.models.find(m => m.vendorKey === vendorKey && m.modelKey === 'gpt-image-2')!
  model.pricing = { enabled: true, cost: 4, specCosts: [] }
  const mapping = catalog.mappings.find(m => m.vendorKey === vendorKey && m.modelKey === 'gpt-image-2' && m.taskKind === 'text_to_image')!
  mapping.create!.request_transform = 'test-81-triple-output'
  const payload: VendorPriceRequest = {
    vendorKey,
    request: { kind: 'text_to_image', prompt: 'poster', extras: { modelKey: 'gpt-image-2', size: '1:1', resolution: '1K' } },
  }
  const selected = selectPriceRequest(payload, catalog)!
  expect(catalogPriceSelection(selected)).toEqual({ partial: false, count: 3 })
  expect(resolveCatalogShotPrice(payload, catalog)).toEqual({ known: true, amount: 12 })
  expect(quoteFinalRequest(payload, catalog)).toMatchObject({ kind: 'estimate', origin: 'catalog', credits: 12 })

  // Real shipped transform guard (mask_url + markup_url conflict) marks catalog quote partial and snapshot unknown.
  const conflict: VendorPriceRequest = {
    vendorKey,
    request: {
      kind: 'image_edit',
      prompt: 'edit label',
      extras: {
        modelKey: 'gpt-image-2.6-flare',
        archetype: { id: 'gpt-image-2.6', modeId: 'i2i' },
        input_urls: ['nomi-local://asset/base.png'],
        mask_url: 'nomi-local://asset/mask.png',
        markup_url: 'nomi-local://asset/markup.png',
        size: '1:1',
        resolution: '1K',
        quality: 'high',
      },
    },
  }
  const conflictCatalog = shippedCatalog()
  expect(catalogPriceSelection(selectPriceRequest(conflict, conflictCatalog)!)).toEqual({ partial: true, count: 1 })
  expect(quoteFinalRequest(conflict, conflictCatalog)).toMatchObject({ kind: 'unknown', reason: 'auto-param' })
})

it('keeps sample execution mapping independent from parent row and refuses disabled sample mappings', () => {
  const draftPayload: VendorPriceRequest = {
    vendorKey,
    request: { kind: 'text_to_video', prompt: 'Waves', extras: { modelKey: sampleKey, archetype: sampleArchetype, duration: 8 } },
  }
  const noParent = structuredClone(shippedCatalog())
  noParent.models.find(m => m.vendorKey === vendorKey && m.modelKey === modelKey)!.enabled = false
  const sel = selectPriceRequest(draftPayload, noParent)!
  expect(sel.model.modelKey).toBe(sampleKey)
  expect(renderFinalPriceRequest(draftPayload, noParent)).toMatchObject({
    body: { model: 'seedance-2.5', resolution: '480p', duration: 8 },
  })
  expect((renderFinalPriceRequest(draftPayload, noParent) as { body: Record<string, unknown> }).body).not.toHaveProperty('draft')
  expect(quoteFinalRequest(draftPayload, noParent)).toMatchObject({ kind: 'estimate', origin: 'snapshot', unit: 'usd', usd: 8 * 0.09608 })

  const disabledSampleMapping = structuredClone(shippedCatalog())
  disabledSampleMapping.mappings
    .filter(m => m.vendorKey === vendorKey && m.modelKey === sampleKey && m.taskKind === 'text_to_video')
    .forEach(m => { m.enabled = false })
  expect(selectPriceRequest(draftPayload, disabledSampleMapping)).toBeNull()
  expect(quoteFinalRequest(draftPayload, disabledSampleMapping)).toMatchObject({ kind: 'unknown', reason: 'not-listed' })
})

it('rejects reference residue and projects outbound prompt mentions identically in pricing and execution', () => {
  const catalog = shippedCatalog()
  const residuePayload: VendorPriceRequest = {
    vendorKey,
    request: {
      kind: 'text_to_video',
      prompt: 'Waves',
      extras: {
        modelKey,
        archetype: { id: archetypeId, modeId: 't2v' },
        archetypeInput: { resolution: '720p', duration: 5, generate_audio: false },
        referenceImages: ['https://example.invalid/stale.png'],
      },
    },
  }
  expect(selectPriceRequest(residuePayload, catalog)?.filled).toBe(false)
  expect(quoteFinalRequest(residuePayload, catalog)).toMatchObject({ kind: 'unknown', reason: 'auto-param' })

  const refUrl = 'https://example.invalid/ref.png'
  const mentionPayload: VendorPriceRequest = {
    vendorKey,
    request: {
      kind: 'image_to_video',
      prompt: `animate ${encodeMention(refUrl)} smoothly`,
      extras: { modelKey, referenceImages: [refUrl], duration: 5, resolution: '720p' },
    },
  }
  const prepared = selectPriceRequest(mentionPayload, catalog)!
  expect(prepared.filled).toBe(true)
  expect(prepared.request.prompt).toBe('animate @image1 smoothly')
})

it('isolates mutating sync validators in compileProfileOperationSync and blocks disabled mappings from raw-extras fallback', () => {
  const catalog = shippedCatalog()
  const runwayVendor = catalog.vendors.find(v => v.key === 'runway')!
  const gen4 = catalog.models.find(m => m.vendorKey === 'runway' && m.modelKey === 'gen4_image_turbo')!
  const gen4Map = catalog.mappings.find(m => m.vendorKey === 'runway' && m.modelKey === 'gen4_image_turbo' && m.taskKind === 'image_edit')!
  const compiled = compileProfileOperationSync({
    vendor: runwayVendor,
    model: gen4,
    operation: gen4Map.create!,
    request: {
      kind: 'image_edit',
      prompt: 'studio portrait',
      extras: { modelKey: 'gen4_image_turbo', archetype: { id: 'runway-gen4-image-turbo', modeId: 'i2i' }, reference_image_urls: ['https://example.invalid/ref.png'] },
    },
  })
  expect(profileBodySnapshot(compiled.body)).toMatchObject({
    model: 'gen4_image_turbo',
    referenceImages: [{ uri: 'https://example.invalid/ref.png' }],
  })

  const disabledCatalog = structuredClone(catalog)
  disabledCatalog.mappings
    .filter(m => m.vendorKey === vendorKey && m.modelKey === 'doubao-seedance-2.0' && m.taskKind === 'text_to_video')
    .forEach(m => { m.enabled = false })
  expect(quoteFinalRequest({
    vendorKey,
    request: { kind: 'text_to_video', prompt: 'Waves', extras: { modelKey: 'doubao-seedance-2.0', resolution: '720p', duration: 5 } },
  }, disabledCatalog)).toMatchObject({ kind: 'unknown', reason: 'not-listed' })
})
