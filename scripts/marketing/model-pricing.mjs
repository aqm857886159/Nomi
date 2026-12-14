// 模型详情页价格真源与表格生成器（由 scripts/marketing/prices.mjs 统一导出）。
// 数据来自 marketing/content/prices/apimart.json（2026-12-12 全量核对 49 个模型，35 个有公开报价）。
// 所有首屏 10 秒 1080P 预估价、散点图价格、对比表价格与「多少钱」表格均由此唯一真源现算，不手写金额。
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const MODEL_PRICE_CHECKED = '2026-12-12'

function findRepoRoot() {
  for (const seed of [path.dirname(fileURLToPath(import.meta.url)), process.cwd()]) {
    let dir = path.resolve(seed)
    while (true) {
      if (existsSync(path.join(dir, 'marketing/content/prices/apimart.json'))) return dir
      const parent = path.dirname(dir)
      if (parent === dir) break
      dir = parent
    }
  }
  throw new Error('定位不到仓库根目录（marketing/content/prices/apimart.json）')
}

const REPO_ROOT = findRepoRoot()
const APIMART_FILE = path.join(REPO_ROOT, 'marketing/content/prices/apimart.json')
const SITE_DATA_FILE = path.join(REPO_ROOT, 'marketing/data/site-data.json')

const rawCatalog = JSON.parse(readFileSync(APIMART_FILE, 'utf8'))
if (rawCatalog.checkedAt !== MODEL_PRICE_CHECKED) {
  throw new Error(
    `apimart.json checkedAt (${rawCatalog.checkedAt}) 与 MODEL_PRICE_CHECKED (${MODEL_PRICE_CHECKED}) 不一致`,
  )
}

const rawSiteData = JSON.parse(readFileSync(SITE_DATA_FILE, 'utf8'))
const MAX_DURATION_BY_SLUG = new Map(
  (rawSiteData.models || []).map((m) => [m.slug, m.facts?.durationSeconds?.max ?? null]),
)

export function formatModelUsd(amount) {
  const trimmed = String(amount ?? '').trim()
  const match = /^\$\s*(\d+)(?:\.(\d+))?$/.exec(trimmed)
  if (!match) throw new Error(`无效的美元金额格式：${amount}`)
  const intPart = match[1]
  const fracPart = (match[2] ?? '').replace(/0+$/, '')
  const paddedFrac = fracPart.length >= 2 ? fracPart : fracPart.padEnd(2, '0')
  return `$${intPart}.${paddedFrac}`
}

export const MODEL_PRICING_BY_SLUG = Object.freeze(
  Object.fromEntries(
    Object.entries(rawCatalog.models || {}).map(([slug, entry]) => [
      slug,
      Object.freeze({
        page: entry.page ?? null,
        rows: Object.freeze(
          (entry.rows || []).map((r) =>
            Object.freeze({
              ...r,
              ...(r.apimart ? { apimart: formatModelUsd(r.apimart) } : {}),
              ...(r.official ? { official: formatModelUsd(r.official) } : {}),
            }),
          ),
        ),
      }),
    ]),
  ),
)

const escapeHtml = (value) =>
  String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')

export function parseModelUsdRate(amount) {
  const match = /^\$\s*(\d+(?:\.\d+)?)$/.exec(String(amount ?? '').trim())
  return match ? Number(match[1]) : Number.NaN
}

const UNIT_SHORT = Object.freeze({
  second: { 'zh-CN': '秒', en: 's' },
  image: { 'zh-CN': '张', en: 'image' },
  megatoken: { 'zh-CN': '1M tokens', en: '1M tokens' },
  generation: { 'zh-CN': '次', en: 'generation' },
})

export const MODEL_HERO_PRICE_NOTES = Object.freeze({
  'zh-CN': `价格为公开价预估 · 核对于 ${MODEL_PRICE_CHECKED}`,
  en: `public list price, estimated · checked ${MODEL_PRICE_CHECKED}`,
})

export const MODEL_SCORES_PRICE_NOTES = Object.freeze({
  'zh-CN': `10 秒 1080P 预估价 · 核对于 ${MODEL_PRICE_CHECKED}`,
  en: `10 s · 1080p estimated price · checked ${MODEL_PRICE_CHECKED}`,
})

export const MODEL_TABLE_PRICE_NOTES = Object.freeze({
  'zh-CN': `APIMart 公开价，预估，核对于 ${MODEL_PRICE_CHECKED}。`,
  en: `APIMart public list price, estimated, checked ${MODEL_PRICE_CHECKED}.`,
})

export function getModelPricing(slug, pricingMap = MODEL_PRICING_BY_SLUG) {
  const entry = pricingMap?.[slug]
  if (!entry || !Array.isArray(entry.rows) || entry.rows.length === 0) return null
  return entry
}

function isSurchargeVideoRow(row) {
  return /(?:-input|-ref(?:-video|-image)?)$/i.test(String(row?.id ?? ''))
}

const PREFERRED_1080P_ROW_BY_SLUG = Object.freeze({
  'veo-3-1': 'veo-3-1-quality-official-1080p',
  'kling-3-0': 'kling-3-1080p',
  'veo3-1-fast-official': 'veo3-1-fast-1080p-silent',
})

/** 计算视频模型 10 秒 1080P 标准输出的预估价；无 1080P 按秒报价则返回 null（绝不返回 0）。 */
export function estimateVideo10s1080p(slug, pricingMap = MODEL_PRICING_BY_SLUG) {
  const entry = getModelPricing(slug, pricingMap)
  if (!entry) return null
  const candidates = entry.rows.filter(
    (r) =>
      r.unit === 'second' &&
      String(r.resolution ?? '').toUpperCase() === '1080P' &&
      !isSurchargeVideoRow(r),
  )
  if (candidates.length === 0) return null
  const preferredId = PREFERRED_1080P_ROW_BY_SLUG[slug]
  const chosen = (preferredId && candidates.find((r) => r.id === preferredId)) || candidates[0]
  const rate = parseModelUsdRate(chosen.apimart)
  if (!Number.isFinite(rate) || rate <= 0) return null
  const cost10s = rate * 10
  return {
    rate,
    cost10s,
    formatted: `$${cost10s.toFixed(2)}`,
    row: chosen,
    page: entry.page,
  }
}

/** 非视频模型（如音频生成 Suno V6）缺少分辨率/参考张数时用于首屏展示的首选单价规格。 */
export function primaryNonVideoPriceStat(slug, locale, pricingMap = MODEL_PRICING_BY_SLUG) {
  const entry = getModelPricing(slug, pricingMap)
  if (!entry) return null
  const chosen = entry.rows.find((r) => r.unit === 'generation' || r.unit === 'image') ?? entry.rows[0]
  const rate = parseModelUsdRate(chosen?.apimart)
  if (!chosen || !Number.isFinite(rate) || rate <= 0) return null
  const isZh = locale === 'zh-CN'
  let sub = isZh ? '单次公开价预估' : 'estimated per run'
  if (chosen.unit === 'image') sub = isZh ? '单张公开价预估' : 'per image, estimated'
  else if (chosen.unit === 'generation') sub = isZh ? '每次生成预估' : 'per generation, estimated'
  else if (chosen.unit === 'megatoken') sub = isZh ? '每百万 token 预估' : 'per 1M tokens, estimated'
  return {
    value: formatModelUsd(chosen.apimart),
    label: sub,
    row: chosen,
  }
}

export function durationColumnsForMax(maxDurationSeconds) {
  const max = Number.isInteger(maxDurationSeconds) && maxDurationSeconds > 0 ? maxDurationSeconds : 10
  if (max < 10) return [5, max]
  if (max === 10) return [5, 10]
  return [10, max]
}

function stripModelPrefix(rawLabel) {
  const idx = String(rawLabel ?? '').indexOf('·')
  return idx >= 0 ? String(rawLabel).slice(idx + 1).trim() : String(rawLabel ?? '').trim()
}

export function renderModelDetailPriceTable(
  slug,
  locale,
  {
    maxDurationSeconds = MAX_DURATION_BY_SLUG.get(slug) ?? null,
    calculatorHref = locale === 'en' ? '/en/tools/ai-video-cost-calculator' : '/tools/ai-video-cost-calculator',
    pricingMap = MODEL_PRICING_BY_SLUG,
  } = {},
) {
  const entry = getModelPricing(slug, pricingMap)
  if (!entry) return ''
  const isZh = locale === 'zh-CN'
  const secondRows = entry.rows.filter((r) => r.unit === 'second')
  const otherRows = entry.rows.filter((r) => r.unit !== 'second')

  const tablesHtml = []

  if (secondRows.length > 0) {
    const [d1, d2] = durationColumnsForMax(maxDurationSeconds)
    const resolutions = secondRows.map((r) => String(r.resolution ?? '').toUpperCase())
    const uniqueRes = new Set(resolutions).size === secondRows.length && resolutions.every(Boolean)
    const col1Head = uniqueRes
      ? (isZh ? '清晰度' : 'Resolution')
      : (isZh ? '规格' : 'Spec')
    const col2Head = isZh ? '每秒' : 'Per s'
    const col3Head = isZh ? `${d1} 秒` : `${d1} s`
    const col4Head = isZh ? `${d2} 秒` : `${d2} s`

    const bodyRows = secondRows
      .map((row) => {
        const rate = parseModelUsdRate(row.apimart)
        if (!Number.isFinite(rate) || rate <= 0) return ''
        const specText = uniqueRes ? String(row.resolution).toUpperCase() : stripModelPrefix(row.label?.[locale] ?? row.id)
        const rateFormatted = formatModelUsd(row.apimart)
        const c1 = `$${(rate * d1).toFixed(2)}`
        const c2 = `$${(rate * d2).toFixed(2)}`
        return `<tr><th scope="row">${escapeHtml(specText)}</th><td>${escapeHtml(rateFormatted)}</td><td>${escapeHtml(c1)}</td><td>${escapeHtml(c2)}</td></tr>`
      })
      .filter(Boolean)
      .join('')

    tablesHtml.push(
      `<div class="mp-table-wrap"><table class="mp-table" data-price-grid><thead><tr><th scope="col">${escapeHtml(col1Head)}</th><th scope="col">${escapeHtml(col2Head)}</th><th scope="col">${escapeHtml(col3Head)}</th><th scope="col">${escapeHtml(col4Head)}</th></tr></thead><tbody>${bodyRows}</tbody></table></div>`,
    )
  }

  if (otherRows.length > 0) {
    const col1Head = isZh ? '规格' : 'Spec'
    const col2Head = isZh ? '单价（预估）' : 'Rate (est.)'
    const bodyRows = otherRows
      .map((row) => {
        const specText = stripModelPrefix(row.label?.[locale] ?? row.id)
        const unitLabel = UNIT_SHORT[row.unit]?.[locale] ?? row.unit
        const rateFormatted = formatModelUsd(row.apimart)
        return `<tr><th scope="row">${escapeHtml(specText)}</th><td>${escapeHtml(rateFormatted)} / ${escapeHtml(unitLabel)}</td></tr>`
      })
      .join('')
    tablesHtml.push(
      `<div class="mp-table-wrap"><table class="mp-table" data-price-grid><thead><tr><th scope="col">${escapeHtml(col1Head)}</th><th scope="col">${escapeHtml(col2Head)}</th></tr></thead><tbody>${bodyRows}</tbody></table></div>`,
    )
  }

  const calcText = isZh ? '算一整条片子 →' : 'Estimate a full video →'
  return `<article class="mp-price-col" data-model-price-table data-checked="${MODEL_PRICE_CHECKED}" data-board="model.price-table">
  <div class="mp-sec-head"><h2 id="price">${isZh ? '多少钱' : 'Price'}</h2></div>
  ${tablesHtml.join('\n  ')}
  <p class="mp-price-note">${escapeHtml(MODEL_TABLE_PRICE_NOTES[locale])} <a href="${escapeHtml(calculatorHref)}">${escapeHtml(calcText)}</a></p>
</article>`
}

export function buildModelPageAllowedAmounts(pricingMap = MODEL_PRICING_BY_SLUG) {
  const allowed = new Set()
  let max10s1080p = 0

  for (const [slug, entry] of Object.entries(pricingMap || {})) {
    if (!entry?.rows?.length) continue
    const maxDur = MAX_DURATION_BY_SLUG.get(slug) ?? null
    const [d1, d2] = durationColumnsForMax(maxDur)
    for (const row of entry.rows) {
      if (row.apimart) allowed.add(formatModelUsd(row.apimart))
      if (row.official) allowed.add(formatModelUsd(row.official))
      if (row.unit === 'second') {
        const rate = parseModelUsdRate(row.apimart)
        if (Number.isFinite(rate) && rate > 0) {
          allowed.add(`$${(rate * d1).toFixed(2)}`)
          allowed.add(`$${(rate * d2).toFixed(2)}`)
          allowed.add(`$${(rate * 10).toFixed(2)}`)
        }
      }
    }
    const est = estimateVideo10s1080p(slug, pricingMap)
    if (est) {
      allowed.add(est.formatted)
      if (est.cost10s > max10s1080p) max10s1080p = est.cost10s
    }
  }

  const tickCeil = Math.max(1, Math.ceil(max10s1080p))
  for (let tick = 0; tick <= tickCeil; tick += 1) {
    allowed.add(`$${tick}`)
  }

  return Object.freeze([...allowed])
}

export const MODEL_PAGE_ALLOWED_AMOUNTS = buildModelPageAllowedAmounts()
