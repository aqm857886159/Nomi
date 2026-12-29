// 三个库共用的页面零件：页头、面包屑、节点卡片、出处与许可证、下载条。
import { contentByLocale } from '../content.mjs'
import { escapeAttr, escapeText, externalAttrs, localizedPath } from '../shell.mjs'
import { libraryCopyByLocale } from './copy.mjs'

export const copyFor = (locale) => libraryCopyByLocale[locale]
export const localized = (locale, value) => (value && typeof value === 'object' ? value[locale] ?? value['zh-CN'] : value)

export function apiVendors(model, locale) {
  const names = copyFor(locale).vendorNames
  return (model?.vendors ?? [])
    .filter((vendor) => vendor.authType !== 'none')
    .map((vendor) => ({ ...vendor, name: names[vendor.key] ?? vendor.name }))
}

export function durationMaxOf(duration, { includeOptions = true } = {}) {
  if (!duration) return null
  if (duration.max != null) return duration.max
  if (!includeOptions) return null
  const opts = (duration.options ?? []).map(Number).filter(Number.isFinite)
  return opts.length ? Math.max(...opts) : null
}

export function primaryDurationOf(model) {
  const facts = model?.facts
  if (!facts) return null
  const byVendor = facts.durationByVendor
  if (!byVendor) return facts.durationSeconds ?? null
  if (byVendor.apimart) return byVendor.apimart
  for (const vendor of model.vendors ?? []) {
    if (vendor.authType !== 'none' && byVendor[vendor.key]) return byVendor[vendor.key]
  }
  return Object.values(byVendor)[0] ?? facts.durationSeconds ?? null
}

function extraLongVendorDurations(model, locale, options = {}) {
  const byVendor = model?.facts?.durationByVendor
  if (!byVendor) return []
  const primaryMax = durationMaxOf(primaryDurationOf(model), options)
  if (primaryMax == null) return []
  const groups = new Map()
  for (const vendor of apiVendors(model, locale)) {
    const dur = byVendor[vendor.key]
    const max = durationMaxOf(dur, options)
    if (max == null || max <= primaryMax) continue
    const sig = JSON.stringify(dur)
    if (!groups.has(sig)) groups.set(sig, { names: [], duration: dur, max })
    groups.get(sig).names.push(vendor.name)
  }
  return [...groups.values()]
}

export function formatDurationMaxText(model, locale, options = {}) {
  const maxDur = durationMaxOf(primaryDurationOf(model), options)
  if (maxDur == null || maxDur <= 0) return null
  const isZh = locale === 'zh-CN'
  const base = isZh ? `${maxDur} 秒` : `${maxDur} s`
  const extras = extraLongVendorDurations(model, locale, options)
  if (!extras.length) return base
  const extraText = extras
    .map((e) => `${e.names.join(' / ')} ${isZh ? `${e.max} 秒` : `${e.max} s`}`)
    .join(isZh ? '、' : ', ')
  return isZh ? `${base}（${extraText}）` : `${base} (${extraText})`
}

export function formatDurationRangeText(model, locale) {
  const copy = copyFor(locale)
  const primary = primaryDurationOf(model)
  const base = primary?.max != null ? copy.model.seconds(primary.min, primary.max) : null
  if (!base) return null
  const extras = extraLongVendorDurations(model, locale)
  if (!extras.length) return base
  const isZh = locale === 'zh-CN'
  const extraText = extras
    .map((e) => (e.duration?.max != null ? `${e.names.join(' / ')} ${copy.model.seconds(e.duration.min, e.duration.max)}` : null))
    .filter(Boolean)
    .join(isZh ? '、' : ', ')
  return extraText ? (isZh ? `${base}（${extraText}）` : `${base} (${extraText})`) : base
}

/** 面包屑：[{ name, path }]，最后一项是本页（不加链接）。结构化数据用同一份（metadata.mjs）。 */
export function renderBreadcrumbs(crumbs, locale) {
  const items = crumbs.map((crumb, index) => {
    const last = index === crumbs.length - 1
    const label = escapeText(crumb.name)
    return `<li>${last ? `<span aria-current="page">${label}</span>` : `<a href="${escapeAttr(localizedPath(locale, crumb.path))}">${label}</a>`}</li>`
  }).join('')
  return `<nav class="crumbs" aria-label="${locale === 'ja' ? 'パンくずリスト' : 'breadcrumb'}"><ol>${items}</ol></nav>`
}

/** 两段标题之间：中文不留空格（「23 条运镜提示词」），英文留（「Models at … price」前面要有空格）。页头和下载条共用。 */
const titleJoiner = (locale) => (locale === 'en' ? ' ' : '')

/** 库页页头：比首页首屏矮一截。`anchors` 是分组锚点条 [{ id, label, count }]。 */
export function renderLibraryHero({ eyebrow, titleLead, titleEmphasis, lede, anchors = [], actions = [], crumbs, locale }) {
  const chips = anchors.length
    ? `<nav class="group-anchors" aria-label="${escapeAttr(eyebrow ?? crumbs?.at(-1)?.name ?? titleLead)}">${anchors.map((anchor) => `<a href="#${escapeAttr(anchor.id)}">${escapeText(anchor.label)}${anchor.count != null ? `<span>${anchor.count}</span>` : ''}</a>`).join('')}</nav>`
    : ''
  const actionRow = actions.length
    ? `<div class="hero-actions">${actions.map((action) => `<a class="button ${action.primary ? 'primary' : 'quiet'}"${action.download ? ' data-download-nomi' : ''} href="${escapeAttr(action.download ? action.href : localizedPath(locale, action.href))}">${escapeText(action.label)}</a>`).join('')}</div>`
    : ''
  // A model number next to a collection count must not read as one larger number.
  const separator = /\d$/.test(titleLead) && /^\d/.test(titleEmphasis) ? ' · ' : titleJoiner(locale)
  const emphasis = titleEmphasis ? `${separator}<em>${escapeText(titleEmphasis)}</em>` : ''
  return `<section class="lib-hero">
  <div class="wrap">
    ${crumbs ? renderBreadcrumbs(crumbs, locale) : ''}${eyebrow ? `\n    <p class="eyebrow">${escapeText(eyebrow)}</p>` : ''}
    <h1 class="display lib-title"><span>${escapeText(titleLead)}</span>${emphasis}</h1>${lede ? `\n    <p class="lede">${escapeText(lede)}</p>` : ''}
    ${actionRow}
    ${chips}
  </div>
</section>`
}

/**
 * 一张库卡片，长得像 Nomi 画布上的节点：节点标题在框外左上，框的左右各一个连接点。
 * `media` 为 { src, alt } 或 null；`href` 为空时整张卡不可点（例如还没写介绍的模型）。
 */
export function renderNodeCard({ nodeTitle, title, subtitle, body, chips = [], media, href, meta, locale }) {
  const tag = href ? 'a' : 'div'
  const hrefAttr = href ? ` href="${escapeAttr(localizedPath(locale, href))}"` : ''
  const image = media ? `<div class="card-media"><img src="${escapeAttr(media.src)}" alt="${escapeAttr(media.alt)}" loading="lazy" decoding="async" width="640" height="360" /></div>` : ''
  const chipRow = chips.length ? `<ul class="chips">${chips.map((chip) => `<li>${escapeText(chip)}</li>`).join('')}</ul>` : ''
  return `<article class="lib-card${href ? ' linked' : ''}">
  <p class="node-title">${escapeText(nodeTitle ?? '')}</p>
  <${tag} class="card-frame"${hrefAttr}>
    ${image}
    <div class="card-body">
      <h3>${escapeText(title)}</h3>
      ${subtitle ? `<p class="card-subtitle">${escapeText(subtitle)}</p>` : ''}
      ${body ? `<p class="card-text">${escapeText(body)}</p>` : ''}
      ${chipRow}
      ${meta ? `<p class="card-meta">${escapeText(meta)}</p>` : ''}
    </div>
  </${tag}>
</article>`
}

/**
 * 目录里 `source.author` 有两种写法：人名或组织名（jnMetaCode、Nomi contributors），
 * 或原作者那条帖子的链接（https://x.com/<账号>/status/…）。后一种页面上写成 `@账号` 并链到那条帖子。
 */
export function authorCredit(author) {
  if (!/^https?:\/\//.test(author)) return { name: author, url: null }
  const url = new URL(author)
  const handle = /^\/([^/]+)\/status\//.exec(url.pathname)?.[1]
  return { name: handle ? `@${handle}` : url.hostname, url: author }
}

/** 原仓库的叫法：`github.com/owner/repo/blob/…` → `owner/repo`，其余用域名。 */
const repositoryLabel = (url) => /^https:\/\/github\.com\/([^/]+\/[^/]+)/.exec(url)?.[1] ?? new URL(url).hostname

/**
 * 出处与许可证：原仓库（钉到提交）、作者、Nomi 改了什么；非 AGPL 的附许可证全文（折叠）。
 * `authors` 是这一块署名对应的全部作者（同一个来源地址下可能有好几位，页面按来源地址合并成一块，一位都不能丢）。
 */
export function renderAttribution({ source, authors = [source.author], license, licenseText, repositoryPath, locale, shared, changes = source.changes }) {
  const copy = copyFor(locale)
  const credits = [...new Set(authors)].map(authorCredit)
  const named = credits.filter((credit) => !credit.url)
  const posted = credits.filter((credit) => credit.url)
  const rawSourceLabel = named.length ? named.map((credit) => credit.name).join(' · ') : repositoryLabel(source.url)
  const sourceLabel = locale === 'ja'
    ? (rawSourceLabel === 'Nomi contributors' ? 'Nomi コントリビューター' : `${rawSourceLabel}（出典）`)
    : rawSourceLabel
  const postedRow = posted.length
    ? `<div><dt>${escapeText(copy.authors)}</dt><dd>${posted.map((credit) => `<a href="${escapeAttr(credit.url)}" ${externalAttrs}>${escapeText(credit.name)}</a>`).join(' · ')}</dd></div>`
    : ''
  const revision = source.revision ? ` · <code>${escapeText(source.revision.slice(0, 7))}</code>` : ''
  const fileLink = repositoryPath ? `<a href="${escapeAttr(`${shared.repositoryUrl}/tree/main/${repositoryPath}`)}" ${externalAttrs}>${escapeText(copy.viewOnGithub)} ↗</a>` : ''
  const fullText = licenseText && license !== 'AGPL-3.0-only'
    ? `<details class="license-text"><summary>${escapeText(copy.licenseText)}</summary><pre><code>${escapeText(licenseText)}</code></pre></details>`
    : ''
  return `<aside class="attribution" aria-label="${escapeAttr(copy.source)}">
  <dl>
    <div><dt>${escapeText(copy.source)}</dt><dd><a href="${escapeAttr(source.url)}" ${externalAttrs}>${escapeText(sourceLabel)}</a>${revision}</dd></div>
    ${postedRow}
    <div><dt>${escapeText(copy.license)}</dt><dd>${escapeText(license)}</dd></div>
    ${changes ? `<div><dt>${escapeText(copy.changes)}</dt><dd>${escapeText(changes)}</dd></div>` : ''}
  </dl>
  ${fileLink}
  ${fullText}
</aside>`
}

/** 页底保留下载入口。只有首页传入主标题。 */
export function renderDownloadBand(locale, { titleLines, id } = {}) {
  const content = contentByLocale[locale]
  const button = `<a class="button primary" data-download-nomi href="#download-options">${escapeText(content.hero.download)}</a>`
  if (!titleLines) return `<div class="wrap library-download">${button}</div>`
  return `<section class="download-band"${id ? ` id="${escapeAttr(id)}"` : ''}>
  <div class="wrap download-band-inner">
    <div>
      <h2>${escapeText(titleLines.join(titleJoiner(locale)))}</h2>
    </div>
    ${button}
  </div>
</section>`
}

/** 带槽位的提示词原文：`{品牌名}` 这类待填的地方用强调色标出来。原文先转义，再只给槽位包一层。 */
export function renderPromptText(text, id) {
  const marked = escapeText(text).replace(/\{[^{}\n]+\}/g, (slot) => `<mark class="slot">${slot}</mark>`)
  return `<pre class="prompt-text" id="${escapeAttr(id)}">${marked}</pre>`
}

export function renderCopyButton(targetId, locale) {
  const copy = copyFor(locale)
  return `<button class="copy-button" type="button" data-copy="${escapeAttr(targetId)}"><span class="copy-idle">${escapeText(copy.copy)}</span><span class="copy-done">${escapeText(copy.copied)}</span></button>`
}

/** 对比表（全站所有对比页同一份写法）：宽屏是表格；窄屏一项一块，上面写比什么，下面每行「列名：内容」，不横滑。 */
export function renderCompareTable({ locale, tableClass = '', headHtml, cols, rows }) {
  const colon = locale === 'en' ? ': ' : '：'
  const body = rows.map((row) => {
    const cells = row.cells.map((cell, index) => {
      const extra = cell.className ? ` class="${cell.className}"` : ''
      return `<td${extra} data-label="${escapeAttr(`${cols[index + 1]}${colon}`)}">${cell.html}</td>`
    }).join('')
    return `<tr><th scope="row">${row.headHtml}</th>${cells}</tr>`
  }).join('\n')
  return `<table class="cmp-table${tableClass ? ` ${tableClass}` : ''}">
        <thead><tr>${headHtml ?? cols.map((col) => `<th scope="col">${escapeText(col)}</th>`).join('')}</tr></thead>
        <tbody>
${body}
        </tbody>
      </table>`
}
