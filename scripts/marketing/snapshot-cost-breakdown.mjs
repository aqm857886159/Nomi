// 算账页的单价和日期只读 electron/catalog/priceSnapshot.json，不手写金额。
// 出一份「算账页能选哪些模型、各多少钱」的清单，和页面上「每个模型拍 30 秒要多少」那张表。
// 当数据引入：文档站会把这个文件打包挪位置，按文件路径去读会找不着。
import rawSnapshot from '../../electron/catalog/priceSnapshot.json' with { type: 'json' }

const apimart = rawSnapshot.vendors?.apimart
if (!apimart?.asOf || !apimart?.models) {
  throw new Error('electron/catalog/priceSnapshot.json 缺少 vendors.apimart.asOf 或 models')
}

export const SNAPSHOT_COST_AS_OF = String(apimart.asOf)

const escapeHtml = (value) =>
  String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')

function readRate(modelId, tier) {
  const entry = apimart.models[modelId]
  if (!entry) throw new Error(`priceSnapshot.json 找不到模型 ${modelId}`)
  const rate = entry.unitRates?.[tier] ?? entry.roughEstimate?.unitRates?.[tier]
  if (!Number.isFinite(rate) || rate <= 0) {
    throw new Error(`priceSnapshot.json 找不到 ${modelId} 的档位 ${tier}`)
  }
  return rate
}

/** 单价保留有效小数位，最少 2 位（通过 check-site-pricing 的至少两位小数检查）。 */
export function formatRateUsd(value) {
  const raw = String(Number(value.toFixed(6)))
  const [intPart, fracPart = ''] = raw.split('.')
  return `$${intPart}.${fracPart.length >= 2 ? fracPart : fracPart.padEnd(2, '0')}`
}

export function formatTotalUsd(value) {
  return `$${value.toFixed(2)}`
}

/** 算账页能选的模型。没写 `unit` 的是视频，按秒计价。 */
const MODEL_SPECS = Object.freeze([
  {
    id: 'seedance-2-0-480p',
    slug: 'seedance-2-0',
    modelId: 'seedance-2.0',
    tier: '480p',
    label: { 'zh-CN': 'Seedance 2.0 · 480p', en: 'Seedance 2.0 · 480p' },
  },
  {
    id: 'seedance-2-0-720p',
    slug: 'seedance-2-0',
    modelId: 'seedance-2.0',
    tier: '720p',
    label: { 'zh-CN': 'Seedance 2.0 · 720p', en: 'Seedance 2.0 · 720p' },
  },
  {
    id: 'seedance-2-0-1080p',
    slug: 'seedance-2-0',
    modelId: 'seedance-2.0',
    tier: '1080p',
    label: { 'zh-CN': 'Seedance 2.0 · 1080p', en: 'Seedance 2.0 · 1080p' },
  },
  {
    id: 'kling-3-720p',
    slug: 'kling-3-0',
    modelId: 'kling-v3',
    tier: 'std',
    label: { 'zh-CN': '可灵 3.0 · 720p 无声', en: 'Kling 3.0 · 720p silent' },
  },
  {
    id: 'kling-3-1080p',
    slug: 'kling-3-0',
    modelId: 'kling-v3',
    tier: 'pro',
    label: { 'zh-CN': '可灵 3.0 · 1080p 无声', en: 'Kling 3.0 · 1080p silent' },
  },
  {
    id: 'kling-3-1080p-audio',
    slug: 'kling-3-0',
    modelId: 'kling-v3',
    tier: 'pro-sound',
    label: { 'zh-CN': '可灵 3.0 · 1080p 带声', en: 'Kling 3.0 · 1080p audio' },
  },
  {
    id: 'minimax-h3-768p',
    slug: 'minimax-h3',
    modelId: 'MiniMax-H3',
    tier: '768p',
    label: { 'zh-CN': 'MiniMax H3 · 768p', en: 'MiniMax H3 · 768p' },
  },
  {
    id: 'minimax-h3-2k',
    slug: 'minimax-h3',
    modelId: 'MiniMax-H3',
    tier: '2k',
    label: { 'zh-CN': 'MiniMax H3 · 2K', en: 'MiniMax H3 · 2K' },
  },
  {
    id: 'kling-3-720p-audio',
    slug: 'kling-3-0',
    modelId: 'kling-v3',
    tier: 'sound',
    label: { 'zh-CN': '可灵 3.0 · 720p 带声', en: 'Kling 3.0 · 720p audio' },
  },
  {
    id: 'seedance-2-5-480p',
    slug: 'seedance-2-5',
    modelId: 'seedance-2.5',
    tier: '480p',
    label: { 'zh-CN': 'Seedance 2.5 · 480p', en: 'Seedance 2.5 · 480p' },
  },
  {
    id: 'seedance-2-5-720p',
    slug: 'seedance-2-5',
    modelId: 'seedance-2.5',
    tier: '720p',
    label: { 'zh-CN': 'Seedance 2.5 · 720p', en: 'Seedance 2.5 · 720p' },
  },
  {
    id: 'veo3-1-fast-silent',
    slug: 'veo3-1-fast-official',
    modelId: 'veo3.1-fast-official',
    tier: '720p',
    label: { 'zh-CN': 'Veo 3.1 Fast · 720p 无声', en: 'Veo 3.1 Fast · 720p silent' },
  },
  {
    id: 'veo3-1-fast-audio',
    slug: 'veo3-1-fast-official',
    modelId: 'veo3.1-fast-official',
    tier: '720p-audio',
    label: { 'zh-CN': 'Veo 3.1 Fast · 720p 带声', en: 'Veo 3.1 Fast · 720p audio' },
  },
  {
    id: 'seedream-5-5-2k',
    slug: 'seedream-5-5',
    modelId: 'seedream-5-5',
    tier: '2k',
    unit: 'image',
    label: { 'zh-CN': 'Seedream 5.5 · 2K', en: 'Seedream 5.5 · 2K' },
  },
  {
    id: 'seedream-5-0-lite',
    slug: 'seedream-5-0-lite',
    modelId: 'seedream-5-0-lite',
    tier: '*',
    unit: 'image',
    label: { 'zh-CN': 'Seedream 5.0 lite · 2K–4K', en: 'Seedream 5.0 lite · 2K–4K' },
  },
  {
    id: 'nano-banana-pro-2k',
    slug: 'gemini-image-3-pro',
    modelId: 'gemini-3-pro-image-preview-official',
    tier: 'default',
    unit: 'image',
    label: { 'zh-CN': 'Nano Banana Pro · 1K / 2K', en: 'Nano Banana Pro · 1K / 2K' },
  },
  {
    id: 'nano-banana-pro-4k',
    slug: 'gemini-image-3-pro',
    modelId: 'gemini-3-pro-image-preview-official',
    tier: '4k',
    unit: 'image',
    label: { 'zh-CN': 'Nano Banana Pro · 4K', en: 'Nano Banana Pro · 4K' },
  },
])

const rateRow = (spec) => Object.freeze({
  id: spec.id,
  slug: spec.slug,
  label: spec.label,
  apimart: formatRateUsd(readRate(spec.modelId, spec.tier)),
  unit: spec.unit ?? 'second',
  // 低清的才拿来试拍。
  lowRes: /· (?:480|720|768)p/.test(spec.label.en),
})

/** 便宜的排前面：下拉框和表格都是这个顺序。 */
export const SNAPSHOT_CALCULATOR_ROWS = Object.freeze(
  MODEL_SPECS.map(rateRow).sort((a, b) => Number(a.apimart.slice(1)) - Number(b.apimart.slice(1))),
)

export const SNAPSHOT_COST_DISCLAIMER = Object.freeze({
  'zh-CN': `按 APIMart ${SNAPSHOT_COST_AS_OF} 的公开价算，实际以扣费为准。`,
  en: `Based on APIMart’s public rates on ${SNAPSHOT_COST_AS_OF}; your provider’s bill is final.`,
})

/** 放到页面上的那句，日期不从短横线断开。 */
export const disclaimerHtml = (locale) => escapeHtml(SNAPSHOT_COST_DISCLAIMER[locale]).replace(SNAPSHOT_COST_AS_OF, SNAPSHOT_COST_AS_OF.replaceAll('-', '-\u2060'))

const TABLE_SECONDS = 30
const TABLE_ROWS = Object.freeze(
  SNAPSHOT_CALCULATOR_ROWS.filter((row) => row.unit === 'second').map((row) => Object.freeze({
    label: row.label,
    rate: row.apimart,
    takes: [1, 2, 3].map((takes) => formatTotalUsd(TABLE_SECONDS * takes * Number(row.apimart.slice(1)))),
  })),
)

/** 门岗用：这张表和下拉框里能出现的金额。 */
export const SNAPSHOT_TABLE_AMOUNTS = Object.freeze([
  ...new Set([...SNAPSHOT_CALCULATOR_ROWS.map((row) => row.apimart), ...TABLE_ROWS.flatMap((row) => row.takes)]),
])

const COPY = {
  'zh-CN': {
    heading: '拍 30 秒，每个模型要多少',
    intro: '6 镜，每镜 5 秒。别按一次就成来报价，主体多或特写的镜头按 3 次算。',
    model: '模型',
    rate: '每秒（预估）',
    shortRate: '每秒',
    takes: ['每镜 1 次', '每镜 2 次', '每镜 3 次'],
    official: '对照厂商官方价',
  },
  en: {
    heading: 'What 30 seconds costs on each model',
    intro: '6 shots of 5 seconds. Don’t quote for one take per shot, and plan 3 for close-ups and busy shots.',
    model: 'Model',
    rate: 'Per second (est.)',
    shortRate: '1s',
    takes: ['1 take', '2 takes', '3 takes'],
    official: 'Compare with official prices',
  },
}

/** 每个模型拍 30 秒要多少。手机上一行变一张小卡：上面模型和单价，下面三个数。 */
export function renderModelCostTable(locale, { pricingHref }) {
  const copy = COPY[locale]
  if (!copy) throw new Error(`Unknown model-cost-table locale: ${locale}`)
  const head = [copy.model, copy.rate, ...copy.takes].map((label) => `<th scope="col">${escapeHtml(label)}</th>`).join('')
  const cell = (label, value) => `<td data-head="${escapeHtml(label)}">${escapeHtml(value)}</td>`
  const rows = TABLE_ROWS.map((row) => `<tr><th scope="row">${escapeHtml(row.label[locale])}</th>${cell(copy.shortRate, row.rate)}${row.takes.map((amount, index) => cell(copy.takes[index], amount)).join('')}</tr>`).join('')
  return `<section class="block" id="rates" aria-labelledby="rates-title" data-price-snapshot-breakdown data-checked="${SNAPSHOT_COST_AS_OF}">
  <div class="wrap">
    <h2 id="rates-title">${escapeHtml(copy.heading)}</h2>
    <p class="section-intro">${escapeHtml(copy.intro)}${locale === 'en' ? ' ' : ''}${disclaimerHtml(locale)}</p>
    <div class="table-wrap">
      <table class="rate-table">
        <thead><tr>${head}</tr></thead>
        <tbody>${rows}</tbody>
      </table>
    </div>
    <div class="actions"><a class="text-link" href="${escapeHtml(pricingHref)}">${escapeHtml(copy.official)} →</a></div>
  </div>
</section>`
}
