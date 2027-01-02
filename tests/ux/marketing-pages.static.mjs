// ci:site 构建后只读本次实际产物。源码测试不依赖上一次构建，也无需为每份单测重建一遍全站。
import assert from 'node:assert/strict'
import test from 'node:test'
import { contentByLocale, shared } from '../../scripts/marketing/content.mjs'
import { h1TextOf, isUnlistedPage, jsonLdBlocks, listIndexableHtmlFiles, readRelative, repoRoot, tagAttributes, visibleText } from '../../scripts/marketing/html-scan.mjs'
import { INDEXNOW_KEY, INDEXNOW_KEY_FILE } from '../../scripts/marketing/indexnow.mjs'
import { libraryPaths, loadSiteData, publicModels } from '../../scripts/marketing/library/data.mjs'
import { sitePages } from '../../scripts/marketing/pages.mjs'
import { localizedPath, outputPathFromRoute, routeFromOutputPath } from '../../scripts/marketing/routes.mjs'
import { lessons } from '../../scripts/marketing/watch-lessons.mjs'
import { renderRobotsTxt } from '../../scripts/build-marketing-sitemap.mjs'
import { auditHtml, loadMarketingPages } from '../../scripts/seo/seo-audit.mjs'

const siteData = loadSiteData()
const pages = sitePages(siteData)
const files = pages.flatMap((page) => Object.values(page.output))
const routeHtml = new Map(files.map((file) => [routeFromOutputPath(file), readRelative(repoRoot, file)]))

test('each published route has exactly one built HTML page, and no extra page ships', () => {
  const listed = files.filter((file) => !isUnlistedPage(file)).sort()
  assert.deepEqual(listIndexableHtmlFiles(), listed)
  assert.equal(routeHtml.size, files.length)
  assert.deepEqual(loadMarketingPages().map((page) => page.path).sort(), listed.map(routeFromOutputPath).sort())
  // 进不进搜索，页面自己写的和站点地图说的是同一个答案。
  for (const [route, html] of routeHtml) assert.equal(/<meta name="robots" content="noindex/.test(html), isUnlistedPage(outputPathFromRoute(route)), route)
  assert.equal(readRelative(repoRoot, 'marketing/robots.txt'), renderRobotsTxt(shared.siteUrl))
})

test('the deployed IndexNow key matches the payload key', () => {
  assert.equal(readRelative(repoRoot, INDEXNOW_KEY_FILE), INDEXNOW_KEY)
})

test('built docs pages pass the static SEO audit and have unique, localized social tags', () => {
  const tutorials = pages.filter((page) => page.prebuilt)
  assert.ok(tutorials.some(({ output }) => output.en === 'marketing/en/docs.html' && output['zh-CN'] === 'marketing/docs.html'))
  for (const { output } of tutorials) {
    for (const [locale, file] of Object.entries(output)) {
      const html = routeHtml.get(routeFromOutputPath(file))
      const url = shared.siteUrl + routeFromOutputPath(file)
      assert.deepEqual(auditHtml(html, url, { requiredAlternate: true }).failures, [], file)

      const seen = new Map()
      for (const { name, property, content } of tagAttributes(html, 'meta')) {
        const key = property ?? name
        if (!/^(og|twitter):/.test(key)) continue
        assert.ok(!seen.has(key), `${file}: duplicate ${key}`)
        assert.ok(content?.trim(), `${file}: empty ${key}`)
        seen.set(key, content)
      }
      assert.equal(seen.get('og:url'), url, file)
      assert.equal(seen.get('og:type'), 'article', file)
      assert.equal(seen.get('og:image:alt'), contentByLocale[locale].meta.imageAlt, file)
    }
  }
})

// 写好的页要点得到（nomi-collab#388）。只数正文里的链接：页头页脚的「功能」「模型库」本来就绕得到，拿它们算等于没测。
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
    const rates = billing.indexOf('data-price-table')
    assert.ok(questions >= 0 && questions < rates, prefix + '/faq')
    const graph = jsonLdBlocks(html).flatMap((text) => JSON.parse(text)['@graph'])
    const answers = graph.find((item) => item['@type'] === 'FAQPage').mainEntity
    assert.equal(answers.length, [...html.matchAll(/<div class="faq">([\s\S]*?)<\/div>/g)].reduce((sum, [, list]) => sum + tagAttributes(list, 'summary').length, 0))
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
      // 模型页的面包屑链到 /models#<类别>，列表页那颗同名的分类钮接得住。
      assert.ok(tagAttributes(main, 'button').some((button) => button.id === model.kind), model.kind)
    }
    assert.equal(links.at(-1), '#download-options')
    const headline = contentByLocale[locale].hero.titleLines.join(locale === 'en' ? ' ' : '')
    assert.ok(!visibleText(main).includes(headline), locale)
  }
})

test('collection names ending in a model number are separated from the entry count', () => {
  assert.match(h1TextOf(routeHtml.get('/prompts/collections/evolink-gpt-image-2')), /^\d+ 条 GPT\sImage\s2 提示词$/)
})

test('library titles count the available entries and keep the guide in navigation', () => {
  for (const prefix of prefixes) {
    const skills = routeHtml.get(prefix + '/skills')
    const expressions = routeHtml.get(prefix + '/prompts/expressions')
    const cards = tagAttributes(skills, 'a').filter((item) => /^(?:media-)?card\b/.test(item.class ?? '') && item.href.startsWith(prefix + '/skills/'))
    assert.ok(cards.length && h1TextOf(skills).includes(String(cards.length)))
    assert.ok(h1TextOf(expressions).includes(String(siteData.expressions.length)))
    for (const route of ['/skills', '/skills/director-cinematography', '/prompts', '/prompts/camera', '/prompts/expressions']) {
      const html = routeHtml.get(prefix + route)
      const hero = html.match(/<section class="page-hero[^"]*">([\s\S]*?)<\/section>/)[1]
      assert.ok(tagAttributes(html, 'a').some(({ href }) => href === prefix + '/quickstart'), route)
      // 提示词的类目页开头是来找词的：一个搜索框、几个分类，下载放在页尾。
      assert.match(route.startsWith('/prompts/') ? html : hero, /data-download-nomi href="#download-options"/)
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
  for (const [locale, prefix] of [['zh-CN', ''], ['en', '/en']]) {
    const distance = new Map([[prefix + '/quickstart', 0]])
    for (const [route, steps] of distance) {
      if (steps < 3) for (const next of bodyLinks(route)) if (!distance.has(next)) distance.set(next, steps + 1)
    }
    const targets = [...lessons.filter((item) => item[locale]).map((item) => '/watch/' + item.slug), '/models/compare', ...['before-you-connect', 'connect-clients', 'verify-and-troubleshoot'].map((name) => '/docs/mcp/' + name)]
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
  const reported = Number(readRelative(repoRoot, 'marketing/llms.txt').match(/\((\d+) models indexed\)/)[1])
  assert.equal(reported, listed)
})

test('built model pages: every works wall tile is a self-hosted muted loop video, never a third-party player or filler cell', () => {
  const detailEntries = pages.filter((entry) => entry.output['zh-CN'].startsWith('marketing/models/') && !entry.output['zh-CN'].endsWith('/compare.html'))
  assert.ok(detailEntries.length >= 49, `expected at least 49 detail model entries, got ${detailEntries.length}`)
  for (const entry of detailEntries) {
    for (const relPath of Object.values(entry.output)) {
      const html = routeHtml.get(routeFromOutputPath(relPath))
      assert.ok(!/<iframe\b|<lite-youtube\b|twitter-tweet|platform\.twitter\.com|data-official-(?:player|embed)/.test(html), `${relPath} must not embed any third-party player`)
      const zone = /<(?:section|div) class="mp-works[^"]*"[\s\S]*?<\/(?:section|div)>/.exec(html)
      if (!zone) continue
      assert.ok(!/还有\s*\d+\s*条|more works|view collection/i.test(zone[0]), `${relPath} works wall must not contain filler cells`)
      for (const tile of zone[0].matchAll(/<button type="button" class="mp-clip[^"]*" data-clip[\s\S]*?<\/button>/g)) {
        assert.match(tile[0], /<video muted loop playsinline preload="none"[^>]*poster="\/clips\/[^"]+\.webp"[^>]*src="\/clips\/[^"]+\.mp4"/, `${relPath} tile must be a muted loop self-hosted video with poster`)
      }
    }
  }
})
