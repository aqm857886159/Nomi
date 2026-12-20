import fs from 'node:fs'
import { formatExpiry, fillTemplate, versionedAsset } from './community-qr.mjs'
import { contentByLocale, homeShot } from './content.mjs'
import { renderDownloadBand } from './library/common.mjs'
import { buildMetadata } from './metadata.mjs'
import { PRICE_CHECKED, demoPriceOptions, renderPriceTable } from './prices.mjs'
import { escapeAttr, escapeText, externalAttrs, localizedPath, otherLocale, renderDocument, renderDownloadOptions } from './shell.mjs'
import { pageCss } from './styles.mjs'

// 首页：A 稿「片场暗房」（D-1207-site-style-a）。顺序是 首屏 → 宣传片位 → 01 价格 → 02 是你的 → 03 好用 → 下载 → 社区。
// 首页上的每句话、每个数字都要在事实卡（nomi_growth/video/2026-12-06-film-facts.md）或仓库真源里找得到出处，
// 对照表见 docs/plan/2026-12-07-site-style-a.md。

/** 某个页面在某种语言下的地址：唯一来源是 content.mjs 里的 path（hreflang 互指、语言切换都从这里读）。 */
const pagePath = (pageKey, locale) => (pageKey === 'home' ? contentByLocale[locale].path : contentByLocale[locale].quickstart.path)

/** 官网静态文件在不在仓库里（宣传片位按它决定出不出播放键 / 循环底片）。 */
const siteFileExists = (publicPath) => fs.existsSync(new URL(`../../marketing${publicPath}`, import.meta.url))

// 标题的手动分行用块级 span、不用 <br>：Chromium 对带强制断行的块不做 text-wrap: balance，每行各自成块才各自平衡。
const lines = (parts) => parts.map((part) => `<span class="title-line">${escapeText(part)}</span>`).join('')

const shotImg = (shot, alt, { eager = false } = {}) => `<img src="${escapeAttr(shot.src)}" alt="${escapeAttr(alt)}" width="${shot.width}" height="${shot.height}"${eager ? ' fetchpriority="high"' : ' loading="lazy"'} decoding="async" />`

function renderHero(content, shared) {
  const hero = content.hero
  return `<section class="hero" id="top">
  <div class="wrap">
    <p class="eyebrow">${escapeText(hero.eyebrow)}</p>
    <h1>${lines(hero.titleLines)}</h1>
    <p class="lede">${escapeText(hero.lede)}</p>
    <div class="hero-actions">
      <a class="button primary" data-download-nomi href="#download-options">${escapeText(hero.download)}</a>
      <a class="button quiet" data-github-hero href="${escapeAttr(shared.repositoryUrl)}" ${externalAttrs}>${escapeText(hero.github)}</a>
    </div>
    <p class="mac-download-note">${escapeText(hero.macNotice)} <a href="#download-options" data-open-dialog="download-dialog">${escapeText(hero.macInstallHelp)}</a></p>
  </div>
</section>`
}

/**
 * 宣传片位：海报永远在（预加载、首屏最大的图）。片子文件进了仓库才出对应的东西：
 * 循环底片 → 静音循环盖在海报上；本语言的整片 → 正中的播放键（不开脚本时它就是指向片子的链接）。都没有就只放海报。
 */
function renderFilm(content, shared, locale, poster, fileExists) {
  const film = shared.promoFilm[locale]
  const loopSrc = typeof shared.promoLoop === 'string' ? shared.promoLoop : shared.promoLoop?.[locale]
  const loop = loopSrc && fileExists(loopSrc)
    ? `<video class="film-loop" data-film-loop src="${escapeAttr(loopSrc)}" muted loop playsinline preload="none" width="${poster.width}" height="${poster.height}" aria-hidden="true"></video>`
    : ''
  const hasFilm = Boolean(film && fileExists(film))
  const play = hasFilm
    ? `<a class="film-play" data-film-play href="${escapeAttr(film)}" aria-label="${escapeAttr(content.hero.play)}"><svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M8 5l11 7-11 7z" /></svg><span class="film-play-text">${escapeText(content.hero.play)}</span></a>`
    : ''
  const bar = hasFilm
    ? `<div class="film-bar" data-film-bar><span class="film-bar-meta">${escapeText(content.hero.filmMetaBadge)}</span><a class="film-direct" href="${escapeAttr(film)}">${escapeText(content.hero.filmDirect)}</a></div>`
    : ''
  // 活演示：真实的 Nomi 画布（生产组件 + 应用自带示例项目），构建产物在 /assets/demo/（嵌入件，和它替掉的视频一样算素材，不算页面）。产物不在就不挂，只留海报和整片。
  const liveDemoSrc = '/assets/demo/site-demo.html'
  const liveDemo = fileExists(liveDemoSrc)
    ? ` data-live-demo="${escapeAttr(`${liveDemoSrc}?lang=${locale === 'en' ? 'en' : 'zh'}&scheme=dark`)}" data-live-demo-title="${escapeAttr(content.hero.liveDemoTitle)}"`
    : ''
  return `<section class="film-slot" id="film" aria-label="${escapeAttr(content.hero.filmLabel)}">
  <div class="wrap">
    <div class="film-frame" data-film-frame${liveDemo}>${shotImg(poster, content.hero.posterAlt, { eager: true })}${loop}${play}</div>${bar}
  </div>
</section>`
}

function videoGraph(content, shared, locale, poster, pageUrl) {
  return {
    '@type': 'VideoObject',
    '@id': `${pageUrl}#film-video`,
    name: content.hero.filmMetaTitle,
    description: content.hero.filmMetaDesc,
    thumbnailUrl: `${shared.siteUrl}${poster.src}`,
    contentUrl: `${shared.siteUrl}${shared.promoFilm[locale]}`,
    embedUrl: `${pageUrl}#film`,
    uploadDate: '2026-12-09T00:00:00Z',
    duration: 'PT1M30S',
    inLanguage: locale,
  }
}

function renderPrice(content, locale) {
  const price = content.price
  return `<section class="block" id="price" aria-labelledby="price-title">
  <div class="wrap split">
    <div class="stack">
      <p class="section-label">${escapeText(price.label)}</p>
      <h2 id="price-title">${lines(price.titleLines)}</h2>
      <p class="body">${escapeText(price.body)}</p>
      <figure class="shot">${shotImg(homeShot('price', locale), price.shotAlt)}</figure>
    </div>
    <div>${renderPriceTable(locale)}<a class="more-link" href="${escapeAttr(localizedPath(locale, '/pricing'))}">${escapeText(price.more)} →</a></div>
  </div>
</section>`
}

function renderYours(content, shared, locale) {
  const yours = content.yours
  const ways = yours.ways.map((way) => {
    const visual = way.id === 'comfyui'
      ? `<a class="repo-box" href="${escapeAttr(shared.repositoryUrl)}" ${externalAttrs} aria-label="${escapeAttr(yours.repoLabel)}">${escapeText(shared.repositoryUrl.replace(/^https:\/\//, ''))} · ${escapeText(shared.licenseName.replace(/-only$/, ''))}</a>`
      : shotImg(homeShot(way.id, locale), way.shotAlt)
    return `<article class="way" id="way-${escapeAttr(way.id)}"><h3>${escapeText(way.title)}</h3><p>${escapeText(way.body)}</p>${visual}</article>`
  }).join('\n      ')
  return `<section class="block" id="open" aria-labelledby="open-title">
  <div class="wrap">
    <div class="stack section-head">
      <p class="section-label">${escapeText(yours.label)}</p>
      <h2 id="open-title">${lines(yours.titleLines)}</h2>
      <p class="body">${escapeText(yours.body)}</p>
    </div>
    <div class="ways">
      ${ways}
    </div>
  </div>
</section>`
}

function renderCanvasDemo(content, locale) {
  const demo = content.flow.demo
  const capsuleNote = demo.capsuleNote.replace('{date}', PRICE_CHECKED)
  const models = demoPriceOptions(locale)
  const initial = models.find((model) => model.id === demo.nodes[0].defaultModel) ?? models[0]
  const nodes = demo.nodes.map((node, index) => `<button class="demo-node${index === 0 ? ' active' : ''}" type="button" data-demo-node data-node-id="${escapeAttr(node.id)}" data-default-model="${escapeAttr(node.defaultModel)}" data-duration="${node.durationSeconds}" data-mode="${escapeAttr(node.mode)}" data-prompt="${escapeAttr(node.prompt)}" aria-pressed="${index === 0 ? 'true' : 'false'}">
        <span class="demo-node-head"><span class="demo-node-tag">${escapeText(node.tag)}</span><span class="demo-node-title">${escapeText(node.title)}</span></span>
        <img src="${escapeAttr(node.shot)}" alt="${escapeAttr(node.alt)}" width="480" height="270" loading="lazy" decoding="async" draggable="false" />
        <span class="demo-node-foot">${escapeText(node.mode)}</span>
      </button>`).join('\n      ')
  const options = models.map((model) => `<option value="${escapeAttr(model.id)}"${model.id === initial.id ? ' selected' : ''}>${escapeText(model.label)}</option>`).join('')
  return `<div class="demo-canvas" data-demo-canvas>
    <div class="demo-topbar">
      <div>
        <p class="demo-eyebrow">${escapeText(demo.eyebrow)}</p>
        <p class="demo-title">${escapeText(demo.title)}</p>
      </div>
      <button class="button quiet small demo-reset" type="button" data-demo-reset>${escapeText(demo.reset)}</button>
    </div>
    <div class="demo-stage" data-demo-stage>
      ${nodes}
    </div>
    <div class="demo-composer">
      <div class="demo-prompt-wrap">
        <span class="demo-prompt-label">${escapeText(demo.promptLabel)}</span>
        <p class="demo-prompt" data-demo-prompt>${escapeText(demo.nodes[0].prompt)}</p>
      </div>
      <div class="demo-bar">
        <label class="demo-field">
          <span class="visually-hidden">${escapeText(demo.modelLabel)}</span>
          <select class="demo-select" data-demo-model aria-label="${escapeAttr(demo.modelLabel)}">${options}</select>
        </label>
        <span class="demo-chip" data-demo-mode>${escapeText(demo.nodes[0].mode)}</span>
        <span class="demo-capsule" data-demo-capsule title="${escapeAttr(capsuleNote)}">${escapeText(demo.capsuleFallback)}</span>
        <button class="button primary small demo-generate" type="button" data-demo-generate>${escapeText(demo.generateLabel)} ↑</button>
      </div>
      <p class="demo-capsule-note">${escapeText(capsuleNote)}</p>
      <div class="demo-open-nomi" data-demo-open-nomi hidden>
        <div>
          <strong>${escapeText(demo.openTitle)}</strong>
          <p>${escapeText(demo.openBody)}</p>
        </div>
        <div class="demo-open-actions">
          <a class="button primary small" data-download-nomi href="#download-options">${escapeText(demo.openCta)}</a>
          <a class="button quiet small" href="${escapeAttr(localizedPath(locale, '/quickstart'))}">${escapeText(demo.openGuide)}</a>
        </div>
      </div>
    </div>
  </div>`
}

function renderFlow(content, locale) {
  const flow = content.flow
  return `<section class="block" id="features" aria-labelledby="features-title">
  <div class="wrap">
    <div class="stack section-head">
      <p class="section-label">${escapeText(flow.label)}</p>
      <h2 id="features-title">${lines(flow.titleLines)}</h2>
      <p class="body">${escapeText(flow.body)}</p>
    </div>
    ${renderCanvasDemo(content, locale)}
    <figure class="flow-shot">${shotImg(homeShot('canvas', locale), flow.shotAlt)}</figure>
    <a class="more-link" href="${escapeAttr(localizedPath(locale, '/features'))}">${escapeText(flow.more)} →</a>
  </div>
</section>`
}

// 两张码卡同尺寸（码 176px、白底）；群码过期后只剩维护者码卡放大。过期态只有一个标记 data-expired：
// 构建时已过期就直接输出它（且不带群码卡），没过期则由页面脚本在到期当天 00:00（北京时间）置上，样式同一套。
function renderQrRow(c, shared, locale) {
  const expired = shared.groupQrExpired ?? false
  const { src, expires } = shared.groupQr
  const date = formatExpiry(expires, locale)
  const img = (source, alt) => `<img src="${escapeAttr(versionedAsset(source))}" alt="${escapeAttr(alt)}" width="176" height="176" loading="lazy" decoding="async" />`
  const groupCard = expired ? '' : `
        <figure class="qr-card" id="community-qr" data-group-qr data-expires="${escapeAttr(expires)}">${img(src, c.groupAlt)}<figcaption><strong>${escapeText(c.groupTitle)}</strong><span>${escapeText(c.groupScan)}</span><span>${escapeText(fillTemplate(c.groupValid, { date }))}</span></figcaption></figure>`
  return `<div class="qr-row" data-community-qr data-expired="${expired}">${groupCard}
        <figure class="qr-card" data-author-qr>${img(shared.authorQr, c.authorAlt)}<figcaption class="qr-live"><strong>${escapeText(c.authorTitle)}</strong><span>${escapeText(shared.wechatId)}</span><span>${escapeText(c.authorAdd)}</span></figcaption><figcaption class="qr-lapsed"><strong>${escapeText(c.expiredTitle)}</strong><span>${escapeText(fillTemplate(c.expiredSub, { wechatId: shared.wechatId }))}</span></figcaption></figure>
      </div>`
}

function renderCommunity(content, shared, locale) {
  const c = content.community
  return `<section class="block" id="community" aria-labelledby="community-title">
  <div class="wrap">
    <div class="community-grid">
      <div class="stack">
        <p class="section-label">${escapeText(c.label)}</p>
        <h2 id="community-title">${escapeText(c.title)}</h2>
        <p class="body">${escapeText(c.description)}</p>
      </div>
      ${renderQrRow(c, shared, locale)}
    </div>
    <div class="link-row">
      <a class="button quiet" href="${escapeAttr(shared.repositoryUrl)}" ${externalAttrs}>GitHub</a>
      <a class="button quiet" href="${escapeAttr(shared.discussionUrl)}" ${externalAttrs}>${escapeText(c.discussion)}</a>
      <a class="button quiet" href="${escapeAttr(shared.issuesUrl)}" ${externalAttrs}>${escapeText(c.issues)}</a>
      <a class="button quiet" href="${escapeAttr(shared.bilibiliUrl)}" ${externalAttrs}>${escapeText(c.bilibili)}</a>
    </div>
    <div class="teams">
      <div><h3>${escapeText(c.teamsTitle)}</h3><p>${escapeText(c.teamsDescription)}</p></div>
      <div class="link-row">
        <span class="teams-wechat">${escapeText(fillTemplate(c.teamsWechat, { wechatId: shared.wechatId }))}</span>
        <a class="button quiet" href="${escapeAttr(shared.businessUrl)}" ${externalAttrs}>${escapeText(c.submit)}</a>
      </div>
    </div>
  </div>
</section>`
}

function renderQuickstartMain(content, shared, version) {
  const q = content.quickstart
  const steps = q.steps.map((step) => {
    const aside = step.id === 'install'
      ? `<div><p class="latest"><span data-latest-version>v${escapeText(version)}</span></p><div class="download-options">${renderDownloadOptions(content)}</div><p class="tip">${escapeText(q.installTip)}</p></div>`
      : `<div class="shot"><img src="${escapeAttr(step.image)}" alt="${escapeAttr(step.imageAlt)}" width="1920" height="1080" loading="lazy" decoding="async" /></div>`
    return `<li class="step" id="step-${escapeAttr(step.id)}">
      <div>
        <p class="step-label">${escapeText(step.label)}</p>
        <h2>${escapeText(step.title)}</h2>
        <p>${escapeText(step.description)}</p>
      </div>
      ${aside}
    </li>`
  }).join('\n')
  const faq = q.faq.map((item) => `<details><summary>${escapeText(item.question)}</summary><p>${escapeText(item.answer)}</p></details>`).join('')
  const locale = content.htmlLang
  // 「我想做 X」与「卡住了」是原一页手册里最有用的两块（2026-09-28 并进来，手册页跳转到这里）。
  const routes = q.routes.map((route) => `<article class="route" id="route-${escapeAttr(route.id)}">
      <h3>${escapeText(route.title)}</h3>
      <p>${escapeText(route.body)}</p>
      ${route.link ? `<a href="${escapeAttr(localizedPath(locale, route.link))}">${escapeText(route.linkLabel)} →</a>` : ''}
    </article>`).join('\n')
  const gotchas = q.gotchas.map((item) => `<details id="stuck-${escapeAttr(item.id)}"><summary>${escapeText(item.title)}</summary><p>${escapeText(item.body)}</p></details>`).join('')
  const next = q.next.map((item) => `<a class="button quiet" href="${escapeAttr(localizedPath(locale, item.path))}">${escapeText(item.label)}</a>`).join('')
  return `<section class="qs-hero">
  <div class="wrap">
    <p class="eyebrow">${escapeText(q.eyebrow)}</p>
    <h1 class="display"><span>${escapeText(q.titleLead)}</span> <em>${escapeText(q.titleEmphasis)}</em></h1>
    <p class="lede">${escapeText(q.lede)}</p>
  </div>
</section>
<section class="block qs-steps">
  <div class="wrap">
    <ol class="steps">${steps}</ol>
    <div class="block-head faq-head" id="routes"><h2>${escapeText(q.routesTitle)}</h2></div>
    <div class="routes">${routes}</div>
    <div class="block-head faq-head" id="stuck"><h2>${escapeText(q.gotchasTitle)}</h2></div>
    <div class="faq">${gotchas}</div>
    <div class="block-head faq-head"><h2>${escapeText(q.faqTitle)}</h2></div>
    <div class="faq">${faq}</div>
    <div class="block-head faq-head"><h2>${escapeText(q.nextTitle)}</h2></div>
    <div class="next-links">${next}<a class="button quiet" href="${escapeAttr(shared.mcpGuideUrl)}" ${externalAttrs}>${escapeText(q.mcpGuide)} ↗</a></div>
  </div>
</section>`
}

const faqGraph = (faq, canonical) => ({
  '@type': 'FAQPage',
  '@id': `${canonical}#faq`,
  mainEntity: faq.map((item) => ({
    '@type': 'Question',
    name: item.question,
    acceptedAnswer: { '@type': 'Answer', text: item.answer },
  })),
})

function renderPage(locale, runtimeFacts, pageKey) {
  const content = contentByLocale[locale]
  if (!content) throw new Error(`Unknown marketing locale: ${locale}`)
  const heroPoster = homeShot('poster', locale)
  // 测试可以传 runtimeFacts.siteFileExists 换掉「看仓库里有没有这个文件」，验证片子到了以后的样子。
  const fileExists = runtimeFacts.siteFileExists ?? siteFileExists
  const pageUrl = `${runtimeFacts.siteUrl}${pagePath(pageKey, locale)}`
  const filmFile = runtimeFacts.promoFilm[locale]
  const page = {
    path: pagePath(pageKey, locale),
    htmlLang: content.htmlLang,
    ogLocale: content.ogLocale,
    meta: pageKey === 'home' ? content.meta : content.quickstart.meta,
    alternates: { 'zh-CN': pagePath(pageKey, 'zh-CN'), en: pagePath(pageKey, 'en') },
    // 快速上手页上看得见的「常见问题」，原样标成 FAQPage；首页宣传片存在时附带 VideoObject 供搜索索引。
    graph: pageKey === 'quickstart'
      ? [faqGraph(content.quickstart.faq, pageUrl)]
      : (filmFile && fileExists(filmFile) ? [videoGraph(content, runtimeFacts, locale, heroPoster, pageUrl)] : []),
  }
  const main = pageKey === 'home'
    ? [
        renderHero(content, runtimeFacts),
        renderFilm(content, runtimeFacts, locale, heroPoster, fileExists),
        renderPrice(content, locale),
        renderYours(content, runtimeFacts, locale),
        renderFlow(content, locale),
        renderDownloadBand(locale, { id: 'download' }),
        renderCommunity(content, runtimeFacts, locale),
      ].join('\n')
    : renderQuickstartMain(content, runtimeFacts, runtimeFacts.version)
  return renderDocument({
    locale,
    pageKey,
    runtimeFacts,
    metadata: buildMetadata(locale, page, runtimeFacts),
    css: pageCss(pageKey),
    main,
    alternateHref: pagePath(pageKey, otherLocale(locale)),
    heroPoster: pageKey === 'home' ? heroPoster.src : undefined,
  })
}

export function renderHomepage(locale, runtimeFacts) {
  return renderPage(locale, runtimeFacts, 'home')
}

export function renderQuickstart(locale, runtimeFacts) {
  return renderPage(locale, runtimeFacts, 'quickstart')
}
