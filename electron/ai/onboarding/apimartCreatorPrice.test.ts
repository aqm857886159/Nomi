import { describe, expect, it } from 'vitest'
import { applyBuiltinSeeds } from '../../catalog/seedBuiltins'
import { parsePriceSnapshot } from '../../catalog/priceSnapshotShape'
import priceSnapshotJson from '../../catalog/priceSnapshot.json'
import type { VendorPriceRequest } from '../../shared/contracts/vendorPricePreview'
import { priceFromSnapshot, quoteFinalRequest } from './vendorPricePreview'
import { priceQueryFromRequest, renderFinalPriceRequest } from './vendorPriceRequest'

const vendorKey = 'apimart'
const catalog = applyBuiltinSeeds({ version: 3, vendors: [], models: [], mappings: [], apiKeysByVendor: {} }, '2026-12-27T00:00:00Z').state
const snapshot = parsePriceSnapshot(priceSnapshotJson).vendors.apimart!
const clip = 'https://example.invalid/clip.mp4'
const task = 'task_fixture'
const flux = 'flux-3-video'
const sample = 'flux-3-video-sample'

// 画布在询价 IPC 前清空正文。用原目录选映射、补默认值、走变换，不发送请求。
function video(modelKey: string, modeId: string, params: Record<string, unknown>, id = modelKey): VendorPriceRequest {
  return { vendorKey, request: {
    kind: modeId === 't2v' || modeId === 'sample-final' ? 'text_to_video' : 'image_to_video',
    prompt: '', extras: { modelKey, archetype: { id, modeId }, ...params },
  } }
}

describe('APIMart creator price previews', () => {
  it('retains the visible draft tier after prompt redaction, without changing the submitted request', () => {
    const row = snapshot.models[flux]
    if (row?.billing !== 'per-unit') throw new Error('missing FLUX rates')
    const draft = video(sample, 't2v', { duration: 8 })
    expect(renderFinalPriceRequest(draft, catalog)).toMatchObject({ body: { model: flux, draft: true, resolution: 'hd', prompt: '' } })
    expect(quoteFinalRequest(draft, catalog)).toMatchObject({ kind: 'estimate', usd: 8 * row.unitRates.draft! })
    expect(draft.request.prompt).toBe('')
    const extension = video(sample, 'v2v', { video_urls: [clip], duration: 8 })
    expect(quoteFinalRequest(extension, catalog)).toMatchObject({ kind: 'rough', usd: 8 * row.unitRates['v2v-draft']! })
    const spec = { vendorKey, modelId: flux, kind: 'video' as const, count: 1, durationSec: 8, referenceCount: 0 }
    expect(priceFromSnapshot(spec, snapshot)).toMatchObject({ usd: 8 * row.unitRates.hd! })
  })

  it('keeps the two final-render contracts separate, including 4k and inherited costs', () => {
    const final = video(sample, 'sample-final', { draft_task_id: task, resolution: 'fhd' })
    const seedance = video('doubao-seedance-2.5-sample', 'sample-final',
      { draft_task_id: task, resolution: '4k' }, 'seedance-2.5-apimart-sample')
    expect(renderFinalPriceRequest(final, catalog)).toHaveProperty('body', { model: flux, draft_from_task_id: task, resolution: 'fhd' })
    expect(renderFinalPriceRequest(seedance, catalog)).toHaveProperty('body', { model: 'seedance-2.5', draft_task_id: task, resolution: '4k' })
    expect(quoteFinalRequest(final, catalog)).toMatchObject({ kind: 'unknown', reason: 'not-listed' })
    expect(quoteFinalRequest(seedance, catalog)).toMatchObject({ kind: 'unknown', reason: 'token' })
  })

  it.each(['gemini-omni-1.2-flash', 'gemini-omni-1.2-flash-ext'])('%s counts only added seconds, for either video source', model => {
    for (const source of [{ extend_from_task_id: task }, { referenceVideoUrls: [clip] }, { archetypeInput: { video_urls: ['nomi-local://asset/project-omni/assets/take.mp4'] } }]) {
      const extend = video(model, 'extend', { ...source, duration: 6, resolution: '4k' })
      expect(priceQueryFromRequest(extend, catalog)).toMatchObject({ query: { modelId: model, hasVideoInput: true, durationSec: 6, resolution: '4k' } })
      const row = snapshot.models[model]
      const rate = row?.billing === 'per-unit' ? row.unitRates['4k'] : row?.billing === 'token' ? row.roughEstimate?.unitRates['4k'] : undefined
      if (!rate) throw new Error('missing Omni 4k rate')
      expect(quoteFinalRequest(extend, catalog)).toMatchObject({ kind: 'rough', usd: 6 * rate })
      expect(quoteFinalRequest(video(model, 'edit', source), catalog)).toMatchObject({ kind: 'unknown', reason: 'auto-param' })
    }
    const moderated = video(model, 'extend', { extend_from_task_id: task, duration: 6, nsfw_check: true })
    expect(quoteFinalRequest(moderated, catalog)).toMatchObject({ kind: 'unknown', reason: 'not-listed' })
  })

  it('treats an unrecorded Kling edit without seconds as inheriting the source duration', () => {
    const edit: VendorPriceRequest = { vendorKey, request: { kind: 'image_to_video', prompt: '', extras: {
      modelKey: 'kling-v4', omni_reference_task_type: 'edit', video_urls: [clip],
    } } }
    expect(renderFinalPriceRequest(edit, catalog)).toMatchObject({ body: { omni_reference_task_type: 'edit', video_urls: [clip] } })
    expect(quoteFinalRequest(edit, catalog)).toMatchObject({ kind: 'unknown', reason: 'auto-param' })
  })

  it('does not apply Omni pricing to Muse tasks, or ordinary output rates to Kling video edits', () => {
    const muse = video('muse-video-ext', 'extend', { source_task_id: task, duration: 8 })
    expect(renderFinalPriceRequest(muse, catalog)).toHaveProperty('body.extend_from_task_id', task)
    expect(quoteFinalRequest(muse, catalog)).toMatchObject({ kind: 'unknown', reason: 'not-listed' })
    const edit = video('kling-v4', 'edit', { referenceVideoUrls: [clip] })
    expect(quoteFinalRequest(edit, catalog)).toMatchObject({ kind: 'unknown', reason: 'auto-param' })
    const extend = video('kling-v4', 'extend', { referenceVideoUrls: [clip], duration: 8 })
    expect(priceQueryFromRequest(extend, catalog)).toMatchObject({ query: { durationSec: 8, resolution: '720p' } })
  })

  it('looks up the image tier from exact portrait pixels without inserting a video-style 4k field', () => {
    const key = 'seedream-5-5'
    const portrait: VendorPriceRequest = { vendorKey, request: { kind: 'text_to_image', prompt: '', extras: {
      modelKey: key, archetype: { id: key, modeId: 't2i' }, archetypeInput: { size: '9:16', resolution: '4K' },
    } } }
    const final = renderFinalPriceRequest(portrait, catalog)
    expect(final).toHaveProperty('body.size', '2160x3840')
    expect(final).not.toHaveProperty('body.resolution')
    expect(priceQueryFromRequest(portrait, catalog)).toMatchObject({ query: { modelId: key, resolution: '4K', referenceCount: 0 } })
  })
})
