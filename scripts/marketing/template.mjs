import { FILMS, filmAssets, renderFilmDisclosure, renderFilmFrame, renderWatchFilmLink, siteMediaExists } from './films.mjs'
import { localizedRoutes } from './routes.mjs'
import { formatExpiry, fillTemplate, versionedAsset } from './community-qr.mjs'
import { contentByLocale, homeShot, homeStill } from './content.mjs'
import { homeQuestions } from './faq-page.mjs'
import { buildMetadata } from './metadata.mjs'
import { note } from './note.mjs'
import { renderPriceTable } from './prices.mjs'
import { LIVE_DEMO_ENTRY } from '../check-site-live-demos.mjs'
import { escapeAttr, escapeText, externalAttrs, localizedPath, otherLocale, renderDocument, renderDownloadChooser, renderFaqList, renderTurns, titleTurns } from './shell.mjs'
import { siteFilmDurationIso } from './site-films-manifest.mjs'
import { baseCss, homeCss } from './styles.mjs'
import { compareEntry, lessonEntry, storyboardFilmLink } from './watch-pages.mjs'

// 首页的次序：这是什么、给谁用 → 真片子 → 按他干活的顺序一步放大一处 → 花多少钱 → 他会问的几个问题 → 社区 → 下载。
// 有响有静：首屏、分镜、改图、声音整宽放大画面，其余左边一句话、右边一张放大的图，都落在全站那两条左边线上；首屏不提「没签名」，那句话在他点下载时弹出来，配着怎么做。
// 字能引就引，不写第二份：片子和每一步的字来自 films.mjs，价钱来自 prices.mjs，问答来自 faq-page.mjs。

/** 某个页面在某种语言下的地址：唯一来源是 content.mjs 里的 path（hreflang 互指、语言切换都从这里读）。 */
const pagePath = (pageKey, locale) => (pageKey === 'home' ? contentByLocale[locale].path : contentByLocale[locale].quickstart.path)

/** 官网静态文件或在 R2 清单里登记的影片在不在（宣传片位按它决定出不出看片入口 / 循环底片）。 */
const siteFileExists = siteMediaExists

// 标题的手动分行用块级 span、不用 <br>：Chromium 对带强制断行的块不做 text-wrap: balance，每行各自成块才各自平衡。
// 行尾的逗号挂在行外（.hang），这一行的字才真的落在正中。
const lines = (parts) => parts.map((part) => `<span class="title-line">${escapeText(part).replace(/[，、]$/, '<span class="hang">$&</span>')}</span>`).join('')

const shotImg = (shot, alt, { eager = false } = {}) => `<img src="${escapeAttr(shot.src)}" alt="${escapeAttr(alt)}" width="${shot.width}" height="${shot.height}"${eager ? ' fetchpriority="high"' : ' loading="lazy"'} decoding="async" />`

// 日文页把首次安装步骤放在正文中，避免缩小操作说明的字号。
const installHelp = (content, html) => content.htmlLang === 'ja' ? `<p class="body">${html}</p>` : note(html)

/**
 * 官网活演示（src/siteDemo：真实的 Nomi 列表视图 + 应用自带示例项目，按脚本自动演示、访客一碰就接手）。
 * 由 build:site 现打包到 /assets/demo/（嵌入件，不算页面；产物不进仓库）。页面无条件挂上这两个属性——
 * 不按「文件在不在」分叉：产物缺了由 build:site 最后一步 check-live-demos 大声报红，不会悄悄少一块。
 * 框里原本的图就是海报：手机、省流量、没脚本时看到的就是它；宽屏滚到这里才挂 iframe 盖住它。
 */
function liveDemoAttrs(demo, locale, title) {
  const query = new URLSearchParams({ demo, lang: locale === 'zh-CN' ? 'zh' : 'en', scheme: 'dark' })
  return ` data-live-demo="${escapeAttr(`${LIVE_DEMO_ENTRY}?${query}`)}" data-live-demo-title="${escapeAttr(title)}"`
}

/**
 * 首屏：一句大字、一句小字、下载，下面整宽就是软件正在剪一条片。
 * 海报永远在（预加载、首屏最大的图），画面上不压字也不压播放键。片子登记了才出对应的东西：
 * 循环底片静音循环盖在海报上；本语言的整片点画面或点「看片子」就地播。都没有就只放海报。
 */
function renderHero(content, shared, locale, poster, filmSrc, fileExists) {
  const hero = content.hero
  const loopSrc = typeof shared.promoLoop === 'string' ? shared.promoLoop : shared.promoLoop?.[locale]
  const frame = renderFilmFrame({ poster, alt: hero.posterAlt, loopSrc, filmSrc: shared.promoFilm[locale], ariaLabel: hero.play, locale, eager: true, fileExists })
  return `<section class="page-hero home-hero centered" id="top">
  <div class="wrap">
    <h1 class="t-display">${lines(hero.titleLines)}</h1>
    ${renderTurns(hero.lede, 'lede')}
    <div class="actions">
      <a class="button primary" data-download-nomi href="#download-options">${escapeText(hero.download)}</a>${filmSrc ? `\n      ${renderWatchFilmLink({ filmSrc, label: hero.play })}` : ''}
    </div>
    <p class="meta platforms">${escapeText(hero.platforms)}</p>
    <div id="film" role="group" aria-label="${escapeAttr(hero.filmLabel)}">${frame}</div>
  </div>
</section>`
}

/** 真片子：三条并排。封面是成片里的画面，点一下就地播整片。 */
const HOME_FILMS = ['ember', 'apex', 'roast']

function renderFilms(content, locale, fileExists) {
  const films = HOME_FILMS.map((key) => {
    const copy = FILMS[key].copy[locale] ?? FILMS[key].copy.en
    const { full } = filmAssets(key, locale)
    const frameId = `film-${key}`
    const frame = renderFilmFrame({ id: frameId, poster: homeStill(`film-${key}`), alt: copy.title, filmSrc: full, ariaLabel: copy.watch, fileExists })
    const watch = fileExists(full) ? `<div class="actions">${renderWatchFilmLink({ filmSrc: full, targetId: frameId, label: copy.watch })}</div>` : ''
    return `<article class="stack">${frame}<h3>${titleTurns(copy.title)}</h3>${renderTurns(copy.body)}${watch}</article>`
  })
  return `<section class="block centered" aria-labelledby="films-title">
  <div class="wrap">
    <h2 id="films-title">${escapeText(content.films.title)}</h2>
    <p class="section-intro">${escapeText(content.films.body)}</p>
    <div class="card-grid">${films.join('')}</div>
  </div>
</section>`
}

/** 每一步放大一处：图来自哪条片子，字就用那条片子的一句话。wide = 整宽、大字。 */
const HOME_STEPS = [
  { id: 'script', film: 'river', feature: 'script-rewrite' },
  { id: 'storyboard', demo: 'list-view', wide: true },
  { id: 'reference', film: 'pelagic', feature: 'canvas-versions' },
  { id: 'layer', film: 'kite', feature: 'storyboard-table', wide: true },
  { id: 'sound', film: 'tempo', feature: 'timeline-audio', wide: true },
  { id: 'formats', film: 'polar', feature: 'timeline-send-to' },
]

function renderSteps(content, locale) {
  const flow = content.flow
  const guide = HOME_GUIDE_LINKS[locale]?.flowSteps
  const film = storyboardFilmLink(locale)
  const textLink = (path, label) => `<a class="text-link" href="${escapeAttr(localizedPath(locale, path))}">${escapeText(label)} →</a>`
  return HOME_STEPS.map((step) => {
    const copy = step.film ? (FILMS[step.film].copy[locale] ?? FILMS[step.film].copy.en) : null
    const title = copy ? titleTurns(copy.title) : lines(flow.titleLines)
    const text = `<p class="eyebrow">${escapeText(content.stepLabels[step.id])}</p>
      <h2${step.wide ? ' class="t-big"' : ''} id="step-${step.id}-title">${title}</h2>
      ${renderTurns(copy ? copy.body : flow.body)}
      <div class="actions">${copy
        ? textLink(`/features#${step.feature}`, copy.watch)
        : [textLink('/features', flow.more), guide ? textLink(guide.path, guide.label) : '', film ? textLink(film.path, film.label) : ''].join('')}</div>`
    const figure = copy
      ? `<figure class="shot">${shotImg(homeShot(`step-${step.id}`, locale), copy.posterAlt)}</figure>`
      : `<figure class="shot live-slot" data-board="home.flow-live-demo"${liveDemoAttrs(step.demo, locale, flow.liveDemoTitle)}>${shotImg(homeShot('live-demo', locale), flow.shotAlt)}</figure>`
    const attrs = `class="block${step.wide ? ' centered' : ''}" id="step-${step.id}" aria-labelledby="step-${step.id}-title"`
    if (step.wide) return `<section ${attrs}>
  <div class="wrap">
    <div class="words">${text}</div>
    ${figure}
  </div>
</section>`
    return `<section ${attrs}>
  <div class="wrap reading">
    <div class="words">${text}</div>
    ${figure}
  </div>
</section>`
  }).join('\n')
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
    uploadDate: locale === 'zh-CN' ? '2027-01-02T00:00:00Z' : '2026-12-29T00:00:00Z',
    duration: siteFilmDurationIso(shared.promoFilm[locale]),
    inLanguage: locale === 'ja' ? 'en' : locale,
  }
}

// 接单广告片指南目前只有中英两版（同分镜课、对比总表，日文页不接）。
const HOME_GUIDE_LINKS = {
  'zh-CN': {
    flowSteps: { path: '/docs/start/first-project', label: '从接活到交片，八步怎么走' },
  },
  en: {
    flowSteps: { path: '/docs/start/first-project', label: 'From client brief to final cut in 8 steps' },
  },
}

const QUICKSTART_GUIDE_ENTRIES = {
  'zh-CN': [
    { path: '/docs/start/first-project', label: '从接活到交片，八步怎么走' },
    { path: '/pricing', label: '每个模型的单价' },
    { path: '/docs/guides/send-to-jianying', label: '送进剪映接着剪' },
  ],
  en: [
    { path: '/docs/start/first-project', label: '8-step AI ad workflow' },
    { path: '/pricing', label: 'Price of each model' },
    { path: '/docs/guides/send-to-jianying', label: 'Send shots to Jianying' },
  ],
}

function renderCost(content, locale) {
  const { yours, price } = content
  return `<section class="block" id="price" aria-labelledby="price-title">
  <div class="wrap pair">
    <div class="words">
      <h2 id="price-title">${lines(yours.titleLines)}</h2>
      <p class="body">${escapeText(yours.body)}</p>
      <p class="body">${escapeText(yours.beforeYouPay)}</p>
    </div>
    <figure class="shot">${shotImg(homeShot('send-price', locale), yours.shotAlt)}</figure>
  </div>
</section>
<section class="block" aria-labelledby="same-models-title">
  <div class="wrap reading">
    <div class="words">
      <h2 id="same-models-title">${lines(price.titleLines)}</h2>
      <p class="body">${escapeText(price.body)}</p>
      <div class="actions"><a class="text-link" href="${escapeAttr(localizedPath(locale, '/pricing'))}">${escapeText(price.more)} →</a></div>
    </div>
    ${renderPriceTable(locale)}
  </div>
</section>`
}

function renderQuestions(content, locale) {
  return `<section class="block" id="questions" aria-labelledby="questions-title">
  <div class="wrap reading">
    <h2 id="questions-title">${escapeText(content.footer.faq)}</h2>
    <div class="stack">
      ${renderFaqList(homeQuestions(locale))}
      <a class="text-link" href="${escapeAttr(localizedPath(locale, '/faq'))}">${escapeText(content.questions.more)} →</a>
    </div>
  </div>
</section>`
}

/** 最后再放一次下载：一句大字，旁边是 Nomi。 */
function renderClosing(content) {
  const { closing, hero } = content
  return `<section class="block closing" id="download" aria-labelledby="download-title-home">
  <div class="wrap pair">
    <div class="words">
      <h2 class="t-big" id="download-title-home">${lines(closing.titleLines)}</h2>
      <div class="actions">
        <a class="button primary" data-download-nomi href="#download-options">${escapeText(hero.download)}</a>
        <span class="meta">${escapeText(hero.platforms)}</span>
      </div>
    </div>
    <div><figure class="shot">${shotImg(homeStill('nomi-window'), closing.alt)}</figure></div>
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
        <figure class="qr-card" id="community-qr" data-group-qr data-expires="${escapeAttr(expires)}">${img(src, c.groupAlt)}<figcaption><strong>${escapeText(c.groupTitle)}</strong><span>${escapeText(fillTemplate(c.groupValid, { date }))}</span></figcaption></figure>`
  return `<div class="qr-row" data-community-qr data-expired="${expired}">${groupCard}
        <figure class="qr-card" data-author-qr>${img(shared.authorQr, c.authorAlt)}<figcaption class="qr-live"><strong>${escapeText(c.authorTitle)}</strong><span>${escapeText(shared.wechatId)}</span><span>${escapeText(c.authorAdd)}</span></figcaption><figcaption class="qr-lapsed"><strong>${escapeText(c.expiredTitle)}</strong><span>${escapeText(fillTemplate(c.expiredSub, { wechatId: shared.wechatId }))}</span></figcaption></figure>
      </div>`
}

function renderCommunity(content, shared, locale) {
  const c = content.community
  const links = [[shared.repositoryUrl, 'GitHub'], [shared.discussionUrl, c.discussion], [shared.issuesUrl, c.issues], [shared.bilibiliUrl, c.bilibili]]
    .map(([href, label]) => `<a class="button" href="${escapeAttr(href)}" ${externalAttrs}>${escapeText(label)}</a>`).join('')
  return `<section class="block" id="community" aria-labelledby="community-title">
  <div class="wrap reading">
    <h2 id="community-title">${escapeText(content.footer.community)}</h2>
    <div class="stack community">
      <p>${escapeText(c.description)}</p>
      ${renderQrRow(c, shared, locale)}
      <div class="actions">${links}</div>
      <div class="card">
        <h3>${escapeText(c.teamsTitle)}</h3>
        <p>${escapeText(c.teamsDescription)}</p>
        <div class="actions">
          <a class="button" href="${escapeAttr(shared.businessUrl)}" ${externalAttrs}>${escapeText(c.submit)}</a>
          <span class="meta">${escapeText(fillTemplate(c.teamsWechat, { wechatId: shared.wechatId }))}</span>
        </div>
      </div>
    </div>
  </div>
</section>`
}

/** 上手四步里后三步各一张真画面。 */
const QUICKSTART_SHOTS = { connect: 'step-connect', ask: 'step-ask', export: 'step-export' }

function renderQuickstartMain(content, shared, version) {
  const q = content.quickstart
  const locale = content.htmlLang
  const steps = q.steps.map((step) => {
    const aside = step.id === 'install'
      ? `<div class="stack"><p class="meta when-computer"><span data-latest-version>v${escapeText(version)}</span></p>${renderDownloadChooser(content, { bestFirst: true })}<div class="when-computer">${installHelp(content, escapeText(q.installTip))}</div></div>`
      : `<figure class="shot">${shotImg(homeShot(QUICKSTART_SHOTS[step.id], locale), step.imageAlt, { eager: step.id === 'connect' })}</figure>`
    // 手机上装不了：安装这一步换成和下载弹窗一样的标题，没签名、系统拦下怎么办这些一并收掉。
    const install = step.id === 'install'
    const title = install ? `<span class="when-computer">${escapeText(step.title)}</span><span class="when-handheld">${escapeText(content.download.sendTitle)}</span>` : escapeText(step.title)
    const description = install ? `<div class="when-computer">${renderTurns(step.description)}</div>` : renderTurns(step.description)
    return `<section class="block step" id="step-${escapeAttr(step.id)}">
  <div class="wrap pair">
    <div>
      <p class="eyebrow">${escapeText(step.label)}</p>
      <h2>${title}</h2>
      ${description}
    </div>
    ${aside}
  </div>
</section>`
  }).join('\n')
  // 「我想做 X」与「卡住了」是原一页手册里最有用的两块（2026-09-28 并进来，手册页跳转到这里）。
  const routes = q.routes.map((route) => `<article class="card" id="route-${escapeAttr(route.id)}">
      <h3>${escapeText(route.title)}</h3>
      <p>${escapeText(route.body)}</p>
      ${route.link ? `<a class="text-link" href="${escapeAttr(localizedPath(locale, route.link))}">${escapeText(route.linkLabel)} →</a>` : ''}
    </article>`).join('\n')
  const answers = (id, title, items) => `<section class="block"${id ? ` id="${id}"` : ''}>
  <div class="wrap reading">
    <h2>${escapeText(title)}</h2>
    ${renderFaqList(items)}
  </div>
</section>`
  // 分镜课、对比总表和接单指南只有中英两版，日文上手页不接。
  const entries = locale === 'ja' ? [] : [...(QUICKSTART_GUIDE_ENTRIES[locale] ?? []), lessonEntry(locale), compareEntry(locale)].filter(Boolean)
  const next = [...q.next, ...entries].map((item) => `<a class="button" href="${escapeAttr(localizedPath(locale, item.path))}">${escapeText(item.label)}</a>`).join('')
  return `<section class="page-hero">
  <div class="wrap">
    <h1>${escapeText(`${q.titleLead}${locale === 'en' ? ' ' : ''}${q.titleEmphasis}`)}</h1>
  </div>
</section>
${steps}
<section class="block" id="routes">
  <div class="wrap">
    <h2>${escapeText(q.routesTitle)}</h2>
    <div class="card-grid">${routes}</div>
  </div>
</section>
${answers('stuck', q.gotchasTitle, q.gotchas.map((item) => ({ id: `stuck-${item.id}`, q: item.title, a: item.body })))}
${answers('', q.faqTitle, q.faq.map((item) => ({ q: item.question, a: item.answer })))}
<section class="block">
  <div class="wrap reading">
    <h2>${escapeText(q.nextTitle)}</h2>
    <div class="actions">${next}<a class="button" href="${escapeAttr(shared.mcpGuideUrl)}" ${externalAttrs}>${escapeText(q.mcpGuide)} ↗</a></div>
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
  const heroPoster = homeShot('hero', locale)
  // 测试可以传 runtimeFacts.siteFileExists 换掉「看仓库里有没有这个文件」，验证片子到了以后的样子。
  const fileExists = runtimeFacts.siteFileExists ?? siteFileExists
  const pageUrl = `${runtimeFacts.siteUrl}${pagePath(pageKey, locale)}`
  const filmFile = runtimeFacts.promoFilm[locale]
  const filmSrc = filmFile && fileExists(filmFile) ? filmFile : null
  const page = {
    path: pagePath(pageKey, locale),
    htmlLang: content.htmlLang,
    ogLocale: content.ogLocale,
    meta: pageKey === 'home' ? content.meta : content.quickstart.meta,
    alternates: localizedRoutes(pagePath(pageKey, locale)),
    // 快速上手页上看得见的「常见问题」，原样标成 FAQPage；首页宣传片存在时附带 VideoObject 供搜索索引。
    graph: pageKey === 'quickstart'
      ? [faqGraph(content.quickstart.faq, pageUrl)]
      : (filmSrc ? [videoGraph(content, runtimeFacts, locale, heroPoster, pageUrl)] : []),
  }
  const main = pageKey === 'home'
    ? [
        renderHero(content, runtimeFacts, locale, heroPoster, filmSrc, fileExists),
        renderFilms(content, locale, fileExists),
        renderSteps(content, locale),
        renderCost(content, locale),
        renderQuestions(content, locale),
        renderCommunity(content, runtimeFacts, locale),
        renderClosing(content),
        renderFilmDisclosure(locale, { hasSyntheticVoice: true, includeEarthCredits: true }),
      ].join('\n')
    : renderQuickstartMain(content, runtimeFacts, runtimeFacts.version)
  return renderDocument({
    locale,
    pageKey,
    runtimeFacts,
    metadata: buildMetadata(locale, page, runtimeFacts),
    css: pageKey === 'home' ? homeCss : baseCss,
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
