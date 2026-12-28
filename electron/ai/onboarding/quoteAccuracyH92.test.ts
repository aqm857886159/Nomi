import { describe, expect, it } from 'vitest'
import { createGenerationNode } from '../../../src/workbench/generationCanvas/model/graphOps'
import { priceRequest } from '../../../src/workbench/generationCanvas/spend/useNodePricePreview'
import { applyBuiltinSeeds } from '../../catalog/seedBuiltins'
import { parsePriceSnapshot, snapshotModelId } from '../../catalog/priceSnapshotShape'
import priceSnapshotJson from '../../catalog/priceSnapshot.json'
import { normalizeApimartModel } from '../../catalog/priceSnapshotNormalize'
import { priceFromSnapshot, quoteFinalRequest } from './vendorPricePreview'
import { catalogPriceSelection, classifyPriceKey, selectPriceRequest } from './vendorPriceRequest'

const seeded = () => applyBuiltinSeeds({ version: 3, vendors: [], models: [], mappings: [], apiKeysByVendor: {} }, '2026-12-27T00:00:00Z').state

const makeNodeRequest = (
  vendorKey: string,
  kind: 'image' | 'video',
  meta: Record<string, unknown>,
  prompt = 'commercial hero shot',
) => {
  const node = createGenerationNode({ id: `h92-${String(meta.modelKey ?? 'm')}`, kind, prompt })
  node.meta = { modelVendor: vendorKey, vendor: vendorKey, ...meta }
  const req = priceRequest(node, { nodes: [node], edges: [] })
  if (!req) throw new Error(`Expected price request for ${vendorKey}/${String(meta.modelKey)}`)
  return req
}

describe('H92 quote accuracy regression suite (24 P0 + 45 P1 hardened fixes)', () => {
  const file = parsePriceSnapshot(priceSnapshotJson)
  const apimart = file.vendors.apimart!
  const metaso = file.vendors.metaso!

  it('P0-1: gpt-image-2.5/2.6 quality="auto" or omitted quotes rates.auto (reserve tier), never medium', () => {
    for (const modelId of ['gpt-image-2.5-flare', 'gpt-image-2.5-sunburst', 'gpt-image-2.6-flare', 'gpt-image-2.6-sunburst']) {
      expect(priceFromSnapshot({
        vendorKey: 'apimart', kind: 'image', modelId, size: '1:1', resolution: '4K', quality: 'auto', count: 1, referenceCount: 0,
      }, apimart)).toMatchObject({ kind: 'rough', basis: 'auto-param-default', usd: expect.closeTo(0.569256, 6) })

      expect(priceFromSnapshot({
        vendorKey: 'apimart', kind: 'image', modelId, size: '1:1', resolution: '1K', count: 1, referenceCount: 0,
      }, apimart)).toMatchObject({ kind: 'rough', basis: 'auto-param-default', usd: expect.closeTo(0.168576, 6) })

      // Case-insensitive size & quality
      expect(priceFromSnapshot({
        vendorKey: 'apimart', kind: 'image', modelId, size: ' 1:1 ', resolution: '4K', quality: 'HIGH', count: 1, referenceCount: 0,
      }, apimart)).toMatchObject({ kind: 'output-estimate', usd: expect.closeTo(0.14232, 6) })
    }
  })

  it('P0-1b: gpt-image-2.6 i2i with mask_url/markup_url quotes as rough instead of unknown("not-listed")', () => {
    const catalog = seeded()
    const req = {
      vendorKey: 'apimart',
      request: {
        kind: 'image_edit' as const,
        prompt: 'replace label',
        extras: {
          modelKey: 'gpt-image-2.6-flare',
          archetype: { id: 'gpt-image-2.6', modeId: 'i2i' },
          input_urls: ['nomi-local://asset/product.png'],
          mask_url: 'nomi-local://asset/mask.png',
          size: '1:1',
          resolution: '1K',
          quality: 'high',
        },
      },
    }
    // Output 0.042144 + 2 input images (base + mask) * (1536 * $6.4 / 1M = 0.0098304) = 0.0618048
    expect(quoteFinalRequest(req, catalog)).toMatchObject({ kind: 'rough', unit: 'usd', usd: expect.closeTo(0.042144 + 2 * ((1536 * 6.4) / 1e6), 6) })
  })

  it('P0-2: gemini-nano-banana-3 & nano-banana-3-ext batch upscale (14 images, omitted n) quotes 14x tier in snapshot and catalog', () => {
    const catalog = seeded()
    const refs14 = Array.from({ length: 14 }, (_, i) => `nomi-local://asset/ref-${i}.png`)

    const nb3 = makeNodeRequest('apimart', 'image', {
      modelKey: 'gemini-nano-banana-3',
      archetype: { id: 'gemini-nano-banana-3', modeId: 'upscale' },
      referenceImageUrls: refs14,
      resolution: '8K',
    })
    // Output 0.27216 * 14 + 14 input images * (1120 * $1.2 / 1M = 0.001344) = 3.829056
    expect(quoteFinalRequest(nb3, catalog)).toMatchObject({
      kind: 'rough',
      basis: 'official-token',
      usd: expect.closeTo(0.27216 * 14 + 14 * ((1120 * 1.2) / 1e6), 6),
    })

    // User catalog pricing selection also multiplies by 14
    const sel = selectPriceRequest(nb3, catalog)
    expect(sel).not.toBeNull()
    expect(catalogPriceSelection(sel!).count).toBe(14)

    // nano-banana-3-ext upscale and default i2i no longer return unknown("not-listed")
    const nb3ExtUpscale = makeNodeRequest('apimart', 'image', {
      modelKey: 'gemini-nano-banana-3-ext',
      archetype: { id: 'gemini-nano-banana-3-ext', modeId: 'upscale' },
      referenceImageUrls: refs14,
      resolution: '8K',
    })
    expect(quoteFinalRequest(nb3ExtUpscale, catalog)).toMatchObject({
      kind: 'rough',
      basis: 'flag-assumed',
      usd: expect.closeTo(0.02 * 14, 6),
    })

    const nb3ExtI2i = makeNodeRequest('apimart', 'image', {
      modelKey: 'gemini-nano-banana-3-ext',
      archetype: { id: 'gemini-nano-banana-3-ext', modeId: 'i2i' },
      referenceImageUrls: ['nomi-local://asset/a.png'],
      resolution: '2K',
    })
    expect(quoteFinalRequest(nb3ExtI2i, catalog)).toMatchObject({
      kind: 'rough',
      basis: 'flag-assumed',
      usd: expect.closeTo(0.014, 6),
    })

    expect(classifyPriceKey('gemini-nano-banana-3', 'task', apimart)).toBe('unquotable')
  })

  it('P0-3: seedream-5-0-pro default edit and seedream-5-5 opaque/transparent edit quote rough; seedream-5-5 size="4K" quotes 4k while pixel size stays rough', () => {
    const catalog = seeded()
    const proEdit = makeNodeRequest('apimart', 'image', {
      modelKey: 'doubao-seedream-5-0-pro',
      archetype: { id: 'seedream-5-pro', modeId: 'edit' },
      referenceImageUrls: ['nomi-local://asset/a.png'],
      resolution: '2K',
      background: 'opaque',
    })
    expect(quoteFinalRequest(proEdit, catalog)).toMatchObject({ kind: 'rough', basis: 'flag-assumed', usd: expect.closeTo(0.072, 6) })

    const s55OpaqueEdit = makeNodeRequest('apimart', 'image', {
      modelKey: 'seedream-5-5',
      archetype: { id: 'seedream-5-5', modeId: 'edit' },
      referenceImageUrls: ['nomi-local://asset/a.png'],
      resolution: '2K',
      background: 'opaque',
    })
    expect(quoteFinalRequest(s55OpaqueEdit, catalog)).toMatchObject({ kind: 'rough', basis: 'flag-assumed' })

    // size: "4K" without resolution maps to 4k tier ($0.0632)
    expect(priceFromSnapshot({
      vendorKey: 'apimart', kind: 'image', modelId: 'seedream-5-5', size: '4K', count: 1, referenceCount: 0,
    }, apimart)).toMatchObject({ kind: 'estimate', usd: expect.closeTo(0.0632, 6) })

    // Pixel size "4096x4096" does NOT match tier key -> stays rough("auto-param-default"), never formal estimate!
    expect(priceFromSnapshot({
      vendorKey: 'apimart', kind: 'image', modelId: 'seedream-5-5', size: '4096x4096', count: 1, referenceCount: 0,
    }, apimart)).toMatchObject({ kind: 'rough', basis: 'auto-param-default', usd: expect.closeTo(0.028, 6) })
  })

  it('P0-4: video edit mode omitting duration returns unknown("auto-param") instead of hardcoded 5s underquote', () => {
    const catalog = seeded()
    const editCases: Array<[string, string]> = [
      ['happywan', 'happywan'],
      ['happywan-prime', 'happywan-prime'],
      ['doubao-seedance-2.5', 'seedance-2.5-apimart'],
      ['seedance-2-6', 'seedance-2-6-apimart'],
      ['kling-v4-flash', 'kling-v4-flash'],
    ]
    for (const [modelKey, archetypeId] of editCases) {
      const req = makeNodeRequest('apimart', 'video', {
        modelKey,
        archetype: { id: archetypeId, modeId: 'edit' },
        referenceVideoUrls: ['nomi-local://asset/source.mp4'],
      })
      const quote = quoteFinalRequest(req, catalog)
      expect(quote, `${modelKey} edit`).toMatchObject({ kind: 'unknown', reason: 'auto-param' })
    }
  })

  it('P1-count: extraImageCost and flagSurcharge are charged once per request, NOT multiplied by query.count', () => {
    const q1 = priceFromSnapshot({
      vendorKey: 'metaso', kind: 'video', modelId: 'MiniMax-H3', resolution: '768p', durationSec: 5,
      count: 1, referenceCount: 9, flags: { context_ir_enabled: true },
    }, metaso)
    const q4 = priceFromSnapshot({
      vendorKey: 'metaso', kind: 'video', modelId: 'MiniMax-H3', resolution: '768p', durationSec: 5,
      count: 4, referenceCount: 9, flags: { context_ir_enabled: true },
    }, metaso)
    expect(q1).toMatchObject({ kind: 'estimate', unit: 'credits' })
    expect(q4).toMatchObject({ kind: 'estimate', unit: 'credits' })
    if (q1.kind === 'estimate' && q4.kind === 'estimate' && q1.unit === 'credits' && q4.unit === 'credits') {
      const baseOutput = 5 * 10.2
      const surcharges = 4 * 4.37 + 8.74
      expect(q1.credits).toBeCloseTo(baseOutput + surcharges, 6)
      expect(q4.credits).toBeCloseTo(baseOutput * 4 + surcharges, 6)
      expect(q4.credits - q1.credits).toBeCloseTo(baseOutput * 3, 6)
    }
  })

  it('P0-5/P1-token: Omni-Flash-Ext omitted duration uses 6s defaultTier; invalid res/dur/dynamicRange returns unknown instead of silent fallback', () => {
    // Omni-Flash-Ext 4K omitted duration -> 4k-6s ($0.80), NOT 720p-6s ($0.30)
    expect(priceFromSnapshot({
      vendorKey: 'apimart', kind: 'video', modelId: 'Omni-Flash-Ext', resolution: '4K', count: 1, referenceCount: 0,
    }, apimart)).toMatchObject({ kind: 'rough', basis: 'official-tier', perCall: true, usd: expect.closeTo(0.8, 6) })

    // Invalid durationSec (-1, 0, NaN) on token/tiered returns unknown("auto-param")
    for (const badDur of [-1, 0, Number.NaN]) {
      expect(priceFromSnapshot({
        vendorKey: 'apimart', kind: 'video', modelId: 'Omni-Flash-Ext', resolution: '720p', durationSec: badDur, count: 1, referenceCount: 0,
      }, apimart)).toMatchObject({ kind: 'unknown', reason: 'auto-param' })
    }

    // Invalid resolution on token/tiered returns unknown("not-listed") instead of silent default fallback
    expect(priceFromSnapshot({
      vendorKey: 'apimart', kind: 'image', modelId: 'gemini-nano-banana-2.1', resolution: '8K', count: 1, referenceCount: 0,
    }, apimart)).toMatchObject({ kind: 'unknown', reason: 'not-listed' })

    // happywan-prime 720p + hdr directly in priceFromSnapshot returns unknown("not-listed"), NEVER SDR rate
    expect(priceFromSnapshot({
      vendorKey: 'apimart', kind: 'video', modelId: 'happywan-prime', resolution: '720p', dynamicRange: 'hdr', durationSec: 5, count: 1, referenceCount: 0,
    }, apimart)).toMatchObject({ kind: 'unknown', reason: 'not-listed' })

    // gpt-image-2-official size="auto"/omitted + resolution="4K" -> 1:1@4k ($0.01592)
    expect(priceFromSnapshot({
      vendorKey: 'apimart', kind: 'image', modelId: 'gpt-image-2-official', size: 'auto', resolution: '4K', count: 1, referenceCount: 0,
    }, apimart)).toMatchObject({ kind: 'rough', basis: 'official-token', usd: expect.closeTo(0.01592, 6) })

    // gemini-3-pro-image-preview-official 1K/2K -> default ($0.1072)
    expect(priceFromSnapshot({
      vendorKey: 'apimart', kind: 'image', modelId: 'gemini-3-pro-image-preview-official', resolution: '2K', count: 1, referenceCount: 0,
    }, apimart)).toMatchObject({ kind: 'rough', basis: 'official-token', usd: expect.closeTo(0.1072, 6) })
  })

  it('P0-6/P1-composite: composite video-input & audio tiers; audio-only inputs do NOT trigger v2v/refvideo; kling-v2-6 std+audio rejected', () => {
    // flux-3-video v2v-hd ($0.328/s) on video input, still rough("input-media-assumed")
    expect(priceFromSnapshot({
      vendorKey: 'apimart', kind: 'video', modelId: 'flux-3-video', resolution: 'hd', durationSec: 5, count: 1, referenceCount: 0, hasVideoInput: true,
    }, apimart)).toMatchObject({ kind: 'rough', basis: 'input-media-assumed', usd: expect.closeTo(0.328 * 5, 6) })

    // Audio-only input (hasVideoInput=true, hasVideoReference=false) does NOT jump to v2v-hd ($0.328/s)
    expect(priceFromSnapshot({
      vendorKey: 'apimart', kind: 'video', modelId: 'flux-3-video', resolution: 'hd', durationSec: 5, count: 1, referenceCount: 0, hasVideoInput: true, hasVideoReference: false,
    }, apimart)).toMatchObject({ kind: 'rough', basis: 'input-media-assumed', usd: expect.closeTo(0.15 * 5, 6) })

    // skyreels-v4-fast 720p-refvideo ($0.16/s) on video input, still rough
    expect(priceFromSnapshot({
      vendorKey: 'apimart', kind: 'video', modelId: 'skyreels-v4-fast', resolution: '720p', durationSec: 5, count: 1, referenceCount: 0, hasVideoInput: true,
    }, apimart)).toMatchObject({ kind: 'rough', basis: 'input-media-assumed', usd: expect.closeTo(0.16 * 5, 6) })

    // kling-v3-omni pro-video ($0.1344/s) on video input
    expect(priceFromSnapshot({
      vendorKey: 'apimart', kind: 'video', modelId: 'kling-v3-omni', resolution: 'pro', durationSec: 5, count: 1, referenceCount: 0, hasVideoInput: true,
    }, apimart)).toMatchObject({ kind: 'rough', basis: 'official-tier', usd: expect.closeTo(0.1344 * 5, 6) })

    // kling-v2-6 std + hasAudio: true -> unknown("not-listed") instead of 3.40x underquote
    expect(priceFromSnapshot({
      vendorKey: 'apimart', kind: 'video', modelId: 'kling-v2-6', resolution: 'std', hasAudio: true, durationSec: 5, count: 1, referenceCount: 0,
    }, apimart)).toMatchObject({ kind: 'unknown', reason: 'not-listed' })
  })

  it('P0-7/P1-snap: snapshot-only per-unit quotes as rough while seeded render failure stays unknown("auto-param")', () => {
    const catalog = seeded()
    // Snapshot-only per-unit model (dall-e-3) quotes rough in quoteFinalRequest
    expect(quoteFinalRequest({
      vendorKey: 'apimart',
      request: { kind: 'text_to_image', prompt: 'hero', extras: { modelKey: 'dall-e-3' } },
    }, catalog)).toMatchObject({ kind: 'rough', basis: 'flag-assumed', usd: expect.closeTo(0.032, 6) })

    // Snapshot-only still blocks nsfw_check: true
    expect(quoteFinalRequest({
      vendorKey: 'apimart',
      request: { kind: 'text_to_image', prompt: 'hero', extras: { modelKey: 'dall-e-3', nsfw_check: true } },
    }, catalog)).toMatchObject({ kind: 'unknown', reason: 'not-listed' })

    // Seeded model with missing required input (selection.filled === false) MUST stay unknown("auto-param")
    const brokenSeeded = makeNodeRequest('metaso', 'video', {
      modelKey: 'happywan',
      archetype: { id: 'happywan', modeId: 'first' },
    })
    expect(quoteFinalRequest(brokenSeeded, catalog)).toMatchObject({ kind: 'unknown', reason: 'auto-param' })
  })

  it('P0-8/P1-defaults: wan2.7 720p live-verified rate, wire defaults keep rough("auto-param-default"), and all canonical aliases resolve', () => {
    // wan2.7 & wan2.7-r2v 720p ($0.0664/s verified from live APIMart API)
    expect(priceFromSnapshot({
      vendorKey: 'apimart', kind: 'video', modelId: 'wan2.7', resolution: '720P', durationSec: 5, count: 1, referenceCount: 0,
    }, apimart)).toMatchObject({ kind: 'estimate', usd: expect.closeTo(0.0664 * 5, 6) })
    expect(priceFromSnapshot({
      vendorKey: 'apimart', kind: 'video', modelId: 'wan2.7-r2v', resolution: '720P', durationSec: 5, count: 1, referenceCount: 0,
    }, apimart)).toMatchObject({ kind: 'estimate', usd: expect.closeTo(0.0664 * 5, 6) })

    // Omitted resolution / duration use verified wire defaults while staying rough("auto-param-default")
    expect(priceFromSnapshot({
      vendorKey: 'metaso', kind: 'video', modelId: 'MiniMax-H3', count: 1, referenceCount: 0,
    }, metaso)).toMatchObject({ kind: 'rough', basis: 'auto-param-default', credits: expect.closeTo(4 * 6.82, 6) })
    expect(priceFromSnapshot({
      vendorKey: 'apimart', kind: 'image', modelId: 'seedream-5-0-pro', count: 1, referenceCount: 0,
    }, apimart)).toMatchObject({ kind: 'rough', basis: 'auto-param-default', usd: expect.closeTo(0.036, 6) })
    expect(priceFromSnapshot({
      vendorKey: 'apimart', kind: 'video', modelId: 'wan3.0-video', durationSec: 5, count: 1, referenceCount: 0,
    }, apimart)).toMatchObject({ kind: 'rough', basis: 'auto-param-default', usd: expect.closeTo(0.131504 * 5, 6) })
    expect(priceFromSnapshot({
      vendorKey: 'apimart', kind: 'video', modelId: 'veo3.1-fast', resolution: '720p', count: 1, referenceCount: 0,
    }, apimart)).toMatchObject({ kind: 'rough', basis: 'auto-param-default', usd: expect.closeTo(0.075 * 8, 6) })

    // Normalizer guards invalid defaultResolution against unitRates (never crashes parsePriceSnapshot)
    const flatVidu = normalizeApimartModel('viduq4-preview', {
      success: true,
      data: { model_name: 'viduq4-preview', membership: { category: 'video' }, billing_type: 'per_second', paid_price: 0.0912 },
    }, null)
    expect(flatVidu).toMatchObject({ billing: 'per-unit', unitRates: { '*': 0.0912 } })
    expect(flatVidu).not.toHaveProperty('defaultResolution')

    // All key canonical aliases resolve via snapshotModelId
    for (const [alias, target] of [
      ['veo3.1-fast-ext', 'veo3.1-fast'],
      ['veo3.1-lite-ext', 'veo3.1-lite'],
      ['veo3.1-quality-ext', 'veo3.1-quality'],
      ['nano-banana-pro-ext', 'gemini-3-pro-image-preview'],
      ['nano-banana-pro', 'gemini-3-pro-image-preview-official'],
      ['nano-banana-2-ext', 'gemini-3.1-flash-image-preview'],
      ['nano-banana-2', 'gemini-3.1-flash-image-preview-official'],
      ['doubao-seedance-2-6', 'seedance-2-6'],
      ['doubao-seedream-5-0-pro', 'seedream-5-0-pro'],
      ['seedream-5.0-pro', 'seedream-5-0-pro'],
      ['seedream-5.5', 'seedream-5-5'],
      ['kling-v2.6', 'kling-v2-6'],
    ] as const) {
      expect(snapshotModelId(apimart, alias), alias).toBe(target)
    }
  })
})
