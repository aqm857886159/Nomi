#!/usr/bin/env node
// 门岗：官网页面挂的活演示（data-live-demo）必须真的在。
//
// 为什么：活演示（src/siteDemo）不进仓库，由 build:site 现打包到 marketing/assets/demo/。页面模板无条件挂上 data-live-demo，
// 不按「文件在不在」分叉——以前那样写，构建机上没打包演示时首页会悄悄少一块，谁也不知道（2026-12-21 拍板：缺了必须大声报红）。
// 两种模式：
//   默认（check:site 里跑，不打包）：每个 data-live-demo 指向同一个入口，demo= 是 src/siteDemo/demos/ 里登记过的演示 id。拦拼错 id、改了入口没改页面。
//   --built（build:site 最后一步，Cloudflare 部署与 CI 的无标签浅克隆重建都会跑）：再加上入口文件和它引用的每个脚本 / 样式都在 marketing/ 里。
//     拦「演示没打包 / 打包失败被吞 / 打到别的目录」——部署前就红，不会上线一个空框。
//
// 用法：node scripts/check-site-live-demos.mjs [--built] [--root <官网副本目录>]
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { decodeEntities, listHtmlFiles, readRelative, repoRoot, rootFromArgs, TRY_FRAME_ENTRY } from './marketing/html-scan.mjs'

export const LIVE_DEMO_ENTRY = '/assets/demo/site-demo.html'
const DEMOS_DIR = path.join(repoRoot, 'src', 'siteDemo', 'demos')

/** 演示脚本里登记的 id（`DemoScript` 对象的 `id: '...'`）。 */
export function registeredDemoIds(demosDir = DEMOS_DIR) {
  const ids = new Set()
  for (const file of fs.readdirSync(demosDir).filter((name) => name.endsWith('.ts') && name !== 'index.ts')) {
    const source = fs.readFileSync(path.join(demosDir, file), 'utf8')
    if (!/:\s*DemoScript\s*=/.test(source)) continue
    for (const match of source.matchAll(/^\s+id:\s*'([a-z0-9-]+)',?\s*$/gm)) ids.add(match[1])
  }
  return ids
}

/** 页面里每个活演示框指向的地址。 */
export function liveDemoRefs(html) {
  return [...html.matchAll(/\sdata-live-demo="([^"]*)"/g)].map((match) => decodeEntities(match[1]))
}

/** 打包出来的入口页引用的脚本与样式（相对入口所在目录）。 */
export function entryAssets(entryHtml) {
  return [...entryHtml.matchAll(/<(?:script|link)\b[^>]*\b(?:src|href)="(\.\/[^"]+)"/g)].map((match) => match[1].slice(2))
}

export function checkLiveDemos({ root, built, ids = registeredDemoIds() }) {
  const problems = []
  let count = 0
  let tryPages = 0
  for (const file of listHtmlFiles(root)) {
    const html = readRelative(root, file)
    if (file === 'marketing/try.html' || file === 'marketing/en/try.html') {
      tryPages += 1
      const src = '/' + path.posix.dirname(TRY_FRAME_ENTRY) + '/'
      if (!html.includes('data-try-frame-src="' + src + '"')) problems.push(file + ' 缺少试玩入口 ' + src)
    }
    for (const ref of liveDemoRefs(html)) {
      count += 1
      const url = new URL(ref, 'https://site.invalid')
      if (url.pathname !== LIVE_DEMO_ENTRY) problems.push(`${file}: 活演示指向 ${url.pathname}，入口只有 ${LIVE_DEMO_ENTRY}`)
      const demo = url.searchParams.get('demo')
      if (!demo || !ids.has(demo)) problems.push(`${file}: demo=${demo ?? '（缺）'} 不是登记过的演示（${[...ids].join('、') || '一个都没有'}）`)
    }
  }
  // Workers 上传整个静态目录。只查 HTML 直接引用会漏掉 Worker 间接加载的 WASM。
  if (built) {
    const dir = path.join(root, 'marketing')
    for (const file of fs.readdirSync(dir, { recursive: true, withFileTypes: true })) {
      if (!file.isFile()) continue
      const asset = path.join(file.parentPath, file.name)
      const size = fs.statSync(asset).size
      if (size > 25 * 1024 ** 2) problems.push(`${path.relative(root, asset)}（${size} 字节）超过 Workers 单文件上限 25 MiB`)
    }
  }
  const entries = []
  if (count > 0) entries.push(LIVE_DEMO_ENTRY)
  if (tryPages > 0) entries.push('/' + TRY_FRAME_ENTRY)
  for (const url of built ? entries : []) {
    const entry = path.join(root, 'marketing', url)
    if (!fs.existsSync(entry)) {
      problems.push(url + ' 没被打包出来（请运行 build:site）')
      continue
    }
    const dir = path.dirname(entry)
    const assets = entryAssets(fs.readFileSync(entry, 'utf8'))
    if (!assets.some((asset) => asset.endsWith('.js'))) problems.push(url + ' 里没有脚本：打包产物不完整')
    for (const asset of assets) if (!fs.existsSync(path.join(dir, asset))) problems.push(url + ' 缺少 ' + asset)
    if (fs.existsSync(path.join(dir, 'docs', 'release-notes'))) {
      problems.push(url + ' 同目录混入了桌面端发布媒体 docs/release-notes/')
    }
  }
  return { count, problems }
}

function main() {
  const built = process.argv.includes('--built')
  const { count, problems } = checkLiveDemos({ root: rootFromArgs(), built })
  if (problems.length) {
    console.error(`✖ 活演示门岗红了（${problems.length} 处）：`)
    for (const problem of problems) console.error(`  ${problem}`)
    return 1
  }
  console.log(`✅ 活演示：${count} 处引用${built ? '，入口与资源都已打包' : '，都指向登记过的演示'}`)
  return 0
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = main()
