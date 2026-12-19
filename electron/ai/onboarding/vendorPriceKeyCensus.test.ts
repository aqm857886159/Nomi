import { describe, expect, it } from 'vitest'
import { applyBuiltinSeeds } from '../../catalog/seedBuiltins'
import { normalizeApimartCanonicalModelId } from '../../catalog/apimartModelIds'
import { classifyPriceKey } from './vendorPriceRequest'
import { parsePriceSnapshot } from '../../catalog/priceSnapshotShape'
import priceSnapshotJson from '../../catalog/priceSnapshot.json'

// 线上模型名：和约价运行时一样，带规范化变换的映射先过 normalizeApimartCanonicalModelId。
const wireModel = (m: { modelKey?: string; create?: unknown }) =>
  (m.create as { request_transform?: string } | undefined)?.request_transform === 'apimart-canonical-model-id'
    ? String((normalizeApimartCanonicalModelId({ model: m.modelKey }) as { model: string }).model) : String(m.modelKey)
// 和约价运行时同一份入仓快照：价目行上的 unquotableFlags（如 Seedance 2.6 的 web_search）也算归类过。
const snapshot = parsePriceSnapshot(priceSnapshotJson).vendors.apimart ?? null
const catalog = applyBuiltinSeeds({ version: 3, vendors: [], models: [], mappings: [], apiKeysByVendor: {} }, '2026-11-08T00:00:00Z').state
type Mapping = (typeof catalog.mappings)[number]
/** 一组映射的请求体模板键里没人归类的：[线上型号, 键名, 映射 id]。 */
const unclassifiedKeys = (rows: readonly Mapping[]): Array<readonly [string, string, string]> => rows.flatMap(m =>
  Object.keys((m.create?.body ?? {}) as object)
    .filter(key => classifyPriceKey(wireModel(m), key, snapshot) === 'unclassified')
    .map(key => [wireModel(m), key, m.id] as const))

// 普查：内置目录里 APIMart 每个文生图 / 文生视频映射的请求体模板键，每个都必须被约价登记过。
// 用模板键（create.body 的键）而不是按默认参数渲染：渲染会丢掉没填的可选键，覆盖不全（渲染出的键是模板键的子集）。
// 目录新加一个键、这里没人归类，约价会悄悄变成「不报价」——这条在 CI 先红，点名是哪个模型哪个键。
describe('every request-body key of APIMart text-to-image / text-to-video mappings is classified for price quotes', () => {
  // 改图里只有图层分离报价（body 读 layer_decomposition 的那几条），它们的键也必须都登记过。
  const priced = (m: (typeof catalog.mappings)[number]) => m.taskKind === 'text_to_image' || m.taskKind === 'text_to_video'
    || (m.taskKind === 'image_edit' && Object.keys((m.create?.body ?? {}) as object).includes('layer_decomposition'))
  const rows = catalog.mappings.filter(m => m.vendorKey === 'apimart' && priced(m) && m.create)
  it('covers a real catalog (not an empty loop)', () => {
    expect(rows.length).toBeGreaterThan(40)
    expect(rows.filter(m => m.taskKind === 'image_edit').map(m => m.modelKey).sort()).toEqual(['doubao-seedream-5-0-pro', 'seedream-5-5'])
  })
  it('leaves no unclassified key', () => {
    const unclassified = unclassifiedKeys(rows).map(([wire, key, id]) => `${wire} (${id}) 的键 ${key}`)
    // 会改价就进 PRICE_QUERY_KEYS 并让查询读出来；核过计费说明不改价进 PRICE_IGNORED_KEYS(_BY_WIRE_MODEL)；说不清进 PRICE_UNQUOTABLE_KEYS。
    expect(unclassified).toEqual([])
  })
})

// 图生视频（2026-12-20 起）：12-15 带参考图的请求也去问价目，普查当时没跟着扩，首帧 / 尾帧键没人归类，整条请求「估不出」。
// 现有缺口写成下面这张基线，只减不增：新映射带进一个没人归类的键当场红；按计费文档清掉一个缺口，就要从基线删掉那一行（不删也红）。
// 每行 = [线上型号（PRICE_IGNORED_KEYS_BY_WIRE_MODEL 的键）, 请求体键名, 出自哪条目录映射]。清零做法：读该型号官方计费段，
// 不改价的按线上型号登记进 PRICE_IGNORED_KEYS_BY_WIRE_MODEL（注释写出处），改价的进 PRICE_QUERY_KEYS 并让询价读出来，说不清的进 PRICE_UNQUOTABLE_KEYS。
const IMAGE_TO_VIDEO_UNCLASSIFIED_BASELINE: ReadonlyArray<readonly [string, string, string]> = [
  ['kling-3.0-turbo', 'first_frame_image', 'seed-apimart-kling-3.0-turbo-image_to_video'],
  ['happyhorse-1.1', 'first_frame_image', 'seed-apimart-happyhorse-1.1-image_to_video'],
  ['veo3.1-fast', 'generation_type', 'seed-apimart-veo-3.1-image_to_video'],
  ['seedance-2.0', 'image_with_roles', 'seed-apimart-seedance-2-apimart-image_to_video'],
  ['seedance-2.5', 'image_with_roles', 'seed-apimart-seedance-2.5-apimart-image_to_video'],
  ['seedance-2.5', 'omni_reference_task_type', 'seed-apimart-seedance-2.5-apimart-image_to_video'],
  ['seedance-2.5', 'image_with_roles', 'seed-apimart-seedance-2.5-apimart-sample-image_to_video'],
  ['seedance-2.5', 'omni_reference_task_type', 'seed-apimart-seedance-2.5-apimart-sample-image_to_video'],
  ['MiniMax-H3', 'first_frame_image', 'seed-apimart-minimax-h3-apimart-image_to_video'],
  ['MiniMax-H3', 'last_frame_image', 'seed-apimart-minimax-h3-apimart-image_to_video'],
  ['wan2.7', 'image_with_roles', 'seed-apimart-wan-2.7-image_to_video'],
  ['wan3.0-video', 'generation_type', 'seed-apimart-wan-3.0-apimart-image_to_video'],
  ['wan3.0-video', 'image_with_roles', 'seed-apimart-wan-3.0-apimart-image_to_video'],
  ['MiniMax-Hailuo-2.3', 'first_frame_image', 'seed-apimart-hailuo-2.3-image_to_video'],
  ['Omni-Flash-Ext', 'generation_type', 'seed-apimart-omni-flash-ext-image_to_video'],
  ['magi-2', 'omni_reference_task_type', 'seed-apimart-magi-2-image_to_video'],
  ['magi-2', 'first_frame_image', 'seed-apimart-magi-2-image_to_video'],
  ['magi-2', 'last_frame_image', 'seed-apimart-magi-2-image_to_video'],
  ['kling-v4-flash', 'first_frame_image', 'seed-apimart-kling-v4-flash-image_to_video'],
  ['kling-v4-flash', 'omni_reference_task_type', 'seed-apimart-kling-v4-flash-image_to_video'],
  ['kling-v4-flash', 'audio_setting', 'seed-apimart-kling-v4-flash-image_to_video'],
  ['MiniMax-H3-Max', 'first_frame_image', 'seed-apimart-minimax-h3-max-image_to_video'],
  ['MiniMax-H3-Max', 'last_frame_image', 'seed-apimart-minimax-h3-max-image_to_video'],
  ['pixverse-v6', 'first_frame_image', 'seed-apimart-pixverse-v6-image_to_video'],
  ['pixverse-v6', 'last_frame_image', 'seed-apimart-pixverse-v6-image_to_video'],
  ['wan3.0-video-prime', 'generation_type', 'seed-apimart-wan-3.0-prime-apimart-image_to_video'],
  ['wan3.0-video-prime', 'image_with_roles', 'seed-apimart-wan-3.0-prime-apimart-image_to_video'],
  ['happywan', 'generation_type', 'seed-apimart-happywan-image_to_video'],
  ['happywan', 'omni_reference_task_type', 'seed-apimart-happywan-image_to_video'],
  ['happywan', 'image_with_roles', 'seed-apimart-happywan-image_to_video'],
  ['happywan-prime', 'generation_type', 'seed-apimart-happywan-prime-image_to_video'],
  ['happywan-prime', 'omni_reference_task_type', 'seed-apimart-happywan-prime-image_to_video'],
  ['happywan-prime', 'image_with_roles', 'seed-apimart-happywan-prime-image_to_video'],
  ['veo3.1-fast-official', 'first_frame_image', 'seed-apimart-veo3.1-fast-official-image_to_video'],
  ['veo3.1-fast-official', 'last_frame_image', 'seed-apimart-veo3.1-fast-official-image_to_video'],
  ['veo3.1-quality-official', 'first_frame_image', 'seed-apimart-veo3.1-quality-official-image_to_video'],
  ['veo3.1-quality-official', 'last_frame_image', 'seed-apimart-veo3.1-quality-official-image_to_video'],
  ['viduq4-preview', 'first_frame_image', 'seed-apimart-viduq4-preview-image_to_video'],
  ['viduq4-preview', 'image_with_roles', 'seed-apimart-viduq4-preview-image_to_video'],
  ['gemini-omni-1.2-flash', 'first_frame_image', 'seed-apimart-gemini-omni-1.2-flash-image_to_video'],
  ['gemini-omni-1.2-flash', 'last_frame_image', 'seed-apimart-gemini-omni-1.2-flash-image_to_video'],
  ['gemini-omni-1.2-flash', 'omni_reference_task_type', 'seed-apimart-gemini-omni-1.2-flash-image_to_video'],
  ['gemini-omni-1.2-flash-ext', 'first_frame_image', 'seed-apimart-gemini-omni-1.2-flash-ext-image_to_video'],
  ['gemini-omni-1.2-flash-ext', 'last_frame_image', 'seed-apimart-gemini-omni-1.2-flash-ext-image_to_video'],
  ['gemini-omni-1.2-flash-ext', 'omni_reference_task_type', 'seed-apimart-gemini-omni-1.2-flash-ext-image_to_video'],
]
const asLine = ([wire, key, id]: readonly [string, string, string]) => `${wire} · ${key} · ${id}`

describe('APIMart image-to-video request-body keys: unclassified ones only shrink (baseline)', () => {
  const rows = catalog.mappings.filter(m => m.vendorKey === 'apimart' && m.taskKind === 'image_to_video' && m.create)
  const baseline = new Set(IMAGE_TO_VIDEO_UNCLASSIFIED_BASELINE.map(asLine))
  const current = new Set(unclassifiedKeys(rows).map(asLine))
  it('covers a real catalog (not an empty loop)', () => {
    expect(rows.length).toBeGreaterThan(30)
    expect(baseline.size).toBe(IMAGE_TO_VIDEO_UNCLASSIFIED_BASELINE.length)
  })
  it('adds no new unclassified key outside the baseline', () => {
    expect([...current].filter(line => !baseline.has(line))).toEqual([])
  })
  it('drops baseline rows that are classified now (the baseline never grows back)', () => {
    expect([...baseline].filter(line => !current.has(line))).toEqual([])
  })
  it('counterexample: a mapping that brings in a key nobody classified is named', () => {
    const kling = rows.find(m => m.modelKey === 'kling-v4')!
    const widened = { ...kling, create: { ...kling.create!, body: { ...(kling.create!.body as object), brand_new_key: 'x' } } }
    expect(unclassifiedKeys([widened]).map(asLine).filter(line => !baseline.has(line))).toEqual([`kling-v4 · brand_new_key · ${kling.id}`])
  })
})
