// 官网唯一能写价格的地方：首页「01 / 价格」那张官方价 → APIMart 价的对照表。
// 拍板：D-1206-site-sample-five 第 2 条（价格条换成价格透明块）、D-1207-site-style-a（A 稿「片场暗房」）。
// 只收事实卡 §9 标「能写」的行（nomi_growth/video/2026-12-06-film-facts.md），每行写明出处；
// 价格会变，所以页面上永远带核对日期和「金额为预估」。别处写价格仍由 check-site-pricing.mjs 拦下，
// 它只放行这里渲染出的 [data-price-table] 块，并核对块里每个金额都来自下面这张表。
import { escapeText } from './shell.mjs'

export const PRICE_CHECKED = '2026-12-07'

// 计价单位写在模型名下面一行（不跟金额挤在一格里），窄屏上三列也放得下。
const UNITS = Object.freeze({
  second: { 'zh-CN': '每秒', en: 'per second' },
  image: { 'zh-CN': '每张', en: 'per image' },
  megatoken: { 'zh-CN': '每百万 token', en: 'per 1M tokens' },
})

/** 官方价划掉、APIMart 价高亮。金额原样写成字符串，页面与门岗都按字面比对，不做浮点换算。 */
export const PRICE_ROWS = Object.freeze([
  {
    id: 'kling-3-720p',
    label: { 'zh-CN': '可灵 3.0 · 720p', en: 'Kling 3.0 · 720p' },
    official: '$0.084',
    apimart: '$0.0672',
    unit: 'second',
    sources: ['https://apimart.ai/zh/model/kling', 'https://kling.ai/document-api/pricing/base/video'],
  },
  {
    id: 'kling-3-1080p',
    label: { 'zh-CN': '可灵 3.0 · 1080p', en: 'Kling 3.0 · 1080p' },
    official: '$0.112',
    apimart: '$0.0896',
    unit: 'second',
    sources: ['https://apimart.ai/zh/model/kling', 'https://kling.ai/document-api/pricing/base/video'],
  },
  {
    id: 'nano-banana-pro-2k',
    label: { 'zh-CN': 'Nano Banana Pro · 1K / 2K', en: 'Nano Banana Pro · 1K / 2K' },
    official: '$0.134',
    apimart: '$0.1072',
    unit: 'image',
    sources: ['https://apimart.ai/zh/model/nano-banana-pro', 'https://aistudio.google.com/docs/pricing'],
  },
  {
    id: 'nano-banana-pro-4k',
    label: { 'zh-CN': 'Nano Banana Pro · 4K', en: 'Nano Banana Pro · 4K' },
    official: '$0.24',
    apimart: '$0.192',
    unit: 'image',
    sources: ['https://apimart.ai/zh/model/nano-banana-pro', 'https://aistudio.google.com/docs/pricing'],
  },
  {
    id: 'gpt-image-2-output',
    label: { 'zh-CN': 'GPT Image 2 · 图片输出', en: 'GPT Image 2 · image output' },
    official: '$30',
    apimart: '$24',
    unit: 'megatoken',
    sources: ['https://apimart.ai/zh/model/gpt-image-2', 'https://developers.openai.com/api/docs/pricing'],
  },
])

/** 表里出现的全部金额（门岗用它核对价格块里没有表外数字）。 */
export const PRICE_AMOUNTS = Object.freeze(PRICE_ROWS.flatMap((row) => [row.official, row.apimart]))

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
    model: '模型',
    official: '官方价',
    apimart: 'APIMart 价',
    note: `APIMart 价格页 · ${PRICE_CHECKED} · 官方价已对照厂商公开价；金额为预估。`,
  },
  en: {
    caption: 'The same models: official price vs APIMart price',
    model: 'Model',
    official: 'Official',
    apimart: 'APIMart price',
    note: `APIMart pricing page · ${PRICE_CHECKED} · official prices checked against vendors’ public pricing; amounts are estimates.`,
  },
}

/** 门岗要求价格块里必须出现的那句说明（核对日期 + 预估），两种语言各一句。 */
export const PRICE_NOTES = Object.freeze(Object.fromEntries(Object.entries(COPY).map(([locale, copy]) => [locale, copy.note])))

export function renderPriceTable(locale) {
  const copy = COPY[locale]
  if (!copy) throw new Error(`Unknown price-table locale: ${locale}`)
  const rows = PRICE_ROWS.map((row) => {
    return `<tr><th scope="row">${escapeText(row.label[locale])}<span class="price-unit">${escapeText(UNITS[row.unit][locale])}</span></th><td class="price-official"><s>${escapeText(row.official)}</s></td><td class="price-apimart">${escapeText(row.apimart)}</td></tr>`
  }).join('')
  return `<div class="price-table" data-price-table data-checked="${PRICE_CHECKED}">
  <div class="price-scroll"><table><caption class="visually-hidden">${escapeText(copy.caption)}</caption><thead><tr><th scope="col">${escapeText(copy.model)}</th><th scope="col">${escapeText(copy.official)}</th><th scope="col">${escapeText(copy.apimart)}</th></tr></thead><tbody>${rows}</tbody></table></div>
  <p class="price-note">${escapeText(copy.note)}</p>
</div>`
}
