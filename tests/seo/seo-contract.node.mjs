import assert from 'node:assert/strict'
import fs from 'node:fs'
import { registerHooks } from 'node:module'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath, URL } from 'node:url'
import { renderRobotsTxt, renderSitemap } from '../../scripts/build-marketing-sitemap.mjs'
import { shared } from '../../scripts/marketing/content.mjs'
import { loadSiteData } from '../../scripts/marketing/library/data.mjs'
import { siteOutputPlan, sitemapEntriesFor } from '../../scripts/marketing/pages.mjs'
import { renderHomepage, renderQuickstart } from '../../scripts/marketing/template.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8')
const siteData = loadSiteData()
const version = siteData.releasedVersion
const canonicalCommunityUrl = shared.discussionUrl

// 手册页 2026-09-28 退役（301 到 /quickstart，见 marketing/_redirects），这份合同只再看还在的核心上手页。
const pages = [
  ['marketing/index.html', 'https://nomiaqm.com/', () => renderHomepage('zh-CN', shared)],
  ['marketing/en/index.html', 'https://nomiaqm.com/en/', () => renderHomepage('en', shared)],
  ['marketing/quickstart.html', 'https://nomiaqm.com/quickstart', () => renderQuickstart('zh-CN', shared)],
  ['marketing/en/quickstart.html', 'https://nomiaqm.com/en/quickstart', () => renderQuickstart('en', shared)],
]
// 这里只核地址与 SEO 契约；清单由源码展开，真实落盘文件由 check:site 在构建后读取。
const entries = sitemapEntriesFor(siteOutputPlan(siteData), () => '2026-09-28')
const sitemap = renderSitemap(shared.siteUrl, entries)

test('public community links resolve to a real GitHub surface', () => {
  const source = [
    read('scripts/marketing/content.mjs'),
    read('README.md'),
    read('README.zh-CN.md'),
    read('.github/ISSUE_TEMPLATE/config.yml'),
    read('docs/guide/model-connection-en.md'),
  ].join('\n')
  assert.ok(source.includes(canonicalCommunityUrl))
  for (const [file, , renderPage] of pages.slice(0, 2)) {
    assert.ok(renderPage().includes(canonicalCommunityUrl), file)
  }
})

test('every indexed public page exposes a complete share and identity contract', () => {
  for (const [file, canonical, renderPage] of pages) {
    const html = renderPage()
    assert.match(html, /<meta name="description" content="[^"]+" \/>/, file)
    assert.ok(html.includes(`<link rel="canonical" href="${canonical}"`), file)
    assert.match(html, /<meta property="og:image:alt" content="[^"]+" \/>/, file)
    assert.match(html, /<meta name="twitter:card" content="summary_large_image" \/>/, file)
    assert.match(html, /<meta name="twitter:title" content="[^"]+" \/>/, file)
    assert.match(html, /<meta name="twitter:image:alt" content="[^"]+" \/>/, file)
    assert.match(html, /<script type="application\/ld\+json">[\s\S]+<\/script>/, file)
    assert.match(html, /"@type":"WebPage"/, file)
    assert.match(html, /"@type":"SoftwareApplication"/, file)
    assert.match(html, /"@id":"https:\/\/nomiaqm\.com\/#application"/, file)
    assert.match(html, new RegExp(`"softwareVersion":"${version.replaceAll('.', '\\.')}"`), file)
  }
})

test('sitemap contains only canonical public routes and current update dates', () => {
  for (const [, canonical] of pages) assert.match(sitemap, new RegExp(`<loc>${canonical.replaceAll('.', '\\.')}</loc>`))
  assert.doesNotMatch(sitemap, /discussions/)
  assert.doesNotMatch(sitemap, /<loc>https:\/\/nomiaqm\.com\/handbook<\/loc>/, 'the retired handbook route is gone from the sitemap')
})

test('SEO Observatory public paths all resolve to real generated pages', () => {
  const config = JSON.parse(read('docs/seo/config.json'))
  const realPaths = new Set(entries.map((entry) => entry.path))
  assert.ok(config.publicPaths.length > 0, 'config.json lists at least one page to audit')
  for (const publicPath of config.publicPaths) assert.ok(realPaths.has(publicPath), `docs/seo/config.json publicPaths ${publicPath} is a real generated page`)
  assert.ok(!config.publicPaths.includes('/handbook'), 'the retired handbook is not in the audited path list')
})

test('the weekly SEO audit checks every page in the sitemap and needs no installed dependencies', async () => {
  assert.ok(entries.length > 100, 'generated sitemap lists the libraries, not just the four onboarding pages')
  // 周检不安装依赖。用 Node 实际解析入口和预览模块，侧效导入、跨行声明、再导出也要受检。
  if (!/pnpm install/.test(read('.github/workflows/seo-radar.yml'))) {
    const audit = new URL('../../scripts/seo/seo-audit.mjs', import.meta.url)
    const preview = new URL('./site-preview.mjs', audit)
    const guard = registerHooks({
      resolve(specifier, context, nextResolve) {
        const from = context.parentURL
        if (from === audit.href || from === preview.href) {
          const local = from === audit.href && ['../marketing/seo-limits.mjs', './site-preview.mjs'].includes(specifier)
          assert.ok(local || specifier.startsWith('node:'), `${path.basename(from)} may not import ${specifier} while the radar workflow installs nothing`)
        }
        return nextResolve(specifier, context)
      },
    })
    try { await import(audit.href) } finally { guard.deregister() }
    assert.doesNotMatch(read('scripts/marketing/seo-limits.mjs'), /^import /m, 'seo-limits.mjs stays dependency-free')
  }
})

test('public onboarding links use the final clean routes', () => {
  for (const [file, , renderPage] of pages) {
    const html = renderPage()
    assert.doesNotMatch(html, /(?:href|canonical|og:url)=?["'][^"']*\/(?:quickstart|handbook)\.html/, file)
  }
})

test('the retired handbook page and its generator are gone, and the redirect target is /quickstart', () => {
  assert.ok(!fs.existsSync(path.join(root, 'marketing/handbook.html')), 'marketing/handbook.html no longer ships')
  assert.ok(!fs.existsSync(path.join(root, 'scripts/build-handbook-html.mjs')), 'the handbook generator is deleted')
  const redirects = read('marketing/_redirects')
  assert.match(redirects, /^\/handbook\s+\/quickstart\s+301\s*$/m, '/handbook redirects to /quickstart')
  assert.match(redirects, /^\/handbook\.html\s+\/quickstart\s+301\s*$/m, '/handbook.html redirects to /quickstart')
})

test('robots.txt explicitly allows search and AI answer crawlers', async () => {
  const robots = renderRobotsTxt(shared.siteUrl)
  const requiredAgents = [
    'Googlebot',
    'Bingbot',
    'GPTBot',
    'OAI-SearchBot',
    'ChatGPT-User',
    'PerplexityBot',
    'ClaudeBot',
    'Google-Extended',
  ]
  for (const agent of requiredAgents) {
    assert.match(
      robots,
      new RegExp(`^User-agent:\\s*${agent.replaceAll('.', '\\.')}\\nAllow:\\s*/\\s*$`, 'm'),
      `marketing/robots.txt explicitly allows ${agent}`,
    )
  }
  assert.match(robots, /^User-agent:\s*\*\nAllow:\s*\/\s*$/m, 'marketing/robots.txt keeps wildcard Allow: /')
  assert.match(robots, /^Sitemap:\s*https:\/\/nomiaqm\.com\/sitemap\.xml\s*$/m, 'marketing/robots.txt points to canonical sitemap')
})
