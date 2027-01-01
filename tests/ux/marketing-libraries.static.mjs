import fs from 'node:fs'
import path from 'node:path'
import { contentByLocale } from '../../scripts/marketing/content.mjs'
import { readRelative, rootFromArgs } from '../../scripts/marketing/html-scan.mjs'
import { libraryCopyByLocale } from '../../scripts/marketing/library/copy.mjs'

// 官网三个库（模型库、提示词库、技能库）的静态合同：对样本页断言读者要看到的关键零件都在，中英两种语言各查一遍。
// 全站每一页的链接、hreflang、结构化数据、描述长度、署名由 check-site-* 门岗按页扫；这里钉的是「样张里承诺的那几样东西」：
// 模型库有卡片、模型页有档案卡、效果页有复制按钮、非 AGPL 条目带署名和许可证全文、面包屑、顶栏六项。
// 方案：docs/plan/2026-09-28-site-libraries-seo.md §3、§5、§8；样张逐项对账见 PR 正文。

// `--root <目录>` 指向另一份官网副本（证明这份合同会红时用），默认是仓库根。
const root = rootFromArgs()
const read = (relativePath) => {
  const file = path.join(root, relativePath)
  if (!fs.existsSync(file)) throw new Error(`MARKETING LIBRARIES FAIL: sample page is missing: ${relativePath}`)
  return readRelative(root, relativePath)
}
const expect = (value, message) => {
  if (!value) throw new Error(`MARKETING LIBRARIES FAIL: ${message}`)
}
const count = (html, pattern) => (html.match(pattern) || []).length
const countFiles = (directory, exclude = new Set()) => fs.readdirSync(path.join(root, directory)).filter((name) => name.endsWith('.html') && !exclude.has(name)).length
const prefixOf = (locale) => (locale === 'zh-CN' ? 'marketing' : 'marketing/en')
const homeOf = (locale) => (locale === 'zh-CN' ? '/' : '/en/')
const routeOf = (locale, route) => (locale === 'zh-CN' ? route : `/en${route}`)
const anchorsIn = (html) => [...html.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/g)].map((match) => ({ href: /href="([^"]*)"/.exec(match[1])?.[1] ?? '', current: /aria-current="page"/.test(match[1]), text: match[2].replace(/<[^>]+>/g, '').trim() }))

const SAMPLE = {
  modelIndex: { path: 'models', key: 'models' },
  model: { path: 'models/kling-3-0', key: 'models', section: 'video' },
  promptIndex: { path: 'prompts', key: 'prompts' },
  effect: { path: 'prompts/camera', key: 'prompts' },
  shot: { path: 'prompts/dolly-follow', key: 'prompts' }, // MIT
  expressions: { path: 'prompts/expressions', key: 'prompts' },
  skillIndex: { path: 'skills', key: 'skills' },
  method: { path: 'skills/director-cinematography', key: 'skills' }, // AGPL-3.0-only：Nomi 自己的技能
  recipe: { path: 'prompts/product-exploded-view', key: 'prompts' }, // CC-BY-4.0：来自开源仓库的广告提示词，一条一页
}
const pageOf = (locale, sample) => read(`${prefixOf(locale)}/${sample.path}.html`)

for (const locale of ['zh-CN', 'en']) {
  const tag = locale === 'zh-CN' ? '中文' : '英文'
  const content = contentByLocale[locale]
  const copy = libraryCopyByLocale[locale]
  const prefix = prefixOf(locale)

  // ---- 顶栏六项 + 最后一个站外 GitHub（A 稿，D-1207-site-style-a）：所有库页共用一份顶栏，顺序固定，当前页高亮 ----
  for (const [name, sample] of Object.entries(SAMPLE)) {
    const html = pageOf(locale, sample)
    const nav = /<div class="nav-links" id="nav-links"[^>]*>([\s\S]*?)<\/div>/.exec(html)?.[1]
    expect(nav, `${tag} ${name}: top bar exists`)
    const allLinks = anchorsIn(nav)
    const github = allLinks.at(-1)
    expect(github?.href === 'https://github.com/aqm857886159/Nomi' && github.text === content.nav.github, `${tag} ${name}: the last top-bar item is the GitHub repo`)
    const links = allLinks.slice(0, -1)
    expect(links.length === 6, `${tag} ${name}: top bar has exactly six on-site items (found ${links.length})`)
    const expectedHrefs = ['/features', '/models', '/prompts', '/skills', '/pricing', '/quickstart'].map((href) => routeOf(locale, href))
    const expectedLabels = ['features', 'models', 'prompts', 'skills', 'pricing', 'quickstart'].map((key) => content.nav[key])
    expect(JSON.stringify(links.map((link) => link.href)) === JSON.stringify(expectedHrefs), `${tag} ${name}: top bar links are ${expectedHrefs.join(' ')} (found ${links.map((link) => link.href).join(' ')})`)
    expect(JSON.stringify(links.map((link) => link.text)) === JSON.stringify(expectedLabels), `${tag} ${name}: top bar labels are ${expectedLabels.join(' / ')} (found ${links.map((link) => link.text).join(' / ')})`)
    const current = links.filter((link) => link.current)
    expect(current.length === 1 && current[0].text === content.nav[sample.key], `${tag} ${name}: exactly the ${sample.key} item is highlighted`)
    expect(!/href="\/open"|#community/.test(nav), `${tag} ${name}: the open-source and community links stay out of the top bar`)
  }

  // ---- 面包屑：库首页以外的页面都有，最后一项是本页且不带链接，结构化数据里是同一份 ----
  for (const [name, sample, depth] of [['model', SAMPLE.model, 4], ['effect', SAMPLE.effect, 3], ['shot', SAMPLE.shot, 4], ['expressions', SAMPLE.expressions, 3], ['method', SAMPLE.method, 4], ['recipe', SAMPLE.recipe, 4], ['modelIndex', SAMPLE.modelIndex, 2], ['skillIndex', SAMPLE.skillIndex, 2]]) {
    const html = pageOf(locale, sample)
    const crumbs = /<nav class="crumbs" aria-label="breadcrumb"><ol>([\s\S]*?)<\/ol><\/nav>/.exec(html)?.[1]
    expect(crumbs, `${tag} ${name}: breadcrumb exists`)
    const items = [...crumbs.matchAll(/<li>([\s\S]*?)<\/li>/g)].map((match) => match[1])
    expect(items.length === depth, `${tag} ${name}: breadcrumb has ${depth} levels (found ${items.length})`)
    expect(items[0].includes(`href="${homeOf(locale)}"`) && items[0].includes(copy.crumbHome), `${tag} ${name}: first crumb is Home`)
    expect(/^<span aria-current="page">[^<]+<\/span>$/.test(items.at(-1)), `${tag} ${name}: last crumb is the page itself, not a link`)
    const listed = /"@type":"BreadcrumbList"[\s\S]*?"itemListElement":(\[[\s\S]*?\])(?:,"|\})/.exec(html)
    expect(listed && count(listed[1], /"@type":"ListItem"/g) === depth, `${tag} ${name}: the structured data breadcrumb has the same ${depth} levels`)
  }

  // ---- 模型库首页与模型对比页：有卡片，数量跟模型页一一对应，卡片都带可点的链接 ----
  const modelIndex = pageOf(locale, SAMPLE.modelIndex)
  const cards = count(modelIndex, /<a class="(?:media-)?card" href="[^"]+"/g)
  const modelPages = countFiles(`${prefix}/models`, new Set(['compare.html']))
  expect(cards > 0, `${tag} model library has cards`)
  expect(cards === modelPages, `${tag} model library lists exactly the models that have a page (${cards} cards, ${modelPages} pages)`)
  expect(count(modelIndex, /<article class="card"/g) === 0, `${tag} model library has no empty, unlinked cards (only models with an intro are listed)`)
  expect(count(modelIndex, /<button type="button" class="button" id="(?:video|image)" data-kind-pick=/g) === 2, `${tag} model library has the video and image filter buttons (model pages link to #video / #image)`)
  expect(count(modelIndex, /<input type="search"/g) === 1, `${tag} model library has the search box`)
  expect(modelIndex.includes(`href="${routeOf(locale, '/models/compare')}"`), `${tag} model library links to the comparison hub`)
  const comparePage = read(`${prefix}/models/compare.html`)
  expect(comparePage.includes('id="video-matrix"') && comparePage.includes('id="image-matrix"'), `${tag} comparison hub renders video and image matrices`)
  expect(comparePage.includes('"@type":"FAQPage"'), `${tag} comparison hub emits FAQPage JSON-LD`)

  // ---- 单个模型页（v2 方案 A「作品在前」）：首屏、目录、分数图、提示词复制卡、价格表、收进详细介绍的完整能力表、一行出处与核对日期 ----
  const model = pageOf(locale, SAMPLE.model)
  expect(model.includes('data-board="model.hero"') && model.includes('data-board="model.sticky-toc"'), `${tag} model page renders v2 hero and sticky TOC`)
  const detailsSection = /<section class="block" aria-labelledby="details"[\s\S]*?<\/section>/.exec(model)?.[0] ?? ''
  const specList = /<dl class="spec-rows">([\s\S]*?)<\/dl>/.exec(detailsSection)?.[1] ?? ''
  expect(specList, `${tag} model page tucks the full capability table inside #details`)
  const rowLabels = [...specList.matchAll(/<div><dt>([^<]+)<\/dt>/g)].map((match) => match[1])
  expect(rowLabels.length >= 4, `${tag} capability table has rows (found ${rowLabels.length})`)
  expect(rowLabels[0] === copy.model.rows.can, `${tag} capability table starts with "${copy.model.rows.can}"`)
  expect(rowLabels.at(-1) === copy.model.rows.vendors, `${tag} capability table ends with "${copy.model.rows.vendors}" (which providers can connect it)`)
  expect(count(specList, /<dd>(?:<span>[^<]+<\/span>)+<\/dd>/g) === rowLabels.length, `${tag} every capability row has at least one value`)
  expect(model.includes('id="scores"') && model.includes('id="evaluation"') && count(model, /<svg viewBox="/g) >= 2, `${tag} benchmarked model page renders SVG score charts and preserves #evaluation anchor`)
  expect(model.includes('id="prompts"') && model.includes('data-copy="prompt-kling-3-0-1"') && model.includes('id="prompt-kling-3-0-1"'), `${tag} model page renders a copyable prompt card`)
  expect(model.includes('data-model-price-table') && model.includes('id="price"'), `${tag} priced model page renders the price table`)
  const sources = /<section class="block fine-print" id="sources"[^>]*>([\s\S]*?)<\/section>/.exec(model)?.[1] ?? ''
  expect(count(sources, /<a href="https?:\/\/[^"]+" target="_blank" rel="noreferrer">/g) >= 1, `${tag} model page lists at least one official source link`)
  expect(/\b2026-\d{2}-\d{2}\b/.test(sources), `${tag} model page sources line shows when it was last checked`)
  expect(model.includes('id="in-nomi"') && model.includes('data-download-nomi'), `${tag} model page leads to the download`)

  const h3 = read(`${prefix}/models/minimax-h3.html`)
  expect(h3.includes('data-board="model.works-wall"') && /<video muted loop playsinline preload="none"/.test(h3) && !h3.includes('<iframe'), `${tag} minimax-h3 renders the self-hosted works wall and no third-party player`)

  // ---- 提示词类目页：每条一张卡，抄得到原文、点得进它自己那页；单条页带署名、许可证全文，要换的词标色 ----
  const effect = pageOf(locale, SAMPLE.effect)
  const entries = [...effect.matchAll(/<article class="media-card prompt-card" id="[^"]+"[\s\S]*?<\/article>/g)].map((match) => match[0])
  expect(entries.length > 1 && entries.every((entry) => /data-copy-text="[^"]{20,}"/.test(entry)), `${tag} every prompt card copies its full text (${entries.length} cards)`)
  for (const entry of entries) {
    const href = /<a class="prompt-card-link"[^>]* href="([^"]+)"/.exec(entry)?.[1] ?? ''
    expect(href.startsWith(routeOf(locale, '/prompts/')) && fs.existsSync(path.join(root, `marketing${href}.html`)), `${tag} prompt card leads to its own page: ${href}`)
  }
  expect(effect.includes(`<span class="copy-idle">${copy.copy}</span><span class="copy-done">${copy.copied}</span>`), `${tag} copy button has its idle and done labels`)
  const shot = pageOf(locale, SAMPLE.shot)
  expect(shot.includes('<mark class="slot">'), `${tag} prompt page highlights the {slots} to fill in`)
  const attribution = /<aside class="attribution"[\s\S]*?<\/aside>/.exec(shot)?.[0] ?? ''
  expect(attribution.includes('<dd>MIT</dd>'), `${tag} MIT prompt page names its license`)
  expect(attribution.includes('https://github.com/jnMetaCode/ai-shortfilm-prompts/'), `${tag} MIT prompt page links the upstream repository`)
  expect(attribution.includes('jnMetaCode'), `${tag} MIT prompt page credits the author`)
  expect(attribution.includes('<details class="license-text">') && attribution.includes('MIT License'), `${tag} MIT prompt page carries the full license text`)

  // ---- 开源广告配方（CC-BY-4.0，一条一页，类目页的卡片直接指它）：署名、许可证、全文、可复制的配方块；Nomi 自己的技能（AGPL）不重复许可证全文 ----
  const recipe = pageOf(locale, SAMPLE.recipe)
  const recipeAttribution = /<aside class="attribution"[\s\S]*?<\/aside>/.exec(recipe)?.[0] ?? ''
  expect(recipeAttribution.includes('<dd>CC-BY-4.0</dd>') && recipeAttribution.includes('LichAmnesia'), `${tag} CC-BY recipe credits its author and license`)
  expect(recipeAttribution.includes('<details class="license-text">') && recipeAttribution.includes('Creative Commons Attribution 4.0'), `${tag} CC-BY recipe carries the full license text`)
  expect(recipe.includes('data-copy="prompt-en" data-copy-text="') && recipe.includes('<pre class="prompt-text" id="prompt-en"'), `${tag} recipe entry is a copyable prompt block`)
  const method = pageOf(locale, SAMPLE.method)
  const methodAttribution = /<aside class="attribution"[\s\S]*?<\/aside>/.exec(method)?.[0] ?? ''
  expect(methodAttribution.includes('<dd>AGPL-3.0-only</dd>') && !methodAttribution.includes('license-text'), `${tag} Nomi's own skill names AGPL-3.0-only without repeating the license text`)
  expect(method.includes('class="toc"'), `${tag} method skill page has its table of contents`)
  expect(count(/<section class="block" aria-label="(?:怎么用|How to use it)">[\s\S]*?<\/section>/.exec(method)?.[0] ?? '', /<article class="card">/g) === 2, `${tag} skill page explains how to use it in Nomi and elsewhere`)

  // ---- 提示词库与技能库首页 ----
  const promptIndex = pageOf(locale, SAMPLE.promptIndex)
  expect(count(promptIndex, /<section class="block" id="(?:effects|collections)"/g) === 2 && new RegExp(`<a class="(?:media-)?card" id="expressions" href="${routeOf(locale, '/prompts/expressions')}"`).test(promptIndex), `${tag} prompt library has effects, expression presets and open-source collections`)
  const collectionCards = count(promptIndex.slice(promptIndex.indexOf('id="collections"')), /<(?:a|article) class="card"/g)
  const expectedCollections = JSON.parse(read('marketing/data/site-data.json')).collections.length
  expect(collectionCards === expectedCollections, `${tag} prompt library lists all open-source collections (expected ${expectedCollections}, found ${collectionCards})`)
  expect(count(pageOf(locale, SAMPLE.skillIndex), /<a class="(?:media-)?card(?: is-extra)?" href="[^"]*\/skills\/[^"]+"/g) === countFiles(`${prefix}/skills`), `${tag} skill library has one linked card per skill page`)
  const expressions = /<main[\s\S]*<\/main>/.exec(pageOf(locale, SAMPLE.expressions))?.[0] ?? ''
  const presets = count(expressions, /<article class="media-card prompt-card" id="[^"]+"/g)
  expect(presets > 0 && count(expressions, /<button class="button copy-button"/g) === presets, `${tag} every expression preset can be copied`)

  // ---- 窄屏版式（真截图里看出来的三个坑）：英文导航最宽、约 820px 才放得下，菜单按钮得在 860px 以下才出现，
  //      否则平板竖屏上「Get started」折两行、语言按钮被挤成竖条；档案卡里的长句（声音一行）和合集卡上不带空格的仓库名要能换行 ----
  const css = [...model.matchAll(/<style>([\s\S]*?)<\/style>/g)].map((match) => match[1]).join('\n')
  const menuBreakpoint = Number(/@media \(max-width: (\d+)px\) \{\s*\.menu-toggle \{ display: inline-flex; \}/.exec(css)?.[1])
  expect(menuBreakpoint >= 860, `${tag} the menu button shows from 860px down so the longest (English) top bar never wraps (found ${Number.isFinite(menuBreakpoint) ? `${menuBreakpoint}px` : 'no menu breakpoint'})`)
  expect(!/\.spec-rows dd span \{[^}]*white-space:\s*nowrap/.test(css), `${tag} capability card values may wrap, so a long sentence stays inside the card on a phone`)
  expect(/\.card-text \{[^}]*overflow-wrap:\s*anywhere/.test(css), `${tag} card text breaks inside long unbroken names such as a repository path`)

  // ---- 页脚：三个库、功能、价格、上手、更新日志与社区入口都在；更新日志单一真源，不再保留外链「更新说明 / Release notes」 ----
  const footerFull = /<footer class="footer"[\s\S]*?<\/footer>/.exec(model)?.[0] ?? ''
  const footer = /<nav class="footer-links"[\s\S]*?<\/nav>/.exec(footerFull)?.[0] ?? ''
  for (const route of ['/features', '/models', '/prompts', '/skills', '/pricing', '/quickstart', '/changelog']) {
    expect(footer.includes(`href="${routeOf(locale, route)}"`), `${tag} footer links ${route}`)
  }
  expect(footer.includes(`href="${homeOf(locale)}#community"`), `${tag} footer links community`)
  expect(!footerFull.includes('https://github.com/aqm857886159/Nomi/releases"'), `${tag} footer omits duplicate GitHub Releases link`)
  expect(!footerFull.includes('>更新说明<') && !footerFull.includes('>Release notes<'), `${tag} footer omits duplicate release-notes label`)
}

// ---- 有自家样片页就必须有封面：launches 记录里有成片的模型，模型库清单里要有它的卡，卡上的图是那条记录的 poster ----
const launchesDir = path.join(root, 'marketing/content/launches')
const launches = (fs.existsSync(launchesDir) ? fs.readdirSync(launchesDir).filter((name) => name.endsWith('.json')) : [])
  .map((name) => JSON.parse(fs.readFileSync(path.join(launchesDir, name), 'utf8')))
  .filter((launch) => launch.sample?.clip?.src && launch.sample.clip.poster)
for (const listPage of ['marketing/models.html', 'marketing/en/models.html', 'marketing/ja/models.html']) {
  const html = read(listPage)
  for (const { slug, sample } of launches) {
    const opening = new RegExp(`href="(?:/(?:en|ja))?/models/${slug}"[^>]*>(?:<div class="card-media"><img src="([^"]*)")?`, 'g')
    const covers = [...html.matchAll(new RegExp(`<a class="(?:media-)?card[^"]*"[^>]*?${opening.source}`, 'g'))].map((match) => match[1])
    expect(covers.length > 0, `${listPage}: ${slug} has its own sample page but no card in the model list`)
    expect(covers.every((src) => src === sample.clip.poster), `${listPage}: ${slug} has its own sample page but its card cover is not that poster (${sample.clip.poster})`)
  }
}

console.log('MARKETING LIBRARIES STATIC PASS')
