import { readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { downloadUrls, LATEST_API_PATH } from './downloads.mjs'
import { FONT_DIR, neededFonts } from './fonts.mjs'
import { isFile, metaContent, tagAttributes } from './html-scan.mjs'
import { loadSiteData } from './library/data.mjs'
import { sitePages } from './pages.mjs'
import { fileCandidatesForPath, routeFromOutputPath } from './routes.mjs'
import { renderNotFound } from './shell.mjs'
import { NOT_FOUND_PAGES } from './html-scan.mjs'
import { MEDIA_ASSET_SIZES } from '../../worker/mediaAssetSizes.ts'
import { isReleaseFeedPath } from '../../worker/releaseFeed.ts'

// How nomiaqm.com serves marketing/ is decided by three artifacts synced at build/deploy time:
// wrangler.json (which requests reach the site worker first), marketing/_headers, and
// worker/mediaAssetSizes.ts (静态媒体字节清单，彻底消除运行时读流计数).
// _headers patterns are Cloudflare globs: `*` is `.*`, anchored at both ends
// (workers-shared asset-worker/src/utils/rules-engine.ts, generateGlobOnlyRuleRegExp).

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const siteDir = path.join(root, 'marketing')
const config = JSON.parse(readFileSync(path.join(root, 'wrangler.json'), 'utf8'))

// Browsers seek audio/video with Range requests; Safari and every iOS browser refuse to
// play media from a server that ignores them, and Cloudflare's asset server does.
const MEDIA_EXTENSIONS = new Set(['.mp4', '.m4v', '.mov', '.webm', '.ogv', '.mp3', '.m4a', '.aac', '.wav', '.ogg', '.oga', '.flac'])

function glob(pattern) {
  const source = pattern.split('*').map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*')
  return new RegExp(`^${source}$`)
}

function servedPaths(dir = siteDir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) return servedPaths(full)
    if (entry.name.startsWith('_')) return [] // _headers / _redirects are config, not served
    return ['/' + path.relative(siteDir, full).split(path.sep).join('/')]
  })
}

// Mirrors attachCustomHeaders: rules apply in file order; within a rule `! Name` unsets first,
// then each set replaces a default but appends when an earlier rule already set that header.
function parseHeaderRules(text) {
  const rules = []
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim() || line.trim().startsWith('#')) continue
    if (!/^\s/.test(line)) {
      rules.push({ pattern: line.trim(), set: [], unset: [] })
      continue
    }
    const rule = rules.at(-1)
    const entry = line.trim()
    if (entry.startsWith('!')) rule.unset.push(entry.slice(1).trim().toLowerCase())
    else {
      const colon = entry.indexOf(':')
      rule.set.push([entry.slice(0, colon).trim().toLowerCase(), entry.slice(colon + 1).trim()])
    }
  }
  return rules
}

function customHeaders(rules, pathname) {
  const headers = new Map()
  const setByRules = new Set()
  for (const rule of rules.filter((candidate) => glob(candidate.pattern).test(pathname))) {
    for (const name of rule.unset) headers.delete(name)
    for (const [name, value] of rule.set) {
      if (setByRules.has(name)) headers.set(name, [...(headers.get(name) ?? []), value])
      else {
        headers.set(name, [value])
        setByRules.add(name)
      }
    }
  }
  return headers
}

const paths = servedPaths()
const mediaPaths = paths.filter((pathname) => MEDIA_EXTENSIONS.has(path.extname(pathname).toLowerCase())).sort()
const headerRules = parseHeaderRules(readFileSync(path.join(root, 'marketing/_headers'), 'utf8'))

describe('marketing site serving contract', () => {
  it('routes the site worker through a declared ASSETS binding', () => {
    expect(config.main).toBe('./worker/index.ts')
    expect(config.assets.directory).toBe('./marketing')
    expect(config.assets.binding).toBe('ASSETS')
  })

  it('serves a 404 per language with working root-relative links from any missing path, outside the sitemap', () => {
    // 404-page：Cloudflare 按失效链接所在目录取最近的 404.html，所以英文、日文目录各放一份。
    expect(config.assets.not_found_handling).toBe('404-page')
    const pages = NOT_FOUND_PAGES.map(({ locale }) => renderNotFound(locale, { repositoryUrl: 'https://example.com/repo' }))
    for (const html of pages) expect(metaContent(html, 'name', 'robots')).toContain('noindex')
    const actions = (html) => tagAttributes(html.match(/<div class="actions">[\s\S]*?<\/div>/)[0], 'a').map(({ href }) => href)
    expect(pages.map(actions)).toEqual([['/', '/quickstart', '/skills'], ['/en/', '/en/quickstart', '/en/skills'], ['/ja/', '/ja/quickstart', '/ja/skills']])
    const links = pages.flatMap(actions)
    const assets = pages.flatMap((html) => tagAttributes(html, 'link').map(({ href }) => href))
    expect(assets).toContain('/assets/nomi-logo.svg')
    const generatedOutputs = new Set(sitePages(loadSiteData()).flatMap(({ output }) => Object.values(output)))
    // 字体是搭站时现切的，不进仓：认搭站写盘用的同一份名单，不认盘上有没有（搭过站的机器有，云端没有）。
    const cutFonts = neededFonts(pages)
    const published = (file) => (path.posix.dirname(file) === FONT_DIR ? cutFonts.has(path.posix.basename(file)) : generatedOutputs.has(file) || isFile(root, file))
    for (const href of [...links, ...assets]) {
      expect(href).toMatch(/^\/(?!\/)/)
      expect(fileCandidatesForPath(href).some(published), href).toBe(true)
    }
    const routes = [...generatedOutputs].map(routeFromOutputPath)
    expect(routes.some((route) => /\/404(?:[./]|$)/.test(route))).toBe(false)
  })

  it('sends every media type through the site worker so Range requests get 206, and only the community QR and download routes besides', () => {
    // Worker-first routes are only `/*.<ext>` for media extensions, so pages and images stay
    // on the direct asset path, and a new media type fails here until it is routed.
    const mediaExtensions = [...new Set(mediaPaths.map((pathname) => path.extname(pathname).toLowerCase()))]
    expect(mediaExtensions).toContain('.mp4')
    // `/clips/*` 是转存短片（R2 桶，不在 marketing/ 里）：同样走 worker 才有 Range，见 worker/clipsBucket.ts。
    const releaseRoutes = ['/go/*', '/download/*', '/aqm857886159/Nomi/releases*', LATEST_API_PATH]
    expect([...config.assets.run_worker_first].sort()).toEqual([...mediaExtensions.map((extension) => `/*${extension}`), '/clips/*', '/community/qr.png', ...releaseRoutes].sort())
  })

  it('sends every download button and every update request to the worker, never to the 404 page', () => {
    // 浏览器点链接带 Sec-Fetch-Mode: navigate，不写进 run_worker_first 就直接回 404 页，worker 根本不跑（本机 workerd 实测）。
    const reachesWorker = (pathname) => config.assets.run_worker_first.some((pattern) => glob(pattern).test(pathname))
    for (const url of Object.values(downloadUrls)) expect(reachesWorker(new URL(url).pathname), url).toBe(true)
    const releases = '/aqm857886159/Nomi/releases'
    for (const pathname of [LATEST_API_PATH, `${releases}.atom`, `${releases}/download/v1.0.0/latest.yml`]) {
      expect(isReleaseFeedPath(pathname) && reachesWorker(pathname), pathname).toBe(true)
    }
  })

  it('gives every served file at most one Cache-Control value and gives every media file a positive max-age for edge caching', () => {
    const generatedSamplePaths = ['/index.html', '/en/index.html', '/ja/index.html', '/404.html', '/sitemap.xml', '/robots.txt']
    const checkedPaths = [...new Set([...paths, ...generatedSamplePaths])]
    const conflicting = checkedPaths
      .map((pathname) => [pathname, customHeaders(headerRules, pathname).get('cache-control') ?? []])
      .filter(([, values]) => values.length > 1)
    expect(conflicting).toEqual([])
    expect(customHeaders(headerRules, '/assets/video/nomi-0.22-film.mp4').get('cache-control'))
      .toEqual(['public, max-age=3600, must-revalidate'])
    expect(customHeaders(headerRules, '/assets/promo-0.22/cover-zh-light.jpg').get('cache-control'))
      .toEqual(['public, max-age=31536000, immutable'])

    for (const mediaPath of mediaPaths) {
      const cc = customHeaders(headerRules, mediaPath).get('cache-control') ?? []
      expect(cc, `${mediaPath} needs a single cacheable Cache-Control header for caches.default`).toHaveLength(1)
      expect(cc[0], mediaPath).toMatch(/\bmax-age=[1-9]\d*/)
    }
  })

  it('keeps MEDIA_ASSET_SIZES aligned with every fixed media file under marketing/', () => {
    // Vite emits assets/demo/ after this table is built. The fixed demo.mp4 still belongs here.
    const fixedMedia = mediaPaths.filter((pathname) => !pathname.startsWith('/assets/demo/'))
    expect(fixedMedia).toContain('/assets/demo.mp4')
    const actualSizes = Object.fromEntries(
      fixedMedia.map((pathname) => [pathname, statSync(path.join(siteDir, pathname.slice(1))).size]),
    )
    expect(Object.keys(actualSizes).length).toBeGreaterThan(0)
    expect(MEDIA_ASSET_SIZES).toEqual(actualSizes)
  })
})
