// 官网唯一能写价格的地方：首页「01 / 价格」、/pricing 定价页与旗舰模型页均从这里取数。
// 只收事实卡 §9 核对过的行（2026-12-07 公开页）：
//   · VERIFIED_PRICING_ROWS：APIMart 标价与厂商官网公开价逐行核对一致，展示「官方价（划线）→ APIMart 价」；
//   · REFERENCE_ONLY_ROWS：厂商未公开统一单价或对照不一致，仅展示「APIMart 价（截至 2026-12-07）」，不做官方价对比。
// 别处写报价仍由 check-site-pricing.mjs 拦下，仅放行本模块渲染的 [data-price-table] 块。

export const PRICE_CHECKED = '2026-12-07'

const escapeHtml = (value) => String(value)
  .replaceAll('&', '&amp;')
  .replaceAll('<', '&lt;')
  .replaceAll('>', '&gt;')
  .replaceAll('"', '&quot;')
  .replaceAll("'", '&#39;')

const UNITS = Object.freeze({
  second: { 'zh-CN': '每秒', en: 'per second' },
  image: { 'zh-CN': '每张', en: 'per image' },
  megatoken: { 'zh-CN': '每百万 token', en: 'per 1M tokens' },
  generation: { 'zh-CN': '每次生成', en: 'per generation' },
})

/** 首页「01 / 价格」精选 5 行（官方价与厂商官网公开价一致）。 */
export const PRICE_ROWS = Object.freeze([
  {
    id: 'kling-3-720p',
    slug: 'kling-3-0',
    label: { 'zh-CN': '可灵 3.0 · 720p 无声', en: 'Kling 3.0 · 720p silent' },
    official: '$0.084',
    apimart: '$0.0672',
    unit: 'second',
    sources: ['https://apimart.ai/zh/model/kling', 'https://kling.ai/document-api/pricing/base/video'],
  },
  {
    id: 'kling-3-1080p',
    slug: 'kling-3-0',
    label: { 'zh-CN': '可灵 3.0 · 1080p 无声', en: 'Kling 3.0 · 1080p silent' },
    official: '$0.112',
    apimart: '$0.0896',
    unit: 'second',
    sources: ['https://apimart.ai/zh/model/kling', 'https://kling.ai/document-api/pricing/base/video'],
  },
  {
    id: 'nano-banana-pro-2k',
    slug: 'gemini-image-3-pro',
    label: { 'zh-CN': 'Nano Banana Pro · 1K / 2K', en: 'Nano Banana Pro · 1K / 2K' },
    official: '$0.134',
    apimart: '$0.1072',
    unit: 'image',
    sources: ['https://apimart.ai/zh/model/nano-banana-pro', 'https://aistudio.google.com/docs/pricing'],
  },
  {
    id: 'nano-banana-pro-4k',
    slug: 'gemini-image-3-pro',
    label: { 'zh-CN': 'Nano Banana Pro · 4K', en: 'Nano Banana Pro · 4K' },
    official: '$0.24',
    apimart: '$0.192',
    unit: 'image',
    sources: ['https://apimart.ai/zh/model/nano-banana-pro', 'https://aistudio.google.com/docs/pricing'],
  },
  {
    id: 'gpt-image-2-output',
    slug: 'gpt-image-2',
    label: { 'zh-CN': 'GPT Image 2 · 图片输出', en: 'GPT Image 2 · image output' },
    official: '$30',
    apimart: '$24',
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
    label: { 'zh-CN': '可灵 3.0 · 720p 带声', en: 'Kling 3.0 · 720p with audio' },
    official: '$0.126',
    apimart: '$0.1008',
    unit: 'second',
    sources: ['https://apimart.ai/zh/model/kling', 'https://kling.ai/document-api/pricing/base/video'],
  },
  {
    id: 'kling-3-1080p-audio',
    slug: 'kling-3-0',
    label: { 'zh-CN': '可灵 3.0 · 1080p 带声', en: 'Kling 3.0 · 1080p with audio' },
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
    label: { 'zh-CN': 'Seedance 2.0 · 720p', en: 'Seedance 2.0 · 720p' },
    apimart: '$0.142',
    unit: 'second',
    sources: ['https://apimart.ai/zh/model/doubao-seedance-2-0'],
  },
  {
    id: 'seedance-2-5-720p',
    slug: 'seedance-2-5',
    label: { 'zh-CN': 'Seedance 2.5 · 720p', en: 'Seedance 2.5 · 720p' },
    apimart: '$0.216',
    unit: 'second',
    sources: ['https://apimart.ai/zh/model/doubao-seedance-2-5'],
  },
  {
    id: 'veo3-1-fast-silent',
    slug: 'veo3-1-fast-official',
    label: { 'zh-CN': 'Veo 3.1 Fast · 720p 无声', en: 'Veo 3.1 Fast · 720p silent' },
    apimart: '$0.064',
    unit: 'second',
    sources: ['https://apimart.ai/zh/model/veo-3-1'],
  },
  {
    id: 'veo3-1-fast-audio',
    slug: 'veo3-1-fast-official',
    label: { 'zh-CN': 'Veo 3.1 Fast · 720p 带声', en: 'Veo 3.1 Fast · 720p with audio' },
    apimart: '$0.08',
    unit: 'second',
    sources: ['https://apimart.ai/zh/model/veo-3-1'],
  },
  {
    id: 'seedream-5-0-lite',
    slug: 'seedream-5-0-lite',
    label: { 'zh-CN': 'Seedream 5.0 lite · 2K–4K', en: 'Seedream 5.0 lite · 2K–4K' },
    apimart: '$0.028',
    unit: 'image',
    sources: ['https://apimart.ai/zh/model/seedream-5-0-lite'],
  },
  {
    id: 'suno-v6-music',
    slug: 'suno-v6',
    label: { 'zh-CN': 'Suno V6 · 音乐生成', en: 'Suno V6 · music generation' },
    apimart: '$0.05',
    unit: 'generation',
    sources: ['https://apimart.ai/zh/model/suno'],
  },
])

/** 表里出现的全部金额（门岗用它核对价格块里没有表外数字）。 */
export const PRICE_AMOUNTS = Object.freeze([
  ...VERIFIED_PRICING_ROWS.flatMap((row) => [row.official, row.apimart]),
  ...REFERENCE_ONLY_ROWS.map((row) => row.apimart),
])

/** 首页交互画布演示用的单价映射（直接派生自 PRICE_ROWS，绝不另存第二份价格）。 */
export const demoPriceOptions = (locale) => PRICE_ROWS.map((row) => ({
  id: row.id,
  label: row.label[locale],
  apimart: row.apimart,
  unit: row.unit,
}))

const COPY = {
  'zh-CN': {
    caption: '同样的模型，官方价与 APIMart 价对照',
    refCaption: '更多热门模型 APIMart 参考价（截至 2026-12-07）',
    model: '模型',
    official: '官方价',
    apimart: 'APIMart 价',
    note: `APIMart 价格页 · ${PRICE_CHECKED} · 官方价已对照厂商公开价；金额为预估。`,
    refNote: `APIMart 价格页 · ${PRICE_CHECKED} · 厂商未公布可对照单价，仅列 APIMart 参考价；金额为预估。`,
  },
  en: {
    caption: 'The same models: official price vs APIMart price',
    refCaption: 'More flagship models: APIMart reference rates (as of 2026-12-07)',
    model: 'Model',
    official: 'Official',
    apimart: 'APIMart price',
    note: `APIMart pricing page · ${PRICE_CHECKED} · official prices checked against vendors’ public pricing; amounts are estimates.`,
    refNote: `APIMart pricing page · ${PRICE_CHECKED} · vendor baseline not publicly listed, APIMart rate only; amounts are estimates.`,
  },
}

/** 门岗要求价格块里必须出现的那句说明（核对日期 + 预估）。 */
export const PRICE_NOTES = Object.freeze(Object.fromEntries(Object.entries(COPY).flatMap(([locale, copy]) => [[locale, copy.note], [`${locale}:ref`, copy.refNote]])))

function renderVerifiedTable(rows, locale, copy) {
  const tr = rows.map((row) => {
    return `<tr><th scope="row">${escapeHtml(row.label[locale])}<span class="price-unit">${escapeHtml(UNITS[row.unit][locale])}</span></th><td class="price-official"><s>${escapeHtml(row.official)}</s></td><td class="price-apimart">${escapeHtml(row.apimart)}</td></tr>`
  }).join('')
  return `<div class="price-table" data-price-table data-checked="${PRICE_CHECKED}">
  <div class="price-scroll"><table><caption class="visually-hidden">${escapeHtml(copy.caption)}</caption><thead><tr><th scope="col">${escapeHtml(copy.model)}</th><th scope="col">${escapeHtml(copy.official)}</th><th scope="col">${escapeHtml(copy.apimart)}</th></tr></thead><tbody>${tr}</tbody></table></div>
  <p class="price-note">${escapeHtml(copy.note)}</p>
</div>`
}

function renderReferenceOnlyTable(rows, locale, copy) {
  const tr = rows.map((row) => {
    return `<tr><th scope="row">${escapeHtml(row.label[locale])}<span class="price-unit">${escapeHtml(UNITS[row.unit][locale])}</span></th><td class="price-apimart">${escapeHtml(row.apimart)}</td></tr>`
  }).join('')
  return `<div class="price-table" data-price-table data-checked="${PRICE_CHECKED}">
  <div class="price-scroll"><table><caption class="visually-hidden">${escapeHtml(copy.refCaption)}</caption><thead><tr><th scope="col">${escapeHtml(copy.model)}</th><th scope="col">${escapeHtml(copy.apimart)}</th></tr></thead><tbody>${tr}</tbody></table></div>
  <p class="price-note">${escapeHtml(copy.refNote)}</p>
</div>`
}

export function renderPriceTable(locale, { full = false } = {}) {
  const copy = COPY[locale]
  if (!copy) throw new Error(`Unknown price-table locale: ${locale}`)
  return renderVerifiedTable(full ? VERIFIED_PRICING_ROWS : PRICE_ROWS, locale, copy)
}

export function renderReferencePriceTable(locale) {
  const copy = COPY[locale]
  if (!copy) throw new Error(`Unknown price-table locale: ${locale}`)
  return renderReferenceOnlyTable(REFERENCE_ONLY_ROWS, locale, copy)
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
