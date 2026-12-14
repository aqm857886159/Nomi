#!/usr/bin/env node
// 刷新 APIMart 公开价目快照（electron/ai/onboarding/apimartPriceSnapshot.json）。
// 只做免费、不带密钥的 GET：总表 + 每个图片 / 视频模型的单模型价目。约每周或随版本刷新一次（D-1213-price-dated-snapshot）。
// 用法：node scripts/refresh-apimart-price-snapshot.mjs [--date YYYY-MM-DD]
import { writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const origin = 'https://api.apimart.ai'
const out = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'electron', 'ai', 'onboarding', 'apimartPriceSnapshot.json')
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

const list = await getJson(`${origin}/api/pricing/models/all`)
const rows = (kind) => (Array.isArray(list?.data?.models?.[kind]) ? list.data.models[kind] : [])
const imageList = {
  success: true,
  // 只留 publicPriceFor 认「每张」单位要读的几个字段。
  data: { models: { image: rows('image').map((row) => ({ id: row.id, specification: row.specification, fixed_prices: { unit: row.fixed_prices?.unit } })) } },
}
const ids = [...rows('image'), ...rows('video')].map((row) => row.id).sort()
const models = {}
for (const id of ids) {
  models[id] = await getJson(`${origin}/api/pricing/model?model=${encodeURIComponent(id)}`)
  await new Promise((resolve) => setTimeout(resolve, 1100))
}
writeFileSync(out, `${JSON.stringify({ asOf, listUrl: `${origin}/api/pricing/models/all`, modelUrl: `${origin}/api/pricing/model?model=<id>`, imageList, models })}\n`)
console.log(`写入 ${ids.length} 个模型，日期 ${asOf}`)
