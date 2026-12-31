// 30 秒 AI 广告片预算拆解与计算器单价真源（只读 electron/catalog/priceSnapshot.json，不手写金额与日期）。
// 供 /tools/ai-video-cost-calculator 与 /en/tools/ai-video-cost-calculator 渲染，并向
// scripts/marketing/prices.mjs 与 scripts/check-site-pricing.mjs 导出唯一单价集合与核对日期。
// 当数据引入：文档站会把这个文件打包挪位置，按文件路径去读会找不着。
import siteData from '../../marketing/data/site-data.json' with { type: 'json' }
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

const SHOTS = 6
const SECONDS_PER_SHOT = 5
const TOTAL_SECONDS = SHOTS * SECONDS_PER_SHOT // 30 秒

const TIER_SPECS = Object.freeze([
  {
    id: 'seedance-2-0-480p',
    slug: 'seedance-2-0',
    modelId: 'seedance-2.0',
    tier: '480p',
    label: { 'zh-CN': 'Seedance 2.0 · 480p（低清试拍）', en: 'Seedance 2.0 · 480p (draft pass)' },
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
    label: { 'zh-CN': 'Seedance 2.0 · 1080p（成片）', en: 'Seedance 2.0 · 1080p (final)' },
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
    label: { 'zh-CN': '可灵 3.0 · 1080p 带声', en: 'Kling 3.0 · 1080p with audio' },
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
])

/** 互动计算器使用的模型清单：与 30 秒拆解表同源，全部读自 electron/catalog/priceSnapshot.json。 */
const EXTRA_CALCULATOR_SPECS = Object.freeze([
  {
    id: 'kling-3-720p-audio',
    slug: 'kling-3-0',
    modelId: 'kling-v3',
    tier: 'sound',
    unit: 'second',
    label: { 'zh-CN': '可灵 3.0 · 720p 带声', en: 'Kling 3.0 · 720p with audio' },
  },
  {
    id: 'seedance-2-5-480p',
    slug: 'seedance-2-5',
    modelId: 'seedance-2.5',
    tier: '480p',
    unit: 'second',
    label: { 'zh-CN': 'Seedance 2.5 · 480p', en: 'Seedance 2.5 · 480p' },
  },
  {
    id: 'seedance-2-5-720p',
    slug: 'seedance-2-5',
    modelId: 'seedance-2.5',
    tier: '720p',
    unit: 'second',
    label: { 'zh-CN': 'Seedance 2.5 · 720p', en: 'Seedance 2.5 · 720p' },
  },
  {
    id: 'veo3-1-fast-silent',
    slug: 'veo3-1-fast-official',
    modelId: 'veo3.1-fast-official',
    tier: '720p',
    unit: 'second',
    label: { 'zh-CN': 'Veo 3.1 Fast · 720p 无声', en: 'Veo 3.1 Fast · 720p silent' },
  },
  {
    id: 'veo3-1-fast-audio',
    slug: 'veo3-1-fast-official',
    modelId: 'veo3.1-fast-official',
    tier: '720p-audio',
    unit: 'second',
    label: { 'zh-CN': 'Veo 3.1 Fast · 720p 带声', en: 'Veo 3.1 Fast · 720p with audio' },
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

function videoDurations(slug) {
  const facts = siteData.models.find(model => model.slug === slug)?.facts
  const fixed = facts?.fixedDurationByVendor?.apimart
  const range = facts?.durationByVendor?.apimart ?? facts?.durationSeconds
  const seconds = fixed != null ? [fixed] : range?.options ??
    Array.from({ length: range?.max - range?.min + 1 }, (_, i) => range.min + i)
  const durations = [...new Set(seconds.map(Number))].sort((a, b) => a - b)
  if (!durations.length || durations.some(n => !Number.isSafeInteger(n) || n <= 0)) {
    throw new Error(`Missing APIMart duration capability for ${slug}`)
  }
  return Object.freeze(durations)
}

export const SNAPSHOT_CALCULATOR_ROWS = Object.freeze([
  ...TIER_SPECS.map((spec) => Object.freeze({
    id: spec.id,
    slug: spec.slug,
    label: spec.label,
    apimart: formatRateUsd(readRate(spec.modelId, spec.tier)),
    durations: videoDurations(spec.slug),
    unit: 'second',
  })),
  ...EXTRA_CALCULATOR_SPECS.map((spec) => Object.freeze({
    id: spec.id,
    slug: spec.slug,
    label: spec.label,
    apimart: formatRateUsd(readRate(spec.modelId, spec.tier)),
    ...(spec.unit === 'second' ? { durations: videoDurations(spec.slug) } : {}),
    unit: spec.unit,
  })),
])

const KEYFRAME_RATE = readRate('seedream-5-5', '2k')
const KEYFRAME_TAKES = 2
const KEYFRAME_TOTAL = SHOTS * KEYFRAME_TAKES * KEYFRAME_RATE

const TIER_ROWS = Object.freeze(
  TIER_SPECS.map((spec) => {
    const rate = readRate(spec.modelId, spec.tier)
    const once = TOTAL_SECONDS * rate
    const twice = TOTAL_SECONDS * 2 * rate
    const thrice = TOTAL_SECONDS * 3 * rate
    return Object.freeze({
      ...spec,
      rate,
      rateText: formatRateUsd(rate),
      onceText: formatTotalUsd(once),
      twiceText: formatTotalUsd(twice),
      thriceText: formatTotalUsd(thrice),
    })
  }),
)

const s2DraftRate = readRate('seedance-2.0', '480p')
const s2FinalRate = readRate('seedance-2.0', '1080p')
const directHdThreeTakes = TOTAL_SECONDS * 3 * s2FinalRate
const draftTwoTakes = TOTAL_SECONDS * 2 * s2DraftRate
const finalOneTake = TOTAL_SECONDS * 1 * s2FinalRate
const twoStepVideoTotal = draftTwoTakes + finalOneTake
const twoStepWithKeyframes = twoStepVideoTotal + KEYFRAME_TOTAL
const twoStepSavings = directHdThreeTakes - twoStepVideoTotal

// Seedance 2.5（样片模式）是当前唯一带「样片模式」的视频模型（electron/shared/videoCapabilities/seedance25Apimart.ts）。
const sampleDraftRate = readRate('seedance-2.5', '480p')
const sampleDraftTwoTakes = TOTAL_SECONDS * 2 * sampleDraftRate
const sampleFinalRefRate = readRate('seedance-2.5', '1080p')

export const SNAPSHOT_COST_SUMMARY = Object.freeze({
  asOf: SNAPSHOT_COST_AS_OF,
  shots: SHOTS,
  secondsPerShot: SECONDS_PER_SHOT,
  totalSeconds: TOTAL_SECONDS,
  keyframeRate: formatRateUsd(KEYFRAME_RATE),
  keyframeTotal: formatTotalUsd(KEYFRAME_TOTAL),
  draftRate: formatRateUsd(s2DraftRate),
  finalRate: formatRateUsd(s2FinalRate),
  directHdThreeTakes: formatTotalUsd(directHdThreeTakes),
  draftTwoTakes: formatTotalUsd(draftTwoTakes),
  finalOneTake: formatTotalUsd(finalOneTake),
  twoStepVideoTotal: formatTotalUsd(twoStepVideoTotal),
  twoStepWithKeyframes: formatTotalUsd(twoStepWithKeyframes),
  twoStepSavings: formatTotalUsd(twoStepSavings),
  sampleDraftRate: formatRateUsd(sampleDraftRate),
  sampleDraftTwoTakes: formatTotalUsd(sampleDraftTwoTakes),
  sampleFinalRefRate: formatRateUsd(sampleFinalRefRate),
})

export const SNAPSHOT_COST_DISCLAIMER = Object.freeze({
  'zh-CN': `按 APIMart ${SNAPSHOT_COST_AS_OF} 的公开价算，实际以扣费为准。`,
  en: `Based on APIMart public rates (${SNAPSHOT_COST_AS_OF}); actual billing is determined by your provider.`,
})

/** 门岗用：30 秒拆解表与计算器公用的唯一允许金额集合（全量来自 priceSnapshot.json）。 */
export const SNAPSHOT_BREAKDOWN_ALLOWED_AMOUNTS = Object.freeze([
  ...new Set([
    ...SNAPSHOT_CALCULATOR_ROWS.map((row) => row.apimart),
    ...TIER_ROWS.flatMap((row) => [row.rateText, row.onceText, row.twiceText, row.thriceText]),
    SNAPSHOT_COST_SUMMARY.keyframeRate,
    SNAPSHOT_COST_SUMMARY.keyframeTotal,
    SNAPSHOT_COST_SUMMARY.draftRate,
    SNAPSHOT_COST_SUMMARY.finalRate,
    SNAPSHOT_COST_SUMMARY.directHdThreeTakes,
    SNAPSHOT_COST_SUMMARY.draftTwoTakes,
    SNAPSHOT_COST_SUMMARY.finalOneTake,
    SNAPSHOT_COST_SUMMARY.twoStepVideoTotal,
    SNAPSHOT_COST_SUMMARY.twoStepWithKeyframes,
    SNAPSHOT_COST_SUMMARY.twoStepSavings,
    SNAPSHOT_COST_SUMMARY.sampleDraftRate,
    SNAPSHOT_COST_SUMMARY.sampleDraftTwoTakes,
    SNAPSHOT_COST_SUMMARY.sampleFinalRefRate,
  ]),
])

const COPY = {
  'zh-CN': {
    heading: '一条 30 秒 AI 广告片，按镜数和清晰度怎么算？',
    intro: `按 6 镜 × 每镜 5 秒 = 30 秒算，视频花费 = 镜数 × 每镜秒数 × 平均出几次 × 每秒单价。以下均为预估，${SNAPSHOT_COST_DISCLAIMER['zh-CN']}`,
    colModel: '模型与清晰度',
    colRate: '每秒单价（预估）',
    col1x: '1 次成（30 秒）',
    col2x: '2 次成（留 1 倍重做）',
    col3x: '3 次成（留 2 倍重做）',
    retakeHeading: '重做要留多少预算才够？',
    retakeBody: `接单别按「每镜一次过」报价，至少按每镜 2 次算，人物特写或动作复杂的镜头按 3 次算。先出关键帧再转视频通常更省：用 Seedream 5.5 出 2K 关键帧，6 镜各出 2 张（12 张 × ${SNAPSHOT_COST_SUMMARY.keyframeRate} = ${SNAPSHOT_COST_SUMMARY.keyframeTotal}），远比视频出废了重跑便宜。`,
    twoStepHeading: '先低清试、再出高清，能省多少钱？',
    twoStepIntro: '以 Seedance 2.0 做 6 镜 × 5 秒为例，同样每镜要试 3 轮才能交片：',
    twoStepRows: [
      `直接用 1080p 试 3 轮：6 镜 × 5 秒 × 3 次 × ${SNAPSHOT_COST_SUMMARY.finalRate} = ${SNAPSHOT_COST_SUMMARY.directHdThreeTakes}（预估）`,
      `先用 480p 试 2 轮定动作与节奏：6 镜 × 5 秒 × 2 次 × ${SNAPSHOT_COST_SUMMARY.draftRate} = ${SNAPSHOT_COST_SUMMARY.draftTwoTakes}（预估）`,
      `定稿后只用 1080p 出 1 轮正片：6 镜 × 5 秒 × 1 次 × ${SNAPSHOT_COST_SUMMARY.finalRate} = ${SNAPSHOT_COST_SUMMARY.finalOneTake}（预估）`,
      `两步合计视频 ${SNAPSHOT_COST_SUMMARY.twoStepVideoTotal}，加上 12 张 2K 关键帧 ${SNAPSHOT_COST_SUMMARY.keyframeTotal}，共 ${SNAPSHOT_COST_SUMMARY.twoStepWithKeyframes}；光视频一项比全程 1080p 少花 ${SNAPSHOT_COST_SUMMARY.twoStepSavings}。`,
    ],
    sampleHonest: `这里先说一句实话：普通模型换清晰度重跑一次，画面不会和 480p 试拍那条一模一样——低清试的是动作、节奏和提示词写法。当前只有带「样片模式」的 Seedance 2.5（样片模式）能直接照着那条 480p 样片出 1080p 成片（72 小时内用样片号点「出高清」，不重发提示词和参考）：样片阶段按 Seedance 2.5 的 480p 算（${SNAPSHOT_COST_SUMMARY.sampleDraftRate} / 秒，30 秒试 2 轮约 ${SNAPSHOT_COST_SUMMARY.sampleDraftTwoTakes}）；出高清这一步 APIMart 按 token 单价结算，不按固定每秒标价（同日普通 Seedance 2.5 的 1080p 公开价为 ${SNAPSHOT_COST_SUMMARY.sampleFinalRefRate} / 秒，供参考）。`,
    sourceLine: `以上数字均为预估，${SNAPSHOT_COST_DISCLAIMER['zh-CN']}`,
  },
  en: {
    heading: 'What does a 30-second AI ad cost by shots and resolution?',
    intro: `For a standard 6-shot × 5-second (30s) UGC or product ad, video spend = shots × seconds per shot × average takes × per-second rate. All figures are estimates — ${SNAPSHOT_COST_DISCLAIMER.en}`,
    colModel: 'Model & resolution',
    colRate: 'Rate / sec (est.)',
    col1x: '1 take (30s)',
    col2x: '2 takes (typical)',
    col3x: '3 takes (strict client)',
    retakeHeading: 'How much retake buffer should you quote?',
    retakeBody: `Never quote a client assuming one take per shot. Budget 2 takes per shot as a baseline and 3 takes for close-up hands, faces, or tricky product moves. Locking stills first is cheap insurance: 6 shots × 2 takes on Seedream 5.5 at 2K is 12 images × ${SNAPSHOT_COST_SUMMARY.keyframeRate} = ${SNAPSHOT_COST_SUMMARY.keyframeTotal}, far cheaper than re-rolling video clips.`,
    twoStepHeading: 'How much does a low-res draft pass actually save?',
    twoStepIntro: 'Take Seedance 2.0 on a 6-shot × 5-second ad when each shot needs 3 tries to nail motion and framing:',
    twoStepRows: [
      `All 3 passes at 1080p: 6 shots × 5s × 3 takes × ${SNAPSHOT_COST_SUMMARY.finalRate} = ${SNAPSHOT_COST_SUMMARY.directHdThreeTakes} (est.)`,
      `2 draft passes at 480p to lock motion: 6 shots × 5s × 2 takes × ${SNAPSHOT_COST_SUMMARY.draftRate} = ${SNAPSHOT_COST_SUMMARY.draftTwoTakes} (est.)`,
      `1 final pass at 1080p after approval: 6 shots × 5s × 1 take × ${SNAPSHOT_COST_SUMMARY.finalRate} = ${SNAPSHOT_COST_SUMMARY.finalOneTake} (est.)`,
      `Combined video is ${SNAPSHOT_COST_SUMMARY.twoStepVideoTotal}, plus 12 keyframes at ${SNAPSHOT_COST_SUMMARY.keyframeTotal} = ${SNAPSHOT_COST_SUMMARY.twoStepWithKeyframes} total — saving ${SNAPSHOT_COST_SUMMARY.twoStepSavings} on video renders alone.`,
    ],
    sampleHonest: `One honest caveat: on standard models, re-running a shot at 1080p generates a new take rather than an exact frame-for-frame copy of the 480p clip — the draft pass validates motion, pacing, and prompt wording. Right now, only Seedance 2.5 (Draft mode) upgrades a completed 480p draft directly into a matching 1080p final (via Make HD within 72 hours using the draft task ID, without resending prompts or references): drafts bill at Seedance 2.5's 480p rate (${SNAPSHOT_COST_SUMMARY.sampleDraftRate}/s, or ~${SNAPSHOT_COST_SUMMARY.sampleDraftTwoTakes} for 2 passes of 30s), while Make HD settles on APIMart by token unit price rather than a fixed per-second table (standard Seedance 2.5 at 1080p is ${SNAPSHOT_COST_SUMMARY.sampleFinalRefRate}/s for reference).`,
    sourceLine: `All figures above are estimates. ${SNAPSHOT_COST_DISCLAIMER.en}`,
  },
}

export function renderAdCostBreakdown(locale) {
  const copy = COPY[locale]
  if (!copy) throw new Error(`Unknown ad-cost-breakdown locale: ${locale}`)
  const rowsHtml = TIER_ROWS.map((row) => `<tr><th scope="row">${escapeHtml(row.label[locale])}</th><td>${escapeHtml(row.rateText)}</td><td>${escapeHtml(row.onceText)}</td><td>${escapeHtml(row.twiceText)}</td><td>${escapeHtml(row.thriceText)}</td></tr>`).join('')
  const stepsHtml = copy.twoStepRows.map((line) => `<li>${escapeHtml(line)}</li>`).join('')
  return `<section class="ad-cost-breakdown" data-price-snapshot-breakdown data-checked="${SNAPSHOT_COST_AS_OF}">
  <h2>${escapeHtml(copy.heading)}</h2>
  <p class="ad-cost-body">${escapeHtml(copy.intro)}</p>
  <div class="ad-cost-table-wrap">
    <table>
      <thead><tr><th scope="col">${escapeHtml(copy.colModel)}</th><th scope="col">${escapeHtml(copy.colRate)}</th><th scope="col">${escapeHtml(copy.col1x)}</th><th scope="col">${escapeHtml(copy.col2x)}</th><th scope="col">${escapeHtml(copy.col3x)}</th></tr></thead>
      <tbody>${rowsHtml}</tbody>
    </table>
  </div>
  <h3>${escapeHtml(copy.retakeHeading)}</h3>
  <p class="ad-cost-body">${escapeHtml(copy.retakeBody)}</p>
  <h3>${escapeHtml(copy.twoStepHeading)}</h3>
  <p class="ad-cost-body">${escapeHtml(copy.twoStepIntro)}</p>
  <ul class="ad-cost-list">${stepsHtml}</ul>
  <p class="ad-cost-body">${escapeHtml(copy.sampleHonest)}</p>
  <p class="ad-cost-source">${escapeHtml(copy.sourceLine)}</p>
</section>`
}
