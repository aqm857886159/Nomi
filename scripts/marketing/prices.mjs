// 官网唯一能写价格的地方：首页「01 / 价格」、/pricing 定价页、计算器与全部模型详情页均从这里取数。
// 只收 2026-12-12 全量重核过的公开页行：
//   · VERIFIED_PRICING_ROWS：APIMart 标价与厂商官网公开价逐行核对一致，展示「官方价（划线）→ APIMart 价」；
//   · REFERENCE_ONLY_ROWS：厂商未公开统一单价或对照不一致，仅展示「APIMart 价（截至 2026-12-12）」，不做官方价对比；
//   · MODEL_PRICING_BY_SLUG：49 个模型详情页单价与 10 秒 1080P 预估真源（model-pricing.mjs）。
// 别处写报价仍由 check-site-pricing.mjs 拦下，仅放行本模块产出的价格块与计算器块。
export {
  MAX_DURATION_BY_SLUG,
  METASO_PAGE_ALLOWED_AMOUNTS,
  METASO_PRICE_CHECKED,
  METASO_PRICING_BY_SLUG,
  METASO_TABLE_PRICE_NOTES,
  MODEL_PRICE_ESTIMATE_PATTERN,
  MODEL_PAGE_ALLOWED_AMOUNTS,
  MODEL_PRICE_CHECKED,
  MODEL_PRICING_BY_SLUG,
  MODEL_SCORES_PRICE_NOTES,
  MODEL_TABLE_PRICE_NOTES,
  apimartMaxDuration,
  buildMetasoPageAllowedAmounts,
  buildModelPageAllowedAmounts,
  durationColumnsForMax,
  estimateVideo10s1080p,
  getMetasoPricing,
  getModelPricing,
  primaryNonVideoPriceStat,
  renderModelDetailPriceTable,
} from './model-pricing.mjs'
import {
  SNAPSHOT_CALCULATOR_ROWS,
  SNAPSHOT_COST_AS_OF,
  SNAPSHOT_COST_DISCLAIMER,
  SNAPSHOT_TABLE_AMOUNTS,
  formatTotalUsd,
} from './snapshot-cost-breakdown.mjs'
import { note } from './note.mjs'

export const PRICE_CHECKED = '2026-12-12'

const escapeHtml = (value) => String(value)
  .replaceAll('&', '&amp;')
  .replaceAll('<', '&lt;')
  .replaceAll('>', '&gt;')
  .replaceAll('"', '&quot;')
  .replaceAll("'", '&#39;')

const UNITS = Object.freeze({
  second: { 'zh-CN': '每秒', en: 'per second', ja: '1秒あたり' },
  image: { 'zh-CN': '每张', en: 'per image', ja: '1枚あたり' },
  megatoken: { 'zh-CN': '每百万 token', en: 'per 1M tokens', ja: '100万トークンあたり' },
  generation: { 'zh-CN': '每次生成', en: 'per generation', ja: '1回あたり' },
})

/** 首页「01 / 价格」精选 5 行（官方价与厂商官网公开价一致）。 */
export const PRICE_ROWS = Object.freeze([
  {
    id: 'kling-3-720p',
    slug: 'kling-3-0',
    label: { 'zh-CN': '可灵 3.0 · 720p 无声', en: 'Kling 3.0 · 720p silent', ja: 'Kling 3.0 · 720p 音声なし' },
    official: '$0.084',
    apimart: '$0.0672',
    unit: 'second',
    sources: ['https://apimart.ai/zh/model/kling', 'https://kling.ai/document-api/pricing/base/video'],
  },
  {
    id: 'kling-3-1080p',
    slug: 'kling-3-0',
    label: { 'zh-CN': '可灵 3.0 · 1080p 无声', en: 'Kling 3.0 · 1080p silent', ja: 'Kling 3.0 · 1080p 音声なし' },
    official: '$0.112',
    apimart: '$0.0896',
    unit: 'second',
    sources: ['https://apimart.ai/zh/model/kling', 'https://kling.ai/document-api/pricing/base/video'],
  },
  {
    id: 'nano-banana-pro-2k',
    slug: 'gemini-image-3-pro',
    label: { 'zh-CN': 'Nano Banana Pro · 1K / 2K', en: 'Nano Banana Pro · 1K / 2K', ja: 'Nano Banana Pro · 1K / 2K' },
    official: '$0.134',
    apimart: '$0.1072',
    unit: 'image',
    sources: ['https://apimart.ai/zh/model/nano-banana-pro', 'https://aistudio.google.com/docs/pricing'],
  },
  {
    id: 'nano-banana-pro-4k',
    slug: 'gemini-image-3-pro',
    label: { 'zh-CN': 'Nano Banana Pro · 4K', en: 'Nano Banana Pro · 4K', ja: 'Nano Banana Pro · 4K' },
    official: '$0.24',
    apimart: '$0.192',
    unit: 'image',
    sources: ['https://apimart.ai/zh/model/nano-banana-pro', 'https://aistudio.google.com/docs/pricing'],
  },
  {
    id: 'gpt-image-2-output',
    slug: 'gpt-image-2',
    label: { 'zh-CN': 'GPT Image 2 · 图片输出', en: 'GPT Image 2 · image output', ja: 'GPT Image 2 · 画像出力' },
    official: '$30.00',
    apimart: '$24.00',
    unit: 'megatoken',
    sources: ['https://apimart.ai/zh/model/gpt-image-2', 'https://developers.openai.com/api/docs/pricing'],
  },
])

/** 定价页与可灵详情页补充的带声规格（§9 同样核对到厂商公开价一致）。 */
export const VERIFIED_PRICING_ROWS = Object.freeze([
  ...PRICE_ROWS.slice(0, 2),
  {
    id: 'kling-3-720p-audio',
    slug: 'kling-3-0',
    label: { 'zh-CN': '可灵 3.0 · 720p 带声', en: 'Kling 3.0 · 720p with audio', ja: 'Kling 3.0 · 720p 音声あり' },
    official: '$0.126',
    apimart: '$0.1008',
    unit: 'second',
    sources: ['https://apimart.ai/zh/model/kling', 'https://kling.ai/document-api/pricing/base/video'],
  },
  {
    id: 'kling-3-1080p-audio',
    slug: 'kling-3-0',
    label: { 'zh-CN': '可灵 3.0 · 1080p 带声', en: 'Kling 3.0 · 1080p with audio', ja: 'Kling 3.0 · 1080p 音声あり' },
    official: '$0.168',
    apimart: '$0.1344',
    unit: 'second',
    sources: ['https://apimart.ai/zh/model/kling', 'https://kling.ai/document-api/pricing/base/video'],
  },
  ...PRICE_ROWS.slice(2),
])

/** 仅核实到 APIMart 公开单价、不带官方价对比的行（§9 规定只写 APIMart 价，不带对比）。 */
export const REFERENCE_ONLY_ROWS = Object.freeze([
  {
    id: 'seedance-2-0-720p',
    slug: 'seedance-2-0',
    label: { 'zh-CN': 'Seedance 2.0 · 720p', en: 'Seedance 2.0 · 720p', ja: 'Seedance 2.0 · 720p' },
    apimart: '$0.142',
    unit: 'second',
    sources: ['https://apimart.ai/zh/model/doubao-seedance-2-0'],
  },
  {
    id: 'seedance-2-5-720p',
    slug: 'seedance-2-5',
    label: { 'zh-CN': 'Seedance 2.5 · 720p', en: 'Seedance 2.5 · 720p', ja: 'Seedance 2.5 · 720p' },
    apimart: '$0.216',
    unit: 'second',
    sources: ['https://apimart.ai/zh/model/doubao-seedance-2-5'],
  },
  {
    id: 'veo3-1-fast-silent',
    slug: 'veo3-1-fast-official',
    label: { 'zh-CN': 'Veo 3.1 Fast · 720p 无声', en: 'Veo 3.1 Fast · 720p silent', ja: 'Veo 3.1 Fast · 720p 音声なし' },
    apimart: '$0.064',
    unit: 'second',
    sources: ['https://apimart.ai/zh/model/veo-3-1'],
  },
  {
    id: 'veo3-1-fast-audio',
    slug: 'veo3-1-fast-official',
    label: { 'zh-CN': 'Veo 3.1 Fast · 720p 带声', en: 'Veo 3.1 Fast · 720p with audio', ja: 'Veo 3.1 Fast · 720p 音声あり' },
    apimart: '$0.08',
    unit: 'second',
    sources: ['https://apimart.ai/zh/model/veo-3-1'],
  },
  {
    id: 'seedream-5-0-lite',
    slug: 'seedream-5-0-lite',
    label: { 'zh-CN': 'Seedream 5.0 lite · 2K–4K', en: 'Seedream 5.0 lite · 2K–4K', ja: 'Seedream 5.0 lite · 2K–4K' },
    apimart: '$0.028',
    unit: 'image',
    sources: ['https://apimart.ai/zh/model/seedream-5-0-lite'],
  },
  {
    id: 'suno-v6-music',
    slug: 'suno-v6-1',
    label: { 'zh-CN': 'Suno V6.1 · 音乐生成', en: 'Suno V6.1 · music generation', ja: 'Suno V6.1 · 楽曲生成' },
    apimart: '$0.05',
    unit: 'generation',
    sources: ['https://apimart.ai/zh/model/music-api'],
  },
])

/** 表里出现的全部金额（门岗用它核对价格块里没有表外数字）。 */
export const PRICE_AMOUNTS = Object.freeze([
  ...VERIFIED_PRICING_ROWS.flatMap((row) => [row.official, row.apimart]),
  ...REFERENCE_ONLY_ROWS.map((row) => row.apimart),
])

const COPY = {
  'zh-CN': {
    caption: '同样的模型，官方价与 APIMart 价对照',
    refCaption: `更多热门模型 APIMart 参考价（截至 ${PRICE_CHECKED}）`,
    model: '模型',
    official: '官方价',
    apimart: 'APIMart 价（预估）',
    note: `APIMart 价格页 · ${PRICE_CHECKED}`,
  },
  ja: {
    caption: 'モデル別の公式料金とAPIMart料金の比較',
    refCaption: `主要モデルのAPIMart参考料金（${PRICE_CHECKED}時点）`,
    model: 'モデル', official: '公式料金', apimart: `APIMart概算（${PRICE_CHECKED}）`,
    note: `APIMart料金表 · ${PRICE_CHECKED}確認`,
  },
  en: {
    caption: 'The same models: official price vs APIMart price',
    refCaption: `More flagship models: APIMart reference rates (as of ${PRICE_CHECKED})`,
    model: 'Model',
    official: 'Official',
    apimart: 'APIMart price (est.)',
    note: `APIMart pricing page · ${PRICE_CHECKED}`,
  },
}

/** 价格块的出处与核对日期（每块一行，来源与日期只在这里写）。 */
export const PRICE_NOTES = Object.freeze(Object.fromEntries(Object.entries(COPY).map(([locale, copy]) => [locale, copy.note])))
/** 「预估」标在金额列名上：价格块必须带它，门岗按它判（不再逐块要整句说明）。 */
export const PRICE_ESTIMATE_LABELS = Object.freeze(Object.fromEntries(Object.entries(COPY).map(([locale, copy]) => [locale, copy.apimart])))

function renderVerifiedTable(rows, locale, copy, withNote) {
  const tr = rows.map((row) => {
    return `<tr><th scope="row">${escapeHtml(row.label[locale])}<span class="price-unit">${escapeHtml(UNITS[row.unit][locale])}</span></th><td class="price-official"><s>${escapeHtml(row.official)}</s></td><td class="price-apimart">${escapeHtml(row.apimart)}</td></tr>`
  }).join('')
  return `<div class="price-table" data-price-table data-checked="${PRICE_CHECKED}">
  <div class="table-wrap"><table><caption class="visually-hidden">${escapeHtml(copy.caption)}</caption><thead><tr><th scope="col">${escapeHtml(copy.model)}</th><th scope="col">${escapeHtml(copy.official)}</th><th scope="col">${escapeHtml(copy.apimart)}</th></tr></thead><tbody>${tr}</tbody></table></div>
  ${withNote ? note(escapeHtml(copy.note)) : ''}
</div>`
}

function renderReferenceOnlyTable(rows, locale, copy, withNote) {
  const tr = rows.map((row) => {
    return `<tr><th scope="row">${escapeHtml(row.label[locale])}<span class="price-unit">${escapeHtml(UNITS[row.unit][locale])}</span></th><td class="price-apimart">${escapeHtml(row.apimart)}</td></tr>`
  }).join('')
  return `<div class="price-table" data-price-table data-checked="${PRICE_CHECKED}">
  <div class="table-wrap"><table><caption class="visually-hidden">${escapeHtml(copy.refCaption)}</caption><thead><tr><th scope="col">${escapeHtml(copy.model)}</th><th scope="col">${escapeHtml(copy.apimart)}</th></tr></thead><tbody>${tr}</tbody></table></div>
  ${withNote ? note(escapeHtml(copy.note)) : ''}
</div>`
}

/** withNote=false：这一页别处已经写了出处与核对日期（价格透明页的「核对出处」折叠、日文表头），表下不再重复。 */
export function renderPriceTable(locale, { full = false, withNote = locale !== 'ja' } = {}) {
  const copy = COPY[locale]
  if (!copy) throw new Error(`Unknown price-table locale: ${locale}`)
  return renderVerifiedTable(full ? VERIFIED_PRICING_ROWS : PRICE_ROWS, locale, copy, withNote)
}

const PRICE_GROUPS = [
  { unit: 'second', label: { 'zh-CN': '视频', en: 'Video', ja: '動画' } },
  { unit: 'image', label: { 'zh-CN': '图片', en: 'Images', ja: '画像' } },
  { unit: 'megatoken', label: null },
  { unit: 'generation', label: { 'zh-CN': '音乐', en: 'Music', ja: '音楽' } },
]

/** 价格页唯一的单价表：全部型号一张表，按用途分组。官方价只有核对过的行才写。 */
export function renderAllPricesTable(locale, modelHref) {
  const copy = COPY[locale]
  if (!copy) throw new Error(`Unknown price-table locale: ${locale}`)
  const rowHtml = (row) => `<tr><th scope="row"><a href="${escapeHtml(modelHref(row.slug))}">${escapeHtml(row.label[locale])}</a></th><td class="price-official">${row.official ? `<s>${escapeHtml(row.official)}</s>` : ''}</td><td class="price-apimart">${escapeHtml(row.apimart)}<span class="price-unit">${escapeHtml(UNITS[row.unit][locale]).replace('トークン', 'トークン\u200b')}</span></td></tr>`
  const body = PRICE_GROUPS.map((group) => {
    const rows = ALL_PRICING_ROWS.filter((row) => row.unit === group.unit).map(rowHtml).join('')
    return `${group.label ? `<tr class="price-group"><th scope="rowgroup" colspan="3">${escapeHtml(group.label[locale])}</th></tr>` : ''}${rows}`
  }).join('')
  return `<div class="price-table" data-price-table data-checked="${PRICE_CHECKED}" data-board="pricing.table">
  <div class="table-wrap"><table><caption class="visually-hidden">${escapeHtml(copy.caption)}</caption><thead><tr><th scope="col">${escapeHtml(copy.model)}</th><th scope="col">${escapeHtml(copy.official)}</th><th scope="col">${escapeHtml(copy.apimart)}</th></tr></thead><tbody>${body}</tbody></table></div>
</div>`
}

export function renderModelPriceCard(slug, locale) {
  const copy = COPY[locale]
  if (!copy) throw new Error(`Unknown price-table locale: ${locale}`)
  const verified = VERIFIED_PRICING_ROWS.filter((row) => row.slug === slug)
  if (verified.length) return renderVerifiedTable(verified, locale, copy)
  const refOnly = REFERENCE_ONLY_ROWS.filter((row) => row.slug === slug)
  if (refOnly.length) return renderReferenceOnlyTable(refOnly, locale, copy)
  return ''
}

// ---------------------------------------------------------------------------
// AI 视频成本计算器（与 30 秒广告片拆解表共用 electron/catalog/priceSnapshot.json 唯一来源）
// ---------------------------------------------------------------------------

export const ALL_PRICING_ROWS = Object.freeze([
  ...VERIFIED_PRICING_ROWS,
  ...REFERENCE_ONLY_ROWS,
])

/** 计算器核对日期：直接读自 electron/catalog/priceSnapshot.json，页面只剩这一份日期。 */
export const CALCULATOR_CHECKED = SNAPSHOT_COST_AS_OF

export function parseUsdRate(amount) {
  const match = /^\$\s*(\d+(?:\.\d+)?)$/.exec(String(amount ?? '').trim())
  if (!match) return Number.NaN
  return Number(match[1])
}

export function buildCalculatorCatalog(rows = SNAPSHOT_CALCULATOR_ROWS) {
  const toEntry = (row) => {
    const rate = parseUsdRate(row.apimart)
    if (!Number.isFinite(rate) || rate <= 0) return null
    return Object.freeze({
      id: row.id,
      slug: row.slug,
      label: row.label,
      apimart: row.apimart,
      rate,
      unit: row.unit,
      lowRes: Boolean(row.lowRes),
    })
  }
  const videos = Object.freeze(rows.filter((row) => row.unit === 'second').map(toEntry).filter(Boolean))
  const images = Object.freeze(rows.filter((row) => row.unit === 'image').map(toEntry).filter(Boolean))
  const music = rows.filter((row) => row.unit === 'generation').map(toEntry).find(Boolean) ?? null
  return Object.freeze({ videos, images, music })
}

export const CALCULATOR_CATALOG = buildCalculatorCatalog(SNAPSHOT_CALCULATOR_ROWS)

/** 常见的片长，都按每镜 5 秒拆。价格页的片型预估也用这几条。 */
export const CALCULATOR_PRESETS = Object.freeze([
  Object.freeze({ id: 'p15', shots: 3, secs: 5, label: Object.freeze({ 'zh-CN': '15 秒广告', en: '15s ad', ja: '15秒の広告' }) }),
  Object.freeze({ id: 'p30', shots: 6, secs: 5, label: Object.freeze({ 'zh-CN': '30 秒广告', en: '30s ad', ja: '30秒の広告' }) }),
  Object.freeze({ id: 'p60', shots: 12, secs: 5, label: Object.freeze({ 'zh-CN': '60 秒产品片', en: '60s product video', ja: '60秒の商品動画' }) }),
  Object.freeze({ id: 'p180', shots: 36, secs: 5, label: Object.freeze({ 'zh-CN': '3 分钟漫剧一集', en: '3-min episode', ja: '3分のドラマ1話' }) }),
])

/** 一打开页面算的那一条：30 秒、一版，低清试两次，再出一次 1080p，每镜两张首帧图。 */
export const CALCULATOR_DEFAULT_STATE = Object.freeze({
  shots: 6,
  secs: 5,
  versions: 1,
  swap: 'all',
  draft: 'seedance-2-0-480p',
  draftTakes: 2,
  final: 'seedance-2-0-1080p',
  finalTakes: 1,
  image: 'seedream-5-5-2k',
  imageTakes: 2,
})

/**
 * 一条片子花多少，全站只有这一个算式：算账页、价格页的片型预估都用它，算账页的脚本把这个函数原样带到浏览器里跑。
 * 所以它不能用到外面的任何东西。
 */
export function estimateFilm({
  shots, secs, versions = 1, swap = 'all',
  draftTakes = 0, draftRate = 0, finalTakes = 0, finalRate = 0,
  imageTakes = 0, imageRate = 0, musicTracks = 0, musicRate = 0,
}) {
  // 整条都换：每一版的镜头全部重做。只换开头：每多一版只多做一镜。
  const clips = swap === 'opening' ? shots + versions - 1 : shots * versions
  const draft = clips * secs * draftTakes * draftRate
  const final = clips * secs * finalTakes * finalRate
  const images = clips * imageTakes * imageRate
  const music = musicTracks * musicRate
  const total = draft + final + images + music
  return {
    clips,
    seconds: shots * secs,
    draft,
    final,
    images,
    total,
    perSecond: total / (shots * secs * versions),
    draftedAtFinalRate: clips * secs * (draftTakes + finalTakes) * finalRate + images + music,
  }
}

/** 选中的模型 → 单价。选了清单里没有的模型直接报错，不当成 0 元算。 */
export function calculatorInput(state, catalog = CALCULATOR_CATALOG) {
  const rateOf = (list, id, kind) => {
    if (id === 'none') return 0
    const entry = list.find((item) => item.id === id)
    if (!entry) throw new Error(`Unknown calculator ${kind} model: ${id}`)
    return entry.rate
  }
  return {
    ...state,
    draftTakes: state.draft === 'none' ? 0 : state.draftTakes,
    draftRate: rateOf(catalog.videos, state.draft, 'video'),
    finalRate: rateOf(catalog.videos, state.final, 'video'),
    imageRate: rateOf(catalog.images, state.image, 'image'),
  }
}

const defaultEstimate = estimateFilm(calculatorInput(CALCULATOR_DEFAULT_STATE))

/** 门岗用：算账页刚打开时能出现的金额，全部现算。 */
export const CALCULATOR_ALLOWED_AMOUNTS = Object.freeze([
  ...new Set([
    ...SNAPSHOT_TABLE_AMOUNTS,
    ...['draft', 'final', 'images', 'total', 'perSecond', 'draftedAtFinalRate'].map((key) => formatTotalUsd(defaultEstimate[key])),
  ]),
])

export const CALCULATOR_ESTIMATE_NOTES = SNAPSHOT_COST_DISCLAIMER

/** 价格页「拍一条大概多少钱」：只供 /pricing 使用，保持与价格页单价表（PRICE_CHECKED）同源。 */
const PRICING_PAGE_CATALOG = buildCalculatorCatalog(ALL_PRICING_ROWS)
const EXAMPLE_VIDEO = PRICING_PAGE_CATALOG.videos[0]
const EXAMPLE_TAKES = 2
const PRICING_PAGE_PRESET_IDS = new Set(['p15', 'p60', 'p180'])
export const PRICE_EXAMPLES = Object.freeze(
  CALCULATOR_PRESETS.filter((preset) => PRICING_PAGE_PRESET_IDS.has(preset.id)).map((preset) => Object.freeze({
    id: preset.id,
    label: preset.label,
    shots: preset.shots,
    total: formatTotalUsd(estimateFilm({
      shots: preset.shots,
      secs: preset.secs,
      finalTakes: EXAMPLE_TAKES,
      finalRate: EXAMPLE_VIDEO.rate,
      imageTakes: EXAMPLE_TAKES,
      imageRate: PRICING_PAGE_CATALOG.images[0]?.rate ?? 0,
      musicTracks: 3,
      musicRate: PRICING_PAGE_CATALOG.music?.rate ?? 0,
    }).total),
  })),
)

const PRICE_EXAMPLE_COPY = {
  'zh-CN': { shots: (n) => `${n} 个镜头`, note: (model, takes) => `预估：${model}，每个镜头出 ${takes} 次，含首帧图和配乐` },
  en: { shots: (n) => `${n} shots`, note: (model, takes) => `Estimate: ${model}, ${takes} takes per shot, first frames and music included` },
  ja: { shots: (n) => `${n}カット`, note: (model, takes) => `概算：${model}、各カット${takes}回生成、最初のフレーム画像と音楽を含む` },
}

export function renderPriceExamples(locale) {
  const copy = PRICE_EXAMPLE_COPY[locale]
  if (!copy) throw new Error(`Unknown price-example locale: ${locale}`)
  const model = VERIFIED_PRICING_ROWS.find((row) => row.id === EXAMPLE_VIDEO.id).label[locale]
  return `<section class="price-examples" data-price-examples data-checked="${PRICE_CHECKED}" data-board="pricing.examples">
  <ul class="card-grid">${PRICE_EXAMPLES.map((item) => `<li class="card"><h3>${escapeHtml(item.label[locale])}</h3><strong class="price-total t-big">${escapeHtml(item.total)}</strong><span class="card-text">${escapeHtml(copy.shots(item.shots))}</span></li>`).join('')}</ul>
  <p class="price-basis">${escapeHtml(copy.note(model, EXAMPLE_TAKES))}</p>
</section>`
}
