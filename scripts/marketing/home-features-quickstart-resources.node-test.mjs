import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'
import { renderFeatures } from './features.mjs'
import { renderHomepage, renderQuickstart } from './template.mjs'
import { contentByLocale, homeShot, macFloorForElectron, shared } from './content.mjs'
import { h1TextOf, jsonLdBlocks, tagAttributes, visibleText } from './html-scan.mjs'
import { INDEXNOW_KEY, INDEXNOW_KEY_FILE, indexNowPayload } from './indexnow.mjs'
import { libraryPaths, loadSiteData, publicModels } from './library/data.mjs'
import { localizedPath } from './routes.mjs'
import { renderLlmsTxt } from './llms.mjs'
import { renderSiteOutputs } from './pages.mjs'
import { lessons } from './watch-lessons.mjs'
import { serifSubset } from './shell.mjs'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const runtimeFacts = { ...shared, version: '0.24.1' }

test('download requirements change at Electron 44 and unknown majors require a fresh review', () => {
  for (const [version, expected] of [['38.0.0', 12], ['43.8.3', 12], ['44.0.0', 13], ['45.8.1', 13], ['46.0.0', 13]]) {
    assert.equal(macFloorForElectron(version), expected)
  }
  for (const version of ['37.0.0', '47.0.0', '^45.0.0', undefined]) {
    assert.throws(() => macFloorForElectron(version), /Electron/)
  }
})

/** 官网页面资源加载矩阵清单（语言 × 页面 × 是否首页）。 */
const PAGE_MATRIX = [
  { locale: 'zh-CN', file: 'marketing/index.html', isHome: true, render: () => renderHomepage('zh-CN', runtimeFacts) },
  { locale: 'en', file: 'marketing/en/index.html', isHome: true, render: () => renderHomepage('en', runtimeFacts) },
  { locale: 'zh-CN', file: 'marketing/features.html', isHome: false, render: () => renderFeatures('zh-CN', runtimeFacts) },
  { locale: 'en', file: 'marketing/en/features.html', isHome: false, render: () => renderFeatures('en', runtimeFacts) },
  { locale: 'zh-CN', file: 'marketing/quickstart.html', isHome: false, render: () => renderQuickstart('zh-CN', runtimeFacts) },
  { locale: 'en', file: 'marketing/en/quickstart.html', isHome: false, render: () => renderQuickstart('en', runtimeFacts) },
]

const fontStylesheets = (html) => tagAttributes(html.replace(/<noscript>[\s\S]*?<\/noscript>/g, ''), 'link')
  .filter((link) => link.rel === 'stylesheet' && link.href.startsWith('https://fonts.googleapis.com/css2'))

// 2026-12-07 A 稿（D-1207-site-style-a）：每页两条字体请求（衬线标题字 text= 子集 + 正文字），都不挡首屏；
// 首页首屏最大的图是宣传片位的海报，<head> 预加载的就是它。
test('zh-CN and en home, features and quickstart pages load their intended fonts and media', () => {
  for (const row of PAGE_MATRIX) {
    assert.ok(contentByLocale[row.locale], `locale ${row.locale} registered in catalog`)
    const html = fs.readFileSync(path.join(repoRoot, row.file), 'utf8')
    assert.equal(row.render().includes('media="print" onload="this.media=\'all\'"'), true, `${row.file}: the renderer emits async fonts`)

    const fonts = fontStylesheets(html)
    assert.equal(fonts.length, 2, `${row.file}: serif subset + UI fonts`)
    for (const font of fonts) {
      assert.equal(font.media, 'print', `${row.file}: ${font.href} does not block first paint`)
      assert.match(font.onload ?? '', /this\.media='all'/)
      assert.ok(html.includes(`<noscript><link rel="stylesheet" href="${font.href.replaceAll('&', '&amp;')}" /></noscript>`), `${row.file}: no-JS twin for ${font.href}`)
      assert.match(font.href, /display=swap/)
    }
    const subset = new URL(fonts.find((font) => font.href.includes('Noto+Serif+SC')).href).searchParams.get('text')
    assert.ok(subset.length > 0)
    for (const char of serifSubset(html)) assert.ok(subset.includes(char), `${row.file}: serif subset misses 「${char}」`)
    for (const family of ['Noto Serif SC', 'Inter']) {
      const fallback = `"${family} Fallback"`
      const face = html.match(/@font-face\s*\{[^}]+\}/g)?.find((rule) => rule.includes(fallback))
      assert.ok(face?.includes('size-adjust:'), `${row.file}: ${fallback} has metric overrides`)
      assert.ok(html.includes(`"${family}", ${fallback}`), `${row.file}: ${fallback} in font stack`)
    }

    const imagePreloads = tagAttributes(html, 'link').filter((link) => link.rel === 'preload' && link.as === 'image')
    if (row.isHome) {
      const poster = homeShot('poster', row.locale)
      assert.deepEqual(imagePreloads.map((link) => link.href), [poster.src], row.file)
      const posterImg = tagAttributes(html, 'img').find((img) => img.src === poster.src)
      assert.equal(posterImg?.fetchpriority, 'high', `${row.file}: the poster is the high-priority image`)
      assert.equal(posterImg?.loading, undefined, `${row.file}: the poster is not lazy`)
      assert.ok(fs.statSync(path.join(repoRoot, 'marketing', poster.src)).isFile())
      assert.equal(tagAttributes(html, 'video').filter((video) => video.class === 'segment').length, 0, `${row.file}: retired segments are gone`)
    } else {
      assert.equal(imagePreloads.length, 0, row.file)
    }

    assert.equal(/(?:src|poster)="\/assets\/promo-0\.22\/still-[^"]+\.jpg"/.test(html), false, `${row.file}: no rendered JPEG stills`)
    for (const [, stillPath] of html.matchAll(/\/assets\/promo-0\.22\/(still-[^"']+\.webp)/g)) {
      assert.ok(fs.existsSync(path.join(repoRoot, 'marketing/assets/promo-0.22', stillPath)), `${row.file}: missing ${stillPath}`)
    }

    for (const [imgTag] of html.matchAll(/<img\b[^>]*>/g)) {
      assert.match(imgTag, /\bwidth="\d+"/, `${row.file}: <img> missing width: ${imgTag}`)
      assert.match(imgTag, /\bheight="\d+"/, `${row.file}: <img> missing height: ${imgTag}`)
      if (imgTag.includes('/assets/community/') || imgTag.includes('/assets/home-2026-12-07/') && !imgTag.includes('fetchpriority="high"')) {
        assert.match(imgTag, /\bloading="lazy"/, `${row.file}: below-the-fold <img> should lazy-load: ${imgTag}`)
        assert.match(imgTag, /\bdecoding="async"/, `${row.file}: below-the-fold <img> should decode async: ${imgTag}`)
      } else if (imgTag.includes('/assets/promo-0.22/still-')) {
        assert.match(imgTag, /\bloading="(?:lazy|eager)"/, `${row.file}: still <img> should declare loading: ${imgTag}`)
        assert.match(imgTag, /\bdecoding="async"/, `${row.file}: still <img> should decode async: ${imgTag}`)
      }
    }
  }
})

// 宣传片位：片子文件进了仓库才出看片入口 / 循环底片；没进就只放海报（不出指向不存在文件的链接）。
test('the film slot only offers the promo film and loop once those files exist', () => {
  for (const locale of ['zh-CN', 'en', 'ja']) {
    const missing = renderHomepage(locale, { ...runtimeFacts, siteFileExists: () => false })
    assert.ok(!missing.includes('film-play') && !missing.includes('<a class="button quiet" data-watch-film') && !missing.includes('<video class="film-loop"') && !missing.includes('VideoObject'), `${locale}: nothing but the poster while the films are missing`)
    assert.ok(new RegExp(`<div class="film-frame" data-film-frame><img src="${homeShot('poster', locale).src}"`).test(missing), `${locale}: the poster is always there without overlay controls or live demo`)
    assert.ok(!missing.includes('demo=canvas-tour') && !missing.includes('home.film-live-demo'), `${locale}: hero film slot never mounts canvas-tour`)

    const present = renderHomepage(locale, { ...runtimeFacts, siteFileExists: () => true })
    const loop = tagAttributes(present, 'video').find((video) => video.class === 'film-loop')
    assert.equal(loop?.src, shared.promoLoop[locale], `${locale}: the localized muted loop appears once it exists`)
    assert.equal(loop?.preload, 'none', `${locale}: the loop waits for the page to finish loading`)
    assert.match(present.match(/<video class="film-loop"[^>]*>/)[0], /\smuted\s+loop\s+playsinline\s/, `${locale}: the loop is muted, loops and plays inline`)
    const film = shared.promoFilm[locale]
    const watch = tagAttributes(present, 'a').find((link) => link.href === film)
    assert.equal(watch?.class, 'button quiet', `${locale}: the watch-film CTA uses the existing quiet button style`)
    assert.ok(present.includes(`<a class="button quiet" data-watch-film href="${film}"><svg width="14" height="14"`), `${locale}: the watch-film CTA links this locale’s film with a 14px triangle icon`)
    const frame = tagAttributes(present, 'div').find((div) => div.class === 'film-frame')
    assert.equal(frame?.['data-film-src'], film, `${locale}: the film frame opens the same film on click`)
    assert.equal(frame?.role, 'button', `${locale}: the film frame exposes button semantics`)
    assert.equal(frame?.tabindex, '0', `${locale}: the film frame is keyboard focusable`)
    assert.equal(frame?.['aria-label'], contentByLocale[locale].hero.play, `${locale}: the film frame has a localized accessible name`)
    assert.equal(frame?.['data-live-demo'], undefined, `${locale}: the film frame does not mount a live demo`)
    assert.ok(!present.includes('film-play') && !present.includes('film-direct') && !present.includes('data-film-bar'), `${locale}: no center play overlay or second film bar`)
    assert.ok(present.includes('"@type":"VideoObject"') && present.includes('"duration":"PT1M30S"'), `${locale}: homepage structured data includes VideoObject with PT1M30S duration`)
  }
})

// 写好的页要点得到（nomi-collab#388）。只数正文里的链接：页头页脚的「功能」「模型库」本来就绕得到，拿它们算等于没测。
const siteData = loadSiteData()
const routeHtml = new Map(renderSiteOutputs(siteData, { ...shared, groupQrExpired: false }).map((page) => [page.route, page.contents]))
const bodyLinks = (route) => {
  const main = routeHtml.get(route)?.match(/<main[\s\S]*<\/main>/)?.[0] ?? ''
  return [...main.matchAll(/<a\b[^>]*?\shref="(\/[^"#?]*)/g)].map((match) => match[1])
}
const prefixes = ['', '/en']
const audio = new Set(siteData.models.filter((model) => model.kind === 'audio').map((model) => model.slug))

test('readers can jump to a billing question before the reference prices in every FAQ language', () => {
  for (const prefix of [...prefixes, '/ja']) {
    const html = routeHtml.get(prefix + '/faq')
    const billing = html.match(/<section [^>]*id="billing"[^>]*>([\s\S]*?)<\/section>/)[1]
    const questions = billing.indexOf('<summary>')
    const rates = billing.indexOf('class="faq-price-box"')
    assert.ok(questions >= 0 && questions < rates, prefix + '/faq')
    const graph = jsonLdBlocks(html).flatMap((text) => JSON.parse(text)['@graph'])
    const answers = graph.find((item) => item['@type'] === 'FAQPage').mainEntity
    assert.equal(answers.length, tagAttributes(html, 'details').filter((item) => item.class === 'faq-item').length)
  }
})

test('the model list keeps all published models, one comparison link and the download after the last card', () => {
  const models = publicModels(siteData)
  for (const locale of ['zh-CN', 'en', 'ja']) {
    const html = routeHtml.get(localizedPath(locale, '/models'))
    const main = html.match(/<main\b[^>]*>([\s\S]*?)<\/main>/)[1]
    const links = tagAttributes(main, 'a').map(({ href }) => href)
    const route = (path) => localizedPath(locale, path)
    assert.equal(links.filter((href) => href === route(libraryPaths.compare)).length, 1, locale)
    assert.ok(h1TextOf(main).includes(String(models.length)), locale)
    const [noun, action, destination] = {
      'zh-CN': ['模型', '对比视频和图片模型', '/models/compare'],
      en: ['models', 'Compare video and image models', '/en/models/compare'],
      ja: ['モデル', '動画・画像モデルを比較（英語）', '/en/models/compare'],
    }[locale]
    assert.ok(h1TextOf(main).includes(noun), locale)
    const anchors = [...main.matchAll(/<a\b[^>]*>.*?<\/a>/gs)].map(([a]) => [tagAttributes(a, 'a')[0].href, visibleText(a)])
    assert.deepEqual(anchors.find(([href]) => href === destination), [destination, action], locale)
    assert.deepEqual(anchors.at(-1), ['#download-options', contentByLocale[locale].hero.download], locale)
    for (const model of models) {
      assert.ok(links.includes(route(libraryPaths.model(model.slug))), model.slug)
      assert.ok(links.includes('#' + model.kind), model.kind)
    }
    assert.equal(links.at(-1), '#download-options')
    const headline = contentByLocale[locale].hero.titleLines.join(locale === 'en' ? ' ' : '')
    assert.ok(!visibleText(main).includes(headline), locale)
  }
})

test('collection names ending in a model number are separated from the entry count', () => {
  const collection = routeHtml.get('/prompts/collections/evolink-gpt-image-2')
  const heading = collection.match(/<h1[^>]*>([\s\S]*?)<\/h1>/)[1].replace(/<[^>]+>/g, '')
  assert.match(heading, /GPT Image 2\s+·\s+\d+ 条/)
})

test('library titles count the available entries and keep the guide in navigation', () => {
  for (const prefix of prefixes) {
    const skills = routeHtml.get(prefix + '/skills')
    const expressions = routeHtml.get(prefix + '/prompts/expressions')
    const cards = tagAttributes(skills, 'a').filter((item) => item.class === 'card-frame')
    assert.ok(cards.length && h1TextOf(skills).includes(String(cards.length)))
    assert.ok(h1TextOf(expressions).includes(String(siteData.expressions.length)))
    for (const route of ['/skills', '/skills/director-cinematography', '/prompts', '/prompts/camera', '/prompts/expressions']) {
      const html = routeHtml.get(prefix + route)
      const hero = html.match(/<section class="lib-hero[^"]*">([\s\S]*?)<\/section>/)[1]
      assert.ok(tagAttributes(html, 'a').some(({ href }) => href === prefix + '/quickstart'), route)
      assert.match(hero, /data-download-nomi href="#download-options"/)
      assert.doesNotMatch(hero, /class="eyebrow"|href="(?:\/en)?\/quickstart"/)
    }
  }
})

test('quickstart, docs home and every model page link the storyboarding lesson and the comparison table', () => {
  for (const prefix of prefixes) {
    const lesson = prefix + '/watch/' + lessons[0].slug
    const compare = prefix + '/models/compare'
    const models = [...routeHtml.keys()].filter((route) => route.startsWith(prefix + '/models/') && route !== compare)
    assert.ok(models.length > 40, 'model detail pages are rendered')
    for (const route of [prefix + '/quickstart', prefix + '/docs', ...models]) {
      const links = bodyLinks(route)
      assert.ok(links.includes(lesson), route + ' has no entry to the storyboarding lesson')
      // 对比总表只比图片和视频模型，音频模型页不硬塞。
      if (!audio.has(route.split('/').at(-1))) assert.ok(links.includes(compare), route + ' has no entry to the comparison table')
    }
  }
})

test('lessons, comparison table and MCP guides are within three body clicks of quickstart', () => {
  for (const prefix of prefixes) {
    const distance = new Map([[prefix + '/quickstart', 0]])
    for (const [route, steps] of distance) {
      if (steps < 3) for (const next of bodyLinks(route)) if (!distance.has(next)) distance.set(next, steps + 1)
    }
    const targets = [...lessons.map((item) => '/watch/' + item.slug), '/models/compare', ...['before-you-connect', 'connect-clients', 'verify-and-troubleshoot'].map((name) => '/docs/mcp/' + name)]
    for (const target of targets) assert.ok(distance.has(prefix + target), prefix + target + ' is not reachable in three clicks')
  }
})

test('MCP guide titles and descriptions say what creators search for', () => {
  for (const [prefix, words] of [['', /AI 视频分镜/], ['/en', /AI video storyboard/i]]) {
    for (const name of ['before-you-connect', 'connect-clients', 'verify-and-troubleshoot']) {
      const html = routeHtml.get(prefix + '/docs/mcp/' + name)
      assert.match(html.match(/<title>([^<]*)<\/title>/)[1], words, prefix + name + ' title')
      assert.match(html.match(/<meta name="description" content="([^"]*)"/)[1], words, prefix + name + ' description')
    }
  }
})

test('a button that only downloads never says it opens something', () => {
  for (const [route, html] of routeHtml) {
    for (const [anchor, inner] of html.matchAll(/<a\b[^>]*(?:data-download-nomi|href="#download-options")[^>]*>([\s\S]*?)<\/a>/g)) {
      assert.doesNotMatch(inner.replace(/<[^>]*>/g, ''), /打开|\bOpen\b/i, route + ': ' + anchor)
    }
  }
})

test('llms.txt reports the same model count as the models page', () => {
  const listed = Number(routeHtml.get('/models').match(/"numberOfItems":(\d+)/)[1])
  const reported = Number(renderLlmsTxt(siteData, shared).match(/\((\d+) models indexed\)/)[1])
  assert.equal(reported, listed)
})

test('IndexNow: the public key file matches the key, and the payload only lists site URLs that changed', () => {
  assert.equal(fs.readFileSync(path.join(repoRoot, INDEXNOW_KEY_FILE), 'utf8'), INDEXNOW_KEY)
  const sitemap = '<url><loc>https://nomiaqm.com/a</loc><lastmod>2026-01-01</lastmod></url><url><loc>https://nomiaqm.com/b</loc><lastmod>2026-02-01</lastmod></url>'
  assert.deepEqual(indexNowPayload(sitemap, shared.siteUrl), { host: 'nomiaqm.com', key: INDEXNOW_KEY, urlList: ['https://nomiaqm.com/b'] })
  assert.equal(indexNowPayload(sitemap, shared.siteUrl, '2026-01-01').urlList.length, 2)
})
