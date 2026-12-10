import { execFile } from 'node:child_process'
import fs from 'node:fs'
import { createServer } from 'node:http'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { descriptionInRange } from '../marketing/seo-limits.mjs'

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
  const zhPath = pathname.replace(/^\/en\//, '/')
  const expected = { 'zh-cn': origin + zhPath, en: origin + '/en' + zhPath }
  if (requireDefault) expected['x-default'] = origin + zhPath
  for (const [lang, href] of Object.entries(expected)) {
    page.checked++
    const targets = links.filter((link) => link.lang === lang)
    if (targets.length !== 1 || targets[0].href !== href) {
      page.failures.push(failure('META-HREFLANG', 'Invalid localized alternate', `${page.url} expects hreflang ${lang} → ${href}`, 'Declare the same self and return links on both localized pages.'))
    }
  }
}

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
  const expectedApplicationId = `${new URL(url).origin}/#application`
  const checks = [
    ['META-TITLE', /<title>\s*[^\s<][^<]*<\/title>/i.test(html), 'title', 'Add a unique, descriptive title.'],
    ['META-DESCRIPTION', descriptionInRange(description), 'description', 'Add a page-specific 50–160 character meta description.'],
    ['META-CANONICAL', getTagAttribute(getLink(html, 'canonical'), 'href') === url, 'canonical', 'Point canonical to the exact public URL, including locale and trailing slash.'],
    ['META-OG', ['og:title', 'og:description', 'og:image', 'og:image:alt'].every((key) => hasMeta(html, 'property', key)), 'Open Graph title/description/image/alt', 'Add a complete Open Graph card so shared links have the right preview.'],
    ['META-TWITTER', ['twitter:card', 'twitter:title', 'twitter:description', 'twitter:image'].every((key) => hasMeta(html, 'name', key)), 'Twitter card fields', 'Add Twitter card fields matching the Open Graph identity.'],
    ['SCHEMA-WEBPAGE', jsonLdNodes.some((node) => schemaType(node, 'WebPage') || schemaType(node, 'CollectionPage')), 'JSON-LD page node', 'Add valid JSON-LD containing a WebPage or CollectionPage node.'],
    ['SCHEMA-APPLICATION', jsonLdNodes.some((node) => schemaType(node, 'SoftwareApplication') && node['@id'] === expectedApplicationId), 'JSON-LD SoftwareApplication', 'Link the page to the shared Nomi SoftwareApplication identity.'],
    ['MEDIA-ALT', [...html.matchAll(/<img\b[^>]*>/gi)].every((match) => Object.hasOwn(parseAttributes(match[0]), 'alt')), 'image alt attributes', 'Give every meaningful image a concise alt attribute; use empty alt only for decorative images.'],
    ['META-ROBOTS', robots && !robots.toLowerCase().split(/[\s,]+/).some((value) => ['noindex', 'nofollow', 'none'].includes(value)), 'robots directive', 'Allow indexing and link following on public pages.'],
    ['META-LANG', /<html\b[^>]*\blang=["'][^"']+["']/i.test(html), 'html lang', 'Declare the document language so crawlers and assistive technology can interpret it.'],
  ]

  for (const [rule, ok, evidence, recommendation] of checks) {
    if (!ok) failures.push(failure(rule, `${rule} check failed for ${url}`, evidence, recommendation))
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

/**
 * 每周巡检默认查哪些页面：仓库里提交的 marketing/sitemap.xml 列的全部页面——它是页面生成器的输出，
 * check:site 保证它是新的。不再是手写的 5 个；新页面一上线就自动进每周检查（方案 §8）。
 * 读的是一份纯 XML，所以每周巡检这条流水线仍然不需要 pnpm install。
 */
export const loadMarketingPages = (file = path.join(root, 'marketing/sitemap.xml')) => extractSitemapEntries(fs.readFileSync(file, 'utf8'))
  .map(({ url, lastmod, defaultAlternate }) => ({ path: new URL(url).pathname, updatedAt: lastmod, defaultAlternate }))

const marketingPages = loadMarketingPages()

export function auditSitemap(xml, manifest = marketingPages, baseUrl = DEFAULT_BASE_URL) {
  const failures = []
  const entries = extractSitemapEntries(xml)
  const entryByUrl = new Map(entries.map((entry) => [entry.url, entry]))
  for (const page of manifest) {
    const url = `${baseUrl.replace(/\/$/, '')}${page.path}`
    const entry = entryByUrl.get(url)
    if (!entry) {
      failures.push(failure('SITEMAP-MISSING-URL', `Sitemap is missing ${url}`, url, 'Add the public route to the generated sitemap.'))
    } else if (entry.lastmod < page.updatedAt) {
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

export function auditRobots(text, baseUrl = DEFAULT_BASE_URL) {
  const failures = []
  const normalized = text.replaceAll('\r', '')
  const groups = parseRobotGroups(normalized)
  const wildcardGroup = groups.find((group) => group.agents.includes('*'))
  if (wildcardGroup && wildcardGroup.rules.some((r) => r.field === 'disallow' && r.value === '/') && !wildcardGroup.rules.some((r) => r.field === 'allow' && r.value === '/')) {
    failures.push(failure('ROBOTS-DISALLOW-ALL', 'robots.txt blocks the entire site', 'Disallow: /', 'Allow public marketing pages to be crawled.'))
  }
  for (const agent of REQUIRED_CRAWLERS) {
    const group = groups.find((item) => item.agents.includes(agent.toLowerCase()))
    if (group && group.rules.some((r) => r.field === 'disallow' && r.value === '/') && !group.rules.some((r) => r.field === 'allow' && r.value === '/')) {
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
      const details = response.status === 403
        ? ['server', 'content-type', 'cf-mitigated'].filter((name) => header(response, name)).map((name) => `${name}: ${header(response, name)}`)
        : []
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

async function fetchText(fetchImpl, url) {
  const { response, body } = await fetchResponse(fetchImpl, url, { headers: { accept: 'text/html,application/xml;q=0.9,*/*;q=0.8', 'user-agent': USER_AGENT } }, (result) => result.text())
  return { body, contentType: header(response, 'content-type') }
}

async function measurePageSpeed(fetchImpl, url, key) {
  if (!key) return { status: 'not_configured' }
  const endpoint = new URL('https://www.googleapis.com/pagespeedonline/v5/runPagespeed')
  endpoint.searchParams.set('url', url)
  endpoint.searchParams.set('strategy', 'mobile')
  endpoint.searchParams.set('category', 'performance')
  endpoint.searchParams.set('key', key)
  const { body: data } = await fetchResponse(fetchImpl, endpoint, { headers: { accept: 'application/json', 'user-agent': USER_AGENT } }, (result) => result.json())
  return {
    status: 'ok',
    strategy: 'mobile',
    performanceScore: data.lighthouseResult?.categories?.performance?.score ?? null,
    metrics: {
      lcp: data.lighthouseResult?.audits?.['largest-contentful-paint']?.numericValue ?? null,
      cls: data.lighthouseResult?.audits?.['cumulative-layout-shift']?.numericValue ?? null,
      inp: data.lighthouseResult?.audits?.['interaction-to-next-paint']?.numericValue ?? null,
    },
  }
}

const lighthouseCategories = ['seo', 'performance', 'accessibility']
const execFileAsync = promisify(execFile)

async function runLighthouse(url) {
  const { stdout } = await execFileAsync('lighthouse', [
    url, '--quiet', '--output=json', '--output-path=stdout', '--chrome-flags=--headless',
    `--only-categories=${lighthouseCategories.join(',')}`, `--emulated-user-agent=${USER_AGENT}`,
  ], { timeout: 90_000, maxBuffer: 16 * 1024 * 1024 })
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
      // CLI errors can embed command lines, stderr and browser data. Report only known diagnostics.
      const reason = error?.code === 'ENOENT' ? 'Lighthouse CLI was not found on PATH.' : 'Lighthouse did not return a complete measurement.'
      pages.push({ url, status: 'error', error: reason })
    }
  }
  const successful = pages.filter((page) => page.status === 'ok')
  const measured = successful.length
  const averageScores = Object.fromEntries(lighthouseCategories.map((category) => {
    const total = successful.reduce((sum, page) => sum + page.scores[category], 0)
    return [category, measured ? total / measured : null]
  }))
  let status = 'ok'
  if (!urls.length) status = 'no_pages'
  else if (measured < urls.length) status = measured ? 'partial' : 'error'
  return { status, measured, pages, averageScores }
}

const CONTENT_TYPES = new Map([
  ['.html', 'text/html; charset=utf-8'],
  ['.xml', 'application/xml; charset=utf-8'],
  ['.txt', 'text/plain; charset=utf-8'],
  ['.json', 'application/json; charset=utf-8'],
  ['.svg', 'image/svg+xml'],
  ['.png', 'image/png'],
  ['.jpg', 'image/jpeg'],
  ['.jpeg', 'image/jpeg'],
  ['.webp', 'image/webp'],
  ['.css', 'text/css; charset=utf-8'],
  ['.js', 'application/javascript; charset=utf-8'],
])

export function parseRedirects(text) {
  const rules = []
  for (const rawLine of String(text ?? '').split(/\r?\n/)) {
    const line = rawLine.replace(/#.*$/, '').trim()
    if (!line) continue
    const [from, to, rawStatus] = line.split(/\s+/)
    if (!from || !to) continue
    const status = Number(rawStatus) || 301
    rules.push({ from, to, status })
  }
  return rules
}

function resolveStaticFile(dirPath, pathname) {
  const decoded = decodeURIComponent(pathname)
  const trimmed = decoded.replace(/^\/+/, '')
  const candidates = decoded === '/' || decoded.endsWith('/')
    ? [`${trimmed}index.html`]
    : [trimmed, `${trimmed}.html`, `${trimmed}/index.html`]
  for (const candidate of candidates) {
    const full = path.resolve(dirPath, candidate)
    if (full !== dirPath && !full.startsWith(`${dirPath}${path.sep}`)) continue
    if (fs.existsSync(full) && fs.statSync(full).isFile()) return full
  }
  return null
}

export async function startStaticSiteServer(dirPath) {
  const redirectsPath = path.join(dirPath, '_redirects')
  const redirects = fs.existsSync(redirectsPath) ? parseRedirects(fs.readFileSync(redirectsPath, 'utf8')) : []
  const redirectByPath = new Map(redirects.map((rule) => [rule.from, rule]))
  const server = createServer((request, response) => {
    const url = new URL(request.url || '/', 'http://127.0.0.1')
    const redirect = redirectByPath.get(url.pathname)
    if (redirect) {
      response.writeHead(redirect.status, { location: redirect.to })
      response.end()
      return
    }
    const filePath = resolveStaticFile(dirPath, url.pathname)
    if (!filePath) {
      response.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' })
      response.end('Not Found')
      return
    }
    const contentType = CONTENT_TYPES.get(path.extname(filePath).toLowerCase()) || 'application/octet-stream'
    response.writeHead(200, { 'content-type': contentType })
    fs.createReadStream(filePath).pipe(response)
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  return {
    origin: `http://127.0.0.1:${address.port}`,
    redirects,
    close: () => new Promise((resolve, reject) => server.close((err) => (err ? reject(err) : resolve()))),
  }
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
        continue
      }
      const target = await fetchImpl(`${fetchOrigin}${rule.to}`)
      if (!target.ok) {
        failures.push(failure('REDIRECT-TARGET', `Redirect target failed for ${rule.from}`, `${rule.to} returned HTTP ${target.status}`, 'Ensure every redirect destination in marketing/_redirects resolves cleanly.'))
      }
    } catch (error) {
      failures.push(failure('REDIRECT-RULE', `Failed to verify redirect ${rule.from}`, error.message, 'Check static redirect handling.'))
    }
  }
  for (const route of checkPaths) {
    checked++
    try {
      const response = await fetchImpl(`${fetchOrigin}${route}`)
      if (!response.ok) {
        failures.push(failure('DEAD-PATH', `Configured publicPath returned HTTP ${response.status}`, route, 'Fix the missing page or add a 301 redirect in marketing/_redirects.'))
      }
    } catch (error) {
      failures.push(failure('DEAD-PATH', `Failed to fetch configured publicPath ${route}`, error.message, 'Ensure all docs/seo/config.json publicPaths resolve cleanly.'))
    }
  }
  return { checked, failures }
}

async function runAuditOnce({
  baseUrl = DEFAULT_BASE_URL,
  fetchBaseUrl = null,
  paths = marketingPages.map((page) => page.path),
  manifest = marketingPages,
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
  const routes = new Set([...publicPaths, ...paths, ...manifest.map((page) => page.path)])
  const localizedPages = []
  const defaultAlternates = new Set(manifest.filter((page) => page.defaultAlternate).map((page) => page.path))
  const pages = []
  const networkFailures = []
  for (const pagePath of paths) {
    const canonicalUrl = `${origin}${pagePath}`
    const fetchUrl = `${fetchOrigin}${pagePath}`
    try {
      const { body } = await fetchText(fetchImpl, fetchUrl)
      const counterpart = pagePath.startsWith('/en/') ? pagePath.slice(3) : '/en' + pagePath
      const page = auditHtml(body, canonicalUrl)
      pages.push(page)
      if (routes.has(counterpart)) {
        const links = alternateLinks(body)
        if (links.some((link) => link.lang === 'x-default')) defaultAlternates.add(pagePath)
        localizedPages.push({ page, links, pagePath, counterpart })
      }
    } catch (error) {
      networkFailures.push(failure('NETWORK-PAGE', `Could not fetch ${canonicalUrl}`, error.message, 'Retry the scheduled audit and investigate origin availability.', 'error'))
    }
  }

  for (const { page, links, pagePath, counterpart } of localizedPages) {
    auditAlternates(page, links, defaultAlternates.has(pagePath) || defaultAlternates.has(counterpart))
  }

  let sitemap = { checked: manifest.length, entries: [], failures: [] }
  try {
    const { body } = await fetchText(fetchImpl, `${fetchOrigin}/sitemap.xml`)
    sitemap = auditSitemap(body, manifest, origin)
  } catch (error) {
    networkFailures.push(failure('NETWORK-SITEMAP', 'Could not fetch sitemap.xml', error.message, 'Keep robots.txt and sitemap.xml publicly reachable.', 'error'))
  }

  let robots = { checked: 2, failures: [] }
  try {
    const { body } = await fetchText(fetchImpl, `${fetchOrigin}/robots.txt`)
    robots = auditRobots(body, origin)
  } catch (error) {
    networkFailures.push(failure('NETWORK-ROBOTS', 'Could not fetch robots.txt', error.message, 'Keep robots.txt publicly reachable.', 'error'))
  }

  const redirectAudit = redirects.length || checkPublicPaths.length
    ? await auditRedirects(fetchImpl, fetchOrigin, redirects, checkPublicPaths)
    : { checked: 0, failures: [] }

  let performance
  try {
    performance = await measurePageSpeed(fetchImpl, `${origin}/`, pageSpeedApiKey)
  } catch (error) {
    performance = { status: 'error', error: redactSensitiveText(error.message) }
  }

  const performanceFailures = performance.status === 'error'
    ? [failure('PERF-API', 'PageSpeed measurement failed', performance.error, 'Retry the next scheduled run or verify the PageSpeed API key and quota.', 'warning')]
    : []
  const measurement = lighthouse
    ? await measureLighthouse(pages.map((page) => `${fetchOrigin}${new URL(page.url).pathname}`).filter((url) => publicPaths.includes(new URL(url).pathname)), lighthouseRunner)
    : { status: 'disabled' }
  const lighthouseFailures = (measurement.pages ?? []).filter((page) => page.status === 'error')
    .map((page) => failure('LIGHTHOUSE', 'Lighthouse measurement failed', `${page.url} · ${page.error}`, 'Verify the local Lighthouse CLI and Chrome installation.', 'warning'))
  const failures = [...networkFailures, ...pages.flatMap((page) => page.failures), ...sitemap.failures, ...robots.failures, ...redirectAudit.failures, ...performanceFailures, ...lighthouseFailures]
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
    lighthouse: measurement,
    summary: {
      pages: pages.length,
      checks: pages.reduce((sum, page) => sum + page.checked, 0) + sitemap.checked + robots.checked + redirectAudit.checked,
      failures: failures.length,
      networkFailures: networkFailures.length,
      errors: failures.filter((item) => item.severity === 'error').length,
    },
    failures,
  }
}

export async function runAudit({
  dir = null,
  fallbackDir = null,
  ...options
} = {}) {
  const runFromDir = async (targetDir, auditSource) => {
    const dirPath = path.resolve(root, targetDir)
    const dirSitemap = path.join(dirPath, 'sitemap.xml')
    const dirManifest = options.manifest ?? (fs.existsSync(dirSitemap) ? loadMarketingPages(dirSitemap) : marketingPages)
    const dirPaths = options.paths ?? dirManifest.map((page) => page.path)
    const server = await startStaticSiteServer(dirPath)
    try {
      return await runAuditOnce({
        ...options,
        fetchImpl: auditSource === 'local-fallback'
          ? (options.localFetchImpl ?? globalThis.fetch)
          : (options.fetchImpl ?? globalThis.fetch),
        fetchBaseUrl: server.origin,
        manifest: dirManifest,
        paths: dirPaths,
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
  if (fallbackDir && live.summary.networkFailures > 0) {
    const fallbackReport = await runFromDir(fallbackDir, 'local-fallback')
    return {
      ...fallbackReport,
      liveFallbackReason: live.failures.find((item) => item.rule.startsWith('NETWORK-'))?.evidence ?? 'Live origin unreachable',
    }
  }
  return live
}

export function renderMarkdown(report) {
  const lines = [
    `# Nomi SEO Observatory — ${report.observedAt.slice(0, 10)}`,
    '',
    `- Origin: ${report.baseUrl}`,
    ...(report.auditSource && report.auditSource !== 'live' ? [`- Audit source: ${report.auditSource}${report.liveFallbackReason ? ` (${report.liveFallbackReason})` : ''}`] : []),
    `- Pages checked: ${report.summary.pages}`,
    `- Checks: ${report.summary.checks}`,
    `- Findings: ${report.summary.failures}`,
    `- PageSpeed: ${report.performance.status}${report.performance.performanceScore == null ? '' : ` (${Math.round(report.performance.performanceScore * 100)}/100)`}`,
    ...(report.lighthouse ? [`- Lighthouse: ${report.lighthouse.status}`] : []),
    ...(report.lighthouse?.measured ? [
      `- Lighthouse means (${report.lighthouse.measured} pages): ${Object.entries(report.lighthouse.averageScores).map(([name, score]) => `${name} ${Math.round(score * 100)}/100`).join(', ')}`,
    ] : []),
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

function parseArg(name, fallback) {
  const index = process.argv.indexOf(name)
  return index >= 0 ? process.argv[index + 1] || fallback : fallback
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  const baseUrl = parseArg('--base-url', DEFAULT_BASE_URL)
  const dir = parseArg('--dir', null)
  const fallbackDir = parseArg('--fallback-dir', null)
  const outDir = path.resolve(root, parseArg('--out-dir', 'docs/seo/data'))
  const reportsDir = path.resolve(root, parseArg('--reports-dir', 'docs/seo/reports'))
  const now = parseArg('--now', new Date().toISOString())
  const report = await runAudit({ baseUrl, dir, fallbackDir, now, lighthouse: process.argv.includes('--lighthouse') || process.env.SEO_LIGHTHOUSE === '1' })
  fs.mkdirSync(outDir, { recursive: true })
  fs.mkdirSync(reportsDir, { recursive: true })
  const stamp = now.slice(0, 10)
  fs.writeFileSync(path.join(outDir, `${stamp}.json`), `${JSON.stringify(report, null, 2)}\n`)
  fs.writeFileSync(path.join(reportsDir, `${stamp}.md`), renderMarkdown(report))
  console.log(`SEO audit saved ${path.relative(root, path.join(outDir, `${stamp}.json`))}`)
  console.log(`SEO findings: ${report.summary.failures}`)
  if (report.summary.networkFailures || (report.auditSource !== 'live' && report.summary.errors)) process.exitCode = 1
}
