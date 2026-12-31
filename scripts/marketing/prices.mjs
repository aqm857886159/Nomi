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
export {
  SNAPSHOT_BREAKDOWN_ALLOWED_AMOUNTS,
  SNAPSHOT_CALCULATOR_ROWS,
  SNAPSHOT_COST_AS_OF,
  SNAPSHOT_COST_DISCLAIMER,
  SNAPSHOT_COST_SUMMARY,
  renderAdCostBreakdown,
} from './snapshot-cost-breakdown.mjs'
import {
  SNAPSHOT_BREAKDOWN_ALLOWED_AMOUNTS,
  SNAPSHOT_CALCULATOR_ROWS,
  SNAPSHOT_COST_AS_OF,
  SNAPSHOT_COST_DISCLAIMER,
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
  <div class="price-scroll"><table><caption class="visually-hidden">${escapeHtml(copy.caption)}</caption><thead><tr><th scope="col">${escapeHtml(copy.model)}</th><th scope="col">${escapeHtml(copy.official)}</th><th scope="col">${escapeHtml(copy.apimart)}</th></tr></thead><tbody>${tr}</tbody></table></div>
  ${withNote ? note(escapeHtml(copy.note)) : ''}
</div>`
}

function renderReferenceOnlyTable(rows, locale, copy, withNote) {
  const tr = rows.map((row) => {
    return `<tr><th scope="row">${escapeHtml(row.label[locale])}<span class="price-unit">${escapeHtml(UNITS[row.unit][locale])}</span></th><td class="price-apimart">${escapeHtml(row.apimart)}</td></tr>`
  }).join('')
  return `<div class="price-table" data-price-table data-checked="${PRICE_CHECKED}">
  <div class="price-scroll"><table><caption class="visually-hidden">${escapeHtml(copy.refCaption)}</caption><thead><tr><th scope="col">${escapeHtml(copy.model)}</th><th scope="col">${escapeHtml(copy.apimart)}</th></tr></thead><tbody>${tr}</tbody></table></div>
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
  <div class="price-scroll"><table><caption class="visually-hidden">${escapeHtml(copy.caption)}</caption><thead><tr><th scope="col">${escapeHtml(copy.model)}</th><th scope="col">${escapeHtml(copy.official)}</th><th scope="col">${escapeHtml(copy.apimart)}</th></tr></thead><tbody>${body}</tbody></table></div>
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
      durations: row.durations,
    })
  }
  const videos = Object.freeze(rows.filter((row) => row.unit === 'second').map(toEntry).filter(Boolean))
  const images = Object.freeze(rows.filter((row) => row.unit === 'image').map(toEntry).filter(Boolean))
  const music = rows.filter((row) => row.unit === 'generation').map(toEntry).find(Boolean) ?? null
  return Object.freeze({ videos, images, music })
}

export const CALCULATOR_CATALOG = buildCalculatorCatalog(SNAPSHOT_CALCULATOR_ROWS)

export const CALCULATOR_PRESETS = Object.freeze([
  Object.freeze({ id: 'p15', shots: 3, secs: 5, label: Object.freeze({ 'zh-CN': '15 秒广告', en: '15s ad', ja: '15秒の広告' }) }),
  Object.freeze({ id: 'p30', shots: 6, secs: 5, label: Object.freeze({ 'zh-CN': '30 秒广告', en: '30s ad', ja: '30秒の広告' }) }),
  Object.freeze({ id: 'p60', shots: 12, secs: 5, label: Object.freeze({ 'zh-CN': '60 秒产品片', en: '60s product video', ja: '60秒の商品動画' }) }),
  Object.freeze({ id: 'p180', shots: 36, secs: 5, label: Object.freeze({ 'zh-CN': '3 分钟漫剧一集', en: '3-min episode', ja: '3分のドラマ1話' }) }),
  Object.freeze({ id: 'custom', shots: null, secs: null, label: Object.freeze({ 'zh-CN': '自定义', en: 'Custom' }) }),
])

export const CALCULATOR_MUSIC_TRACKS = 3

export const CALCULATOR_DEFAULT_STATE = Object.freeze({
  preset: 'p30',
  shots: 6,
  secs: 5,
  takes: 2,
  video: 'kling-3-720p',
  image: 'seedream-5-5-2k',
  music: false,
  musicTracks: CALCULATOR_MUSIC_TRACKS,
})

export function calculatorInteger(value) {
  const number = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value
  if (!Number.isSafeInteger(number) || number < 1) throw new Error('Invalid calculator numeric inputs')
  return number
}

export function calculatorSeconds(seconds, durations) {
  return durations?.reduce((best, n) => Math.abs(n - seconds) < Math.abs(best - seconds) ? n : best) ?? seconds
}

export function computeCalculatorEstimate(input, catalog = CALCULATOR_CATALOG) {
  const shots = calculatorInteger(input.shots)
  const takes = calculatorInteger(input.takes)
  const video = catalog.videos.find((item) => item.id === input.video)
  if (!video) throw new Error(`Unknown calculator video model: ${input.video}`)
  const secs = calculatorSeconds(calculatorInteger(input.secs), video.durations)
  let image = null
  if (input.image && input.image !== 'none') {
    image = catalog.images.find((item) => item.id === input.image)
    if (!image) throw new Error(`Unknown calculator image model: ${input.image}`)
  }
  const useMusic = Boolean(input.music && catalog.music)
  const musicTracks = useMusic ? calculatorInteger(input.musicTracks ?? CALCULATOR_MUSIC_TRACKS) : 0
  const videoCost = shots * secs * takes * video.rate
  const imageCost = image ? shots * takes * image.rate : 0
  const musicCost = useMusic ? musicTracks * catalog.music.rate : 0
  const total = videoCost + imageCost + musicCost
  const seconds = shots * secs
  const perSecond = total / seconds
  const fmt = (n) => `$${n.toFixed(2)}`
  return {
    shots,
    secs,
    takes,
    seconds,
    video,
    image,
    music: useMusic ? catalog.music : null,
    musicTracks,
    videoCost,
    imageCost,
    musicCost,
    total,
    perSecond,
    formatted: {
      total: fmt(total),
      perSecond: fmt(perSecond),
      videoCost: fmt(videoCost),
      imageCost: fmt(imageCost),
      musicCost: fmt(musicCost),
    },
  }
}

export const CALCULATOR_DEFAULT_ESTIMATE = Object.freeze(computeCalculatorEstimate(CALCULATOR_DEFAULT_STATE))

/** 计算器与 30 秒广告拆解表公用的允许金额集合：全部来自 electron/catalog/priceSnapshot.json 现算。 */
export const CALCULATOR_ALLOWED_AMOUNTS = Object.freeze([
  ...new Set([
    ...SNAPSHOT_BREAKDOWN_ALLOWED_AMOUNTS,
    CALCULATOR_DEFAULT_ESTIMATE.formatted.total,
    CALCULATOR_DEFAULT_ESTIMATE.formatted.perSecond,
    CALCULATOR_DEFAULT_ESTIMATE.formatted.videoCost,
    ...(CALCULATOR_DEFAULT_ESTIMATE.image ? [CALCULATOR_DEFAULT_ESTIMATE.formatted.imageCost] : []),
    ...(CALCULATOR_DEFAULT_ESTIMATE.music ? [CALCULATOR_DEFAULT_ESTIMATE.formatted.musicCost] : []),
  ]),
])

/** 价格页「拍一条大概多少钱」：只供 /pricing 使用，保持与价格页单价表（PRICE_CHECKED）同源。 */
const PRICING_PAGE_CATALOG = buildCalculatorCatalog(ALL_PRICING_ROWS)
const PRICING_PAGE_EXAMPLE_STATE = Object.freeze({
  shots: 12,
  secs: 5,
  takes: 2,
  video: PRICING_PAGE_CATALOG.videos[0]?.id ?? '',
  image: PRICING_PAGE_CATALOG.images[0]?.id ?? 'none',
  music: Boolean(PRICING_PAGE_CATALOG.music),
  musicTracks: CALCULATOR_MUSIC_TRACKS,
})
const PRICING_PAGE_PRESET_IDS = new Set(['p15', 'p60', 'p180'])
export const PRICE_EXAMPLES = Object.freeze(
  CALCULATOR_PRESETS.filter((preset) => PRICING_PAGE_PRESET_IDS.has(preset.id)).map((preset) => Object.freeze({
    id: preset.id,
    label: preset.label,
    shots: preset.shots,
    total: computeCalculatorEstimate({ ...PRICING_PAGE_EXAMPLE_STATE, shots: preset.shots, secs: preset.secs }, PRICING_PAGE_CATALOG).formatted.total,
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
  const model = VERIFIED_PRICING_ROWS.find((row) => row.id === PRICING_PAGE_EXAMPLE_STATE.video).label[locale]
  return `<section class="price-examples" data-price-examples data-checked="${PRICE_CHECKED}" data-board="pricing.examples">
  <ul>${PRICE_EXAMPLES.map((item) => `<li><span class="price-example-name">${escapeHtml(item.label[locale])}</span><strong>${escapeHtml(item.total)}</strong><span class="price-example-shots">${escapeHtml(copy.shots(item.shots))}</span></li>`).join('')}</ul>
  <p>${escapeHtml(copy.note(model, PRICING_PAGE_EXAMPLE_STATE.takes))}</p>
</section>`
}

const CALCULATOR_COPY = {
  'zh-CN': {
    ariaLabel: '计算器',
    presetLegend: '片型',
    shotsLabel: '镜头数',
    minusShot: '少一镜',
    plusShot: '多一镜',
    secsLabel: '每镜时长',
    secsSuffix: ' 秒',
    takesLabel: '每镜平均生成几次才满意',
    takesSuffix: ' 次',
    videoLegend: '视频模型',
    videoUnit: ' / 秒',
    imageLegend: '关键帧（每镜先出一张图再转视频）',
    imageUnit: ' / 张',
    imageNone: '不出关键帧（文生视频）',
    musicPrefix: '配乐：Suno V6 生成 3 首挑一首（',
    musicSuffix: ' / 首）',
    resultLabel: '这条片预估要花',
    runtimePrefix: '成片 ',
    perSecondPrefix: ' · 每秒约 ',
    videoLine: (shots, secs, takes) => `视频 ${shots} 镜 × ${secs} 秒 × ${takes} 次`,
    imageLine: (shots, takes) => `关键帧 ${shots} 张 × ${takes} 次`,
    musicLine: (tracks) => `配乐 ${tracks} 首`,
    disclaimer: `预估金额，${SNAPSHOT_COST_DISCLAIMER['zh-CN']}`,
    downloadCta: '免费下载 Nomi',
    pricesCta: '看单价与出处',
  },
  en: {
    ariaLabel: 'Cost calculator',
    presetLegend: 'Video format',
    shotsLabel: 'Shots',
    minusShot: 'Decrease shots',
    plusShot: 'Increase shots',
    secsLabel: 'Seconds per shot',
    secsSuffix: 's',
    takesLabel: 'Average takes per shot',
    takesSuffix: '×',
    videoLegend: 'Video model',
    videoUnit: ' / s',
    imageLegend: 'Keyframes (generate an image per shot first)',
    imageUnit: ' / image',
    imageNone: 'No keyframes (text-to-video)',
    musicPrefix: 'Music: Suno V6, 3 tracks to pick one (',
    musicSuffix: ' / track)',
    resultLabel: 'Estimated total for this video',
    runtimePrefix: 'Runtime ',
    perSecondPrefix: ' · ~',
    perSecondSuffix: ' / s',
    videoLine: (shots, secs, takes) => `Video ${shots} shots × ${secs}s × ${takes} takes`,
    imageLine: (shots, takes) => `Keyframes ${shots} images × ${takes} takes`,
    musicLine: (tracks) => `Music ${tracks} tracks`,
    disclaimer: `Estimates only. ${SNAPSHOT_COST_DISCLAIMER.en}`,
    downloadCta: 'Free download Nomi',
    pricesCta: 'See rates & sources',
  },
}

export const CALCULATOR_ESTIMATE_NOTES = SNAPSHOT_COST_DISCLAIMER

export function formatCalculatorDuration(seconds, locale) {
  if (locale === 'zh-CN') {
    return seconds >= 60
      ? `${Math.floor(seconds / 60)} 分${seconds % 60 ? ` ${seconds % 60} 秒` : ''}`
      : `${seconds} 秒`
  }
  return seconds >= 60
    ? `${Math.floor(seconds / 60)} min${seconds % 60 ? ` ${seconds % 60}s` : ''}`
    : `${seconds}s`
}

export function calculatorClientData(locale, catalog = CALCULATOR_CATALOG) {
  const copy = CALCULATOR_COPY[locale]
  if (!copy) throw new Error(`Unknown calculator locale: ${locale}`)
  return {
    locale,
    defaults: CALCULATOR_DEFAULT_STATE,
    presets: CALCULATOR_PRESETS.map((p) => ({ id: p.id, shots: p.shots, secs: p.secs })),
    videos: catalog.videos.map(({ id, rate, durations }) => ({ id, rate, durations })),
    images: [
      ...catalog.images.map((v) => ({ id: v.id, rate: v.rate })),
      { id: 'none', rate: 0 },
    ],
    musicRate: catalog.music?.rate ?? 0,
    musicTracks: CALCULATOR_MUSIC_TRACKS,
  }
}

export function renderPriceCalculator(locale, { catalog = CALCULATOR_CATALOG, state = CALCULATOR_DEFAULT_STATE } = {}) {
  const copy = CALCULATOR_COPY[locale]
  if (!copy) throw new Error(`Unknown calculator locale: ${locale}`)
  const resolvedState = {
    ...state,
    video: catalog.videos.some((v) => v.id === state.video) ? state.video : (catalog.videos[0]?.id ?? ''),
    image: state.image === 'none' || catalog.images.some((v) => v.id === state.image) ? state.image : 'none',
    music: Boolean(state.music && catalog.music),
  }
  const estimate = computeCalculatorEstimate(resolvedState, catalog)
  const durationLabel = formatCalculatorDuration(estimate.seconds, locale)
  const presetButtons = CALCULATOR_PRESETS.map((p) => {
    const active = (estimate.secs === resolvedState.secs ? resolvedState.preset : 'custom') === p.id
    return `<button class="calc-chip${active ? ' is-active' : ''}" type="button" data-calc-preset="${escapeHtml(p.id)}"${p.shots ? ` data-shots="${p.shots}" data-secs="${p.secs}"` : ''} aria-pressed="${active ? 'true' : 'false'}">${escapeHtml(p.label[locale])}</button>`
  }).join('')
  const secButtons = estimate.video.durations.map((n) => {
    const active = estimate.secs === n
    return `<button class="calc-chip${active ? ' is-active' : ''}" type="button" data-calc-secs="${n}" aria-pressed="${active ? 'true' : 'false'}">${n}${escapeHtml(copy.secsSuffix)}</button>`
  }).join('')
  const takeButtons = [1, 2, 3].map((n) => {
    const active = resolvedState.takes === n
    return `<button class="calc-chip${active ? ' is-active' : ''}" type="button" data-calc-takes="${n}" aria-pressed="${active ? 'true' : 'false'}">${n}${escapeHtml(copy.takesSuffix)}</button>`
  }).join('')
  const videoButtons = catalog.videos.map((v) => {
    const active = resolvedState.video === v.id
    return `<button class="calc-option${active ? ' is-active' : ''}" type="button" data-calc-video="${escapeHtml(v.id)}" aria-pressed="${active ? 'true' : 'false'}"><span class="calc-option-name">${escapeHtml(v.label[locale])}</span><span class="calc-option-rate">${escapeHtml(v.apimart)}${escapeHtml(copy.videoUnit)}</span></button>`
  }).join('')
  const imageButtons = [
    ...catalog.images.map((v) => {
      const active = resolvedState.image === v.id
      return `<button class="calc-option${active ? ' is-active' : ''}" type="button" data-calc-image="${escapeHtml(v.id)}" aria-pressed="${active ? 'true' : 'false'}"><span class="calc-option-name">${escapeHtml(v.label[locale])}</span><span class="calc-option-rate">${escapeHtml(v.apimart)}${escapeHtml(copy.imageUnit)}</span></button>`
    }),
    `<button class="calc-option${resolvedState.image === 'none' ? ' is-active' : ''}" type="button" data-calc-image="none" aria-pressed="${resolvedState.image === 'none' ? 'true' : 'false'}"><span class="calc-option-name">${escapeHtml(copy.imageNone)}</span><span class="calc-option-rate">—</span></button>`,
  ].join('')
  const musicRow = catalog.music
    ? `<label class="calc-music" data-board="calculator.music"><input type="checkbox" data-calc-music${resolvedState.music ? ' checked' : ''} /><span>${escapeHtml(copy.musicPrefix)}<span class="calc-mono">${escapeHtml(catalog.music.apimart)}</span>${escapeHtml(copy.musicSuffix)}</span></label>`
    : ''
  const lines = [
    { what: copy.videoLine(estimate.shots, estimate.secs, estimate.takes), cost: estimate.formatted.videoCost },
    ...(estimate.image ? [{ what: copy.imageLine(estimate.shots, estimate.takes), cost: estimate.formatted.imageCost }] : []),
    ...(estimate.music ? [{ what: copy.musicLine(estimate.musicTracks), cost: estimate.formatted.musicCost }] : []),
  ]
  const linesHtml = lines
    .map((line) => `<div class="calc-line"><span class="calc-line-what">${escapeHtml(line.what)}</span><span class="calc-line-cost">${escapeHtml(line.cost)}</span></div>`)
    .join('')
  const perSecondSuffix = copy.perSecondSuffix ? escapeHtml(copy.perSecondSuffix) : ''
  return `<section class="calc-section" aria-label="${escapeHtml(copy.ariaLabel)}" data-price-calculator data-checked="${CALCULATOR_CHECKED}" data-board="calculator.panel">
  <div class="calc-grid">
    <div class="calc-controls">
      <fieldset class="calc-group" data-board="calculator.presets">
        <legend class="calc-label">${escapeHtml(copy.presetLegend)}</legend>
        <div class="calc-chips">${presetButtons}</div>
      </fieldset>
      <div class="calc-inline-row" data-board="calculator.params">
        <div class="calc-param">
          <span class="calc-label" id="calc-shots-label">${escapeHtml(copy.shotsLabel)}</span>
          <div class="calc-stepper" role="group" aria-labelledby="calc-shots-label">
            <button type="button" data-calc-minus aria-label="${escapeHtml(copy.minusShot)}">−</button>
            <span class="calc-stepper-val" data-calc-shots>${estimate.shots}</span>
            <button type="button" data-calc-plus aria-label="${escapeHtml(copy.plusShot)}">+</button>
          </div>
        </div>
        <div class="calc-param">
          <span class="calc-label">${escapeHtml(copy.secsLabel)}</span>
          <div class="calc-chips" data-calc-durations>${secButtons}</div>
        </div>
        <div class="calc-param">
          <span class="calc-label">${escapeHtml(copy.takesLabel)}</span>
          <div class="calc-chips">${takeButtons}</div>
        </div>
      </div>
      <fieldset class="calc-group" data-board="calculator.video-models">
        <legend class="calc-label">${escapeHtml(copy.videoLegend)}</legend>
        <div class="calc-options">${videoButtons}</div>
      </fieldset>
      <fieldset class="calc-group" data-board="calculator.image-models">
        <legend class="calc-label">${escapeHtml(copy.imageLegend)}</legend>
        <div class="calc-options">${imageButtons}</div>
      </fieldset>
      ${musicRow}
    </div>
    <div class="calc-summary" aria-live="polite" data-board="calculator.summary">
      <p class="calc-label">${escapeHtml(copy.resultLabel)}</p>
      <p class="calc-total" data-calc-total>${escapeHtml(estimate.formatted.total)}</p>
      <p class="calc-sub">${escapeHtml(copy.runtimePrefix)}<span data-calc-length>${escapeHtml(durationLabel)}</span>${escapeHtml(copy.perSecondPrefix)}<span class="calc-mono" data-calc-per-second>${escapeHtml(estimate.formatted.perSecond)}</span>${perSecondSuffix}</p>
      <div class="calc-lines" data-calc-lines>${linesHtml}</div>
      ${note(escapeHtml(copy.disclaimer), 'data-board="calculator.disclaimer"')}
      <div class="calc-actions">
        <a class="button primary small" data-download-nomi href="#download-options">${escapeHtml(copy.downloadCta)}</a>
        <a class="button quiet small" href="#prices">${escapeHtml(copy.pricesCta)}</a>
      </div>
    </div>
  </div>
</section>`
}
