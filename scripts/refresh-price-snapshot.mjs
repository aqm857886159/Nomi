#!/usr/bin/env node
// 刷新入仓价目快照（electron/catalog/priceSnapshot.json）。每次发版前跑一次（scripts/check-price-snapshot-age.mjs 在发版时守 30 天）。
// 只做免费、不带密钥的 GET：读法复用 electron/catalog/apimartVendor.ts 的 publicPricing.listPath / modelPath，不另写抓取逻辑；
// 响应经 electron/catalog/priceSnapshotNormalize.ts 归一成我们自己的行再入仓，不存供应商原始响应。
// 加一家 = 在 ADAPTERS 里加一项（vendorKey → 价目地址 + 归一函数），不加第二套脚本。
// 用法：node --import=tsx scripts/refresh-price-snapshot.mjs [--date YYYY-MM-DD] [--text-only]
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import { APIMART_VENDOR_SEED } from '../electron/catalog/apimartVendor.ts'
import { normalizeApimartModel } from '../electron/catalog/priceSnapshotNormalize.ts'
import { parsePriceSnapshot } from '../electron/catalog/priceSnapshotShape.ts'
import { CREDITS_PER_USD } from '../electron/shared/contracts/vendorCharge.ts'

const out = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'electron', 'catalog', 'priceSnapshot.json')
const dateArg = process.argv.indexOf('--date')
const asOf = dateArg > 0 ? process.argv[dateArg + 1] : new Date().toISOString().slice(0, 10)
if (!/^\d{4}-\d{2}-\d{2}$/.test(asOf)) throw new Error('--date 要 YYYY-MM-DD')

async function getJson(url) {
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(15000) })
    if (response.ok) return response.json()
    if (response.status !== 429) throw new Error(`${url} -> ${response.status}`)
    await new Promise((resolve) => setTimeout(resolve, 3000 * (attempt + 1)))
  }
  throw new Error(`${url} 一直被限流`)
}

// 图片 / 视频总表不含音频，也可能漏列变体，仍按独立的单模型价目刷新。
const EXTRA_APIMART_MODEL_IDS = ['seed-audio-1.5', 'veo3.1-fast', 'veo3.1-quality']

async function apimart() {
  const { listPath, modelPath } = APIMART_VENDOR_SEED.publicPricing
  const origin = APIMART_VENDOR_SEED.baseUrl
  const list = await getJson(new URL(listPath, origin).href)
  const rows = (kind) => (Array.isArray(list?.data?.models?.[kind]) ? list.data.models[kind] : [])
  const imageList = { success: true, data: { models: { image: rows('image') } } }
  const listedIds = [...rows('image'), ...rows('video')].map((row) => row.id)
  const ids = [...new Set([...listedIds, ...EXTRA_APIMART_MODEL_IDS])].sort()
  const models = {}
  for (const id of ids) {
    const detail = await getJson(`${new URL(modelPath, origin).href}?model=${encodeURIComponent(id)}`)
    const row = normalizeApimartModel(id, detail, imageList)
    if (row) models[id] = row
    await new Promise((resolve) => setTimeout(resolve, 1100))
  }
  return {
    asOf,
    unit: 'usd',
    creditsPerUsd: CREDITS_PER_USD.apimart,
    requestShape: {
      allowedTransforms: ['apimart-canonical-model-id', 'apimart-minimax-h3', 'apimart-seed-audio-voice-line', 'apimart-veo31-contract'],
      roughOnlyTransforms: ['apimart-omni-flash-ext-contract', 'apimart-nano-banana-3-edit', 'apimart-gpt-image-26-edit'],
      // 2026-12-20 逐项核对 /api/pricing/model 的 canonical_model_name。
      // Seedream 两种拼法返回相同的 canonical_model_name 和按张单价，价目总表用连字符。
      pricingIds: Object.fromEntries(Object.entries({
        'doubao-seedance-2-0': 'seedance-2.0',
        'doubao-seedance-2-0-fast': 'seedance-2.0-fast',
        'doubao-seedance-2-0-mini': 'seedance-2.0-mini',
        'doubao-seedance-2-0-face': 'seedance-2.0-face',
        'doubao-seedance-2-0-fast-face': 'seedance-2.0-fast-face',
        'doubao-seedance-2.0': 'seedance-2.0',
        'doubao-seedance-2.0-fast': 'seedance-2.0-fast',
        'doubao-seedance-2.0-mini': 'seedance-2.0-mini',
        'doubao-seedance-2.0-face': 'seedance-2.0-face',
        'doubao-seedance-2.0-fast-face': 'seedance-2.0-fast-face',
        'doubao-seedance-2-5': 'seedance-2.5',
        'doubao-seedance-2.5': 'seedance-2.5',
        'doubao-seedance-2.5-sample': 'seedance-2.5',
        'doubao-seedance-2-6': 'seedance-2-6',
        'doubao-seedream-4.5': 'seedream-4-5',
        'doubao-seedream-5-0-pro': 'seedream-5-0-pro',
        'doubao-seedream-5-5': 'seedream-5-5',
        'doubao-seedream-5.5': 'seedream-5-5',
        'gemini-omni-1.1-flash-ext': 'Omni-Flash-Ext',
        'gemini-nano-banana-3-ext': 'nano-banana-3-ext', // tests/fixtures/vendor-official/apimart/gemini-nano-banana-3-ext.json
        'grok-imagine-1.5-video-ext': 'grok-imagine-1.5-video-apimart',
        'kling-v2.6': 'kling-v2-6',
        'kling-v2.6-motion-control': 'kling-v2-6-motion-control',
        'nano-banana-2': 'gemini-3.1-flash-image-preview-official',
        'nano-banana-2-ext': 'gemini-3.1-flash-image-preview',
        'nano-banana-2-lite': 'gemini-3.1-flash-lite-image',
        'nano-banana-2-lite-ext': 'gemini-3.1-flash-lite-image-ext',
        'nano-banana-pro': 'gemini-3-pro-image-preview-official',
        'nano-banana-pro-ext': 'gemini-3-pro-image-preview',
        'seedance-1.0-pro-fast': 'seedance-1-0-pro-fast',
        'seedance-1.0-pro-quality': 'seedance-1-0-pro-quality',
        'seedance-2.5-flash': 'seedance-2-5-flash',
        'seedance-2.6-flash': 'seedance-2-6-flash',
        'seedream-4.0': 'seedream-4-0',
        'seedream-4.5': 'seedream-4-5',
        'seedream-5.0-flash': 'seedream-5-0-flash',
        'seedream-5.0-lite': 'seedream-5-0-lite',
        'seedream-5.0-pro': 'seedream-5-0-pro',
        'seedream-5.5': 'seedream-5-5',
        'veo3.1-fast-ext': 'veo3.1-fast',
        'veo3.1-lite-ext': 'veo3.1-lite',
        'veo3.1-quality-ext': 'veo3.1-quality',
      }).filter(([, target]) => Object.prototype.hasOwnProperty.call(models, target))),
      endpoints: {
        image: ['/v1/images/generations'],
        video: ['/v1/videos/generations'],
        audio: ['/v1/audios/generations'],
      },
    },
    source: { list: new URL(listPath, origin).href, model: `${new URL(modelPath, origin).href}?model=<id>` },
    models,
  }
}

// 对话模型按 token 的价：原始返回只留算价要用的字段，`apimartLatestContracts.test.ts` 从它重算并对 apimartTexts.ts。
// `--text-only` 只刷这一份，不碰图片 / 视频的价目快照。
const textOut = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'tests', 'fixtures', 'apimart', 'text-pricing-api.json')
const TEXT_FIELDS = ['billing_type', 'source', 'price_factor', 'time_rate', 'time_pricing', 'rates', 'effective_rates', 'tier_count', 'tiers', 'limits']

async function textPrices() {
  const snapshot = JSON.parse(readFileSync(textOut, 'utf8'))
  const models = {}
  for (const id of snapshot.priced) {
    const url = `${new URL(APIMART_VENDOR_SEED.publicPricing.modelPath, APIMART_VENDOR_SEED.baseUrl).href}?model=${encodeURIComponent(id)}`
    const pricing = (await getJson(url))?.data?.pricing
    if (!pricing?.rates) throw new Error(`${id} 没有按 token 的价`)
    models[id] = Object.fromEntries(TEXT_FIELDS.flatMap((field) => (pricing[field] == null ? [] : [[field, pricing[field]]])))
    await new Promise((resolve) => setTimeout(resolve, 1100))
  }
  writeFileSync(textOut, `${JSON.stringify({ ...snapshot, fetchedAt: asOf, models }, null, 2)}\n`)
  console.log(`写入对话模型价目 ${snapshot.priced.length} 个，日期 ${asOf}；再跑 apimartLatestContracts.test.ts 看哪几行要改价`)
}

await textPrices()
if (process.argv.includes('--text-only')) process.exit(0)

const ADAPTERS = { apimart }
// 只有适配器负责的供应商会刷新，其余保留原快照及核对日。
const existing = parsePriceSnapshot(JSON.parse(readFileSync(out, 'utf8')))
const vendors = { ...existing.vendors }
for (const [vendorKey, read] of Object.entries(ADAPTERS)) vendors[vendorKey] = await read()
const file = parsePriceSnapshot({ schema: 1, vendors })
// 一个模型一行，diff 好读。
const body = Object.entries(file.vendors).map(([key, v]) => {
  const fields = [
    `"asOf": ${JSON.stringify(v.asOf)}`,
    `"unit": ${JSON.stringify(v.unit)}`,
    ...(v.coverage ? [`"coverage": ${JSON.stringify(v.coverage)}`] : []),
    ...(v.creditsPerUsd ? [`"creditsPerUsd": ${JSON.stringify(v.creditsPerUsd)}`] : []),
    ...(v.usdPerCredit ? [`"usdPerCredit": ${JSON.stringify(v.usdPerCredit)}`] : []),
    ...(v.officialOrigins ? [`"officialOrigins": ${JSON.stringify(v.officialOrigins)}`] : []),
    ...(v.requestShape ? [`"requestShape": ${JSON.stringify(v.requestShape)}`] : []),
    `"source": ${JSON.stringify(v.source)}`,
    `"models": {\n${Object.entries(v.models).map(([id, row]) => `        ${JSON.stringify(id)}: ${JSON.stringify(row)}`).join(',\n')}\n      }`,
  ]
  return `    ${JSON.stringify(key)}: {\n      ${fields.join(',\n      ')}\n    }`
}).join(',\n')
writeFileSync(out, `{\n  "schema": 1,\n  "vendors": {\n${body}\n  }\n}\n`)
console.log(`写入 ${Object.entries(file.vendors).map(([key, v]) => `${key} ${Object.keys(v.models).length} 个模型`).join('，')}，日期 ${asOf}`)
// README 里护手霜那条的价钱从这份快照算出来，写完快照再读，跟着一起换。
const { writeReadmes } = await import('./readme/build.mjs')
writeReadmes()
