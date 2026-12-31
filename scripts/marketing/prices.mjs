// 官网唯一能写价格的地方：首页「01 / 价格」、/pricing 定价页、计算器与全部模型详情页均从这里取数。
// APIMart 的价只读 electron/catalog/priceSnapshot.json（和算账页、软件里同一份），这里不再另抄一遍：
//   · VERIFIED_PRICING_ROWS：有厂商官网公开价可比的，展示「官方价（划线）→ APIMart 价」；
//   · REFERENCE_ONLY_ROWS：厂商没有统一公开价的，只写 APIMart 价；
//   · 官方价，和价目快照里没有的两行（GPT Image 2、Suno），是 OFFICIAL_PRICE_CHECKED 那天对着公开页核的，写在本文件里。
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

/** APIMart 单价的核对日期，全站一个。 */
export const PRICE_CHECKED = SNAPSHOT_COST_AS_OF
/** 官方价、和价目快照里没有的那几行的核对日期。 */
export const OFFICIAL_PRICE_CHECKED = '2026-12-12'

const snapshotRates = new Map(SNAPSHOT_CALCULATOR_ROWS.map((row) => [row.id, row.apimart]))
/** 快照里有的读快照；没有的才许在这里手写，带上自己的核对日期。两边都有就报错，免得同一个价写两处。 */
const priced = (row) => {
  const rate = snapshotRates.get(row.id)
  if (Boolean(rate) === Boolean(row.apimart)) throw new Error(`${row.id}：APIMart 价只能有一个来处，快照 ${rate ?? '没有'}，手写 ${row.apimart ?? '没有'}`)
  return Object.freeze({ ...row, apimart: rate ?? row.apimart, checked: rate ? PRICE_CHECKED : OFFICIAL_PRICE_CHECKED })
}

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
    unit: 'second',
    sources: ['https://apimart.ai/zh/model/kling', 'https://kling.ai/document-api/pricing/base/video'],
  },
  {
    id: 'kling-3-1080p',
    slug: 'kling-3-0',
    label: { 'zh-CN': '可灵 3.0 · 1080p 无声', en: 'Kling 3.0 · 1080p silent', ja: 'Kling 3.0 · 1080p 音声なし' },
    official: '$0.112',
    unit: 'second',
    sources: ['https://apimart.ai/zh/model/kling', 'https://kling.ai/document-api/pricing/base/video'],
  },
  {
    id: 'nano-banana-pro-2k',
    slug: 'gemini-image-3-pro',
    label: { 'zh-CN': 'Nano Banana Pro · 1K / 2K', en: 'Nano Banana Pro · 1K / 2K', ja: 'Nano Banana Pro · 1K / 2K' },
    official: '$0.134',
    unit: 'image',
    sources: ['https://apimart.ai/zh/model/nano-banana-pro', 'https://aistudio.google.com/docs/pricing'],
  },
  {
    id: 'nano-banana-pro-4k',
    slug: 'gemini-image-3-pro',
    label: { 'zh-CN': 'Nano Banana Pro · 4K', en: 'Nano Banana Pro · 4K', ja: 'Nano Banana Pro · 4K' },
    official: '$0.24',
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
].map(priced))

/** 定价页与可灵详情页补充的带声规格（§9 同样核对到厂商公开价一致）。 */
export const VERIFIED_PRICING_ROWS = Object.freeze([
  ...PRICE_ROWS.slice(0, 2),
  ...[{
    id: 'kling-3-720p-audio',
    slug: 'kling-3-0',
    label: { 'zh-CN': '可灵 3.0 · 720p 带声', en: 'Kling 3.0 · 720p with audio', ja: 'Kling 3.0 · 720p 音声あり' },
    official: '$0.126',
    unit: 'second',
    sources: ['https://apimart.ai/zh/model/kling', 'https://kling.ai/document-api/pricing/base/video'],
  }, {
    id: 'kling-3-1080p-audio',
    slug: 'kling-3-0',
    label: { 'zh-CN': '可灵 3.0 · 1080p 带声', en: 'Kling 3.0 · 1080p with audio', ja: 'Kling 3.0 · 1080p 音声あり' },
    official: '$0.168',
    unit: 'second',
    sources: ['https://apimart.ai/zh/model/kling', 'https://kling.ai/document-api/pricing/base/video'],
  }].map(priced),
  ...PRICE_ROWS.slice(2),
])

/** 仅核实到 APIMart 公开单价、不带官方价对比的行（§9 规定只写 APIMart 价，不带对比）。 */
export const REFERENCE_ONLY_ROWS = Object.freeze([
  {
    id: 'seedance-2-0-720p',
    slug: 'seedance-2-0',
    label: { 'zh-CN': 'Seedance 2.0 · 720p', en: 'Seedance 2.0 · 720p', ja: 'Seedance 2.0 · 720p' },
    unit: 'second',
    sources: ['https://apimart.ai/zh/model/doubao-seedance-2-0'],
  },
  {
    id: 'seedance-2-5-720p',
    slug: 'seedance-2-5',
    label: { 'zh-CN': 'Seedance 2.5 · 720p', en: 'Seedance 2.5 · 720p', ja: 'Seedance 2.5 · 720p' },
    unit: 'second',
    sources: ['https://apimart.ai/zh/model/doubao-seedance-2-5'],
  },
  {
    id: 'veo3-1-fast-silent',
    slug: 'veo3-1-fast-official',
    label: { 'zh-CN': 'Veo 3.1 Fast · 720p 无声', en: 'Veo 3.1 Fast · 720p silent', ja: 'Veo 3.1 Fast · 720p 音声なし' },
    unit: 'second',
    sources: ['https://apimart.ai/zh/model/veo-3-1'],
  },
  {
    id: 'veo3-1-fast-audio',
    slug: 'veo3-1-fast-official',
    label: { 'zh-CN': 'Veo 3.1 Fast · 720p 带声', en: 'Veo 3.1 Fast · 720p with audio', ja: 'Veo 3.1 Fast · 720p 音声あり' },
    unit: 'second',
    sources: ['https://apimart.ai/zh/model/veo-3-1'],
  },
  {
    id: 'seedream-5-0-lite',
    slug: 'seedream-5-0-lite',
    label: { 'zh-CN': 'Seedream 5.0 lite · 2K–4K', en: 'Seedream 5.0 lite · 2K–4K', ja: 'Seedream 5.0 lite · 2K–4K' },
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
].map(priced))

/** 表里出现的全部金额（门岗用它核对价格块里没有表外数字）。 */
export const PRICE_AMOUNTS = Object.freeze([
  ...VERIFIED_PRICING_ROWS.flatMap((row) => [row.official, row.apimart]),
  ...REFERENCE_ONLY_ROWS.map((row) => row.apimart),
])

const COPY = {
  'zh-CN': { caption: '同样的模型，官方价与 APIMart 价对照', model: '模型', official: '官方价', apimart: 'APIMart 价（预估）' },
  ja: { caption: 'モデル別の公式料金とAPIMart料金の比較', model: 'モデル', official: '公式料金', apimart: 'APIMart概算' },
  en: { caption: 'The same models: official price vs APIMart price', model: 'Model', official: 'Official', apimart: 'APIMart price (est.)' },
}

/** 表下那一句：APIMart 价哪天核的；官方价、和这张表里不在快照的几行，哪天核的。 */
const CHECKED_LINE = {
  'zh-CN': (others) => `APIMart 价核对于 ${PRICE_CHECKED}；${others.join('、')} 核对于 ${OFFICIAL_PRICE_CHECKED}`,
  en: (others) => `APIMart prices checked ${PRICE_CHECKED}; ${new Intl.ListFormat('en').format(others)} checked ${OFFICIAL_PRICE_CHECKED}`,
  ja: (others) => `APIMart料金は${PRICE_CHECKED}、${others.join('・')}は${OFFICIAL_PRICE_CHECKED}に確認`,
}
const OFFICIAL_WORD = { 'zh-CN': '官方价', en: 'official prices', ja: '公式料金' }

export function priceCheckedLine(rows, locale) {
  const names = rows.filter((row) => row.checked !== PRICE_CHECKED).map((row) => row.label[locale].split(' · ')[0])
  return CHECKED_LINE[locale]([OFFICIAL_WORD[locale], ...names])
}

/** 「预估」标在金额列名上：价格块必须带它，门岗按它判（不再逐块要整句说明）。 */
export const PRICE_ESTIMATE_LABELS = Object.freeze(Object.fromEntries(Object.entries(COPY).map(([locale, copy]) => [locale, copy.apimart])))

/** 首页和常见问题里那张短表：五行，都有官方价可比。 */
export function renderPriceTable(locale) {
  const copy = COPY[locale]
  if (!copy) throw new Error(`Unknown price-table locale: ${locale}`)
  const tr = PRICE_ROWS.map((row) => {
    return `<tr><th scope="row">${escapeHtml(row.label[locale])}<span class="price-unit">${escapeHtml(UNITS[row.unit][locale])}</span></th><td class="price-official"><s>${escapeHtml(row.official)}</s></td><td class="price-apimart">${escapeHtml(row.apimart)}</td></tr>`
  }).join('')
  return `<div class="price-table" data-price-table data-checked="${PRICE_CHECKED}">
  <div class="table-wrap"><table><caption class="visually-hidden">${escapeHtml(copy.caption)}</caption><thead><tr><th scope="col">${escapeHtml(copy.model)}</th><th scope="col">${escapeHtml(copy.official)}</th><th scope="col">${escapeHtml(copy.apimart)}</th></tr></thead><tbody>${tr}</tbody></table></div>
  ${note(escapeHtml(priceCheckedLine(PRICE_ROWS, locale)))}
</div>`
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
  ${note(escapeHtml(priceCheckedLine(ALL_PRICING_ROWS, locale)))}
</div>`
}

// ---------------------------------------------------------------------------
// AI 视频成本计算器（与 30 秒广告片拆解表共用 electron/catalog/priceSnapshot.json 唯一来源）
// ---------------------------------------------------------------------------

export const ALL_PRICING_ROWS = Object.freeze([
  ...VERIFIED_PRICING_ROWS,
  ...REFERENCE_ONLY_ROWS,
])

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
  return Object.freeze({ videos, images })
}

export const CALCULATOR_CATALOG = buildCalculatorCatalog(SNAPSHOT_CALCULATOR_ROWS)

/** 常见的片长，都按每镜 5 秒拆。价格页和首页的几个例子也是这几条。 */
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
  imageTakes = 0, imageRate = 0,
}) {
  // 整条都换：每一版的镜头全部重做。只换开头：每多一版只多做一镜。
  const clips = swap === 'opening' ? shots + versions - 1 : shots * versions
  const draft = clips * secs * draftTakes * draftRate
  const final = clips * secs * finalTakes * finalRate
  const images = clips * imageTakes * imageRate
  const total = draft + final + images
  return {
    clips,
    seconds: shots * secs,
    draft,
    final,
    images,
    total,
    perSecond: total / (shots * secs * versions),
    draftedAtFinalRate: clips * secs * (draftTakes + finalTakes) * finalRate + images,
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

/** 「拍一条大概多少钱」（价格页和首页）：就是算账页一打开时的那种拍法，只换片长。同一条片子，两页算出来是同一个数。 */
export const PRICE_EXAMPLES = Object.freeze(CALCULATOR_PRESETS.map((preset) => Object.freeze({
  id: preset.id,
  label: preset.label,
  shots: preset.shots,
  total: formatTotalUsd(estimateFilm(calculatorInput({ ...CALCULATOR_DEFAULT_STATE, shots: preset.shots, secs: preset.secs })).total),
})))

const exampleModel = (kind, id) => CALCULATOR_CATALOG[kind].find((item) => item.id === id).label.en.replace(' · ', ' ')
const EXAMPLE_WAY = Object.freeze({
  ...CALCULATOR_DEFAULT_STATE,
  draft: exampleModel('videos', CALCULATOR_DEFAULT_STATE.draft),
  final: exampleModel('videos', CALCULATOR_DEFAULT_STATE.final),
  image: exampleModel('images', CALCULATOR_DEFAULT_STATE.image),
})
const PRICE_EXAMPLE_COPY = {
  'zh-CN': { shots: (n) => `${n} 个镜头`, way: (w) => `预估：每个镜头先用 ${w.draft} 试 ${w.draftTakes} 次，再用 ${w.final} 出 ${w.finalTakes} 次，加 ${w.imageTakes} 张 ${w.image} 首帧图` },
  en: { shots: (n) => `${n} shots`, way: (w) => `Estimate per shot: ${w.draftTakes} tries on ${w.draft}, ${w.finalTakes} final on ${w.final}, ${w.imageTakes} first frames on ${w.image}` },
  ja: { shots: (n) => `${n}カット`, way: (w) => `概算：1カットにつき${w.draft}で${w.draftTakes}回試し、${w.final}で${w.finalTakes}回仕上げ、最初のフレーム画像は${w.image}で${w.imageTakes}枚` },
}

export function renderPriceExamples(locale) {
  const copy = PRICE_EXAMPLE_COPY[locale]
  if (!copy) throw new Error(`Unknown price-example locale: ${locale}`)
  return `<section class="price-examples" data-price-examples data-checked="${PRICE_CHECKED}" data-board="pricing.examples">
  <ul class="card-grid">${PRICE_EXAMPLES.map((item) => `<li class="card"><h3>${escapeHtml(item.label[locale])}</h3><strong class="price-total t-big">${escapeHtml(item.total)}</strong><span class="card-text">${escapeHtml(copy.shots(item.shots))}</span></li>`).join('')}</ul>
  <p class="price-basis">${escapeHtml(copy.way(EXAMPLE_WAY))}</p>
</section>`
}
