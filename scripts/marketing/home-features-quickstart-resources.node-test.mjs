import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'
import { renderFeatures } from './features.mjs'
import { FILMS, filmAssets } from './films.mjs'
import { siteFilmById } from './site-films-manifest.mjs'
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

test('all nine standalone films and homepage promo are served via R2 /clips/ manifest with action headlines and no decorative chrome', () => {
  const manifest = siteFilmById(repoRoot)
  const placements = [
    { key: 'river', route: '/features', sectionId: 'script-rewrite', locales: ['zh-CN', 'en', 'ja'] },
    { key: 'kite', route: '/features', sectionId: 'storyboard-table', locales: ['zh-CN', 'en', 'ja'] },
    { key: 'pelagic', route: '/features', sectionId: 'canvas-versions', locales: ['zh-CN', 'en', 'ja'] },
    { key: 'apex', route: '/features', sectionId: 'director-stage', locales: ['zh-CN', 'en', 'ja'] },
    { key: 'ember', route: '/features', sectionId: 'canvas-sample-mode', locales: ['zh-CN', 'en', 'ja'] },
    { key: 'roast', route: '/features', sectionId: 'assets-mention-reference', locales: ['zh-CN', 'en', 'ja'] },
    { key: 'polar', route: '/features', sectionId: 'timeline-send-to', locales: ['zh-CN', 'en', 'ja'] },
    { key: 'tempo', route: '/features', sectionId: 'timeline-audio', locales: ['zh-CN', 'en', 'ja'] },
    { key: 'ember', route: '/pricing', sectionId: 'look-test', locales: ['zh-CN', 'en', 'ja'] },
    { key: 'relay', route: '/skills', sectionId: 'same-beat', locales: ['zh-CN', 'en'] },
    { key: 'roast', route: '/prompts', sectionId: 'recall-preset', locales: ['zh-CN', 'en'] },
  ]
  assert.deepEqual(
    [...new Set(placements.map((item) => item.key))].sort(),
    Object.keys(FILMS).sort(),
    'every one of the nine standalone films is placed on at least one page',
  )
  // 首页四条片子也登记在同一份 R2 清单里，不再放在 marketing/assets/video/。
  for (const promoId of ['nomi-promo-zh', 'nomi-promo-en', 'nomi-promo-loop', 'nomi-promo-loop-en']) {
    assert.ok(manifest.has(promoId), `site-films.json registers homepage promo ${promoId}`)
    assert.equal(fs.existsSync(path.join(repoRoot, `marketing/assets/video/${promoId}.mp4`)), false, `${promoId}.mp4 is moved out of git`)
  }
  for (const [key, film] of Object.entries(FILMS)) {
    const zhTitleChars = [...film.copy['zh-CN'].title.replace(/\s+/g, '')].length
    assert.ok(zhTitleChars <= 14, `${key} zh title must be <= 14 chars (got ${zhTitleChars}: ${film.copy['zh-CN'].title})`)
    for (const locale of ['zh-CN', 'en']) {
      const assets = filmAssets(key, locale)
      assert.ok(assets.loop.startsWith('/clips/') && assets.full.startsWith('/clips/'), `${key} (${locale}) videos route through /clips/`)
      const loopMeta = manifest.get(assets.loopId)
      const fullMeta = manifest.get(assets.fullId)
      assert.ok(loopMeta && loopMeta.bytes > 0 && loopMeta.bytes <= 2_000_000, `${assets.loopId} in site-films.json must be <= 2 MB`)
      assert.ok(fullMeta && fullMeta.bytes > 0 && fullMeta.bytes <= 24_000_000, `${assets.fullId} in site-films.json must be <= 24 MB`)
      assert.equal(fs.existsSync(path.join(repoRoot, `marketing/assets/video/${assets.loopId}.mp4`)), false, `${assets.loopId}.mp4 stays out of git`)
      assert.equal(fs.existsSync(path.join(repoRoot, `marketing/assets/video/${assets.fullId}.mp4`)), false, `${assets.fullId}.mp4 stays out of git`)
      assert.ok(fs.statSync(path.join(repoRoot, 'marketing', assets.poster)).size > 0, `${assets.poster} stays in repo`)
    }
  }
  const internalLeak = /best_aivideo|Nomi-Evidence\.zip|Nomi-Web\.zip|Nomi-Scenes\.zip|Nomi-One-More-Change|content-nomi-2026-12-27/i
  for (const { key, route, sectionId, locales } of placements) {
    for (const locale of locales) {
      const fullRoute = localizedPath(locale, route)
      const html = routeHtml.get(fullRoute)
      assert.ok(html, `${fullRoute} renders`)
      const assets = filmAssets(key, locale)
      const frameId = `film-${sectionId}`
      assert.ok(html.includes(`id="${sectionId}"`), `${fullRoute} contains section #${sectionId}`)
      assert.ok(html.includes(`id="${frameId}" data-film-frame data-film-src="${assets.full}"`), `${fullRoute} mounts ${key} full film (${assets.full}) on #${frameId}`)
      assert.ok(html.includes(`<video class="film-loop" data-film-loop src="${assets.loop}" muted loop playsinline preload="none"`), `${fullRoute} mounts ${key} muted lazy loop (${assets.loop})`)
      assert.ok(html.includes(`src="${assets.poster}"`), `${fullRoute} mounts ${key} WebP poster (${assets.poster})`)
      assert.ok(html.includes(`data-watch-film data-film-target="${frameId}" href="${assets.full}"`), `${fullRoute} offers an external watch-full-film link targeting #${frameId}`)
      assert.ok(!html.includes('film-play'), `${fullRoute} has no overlay button inside the video frame`)
      assert.ok(!html.includes('feature-kicker'), `${fullRoute} strips numbered small kicker labels above headlines`)
      assert.ok(!html.includes('rgb(125 180 255 / 0.14)'), `${fullRoute} strips decorative blue outer glow around film frames`)
      assert.ok(!internalLeak.test(html), `${fullRoute} leaks no section-7 internal index strings`)
    }
  }
  for (const [route, wantVoice, wantEarth] of [
    ['/features', true, true],
    ['/en/features', true, true],
    ['/ja/features', true, true],
    ['/pricing', false, false],
    ['/en/pricing', false, false],
    ['/ja/pricing', false, false],
    ['/skills', true, false],
    ['/en/skills', true, false],
    ['/prompts', true, false],
    ['/en/prompts', true, false],
  ]) {
    const html = routeHtml.get(route)
    assert.ok(html.includes('class="attribution film-disclosure"'), `${route} carries the required demo disclosure`)
    assert.equal(/合成语音|synthetic voice|合成音声/.test(html), wantVoice, `${route} synthetic voice disclosure matches its films`)
    assert.equal(html.includes('svs.gsfc.nasa.gov/3615') && html.includes('the-blue-marble-true-color-global-imagery-at-1km-resolution'), wantEarth, `${route} Earth imagery credit presence`)
  }
  for (const retired of ['storyboard-table', 'storyboard-anchors', 'canvas-versions', 'canvas-sample-mode', 'assets-mention-reference', 'timeline-send-to']) {
    for (const lang of ['zh', 'en']) {
      assert.equal(fs.existsSync(path.join(repoRoot, `marketing/assets/features-2026-12-07/${retired}-${lang}.webp`)), false, `replaced screenshot ${retired}-${lang}.webp is removed`)
    }
  }
})

test('IndexNow: the public key file matches the key, and the payload only lists site URLs that changed', () => {
  assert.equal(fs.readFileSync(path.join(repoRoot, INDEXNOW_KEY_FILE), 'utf8'), INDEXNOW_KEY)
  const sitemap = '<url><loc>https://nomiaqm.com/a</loc><lastmod>2026-01-01</lastmod></url><url><loc>https://nomiaqm.com/b</loc><lastmod>2026-02-01</lastmod></url>'
  assert.deepEqual(indexNowPayload(sitemap, shared.siteUrl), { host: 'nomiaqm.com', key: INDEXNOW_KEY, urlList: ['https://nomiaqm.com/b'] })
  assert.equal(indexNowPayload(sitemap, shared.siteUrl, '2026-01-01').urlList.length, 2)
})
