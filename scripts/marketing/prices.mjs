// 官网唯一能写价格的地方：首页、常见问题、价格页和全部模型详情页都从这里取数。
// 只写单价。官网不替人把一条片子加成一个总价：用哪个模型、什么清晰度、重做几次，写的人猜不到（用户 2026-12-31 定）。
//   · APIMart 的价只读 electron/catalog/priceSnapshot.json（和软件里同一份），这里不另抄；
//   · 官方价，和快照里没有的两行（GPT Image 2、Suno），是 OFFICIAL_PRICE_CHECKED 那天对着公开页核的，写在本文件里；
//   · 模型详情页的单价另有一份清单（model-pricing.mjs）。
// 别处写报价由 check-site-pricing.mjs 拦下，只放行本模块产出的价格块。
// 当数据引入：文档站会把这个文件打包挪位置，按文件路径去读会找不着。
import rawSnapshot from '../../electron/catalog/priceSnapshot.json' with { type: 'json' }
import { parseModelUsdRate } from './model-pricing.mjs'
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
import { note } from './note.mjs'

export const GUIDE_RATE_VENDOR = 'apimart'
const apimart = rawSnapshot.vendors?.[GUIDE_RATE_VENDOR]
if (!apimart?.asOf || !apimart?.models) throw new Error('electron/catalog/priceSnapshot.json 缺少 vendors.apimart.asOf 或 models')
/** APIMart 单价的核对日期，全站一个。 */
export const PRICE_CHECKED = apimart.asOf
/** 官方价、和价目快照里没有的那几行的核对日期。 */
export const OFFICIAL_PRICE_CHECKED = '2026-12-12'

// 价格页和跨型号比较统一按美元显示单价，保留 2–4 位小数。原始快照仍供软件按完整精度取价。
const snapshotRateDisplay = new Intl.NumberFormat('en-US', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 4,
  useGrouping: false,
})

/** 从快照取价并按官网展示精度格式化。 */
function snapshotRate([modelId, tier]) {
  const entry = apimart.models[modelId]
  const rate = entry?.unitRates?.[tier] ?? entry?.roughEstimate?.unitRates?.[tier]
  if (!Number.isFinite(rate) || rate <= 0) throw new Error(`priceSnapshot.json 找不到 ${modelId} 的档位 ${tier}`)
  return `$${snapshotRateDisplay.format(rate)}`
}

/** `snapshot` = 快照里的 [模型, 档位]；快照里没有的行才手写 `apimart`，日期是手核那天。 */
const priced = ({ snapshot, ...row }) => Object.freeze(snapshot
  ? { ...row, apimart: snapshotRate(snapshot), checked: PRICE_CHECKED }
  : { ...row, checked: OFFICIAL_PRICE_CHECKED })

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
    snapshot: ['kling-v3', 'std'],
    slug: 'kling-3-0',
    label: { 'zh-CN': '可灵 3.0 · 720p 无声', en: 'Kling 3.0 · 720p silent', ja: 'Kling 3.0 · 720p 音声なし' },
    official: '$0.084',
    unit: 'second',
    sources: ['https://apimart.ai/zh/model/kling', 'https://kling.ai/document-api/pricing/base/video'],
  },
  {
    id: 'kling-3-1080p',
    snapshot: ['kling-v3', 'pro'],
    slug: 'kling-3-0',
    label: { 'zh-CN': '可灵 3.0 · 1080p 无声', en: 'Kling 3.0 · 1080p silent', ja: 'Kling 3.0 · 1080p 音声なし' },
    official: '$0.112',
    unit: 'second',
    sources: ['https://apimart.ai/zh/model/kling', 'https://kling.ai/document-api/pricing/base/video'],
  },
  {
    id: 'nano-banana-pro-2k',
    snapshot: ['gemini-3-pro-image-preview-official', 'default'],
    slug: 'gemini-image-3-pro',
    label: { 'zh-CN': 'Nano Banana Pro · 1K / 2K', en: 'Nano Banana Pro · 1K / 2K', ja: 'Nano Banana Pro · 1K / 2K' },
    official: '$0.134',
    unit: 'image',
    sources: ['https://apimart.ai/zh/model/nano-banana-pro', 'https://aistudio.google.com/docs/pricing'],
  },
  {
    id: 'nano-banana-pro-4k',
    snapshot: ['gemini-3-pro-image-preview-official', '4k'],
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
    snapshot: ['kling-v3', 'sound'],
    slug: 'kling-3-0',
    label: { 'zh-CN': '可灵 3.0 · 720p 带声', en: 'Kling 3.0 · 720p with audio', ja: 'Kling 3.0 · 720p 音声あり' },
    official: '$0.126',
    unit: 'second',
    sources: ['https://apimart.ai/zh/model/kling', 'https://kling.ai/document-api/pricing/base/video'],
  }, {
    id: 'kling-3-1080p-audio',
    snapshot: ['kling-v3', 'pro-sound'],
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
    snapshot: ['seedance-2.0', '720p'],
    slug: 'seedance-2-0',
    label: { 'zh-CN': 'Seedance 2.0 · 720p', en: 'Seedance 2.0 · 720p', ja: 'Seedance 2.0 · 720p' },
    unit: 'second',
    sources: ['https://apimart.ai/zh/model/doubao-seedance-2-0'],
  },
  {
    id: 'seedance-2-5-720p',
    snapshot: ['seedance-2.5', '720p'],
    slug: 'seedance-2-5',
    label: { 'zh-CN': 'Seedance 2.5 · 720p', en: 'Seedance 2.5 · 720p', ja: 'Seedance 2.5 · 720p' },
    unit: 'second',
    sources: ['https://apimart.ai/zh/model/doubao-seedance-2-5'],
  },
  {
    id: 'veo3-1-fast-silent',
    snapshot: ['veo3.1-fast-official', '720p'],
    slug: 'veo3-1-fast-official',
    label: { 'zh-CN': 'Veo 3.1 Fast · 720p 无声', en: 'Veo 3.1 Fast · 720p silent', ja: 'Veo 3.1 Fast · 720p 音声なし' },
    unit: 'second',
    sources: ['https://apimart.ai/zh/model/veo-3-1'],
  },
  {
    id: 'veo3-1-fast-audio',
    snapshot: ['veo3.1-fast-official', '720p-audio'],
    slug: 'veo3-1-fast-official',
    label: { 'zh-CN': 'Veo 3.1 Fast · 720p 带声', en: 'Veo 3.1 Fast · 720p with audio', ja: 'Veo 3.1 Fast · 720p 音声あり' },
    unit: 'second',
    sources: ['https://apimart.ai/zh/model/veo-3-1'],
  },
  {
    id: 'seedream-5-0-lite',
    snapshot: ['seedream-5-0-lite', '*'],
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

export const ALL_PRICING_ROWS = Object.freeze([...VERIFIED_PRICING_ROWS, ...REFERENCE_ONLY_ROWS])

// 样页只比较 APIMart 纯文字、720p 带声的同一档。Fast 和 Mini 在软件里是同一个模型的版本，
// 独立的同名目录项属于另一个供应商。金额、可选分辨率和日期均取软件快照。
export const GUIDE_RATES = Object.freeze([
  ...ALL_PRICING_ROWS.filter((row) => ['seedance-2-0-720p', 'kling-3-720p-audio', 'seedance-2-5-720p'].includes(row.id)),
  ...['fast', 'mini'].map((variant) => {
    const model = `seedance-2.0-${variant}`
    return priced({
      id: `seedance-2-0-${variant}-720p`, slug: 'seedance-2-0', unit: 'second', snapshot: [model, '720p'],
      resolutions: Object.keys(apimart.models[model].unitRates).filter((tier) => /^\d+(p|k)$/i.test(tier)),
    })
  }),
])

/** 表里出现的全部金额（门岗用它核对价格块里没有表外数字）。 */
export const PRICE_AMOUNTS = Object.freeze([
  ...VERIFIED_PRICING_ROWS.flatMap((row) => [row.official, row.apimart]),
  ...REFERENCE_ONLY_ROWS.map((row) => row.apimart),
])

const COPY = {
  'zh-CN': { caption: '同样的模型，官方价与 APIMart 价对照', model: '模型', official: '官方价', apimart: 'APIMart 价（预估）' },
  ja: { caption: 'モデル別の公式料金とAPIMart料金の比較', model: 'モデル', official: '公式料金', apimart: 'APIMart料金（概算）' },
  en: { caption: 'The same models: official price vs APIMart price', model: 'Model', official: 'Official', apimart: 'APIMart price (est.)' },
}

const HOME_PRICE_COPY = {
  'zh-CN': {
    lowerTitle: ['同样的模型，', '价格更低'],
    neutralTitle: ['同样的模型，', '比一比价格'],
    neutralBody: '同一个模型，不同供应商的价格可能不同。以 APIMart 为例，可以与官方价比较。',
    lowerBody: (amount, same, approximate) => `拿 APIMart 举例，表里这几个模型${same ? '都' : ''}比官方价便宜${approximate ? '约 ' : amount.endsWith('成') ? '' : ' '}${amount}。`,
  },
  en: {
    lowerTitle: ['Same models,', 'lower prices'],
    neutralTitle: ['Compare prices', 'for the same model'],
    neutralBody: 'Prices for the same model can vary by provider. Compare APIMart’s rates with official rates when available.',
    lowerBody: (amount, same, approximate) => `Take APIMart as an example. ${same ? 'Every model' : 'The models'} in the table ${same ? 'costs' : 'cost'} ${approximate ? 'about ' : ''}${amount} less than the official rate.`,
  },
  ja: {
    lowerTitle: ['同じモデルを、', 'より安く'],
    neutralTitle: ['同じモデルの', '料金を比較'],
    neutralBody: '同じモデルでも接続先によって料金は異なります。APIMartを例に、公式料金と比較できます。',
    lowerBody: (amount, same, approximate) => `APIMartを例にすると、表のモデルは${same ? 'すべて' : ''}公式料金より${approximate ? '約' : ''}${amount}安くなっています。`,
  },
}

/** 首页标题与说明只比较实际展示的同一组单价。任何一行无法证明更低，就只说比较。 */
export function homePriceComparison(locale, rows = PRICE_ROWS) {
  const copy = HOME_PRICE_COPY[locale]
  if (!copy) throw new Error(`Unknown price-table locale: ${locale}`)
  const discounts = rows.map((row) => {
    const officialRate = parseModelUsdRate(row?.official)
    const apimartRate = parseModelUsdRate(row?.apimart)
    if (!Number.isFinite(officialRate) || !Number.isFinite(apimartRate) || officialRate <= 0 || apimartRate <= 0 || apimartRate >= officialRate) return NaN
    // 只消除浮点误差，例如现有五行会分别算出 20.000000000000007 与 19.999999999999996。
    return Number((100 * (1 - apimartRate / officialRate)).toFixed(9))
  })
  if (!discounts.length || discounts.some(discount => !Number.isFinite(discount) || discount <= 0 || discount >= 100)) {
    return { titleLines: [...copy.neutralTitle], body: copy.neutralBody }
  }

  const min = Math.min(...discounts)
  const max = Math.max(...discounts)
  const same = min === max
  let digits = 2
  const rounded = (number) => Number(number.toFixed(digits))
  while (!same && rounded(min) === rounded(max) && digits < 9) digits += 1
  // 太小或太接近 100% 的折扣也不能写成 0% 或 100%。
  while ((rounded(min) === 0 || rounded(max) === 100) && digits < 9) digits += 1
  const approximate = rounded(min) !== min || rounded(max) !== max
  const tenth = ['', '一', '两', '三', '四', '五', '六', '七', '八', '九']
  const amount = locale === 'zh-CN' && same && min % 10 === 0
    ? `${tenth[min / 10]}成`
    : same ? `${rounded(min)}%` : `${rounded(min)}%${locale === 'ja' ? '〜' : '–'}${rounded(max)}%`
  return { titleLines: [...copy.lowerTitle], body: copy.lowerBody(amount, same, approximate) }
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
  // 日文页没有表下小字（说明小字只许减），日期写在列名上；不在快照里的那行自己带日期。
  const datesInTable = locale === 'ja'
  const dated = (name, date) => `${escapeHtml(name)}${datesInTable ? `<span class="price-unit">${date}</span>` : ''}`
  const tr = PRICE_ROWS.map((row) => {
    const own = datesInTable && row.checked !== PRICE_CHECKED ? `（${row.checked}確認）` : ''
    return `<tr><th scope="row">${escapeHtml(row.label[locale])}<span class="price-unit">${escapeHtml(UNITS[row.unit][locale] + own)}</span></th><td class="price-official"><s>${escapeHtml(row.official)}</s></td><td class="price-apimart">${escapeHtml(row.apimart)}</td></tr>`
  }).join('')
  return `<div class="price-table" data-price-table data-checked="${PRICE_CHECKED}">
  <div class="table-wrap"><table><caption class="visually-hidden">${escapeHtml(copy.caption)}</caption><thead><tr><th scope="col">${escapeHtml(copy.model)}</th><th scope="col">${dated(copy.official, OFFICIAL_PRICE_CHECKED)}</th><th scope="col">${dated(copy.apimart, PRICE_CHECKED)}</th></tr></thead><tbody>${tr}</tbody></table></div>
  ${datesInTable ? '' : note(escapeHtml(priceCheckedLine(PRICE_ROWS, locale)))}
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
</div>`
}
