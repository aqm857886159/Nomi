import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import test from 'node:test'
import { pathToFileURL } from 'node:url'
import { cleanupTestTemp, makeTempDir } from '../../scripts/_test-temp.mjs'
import { shared } from '../../scripts/marketing/content.mjs'
import { loadSiteData } from '../../scripts/marketing/library/data.mjs'
import { derivePageDates, nextPageDates, parseGitDateLog, prepareSiteHistory, readGitSourceDates } from '../../scripts/marketing/page-dates.mjs'
import { computeSitemapEntries, ownContentOf, siteOutputPlan, sitemapEntriesFor } from '../../scripts/marketing/pages.mjs'
import { renderSitemap } from '../../scripts/build-marketing-sitemap.mjs'

// 地址覆盖全部页面。只有动态页接收运行时版本；教程由 Astro 独立构建，其真实标题、正文和站点地图在 check:site 中核对。
const plan = siteOutputPlan(loadSiteData())
const entries = sitemapEntriesFor(plan, () => '2026-01-01')
const render = (facts) => plan.filter((page) => !page.prebuilt)
  .map(({ render: renderPage, ...item }) => ({ ...item, contents: renderPage(facts) }))
// 只验证路由、日期或 XML 时不渲染页面。两个需要正文的测试共用同一份真实页面。
let baseline
function renderedSite() {
  if (!baseline) {
    const outputs = render(shared)
    baseline = { outputs, first: computeSitemapEntries({ outputs, today: '2026-01-01' }) }
  }
  return baseline
}

test('renderSitemap is a pure, deterministic, XML-safe template over given entries', () => {
  const entries = [
    { path: '/', updatedAt: '2026-01-01', changefreq: 'weekly', priority: '1.0' },
    { path: '/prompts/collections/a-b', updatedAt: '2026-01-02', changefreq: 'monthly', priority: '0.6' },
  ]
  const xml = renderSitemap('https://nomiaqm.com', entries)
  assert.equal(xml, renderSitemap('https://nomiaqm.com', entries), 'same input renders the same output')
  assert.equal((xml.match(/<url>/g) || []).length, entries.length)
  assert.match(xml, /<loc>https:\/\/nomiaqm\.com\/<\/loc>/)
  assert.match(xml, /<loc>https:\/\/nomiaqm\.com\/prompts\/collections\/a-b<\/loc>/)
  for (const entry of entries) assert.ok(xml.includes(`<lastmod>${entry.updatedAt}</lastmod>`))
  assert.doesNotMatch(xml, /&(?!(amp|lt|gt|quot|apos);)/)
})

test('renderSitemap writes hreflang alternates that mirror the page head (zh, en, x-default -> zh)', () => {
  const entries = [{
    path: '/models',
    updatedAt: '2026-01-01',
    changefreq: 'weekly',
    priority: '0.8',
    alternates: [
      { lang: 'zh-CN', path: '/models' },
      { lang: 'en', path: '/en/models' },
      { lang: 'x-default', path: '/models' },
    ],
  }]
  const xml = renderSitemap('https://nomiaqm.com', entries)
  assert.match(xml, /xmlns:xhtml="http:\/\/www\.w3\.org\/1999\/xhtml"/)
  assert.match(xml, /<xhtml:link rel="alternate" hreflang="zh-CN" href="https:\/\/nomiaqm\.com\/models" \/>/)
  assert.match(xml, /<xhtml:link rel="alternate" hreflang="en" href="https:\/\/nomiaqm\.com\/en\/models" \/>/)
  assert.match(xml, /<xhtml:link rel="alternate" hreflang="x-default" href="https:\/\/nomiaqm\.com\/models" \/>/)
})

test('every real entry lists all published language versions and x-default pointing at the Chinese page', () => {
  const paths = new Set(entries.map((entry) => entry.path))
  for (const entry of entries) {
    const zh = entry.path.replace(/^\/(?:en|ja)\//, '/')
    const expected = { 'zh-CN': zh, en: '/en' + zh, 'x-default': zh }
    if (paths.has('/ja' + zh)) expected.ja = '/ja' + zh
    const byLang = Object.fromEntries(entry.alternates.map(({ lang, path: alternatePath }) => [lang, alternatePath]))
    assert.equal(entry.alternates.length, Object.keys(expected).length, entry.path)
    assert.deepEqual(byLang, expected, entry.path)
    for (const target of Object.values(expected)) assert.ok(paths.has(target), `${entry.path} → ${target}`)
  }
})

test('a release (version bump) alone moves no lastmod except the page that shows the version', () => {
  const { first } = renderedSite()
  const bumped = computeSitemapEntries({ outputs: render({ ...shared, version: '99.0.0' }), previousDates: first.dates, today: '2026-06-01' })
  const moved = Object.keys(bumped.dates).filter((route) => bumped.dates[route].date !== first.dates[route].date).sort()
  // 快速上手页上有读者看得见的「最新版本」文字，它的内容确实变了；其余每页只是共用部分的版本号变了，不算它自己的内容。
  assert.deepEqual(moved, ['/en/quickstart', '/ja/quickstart', '/quickstart'])
})

test('restyling the site or its shared header and footer moves no lastmod; the page text, title or description does', () => {
  const page = ({ css = 'a{}', nav = '功能', title = '模型', description = '全部模型', body = '<h1>模型</h1>' } = {}) =>
    `<html><head><title>${title}</title><meta name="description" content="${description}"><style>${css}</style></head><body><header>${nav}</header><main id="main">${body}</main><footer>${nav}</footer></body></html>`
  const same = ownContentOf(page())
  for (const shared of [{ css: 'a{} td{max-width:36em}' }, { nav: '功能 价格' }]) assert.equal(ownContentOf(page(shared)), same)
  for (const own of [{ title: '模型库' }, { description: '五十个模型' }, { body: '<h1>模型库</h1>' }]) assert.notEqual(ownContentOf(page(own)), same)
  assert.throws(() => ownContentOf('<title>x</title>'), /没有 <main>/)
})

test('a real content change moves exactly that page lastmod to today', () => {
  const { first, outputs } = renderedSite()
  const tampered = { ...first.dates, '/models': { hash: 'stale-hash', date: '2026-01-01' } }
  const second = computeSitemapEntries({ outputs, previousDates: tampered, today: '2026-06-01' })
  assert.equal(second.dates['/models'].date, '2026-06-01')
  assert.equal(second.dates['/models'].hash, first.dates['/models'].hash)
  assert.equal(second.dates['/prompts'].date, '2026-01-01', 'untouched pages keep their date')
})

test('computed entries cover the real site once each, with clean routes and no retired pages', () => {
  const paths = entries.map((entry) => entry.path)
  assert.equal(new Set(paths).size, paths.length, 'every route appears exactly once')
  for (const expected of ['/', '/en/', '/quickstart', '/en/quickstart', '/features', '/en/features', '/models', '/en/models']) {
    assert.ok(paths.includes(expected), `sitemap includes ${expected}`)
  }
  assert.ok(!paths.includes('/handbook') && !paths.includes('/handbook.html'), 'the retired handbook is not in the sitemap')
  for (const entry of entries) {
    assert.doesNotMatch(entry.path, /\.html$/, `${entry.path} is a clean route`)
    assert.match(entry.updatedAt, /^\d{4}-\d{2}-\d{2}$/, `${entry.path} has a real lastmod date`)
  }
})

test('sitemap renderer over the real entries is deterministic and XML-safe', () => {
  const xml = renderSitemap('https://nomiaqm.com', entries)
  assert.equal((xml.match(/<url>/g) || []).length, entries.length)
  assert.match(xml, /<loc>https:\/\/nomiaqm\.com\/quickstart<\/loc>/)
  assert.doesNotMatch(xml, /<loc>https:\/\/nomiaqm\.com\/(?:quickstart|handbook)\.html<\/loc>/)
  assert.match(xml, /<loc>https:\/\/nomiaqm\.com\/en\/quickstart<\/loc>/)
  assert.doesNotMatch(xml, /&(?!(amp|lt|gt|quot|apos);)/)
})

test('moving generated files out of git does not backdate a published page or move an unchanged page forward', () => {
  const previous = { '/docs': { hash: 'linux', date: '2026-12-27' }, '/watch': { hash: 'same', date: '2026-12-26' } }
  const dates = nextPageDates(previous, { '/docs': 'windows', '/watch': 'same', '/new': 'fresh' }, {
    '/docs': '2026-12-06', '/watch': '2026-12-28', '/new': '2026-12-28',
  })
  assert.equal(dates['/docs'].date, '2026-12-27')
  assert.equal(dates['/watch'].date, '2026-12-26')
  assert.equal(dates['/new'].date, '2026-12-28')
})

test('derivePageDates uses git history in full clones and falls back deterministically in shallow clones', () => {
  const log = '\x002026-12-20\nscripts/marketing/faq-page.mjs\n\x002026-12-10\nmarketing/content/models/kling-3-0.zh-CN.md\nscripts/marketing/faq-page.mjs\n'
  const pathDates = parseGitDateLog(log)
  assert.equal(pathDates.get('scripts/marketing/faq-page.mjs'), '2026-12-20', 'first seen commit wins (newest)')
  assert.equal(pathDates.get('marketing/content/models'), '2026-12-10', 'directory prefix inherits newest child commit')

  const fullDates = derivePageDates({
    routes: ['/faq', '/models/kling-3-0'],
    fallbackDate: '2026-12-27',
    gitInfo: { shallow: false, headDate: '2026-12-25', pathDates },
  })
  assert.equal(fullDates['/faq'], '2026-12-20')
  assert.equal(fullDates['/models/kling-3-0'], '2026-12-10')

  const shallowA = derivePageDates({
    routes: ['/', '/pricing', '/models/kling-3-0', '/alternatives/libtv'],
    fallbackDate: '2026-12-27',
    gitInfo: { shallow: true, headDate: '2026-12-25', pathDates: new Map() },
  })
  const shallowB = derivePageDates({
    routes: ['/', '/pricing', '/models/kling-3-0', '/alternatives/libtv'],
    fallbackDate: '2099-01-01',
    gitInfo: { shallow: true, headDate: '2026-12-25', pathDates: new Map() },
  })
  assert.deepEqual(shallowA, shallowB, 'shallow clone dates depend only on committed source dates + HEAD commit date, never wall clock')
  assert.equal(shallowA['/'], '2026-12-25')
  assert.match(shallowA['/models/kling-3-0'], /^\d{4}-\d{2}-\d{2}$/)
})

test('a Workers shallow checkout retains published dates and advances only the edited page', (t) => {
  const tmp = makeTempDir('site-publication-history-')
  t.after(() => cleanupTestTemp(tmp))
  const origin = path.join(tmp, 'published')
  const clone = path.join(tmp, 'worker')
  fs.mkdirSync(origin)
  const git = (cwd, args, env = {}) => execFileSync('git', ['-c', 'user.name=Site Test', '-c', 'user.email=site@example.org',
    '-c', 'commit.gpgsign=false', ...args], { cwd, env: { ...process.env, ...env }, encoding: 'utf8', stdio: 'pipe' }).trim()
  const publish = (day) => {
    const stamp = day + 'T12:00:00Z'
    git(origin, ['add', '.'])
    git(origin, ['commit', '-qm', day], { GIT_AUTHOR_DATE: stamp, GIT_COMMITTER_DATE: stamp })
  }
  git(origin, ['init', '-q'])
  git(origin, ['config', 'uploadpack.allowFilter', 'true'])
  fs.writeFileSync(path.join(origin, 'old.md'), 'outside the requested history')
  publish('2026-12-20')
  const legacy = path.join(origin, 'marketing/data/page-dates.json')
  const article = path.join(origin, 'scripts/marketing/faq-page.mjs')
  fs.mkdirSync(path.dirname(legacy), { recursive: true })
  fs.mkdirSync(path.dirname(article), { recursive: true })
  const published = { '/pricing': { hash: 'pricing', date: '2027-01-02' }, '/faq': { hash: 'first', date: '2027-01-03' } }
  fs.writeFileSync(legacy, JSON.stringify(published))
  fs.writeFileSync(article, 'first')
  publish('2027-01-03')
  fs.unlinkSync(legacy)
  publish('2027-01-04')
  fs.writeFileSync(article, 'second')
  publish('2027-01-05')
  fs.writeFileSync(path.join(origin, 'unrelated.md'), 'unrelated')
  publish('2027-01-06')
  git(origin, ['clone', '-q', '--no-tags', '--depth=1', pathToFileURL(origin).href, clone])
  const head = git(clone, ['rev-parse', 'HEAD'])
  prepareSiteHistory(clone, {})
  assert.equal(git(clone, ['rev-list', '--count', 'HEAD']), '1', 'a normal preview stays offline')
  const env = { WORKERS_CI: '1' }
  prepareSiteHistory(clone, env)
  const gitInfo = readGitSourceDates(clone)
  assert.equal(gitInfo.shallow, true, 'does not pull the entire repository history')
  assert.deepEqual(gitInfo.previousDates, published)
  const derived = derivePageDates({ repoRoot: clone, routes: ['/pricing', '/faq'], gitInfo })
  const dates = nextPageDates(gitInfo.previousDates, { '/pricing': 'pricing', '/faq': 'second' }, derived)
  assert.equal(dates['/pricing'].date, '2027-01-02')
  assert.equal(dates['/faq'].date, '2027-01-05')
  assert.equal(git(clone, ['rev-parse', 'HEAD']), head)
  assert.equal(git(clone, ['status', '--porcelain']), '')
  assert.equal(git(clone, ['tag', '--list']), '')
  git(clone, ['remote', 'remove', 'origin'])
  prepareSiteHistory(clone, env)
  const missing = path.join(tmp, 'missing')
  git(origin, ['clone', '-q', '--no-tags', '--depth=1', pathToFileURL(origin).href, missing])
  git(missing, ['remote', 'remove', 'origin'])
  assert.throws(() => prepareSiteHistory(missing, env), /部署缺少官网迁移前的页面日期/)
})
