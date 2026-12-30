// 官网所有页面共用的外壳：<head> 里的 SEO 元数据、字体、顶栏、页脚、下载弹窗与页面脚本。
// 首页、快速上手和三个库、功能介绍都从这里出壳——顶栏只有这一份（2026-09-28 之前首页与快速上手各拼一遍）。
// 2026-12-07 换成 A 稿「片场暗房」（D-1207-site-style-a）：只有暗色一套，顶栏是衬线字标 + 文字导航 + 白色「免费下载」。
import { homepageClientJs } from './client.mjs'
import { contentByLocale } from './content.mjs'
import { downloadUrls } from './downloads.mjs'
import { renderCopyButton } from './library/common.mjs'
import { localizedPath, localizedRoutes } from './routes.mjs'
import { baseCss, japaneseTypography, multilingualNavCss } from './styles.mjs'

export { localizedPath }

export const escapeText = (value) => String(value)
  .replaceAll('&', '&amp;')
  .replaceAll('<', '&lt;')
  .replaceAll('>', '&gt;')

export const escapeAttr = (value) => escapeText(value)
  .replaceAll('"', '&quot;')
  .replaceAll("'", '&#39;')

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

/** 顶栏：六个站内去处（教程站顶栏也读这一份）。GitHub 是站外链接，单独排在最后，不进这张表。`pageKey` 决定哪一项高亮。 */
export const NAV_ITEMS = [
  { key: 'features', path: '/features' },
  { key: 'models', path: '/models' },
  { key: 'prompts', path: '/prompts' },
  { key: 'skills', path: '/skills' },
  { key: 'pricing', path: '/pricing' },
  { key: 'quickstart', path: '/quickstart' },
]

function renderMetadata(metadata) {
  const alternates = metadata.alternates
    .map(({ lang, href }) => `<link rel="alternate" hreflang="${escapeAttr(lang)}" href="${escapeAttr(href)}" />`)
    .join('\n')
  const jsonLd = JSON.stringify(metadata.jsonLd).replaceAll('<', '\\u003c')
  return `<title>${escapeText(metadata.title)}</title>
<meta name="description" content="${escapeAttr(metadata.description)}" />
<meta name="robots" content="index,follow,max-image-preview:large" />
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
const wordmark = (locale) => `<a class="wordmark" data-board="topbar.wordmark" href="${escapeAttr(localizedPath(locale, '/'))}">Nomi</a>`

// 任意深度的失效链接都返回同一份 HTML。两种语言同时可用，不加载页面脚本或下载弹窗。
export function renderNotFound() {
  const links = (locale, title, home) => `<section lang="${locale}">
  <h2>${title}</h2>
  <a class="button primary small" href="${localizedPath(locale, '/')}">${home}</a>
  <a class="button quiet small" href="${localizedPath(locale, '/skills')}">${escapeText(contentByLocale[locale].nav.skills)}</a>
</section>`
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<meta name="robots" content="noindex" />
<title>404 · 找不到页面 · Page not found · Nomi</title>
${siteIcon}
<style>${baseCss}
@media (prefers-color-scheme: light) {
  :root { color-scheme: light; --ground: #faf9f6; --ink: #141416; --line-strong: #c8c5bc; --accent: #215cac; }
  .button.primary:hover { background: var(--accent); }
}
main { text-align: center; padding-block: clamp(36px, 12vh, 144px); }
h1 { color: var(--accent); font-size: clamp(84px, 14vw, 152px); line-height: 1; margin: 0; }
h2 { font-size: clamp(24px, 4vw, 32px); margin: 32px 0 16px; }
.button + .button { margin-inline-start: 6px; }
</style>
</head>
<body>
<header class="site-header"><div class="nav wrap">${wordmark('zh-CN')}</div></header>
<main class="wrap">
<h1>404</h1>
${links('zh-CN', '找不到这个页面', '返回首页')}
${links('en', 'Page not found', 'Back to home')}
</main>
</body>
</html>
`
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
      ${languageLinks(locale, alternateHref)}${locale === 'ja' ? '' : `\n      <a class="button quiet small nav-try" data-board="topbar.try-button" href="${escapeAttr(localizedPath(locale, '/try'))}"${pageKey === 'try' ? ' aria-current="page"' : ''}>${escapeText(content.nav.try)}</a>`}
      <a class="button primary small" data-download-nomi href="#download-options">${escapeText(content.nav.download)}</a>
      <button class="menu-toggle" type="button" aria-expanded="false" aria-controls="nav-links">${escapeText(content.nav.menu)}</button>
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
  const libraries = ['features', 'models', 'prompts', 'skills', 'quickstart']
    .map((key) => `<a href="${escapeAttr(localizedPath(locale, NAV_ITEMS.find((item) => item.key === key).path))}">${escapeText(content.nav[key])}</a>`)
    .join('\n      ')
  const communityHref = pageKey === 'home' ? '#community' : `${localizedPath(locale, '/')}#community`
  return `<footer class="footer">
  <div class="wrap">
    <span class="wordmark">Nomi</span>
    <nav class="footer-links" aria-label="${escapeAttr(content.footer.sitemapLabel)}">
      ${libraries}
      <a href="${escapeAttr(localizedPath(locale, '/pricing'))}">${escapeText(content.footer.pricing)}</a>
      <a href="${escapeAttr(localizedPath(locale, '/tools/ai-video-cost-calculator'))}">${escapeText(content.footer.calculator)}</a>
      <a href="${escapeAttr(localizedPath(locale, '/changelog'))}">${escapeText(content.footer.changelog)}</a>
      <a href="${escapeAttr(localizedPath(locale, '/faq'))}">${escapeText(content.footer.faq)}</a>
      <a href="${escapeAttr(localizedPath(locale, '/alternatives/libtv'))}" data-board="alt.footer-link">${escapeText(content.footer.alternatives)}</a>
      <a href="${escapeAttr(localizedPath(locale, '/docs'))}">${escapeText(content.footer.docs)}</a>
      <a href="${escapeAttr(communityHref)}" data-board="topbar.community-in-footer">${escapeText(content.footer.community)}</a>
    </nav>
    <a href="${escapeAttr(shared.repositoryUrl)}" ${externalAttrs}>${escapeText(content.footer.openSource)}</a>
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
  return `<section class="mac-install-guide" data-mac-install-guide>
  <strong class="mac-install-guide-title">${escapeText(content.download.macGuideTitle)}</strong>
  <p>${escapeText(content.download.macGuideSummary)}</p>
  <ol>${steps}</ol>
  <p>${escapeText(content.download.macDamaged)}</p>
  ${command}
</section>`
}

function renderDialogs(content) {
  return `<dialog id="download-dialog" aria-labelledby="download-title">
  <div class="dialog-head"><strong id="download-title" tabindex="-1"><span class="when-choosing">${escapeText(content.download.title)}</span><span class="when-started">${escapeText(content.download.startedTitle)}</span></strong><button class="dialog-close" type="button" aria-label="${escapeAttr(content.a11y.close)}">×</button></div>
  <div class="dialog-body download-dialog-body"><details class="download-switch" open><summary>${escapeText(content.download.switchVersion)}</summary><div class="download-options">${renderDownloadOptions(content)}</div></details>${renderMacInstallGuide(content, 'mac-install-command')}</div>
</dialog>`
}

function renderNoScriptDownload(content) {
  return `<noscript><section class="download-fallback" id="download-options"><div class="wrap"><h2>${escapeText(content.download.title)}</h2><div class="download-options">${renderDownloadOptions(content)}</div>${renderMacInstallGuide(content)}</div></section></noscript>`
}

// Tripo 联盟计划（走 impact.com）的站点归属验证：它抓首页 <head> 找这一行，原样照抄、不能改写法。
const IMPACT_SITE_VERIFICATION = `<meta name='impact-site-verification' value='0000cd66-6785-40fa-969f-40fb56143c8d'>`

// 字体两份请求（Google Fonts css2，都带 display=swap）：
//   · 衬线标题字（Noto Serif SC 700）只要这一页标题里真出现的字：text= 子集由页面里 h1 / h2 / 字标的文字算出来，
//     汉字字体几十 KB 而不是几 MB。text= 管整条请求，所以正文字（Inter、JetBrains Mono）另走一条。
//   · 两条都不挡首屏：media=print 先下、加载完换成 all；不开脚本的人由 <noscript> 里同一个地址照常加载。
const UI_FONTS = 'https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600&family=JetBrains+Mono:wght@400;500&display=swap'
const SERIF_SOURCES = /<(h1|h2)\b[^>]*>([\s\S]*?)<\/\1>|<[a-z]+ class="wordmark"[^>]*>([\s\S]*?)<\/[a-z]+>/g
const decodeEntities = (value) => value
  .replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&quot;', '"').replaceAll('&#39;', "'").replaceAll('&amp;', '&')

/** 页面上用衬线字的全部文字（去重、排序，空白不算）。门岗按同一个规则核对：每个标题字都在子集里。 */
export function serifSubset(html) {
  const chars = new Set()
  for (const match of html.matchAll(SERIF_SOURCES)) {
    const text = decodeEntities((match[2] ?? match[3]).replace(/<[^>]+>/g, ''))
    for (const char of text) if (char.trim()) chars.add(char)
  }
  return [...chars].sort().join('')
}

export const serifStylesheet = (text, locale) => `https://fonts.googleapis.com/css2?family=Noto+Serif+${locale === 'ja' ? 'JP' : 'SC'}:wght@700&display=swap&text=${encodeURIComponent(text)}`

function fontLinks(serifText, locale) {
  return [serifStylesheet(serifText, locale), UI_FONTS].map((href) => `<link rel="stylesheet" href="${escapeAttr(href)}" media="print" onload="this.media='all'" />
<noscript><link rel="stylesheet" href="${escapeAttr(href)}" /></noscript>`).join('\n')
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
  const content = contentByLocale[locale]
  if (!content) throw new Error(`Unknown marketing locale: ${locale}`)
  const localeCss = (metadata.alternates.some(({ lang }) => lang === 'ja') ? multilingualNavCss : '')
    + (locale === 'ja' ? japaneseTypography : '')
  const body = `<a class="skip-link" href="#main">${escapeText(content.a11y.skip)}</a>
${renderNav(content, locale, pageKey, alternateHref, runtimeFacts.repositoryUrl)}
${home ? renderLocaleHint(content, locale, alternateHref) : ''}<main id="main">
${locale === 'ja' ? main.replace(/^[ \t]+$/gm, '') : main}
</main>
${renderFooter(content, runtimeFacts, locale, alternateHref, pageKey)}
${renderDialogs(content)}
${renderNoScriptDownload(content)}
<script>${homepageClientJs(downloadUrls, { home })}</script>${extraScriptTags}`
  return `<!doctype html>
<html lang="${escapeAttr(content.htmlLang)}">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
${renderMetadata(metadata)}
${home ? `${IMPACT_SITE_VERIFICATION}\n` : ''}${siteIcon}
<link rel="preconnect" href="https://fonts.googleapis.com" />
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
${home ? `<link rel="preload" as="image" href="${escapeAttr(heroPoster)}" fetchpriority="high" />\n` : ''}${fontLinks(serifSubset(body), locale)}
<style>${css}${localeCss}</style>${extraHead ? `\n${extraHead}` : ''}
</head>
<body class="page-${pageKey}">
${body}
</body>
</html>
`
}
