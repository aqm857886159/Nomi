// 各页拼页面用的零件：页头、面包屑、分组跳转、卡片、出处与许可证、下载条、提示词块。样式都在 styles.mjs。
import { contentByLocale } from '../content.mjs'
import { escapeAttr, escapeText, externalAttrs, localizedPath } from '../shell.mjs'
import { labelledCell } from '../typeset.mjs'
import { libraryCopyByLocale } from './copy.mjs'

export const copyFor = (locale) => libraryCopyByLocale[locale]
export const localized = (locale, value) => (value && typeof value === 'object' ? value[locale] ?? value['zh-CN'] : value)

export function apiVendors(model, locale) {
  const names = copyFor(locale).vendorNames
  return (model?.vendors ?? [])
    .filter((vendor) => vendor.authType !== 'none')
    .map((vendor) => ({ ...vendor, name: names[vendor.key] ?? vendor.name }))
}

const normalizeResolution = (value) => String(value).trim().replace(/^(\d+)\s*[pP]$/, '$1p').replace(/^(\d+)\s*[kK]$/, '$1K')
const resolutionRank = (value) => {
  const progressive = /^(\d+)p$/.exec(value)
  if (progressive) return Number(progressive[1])
  const k = /^(\d+(?:\.\d+)?)K$/.exec(value)
  return k ? Number(k[1]) * 1000 : 0
}
export const sortedResolutions = (values) => [...new Set(values.map(normalizeResolution))].sort((left, right) => resolutionRank(left) - resolutionRank(right))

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

/** 分组跳转：一排小按钮 [{ id 或 href, label, count }]。 */
export function renderJump(anchors, label) {
  return `<nav class="jump" aria-label="${escapeAttr(label)}">${anchors.map((anchor) => `<a href="${escapeAttr(anchor.href ?? `#${anchor.id}`)}">${escapeText(anchor.label)}${anchor.count != null ? `<span>${anchor.count}</span>` : ''}</a>`).join('')}</nav>`
}

/** 每一页的开头：面包屑、一句大标题、一句小字、按钮、分组跳转。`media` 给了就放右半边（左边一句话，右边就是这句话的样子）。 */
/** 标题里的那个总数标出来，搜的时候由 finder.mjs 跟着结果改。 */
export const markCount = (html, count) => count == null ? html : html.replace(new RegExp(`(?<![\\d.])${count}(?![\\d.])`), `<span data-count-of="">${count}</span>`)

export function renderLibraryHero({ titleLead, titleEmphasis, lede, anchors = [], actions = [], chips = [], crumbs, locale, media = '', attrs = '', after = '', liveCount }) {
  const actionRow = actions.length
    ? `<div class="actions">${actions.map((action) => action.copyText !== undefined
      ? renderCopyButton(action.copyFallbackId, locale, { label: action.label, text: action.copyText })
      : `<a class="button${action.primary ? ' primary' : ''}"${action.download ? ' data-download-nomi' : ''} href="${escapeAttr(action.download ? action.href : localizedPath(locale, action.href))}">${escapeText(action.label)}</a>`).join('')}</div>`
    : ''
  // A model number next to a collection count must not read as one larger number.
  const separator = /\d$/.test(titleLead) && /^\d/.test(titleEmphasis) ? ' · ' : titleJoiner(locale)
  const emphasis = titleEmphasis ? `${separator}<em>${escapeText(titleEmphasis)}</em>` : ''
  const copy = [
    `<h1${attrs}><span>${markCount(escapeText(titleLead), liveCount)}</span>${emphasis}</h1>`,
    lede ? `<p class="lede">${escapeText(lede)}</p>` : '',
    chips.length ? `<ul class="chips">${chips.map((chip) => `<li>${escapeText(chip)}</li>`).join('')}</ul>` : '',
    actionRow,
  ].filter(Boolean).join('\n    ')
  const jump = anchors.length ? renderJump(anchors, crumbs?.at(-1)?.name ?? titleLead) : ''
  return `<section class="page-hero">
  <div class="wrap">
    ${[crumbs ? renderBreadcrumbs(crumbs, locale) : '', media ? `<div class="pair"><div>${copy}</div>${media}</div>` : copy, jump, after].filter(Boolean).join('\n    ')}
  </div>
</section>`
}

/** 一张卡：有真画面放画面，没有就只有字。`href` 为空时整张不可点（例如还没写介绍的模型）。 */
export function renderCard({ id, title, maker, body, samples = [], chips = [], media, href, meta, locale, className = '', kind, find, findMore, uncounted = false, eager = false }) {
  const tag = href ? 'a' : 'article'
  const attrs = `${id ? ` id="${escapeAttr(id)}"` : ''}${href ? ` href="${escapeAttr(localizedPath(locale, href))}"` : ''}${kind ? ` data-kind="${escapeAttr(kind)}"` : ''}${find ? ` data-find="${escapeAttr(find)}"` : ''}${findMore ? ` data-find-more="${escapeAttr(findMore)}"` : ''}${uncounted ? ' data-uncounted' : ''}`
  const text = [
    `<h3>${escapeText(title)}</h3>`,
    maker ? `<p class="card-maker">${escapeText(maker)}</p>` : '',
    body ? `<p class="card-text">${escapeText(body)}</p>` : '',
    samples.length ? `<ul class="card-samples">${samples.map((item) => `<li>${escapeText(item)}</li>`).join('')}</ul>` : '',
    chips.length ? `<ul class="chips">${chips.map((chip) => `<li>${escapeText(chip)}</li>`).join('')}</ul>` : '',
    meta ? `<p class="card-meta">${escapeText(meta)}</p>` : '',
  ].filter(Boolean).join('')
  if (!media) return `<${tag} class="card${className}"${attrs}>${text}</${tag}>`
  return `<${tag} class="media-card${className}"${attrs}><div class="card-media"><img src="${escapeAttr(media.src)}" alt="${escapeAttr(media.alt)}"${eager ? '' : ' loading="lazy"'} decoding="async" width="${media.width ?? 640}" height="${media.height ?? 360}" /></div><div class="card-body">${text}</div></${tag}>`
}

const CARDS_PER_ROW = 3

/**
 * 一组卡。同一行要么都有画面、要么都只有字（混着放标题就对不齐）：有画面的凑满整行排在前面，其余只留字排在后面。
 * 只有两张或四张时排成两列，不剩半行（`halves: false` 一律三列：模型库上下两组要同宽）。`foldAfter`：先露几张，其余带 .is-extra，由页面脚本收起（不开脚本就全露着）。
 */
export function renderCardGrid(cards, { foldAfter = 0, halves = true, eagerFirstRow = false } = {}) {
  const pictured = cards.filter((card) => card.media)
  const keep = pictured.length === cards.length ? pictured.length : pictured.length - (pictured.length % CARDS_PER_ROW)
  const first = pictured.slice(0, keep)
  const rest = cards.filter((card) => !first.includes(card)).map((card) => ({ ...card, media: null }))
  let index = 0
  return [first, rest].filter((group) => group.length).map((group) => {
    const allExtra = foldAfter > 0 && index >= foldAfter
    const html = group.map((card, position) => renderCard({ ...card, eager: eagerFirstRow && position < CARDS_PER_ROW, className: foldAfter > 0 && index++ >= foldAfter ? ' is-extra' : '' })).join('\n')
    return `<div class="card-grid${halves && (group.length === 2 || group.length === 4) ? ' two' : ''}${allExtra ? ' is-extra' : ''}">${html}</div>`
  }).join('\n')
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
export function renderAttribution({ source, authors = [source.author], license, licenseText, repositoryPath, locale, shared, changes = source.changes, pictures = '' }) {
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
    ${pictures ? `<div><dt>${escapeText(copy.pictures)}</dt><dd>${escapeText(pictures)}</dd></div>` : ''}
  </dl>
  ${fileLink}
  ${fullText}
</aside>`
}

/** 页底下载条：一句话 + 一颗按钮，全站同一条。 */
export function renderDownloadBand(locale, { title, body, id, actions, centered = false } = {}) {
  const content = contentByLocale[locale]
  const heading = title ?? copyFor(locale).downloadBand.title
  const line = body ?? copyFor(locale).downloadBand.body
  return `<section class="block download-band${centered ? ' centered' : ''}"${id ? ` id="${escapeAttr(id)}"` : ''}>
  <div class="wrap download-band-inner">
    <div>
      <h2${centered ? ' class="t-big"' : ''}>${escapeText(heading)}</h2>${line ? `\n      <p>${escapeText(line)}</p>` : ''}
    </div>
    <div class="actions">${actions ?? `<a class="button primary" data-download-nomi href="#download-options">${escapeText(content.hero.download)}</a>`}</div>
  </div>
</section>`
}

/** 技能库、提示词库页底那条：装上 Nomi 这些都在里面。 */
export const renderLibraryBand = (locale) => renderDownloadBand(locale, copyFor(locale).libraryBand)

/** 带槽位的提示词原文：`{品牌名}` 这类待填的地方用强调色标出来。原文先转义，再只给槽位包一层。 */
export function renderPromptText(text, id) {
  const marked = escapeText(text).replace(/\{[^{}\n]+\}/g, (slot) => `<mark class="slot">${slot}</mark>`)
  return `<pre class="prompt-text" id="${escapeAttr(id)}">${marked}</pre>`
}

/** 不带 `text` 时抄 `targetId` 那块字；带了就抄 `text`，`targetId` 只在剪贴板被拒时用（是链接就带人过去）。 */
export function renderCopyButton(targetId, locale, { label, text } = {}) {
  const copy = copyFor(locale)
  const whole = text === undefined ? '' : ` data-copy-text="${escapeAttr(text)}"`
  return `<button class="button copy-button" type="button" data-copy="${escapeAttr(targetId)}"${whole}><span class="copy-idle">${escapeText(label ?? copy.copy)}</span><span class="copy-done">${escapeText(copy.copied)}</span></button>`
}

/** 提示词原文 + 复制按钮。 */
export function renderPromptBlock(text, id, locale) {
  return `<div class="prompt-block">${renderPromptText(text, id)}${renderCopyButton(id, locale)}</div>`
}

/** 对比表（全站所有对比页同一份写法）：宽屏是表格；窄屏一项一块（typeset.css 的 row-cards）。 */
export function renderCompareTable({ tableClass = '', headHtml, cols, rows }) {
  const body = rows.map((row) => {
    const cells = row.cells.map((cell, index) => {
      const extra = cell.className ? ` class="${cell.className}"` : ''
      return labelledCell({ label: cols[index + 1], html: cell.html, attrs: extra })
    }).join('')
    return `<tr><th scope="row">${row.headHtml}</th>${cells}</tr>`
  }).join('\n')
  return `<div class="table-wrap"><table class="cmp-table row-cards${tableClass ? ` ${tableClass}` : ''}">
        <thead><tr>${headHtml ?? cols.map((col) => `<th scope="col">${escapeText(col)}</th>`).join('')}</tr></thead>
        <tbody>
${body}
        </tbody>
      </table></div>`
}
