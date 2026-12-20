#!/usr/bin/env node
// 发版前守价目快照日期：任一家的 asOf 距今超过 30 天就红（先 `node --import=tsx scripts/refresh-price-snapshot.mjs` 再发）。
// 只挂在发版流程（desktop-rc.yml），不进日常 gates——日常 PR 不该因为日期到了而红。
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

export const MAX_SNAPSHOT_AGE_DAYS = 30

function checkSnapshotDate(label, rawDate, now, problems) {
  const asOf = Date.parse(`${rawDate}T00:00:00Z`)
  const days = Number.isFinite(asOf) ? Math.floor((now.getTime() - asOf) / 86_400_000) : NaN
  if (!Number.isFinite(days)) problems.push(`${label}: 价目日期读不出（${rawDate}）`)
  else if (days > MAX_SNAPSHOT_AGE_DAYS) problems.push(`${label}: 价目快照是 ${rawDate} 的，已过 ${days} 天（上限 ${MAX_SNAPSHOT_AGE_DAYS}）`)
}

/** 返回每家及带独立 quoteSource.asOf 模型的日期问题；空数组 = 都在期内。`now` 可注入便于测试。 */
export function staleSnapshots(file, now = new Date()) {
  const problems = []
  for (const [vendorKey, vendor] of Object.entries(file?.vendors ?? {})) {
    checkSnapshotDate(vendorKey, vendor?.asOf, now, problems)
    for (const [modelId, row] of Object.entries(vendor?.models ?? {})) {
      if (row && typeof row === 'object' && 'quoteSource' in row && row.quoteSource !== undefined) {
        checkSnapshotDate(`${vendorKey}/${modelId}`, row.quoteSource?.asOf, now, problems)
      }
    }
  }
  return problems
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const file = JSON.parse(readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'electron', 'catalog', 'priceSnapshot.json'), 'utf8'))
  const problems = staleSnapshots(file)
  if (problems.length) {
    console.error(`价目快照过期，发版前先刷新：node --import=tsx scripts/refresh-price-snapshot.mjs\n${problems.join('\n')}`)
    process.exit(1)
  }
  console.log('价目快照都在 30 天内')
}
