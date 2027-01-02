#!/usr/bin/env node
// 门岗：官网生成出来的每一处站内引用（<a href>、<link href>、<img src>、<video src/poster> ……里以 / 开头的）
// 都必须指向真实存在的页面或资源文件（方案 §10 门岗）。
//
// 抓的是页面改名、模型下线、素材被清理之后**悄悄留下的死链**——页面照样生成、构建照样绿，
// 读者点过去才是 404。外链和页内锚点（#download-options）不在这里管。
// 同时钉死两条写法规矩（2026-09-03 干净地址漂移的教训，见 docs/fixes/2026-09-03-seo-clean-route-drift）：
//   · 站内链接用干净地址：不带 .html，也不带结尾斜杠（只有各语言首页例外）；
//   · 带 #锚点 指向别的页面时，那一页上必须真有这个 id（例：/skills#character-and-scene）。
// 地址 ↔ 文件的换算只有一份：scripts/marketing/routes.mjs。
//
// 另查「人走不走得到」：站点地图里的每一页都要能从首页顺着链接走到；每一类页面在首页的顶栏或页脚有入口；
// 每一页的上一级地址打得开（有页面，或 _redirects 里有去处）。只查死链查不出这一种：页面都在、链接都通，
// 可是一整类页面没有门（看片页曾经只有功能页里几行字能进）。
//
// 用法：node scripts/check-site-links.mjs [--root <官网副本目录>]
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { elementIds, internalReferences, isFile, listHtmlFiles, readRelative, rootFromArgs, splitReference } from './marketing/html-scan.mjs'
import { downloadUrls } from './marketing/downloads.mjs'
import fs from 'node:fs'
import { TRAILING_SLASH_ROUTES, fileCandidatesForPath, routeFromOutputPath } from './marketing/routes.mjs'
import { siteDownloadSrc, siteDownloads, siteFilmIds } from './marketing/site-films-manifest.mjs'

/**
 * @param pages `Map<相对仓库根的页面路径, HTML 全文>`
 * @param fileExists `(相对仓库根的路径) => boolean`（只认文件，目录不算）
 * @param clipIds 清单里登记的转存片段 id（`/clips/<id>.mp4|webp` 靠它放行）
 */
/** 清单里全部片段 id（页面里 /clips/<id>.mp4|webp 的引用靠它认：文件在 R2 里，不在仓库里）。 */
export function listClipIds(root) {
  const clipsDir = path.join(root, 'marketing/content/clips')
  const ids = new Set(siteFilmIds(root))
  if (fs.existsSync(clipsDir)) {
    for (const name of fs.readdirSync(clipsDir).filter((n) => n.endsWith('.json') && !n.startsWith('_'))) {
      for (const clip of JSON.parse(fs.readFileSync(path.join(clipsDir, name), 'utf8')).clips ?? []) ids.add(clip.id)
    }
  }
  return ids
}

const downloadPaths = new Set(Object.values(downloadUrls).map((url) => new URL(url).pathname))

export function findLinkProblems({ pages, fileExists, clipIds = new Set(), zipPaths = new Set(siteDownloads().map((item) => siteDownloadSrc(item.id))) }) {
  const problems = []
  const idCache = new Map()
  const idsOf = (pagePath) => {
    if (!idCache.has(pagePath)) idCache.set(pagePath, elementIds(pages.get(pagePath)))
    return idCache.get(pagePath)
  }

  for (const [file, html] of pages) {
    const pageRoute = routeFromOutputPath(file)
    for (const reference of internalReferences(html, pageRoute)) {
      const { pathname, hash } = reference.pathname !== undefined
        ? { pathname: reference.pathname, hash: reference.hash ?? '' }
        : splitReference(reference.value)
      const where = `${file}: <${reference.tag} ${reference.attribute}="${reference.value}">`
      const isLink = reference.tag === 'a'

      if (isLink && pathname.endsWith('.html')) problems.push(`${where} 站内链接要用干净地址，不带 .html`)
      if (isLink && pathname.length > 1 && pathname.endsWith('/') && !TRAILING_SLASH_ROUTES.has(pathname)) problems.push(`${where} 站内链接不带结尾斜杠（只有各语言首页例外）`)

      // 转存片段不在仓库里（放 R2、由 worker 读），只认清单里登记过的 id
      const clip = /^\/clips\/([^/.]+?)(?:-cover\.webp|(?:\.preview)?\.(?:mp4|webp))$/.exec(pathname)
      if (clip) {
        if (!clipIds.has(clip[1])) problems.push(`${where} 清单里没有这条片段（marketing/content/clips）`)
        continue
      }
      // 整包下载同样在 R2，只认清单 downloads 里登记过的
      if (zipPaths.has(pathname)) continue
      // 安装包也由 worker 现答，只认登记过的那几个
      if (downloadPaths.has(pathname)) continue

      const target = fileCandidatesForPath(pathname).find((candidate) => fileExists(candidate))
      if (!target) {
        const resolvedNote = reference.value !== pathname ? `（按本页解析为 ${pathname}）` : ''
        problems.push(`${where}${resolvedNote} 指向的页面或文件不存在（找过 ${fileCandidatesForPath(pathname).join('、')}）`)
        continue
      }
      if (isLink && hash && pages.has(target) && !idsOf(target).has(hash)) {
        problems.push(`${where} 锚点 #${hash} 在 ${target} 里找不到对应 id`)
      }
    }
  }
  return problems
}

const LOCALE_PREFIX = /^\/(en|ja)(?=\/|$)/
const categoryOf = (route) => route.replace(LOCALE_PREFIX, '').split('/')[1] ?? ''

/**
 * @param pages `Map<相对仓库根的页面路径, HTML 全文>`
 * @param routes 站点地图里的地址
 * @param redirects `_redirects` 里的来源地址
 */
export function findReachProblems({ pages, routes, redirects = new Set() }) {
  const problems = []
  const pageOf = (pathname) => fileCandidatesForPath(pathname).find((candidate) => pages.has(candidate))
  const linksIn = (html, route) => internalReferences(html, route).filter((item) => item.tag === 'a').map((item) => item.pathname ?? splitReference(item.value).pathname)

  const seen = new Set()
  const queue = [pageOf('/')].filter(Boolean)
  while (queue.length) {
    const file = queue.pop()
    if (seen.has(file)) continue
    seen.add(file)
    for (const pathname of linksIn(pages.get(file), routeFromOutputPath(file))) {
      const next = pageOf(pathname)
      if (next && !seen.has(next)) queue.push(next)
    }
  }
  for (const route of routes) {
    const file = pageOf(route)
    if (!file || !seen.has(file)) problems.push(`${route} 从首页顺着站内链接走不到`)
  }

  const doorless = new Map()
  const homeDoors = new Map()
  const doorsOf = (home) => {
    if (!homeDoors.has(home)) {
      const html = pages.get(pageOf(home)) ?? ''
      const chrome = (html.match(/<header\b[\s\S]*?<\/header>|<footer\b[^>]*class="footer"[\s\S]*?<\/footer>/g) ?? []).join('')
      homeDoors.set(home, new Set(linksIn(chrome, home).map(categoryOf)))
    }
    return homeDoors.get(home)
  }
  for (const route of routes) {
    const home = `${route.match(LOCALE_PREFIX)?.[0] ?? ''}/`
    const category = categoryOf(route)
    if (category && !doorsOf(home).has(category)) doorless.set(`${home}${category}`, home)
  }
  for (const [address, home] of doorless) problems.push(`${address} 这一类页面，首页 ${home} 的顶栏和页脚都没有入口`)

  const missing = new Set()
  for (const route of routes) {
    const parts = route.split('/').slice(1, -1)
    for (let depth = 1; depth <= parts.length; depth += 1) {
      const parent = `/${parts.slice(0, depth).join('/')}`
      if (/^\/(en|ja)$/.test(parent)) continue
      if (!pageOf(parent) && !redirects.has(parent)) missing.add(parent)
    }
  }
  for (const parent of [...missing].sort()) problems.push(`${parent} 是别的页面的上一级地址，打不开`)
  return problems
}

const sitemapRoutes = (xml) => [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((match) => new URL(match[1]).pathname)
const redirectSources = (text) => new Set(text.split('\n').filter((line) => line.startsWith('/')).map((line) => line.split(/\s+/)[0]))

export function main({ root = rootFromArgs(), log = console.log, error = console.error } = {}) {
  const files = listHtmlFiles(root)
  const pages = new Map(files.map((file) => [file, readRelative(root, file)]))
  const referenceCount = [...pages.entries()].reduce((sum, [file, html]) => sum + internalReferences(html, routeFromOutputPath(file)).length, 0)
  const routes = sitemapRoutes(readRelative(root, 'marketing/sitemap.xml'))
  const redirects = isFile(root, 'marketing/_redirects') ? redirectSources(readRelative(root, 'marketing/_redirects')) : new Set()
  const problems = [
    ...findLinkProblems({ pages, fileExists: (relativePath) => isFile(root, relativePath), clipIds: listClipIds(root) }),
    ...findReachProblems({ pages, routes, redirects }),
  ]
  if (problems.length) {
    error(`✖ 站内链接门岗未通过：${problems.length} 处`)
    for (const problem of problems) error(`  - ${problem}`)
    return 1
  }
  log(`✅ 站内链接门岗通过：${files.length} 个页面里的 ${referenceCount} 处站内引用全部指向真实存在的页面或文件；站点地图 ${routes.length} 页都从首页走得到`)
  return 0
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = main()
