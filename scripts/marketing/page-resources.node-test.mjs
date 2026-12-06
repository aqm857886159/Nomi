import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'
import { renderFeatures } from './features.mjs'
import { renderHomepage, renderQuickstart } from './template.mjs'
import { contentByLocale } from './content.mjs'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const runtimeFacts = {
  version: '0.24.1',
  siteUrl: 'https://nomiaqm.com',
  repositoryUrl: 'https://github.com/aqm857886159/Nomi',
  discussionUrl: 'https://github.com/aqm857886159/Nomi/discussions',
  issuesUrl: 'https://github.com/aqm857886159/Nomi/issues',
  licenseUrl: 'https://github.com/aqm857886159/Nomi/blob/main/LICENSE',
  bilibiliUrl: 'https://space.bilibili.com/',
  businessUrl: 'https://github.com/aqm857886159/Nomi',
  film: '/assets/video/nomi-0.22-film.mp4',
  groupQr: '/assets/group-wechat-2026-12-03.jpg',
  authorQr: '/assets/qingyang-wechat.jpg',
}

/** 官网页面资源加载矩阵清单（语言 × 页面 × 是否首页）。 */
const PAGE_MATRIX = [
  { locale: 'zh-CN', file: 'marketing/index.html', isHome: true, render: () => renderHomepage('zh-CN', runtimeFacts) },
  { locale: 'en', file: 'marketing/en/index.html', isHome: true, render: () => renderHomepage('en', runtimeFacts) },
  { locale: 'zh-CN', file: 'marketing/features.html', isHome: false, render: () => renderFeatures('zh-CN', runtimeFacts) },
  { locale: 'en', file: 'marketing/en/features.html', isHome: false, render: () => renderFeatures('en', runtimeFacts) },
  { locale: 'zh-CN', file: 'marketing/quickstart.html', isHome: false, render: () => renderQuickstart('zh-CN', runtimeFacts) },
  { locale: 'en', file: 'marketing/en/quickstart.html', isHome: false, render: () => renderQuickstart('en', runtimeFacts) },
]

test('class census: every locale/page in the marketing resource matrix enforces non-blocking home fonts, webp stills, and intrinsic sizes', () => {
  for (const row of PAGE_MATRIX) {
    assert.ok(contentByLocale[row.locale], `locale ${row.locale} registered in catalog`)
    const html = fs.readFileSync(path.join(repoRoot, row.file), 'utf8')
    const rendered = row.render()
    assert.equal(rendered.includes('media="print" onload="this.media=\'all\'"'), row.isHome, `${row.file}: home-only async fonts`)

    const fontLinks = html.match(/<link rel="stylesheet" href="https:\/\/fonts\.googleapis\.com\/css2[^"]+"[^>]*>/g) ?? []
    if (row.isHome) {
      assert.equal(fontLinks.length, 2, `${row.file}: async link + noscript fallback`)
      assert.match(fontLinks[0], /media="print" onload="this\.media='all'"/)
      assert.match(html, /<noscript><link rel="stylesheet" href="https:\/\/fonts\.googleapis\.com\/css2[^"]+" \/><\/noscript>/)
    } else {
      assert.equal(fontLinks.length, 1, `${row.file}: non-home sync stylesheet`)
    }

    assert.equal(/(?:src|poster)="\/assets\/promo-0\.22\/still-[^"]+\.jpg"/.test(html), false, `${row.file}: no rendered JPEG stills`)
    for (const [, stillPath] of html.matchAll(/\/assets\/promo-0\.22\/(still-[^"']+\.webp)/g)) {
      assert.ok(fs.existsSync(path.join(repoRoot, 'marketing/assets/promo-0.22', stillPath)), `${row.file}: missing ${stillPath}`)
    }

    for (const [imgTag] of html.matchAll(/<img\b[^>]*>/g)) {
      assert.match(imgTag, /\bwidth="\d+"/, `${row.file}: <img> missing width: ${imgTag}`)
      assert.match(imgTag, /\bheight="\d+"/, `${row.file}: <img> missing height: ${imgTag}`)
      if (imgTag.includes('wechat')) {
        assert.match(imgTag, /\bloading="lazy"/, `${row.file}: QR <img> should lazy-load: ${imgTag}`)
        assert.match(imgTag, /\bdecoding="async"/, `${row.file}: QR <img> should decode async: ${imgTag}`)
      } else if (imgTag.includes('/assets/promo-0.22/still-')) {
        assert.match(imgTag, /\bloading="(?:lazy|eager)"/, `${row.file}: still <img> should declare loading: ${imgTag}`)
        assert.match(imgTag, /\bdecoding="async"/, `${row.file}: still <img> should decode async: ${imgTag}`)
      }
    }
  }
})
