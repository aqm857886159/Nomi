#!/usr/bin/env node
// 门岗：官网价格只有一个家（方案 §5.1、§10 门岗；D-1206-site-sample-five 第 2 条、D-1207-site-style-a 改成「一处可写」）。
//
// 为什么管：中转价格一直在变，Nomi 又不经手钱，散落在页面各处的数字一旦写出来就是过期的错话。
// 所以价格只能由 scripts/marketing/prices.mjs 的 renderPriceTable 出（首页「01 / 价格」那张对照表），
// 那张表的金额列名带「预估」、表下写一次出处与核对日期，金额只来自 PRICE_ROWS。本门岗：
//   · 价格块（[data-price-table]）：核对日期等于 PRICE_CHECKED、列名带「预估」、块里每个金额都在 PRICE_AMOUNTS 里；
//   · 价格块以外：照旧一个报价写法都不许有。
//
// 判据只拦「真的在报价」的写法，不拦只是**谈到价格这个词**的句子：
//   1. 货币符号紧挨着数字（¥99、$5、100￥）；
//   2. 数字紧跟 元 / 美元 / 积分 / credits（99 元、9.9 美元、100 积分、10 credits）；
//   3. 按秒 / 按次 / 每张 …… 计费，以及 billed / charged per second、per image billing 这类计价说法。
// 不拦：「价格、招牌、标语这类要出现在图里的文字」「价签」「全场 8 折」（海报上要写的字，不是 Nomi 的价）、
// 「4 seconds per image」（速度，不是计价）、「按秒分段写节奏」「5 个元素」。
// 扫的是页面上读者看得见的字（正文、标题、描述），脚本、样式和 JSON-LD 不扫。
// 提示词原文块（<pre class="prompt-text">）也不扫：那是第三方仓库的原样转载（按许可证必须保留原文），
// 里面的 `Price: "$280"` 是让图像模型画进海报的字，不是 Nomi 的报价。同样的字写进正文就会红。
//
// 用法：node scripts/check-site-pricing.mjs [--root <官网副本目录>]
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { listIndexableHtmlFiles, metaContent, readRelative, rootFromArgs, titleOf, visibleText } from './marketing/html-scan.mjs'
import {
  CALCULATOR_ALLOWED_AMOUNTS,
  CALCULATOR_CHECKED,
  CALCULATOR_ESTIMATE_NOTES,
  buildMetasoPageAllowedAmounts,
  getMetasoPricing,
  METASO_TABLE_PRICE_NOTES,
  MODEL_PAGE_ALLOWED_AMOUNTS,
  MODEL_PRICE_ESTIMATE_PATTERN,
  MODEL_PRICING_BY_SLUG,
  MODEL_TABLE_PRICE_NOTES,
  PRICE_AMOUNTS,
  PRICE_CHECKED,
  PRICE_ESTIMATE_LABELS,
  PRICE_EXAMPLES,
} from './marketing/prices.mjs'

export const PRICE_RULES = [
  { id: 'currency-next-to-number', note: '货币符号紧挨着数字', pattern: /[¥￥$€£]\s?\d|\d\s?[¥￥$€£]/ },
  // 「元」后面跟这些字时是别的词（元素、元数据、元宇宙……），不是价格单位。
  { id: 'number-with-price-unit', note: '数字紧跟 元/美元/积分/credits', pattern: /\d+(?:\.\d+)?\s?(?:元(?![素数宇件年旦宵首老气音帅朝代神])|美元|积分|credits?(?![A-Za-z]))/i },
  { id: 'billed-per-unit', note: '按秒/按次/每张计费，或 billed per second/image 这类计价说法', pattern: /(?:按秒|按次|每张|每次)\s?(?:计费|收费|付费)|\b(?:billed|charged?|priced)\s+per\s+(?:second|image|video|generation)\b|\bper\s+(?:second|image|video|generation)\s+(?:billing|pricing|charge|fee)\b/i },
]

/** 一段文字里的全部「报价」命中（空数组 = 干净）。每条带命中原文和前后各一小段上下文。 */
export function findPriceMentions(text) {
  const mentions = []
  for (const rule of PRICE_RULES) {
    for (const match of text.matchAll(new RegExp(rule.pattern.source, `${rule.pattern.flags.replace('g', '')}g`))) {
      const start = Math.max(0, match.index - 18)
      mentions.push({ rule: rule.id, note: rule.note, match: match[0], context: text.slice(start, match.index + match[0].length + 18) })
    }
  }
  return mentions
}

const PROMPT_PAYLOAD = /<pre\b[^>]*\bclass="[^"]*\bprompt-text\b[^"]*"[^>]*>[\s\S]*?<\/pre>/gi
// 价格块是 prices.mjs 的固定结构：外层 div[data-price-table] > div.price-scroll（里面只有 table）+ 一条 note()（出处与日期）。
// 计算器块同样由 prices.mjs 产出：section[data-price-calculator]（不含嵌套 section，且包含 data-calc-total 与 data-calc-lines）。
// 结构一改这条就匹配不上，块里的金额会被当成块外报价拦下（宁红不漏）。
const PRICE_BLOCK = /<div\b[^>]*\bdata-price-table\b[^>]*>(?:(?!<div\b)[\s\S])*?<div\b[\s\S]*?<\/div>[\s\S]*?<\/div>/gi
const CALCULATOR_BLOCK = /<section\b[^>]*\bdata-price-calculator\b[^>]*>(?:(?!<section\b)[\s\S])*?\bdata-calc-total\b(?:(?!<section\b)[\s\S])*?\bdata-calc-lines\b(?:(?!<section\b)[\s\S])*?<\/section>/gi
const SNAPSHOT_BREAKDOWN_BLOCK = /<section\b[^>]*\bdata-price-snapshot-breakdown\b[^>]*>(?:(?!<section\b)[\s\S])*?<table\b(?:(?!<section\b)[\s\S])*?<\/section>/gi
const EXAMPLE_BLOCK = /<section\b[^>]*\bdata-price-examples\b[^>]*>(?:(?!<section\b)[\s\S])*?<\/section>/gi
const MODEL_HERO_PRICE_BLOCK = /<section\b[^>]*\bdata-model-hero-price\b[^>]*>(?:(?!<section\b)[\s\S])*?\bdata-hero-price-stat\b(?:(?!<section\b)[\s\S])*?<\/section>/gi
const MODEL_SCORES_PRICE_BLOCK = /<section\b[^>]*\bdata-model-scores-price\b[^>]*>(?:(?!<section\b)[\s\S])*?<\/section>/gi
const MODEL_TABLE_PRICE_BLOCK = /<article\b[^>]*\bdata-model-price-table\b[^>]*>(?:(?!<article\b)[\s\S])*?\bdata-price-grid\b(?:(?!<article\b)[\s\S])*?class="note"(?:(?!<article\b)[\s\S])*?<\/article>/gi
const METASO_VENDOR_PRICE_BLOCK = /<details\b[^>]*\bdata-vendor-price-table="metaso"[^>]*>(?:(?!<details\b)[\s\S])*?<\/details>/gi
const METASO_AMOUNT = /(\d+(?:\.\d+)?)\s?(?:点|credits?(?![A-Za-z]))/gi
const AMOUNT = /[$¥￥€£]\s?\d+(?:\.\d+)?/g
const SINGLE_DECIMAL_AMOUNT = /^[$¥￥€£]\d+\.\d$/
const AT_LEAST_TWO_DECIMALS_AMOUNT = /^[$¥￥€£]\d+\.\d{2,}$/

// 新上架页：首屏与常见问题两节带 data-price-launch。日期跟价目表里这个模型自己的取价日，金额只认它自己的单价和 10 秒价。
const LAUNCH_PRICE_BLOCK = /<section\b[^>]*\bdata-price-launch\b[^>]*>(?:(?!<section\b)[\s\S])*?<\/section>/gi

function launchAmounts(slug, pricingMap) {
  const rates = (pricingMap[slug]?.rows ?? []).map((row) => Number(String(row.apimart).slice(1))).filter((rate) => rate > 0)
  return new Set(rates.flatMap((rate) => [`$${rate.toFixed(2)}`, `$${(rate * 10).toFixed(2)}`]))
}

export function launchBlockProblems(html, pricingMap = MODEL_PRICING_BY_SLUG) {
  const problems = []
  for (const [block] of html.matchAll(LAUNCH_PRICE_BLOCK)) {
    const slug = block.match(/\bdata-price-model="([^"]+)"/)?.[1]
    const checked = block.match(/\bdata-checked="([^"]*)"/)?.[1]
    const expected = pricingMap[slug]?.checkedAt
    if (!expected || checked !== expected) problems.push(`新上架页价格核对日期是 ${checked ?? '（没写）'}，应为 ${expected ?? `价目表里 ${slug} 的取价日`}`)
    const text = visibleText(block)
    if (expected && !text.includes(expected)) problems.push(`新上架页价格旁没写取价日 ${expected}`)
    const allowed = launchAmounts(slug, pricingMap)
    for (const [amount] of text.matchAll(AMOUNT)) {
      if (!allowed.has(amount.replace(/\s/g, ''))) problems.push(`新上架页金额 ${amount} 不是价目表里 ${slug} 的单价或 10 秒价`)
    }
  }
  return problems
}

/** 一页上读者看得到的、由我们负责的文字：正文（不含提示词原文块、合格价格表、合格计算器块与合格模型页价格块）+ 标题 + meta 描述。 */
export function pageText(html, pricingMap = MODEL_PRICING_BY_SLUG) {
  // 新上架页的标题和描述直接答价钱：只放行这一页自己那个模型的价。
  const launchSlug = html.match(/<section\b[^>]*\bdata-price-launch\b[^>]*\bdata-price-model="([^"]+)"/)?.[1]
  const own = launchSlug ? launchAmounts(launchSlug, pricingMap) : new Set()
  const head = (text) => String(text).replace(AMOUNT, (amount) => (own.has(amount.replace(/\s/g, '')) ? ' ' : amount))
  return [
    visibleText(
      html
        .replace(PROMPT_PAYLOAD, ' ')
        .replace(PRICE_BLOCK, ' ')
        .replace(CALCULATOR_BLOCK, ' ')
        .replace(SNAPSHOT_BREAKDOWN_BLOCK, ' ')
        .replace(EXAMPLE_BLOCK, ' ')
        .replace(MODEL_HERO_PRICE_BLOCK, ' ')
        .replace(MODEL_SCORES_PRICE_BLOCK, ' ')
        .replace(MODEL_TABLE_PRICE_BLOCK, ' ')
        .replace(LAUNCH_PRICE_BLOCK, ' '),
    ),
    head(titleOf(html) ?? ''),
    head(metaContent(html, 'name', 'description') ?? ''),
  ].join('\n')
}

function checkAmountDecimals(rawAmount, label, problems, { allowIntegerAxisTicks = false } = {}) {
  const compact = rawAmount.replace(/\s/g, '')
  if (SINGLE_DECIMAL_AMOUNT.test(compact)) {
    problems.push(`${label}金额 ${rawAmount} 只有一位小数，必须至少保留两位小数`)
    return false
  }
  if (!allowIntegerAxisTicks && !AT_LEAST_TWO_DECIMALS_AMOUNT.test(compact)) {
    problems.push(`${label}金额 ${rawAmount} 小数位不足两位，必须至少保留两位小数`)
    return false
  }
  return true
}

// 模型页：每个价格块都要把「预估」标在价格旁；核对日期整页只写一次（价格表那条 note），所以这里只查 data-checked 与「预估」。
function checkModelBlocks(html, regex, label, requiredNotes, problems, { allowIntegerAxisTicks = false } = {}) {
  for (const [block] of html.matchAll(regex)) {
    const checked = block.match(/\bdata-checked="([^"]*)"/)?.[1]
    if (checked !== PRICE_CHECKED) problems.push(`${label}核对日期是 ${checked ?? '（没写）'}，应为 ${PRICE_CHECKED}`)
    const text = visibleText(block)
    if (requiredNotes === MODEL_PRICE_ESTIMATE_PATTERN ? !requiredNotes.test(text) : !Object.values(requiredNotes).some((note) => text.includes(note))) {
      problems.push(`${label}缺「预估」标注${requiredNotes === MODEL_PRICE_ESTIMATE_PATTERN ? '' : '（或核对日期）'}`)
    }
    for (const [amount] of text.matchAll(AMOUNT)) {
      checkAmountDecimals(amount, label, problems, { allowIntegerAxisTicks })
      if (!MODEL_PAGE_ALLOWED_AMOUNTS.includes(amount.replace(/\s/g, ''))) {
        problems.push(`${label}金额 ${amount} 不在 prices.mjs 的模型价格现算集合里`)
      }
    }
  }
}

/** 页面上每个价格块 / 计算器块 / 模型页价格块的问题（空数组 = 合格）：核对日期、预估说明句、至少两位小数、表外金额。 */
export function priceBlockProblems(html) {
  const problems = launchBlockProblems(html)
  for (const [block] of html.matchAll(PRICE_BLOCK)) {
    const checked = block.match(/\bdata-checked="([^"]*)"/)?.[1]
    if (checked !== PRICE_CHECKED) problems.push(`核对日期是 ${checked ?? '（没写）'}，应为 ${PRICE_CHECKED}`)
    const text = visibleText(block)
    // 2026-12-20：不再逐块要整句说明（页面上重复小字的来源之一）。只要求两样：「预估」标在金额列名上、本页写出一次核对日期。
    if (!Object.values(PRICE_ESTIMATE_LABELS).some((label) => text.includes(label))) problems.push('金额列名上缺「预估」标注')
    // 核对日期按页写一次：本页任何一处（表下 note、「核对出处」折叠）写出即可。
    if (!visibleText(html).includes(PRICE_CHECKED)) problems.push(`价格块所在页面没有写出核对日期 ${PRICE_CHECKED}`)
    for (const [amount] of text.matchAll(AMOUNT)) {
      checkAmountDecimals(amount, '', problems)
      if (!PRICE_AMOUNTS.includes(amount.replace(/\s/g, ''))) problems.push(`金额 ${amount} 不在 prices.mjs 的 PRICE_ROWS 里`)
    }
  }
  for (const [block] of [...html.matchAll(CALCULATOR_BLOCK), ...html.matchAll(SNAPSHOT_BREAKDOWN_BLOCK)]) {
    const checked = block.match(/\bdata-checked="([^"]*)"/)?.[1]
    if (checked !== CALCULATOR_CHECKED) problems.push(`计算器核对日期是 ${checked ?? '（没写）'}，应为 ${CALCULATOR_CHECKED}`)
    const text = visibleText(block)
    if (!Object.values(CALCULATOR_ESTIMATE_NOTES).some((note) => text.includes(note))) problems.push('计算器缺「核对日期 + 实际以扣费为准」声明')
    for (const [amount] of text.matchAll(AMOUNT)) {
      checkAmountDecimals(amount, '计算器', problems)
      if (!CALCULATOR_ALLOWED_AMOUNTS.includes(amount.replace(/\s/g, ''))) problems.push(`计算器金额 ${amount} 不在 priceSnapshot.json 现算集合里`)
    }
  }
  for (const [block] of html.matchAll(EXAMPLE_BLOCK)) {
    const checked = block.match(/\bdata-checked="([^"]*)"/)?.[1]
    if (checked !== PRICE_CHECKED) problems.push(`片型预估核对日期是 ${checked ?? '（没写）'}，应为 ${PRICE_CHECKED}`)
    const text = visibleText(block)
    if (!/预估|Estimate|概算/.test(text)) problems.push('片型预估缺「预估」标注')
    for (const [amount] of text.matchAll(AMOUNT)) {
      if (!PRICE_EXAMPLES.some((item) => item.total === amount.replace(/\s/g, ''))) problems.push(`片型预估金额 ${amount} 不是 prices.mjs 现算的`)
    }
  }
  checkModelBlocks(html, MODEL_HERO_PRICE_BLOCK, '模型首屏价格块', MODEL_PRICE_ESTIMATE_PATTERN, problems)
  checkModelBlocks(html, MODEL_SCORES_PRICE_BLOCK, '模型分数散点/对比价格块', MODEL_PRICE_ESTIMATE_PATTERN, problems, { allowIntegerAxisTicks: true })
  checkModelBlocks(html.replace(METASO_VENDOR_PRICE_BLOCK, ''), MODEL_TABLE_PRICE_BLOCK, '模型价格表块', MODEL_TABLE_PRICE_NOTES, problems)
  for (const [block] of html.matchAll(METASO_VENDOR_PRICE_BLOCK)) {
    const checked = block.match(/\bdata-checked="([^"]*)"/)?.[1]
    const slug = block.match(/\bdata-price-model="([^"]+)"/)?.[1]
    const entry = getMetasoPricing(slug)
    if (!entry) {
      problems.push(`秘塔 AI 价格块缺少有效型号 ${slug ?? ''}`)
      continue
    }
    if (checked !== entry.checkedAt) {
      problems.push(`秘塔 AI 价格块核对日期是 ${checked ?? '（没写）'}，应为 ${entry.checkedAt}`)
    }
    const text = visibleText(block)
    const allowed = buildMetasoPageAllowedAmounts({ [slug]: entry })
    if (!Object.values(METASO_TABLE_PRICE_NOTES[slug]).some(note => text.includes(note))) {
      problems.push(`秘塔 AI ${slug} 缺少核对日期、计费规则或预估说明`)
    }
    if (!text.includes(`${entry.minSeconds}–${entry.maxSeconds} `) || (!entry.longMultiplier && /双倍|2×/.test(text))) {
      problems.push(`秘塔 AI ${slug} 时长或倍率错误`)
    }
    if (text.match(AMOUNT)) problems.push(`秘塔 AI ${slug} 点数表混入其他货币`)
    for (const match of text.matchAll(METASO_AMOUNT)) {
      const amount = match[1]
      if (!/^\d+\.\d{2,}$/.test(amount)) {
        problems.push(`秘塔 AI 价格块金额 ${match[0]} 小数位不足两位，必须至少保留两位小数`)
      } else if (!allowed.includes(amount)) {
        problems.push(`秘塔 AI 价格块金额 ${match[0]} 不在 ${slug} 的点数表里`)
      }
    }
  }
  return problems
}

export function main({ root = rootFromArgs(), log = console.log, error = console.error } = {}) {
  const pages = listIndexableHtmlFiles(root)
  const offenders = []
  const badBlocks = []
  let blocks = 0
  for (const file of pages) {
    const html = readRelative(root, file)
    blocks +=
      [...html.matchAll(PRICE_BLOCK)].length +
      [...html.matchAll(CALCULATOR_BLOCK)].length +
      [...html.matchAll(SNAPSHOT_BREAKDOWN_BLOCK)].length +
      [...html.matchAll(EXAMPLE_BLOCK)].length +
      [...html.matchAll(MODEL_HERO_PRICE_BLOCK)].length +
      [...html.matchAll(MODEL_SCORES_PRICE_BLOCK)].length +
      [...html.matchAll(MODEL_TABLE_PRICE_BLOCK)].length
    for (const problem of priceBlockProblems(html)) badBlocks.push({ file, problem })
    for (const mention of findPriceMentions(pageText(html))) offenders.push({ file, ...mention })
  }
  if (offenders.length || badBlocks.length) {
    error(`✖ 官网价格只有一个家门岗未通过：价格块外报价 ${offenders.length} 处，价格块问题 ${badBlocks.length} 处`)
    for (const item of offenders) error(`  - ${item.file}: 「${item.match}」（${item.note}）…${item.context.replace(/\s+/g, ' ')}…`)
    for (const item of badBlocks) error(`  - ${item.file}: 价格块 ${item.problem}`)
    error('  → 价格只由 scripts/marketing/prices.mjs 的 renderPriceTable 出；别处删掉报价，改成只说能力。')
    return 1
  }
  log(`✅ 官网价格只有一个家门岗通过：${pages.length} 个页面，${blocks} 个价格块合格，块外没有任何报价写法`)
  return 0
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = main()
