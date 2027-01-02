#!/usr/bin/env node
// wrangler 发布前必跑这里（wrangler.json 的 build.command），失败就不发：
//   1. Cloudflare 自动构建（WORKERS_CI=1）一律停。它每次合进主线都会发布，官网换不换由人决定，不由合并决定；
//   2. 传上去的是当前目录的成品，缺一件或有空文件就停。
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const REQUIRED_BUILT_FILES = Object.freeze([
  'marketing/index.html',
  'marketing/en/index.html',
  'marketing/ja/index.html',
  'marketing/404.html',
  'marketing/en/404.html',
  'marketing/ja/404.html',
  'marketing/docs.html',
  'marketing/en/docs.html',
  'marketing/sitemap.xml',
  'marketing/robots.txt',
  'marketing/llms.txt',
  'marketing/llms-full.txt',
  'marketing/data/docs-pages.json',
  'marketing/data/page-dates.json',
  'marketing/assets/community/current.json',
  'marketing/assets/demo/site-demo.html',
  'marketing/pagefind/pagefind-entry.json',
])

function stopReason(root, env) {
  if (env.WORKERS_CI === '1') return '官网只从 pnpm run site:go 上线，云端自动构建不发布'
  // https://developers.cloudflare.com/workers/wrangler/custom-builds/#wrangler_command-environment-variable
  if (env.WRANGLER_COMMAND === 'dev' || env.WRANGLER_COMMAND === 'types') return null
  const missing = REQUIRED_BUILT_FILES.filter((rel) => {
    const file = fs.lstatSync(path.join(root, rel), { throwIfNoEntry: false })
    return !file?.isFile() || file.size === 0
  })
  return missing.length ? `官网部署产物缺失或为空，请先运行 pnpm run build:site：\n${missing.join('\n')}` : null
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const reason = stopReason(process.cwd(), process.env)
  if (reason) {
    console.error(`✖ ${reason}`)
    process.exitCode = 1
  }
}
