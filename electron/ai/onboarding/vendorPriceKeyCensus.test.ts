import { describe, expect, it } from 'vitest'
import { applyBuiltinSeeds } from '../../catalog/seedBuiltins'
import { normalizeApimartCanonicalModelId } from '../../catalog/apimartModelIds'
import { classifyPriceKey } from './vendorPriceRequest'
import { parsePriceSnapshot } from '../../catalog/priceSnapshotShape'
import priceSnapshotJson from '../../catalog/priceSnapshot.json'

// 两种变换都用同一张线上型号别名表。
const wireModel = (m: { modelKey?: string; create?: { request_transform?: string } }) => {
  const transform = m.create?.request_transform
  return transform === 'apimart-canonical-model-id' || transform === 'apimart-omni-flash-ext-contract'
    ? String((normalizeApimartCanonicalModelId({ model: m.modelKey }) as { model: string }).model) : String(m.modelKey)
}
// 和约价运行时同一份入仓快照：价目行上的 unquotableFlags（如 Seedance 2.6 的 web_search）也算归类过。
const snapshot = parsePriceSnapshot(priceSnapshotJson).vendors.apimart ?? null

// 普查内置目录的文生图、文生视频和图生视频映射，所有请求体模板键都必须被约价登记过。
// 用模板键（create.body 的键）而不是按默认参数渲染：渲染会丢掉没填的可选键，覆盖不全（渲染出的键是模板键的子集）。
// 目录新加一个键、这里没人归类，约价会悄悄变成「不报价」——这条在 CI 先红，点名是哪个模型哪个键。
describe('every priced image and video template key is classified for price quotes', () => {
  const catalog = applyBuiltinSeeds({ version: 3, vendors: [], models: [], mappings: [], apiKeysByVendor: {} }, '2026-11-08T00:00:00Z').state
  // 覆盖所有内置图片与视频模板（含改图 / 放大 / 图层分离），避免新加键在改图路径漏登记。
  const priced = (m: (typeof catalog.mappings)[number]) => m.taskKind === 'text_to_image' || m.taskKind === 'text_to_video'
    || m.taskKind === 'image_to_video' || m.taskKind === 'image_edit'
  const rows = catalog.mappings.filter(m => m.vendorKey === 'apimart' && priced(m) && m.create)
  it('covers a real catalog (not an empty loop)', () => {
    expect(rows.filter(m => m.taskKind !== 'image_to_video').length).toBeGreaterThan(40)
    expect(rows.filter(m => m.taskKind === 'image_to_video').length).toBeGreaterThanOrEqual(33)
    expect(rows.filter(m => m.taskKind === 'image_edit').length).toBeGreaterThanOrEqual(10)
  })
  it('reads image, video and audio inputs as query fields', () => {
    for (const key of ['first_frame_image', 'last_frame_image', 'image_with_roles', 'img_references', 'video_urls', 'audio_urls']) {
      expect(classifyPriceKey('any', key), key).toBe('query')
    }
  })
  it('ignores only the verified mode options across the image-to-video templates', () => {
    const ignored = new Set([
      'wan3.0-video/generation_type',
      'wan3.0-video-prime/generation_type',
      'magi-2.5/omni_reference_task_type',
      'magi-2/omni_reference_task_type',
      'seedance-2.5/omni_reference_task_type',
      'seedance-2-6/omni_reference_task_type',
      'kling-v4/omni_reference_task_type',
      'kling-v4/audio_setting',
      'kling-v4-flash/omni_reference_task_type',
      'kling-v4-flash/audio_setting',
    ])
    const seen = new Set<string>()
    for (const m of rows.filter(m => m.taskKind === 'image_to_video')) {
      const model = wireModel(m)
      for (const key of Object.keys(m.create!.body as object)) {
        if (!['generation_type', 'omni_reference_task_type', 'audio_setting'].includes(key)) continue
        const pair = `${model}/${key}`
        seen.add(pair)
        expect(classifyPriceKey(model, key), pair).toBe(ignored.has(pair) ? 'ignored' : 'unquotable')
      }
    }
    expect(seen.size).toBeGreaterThanOrEqual(14)
    for (const pair of ignored) expect(seen.has(pair), pair).toBe(true)
  })
  it('leaves no unclassified key', () => {
    const unclassified = rows.flatMap(m => Object.keys((m.create!.body ?? {}) as object)
      .filter(key => classifyPriceKey(wireModel(m), key, snapshot) === 'unclassified').map(key => `${m.modelKey} (${m.taskKind}) 的键 ${key}`))
    // 会改价就进 PRICE_QUERY_KEYS 并让查询读出来；核过计费说明不改价进 PRICE_IGNORED_KEYS(_BY_WIRE_MODEL)；说不清进 PRICE_UNQUOTABLE_KEYS。
    expect(unclassified).toEqual([])
  })
})
