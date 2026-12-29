import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { cleanupTestTemp, makeTempDir } from '../_test-temp.mjs'
import { auditHtml, auditRobots, auditSitemap, parseRedirects, renderMarkdown, runAudit } from './seo-audit.mjs'

const origin = 'https://nomiaqm.com'
const alternate = (lang, route) => `<link rel="alternate" hreflang="${lang}" href="${origin}${route}">`
const pageHtml = (url = origin + '/', links = alternate('zh-CN', '/') + alternate('en', '/en/')) => `<!doctype html><html lang="zh-CN"><head>
<title>Nomi</title><meta name="description" content="A useful description for the Nomi local-first AI video workbench that helps creators finish a real editable first cut.">
<meta name="robots" content="index,follow">
<link rel="canonical" href="${url}">${links}
<meta property="og:title" content="Nomi"><meta property="og:description" content="A useful description.">
<meta property="og:image" content="https://nomiaqm.com/assets/card.jpg"><meta property="og:image:alt" content="Nomi card">
<meta name="twitter:card" content="summary_large_image"><meta name="twitter:title" content="Nomi"><meta name="twitter:description" content="A useful description."><meta name="twitter:image" content="https://nomiaqm.com/assets/card.jpg">
<script type="application/ld+json">{"@context":"https://schema.org","@graph":[{"@type":"WebPage","url":"${url}"},{"@type":"SoftwareApplication","@id":"https://nomiaqm.com/#application","name":"Nomi"}]}</script>
</head><body><img src="/assets/hero.jpg" alt="Nomi workbench"></body></html>`

const response = (body, status = 200, headers = { 'content-type': 'text/html' }) => ({
  ok: status >= 200 && status < 400,
  status,
  headers: new Map(Object.entries(headers)),
  async text() { return body },
  async json() { return JSON.parse(body) },
})

test('auditHtml passes a complete page contract', () => {
  const result = auditHtml(pageHtml(), 'https://nomiaqm.com/')
  assert.equal(result.failures.length, 0)
  assert.equal(result.checked, 10)
})

test('auditHtml reports actionable missing metadata and image alt', () => {
  const result = auditHtml('<html><head><title>x</title></head><body><img src="/hero.jpg"></body></html>', 'https://nomiaqm.com/x')
  assert.ok(result.failures.some((item) => item.rule === 'META-DESCRIPTION'))
  assert.ok(result.failures.some((item) => item.rule === 'META-CANONICAL'))
  assert.ok(result.failures.some((item) => item.rule === 'META-OG'))
  assert.ok(result.failures.some((item) => item.rule === 'META-TWITTER'))
  assert.ok(result.failures.some((item) => item.rule === 'SCHEMA-WEBPAGE'))
  assert.ok(result.failures.some((item) => item.rule === 'MEDIA-ALT'))
})

test('auditHtml rejects descriptions longer than the recommended range', () => {
  const html = pageHtml().replace('A useful description for the Nomi local-first AI video workbench that helps creators finish a real editable first cut.', 'x'.repeat(161))
  const result = auditHtml(html, 'https://nomiaqm.com/')
  assert.ok(result.failures.some((item) => item.rule === 'META-DESCRIPTION'))
})

test('metadata checks use the rendered description length and accept a collection page', () => {
  const html = pageHtml().replace(/(name="description" content=")[^"]+/, `$1${'a'.repeat(159)}&amp;`)
    .replace('"WebPage"', '"CollectionPage"')
  assert.deepEqual(auditHtml(html, origin + '/').failures, [])
  const invalid = html.replace('index,follow', 'noindex,follow').replace(' alt="', ' data-alt="')
    .replace('</head>', '<script type="application/ld+json">{</script></head>')
  const rules = auditHtml(invalid, origin + '/').failures.map((item) => item.rule).sort()
  assert.deepEqual(rules, ['MEDIA-ALT', 'META-ROBOTS', 'SCHEMA-JSON-LD'])
})

test('auditSitemap catches a stale or missing canonical route', () => {
  const xml = `<urlset><url><loc>https://nomiaqm.com/</loc><lastmod>2026-08-01</lastmod></url></urlset>`
  const result = auditSitemap(xml, [{ path: '/', updatedAt: '2026-08-23' }, { path: '/en/', updatedAt: '2026-08-23' }], 'https://nomiaqm.com')
  assert.ok(result.failures.some((item) => item.rule === 'SITEMAP-MISSING-URL'))
  assert.ok(result.failures.some((item) => item.rule === 'SITEMAP-STALE'))
})

test('auditRobots requires crawl access, AI search crawler access, and a sitemap pointer', () => {
  assert.equal(auditRobots('User-agent: *\nAllow: /\nSitemap: https://nomiaqm.com/sitemap.xml\n').failures.length, 0)
  const result = auditRobots('User-agent: *\nDisallow: /\n')
  assert.ok(result.failures.some((item) => item.rule === 'ROBOTS-DISALLOW-ALL'))
  assert.ok(result.failures.some((item) => item.rule === 'ROBOTS-SITEMAP'))
  const blockedAi = auditRobots('User-agent: OAI-SearchBot\nDisallow: /\n\nUser-agent: *\nAllow: /\nSitemap: https://nomiaqm.com/sitemap.xml\n')
  assert.ok(blockedAi.failures.some((item) => item.rule === 'ROBOTS-CRAWLER-DISALLOW'))
})

test('runAudit records network failures and optional performance status', async () => {
  const result = await runAudit({
    baseUrl: 'https://nomiaqm.com',
    paths: ['/'],
    manifest: [{ path: '/', updatedAt: '2026-08-23' }],
    now: '2026-08-23T00:00:00.000Z',
    fetchImpl: async (url) => url.endsWith('/sitemap.xml')
      ? response('<urlset><url><loc>https://nomiaqm.com/</loc><lastmod>2026-08-23</lastmod></url></urlset>', 200, { 'content-type': 'application/xml' })
      : url.endsWith('/robots.txt')
        ? response('User-agent: *\nAllow: /\nSitemap: https://nomiaqm.com/sitemap.xml\n', 200, { 'content-type': 'text/plain' })
      : response(pageHtml(), 200),
  })
  assert.equal(result.pages.length, 1)
  assert.equal(result.performance.status, 'not_configured')
  assert.equal(result.summary.failures, 0)
})

test('a clean checkout discovers live routes from one sitemap fetch and still checks missing public paths', async () => {
  const requests = []
  const result = await runAudit({
    manifest: [], pageSpeedApiKey: '', lighthouse: false,
    fetchImpl: async (url) => {
      const route = new URL(url).pathname
      requests.push(route)
      if (route === '/sitemap.xml') return response(`<urlset><url><loc>${origin}/new-lesson</loc><lastmod>2026-11-30</lastmod></url></urlset>`)
      if (route === '/robots.txt') return response(`User-agent: *\nAllow: /\nSitemap: ${origin}/sitemap.xml\n`)
      return response(pageHtml(url))
    },
  })
  assert.equal(requests.filter((p) => p === '/sitemap.xml').length, 1)
  assert.ok(requests.includes('/new-lesson'))
  assert.ok(requests.includes('/'))
  assert.ok(result.sitemap.failures.some((item) => item.rule === 'SITEMAP-MISSING-URL' && item.evidence === origin + '/'))
})

test('runAudit surfaces a configured PageSpeed API failure', async () => {
  const result = await runAudit({
    baseUrl: 'https://nomiaqm.com',
    paths: [],
    manifest: [],
    pageSpeedApiKey: 'configured-for-test',
    fetchImpl: async (url) => url.toString().includes('googleapis.com')
      ? response('', 503, { 'content-type': 'application/json' })
      : response('', 404),
  })
  assert.equal(result.performance.status, 'error')
  assert.ok(result.failures.some((item) => item.rule === 'PERF-API'))
})

test('runAudit never writes a PageSpeed API key into an error report', async () => {
  const secret = 'SECRET-XYZ'
  const result = await runAudit({
    baseUrl: 'https://nomiaqm.com',
    paths: [],
    manifest: [],
    pageSpeedApiKey: secret,
    fetchImpl: async (url) => {
      if (url.toString().includes('googleapis.com')) {
        const error = new Error('aborted')
        error.name = 'AbortError'
        throw error
      }
      return response('', 404)
    },
  })
  assert.doesNotMatch(JSON.stringify(result), new RegExp(secret))
})

const pairLinks = alternate('zh-CN', '/features') + alternate('en', '/en/features')
const featurePage = (route, links) => pageHtml(origin + route, links)
  .replace('<html lang="zh-CN">', route.startsWith('/en/') ? '<html lang="en">' : '<html lang="zh-CN">')

async function auditFeatures(zh, en, options = {}) {
  const paths = ['/features', '/en/features']
  const sitemap = paths.map((route) => `<url><loc>${origin}${route}</loc><lastmod>2026-11-30</lastmod></url>`).join('')
  return runAudit({
    paths, manifest: paths.map((path) => ({ path, updatedAt: '2026-11-30' })),
    pageSpeedApiKey: '', lighthouse: false,
    fetchImpl: async (url) => {
      switch (new URL(url).pathname) {
        case '/sitemap.xml': return response(`<urlset>${sitemap}</urlset>`)
        case '/robots.txt': return response(`User-agent: *\nAllow: /\nSitemap: ${origin}/sitemap.xml\n`)
        case '/features': return response(featurePage('/features', zh))
        case '/en/features': return response(featurePage('/en/features', en))
        default: throw new Error('Unexpected URL')
      }
    },
    ...options,
  })
}

test('both localized pages must link to themselves and each other, with a consistent optional x-default', async () => {
  const defaultLink = alternate('x-default', '/features')
  for (const links of [pairLinks, pairLinks + defaultLink]) {
    const report = await auditFeatures(links, links)
    assert.deepEqual(report.failures, [])
    assert.equal(report.pages[0].checked, links === pairLinks ? 12 : 13)
  }
  for (const [enLinks, label] of [
    [alternate('en', '/en/features') + defaultLink, 'zh-cn'],
    [pairLinks.replace('/en/features"', '/en/models"') + defaultLink, 'en'],
    [pairLinks + alternate('en', '/en/models') + defaultLink, 'en'],
    [pairLinks, 'x-default'],
    [pairLinks + alternate('x-default', '/'), 'x-default'],
  ]) {
    const report = await auditFeatures(pairLinks + defaultLink, enLinks)
    assert.deepEqual(report.pages[0].failures, [])
    assert.equal(report.failures.length, 1)
    assert.equal(report.failures[0].rule, 'META-HREFLANG')
    assert.ok(report.failures[0].evidence.includes(`/en/features expects hreflang ${label} `))
  }
  const missingDefaults = await auditFeatures(pairLinks, pairLinks, {
    manifest: [{ path: '/features', defaultAlternate: true, updatedAt: '2026-11-30' }],
  })
  assert.deepEqual(missingDefaults.pages.map((page) => page.failures.map((item) => item.rule)), [['META-HREFLANG'], ['META-HREFLANG']])
})

test('Lighthouse is opt-in and averages the three categories across measured pages', async () => {
  const calls = []
  const lighthouseRunner = async (url) => {
    calls.push(url)
    return { categories: { seo: { score: 1 }, performance: { score: calls.length === 1 ? 0 : 0.5 }, accessibility: { score: 0.8 } } }
  }
  const disabled = await auditFeatures(pairLinks, pairLinks, { lighthouseRunner })
  assert.equal(disabled.lighthouse.status, 'disabled')
  assert.deepEqual(calls, [])
  const result = await auditFeatures(pairLinks, pairLinks, { lighthouse: true, lighthouseRunner })
  assert.deepEqual(calls, [origin + '/features', origin + '/en/features'])
  assert.equal(result.lighthouse.status, 'ok')
  assert.equal(result.lighthouse.measured, 2)
  assert.deepEqual(result.lighthouse.averageScores, { seo: 1, performance: 0.25, accessibility: 0.8 })
  assert.match(renderMarkdown(result), /performance 25\/100/)
})

test('Lighthouse runner errors and incomplete measurements stay out of scores and raw diagnostics stay out of reports', async () => {
  const secret = 'test-credential-value'
  for (const badRun of [
    () => { throw new Error(`runner stderr Authorization: Bearer ${secret}`) },
    () => ({ categories: { seo: { score: 0 }, performance: { score: null } }, diagnostics: secret }),
  ]) {
    const result = await auditFeatures(pairLinks, pairLinks, {
      lighthouse: true,
      lighthouseRunner: async (url) => url.endsWith('/en/features') ? badRun() : {
        categories: { seo: { score: 1 }, performance: { score: 0.5 }, accessibility: { score: 0.8 } },
      },
    })
    assert.equal(result.lighthouse.status, 'partial')
    assert.equal(result.lighthouse.measured, 1)
    assert.deepEqual(result.lighthouse.averageScores, { seo: 1, performance: 0.5, accessibility: 0.8 })
    assert.deepEqual(result.failures.map(({ rule, severity }) => [rule, severity]), [['LIGHTHOUSE', 'warning']])
    assert.doesNotMatch(JSON.stringify(result) + renderMarkdown(result), new RegExp(secret))
  }
})

test('403 keeps the status and diagnostic headers and never retries with Lighthouse', async () => {
  const requests = []
  const result = await runAudit({
    paths: ['/features'], manifest: [], pageSpeedApiKey: '', lighthouse: true,
    lighthouseRunner: () => assert.fail('blocked URL reached Lighthouse'),
    fetchImpl: async (url, init) => {
      requests.push([url, init.headers['user-agent']])
      return response('private challenge body', 403, {
        server: 'cloudflare', 'cf-mitigated': 'challenge', 'content-type': 'text/html', 'set-cookie': 'private cookie',
      })
    },
  })
  assert.deepEqual(requests, ['/features', '/sitemap.xml', '/robots.txt'].map((route) => [origin + route, 'Nomi-SEO-Observatory/1.0']))
  assert.equal(result.summary.networkFailures, 3)
  assert.match(result.failures[0].evidence, /HTTP 403.*server: cloudflare.*cf-mitigated: challenge/)
  assert.equal(result.lighthouse.status, 'no_pages')
  assert.doesNotMatch(JSON.stringify(result), /private/)
})

function buildStaticAuditFixture(extraRedirect = '') {
  const dir = makeTempDir('nomi-seo-audit-')
  fs.mkdirSync(path.join(dir, 'en'), { recursive: true })
  fs.writeFileSync(path.join(dir, 'features.html'), pageHtml(`${origin}/features`, alternate('zh-CN', '/features') + alternate('en', '/en/features')))
  fs.writeFileSync(path.join(dir, 'en', 'features.html'), pageHtml(`${origin}/en/features`, alternate('zh-CN', '/features') + alternate('en', '/en/features')))
  fs.writeFileSync(path.join(dir, 'sitemap.xml'), `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>${origin}/features</loc><lastmod>2026-12-10</lastmod></url><url><loc>${origin}/en/features</loc><lastmod>2026-12-10</lastmod></url></urlset>`)
  fs.writeFileSync(path.join(dir, 'robots.txt'), `User-agent: *\nAllow: /\nSitemap: ${origin}/sitemap.xml\n`)
  fs.writeFileSync(path.join(dir, '_redirects'), `# redirect test\n/old-features /features 301\n${extraRedirect}`)
  return dir
}

test('parseRedirects ignores comments and blanks and defaults status to 302 like Cloudflare', () => {
  assert.deepEqual(
    parseRedirects('# comment\n\n/old /new\n/legacy /features 302 # inline\n'),
    [
      { from: '/old', to: '/new', status: 302 },
      { from: '/legacy', to: '/features', status: 302 },
    ],
  )
})

test('runAudit audits a built static directory with local server and _redirects rules', async () => {
  const dir = buildStaticAuditFixture()
  try {
    const result = await runAudit({
      dir,
      baseUrl: origin,
      paths: ['/features', '/en/features'],
      manifest: [
        { path: '/features', updatedAt: '2026-12-10', defaultAlternate: false },
        { path: '/en/features', updatedAt: '2026-12-10', defaultAlternate: false },
      ],
      pageSpeedApiKey: '',
      lighthouse: false,
    })
    assert.equal(result.auditSource, 'local-dir')
    assert.equal(result.summary.failures, 0)
    assert.equal(result.redirects.checked, 1)
    assert.equal(result.redirects.failures.length, 0)
  } finally {
    cleanupTestTemp(dir)
  }
})

test('runAudit detects broken _redirects target inside local static directory', async () => {
  const dir = buildStaticAuditFixture('/broken-alias /does-not-exist 301\n')
  try {
    const result = await runAudit({
      dir,
      baseUrl: origin,
      paths: ['/features', '/en/features'],
      manifest: [
        { path: '/features', updatedAt: '2026-12-10', defaultAlternate: false },
        { path: '/en/features', updatedAt: '2026-12-10', defaultAlternate: false },
      ],
      pageSpeedApiKey: '',
      lighthouse: false,
    })
    assert.ok(result.failures.some((item) => item.rule === 'REDIRECT-TARGET' && item.evidence.includes('/does-not-exist')))
  } finally {
    cleanupTestTemp(dir)
  }
})

test('runAudit falls back cleanly to local static directory when live origin returns HTTP 403', async () => {
  const dir = buildStaticAuditFixture()
  try {
    const result = await runAudit({
      baseUrl: origin,
      fallbackDir: dir,
      paths: ['/features', '/en/features'],
      manifest: [
        { path: '/features', updatedAt: '2026-12-10', defaultAlternate: false },
        { path: '/en/features', updatedAt: '2026-12-10', defaultAlternate: false },
      ],
      pageSpeedApiKey: '',
      lighthouse: false,
      fetchImpl: async () => response('challenge', 403, { server: 'cloudflare', 'cf-mitigated': 'challenge', 'content-type': 'text/html' }),
    })
    assert.equal(result.auditSource, 'local-fallback')
    assert.match(result.liveFallbackReason, /HTTP 403/)
    assert.equal(result.summary.failures, 0)
    assert.match(renderMarkdown(result), /Audit source: local-fallback/)
  } finally {
    cleanupTestTemp(dir)
  }
})
