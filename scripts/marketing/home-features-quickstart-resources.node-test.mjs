import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'
import { chromium } from 'playwright'
import { imageDimensions } from './image-size.mjs'
import { renderFeatures } from './features.mjs'
import { FILMS, filmAssets } from './films.mjs'
import { siteFilmById, siteFilmDurationIso } from './site-films-manifest.mjs'
import { renderHomepage, renderQuickstart } from './template.mjs'
import { contentByLocale, homeShot, macFloorForElectron, shared } from './content.mjs'
import { tagAttributes } from './html-scan.mjs'
import { homeImages } from './contentShared.mjs'
import { stillFiles } from './library/skill-stills.mjs'
import { INDEXNOW_KEY, indexNowPayload } from './indexnow.mjs'
import { loadSiteData } from './library/data.mjs'
import { siteOutputPlan } from './pages.mjs'
import { localizedPath } from './routes.mjs'
import { renderFaqPage } from './faq-page.mjs'
import { listLaunches } from './library/launches.mjs'
import { renderLaunchPage } from './library/launch-page.mjs'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const runtimeFacts = { ...shared, version: '0.24.1' }

test('setup shows a provider example and alternatives, with unpriced cases explained in the FAQ', () => {
  const expectations = {
    'zh-CN': { example: /(?:图里|举例|例如|为例)/, relay: /中转站/, missing: /没显示价格/, unknown: /价未知/, bill: /实际.*账单/ },
    en: { example: /example|shown here/i, relay: /relay/i, missing: /no price appears/i, unknown: /No estimate/, bill: /actual.*bill/i },
    ja: { example: /例/, relay: /中継サービス/, missing: /金額が表示されない/, unknown: /No estimate/, bill: /実際.*請求/ },
  }
  for (const [locale, { example, relay, missing, unknown, bill }] of Object.entries(expectations)) {
    const { meta, price, quickstart, yours } = contentByLocale[locale]
    const step = quickstart.steps.find(({ id }) => id === 'connect')
    for (const text of [step.description, step.imageAlt, price.body]) {
      assert.match(text, /APIMart/, locale)
      assert.match(text, example, locale)
    }
    for (const text of [step.description, yours.body]) {
      assert.match(text, relay, locale)
      assert.match(text, /ComfyUI/, locale)
    }
    assert.doesNotMatch(yours.body + yours.beforeYouPay, /APIMart/)
    const sharedEstimate = yours.beforeYouPay.split(/(?<=[。!])|(?<=\.) /)[0]
    assert.match(sharedEstimate, /模型|model|モデル/i, locale)
    assert.match(sharedEstimate, /估价|estimate|見積も|目安/i, locale)
    assert.ok(meta.description.includes(sharedEstimate), locale)
    assert.doesNotMatch(meta.description, /每一镜|多数镜头|every shot|most shots|すべてのショット|ほとんどのショット/i)
    const faq = renderFaqPage(locale, runtimeFacts).replaceAll('<wbr>', '')
    for (const pattern of [unknown, missing, bill]) assert.match(faq, pattern, locale)
    assert.doesNotMatch(faq, /实时预估|estimated live in the canvas composer/, locale)
  }
})

test('old launch page identifies APIMart pricing and setup as scoped examples', () => {
  const launch = listLaunches().find(({ slug }) => slug === 'magi-2-5')
  const data = loadSiteData()
  for (const [locale, example, title, cta] of [
    ['zh-CN', /以\s+APIMart\s+为例/, /APIMart\s+参考价/, /查看\s+APIMart\s+参考价/],
    ['en', /APIMart.*example/i, /APIMart reference price/i, /View APIMart reference price/i],
  ]) {
    const html = renderLaunchPage(locale, runtimeFacts, data, launch)
    assert.match(html, example, locale)
    assert.match(html, title, locale)
    assert.match(html, cta, locale)
    assert.doesNotMatch(html, /去 APIMart 拿 Key|Get an APIMart key/, locale)
    assert.match(html, /https:\/\/apimart\.ai\//, locale)
  }
})

test('download requirements change at Electron 44 and unknown majors require a fresh review', () => {
  for (const [version, expected] of [['38.0.0', 12], ['43.8.3', 12], ['44.0.0', 13], ['45.8.1', 13], ['46.0.0', 13]]) {
    assert.equal(macFloorForElectron(version), expected)
  }
  for (const version of ['37.0.0', '47.0.0', '^45.0.0', undefined]) {
    assert.throws(() => macFloorForElectron(version), /Electron/)
  }
})

// 2027-01-01：连着点开几段片子，前面的只暂停、还占着下载通道，第四段要等十几秒才播。
test('点开下一段片子，前一段放掉、收回封面，再点还能打开', async () => {
  const browser = await chromium.launch()
  try {
    const page = await browser.newPage()
    await page.route('**/*', (route) => route.request().url() === 'https://nomi.test/features' ? route.fulfill({ contentType: 'text/html; charset=utf-8', body: renderFeatures('zh-CN', runtimeFacts) }) : route.abort())
    await page.goto('https://nomi.test/features')
    const frames = page.locator('[data-film-frame][data-film-src]')
    const ids = (await frames.evaluateAll((all) => all.map((frame) => frame.id))).slice(0, 2)
    assert.equal(ids.length, 2)
    const open = () => page.evaluate(() => [...document.querySelectorAll('video.film-video')].map((player) => player.closest('[data-film-frame]').id))
    for (const id of [...ids, ids[0]]) {
      await page.locator(`#${id}`).click()
      assert.deepEqual(await open(), [id])
    }
    assert.equal(await page.locator(`#${ids[1]}[role="button"][tabindex="0"][aria-label][data-film-src]`).count(), 1)
  } finally { await browser.close() }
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

// 字体全在自己网站上，一页两份拉丁字加这页标题用到的汉字，都用 swap；
// 首页首屏最大的图是宣传片位的海报，<head> 预加载的就是它。
test('zh-CN and en home, features and quickstart pages load their intended fonts and media', () => {
  for (const row of PAGE_MATRIX) {
    assert.ok(contentByLocale[row.locale], `locale ${row.locale} registered in catalog`)
    const html = row.render()
    const fonts = tagAttributes(html, 'link').filter((link) => link.rel === 'preload' && link.as === 'font').map((link) => link.href)
    const wanted = row.locale === 'en' ? ['fraunces', 'inter'] : ['fraunces', 'inter', 'serif-sc-600', 'serif-sc-700']
    assert.deepEqual(fonts.map((href) => /^\/assets\/fonts\/([a-z0-9-]+)-[0-9a-f]{12}\.woff2$/.exec(href)?.[1]).sort(), wanted, `${row.file}: its own fonts only`)
    for (const href of fonts) assert.ok(html.includes(`font-display: swap; src: url("${href}")`), `${row.file}: ${href} does not hide the text`)
    assert.ok(!/fonts\.(googleapis|gstatic)\.com/.test(html), `${row.file}: no font from another server`)
    const face = html.match(/@font-face\s*\{[^}]+\}/g)?.find((rule) => rule.includes('"Inter Fallback"'))
    assert.ok(face?.includes('size-adjust:'), `${row.file}: the fallback font has metric overrides`)
    assert.match(html, /"?Inter"?, "Inter Fallback"/, `${row.file}: the fallback is in the font stack`)

    const imagePreloads = tagAttributes(html, 'link').filter((link) => link.rel === 'preload' && link.as === 'image')
    if (row.isHome) {
      const poster = homeShot('hero', row.locale)
      assert.deepEqual(imagePreloads.map((link) => link.href), [poster.src], row.file)
      const posterImg = tagAttributes(html, 'img').find((img) => img.src === poster.src)
      assert.equal(posterImg?.fetchpriority, 'high', `${row.file}: the poster is the high-priority image`)
      assert.equal(posterImg?.loading, undefined, `${row.file}: the poster is not lazy`)
      assert.ok(fs.statSync(path.join(repoRoot, 'marketing', poster.src)).isFile())
      assert.equal(tagAttributes(html, 'video').filter((video) => video.class === 'segment').length, 0, `${row.file}: retired segments are gone`)
    } else {
      assert.equal(imagePreloads.length, 0, row.file)
    }

    for (const [imgTag] of html.matchAll(/<img\b[^>]*>/g)) {
      assert.match(imgTag, /\bwidth="\d+"/, `${row.file}: <img> missing width: ${imgTag}`)
      assert.match(imgTag, /\bheight="\d+"/, `${row.file}: <img> missing height: ${imgTag}`)
      assert.match(imgTag, /\bdecoding="async"/, `${row.file}: <img> should decode async: ${imgTag}`)
      if (/fetchpriority="high"/.test(imgTag) || /src="\/(?:logo|assets\/brand)/.test(imgTag)) continue
      assert.match(imgTag, /\bloading="lazy"/, `${row.file}: below-the-fold <img> should lazy-load: ${imgTag}`)
    }
  }
})

// 宣传片和循环底片可用时才展示对应入口，缺片时只放海报。
test('the film slot only offers the promo film and loop once those files exist', () => {
  for (const locale of ['zh-CN', 'en', 'ja']) {
    const missing = renderHomepage(locale, { ...runtimeFacts, siteFileExists: () => false })
    assert.ok(!missing.includes('film-play') && !missing.includes('<a class="button" data-watch-film') && !missing.includes('<video class="film-loop"') && !missing.includes('VideoObject'), `${locale}: nothing but the poster while the films are missing`)
    assert.ok(new RegExp(`<div class="film-frame" data-film-frame><img src="${homeShot('hero', locale).src}"`).test(missing), `${locale}: the poster is always there without overlay controls or live demo`)
    assert.ok(!missing.includes('demo=canvas-tour') && !missing.includes('home.film-live-demo'), `${locale}: hero film slot never mounts canvas-tour`)

    const present = renderHomepage(locale, { ...runtimeFacts, siteFileExists: () => true })
    const loop = tagAttributes(present, 'video').find((video) => video.class === 'film-loop')
    assert.equal(loop?.src, shared.promoLoop[locale], `${locale}: the localized muted loop appears once it exists`)
    assert.equal(loop?.preload, 'none', `${locale}: the loop waits for the page to finish loading`)
    assert.match(present.match(/<video class="film-loop"[^>]*>/)[0], /\smuted\s+loop\s+playsinline\s/, `${locale}: the loop is muted, loops and plays inline`)
    assert.equal(present.match(/<video class="film-loop"/g).length, present.match(/<button[^>]*data-loop-toggle/g)?.length, `${locale}: every looping picture has its own pause button`)
    const film = shared.promoFilm[locale]
    const watch = tagAttributes(present, 'a').find((link) => link.href === film)
    assert.equal(watch?.class, 'button', `${locale}: only the download button is filled`)
    assert.ok(present.includes(`<a class="button" data-watch-film href="${film}"><svg width="14" height="14"`), `${locale}: the watch-film CTA links this locale’s film with a 14px triangle icon`)
    const frame = tagAttributes(present, 'div').find((div) => div.class === 'film-frame')
    assert.equal(frame?.['data-film-src'], film, `${locale}: the film frame opens the same film on click`)
    assert.equal(frame?.role, 'button', `${locale}: the film frame exposes button semantics`)
    assert.equal(frame?.tabindex, '0', `${locale}: the film frame is keyboard focusable`)
    assert.equal(frame?.['aria-label'], contentByLocale[locale].hero.play, `${locale}: the film frame has a localized accessible name`)
    assert.equal(frame?.['data-live-demo'], undefined, `${locale}: the film frame does not mount a live demo`)
    assert.ok(!present.includes('film-play') && !present.includes('film-direct') && !present.includes('data-film-bar'), `${locale}: no center play overlay or second film bar`)
    const expectedDuration = siteFilmDurationIso(film, repoRoot)
    assert.ok(present.includes('"@type":"VideoObject"') && present.includes(`"duration":"${expectedDuration}"`), `${locale}: homepage structured data includes VideoObject with ${expectedDuration} duration`)
  }
  assert.equal(shared.promoFilm['zh-CN'], '/clips/first-cut-zh.mp4', 'zh-CN hero promo film uses 《第一版》')
  assert.equal(shared.promoLoop['zh-CN'], '/clips/first-cut-loop-zh.mp4', 'zh-CN hero loop uses 《第一版》 loop')
  assert.equal(shared.promoFilm.en, '/clips/nomi-promo-en.mp4', 'en hero promo film stays unchanged')
  assert.equal(shared.promoFilm.ja, '/clips/nomi-promo-en.mp4', 'ja hero promo film stays unchanged')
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
    { key: 'relay', route: '/features', sectionId: 'agent-breakdown', locales: ['zh-CN', 'en', 'ja'] },
    { key: 'ember', route: '/pricing', sectionId: 'look-test', locales: ['zh-CN', 'en', 'ja'] },
    { key: 'relay', route: '/skills', sectionId: 'same-beat', locales: ['zh-CN', 'en', 'ja'] },
    { key: 'roast', route: '/prompts', sectionId: 'recall-preset', locales: ['zh-CN', 'en'] },
  ]
  assert.deepEqual(
    [...new Set(placements.map((item) => item.key))].sort(),
    Object.keys(FILMS).sort(),
    'every one of the nine standalone films is placed on at least one page',
  )
  // 首页当前在用的宣传片和循环底片都登记在同一份 R2 清单里，不再放在 marketing/assets/video/。
  const promoIds = [...new Set([...Object.values(shared.promoFilm), ...Object.values(shared.promoLoop)].map((src) => src.replace(/^\/clips\/|\.mp4$/g, '')))]
  for (const promoId of promoIds) {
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
  // 仅渲染放置短片的页面，预构建教程由 tests/ux/marketing-pages.static.mjs 在建站后检查。
  const filmRoutes = new Set(placements.flatMap(({ route, locales }) => locales.map((locale) => localizedPath(locale, route))))
  const routeHtml = new Map(siteOutputPlan(loadSiteData())
    .filter(({ route, prebuilt }) => !prebuilt && filmRoutes.has(route))
    .map(({ route, render }) => [route, render({ ...shared, groupQrExpired: false })]))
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
      assert.ok(html.includes(`data-watch-film href="${assets.full}" data-film-target="${frameId}"`), `${fullRoute} offers an external watch-full-film link targeting #${frameId}`)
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
    ['/ja/skills', true, false],
    ['/prompts', true, false],
    ['/en/prompts', true, false],
  ]) {
    const html = routeHtml.get(route)
    assert.ok(html.includes('class="attribution film-disclosure"'), `${route} carries the required demo disclosure`)
    assert.equal(/合成语音|synthetic voice|合成音声/.test(html), wantVoice, `${route} synthetic voice disclosure matches its films`)
    assert.equal(html.includes('svs.gsfc.nasa.gov/3615') && html.includes('the-blue-marble-true-color-global-imagery-at-1km-resolution'), wantEarth, `${route} Earth imagery credit presence`)
  }
})

test('IndexNow: the payload only lists site URLs that changed', () => {
  assert.match(INDEXNOW_KEY, /^[a-z0-9-]+$/i)
  const sitemap = '<url><loc>https://nomiaqm.com/a</loc><lastmod>2026-01-01</lastmod></url><url><loc>https://nomiaqm.com/b</loc><lastmod>2026-02-01</lastmod></url>'
  assert.deepEqual(indexNowPayload(sitemap, shared.siteUrl), { host: 'nomiaqm.com', key: INDEXNOW_KEY, urlList: ['https://nomiaqm.com/b'] })
  assert.equal(indexNowPayload(sitemap, shared.siteUrl, '2026-01-01').urlList.length, 2)
})

test('every registered picture is on disk at the written size, none is left over, and none is over 300 KB', () => {
  const inDir = (dir) => fs.readdirSync(path.join(repoRoot, 'marketing/assets', dir)).filter((name) => !name.startsWith('.')).sort()
  const home = homeImages()
  assert.deepEqual(home.map((image) => path.basename(image.src)).sort(), inDir('home'))
  assert.deepEqual([...stillFiles()].sort(), inDir('stills'))
  for (const { src, width, height } of home) assert.deepEqual(imageDimensions(path.join(repoRoot, 'marketing', src)), { width, height }, src)
  for (const dir of ['home', 'stills']) {
    for (const name of inDir(dir)) assert.ok(fs.statSync(path.join(repoRoot, 'marketing/assets', dir, name)).size <= 300 * 1024, `${dir}/${name}`)
  }
})

test('常见问题页默认展开最常问的三条，首页问答保持折叠', () => {
  for (const locale of ['zh-CN', 'en', 'ja']) {
    const faq = renderFaqPage(locale, runtimeFacts)
    const opened = [...faq.matchAll(/<div class="faq">([\s\S]*?)<\/div>/g)]
      .flatMap(([, block]) => [...block.matchAll(/<details\b[^>]*\bopen\b[^>]*>/g)])
    assert.equal(opened.length, 3, `${locale} /faq should open 3 default questions (got ${opened.length})`)
    const home = renderHomepage(locale, runtimeFacts)
    const homeFaq = home.match(/<div class="faq">([\s\S]*?)<\/div>/)?.[1] ?? ''
    assert.equal((homeFaq.match(/<details\b[^>]*\bopen\b[^>]*>/g) ?? []).length, 0, `${locale} homepage FAQ stays collapsed`)
  }
})
