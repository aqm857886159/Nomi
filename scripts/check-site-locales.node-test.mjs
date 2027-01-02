import assert from 'node:assert/strict'
import test from 'node:test'
import { findLocaleProblems, parseSitemap } from './check-site-locales.mjs'

import { findLinkProblems, listClipIds } from './check-site-links.mjs'
import { isFile, listIndexableHtmlFiles, readRelative, repoRoot, tagAttributes } from './marketing/html-scan.mjs'

const siteUrl = 'https://nomiaqm.com'
const head = ({ lang, canonical, alternates }) => `<html lang="${lang}"><head><link rel="canonical" href="${canonical}" />${alternates.map(([hreflang, href]) => `<link rel="alternate" hreflang="${hreflang}" href="${href}" />`).join('')}</head><body></body></html>`
const triple = (zh, en) => [['zh-CN', `${siteUrl}${zh}`], ['en', `${siteUrl}${en}`], ['x-default', `${siteUrl}${zh}`]]
const goodPages = () => new Map([
  ['marketing/models.html', head({ lang: 'zh-CN', canonical: `${siteUrl}/models`, alternates: triple('/models', '/en/models') })],
  ['marketing/en/models.html', head({ lang: 'en', canonical: `${siteUrl}/en/models`, alternates: triple('/models', '/en/models') })],
  ['marketing/index.html', head({ lang: 'zh-CN', canonical: `${siteUrl}/`, alternates: triple('/', '/en/') })],
  ['marketing/en/index.html', head({ lang: 'en', canonical: `${siteUrl}/en/`, alternates: triple('/', '/en/') })],
])
const sitemapFor = (pages) => `<urlset>${[...pages.entries()].map(([file]) => {
  const english = file.startsWith('marketing/en/')
  const route = file.replace(/^marketing\//, '').replace(/index\.html$/, '').replace(/\.html$/, '')
  const loc = `${siteUrl}/${route}`
  const zh = `${siteUrl}/${english ? route.replace(/^en\/?/, '') : route}`
  const en = `${siteUrl}/${english ? route : `en/${route}`}`
  return `<url><loc>${loc}</loc><xhtml:link rel="alternate" hreflang="zh-CN" href="${zh}" /><xhtml:link rel="alternate" hreflang="en" href="${en}" /><xhtml:link rel="alternate" hreflang="x-default" href="${zh}" /></url>`
}).join('')}</urlset>`
const run = (pages, sitemapXml = sitemapFor(goodPages())) => findLocaleProblems({ pages, siteUrl, sitemapXml })

test('green: every page has its counterpart, the same three hreflang links on both sides, and a matching sitemap', () => {
  assert.deepEqual(run(goodPages()), [])
})

test('red: a Chinese page with no English page is reported (and the English side too)', () => {
  const pages = goodPages()
  pages.delete('marketing/en/models.html')
  const problems = run(pages)
  assert.ok(problems.some((problem) => /marketing\/models\.html: 没有对应的英文页 marketing\/en\/models\.html/.test(problem)), JSON.stringify(problems))
  const english = goodPages()
  english.delete('marketing/models.html')
  assert.ok(run(english).some((problem) => /marketing\/en\/models\.html: 没有对应的中文页 marketing\/models\.html/.test(problem)))
})

test('single-locale Chinese routes pass with zh-CN and x-default hreflang, while unexpected English counterparts fail', () => {
  const pages = goodPages()
  const zhOnly = [['zh-CN', `${siteUrl}/watch/first-cut`], ['x-default', `${siteUrl}/watch/first-cut`]]
  pages.set('marketing/watch/first-cut.html', head({ lang: 'zh-CN', canonical: `${siteUrl}/watch/first-cut`, alternates: zhOnly }))
  assert.deepEqual(findLocaleProblems({ pages, siteUrl, sitemapXml: null, singleLocaleRoutes: new Set(['/watch/first-cut']) }), [])
  const bad = new Map(pages)
  bad.set('marketing/watch/first-cut.html', head({ lang: 'zh-CN', canonical: `${siteUrl}/watch/first-cut`, alternates: triple('/watch/first-cut', '/en/watch/first-cut') }))
  assert.ok(findLocaleProblems({ pages: bad, siteUrl, sitemapXml: null, singleLocaleRoutes: new Set(['/watch/first-cut']) }).some((p) => /hreflang 应该恰好两条/.test(p)))
})

test('red: hreflang pointing at the wrong page, at only two links, or different from the other side', () => {
  const wrong = goodPages()
  wrong.set('marketing/en/models.html', head({ lang: 'en', canonical: `${siteUrl}/en/models`, alternates: triple('/models', '/en/skills') }))
  assert.ok(run(wrong).some((problem) => /hreflang en 是 https:\/\/nomiaqm\.com\/en\/skills，应该是 https:\/\/nomiaqm\.com\/en\/models/.test(problem)))

  const two = goodPages()
  two.set('marketing/models.html', head({ lang: 'zh-CN', canonical: `${siteUrl}/models`, alternates: triple('/models', '/en/models').slice(0, 2) }))
  assert.ok(run(two).some((problem) => /hreflang 应该恰好三条.*现在是 2 条/.test(problem)))

  const xDefault = goodPages()
  xDefault.set('marketing/en/models.html', head({ lang: 'en', canonical: `${siteUrl}/en/models`, alternates: [['zh-CN', `${siteUrl}/models`], ['en', `${siteUrl}/en/models`], ['x-default', `${siteUrl}/en/models`]] }))
  assert.ok(run(xDefault).some((problem) => /hreflang x-default 是 https:\/\/nomiaqm\.com\/en\/models，应该是 https:\/\/nomiaqm\.com\/models/.test(problem)))
})

test('red: wrong html lang or canonical', () => {
  const pages = goodPages()
  pages.set('marketing/en/index.html', head({ lang: 'zh-CN', canonical: `${siteUrl}/en`, alternates: triple('/', '/en/') }))
  const problems = run(pages)
  assert.ok(problems.some((problem) => /<html lang> 是 "zh-CN"，应该是 en/.test(problem)), JSON.stringify(problems))
  assert.ok(problems.some((problem) => /canonical 是 https:\/\/nomiaqm\.com\/en，应该是 https:\/\/nomiaqm\.com\/en\//.test(problem)), JSON.stringify(problems))
})

test('red: the sitemap must list exactly the pages on disk, once each, with the same hreflang', () => {
  const pages = goodPages()
  const stale = sitemapFor(pages).replace('<url><loc>https://nomiaqm.com/en/models</loc>', '<url><loc>https://nomiaqm.com/en/gone</loc>')
  const problems = run(pages, stale)
  assert.ok(problems.some((problem) => /sitemap\.xml: https:\/\/nomiaqm\.com\/en\/gone 没有对应的页面/.test(problem)), JSON.stringify(problems))
  assert.ok(problems.some((problem) => /sitemap\.xml: 缺 https:\/\/nomiaqm\.com\/en\/models/.test(problem)), JSON.stringify(problems))

  const duplicated = sitemapFor(pages).replace('</urlset>', `${sitemapFor(pages).match(/<url>[\s\S]*?<\/url>/)[0]}</urlset>`)
  assert.ok(run(pages, duplicated).some((problem) => /出现了不止一次/.test(problem)))

  const drifted = sitemapFor(pages).replace(/hreflang="en" href="https:\/\/nomiaqm\.com\/en\/models"/, 'hreflang="en" href="https://nomiaqm.com/en/elsewhere"')
  assert.ok(run(pages, drifted).some((problem) => /xhtml:link 跟页面 .* hreflang 不一致/.test(problem)))
})

test('red: an English page must not leak Chinese into its title, description or h1', () => {
  const english = (extraHead, body) => goodPages().get('marketing/en/models.html').replace('</head>', `${extraHead}</head>`).replace('<body></body>', `<body>${body}</body>`)
  const withTitle = goodPages()
  withTitle.set('marketing/en/models.html', english('<title>Sora 官方 prompt collection</title>', ''))
  assert.ok(run(withTitle).some((problem) => /英文页的标题里混进了中文「官」/.test(problem)), JSON.stringify(run(withTitle)))

  const withDescription = goodPages()
  withDescription.set('marketing/en/models.html', english('<meta name="description" content="Prompts from the GPT-4o 图像 collection" />', ''))
  assert.ok(run(withDescription).some((problem) => /英文页的描述里混进了中文/.test(problem)))

  const withHeading = goodPages()
  withHeading.set('marketing/en/models.html', english('', '<h1><span>Models</span> 模型库</h1>'))
  assert.ok(run(withHeading).some((problem) => /英文页的<h1>里混进了中文/.test(problem)))

  const chineseBody = goodPages()
  chineseBody.set('marketing/en/models.html', english('<title>Models | Nomi</title>', '<h1>Models</h1><article lang="zh-CN">技能全文原样展示</article>'))
  assert.deepEqual(run(chineseBody), [], 'Chinese skill text in the page body is allowed on English pages')
})

test('red: two English sentences glued together (no space after the full stop) are reported; verbatim blocks are not', () => {
  const english = (body) => goodPages().get('marketing/en/models.html').replace('<body></body>', `<body>${body}</body>`)
  const glued = goodPages()
  glued.set('marketing/en/models.html', english('<h2>Pro-grade AI video canvas.No subscription.</h2>'))
  const problems = run(glued)
  assert.ok(problems.some((problem) => /marketing\/en\/models\.html: 英文页正文里两句话贴在一起.*canvas\.No subscription/.test(problem)), JSON.stringify(problems))

  const verbatim = goodPages()
  verbatim.set('marketing/en/models.html', english('<pre class="prompt-text">Wide shot.Camera pushes in.</pre><p>Run <code>a.B</code> twice.</p>'))
  assert.deepEqual(run(verbatim), [], 'prompt payloads and code are shown as they are')

  const fine = goodPages()
  fine.set('marketing/en/models.html', english('<p>Works with Node.js and kie.ai. See e.g. the Sora page. Version 2.5 is out!</p>'))
  assert.deepEqual(run(fine), [], 'file names, domains, abbreviations and version numbers are not sentences glued together')

  const chinese = goodPages()
  chinese.set('marketing/models.html', goodPages().get('marketing/models.html').replace('<body></body>', '<body><p>Pro-grade AI video.Models</p></body>'))
  assert.deepEqual(run(chinese), [], 'the rule is for English pages only')
})

test('parseSitemap reads every url with its alternates', () => {
  const entries = parseSitemap(sitemapFor(goodPages()))
  assert.equal(entries.length, 4)
  assert.equal(entries[0].alternates.length, 3)
})

const phaseOne = ['index', 'features', 'pricing', 'models', 'quickstart', 'faq', 'docs']
const builtPages = () => new Map(listIndexableHtmlFiles().map((file) => [file, readRelative(repoRoot, file)]))
const builtSitemap = () => readRelative(repoRoot, 'marketing/sitemap.xml')

test('built Japanese static pages have reciprocal language switches, sitemap entries and working links', () => {
  const pages = builtPages()
  const jaFiles = [...pages.keys()].filter((file) => file.startsWith('marketing/ja/'))
  const zhSkillFiles = [...pages.keys()].filter((file) => file.startsWith('marketing/skills/'))
  const expectedJa = [
    ...phaseOne.map((name) => `marketing/ja/${name}.html`),
    'marketing/ja/skills.html',
    ...zhSkillFiles.map((file) => `marketing/ja/${file.slice('marketing/'.length)}`),
  ]
  assert.deepEqual(jaFiles.sort(), expectedJa.sort())
  for (const name of [...phaseOne, 'skills']) {
    const suffix = name === 'index' ? '' : name
    const routes = { 'zh-CN': '/' + suffix, en: '/en/' + suffix, ja: '/ja/' + suffix }
    for (const [lang, route] of Object.entries(routes)) {
      const html = pages.get('marketing' + route + (suffix ? '.html' : 'index.html'))
      assert.match(html, new RegExp(`<html lang="${lang}"`))
      const choices = tagAttributes(html, 'a').filter((a) => a['data-locale-choice'])
      for (const [target, href] of Object.entries(routes)) {
        if (target !== lang) assert.ok(choices.some((a) => a['data-locale-choice'] === target && a.href === href), `${route} → ${href}`)
      }
    }
  }
  const models = pages.get('marketing/ja/models.html')
  const cards = (html) => tagAttributes(html, 'a').filter((a) => /^(?:media-)?card$/.test(a.class ?? '')).map((a) => a.href)
  assert.deepEqual(cards(models), cards(pages.get('marketing/en/models.html')), 'same published models and destinations')
  // 卡上没有一句话用途了，能不能看出是日文页看能力标签。
  const chips = [...models.matchAll(/<ul class="chips">(.*?)<\/ul>/g)]
  assert.equal(chips.length, cards(models).length)
  assert.match(chips.map(([, list]) => list).join(''), /[\p{Script=Hiragana}\p{Script=Katakana}]/u)
  const index = JSON.parse(readRelative(repoRoot, 'marketing/pagefind/pagefind-entry.json'))
  assert.equal(index.languages.ja.page_count, 1, 'Starlight fallback articles must not enter Japanese search')
  assert.deepEqual(run(pages, builtSitemap()), [])
  assert.deepEqual(findLinkProblems({ pages: new Map(jaFiles.map((file) => [file, pages.get(file)])), fileExists: (file) => isFile(repoRoot, file), clipIds: listClipIds(repoRoot) }), [])
})

test('red: wrong Japanese language, lost return link and stale sitemap alternate are detected independently', () => {
  const pages = builtPages()
  const ja = 'marketing/ja/faq.html'
  assert.ok(pages.has(ja))
  pages.set(ja, pages.get(ja).replace('<html lang="ja"', '<html lang="en"'))
  pages.set('marketing/en/faq.html', pages.get('marketing/en/faq.html').replace('hreflang="ja"', 'hreflang="ko"'))
  const problems = run(pages, builtSitemap().replace('hreflang="ja"', 'hreflang="ko"'))
  assert.ok(problems.some((p) => p.includes(ja) && p.includes('<html lang>')))
  assert.ok(problems.some((p) => p.includes('marketing/en/faq.html: hreflang ja')))
  assert.ok(problems.some((p) => p.includes('sitemap.xml:') && p.includes('xhtml:link')))
})

test('red: Japanese copy leaks, unresolved placeholders and missing destinations fail on the generated page', () => {
  const file = 'marketing/ja/index.html'
  const page = readRelative(repoRoot, file)
  for (const leak of ['{date}', '{{missing.key}}', 'undefined', '無料で開始 TODO', 'Free download', '立即下载', 'See all features']) {
    const pages = new Map([[file, page.replace('</main>', `<p>${leak}</p></main>`)]])
    assert.ok(run(pages, null).some((p) => p.includes('日文文案')), leak)
  }
  const broken = page.replace('</main>', '<a href="/ja/missing">リンク</a></main>')
  assert.ok(findLinkProblems({ pages: new Map([[file, broken]]), fileExists: (path) => isFile(repoRoot, path) }).some((p) => p.includes('/ja/missing')))
})

test('Japanese homepage embeds the section-03 list-view live demo with English controls and a Japanese title', () => {
  const html = readRelative(repoRoot, 'marketing/ja/index.html')
  const slots = [...tagAttributes(html, 'div'), ...tagAttributes(html, 'figure')].filter((tag) => tag['data-live-demo'])
  assert.deepEqual(slots.map((tag) => {
    const { searchParams } = new URL(tag['data-live-demo'], siteUrl)
    assert.equal(searchParams.get('lang'), 'en')
    assert.match(tag['data-live-demo-title'], /[\p{Script=Hiragana}\p{Script=Katakana}]/u)
    return searchParams.get('demo')
  }), ['list-view'])
  assert.doesNotMatch(html, /data-demo-canvas/)
})
