import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'
import { renderFeatures } from './features.mjs'
import { renderHomepage, renderQuickstart } from './template.mjs'
import { contentByLocale, shared } from './content.mjs'
import { tagAttributes } from './html-scan.mjs'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const runtimeFacts = { ...shared, version: '0.24.1' }

/** 官网页面资源加载矩阵清单（语言 × 页面 × 是否首页）。 */
const PAGE_MATRIX = [
  { locale: 'zh-CN', file: 'marketing/index.html', isHome: true, render: () => renderHomepage('zh-CN', runtimeFacts) },
  { locale: 'en', file: 'marketing/en/index.html', isHome: true, render: () => renderHomepage('en', runtimeFacts) },
  { locale: 'zh-CN', file: 'marketing/features.html', isHome: false, render: () => renderFeatures('zh-CN', runtimeFacts) },
  { locale: 'en', file: 'marketing/en/features.html', isHome: false, render: () => renderFeatures('en', runtimeFacts) },
  { locale: 'zh-CN', file: 'marketing/quickstart.html', isHome: false, render: () => renderQuickstart('zh-CN', runtimeFacts) },
  { locale: 'en', file: 'marketing/en/quickstart.html', isHome: false, render: () => renderQuickstart('en', runtimeFacts) },
]

test('zh-CN and en home, features and quickstart pages load their intended fonts and media', () => {
  for (const row of PAGE_MATRIX) {
    assert.ok(contentByLocale[row.locale], `locale ${row.locale} registered in catalog`)
    const html = fs.readFileSync(path.join(repoRoot, row.file), 'utf8')
    const rendered = row.render()
    assert.equal(rendered.includes('media="print" onload="this.media=\'all\'"'), row.isHome, `${row.file}: home-only async fonts`)

    const fontLinks = html.match(/<link rel="stylesheet" href="https:\/\/fonts\.googleapis\.com\/css2[^"]+"[^>]*>/g) ?? []
    const imagePreloads = tagAttributes(html, 'link').filter((link) => link.rel === 'preload' && link.as === 'image')
    if (row.isHome) {
      const cover = `/assets/promo-0.22/cover-${row.locale === 'en' ? 'en' : 'zh'}-light.webp`
      const videos = tagAttributes(html, 'video')
      assert.equal(videos.find((video) => video.class === 'film-video')?.poster, cover, row.file)
      assert.deepEqual(imagePreloads.map((link) => link.href), [cover], row.file)
      assert.ok(fs.statSync(path.join(repoRoot, 'marketing', cover)).isFile())
      const segments = videos.filter((video) => video.class === 'segment')
      assert.equal(segments.length, 6, row.file)
      for (const segment of segments) {
        assert.equal(segment.preload, 'none')
        assert.equal(segment.loading, undefined)
      }
      for (const family of ['Fraunces', 'Inter', 'Noto Sans SC']) {
        const fallback = `"${family} Fallback"`
        const face = html.match(/@font-face\s*\{[^}]+\}/g)?.find((rule) => rule.includes(fallback))
        assert.ok(face?.includes('size-adjust:') && face.includes('ascent-override:') && face.includes('descent-override:'), fallback)
        assert.ok(html.includes(`"${family}", ${fallback}`), `${row.file}: ${fallback} in font stack`)
      }
      assert.equal(fontLinks.length, 2, `${row.file}: async link + noscript fallback`)
      assert.match(fontLinks[0], /media="print" onload="this\.media='all'"/)
      assert.match(html, /<noscript><link rel="stylesheet" href="https:\/\/fonts\.googleapis\.com\/css2[^"]+" \/><\/noscript>/)
    } else {
      assert.equal(imagePreloads.length, 0, row.file)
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
