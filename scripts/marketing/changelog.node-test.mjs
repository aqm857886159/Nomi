import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { cleanupTestTemp, makeTempDir } from '../_test-temp.mjs'
import { renderSitemap } from '../build-marketing-sitemap.mjs'
import { isReleasedForSite } from '../site/released-version.mjs'
import { loadReleaseEntries, parseReleaseNote, renderChangelogPage } from './changelog-page.mjs'
import { shared } from './content.mjs'
import { loadSiteData } from './library/data.mjs'
import { renderLlmsFullTxt, renderLlmsTxt } from './llms.mjs'
import { computeSitemapEntries, siteOutputPlan } from './pages.mjs'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const writtenVersions = fs.readdirSync(path.join(repoRoot, 'docs/release-notes'))
  .filter((name) => /^v\d+\.\d+\.\d+\.md$/.test(name))
  .map((name) => name.replace(/\.md$/, ''))
  .sort((a, b) => {
    const pa = a.slice(1).split('.').map(Number)
    const pb = b.slice(1).split('.').map(Number)
    for (let i = 0; i < 3; i += 1) {
      if (pa[i] !== pb[i]) return pb[i] - pa[i]
    }
    return 0
  })
const officialReleaseVersions = writtenVersions.filter((version) => isReleasedForSite(version, shared.version))
const latestVersion = officialReleaseVersions[0]
const runtimeFacts = shared

test('changelog loads official releases only, computes counts dynamically, and separates zh/en properly', () => {
  const entries = loadReleaseEntries()
  assert.ok(officialReleaseVersions.length >= 37)
  assert.equal(entries.length, officialReleaseVersions.length)
  assert.equal(entries[0].version, latestVersion)
  assert.equal(entries[0].latest, true)
  assert.ok(entries.every((e) => !e.version.includes('rule-health')))
  assert.ok(entries.every((e) => /^v\d+\.\d+\.\d+$/.test(e.version)))

  const zhHtml = renderChangelogPage('zh-CN', runtimeFacts, { entries })
  assert.ok(zhHtml.includes('<nav class="crumbs"'), 'zh changelog keeps breadcrumbs')
  assert.ok(!zhHtml.includes('class="eyebrow"'), 'zh changelog omits duplicate eyebrow')
  assert.ok(!zhHtml.includes(`共 ${entries.length} 个版本`), 'zh changelog omits redundant total count line')
  assert.ok(zhHtml.includes('最新'))
  assert.ok(zhHtml.includes(`更早 ${entries.length - 8} 个版本`))
  assert.ok(zhHtml.includes(`/blob/main/docs/release-notes/${latestVersion}.md`))
  assert.ok(zhHtml.includes(`/releases/tag/${latestVersion}`))
  assert.ok(!zhHtml.includes('按主题看'), 'topic filter is dropped per coordinator decision')
  const zhFooter = /<footer class="footer"[\s\S]*?<\/footer>/.exec(zhHtml)?.[0] ?? ''
  assert.ok(zhFooter.includes('href="/changelog"'), 'zh footer links to /changelog')
  assert.ok(!zhFooter.includes('更新说明') && !zhFooter.includes('Nomi/releases"'), 'zh footer has single home for changelog')

  const enEntriesWithEnglish = entries.filter((e) => e.hasEnglish)
  const enHtml = renderChangelogPage('en', runtimeFacts, { entries })
  assert.ok(enHtml.includes('<nav class="crumbs"'), 'en changelog keeps breadcrumbs')
  assert.ok(!enHtml.includes('class="eyebrow"'), 'en changelog omits duplicate eyebrow')
  assert.ok(!enHtml.includes(`${entries.length} releases`), 'en changelog omits redundant total count line')
  assert.ok(enHtml.includes('Latest'))
  assert.ok(enHtml.includes(`${entries.length - enEntriesWithEnglish.length} earlier releases`))
  assert.ok(enHtml.includes('Chinese notes only'))
  assert.equal((enHtml.match(/class="block cl-release"/g) || []).length, enEntriesWithEnglish.length)
  const enArchive = /<ol class="cl-archive">[\s\S]*?<\/ol>/.exec(enHtml)?.[0] ?? ''
  assert.equal((enArchive.match(/<li /g) || []).length, entries.length - enEntriesWithEnglish.length)
  const enFooter = /<footer class="footer"[\s\S]*?<\/footer>/.exec(enHtml)?.[0] ?? ''
  assert.ok(enFooter.includes('href="/en/changelog"'), 'en footer links to /en/changelog')
  assert.ok(!enFooter.includes('Release notes') && !enFooter.includes('Nomi/releases"'), 'en footer has single home for changelog')
})

// 2027-01-01：0.26 的说明先进了仓，更新日志就写上「v0.26.0 最新」，可那天能下载的还是 0.25.2。
test('说明写好了、正式版还没发的版本，官网哪一页都不提；正式版记录里一有它，更新日志自己把它排到最前', (t) => {
  const siteData = loadSiteData()
  const outputs = siteOutputPlan(siteData).filter(({ prebuilt }) => !prebuilt).map(({ render, ...page }) => ({ ...page, contents: render(shared) }))
  const { entries } = computeSitemapEntries({ outputs, today: '2027-01-01' })
  const site = [
    ...outputs.map(({ relativePath, contents }) => [relativePath, contents]),
    ['sitemap.xml', renderSitemap(shared.siteUrl, entries)], ['llms.txt', renderLlmsTxt(siteData, shared)], ['llms-full.txt', renderLlmsFullTxt(siteData, shared)],
  ]
  for (const page of ['marketing/index.html', 'marketing/en/index.html', 'marketing/ja/index.html', 'marketing/changelog.html', 'marketing/en/changelog.html']) assert.ok(site.some(([name]) => name === page), page)
  for (const version of writtenVersions.filter((item) => !officialReleaseVersions.includes(item))) {
    assert.deepEqual(site.filter(([, text]) => text.includes(version.slice(1))).map(([name]) => name), [], `${version} 还没发，官网先提了`)
  }

  const notesDir = makeTempDir('changelog-notes-')
  t.after(() => cleanupTestTemp(notesDir))
  for (const version of ['v1.0.0', 'v1.1.0']) fs.writeFileSync(path.join(notesDir, `${version}.md`), `# Nomi ${version}\n\n- **改动**：测试。\n`)
  const listed = (releasedVersion) => loadReleaseEntries({ notesDir, tagDates: new Map(), releasedVersion }).map(({ version, latest }) => [version, latest])
  assert.deepEqual(listed('1.0.0'), [['v1.0.0', true]])
  assert.deepEqual(listed('1.1.0'), [['v1.1.0', true], ['v1.0.0', false]])
})

test('changelog renders and counts localized improvements without stringifying groups or leaving blank badge rows', () => {
  const card = (heading) => ({ title: 'Changes', points: [], improvements: [
    { heading, items: ['A < B', 'C & D'] }, { heading: 'More', items: ['<img>'] },
  ] })
  const latest = { version: 'v3.0.0', anchorId: 'new', latest: true, hasEnglish: true, zh: card('剪辑 & 字幕'), en: card('Edit & caption') }
  const flat = { title: 'Legacy', points: [], improvements: ['A & B'] }
  const entries = [latest, { version: 'v2.0.0', anchorId: 'old', hasEnglish: true, zh: flat, en: flat }]
  for (const [locale, heading, total] of [['zh-CN', '剪辑 &amp; 字幕', '另外 3 处改进'], ['en', 'Edit &amp; caption', '3 more improvements']]) {
    const html = renderChangelogPage(locale, runtimeFacts, { entries })
    const [current, older] = html.match(/<article class="block cl-release"[\s\S]*?<\/article>/g)
    assert.doesNotMatch(current, /\[object Object\]/)
    assert.ok(current.includes(`<summary>${total}</summary>`))
    assert.ok(current.includes(`<strong>${heading}</strong>`))
    assert.ok(current.includes('<strong>More</strong>'))
    assert.deepEqual(current.match(/<li>.*?<\/li>/g), ['<li>A &lt; B</li>', '<li>C &amp; D</li>', '<li>&lt;img&gt;</li>'])
    assert.ok(older.includes('<li>A &amp; B</li>'))
    if (locale === 'en') assert.ok(older.includes('<summary>1 more improvement</summary>'))
    assert.doesNotMatch(older, /data-board="changelog\.latest-badge"|[ \t]+$/m)
  }
})

test('changelog omits date when neither body nor git tag has one (never fabricates)', () => {
  const parsed = parseReleaseNote('v9.9.9', '# Nomi v9.9.9 — Test release\n\n## 修复\n\n- **测试**：只测无日期情况。\n', '')
  assert.equal(parsed.date, '')
})

