import { execFile } from 'node:child_process'
import fs from 'node:fs'
import { createServer } from 'node:http'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { baseRoute, descriptionInRange } from '../marketing/seo-limits.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const { origin: DEFAULT_BASE_URL, publicPaths } = JSON.parse(fs.readFileSync(path.join(root, 'docs/seo/config.json'), 'utf8'))
const USER_AGENT = 'Nomi-SEO-Observatory/1.0'

const parseAttributes = (tag) => Object.fromEntries(
  [...tag.matchAll(/([\w:-]+)\s*=\s*(["'])(.*?)\2/gs)].map((match) => [match[1].toLowerCase(), match[3]]),
)

const getTag = (html, tag, required = {}) => {
  const candidates = [...html.matchAll(new RegExp(`<${tag}\\b[^>]*>`, 'gi'))].map((match) => match[0])
  return candidates.find((candidate) => {
    const attributes = parseAttributes(candidate)
    return Object.entries(required).every(([key, value]) => attributes[key.toLowerCase()]?.toLowerCase() === String(value).toLowerCase())
  }) || ''
}

const getTagAttribute = (tag, attribute) => parseAttributes(tag)[attribute.toLowerCase()] || ''
const getMeta = (html, attribute, value) => getTag(html, 'meta', { [attribute]: value })
const hasMeta = (html, attribute, value) => Boolean(getMeta(html, attribute, value))
const getLink = (html, rel) => getTag(html, 'link', { rel })

const failure = (rule, message, evidence, recommendation, severity = 'error') => ({
  rule,
  severity,
  message,
  evidence,
  recommendation,
})

function alternateLinks(html) {
  const head = html.match(/<head\b[^>]*>([\s\S]*?)<\/head>/i)?.[1] ?? ''
  return [...head.matchAll(/<link\b[^>]*>/gi)].map(([tag]) => parseAttributes(tag))
    .filter((link) => link.rel?.toLowerCase().split(/\s+/).includes('alternate'))
    .map((link) => ({ lang: link.hreflang?.toLowerCase(), href: link.href }))
}

function auditAlternates(page, links, requireDefault) {
  const { origin, pathname } = new URL(page.url)
  const zhPath = baseRoute(pathname)
  const expected = { 'zh-cn': origin + zhPath, en: origin + '/en' + zhPath }
  if (pathname.startsWith('/ja/') || links.some((link) => link.lang === 'ja')) expected.ja = origin + '/ja' + zhPath
  if (requireDefault) expected['x-default'] = origin + zhPath
  for (const [lang, href] of Object.entries(expected)) {
    page.checked++
    const targets = links.filter((link) => link.lang === lang)
    if (targets.length !== 1 || targets[0].href !== href) {
      page.failures.push(failure('META-HREFLANG', 'Invalid localized alternate', `${page.url} expects hreflang ${lang} → ${href}`, 'Declare the same self and return links on both localized pages.'))
    }
  }
}

const OG_KEYS = ['og:title', 'og:description', 'og:image', 'og:image:alt']
const TW_KEYS = ['twitter:card', 'twitter:title', 'twitter:description', 'twitter:image']
const BLOCKED_ROBOTS = new Set(['noindex', 'nofollow', 'none'])
const MIME_TABLE = Object.fromEntries(
  'html=text/html; charset=utf-8|xml=application/xml; charset=utf-8|txt=text/plain; charset=utf-8|json=application/json; charset=utf-8|svg=image/svg+xml|png=image/png|jpg=image/jpeg|jpeg=image/jpeg|webp=image/webp|css=text/css; charset=utf-8|js=application/javascript; charset=utf-8'
    .split('|')
    .map((entry) => entry.split('=')),
)

export function auditHtml(html, url, options = {}) {
  const failures = []
  // Count each character escaped by the site generator once when measuring the visible description.
  const description = getTagAttribute(getMeta(html, 'name', 'description'), 'content')
    .replace(/&(?:amp|lt|gt|quot|apos|#\d+|#x[0-9a-f]+);/gi, 'x').trim()
  const robots = getTagAttribute(getMeta(html, 'name', 'robots'), 'content').trim()
  const jsonLdNodes = [...html.matchAll(/<script\b[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)]
    .flatMap((match) => {
      try {
        const parsed = JSON.parse(match[1])
        return Array.isArray(parsed?.['@graph']) ? parsed['@graph'] : [parsed]
      } catch {
        failures.push(failure('SCHEMA-JSON-LD', 'Invalid JSON-LD', url, 'Correct the JSON syntax in the structured data block.'))
        return []
      }
    })
  const schemaType = (node, type) => Array.isArray(node?.['@type']) ? node['@type'].includes(type) : node?.['@type'] === type
  const expectedAppId = `${new URL(url).origin}/#application`
  const checks = [
    ['META-TITLE', /<title>\s*[^\s<][^<]*<\/title>/i.test(html), 'title', 'Add a unique, descriptive title.'],
    ['META-DESCRIPTION', descriptionInRange(description), 'description', 'Add a page-specific 50–160 character meta description.'],
    ['META-CANONICAL', getTagAttribute(getLink(html, 'canonical'), 'href') === url, 'canonical', 'Point canonical to the exact public URL, including locale and trailing slash.'],
    ['META-OG', OG_KEYS.every((key) => hasMeta(html, 'property', key)), 'Open Graph title/description/image/alt', 'Add a complete Open Graph card so shared links have the right preview.'],
    ['META-TWITTER', TW_KEYS.every((key) => hasMeta(html, 'name', key)), 'Twitter card fields', 'Add Twitter card fields matching the Open Graph identity.'],
    ['SCHEMA-WEBPAGE', jsonLdNodes.some((node) => schemaType(node, 'WebPage') || schemaType(node, 'CollectionPage')), 'JSON-LD page node', 'Add valid JSON-LD containing a WebPage or CollectionPage node.'],
    ['SCHEMA-APPLICATION', jsonLdNodes.some((node) => schemaType(node, 'SoftwareApplication') && node['@id'] === expectedAppId), 'JSON-LD SoftwareApplication', 'Link the page to the shared Nomi SoftwareApplication identity.'],
    ['MEDIA-ALT', [...html.matchAll(/<img\b[^>]*>/gi)].every((match) => Object.hasOwn(parseAttributes(match[0]), 'alt')), 'image alt attributes', 'Give every meaningful image a concise alt attribute; use empty alt only for decorative images.'],
    ['META-ROBOTS', robots && !robots.toLowerCase().split(/[\s,]+/).some((val) => BLOCKED_ROBOTS.has(val)), 'robots directive', 'Allow indexing and link following on public pages.'],
    ['META-LANG', /<html\b[^>]*\blang=["'][^"']+["']/i.test(html), 'html lang', 'Declare the document language so crawlers and assistive technology can interpret it.'],
  ]
  for (const [rule, ok, evidence, rec] of checks) {
    if (!ok) failures.push(failure(rule, `${rule} check failed for ${url}`, evidence, rec))
  }
  const page = { url, checked: checks.length, failures }
  if (options.requiredAlternate) {
    const links = alternateLinks(html)
    auditAlternates(page, links, links.some((link) => link.lang === 'x-default'))
  }
  return page
}

const extractSitemapEntries = (xml) => [...xml.matchAll(/<url>\s*<loc>([^<]+)<\/loc>\s*<lastmod>([^<]+)<\/lastmod>[\s\S]*?<\/url>/gi)]
  .map(([block, url, lastmod]) => ({ url: url.trim(), lastmod: lastmod.trim(), defaultAlternate: /hreflang=["']x-default["']/i.test(block) }))

// 干净检出没有发布产物。巡检读线上同一份 sitemap，指定本地目录时只读那个目录的构建。
const toManifest = (xml) => extractSitemapEntries(xml)
  .filter(({ url }) => URL.canParse(url))
  .map(({ url, lastmod, defaultAlternate }) => ({ path: new URL(url).pathname, updatedAt: lastmod, defaultAlternate }))

export const loadMarketingPages = (file = path.join(root, 'marketing/sitemap.xml')) =>
  fs.existsSync(file) ? toManifest(fs.readFileSync(file, 'utf8')) : []

export function auditSitemap(xml, manifest = loadMarketingPages(), baseUrl = DEFAULT_BASE_URL) {
  const failures = []
  const entries = extractSitemapEntries(xml)
  const entryByUrl = new Map(entries.map((entry) => [entry.url, entry]))
  for (const page of manifest) {
    const url = `${baseUrl.replace(/\/$/, '')}${page.path}`
    const entry = entryByUrl.get(url)
    if (!entry) {
      failures.push(failure('SITEMAP-MISSING-URL', `Sitemap is missing ${url}`, url, 'Add the public route to the generated sitemap.'))
    } else if (page.updatedAt && entry.lastmod < page.updatedAt) {
      failures.push(failure('SITEMAP-STALE', `Sitemap lastmod is older than the page manifest for ${url}`, `${entry.lastmod} < ${page.updatedAt}`, 'Regenerate marketing/sitemap.xml after a public page change.'))
    }
  }
  for (const entry of entries) {
    if (!entry.url.startsWith(`${baseUrl.replace(/\/$/, '')}/`)) {
      failures.push(failure('SITEMAP-EXTERNAL-URL', `Sitemap contains an off-site URL: ${entry.url}`, entry.url, 'Keep sitemap entries on the canonical Nomi origin.'))
    }
  }
  return { checked: manifest.length, entries, failures }
}

const REQUIRED_CRAWLERS = ['Googlebot', 'Bingbot', 'GPTBot', 'OAI-SearchBot', 'ChatGPT-User', 'PerplexityBot', 'ClaudeBot', 'Google-Extended']

function parseRobotGroups(normalized) {
  const groups = []
  let current = null
  for (const rawLine of normalized.split('\n')) {
    const line = rawLine.replace(/#.*$/, '').trim()
    if (!line) {
      current = null
      continue
    }
    const colon = line.indexOf(':')
    if (colon < 0) continue
    const field = line.slice(0, colon).trim().toLowerCase()
    const value = line.slice(colon + 1).trim()
    if (field === 'user-agent') {
      if (!current || current.rules.length > 0) {
        current = { agents: [], rules: [] }
        groups.push(current)
      }
      current.agents.push(value.toLowerCase())
    } else if (current && (field === 'allow' || field === 'disallow')) {
      current.rules.push({ field, value })
    }
  }
  return groups
}

const isDisallowAll = (group) => Boolean(group?.rules.some((r) => r.field === 'disallow' && r.value === '/') && !group.rules.some((r) => r.field === 'allow' && r.value === '/'))

export function auditRobots(text, baseUrl = DEFAULT_BASE_URL) {
  const failures = []
  const normalized = text.replaceAll('\r', '')
  const groups = parseRobotGroups(normalized)
  if (isDisallowAll(groups.find((group) => group.agents.includes('*')))) {
    failures.push(failure('ROBOTS-DISALLOW-ALL', 'robots.txt blocks the entire site', 'Disallow: /', 'Allow public marketing pages to be crawled.'))
  }
  for (const agent of REQUIRED_CRAWLERS) {
    if (isDisallowAll(groups.find((item) => item.agents.includes(agent.toLowerCase())))) {
      failures.push(failure('ROBOTS-CRAWLER-DISALLOW', `robots.txt blocks ${agent}`, `User-agent: ${agent} Disallow: /`, `Allow ${agent} to crawl public marketing pages.`))
    }
  }
  const sitemapUrl = `${baseUrl.replace(/\/$/, '')}/sitemap.xml`
  const escapedUrl = sitemapUrl.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  if (!new RegExp(`^Sitemap:\\s*${escapedUrl}\\s*$`, 'im').test(normalized)) {
    failures.push(failure('ROBOTS-SITEMAP', 'robots.txt does not point to the canonical sitemap', sitemapUrl, 'Add a Sitemap directive with the public sitemap URL.'))
  }
  return { checked: 3, failures }
}

const header = (response, name) => response.headers?.get?.(name) || response.headers?.get?.(name.toLowerCase()) || response.headers?.[name] || ''
const FETCH_TIMEOUT_MS = 15_000
const safeUrl = (value) => {
  try {
    const parsed = new URL(String(value))
    parsed.searchParams.delete('key')
    return parsed.toString()
  } catch {
    return '[unparseable URL]'
  }
}
const redactSensitiveText = (value) => String(value).replace(/([?&](?:key|token|api[_-]?key)=)[^&\s]+/gi, '$1[redacted]')

async function fetchResponse(fetchImpl, url, init = {}, readBody) {
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS)
  try {
    const response = await fetchImpl(url, { ...init, signal: controller.signal })
    if (!response.ok) {
      const details = response.status === 403 ? ['server', 'content-type', 'cf-mitigated'].filter((k) => header(response, k)).map((k) => `${k}: ${header(response, k)}`) : []
      throw new Error([`HTTP ${response.status} for ${safeUrl(url)}`, ...details].join(' · '))
    }
    return { response, body: readBody ? await readBody(response) : undefined }
  } catch (error) {
    if (error?.name === 'AbortError') throw new Error(`Request timed out after ${FETCH_TIMEOUT_MS}ms for ${safeUrl(url)}`)
    throw error
  } finally {
    clearTimeout(timeout)
  }
}

const fetchText = async (fetchImpl, url) => ({
  body: (await fetchResponse(fetchImpl, url, { headers: { accept: 'text/html,application/xml;q=0.9,*/*;q=0.8', 'user-agent': USER_AGENT } }, (r) => r.text())).body,
})

async function measurePageSpeed(fetchImpl, url, key) {
  if (!key) return { status: 'not_configured' }
  const endpoint = new URL('https://www.googleapis.com/pagespeedonline/v5/runPagespeed')
  endpoint.searchParams.set('url', url)
  endpoint.searchParams.set('strategy', 'mobile')
  endpoint.searchParams.set('category', 'performance')
  endpoint.searchParams.set('key', key)
  const { body: data } = await fetchResponse(fetchImpl, endpoint, { headers: { accept: 'application/json', 'user-agent': USER_AGENT } }, (r) => r.json())
  const audits = data.lighthouseResult?.audits ?? {}
  return {
    status: 'ok',
    strategy: 'mobile',
    performanceScore: data.lighthouseResult?.categories?.performance?.score ?? null,
    metrics: {
      lcp: audits['largest-contentful-paint']?.numericValue ?? null,
      cls: audits['cumulative-layout-shift']?.numericValue ?? null,
      inp: audits['interaction-to-next-paint']?.numericValue ?? null,
    },
  }
}

const lighthouseCategories = ['seo', 'performance', 'accessibility']
const execFileAsync = promisify(execFile)

async function runLighthouse(url) {
  const args = [url, '--quiet', '--output=json', '--output-path=stdout', '--chrome-flags=--headless', `--only-categories=${lighthouseCategories.join(',')}`, `--emulated-user-agent=${USER_AGENT}`]
  const { stdout } = await execFileAsync('lighthouse', args, { timeout: 90_000, maxBuffer: 16 * 1024 * 1024 })
  return JSON.parse(stdout)
}

async function measureLighthouse(urls, runner) {
  const pages = []
  for (const url of urls) {
    try {
      const result = await runner(url)
      const scores = {}
      for (const category of lighthouseCategories) {
        const score = result.categories?.[category]?.score
        if (result.runtimeError || !Number.isFinite(score) || score < 0 || score > 1) throw new Error('Incomplete Lighthouse report')
        scores[category] = score
      }
      pages.push({ url, status: 'ok', scores })
    } catch (error) {
      pages.push({ url, status: 'error', error: error?.code === 'ENOENT' ? 'Lighthouse CLI was not found on PATH.' : 'Lighthouse did not return a complete measurement.' })
    }
  }
  const ok = pages.filter((p) => p.status === 'ok')
  const averageScores = Object.fromEntries(lighthouseCategories.map((c) => [c, ok.length ? ok.reduce((sum, p) => sum + p.scores[c], 0) / ok.length : null]))
  const status = !urls.length ? 'no_pages' : ok.length < urls.length ? (ok.length ? 'partial' : 'error') : 'ok'
  return { status, measured: ok.length, pages, averageScores }
}

// 缺省状态码按 Cloudflare Pages _redirects 官方语义是 302（不是 301），所以漏写状态码的下线规则会被 301 校验拦下。
export function parseRedirects(text) {
  return String(text ?? '')
    .split(/\r?\n/)
    .map((line) => line.replace(/#.*$/, '').trim().split(/\s+/))
    .filter(([from, to]) => Boolean(from && to))
    .map(([from, to, status]) => ({ from, to, status: Number(status) || 302 }))
}

function resolveStaticFile(dirPath, pathname) {
  const decoded = decodeURIComponent(pathname)
  const trimmed = decoded.replace(/^\/+/, '')
  const candidates = decoded === '/' || decoded.endsWith('/') ? [`${trimmed}index.html`] : [trimmed, `${trimmed}.html`, `${trimmed}/index.html`]
  for (const candidate of candidates) {
    const full = path.resolve(dirPath, candidate)
    if ((full === dirPath || full.startsWith(`${dirPath}${path.sep}`)) && fs.existsSync(full) && fs.statSync(full).isFile()) return full
  }
  return null
}

export async function startStaticSiteServer(dirPath) {
  const redirectsPath = path.join(dirPath, '_redirects')
  const redirects = fs.existsSync(redirectsPath) ? parseRedirects(fs.readFileSync(redirectsPath, 'utf8')) : []
  const byPath = new Map(redirects.map((rule) => [rule.from, rule]))
  const server = createServer((req, res) => {
    const { pathname } = new URL(req.url || '/', 'http://127.0.0.1')
    const redir = byPath.get(pathname)
    if (redir) return void res.writeHead(redir.status, { location: redir.to }).end()
    const filePath = resolveStaticFile(dirPath, pathname)
    if (!filePath) return void res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }).end('Not Found')
    res.writeHead(200, { 'content-type': MIME_TABLE[path.extname(filePath).slice(1).toLowerCase()] || 'application/octet-stream' })
    fs.createReadStream(filePath).pipe(res)
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const close = () => {
    server.closeAllConnections?.()
    return new Promise((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())))
  }
  return { origin: `http://127.0.0.1:${server.address().port}`, redirects, close }
}

export async function auditRedirects(fetchImpl, fetchOrigin, redirects = [], checkPaths = []) {
  const failures = []
  let checked = 0
  for (const rule of redirects) {
    checked++
    try {
      const response = await fetchImpl(`${fetchOrigin}${rule.from}`, { redirect: 'manual' })
      const location = header(response, 'location')
      if (response.status !== rule.status || location !== rule.to) {
        failures.push(failure('REDIRECT-RULE', `Unexpected redirect for ${rule.from}`, `expected ${rule.status} -> ${rule.to}, got ${response.status} -> ${location || '(none)'}`, 'Fix marketing/_redirects so retired paths redirect cleanly.'))
      } else {
        const target = await fetchImpl(`${fetchOrigin}${rule.to}`)
        if (!target.ok) failures.push(failure('REDIRECT-TARGET', `Redirect target failed for ${rule.from}`, `${rule.to} returned HTTP ${target.status}`, 'Ensure every redirect destination in marketing/_redirects resolves cleanly.'))
      }
    } catch (error) {
      failures.push(failure('REDIRECT-RULE', `Failed to verify redirect ${rule.from}`, error.message, 'Check static redirect handling.'))
    }
  }
  for (const route of checkPaths) {
    checked++
    try {
      const response = await fetchImpl(`${fetchOrigin}${route}`)
      if (!response.ok) failures.push(failure('DEAD-PATH', `Configured publicPath returned HTTP ${response.status}`, route, 'Fix the missing page or add a 301 redirect in marketing/_redirects.'))
    } catch (error) {
      failures.push(failure('DEAD-PATH', `Failed to fetch configured publicPath ${route}`, error.message, 'Ensure all docs/seo/config.json publicPaths resolve cleanly.'))
    }
  }
  return { checked, failures }
}

async function fetchPagesAndMeta({ fetchImpl, fetchOrigin, origin, paths, manifest }) {
  const networkFailures = []
  const pages = []
  const localizedPages = []
  const capture = async (rule, msg, rec, url) => {
    try {
      return await fetchText(fetchImpl, url)
    } catch (error) {
      networkFailures.push(failure(rule, msg, error.message, rec, 'error'))
      return null
    }
  }
  const requestSitemap = () => capture('NETWORK-SITEMAP', 'Could not fetch sitemap.xml', 'Keep robots.txt and sitemap.xml publicly reachable.', `${fetchOrigin}/sitemap.xml`)
  let sm
  const expected = new Map(manifest.map((page) => [page.path, page]))
  if (!expected.size && !paths) {
    // 线上清单可发现新页，不能用它自己证明没有漏页。即使 XML 为空，也要检查独立配置的入口。
    sm = await requestSitemap()
    if (sm) for (const page of toManifest(sm.body)) expected.set(page.path, page)
    for (const route of publicPaths) if (!expected.has(route)) expected.set(route, { path: route })
  }
  const auditPaths = paths ?? [...expected.keys()]
  const routes = new Set([...publicPaths, ...auditPaths, ...expected.keys()])
  const defaultAlternates = new Set([...expected.values()].filter((p) => p.defaultAlternate).map((p) => p.path))
  for (const pagePath of auditPaths) {
    const canonicalUrl = `${origin}${pagePath}`
    const fetched = await capture('NETWORK-PAGE', `Could not fetch ${canonicalUrl}`, 'Retry the scheduled audit and investigate origin availability.', `${fetchOrigin}${pagePath}`)
    if (!fetched) continue
    const counterpart = baseRoute(pagePath) !== pagePath ? baseRoute(pagePath) : `/en${pagePath}`
    const page = auditHtml(fetched.body, canonicalUrl)
    pages.push(page)
    if (routes.has(counterpart)) {
      const links = alternateLinks(fetched.body)
      if (links.some((link) => link.lang === 'x-default')) defaultAlternates.add(pagePath)
      localizedPages.push({ page, links, pagePath, counterpart })
    }
  }
  for (const { page, links, pagePath, counterpart } of localizedPages) auditAlternates(page, links, defaultAlternates.has(pagePath) || defaultAlternates.has(counterpart))
  if (sm === undefined) sm = await requestSitemap()
  const rb = await capture('NETWORK-ROBOTS', 'Could not fetch robots.txt', 'Keep robots.txt publicly reachable.', `${fetchOrigin}/robots.txt`)
  return {
    pages,
    sitemap: sm ? auditSitemap(sm.body, [...expected.values()], origin) : { checked: expected.size, entries: [], failures: [] },
    robots: rb ? auditRobots(rb.body, origin) : { checked: 2, failures: [] },
    networkFailures,
  }
}

async function runAuditOnce({
  baseUrl = DEFAULT_BASE_URL,
  fetchBaseUrl = null,
  paths = null,
  manifest = [],
  redirects = [],
  checkPublicPaths = [],
  fetchImpl = globalThis.fetch,
  now = new Date().toISOString(),
  pageSpeedApiKey = process.env.PAGESPEED_API_KEY,
  lighthouse = process.env.SEO_LIGHTHOUSE === '1',
  lighthouseRunner = runLighthouse,
  auditSource = 'live',
} = {}) {
  if (typeof fetchImpl !== 'function') throw new Error('A fetch implementation is required')
  const origin = baseUrl.replace(/\/$/, '')
  const fetchOrigin = (fetchBaseUrl || origin).replace(/\/$/, '')
  const { pages, sitemap, robots, networkFailures } = await fetchPagesAndMeta({ fetchImpl, fetchOrigin, origin, paths, manifest })
  const redirectAudit = redirects.length || checkPublicPaths.length ? await auditRedirects(fetchImpl, fetchOrigin, redirects, checkPublicPaths) : { checked: 0, failures: [] }
  let performance
  try {
    performance = await measurePageSpeed(fetchImpl, `${origin}/`, pageSpeedApiKey)
  } catch (error) {
    performance = { status: 'error', error: redactSensitiveText(error.message) }
  }
  const perfFails = performance.status === 'error' ? [failure('PERF-API', 'PageSpeed measurement failed', performance.error, 'Retry the next scheduled run or verify the PageSpeed API key and quota.', 'warning')] : []
  const lhUrls = pages.map((p) => `${fetchOrigin}${new URL(p.url).pathname}`).filter((u) => publicPaths.includes(new URL(u).pathname))
  const lighthouseReport = lighthouse ? await measureLighthouse(lhUrls, lighthouseRunner) : { status: 'disabled' }
  const lhFails = (lighthouseReport.pages ?? []).filter((p) => p.status === 'error').map((p) => failure('LIGHTHOUSE', 'Lighthouse measurement failed', `${p.url} · ${p.error}`, 'Verify the local Lighthouse CLI and Chrome installation.', 'warning'))
  const failures = [...networkFailures, ...pages.flatMap((p) => p.failures), ...sitemap.failures, ...robots.failures, ...redirectAudit.failures, ...perfFails, ...lhFails]
  const checks = pages.reduce((sum, p) => sum + p.checked, 0) + sitemap.checked + robots.checked + redirectAudit.checked
  return {
    schemaVersion: 1,
    observedAt: now,
    baseUrl: origin,
    auditSource,
    pages,
    sitemap,
    robots,
    redirects: redirectAudit,
    performance,
    lighthouse: lighthouseReport,
    summary: { pages: pages.length, checks, failures: failures.length, networkFailures: networkFailures.length, errors: failures.filter((i) => i.severity === 'error').length },
    failures,
  }
}

export async function runAudit({ dir = null, fallbackDir = null, ...options } = {}) {
  const runFromDir = async (targetDir, auditSource) => {
    const dirPath = path.resolve(root, targetDir)
    const dirSitemap = path.join(dirPath, 'sitemap.xml')
    const dirManifest = options.manifest ?? loadMarketingPages(dirSitemap)
    const server = await startStaticSiteServer(dirPath)
    const dirFetch = auditSource === 'local-fallback' ? options.localFetchImpl ?? globalThis.fetch : options.fetchImpl ?? globalThis.fetch
    try {
      return await runAuditOnce({
        ...options,
        fetchImpl: dirFetch,
        fetchBaseUrl: server.origin,
        manifest: dirManifest,
        paths: options.paths ?? dirManifest.map((p) => p.path),
        redirects: server.redirects,
        checkPublicPaths: options.paths ? [] : publicPaths,
        auditSource,
      })
    } finally {
      await server.close()
    }
  }
  if (dir) return runFromDir(dir, 'local-dir')
  const live = await runAuditOnce({ ...options, auditSource: 'live' })
  if (fallbackDir && live.summary.networkFailures > 0 && fs.existsSync(path.join(path.resolve(root, fallbackDir), 'sitemap.xml'))) {
    const fallbackReport = await runFromDir(fallbackDir, 'local-fallback')
    return { ...fallbackReport, liveFallbackReason: live.failures.find((i) => i.rule.startsWith('NETWORK-'))?.evidence ?? 'Live origin unreachable' }
  }
  return live
}

export function renderMarkdown(report) {
  const perfScore = report.performance.performanceScore
  const lhAvg = report.lighthouse?.averageScores
  const lines = [
    `# Nomi SEO Observatory — ${report.observedAt.slice(0, 10)}`,
    '',
    `- Origin: ${report.baseUrl}`,
    ...(report.auditSource && report.auditSource !== 'live' ? [`- Audit source: ${report.auditSource}${report.liveFallbackReason ? ` (${report.liveFallbackReason})` : ''}`] : []),
    `- Pages checked: ${report.summary.pages}`,
    `- Checks: ${report.summary.checks}`,
    `- Findings: ${report.summary.failures}`,
    `- PageSpeed: ${report.performance.status}${perfScore == null ? '' : ` (${Math.round(perfScore * 100)}/100)`}`,
    ...(report.lighthouse ? [`- Lighthouse: ${report.lighthouse.status}`] : []),
    ...(report.lighthouse?.measured ? [`- Lighthouse means (${report.lighthouse.measured} pages): ${Object.entries(lhAvg).map(([k, v]) => `${k} ${Math.round(v * 100)}/100`).join(', ')}`] : []),
    '',
    '## Findings',
    '',
  ]
  if (!report.failures.length) lines.push('No actionable findings in this run.')
  else {
    lines.push('| Rule | Severity | Evidence | Recommendation |', '|---|---|---|---|')
    for (const item of report.failures) lines.push(`| ${item.rule} | ${item.severity} | ${item.evidence.replaceAll('|', '\\|')} | ${item.recommendation.replaceAll('|', '\\|')} |`)
  }
  lines.push('', '## Optimization loop', '', 'Compare this report with the previous two runs. Change one falsifiable SEO hypothesis at a time; deterministic low-risk fixes may be proposed as a PR, while content or repository-setting changes remain reviewable recommendations.', '')
  return lines.join('\n')
}

const parseArg = (name, fallback) => {
  const index = process.argv.indexOf(name)
  return index >= 0 ? process.argv[index + 1] || fallback : fallback
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  const dir = parseArg('--dir', null)
  const now = parseArg('--now', new Date().toISOString())
  const outDir = path.resolve(root, parseArg('--out-dir', 'docs/seo/data'))
  const reportsDir = path.resolve(root, parseArg('--reports-dir', 'docs/seo/reports'))
  const report = await runAudit({
    baseUrl: parseArg('--base-url', DEFAULT_BASE_URL),
    dir,
    fallbackDir: parseArg('--fallback-dir', null),
    now,
    lighthouse: process.argv.includes('--lighthouse') || process.env.SEO_LIGHTHOUSE === '1',
  })
  fs.mkdirSync(outDir, { recursive: true })
  fs.mkdirSync(reportsDir, { recursive: true })
  const stamp = now.slice(0, 10)
  fs.writeFileSync(path.join(outDir, `${stamp}.json`), `${JSON.stringify(report, null, 2)}\n`)
  fs.writeFileSync(path.join(reportsDir, `${stamp}.md`), renderMarkdown(report))
  console.log(`SEO audit saved ${path.relative(root, path.join(outDir, `${stamp}.json`))}\nSEO findings: ${report.summary.failures}`)
  if (report.summary.networkFailures || (report.auditSource !== 'live' && report.summary.errors)) process.exitCode = 1
}
