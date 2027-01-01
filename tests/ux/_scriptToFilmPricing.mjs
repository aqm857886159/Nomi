// 从贴剧本到导出 MP4 付费走查：模型配置、硬上限、报价解析与供应商请求体核对。
import fs from 'node:fs'
import path from 'node:path'
import { require as tsxRequire } from 'tsx/cjs/api'

import { repoRoot } from './_launchApp.mjs'
import { DEFAULT_PAID_BRAIN, spendReceipt } from './_paidRun.mjs'

export const BRAIN = DEFAULT_PAID_BRAIN
export const IMAGE_MODEL = Object.freeze({ vendorKey: 'apimart', modelKey: 'gpt-image-2', labelZh: 'GPT Image 2' })
export const VIDEO_MODEL = Object.freeze({
  vendorKey: 'apimart',
  modelKey: 'doubao-seedance-2.0',
  variantId: 'mini',
  labelZh: 'Seedance 2.0 Mini',
  resolution: '480p',
})

/** 整场硬上限 0.60 美元写死，只能往下压。图最多 6 张（3 首帧 + 最多 3 参考卡），视频最多 3 条。 */
export const HARD_CAP_USD = 0.60
export const MAX_SHOT_IMAGES = 3
export const MAX_ANCHOR_IMAGES = 3
export const MAX_IMAGES = MAX_SHOT_IMAGES + MAX_ANCHOR_IMAGES
export const MAX_VIDEOS = 3

/** 虚构的雨伞店三镜短剧本：每镜一句，无真品牌、无真人名。 */
export const UMBRELLA_SCRIPT = [
  '镜头一：梅雨午后的青石老街，一间挂着「晴雨伞铺」木牌的小店门前水花四溅，暖黄灯光从玻璃窗透出来。',
  '镜头二：店内木架上一把墨绿色竹柄折伞缓缓撑开，细密水珠顺着防水伞面滑落。',
  '镜头三：年轻顾客撑着这把墨绿折伞推门走进细雨街巷，背影轻快，画面浮现「晴雨伞铺 · 为你撑起晴天」。',
].join('\n')

/** 读取并校验整场花费上限：缺省 0.60 美元，环境变量只能往下压。 */
export function resolveCapUsd(env = process.env) {
  const raw = env.NOMI_REAL_CAP_USD
  if (raw === undefined || String(raw).trim() === '') return HARD_CAP_USD
  const value = Number(raw)
  if (!Number.isFinite(value) || value <= 0 || value > HARD_CAP_USD) {
    throw new Error(`上限只能往下压，最多 ${HARD_CAP_USD.toFixed(2)} 美元，收到 ${JSON.stringify(raw)}（一分钱没花）`)
  }
  return value
}

/** 从仓内单一真相源读取 APIMart 积分换算率、参考汇率与文字单价。 */
export function readPricingRates() {
  const snapshot = JSON.parse(fs.readFileSync(path.join(repoRoot, 'electron/catalog/priceSnapshot.json'), 'utf8'))
  const creditsPerUsd = Number(snapshot?.vendors?.apimart?.creditsPerUsd?.rate)
  if (!Number.isFinite(creditsPerUsd) || creditsPerUsd <= 0) {
    throw new Error('读不到 electron/catalog/priceSnapshot.json 里的 apimart creditsPerUsd.rate')
  }
  const { BUILTIN_USD_TO_CNY_RATE } = tsxRequire('../../src/workbench/generationCanvas/spend/sendCostFormat.ts', import.meta.url)
  const { APIMART_TEXT_MODELS } = tsxRequire('../../electron/catalog/apimartTexts.ts', import.meta.url)
  const brainPricing = APIMART_TEXT_MODELS.find((row) => row.modelKey === BRAIN.modelKey)?.tokenPricing
  if (!brainPricing) throw new Error(`读不到 ${BRAIN.modelKey} 的文字单价`)
  const imageRateUsd = snapshot?.vendors?.apimart?.models?.['gpt-image-2']?.unitRates?.['1k'] ?? null
  const videoRatePerSecUsd = snapshot?.vendors?.apimart?.models?.['seedance-2.0-mini']?.unitRates?.['480p'] ?? null
  return { creditsPerUsd, usdToCnyRate: BUILTIN_USD_TO_CNY_RATE, brainPricing, imageRateUsd, videoRatePerSecUsd }
}

/**
 * 解析界面按钮或确认卡上印出的报价，折算为美元。
 * 遇到「价未知」/ 未计入 / 读不出正数 → 直接抛错（绝不放行）。
 */
export function parsePrintedPriceToUsd(rawText, { creditsPerUsd, usdToCnyRate }, contextLabel) {
  const text = String(rawText ?? '').replace(/\s+/g, ' ').trim()
  if (!text) throw new Error(`${contextLabel}：没有印出报价（空文本），拒绝点击`)
  if (/价未知|未知|未计入|unknown/i.test(text)) {
    throw new Error(`${contextLabel}：报价含未知项（「${text}」），按规则拒绝点击`)
  }
  let usd = 0
  let matched = 0
  for (const match of text.matchAll(/(?:US)?\$\s*([\d,]+(?:\.\d+)?)/gi)) {
    const n = Number(match[1].replace(/,/g, ''))
    if (Number.isFinite(n) && n > 0) { usd += n; matched += 1 }
  }
  for (const match of text.matchAll(/[¥￥]\s*([\d,]+(?:\.\d+)?)/g)) {
    const n = Number(match[1].replace(/,/g, ''))
    if (Number.isFinite(n) && n > 0) { usd += n / usdToCnyRate; matched += 1 }
  }
  // 中文字符后不能跟 ASCII \b
  for (const match of text.matchAll(/([\d,]+(?:\.\d+)?)\s*(?:积分|点|credits?\b)/gi)) {
    const n = Number(match[1].replace(/,/g, ''))
    if (Number.isFinite(n) && n > 0) { usd += n / creditsPerUsd; matched += 1 }
  }
  if (matched === 0 || !(usd > 0)) {
    throw new Error(`${contextLabel}：读不出有效报价（「${text}」），拒绝点击`)
  }
  return { usd, rawText: text }
}

/** 按项目落盘的助手转录 usage 估算本次拆镜头花掉的文字模型美元费。 */
export function computeAssistantUsd(projectRoot, brainPricing) {
  const usage = spendReceipt(projectRoot).text
  if (!usage) return { usd: 0, usage: null }
  const input = Number(usage.input) || 0
  const output = Number(usage.output) || 0
  const cacheRead = Number(usage.cacheRead) || 0
  const usd = (input * brainPricing.inputPerMTokUsd
    + output * brainPricing.outputPerMTokUsd
    + cacheRead * (brainPricing.cacheReadPerMTokUsd ?? 0)) / 1e6
  return { usd, usage }
}

/** 在给定预算账本里检查下一笔会不会超硬上限，超就抛错。 */
export function assertWithinBudget(budgetState, nextUsd, label) {
  const projected = budgetState.spentUsd + nextUsd
  if (projected > budgetState.capUsd + 1e-9) {
    throw new Error(
      `预算拦截（未点击 ${label}）：本次报价约 $${nextUsd.toFixed(4)}，加上已花 $${budgetState.spentUsd.toFixed(4)} 合计 $${projected.toFixed(4)}，超过硬上限 $${budgetState.capUsd.toFixed(2)}`,
    )
  }
}

/** 校验发往供应商（或演练替身）的出图与出视频请求体：图按真点条数核对（≤ 6 张，1K），视频按真点条数核对（≤ 3 条，Mini / 480p / 最短时长 / 带首帧图）。 */
export function inspectVendorMediaRequests(allowedRequests, { expectedImages, expectedVideos, minSeconds }) {
  const isPostPath = (entry, re) => entry?.kind === 'allowed-request' && entry.method === 'POST' && re.test(new URL(entry.url).pathname)
  const parseBody = (entry) => { try { return JSON.parse(String(entry?.body?.text ?? '')) } catch { return null } }
  const imageReqs = allowedRequests.filter((e) => isPostPath(e, /\/images\/generations$/))
  const videoReqs = allowedRequests.filter((e) => isPostPath(e, /\/videos\/generations$/))

  const problems = []
  if (imageReqs.length !== expectedImages || imageReqs.length > MAX_IMAGES) {
    problems.push(`出图请求 ${imageReqs.length} 次（预期 ${expectedImages}，硬上限 ${MAX_IMAGES}）`)
  }
  if (videoReqs.length !== expectedVideos || videoReqs.length > MAX_VIDEOS) {
    problems.push(`出视频请求 ${videoReqs.length} 次（预期 ${expectedVideos}，硬上限 ${MAX_VIDEOS}）`)
  }

  const imageBodies = imageReqs.map((e, idx) => {
    const body = parseBody(e)
    if (!body) problems.push(`第 ${idx + 1} 张图请求体读不出来`)
    else {
      if (body.model !== IMAGE_MODEL.modelKey) problems.push(`第 ${idx + 1} 张图模型是 ${body.model}，应是 ${IMAGE_MODEL.modelKey}`)
      if (body.resolution && String(body.resolution).toLowerCase() !== '1k') problems.push(`第 ${idx + 1} 张图清晰度是 ${body.resolution}，要求 1K 或以下`)
    }
    return { model: body?.model ?? null, resolution: body?.resolution ?? null, size: body?.size ?? null }
  })

  const videoBodies = videoReqs.map((e, idx) => {
    const body = parseBody(e)
    const hasFirstFrame = Boolean(
      (Array.isArray(body?.image_urls) && body.image_urls.length > 0)
      || (Array.isArray(body?.image_with_roles) && body.image_with_roles.length > 0),
    )
    if (!body) problems.push(`第 ${idx + 1} 条视频请求体读不出来`)
    else {
      if (!/seedance-2\.0-mini$/i.test(String(body.model ?? ''))) problems.push(`第 ${idx + 1} 条视频模型是 ${body.model}，应是 Seedance 2.0 Mini`)
      if (String(body.resolution ?? '').toLowerCase() !== '480p') problems.push(`第 ${idx + 1} 条视频清晰度是 ${body.resolution}，应是 480p`)
      if (minSeconds && Number(body.duration) !== minSeconds) problems.push(`第 ${idx + 1} 条视频时长是 ${body.duration}，应是最短档 ${minSeconds}`)
      if (!hasFirstFrame) problems.push(`第 ${idx + 1} 条视频请求体里没带首帧图（image_urls / image_with_roles 为空）`)
    }
    return { model: body?.model ?? null, resolution: body?.resolution ?? null, duration: body?.duration ?? null, hasFirstFrame }
  })

  return { imageCount: imageReqs.length, videoCount: videoReqs.length, imageBodies, videoBodies, problems }
}
