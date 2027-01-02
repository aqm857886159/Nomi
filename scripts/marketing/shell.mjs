// 官网所有页面共用的外壳：<head> 里的 SEO 元数据、字体、顶栏、页脚、下载弹窗与页面脚本。
// 首页、快速上手和三个库、功能介绍都从这里出壳——顶栏只有这一份（2026-09-28 之前首页与快速上手各拼一遍）。
// 样子全在 styles.mjs，数全在 tokens.css（用户 2026-12-31 点头的底子）：只有暗色一套。字体从 fonts.mjs 来：标题一款宋体，正文一款黑体。
import { homepageClientJs } from './client.mjs'
import { contentByLocale } from './content.mjs'
import { SITE, downloadUrls } from './downloads.mjs'
import { fontTags } from './fonts.mjs'
import { renderCopyButton } from './library/common.mjs'
import { NAV_ITEMS, localizedPath, localizedRoutes } from './routes.mjs'
import { baseCss } from './styles.mjs'
import { typeset } from './typeset.mjs'

export { localizedPath }

export const escapeText = (value) => String(value)
  .replaceAll('&', '&amp;')
  .replaceAll('<', '&lt;')
  .replaceAll('>', '&gt;')

export const escapeAttr = (value) => escapeText(value)
  .replaceAll('"', '&quot;')
  .replaceAll("'", '&#39;')

// 说明和标题的断行：每一截自己是一个整体，一行放不下就在两截之间断，一截自己超过一行才折。说明按问号、句号分截，标题再加上逗号、顿号。
const SENTENCE_END = /(?<=[？！。])(?=\S)|(?<=[?!.])(?=\s+\S)/
const CLAUSE_END = /(?<=[，、？！。])(?=\S)/

function turns(text, end) {
  const parts = String(text).split(end)
  if (parts.length < 2) return escapeText(text)
  return parts.map((part) => {
    const words = part.trimStart()
    return `${part.slice(0, part.length - words.length)}<span class="turn">${escapeText(words)}</span>`
  }).join('')
}

/** 一问一答、几个短句连着说的那种说明。 */
export const renderTurns = (text, className = 'body') => `<p class="${escapeAttr(className)}">${turns(text, SENTENCE_END)}</p>`

/** 用逗号、顿号、问号连着几截的标题。 */
export const titleTurns = (text) => turns(text, CLAUSE_END)

export const externalAttrs = 'target="_blank" rel="noreferrer"'

export const otherLocale = (locale) => (locale === 'zh-CN' ? 'en' : 'zh-CN')

// 同页的其它语言，不能把未发布的译本链接到首页。
function languageLinks(locale, route, footer = false) {
  const links = Object.entries(localizedRoutes(route)).filter(([lang]) => lang !== locale)
  return links.map(([lang, href]) => {
    const content = contentByLocale[locale]
    const label = lang === 'ja' ? '日本語' : locale === 'ja' && lang === 'en' ? (footer ? 'English' : 'EN') : (footer ? content.footer.locale : content.nav.locale)
    const aria = lang === 'ja' ? '日本語に切り替える' : locale === 'ja' && lang === 'en' ? '英語に切り替える' : content.nav.localeLabel
    return `<a${footer ? '' : ' class="locale"'} href="${escapeAttr(href)}" data-locale-choice="${lang}"${footer ? '' : ` aria-label="${escapeAttr(aria)}"`}>${escapeText(label)}</a>`
  }).join(' ')
}

function renderMetadata(metadata) {
  const alternates = metadata.alternates
    .map(({ lang, href }) => `<link rel="alternate" hreflang="${escapeAttr(lang)}" href="${escapeAttr(href)}" />`)
    .join('\n')
  const jsonLd = JSON.stringify(metadata.jsonLd).replaceAll('<', '\\u003c')
  return `<title>${escapeText(metadata.title)}</title>
<meta name="description" content="${escapeAttr(metadata.description)}" />
<meta name="robots" content="${metadata.unlisted ? 'noindex,follow' : 'index,follow,max-image-preview:large'}" />
<meta name="theme-color" content="#0b0b0c" />
<link rel="canonical" href="${escapeAttr(metadata.canonical)}" />
${alternates}
<meta property="og:type" content="website" />
<meta property="og:site_name" content="Nomi" />
<meta property="og:locale" content="${escapeAttr(metadata.openGraph.locale)}" />
<meta property="og:title" content="${escapeAttr(metadata.openGraph.title)}" />
<meta property="og:description" content="${escapeAttr(metadata.openGraph.description)}" />
<meta property="og:url" content="${escapeAttr(metadata.canonical)}" />
<meta property="og:image" content="${escapeAttr(metadata.openGraph.image)}" />
<meta property="og:image:alt" content="${escapeAttr(metadata.openGraph.imageAlt)}" />
<meta name="twitter:card" content="summary_large_image" />
<meta name="twitter:title" content="${escapeAttr(metadata.openGraph.title)}" />
<meta name="twitter:description" content="${escapeAttr(metadata.openGraph.description)}" />
<meta name="twitter:image" content="${escapeAttr(metadata.openGraph.image)}" />
<meta name="twitter:image:alt" content="${escapeAttr(metadata.openGraph.imageAlt)}" />
<script type="application/ld+json">${jsonLd}</script>`
}

const siteIcon = '<link rel="icon" type="image/svg+xml" href="/assets/nomi-logo.svg" />'
/** 字标：和软件里一样，中间那个 m 是蓝的。 */
export const WORDMARK = 'No<i>m</i>i'
const wordmark = (locale) => `<a class="wordmark" data-board="topbar.wordmark" href="${escapeAttr(localizedPath(locale, '/'))}">${WORDMARK}</a>`

const NOT_FOUND_COPY = {
  'zh-CN': { title: '找不到这个页面', home: '返回首页' },
  en: { title: 'Page not found', home: 'Back to home' },
  ja: { title: 'ページが見つかりません', home: 'ホームに戻る' },
}

// Cloudflare 按失效链接所在目录取最近的 404.html（not_found_handling: 404-page），所以每种语言出一份，页面只说这一种。
export function renderNotFound(locale, runtimeFacts) {
  const content = contentByLocale[locale]
  const copy = NOT_FOUND_COPY[locale]
  const body = `<a class="skip-link" href="#main">${escapeText(content.a11y.skip)}</a>
${renderNav(content, locale, 'not-found', '/', runtimeFacts.repositoryUrl)}
<main id="main">
<section class="page-hero"><div class="wrap">
  <h1>${escapeText(copy.title)}</h1>
  <div class="actions">
    <a class="button primary" href="${localizedPath(locale, '/')}">${escapeText(copy.home)}</a>
    <a class="button" href="${localizedPath(locale, '/quickstart')}">${escapeText(content.nav.quickstart)}</a>
    <a class="button" href="${localizedPath(locale, '/skills')}">${escapeText(content.nav.skills)}</a>
  </div>
</div></section>
</main>
${renderDialogs(content)}
${renderNoScriptDownload(content)}
<script>${homepageClientJs(downloadUrls, { home: false, hasFilms: false })}</script>`
  return typeset(`<!doctype html>
<html lang="${escapeAttr(content.htmlLang)}">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<meta name="robots" content="noindex" />
<title>404 · ${escapeText(copy.title)} · Nomi</title>
${siteIcon}
${fontTags(`<html lang="${content.htmlLang}">${body}`)}
<style>${baseCss}</style>
</head>
<body class="page-not-found">
${body}
</body>
</html>
`)
}

function renderNav(content, locale, pageKey, alternateHref, runtimeRepositoryUrl) {
  const links = NAV_ITEMS.map(({ key, path, hash }) => {
    const onHome = pageKey === 'home'
    const href = hash ? (onHome ? `#${hash}` : `${localizedPath(locale, path)}#${hash}`) : localizedPath(locale, path)
    const current = key === pageKey ? ' aria-current="page"' : ''
    return `<a href="${escapeAttr(href)}"${current}>${escapeText(content.nav[key])}</a>`
  }).join('\n      ')
  return `<header class="site-header" data-board="topbar.shell">
  <nav class="nav wrap" aria-label="${escapeAttr(content.nav.ariaLabel)}">
    ${wordmark(locale)}
    <div class="nav-links" id="nav-links" data-board="topbar.links">
      ${links}
      <a href="${escapeAttr(runtimeRepositoryUrl)}" ${externalAttrs}>${escapeText(content.nav.github)}</a>
    </div>
    <div class="nav-actions" data-board="topbar.actions">
      ${languageLinks(locale, alternateHref)}
      <a class="button primary" data-download-nomi href="#download-options">${escapeText(content.nav.download)}</a>
      <button class="button menu-toggle" type="button" aria-expanded="false" aria-controls="nav-links">${escapeText(content.nav.menu)}</button>
    </div>
  </nav>
</header>`
}

/** 语言建议条（只给两个首页）：默认隐藏，页面脚本按浏览器首选语言决定显不显；链接指向另一种语言的首页，不自动跳转。 */
function renderLocaleHint(content, locale, alternateHref) {
  const hint = content.nav.localeHint
  return `<div class="locale-hint" role="note" data-locale-hint data-hint-prefix="${escapeAttr(hint.prefix)}" data-current-locale="${escapeAttr(locale)}" lang="${escapeAttr(hint.lang)}" hidden>
  <a href="${escapeAttr(alternateHref)}" data-locale-choice="${otherLocale(locale)}">${escapeText(hint.text)}</a>
  <button type="button" data-locale-hint-close aria-label="${escapeAttr(hint.close)}">×</button>
</div>
`
}

function renderFooter(content, shared, locale, alternateHref, pageKey) {
  const libraries = ['features', 'models', 'prompts', 'skills', 'watch', 'quickstart']
    .map((key) => `<a href="${escapeAttr(localizedPath(locale, NAV_ITEMS.find((item) => item.key === key).path))}">${escapeText(content.nav[key])}</a>`)
    .join('\n      ')
  const communityHref = pageKey === 'home' ? '#community' : `${localizedPath(locale, '/')}#community`
  // Nomi Publisher 的两页条款：TikTok 要求首页直接看得到。
  const [publisherPrivacy, publisherTerms] = {
    'zh-CN': ['Publisher 隐私政策', 'Publisher 服务条款'],
    en: ['Publisher Privacy Policy', 'Publisher Terms of Service'],
    ja: ['Publisher プライバシー', 'Publisher 利用規約'],
  }[locale]
  return `<footer class="footer">
  <div class="wrap">
    <span class="wordmark">${WORDMARK}</span>
    <nav class="footer-links" aria-label="${escapeAttr(content.footer.sitemapLabel)}">
      ${libraries}
      <a href="${escapeAttr(localizedPath(locale, '/pricing'))}">${escapeText(content.footer.pricing)}</a>
      <a href="${escapeAttr(localizedPath(locale, '/changelog'))}">${escapeText(content.footer.changelog)}</a>
      <a href="${escapeAttr(localizedPath(locale, '/faq'))}">${escapeText(content.footer.faq)}</a>
      <a href="${escapeAttr(localizedPath(locale, '/alternatives/libtv'))}" data-board="alt.footer-link">${escapeText(content.footer.alternatives)}</a>
      <a href="${escapeAttr(localizedPath(locale, '/docs'))}">${escapeText(content.footer.docs)}</a>
      <a href="${escapeAttr(communityHref)}" data-board="topbar.community-in-footer">${escapeText(content.footer.community)}</a>
    </nav>
    <a href="${escapeAttr(shared.repositoryUrl)}" ${externalAttrs}>${escapeText(content.footer.openSource)}</a>
    <a href="/publisher/privacy/">${escapeText(publisherPrivacy)}</a>
    <a href="/publisher/terms/">${escapeText(publisherTerms)}</a>
    <a href="${escapeAttr(shared.licenseUrl)}" ${externalAttrs}>${escapeText(content.footer.license)}</a>
    <a href="${escapeAttr(shared.twitterUrl)}" ${externalAttrs}>X / Twitter</a>
    ${languageLinks(locale, alternateHref, true)}
  </div>
</footer>`
}

export function renderDownloadOptions(content) {
  const options = [
    { label: content.download.windows, hint: content.download.windowsHint, href: downloadUrls.windowsX64, code: 'EXE' },
    { label: content.download.macArm, hint: content.download.macArmHint, href: downloadUrls.macArm64, code: 'ARM64' },
    { label: content.download.macIntel, hint: content.download.macIntelHint, href: downloadUrls.macX64, code: 'X64' },
  ]
  return options.map((option) => `<a class="download-option" data-direct-download href="${escapeAttr(option.href)}"><span><strong>${escapeText(option.label)}</strong><small>${escapeText(option.hint)}</small></span><span aria-hidden="true">${option.code} ↓</span></a>`).join('')
}

/** 终端那行命令。`commandId` 只给弹窗里那份：带上它就配库页面同一个「复制」按钮（无脚本兜底里按钮点不动，不放）。 */
function renderMacInstallGuide(content, commandId = '') {
  const command = commandId
    ? `<div class="mac-install-copy"><code class="mac-install-command" id="${commandId}">${escapeText(content.download.macCommand)}</code>${renderCopyButton(commandId, content.htmlLang)}</div>`
    : `<code class="mac-install-command">${escapeText(content.download.macCommand)}</code>`
  const steps = content.download.macSteps.map((step) => `<li>${escapeText(step)}</li>`).join('')
  return `<section class="install-guide" data-mac-install-guide>
  <strong class="install-guide-title">${escapeText(content.download.macGuideTitle)}</strong>
  <p>${escapeText(content.download.macGuideSummary)}</p>
  <ol>${steps}</ol>
  <p>${escapeText(content.download.macDamaged)}</p>
  ${command}
</section>`
}

function renderWindowsInstallGuide(content) {
  return `<section class="install-guide" data-windows-install-guide>
  <strong class="install-guide-title">${escapeText(content.download.windowsGuideTitle)}</strong>
  <p>${escapeText(content.download.windowsGuideSummary)}</p>
  <ol>${content.download.windowsSteps.map((step) => `<li>${escapeText(step)}</li>`).join('')}</ol>
</section>`
}

/** 能下的地方都用这一块：电脑上是三个安装包（认不出芯片时带一句怎么看），手机上只有「发到电脑」。 */
export function renderDownloadChooser(content, { bestFirst = false } = {}) {
  const d = content.download
  const url = `${SITE}${content.quickstart.path}?download=1&from=phone`
  return `<div class="send-to-computer"><p>${escapeText(d.sendBody)}</p><button class="button primary" type="button" data-send-url="${escapeAttr(url)}">${escapeText(d.sendButton)}</button><p class="send-status" data-when="copied" role="status">${escapeText(d.sendCopied)}</p><p class="send-status" data-when="manual" role="status">${escapeText(d.sendManual)}</p><p class="send-link">${escapeText(d.sendLink)}</p></div>
  <div class="download-options"${bestFirst ? ' data-best-first' : ''}>${renderDownloadOptions(content)}</div><p class="chip-help">${escapeText(d.chipHelp)}</p>`
}

function renderDialogs(content) {
  return `<dialog id="download-dialog" aria-labelledby="download-title">
  <div class="dialog-head"><strong id="download-title" tabindex="-1"><span class="when-choosing">${escapeText(content.download.title)}</span><span class="when-started">${escapeText(content.download.startedTitle)}</span><span class="when-handheld">${escapeText(content.download.sendTitle)}</span></strong><button class="dialog-close" type="button" aria-label="${escapeAttr(content.a11y.close)}">×</button></div>
  <div class="dialog-body download-dialog-body"><details class="download-switch" open><summary>${escapeText(content.download.switchVersion)}</summary>${renderDownloadChooser(content)}</details>${renderWindowsInstallGuide(content)}${renderMacInstallGuide(content, 'mac-install-command')}</div>
</dialog>`
}

function renderNoScriptDownload(content) {
  return `<noscript><section class="download-fallback" id="download-options"><div class="wrap"><h2>${escapeText(content.download.title)}</h2><div class="download-options">${renderDownloadOptions(content)}</div>${renderWindowsInstallGuide(content)}${renderMacInstallGuide(content)}</div></section></noscript>`
}

// Tripo 联盟计划（走 impact.com）的站点归属验证：它抓首页 <head> 找这一行，原样照抄、不能改写法。
const IMPACT_SITE_VERIFICATION = `<meta name='impact-site-verification' value='0000cd66-6785-40fa-969f-40fb56143c8d'>`

/** 问答清单：全站的常见问题（问答页、首页、模型页、对比页、算钱页、快速上手）都从这里出。答案里要放链接的传 `aHtml`。 */
export function renderFaqList(items) {
  return `<div class="faq">${items.map((item) => `<details${item.id ? ` id="${escapeAttr(item.id)}"` : ''}${item.open ? ' open' : ''}><summary>${escapeText(item.q)}</summary><p>${item.aHtml ?? escapeText(item.a)}</p></details>`).join('\n')}</div>`
}

/**
 * 一整页。`pageKey` 管顶栏高亮与 body class；`alternateHref` 是另一种语言的同一页（语言切换与页脚都用它）。
 * 首页传入首屏海报 heroPoster：<head> 里预加载的就是宣传片位上显示的那一张。
 */
export function renderDocument({
  locale,
  pageKey,
  runtimeFacts,
  metadata,
  css,
  main,
  alternateHref,
  heroPoster,
  extraHead = '',
  extraScripts = [],
  ...rest
}) {
  if ('extraScript' in rest) {
    throw new Error('renderDocument: extraScript (string) has been removed; pass extraScripts (array of scripts)')
  }
  if (!Array.isArray(extraScripts)) {
    throw new Error('renderDocument: extraScripts must be an array')
  }
  const extraScriptTags = extraScripts
    .map((script) => {
      if (typeof script !== 'string' || !script.trim()) {
        throw new Error('renderDocument: each entry in extraScripts must be a non-empty string')
      }
      return `\n<script>${script}</script>`
    })
    .join('')
  const home = pageKey === 'home'
  const hasFilms = home || main.includes('data-film-frame')
  const content = contentByLocale[locale]
  if (!content) throw new Error(`Unknown marketing locale: ${locale}`)
  const body = `<a class="skip-link" href="#main">${escapeText(content.a11y.skip)}</a>
${renderNav(content, locale, pageKey, alternateHref, runtimeFacts.repositoryUrl)}
${home ? renderLocaleHint(content, locale, alternateHref) : ''}<main id="main">
${locale === 'ja' ? main.replace(/^[ \t]+$/gm, '') : main}
</main>
${renderFooter(content, runtimeFacts, locale, alternateHref, pageKey)}
${renderDialogs(content)}
${renderNoScriptDownload(content)}
<script>${homepageClientJs(downloadUrls, { home, hasFilms })}</script>${extraScriptTags}`
  return typeset(`<!doctype html>
<html lang="${escapeAttr(content.htmlLang)}">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
${renderMetadata(metadata)}
${home ? `${IMPACT_SITE_VERIFICATION}\n` : ''}${siteIcon}
${home ? `<link rel="preload" as="image" href="${escapeAttr(heroPoster)}" fetchpriority="high" />\n` : ''}${fontTags(`<html lang="${content.htmlLang}">${body}`)}
<style>${css}</style>${extraHead ? `\n${extraHead}` : ''}
</head>
<body class="page-${pageKey}">
${body}
</body>
</html>
`)
}
