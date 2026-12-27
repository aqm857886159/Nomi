#!/usr/bin/env node
// 官网发布之后跑一次，把变了的地址报给 IndexNow。默认只打印要发什么；加 --send 才真的发。
//   node scripts/site/indexnow-notify.mjs [--since YYYY-MM-DD] [--send]
import fs from 'node:fs'
import { shared } from '../marketing/content.mjs'
import { INDEXNOW_ENDPOINT, indexNowPayload } from '../marketing/indexnow.mjs'

const since = process.argv.includes('--since') ? process.argv[process.argv.indexOf('--since') + 1] : undefined
if (process.argv.includes('--since') && !/^\d{4}-\d{2}-\d{2}$/.test(since ?? '')) throw new Error('--since 要写成 YYYY-MM-DD')
const payload = indexNowPayload(fs.readFileSync(new URL('../../marketing/sitemap.xml', import.meta.url), 'utf8'), shared.siteUrl, since)

if (!process.argv.includes('--send')) {
  console.log(JSON.stringify(payload, null, 2))
  console.log(`未发送：${payload.urlList.length} 个地址。确认页面已经发布上线后加 --send。`)
} else {
  const response = await fetch(INDEXNOW_ENDPOINT, { method: 'POST', headers: { 'content-type': 'application/json; charset=utf-8' }, body: JSON.stringify(payload) })
  console.log(`IndexNow ${response.status}：提交了 ${payload.urlList.length} 个地址`)
  if (!response.ok) process.exitCode = 1
}
