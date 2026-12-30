import { expect, it } from 'vitest'
import { applyBuiltinSeeds } from '../../catalog/seedBuiltins'
import { parsePriceSnapshot } from '../../catalog/priceSnapshotShape'
import priceSnapshotJson from '../../catalog/priceSnapshot.json'
import { priceQueryFromRequest } from './vendorPriceRequest'
import { priceFromSnapshot } from './vendorPricePreview'

it('FLUX 3 视频按实际模式选样片和续拍档，不把转正片估成普通 5 秒', () => {
  const catalog = applyBuiltinSeeds({ version: 3, vendors: [], models: [], mappings: [], apiKeysByVendor: {} }, '2026-12-27T00:00:00Z').state
  const snapshot = parsePriceSnapshot(priceSnapshotJson).vendors.apimart!
  const key = 'flux-3-video'
  const row = snapshot.models[key]
  if (row?.billing !== 'per-unit') throw new Error('Expected a per-second FLUX video price')
  const sample = 'flux-3-video-sample'
  for (const [modelKey, modeId, rate] of [
    [key, 't2v', 'hd'], [sample, 't2v', 'draft'], [key, 'v2v', 'v2v-hd'], [sample, 'v2v', 'v2v-draft'],
  ] as const) {
    const continuation = modeId === 'v2v'
    const outcome = priceQueryFromRequest({ vendorKey: 'apimart', request: {
      kind: continuation ? 'image_to_video' : 'text_to_video', prompt: 'Pan left',
      extras: { modelKey, archetype: { id: modelKey, modeId }, resolution: 'hd', duration: 8,
        ...(continuation ? { video_urls: ['https://example.invalid/input.mp4'] } : {}) },
    } }, catalog, snapshot)
    if (!outcome || !('query' in outcome)) throw new Error('Missing FLUX video tier ' + rate)
    const quote = priceFromSnapshot(outcome.query, snapshot)
    if (quote.kind === 'unknown' || quote.unit !== 'usd') throw new Error('Missing FLUX video quote ' + rate)
    expect(quote.usd).toBeCloseTo(8 * row.unitRates[rate]!, 6)
  }
  expect(priceQueryFromRequest({ vendorKey: 'apimart', request: {
    kind: 'text_to_video', prompt: '', extras: { modelKey: sample, archetype: { id: sample, modeId: 'sample-final' },
      draft_task_id: 'task_fixture', resolution: 'fhd' },
  } }, catalog, snapshot)).toEqual({ reason: 'not-listed' })
})
