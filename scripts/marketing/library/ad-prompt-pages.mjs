// 广告类目页（/prompts/advertising）和一条一页（/prompts/<名字>）。
// 卡片上只有封面、名字、一句话、复制；原文、怎么用、出处都在单条页。
import { facts } from '../../readme/facts.mjs'
import { renderFilmFrame } from '../films.mjs'
import { fitDescription } from '../seo-limits.mjs'
import { escapeAttr, escapeText, localizedPath, otherLocale, renderDocument } from '../shell.mjs'
import { siteFilmSrc } from '../site-films-manifest.mjs'
import { AD_GROUP, AD_KINDS, adPromptPath, adPrompts } from './ad-prompts.mjs'
import { authorCredit, copyFor, localized, renderAttribution, renderBreadcrumbs, renderLibraryBand } from './common.mjs'
import { libraryGroups, libraryPaths } from './data.mjs'
import { phonebarJs, renderPhonebar } from './phonebar.mjs'
import { crumbsFor, metadataFor } from './prompt-page-meta.mjs'
import { localizedChanges } from './skill-i18n.mjs'
import { adPromptsCss } from './styles.mjs'

/** 复制的是整条原文；剪贴板被拒时，单条页选中原文，卡片带人去单条页。 */
const copyAttrs = (entry, target) => `data-copy="${escapeAttr(target)}" data-copy-text="${escapeAttr(entry.text)}"`
const copyLabel = (idle, done) => `<span class="copy-idle">${escapeText(idle)}</span><span class="copy-done">${escapeText(done)}</span>`

function promptCard(entry, locale, { hidden = false } = {}) {
  const copy = copyFor(locale)
  const href = localizedPath(locale, adPromptPath(entry.slug))
  const cover = entry.cover
    ? `<div class="card-media square"><img src="${escapeAttr(entry.thumb ?? entry.cover.src)}" alt="" loading="lazy" decoding="async" width="${entry.cover.width}" height="${entry.cover.height}" /></div>`
    : ''
  return `<article class="media-card prompt-card" data-kind="${entry.kind}" data-find="${escapeAttr(`${entry.find} ${entry.seconds ?? ''} ${entry.seconds ?? ''}${locale === 'zh-CN' ? '秒' : 's'}`.toLowerCase())}"${hidden ? ' hidden' : ''}>
  <a class="prompt-card-link" id="card-${escapeAttr(entry.slug)}" href="${escapeAttr(href)}">${cover}<h3>${escapeText(entry.title)}</h3></a>
  <p class="card-text">${escapeText(entry.summary)}</p>
  <button class="button copy-button" type="button" ${copyAttrs(entry, `card-${entry.slug}`)} aria-label="${escapeAttr(copy.adPrompts.copyOne(entry.title))}">${copyLabel(copy.copy, copy.copied)}</button>
</article>`
}

const cardGrid = (entries, locale) => entries.length ? `<div class="card-grid prompt-grid">${entries.map((entry) => promptCard(entry, locale)).join('\n')}</div>` : ''

/** 搜字 + 选品类，都在这一页里筛；不开脚本时全部露着，搜索框不出来。 */
const FINDER_JS = `(() => {
  const root = document.querySelector('[data-prompt-finder]')
  if (!root) return
  const field = root.querySelector('input')
  const kinds = [...root.querySelectorAll('[data-kind-pick]')]
  const cards = [...document.querySelectorAll('.prompt-card')]
  const grids = [...document.querySelectorAll('.prompt-grid')]
  const empty = document.querySelector('[data-prompt-empty]')
  let kind = ''
  const words = () => field.value.toLowerCase().replace(/(\\d)\\s+(?=秒|s\\b)/g, '$1').split(/\\s+/).filter(Boolean)
  // 从单条页退回来，搜的词和选的品类还在。
  const remember = () => history.replaceState({ ...history.state, find: field.value, kind }, '')
  const recall = () => { field.value = history.state?.find ?? field.value; kind = history.state?.kind ?? kind; apply() }
  const apply = () => {
    const wanted = words()
    let shown = 0
    for (const card of cards) {
      const hit = (!kind || card.dataset.kind === kind) && wanted.every((word) => card.dataset.find.includes(word))
      card.hidden = !hit
      if (hit) shown += 1
    }
    for (const grid of grids) grid.hidden = ![...grid.children].some((card) => !card.hidden)
    for (const pick of kinds) pick.setAttribute('aria-pressed', String(pick.dataset.kindPick === kind))
    empty.hidden = shown > 0
  }
  field.addEventListener('input', () => { apply(); remember() })
  root.addEventListener('submit', (event) => event.preventDefault())
  root.addEventListener('click', (event) => {
    const pick = event.target.closest('[data-kind-pick]')
    if (!pick) return
    kind = pick.dataset.kindPick
    apply()
    remember()
  })
  empty.querySelector('button').addEventListener('click', () => { field.value = ''; kind = ''; apply(); remember(); field.focus() })
  for (const part of root.querySelectorAll('[hidden]')) part.hidden = false
  window.addEventListener('pageshow', recall)
})()`

export function renderAdPrompts(locale, runtimeFacts, data) {
  const copy = copyFor(locale)
  const entries = adPrompts(data, locale)
  const group = libraryGroups(data, 'effect').find((candidate) => candidate.id === AD_GROUP)
  const label = localized(locale, group.label)
  const path = libraryPaths.effectGroup(AD_GROUP)
  const crumbs = crumbsFor(locale, [{ name: label, path }])
  const title = copy.adPrompts.title(entries.length)
  const picks = [{ id: '', label: copy.adPrompts.all }, ...AD_KINDS.map((kind) => ({ id: kind.id, label: kind.label[locale] }))]
  const main = `<section class="page-hero">
  <div class="wrap">
    ${renderBreadcrumbs(crumbs, locale)}
    <form class="prompt-finder" data-prompt-finder role="search">
      <h1>${escapeText(title)}</h1>
      <input type="search" class="field" hidden aria-label="${escapeAttr(copy.adPrompts.search)}" placeholder="${escapeAttr(copy.adPrompts.search)}" enterkeyhint="search" />
      <div class="jump" role="group" hidden aria-label="${escapeAttr(copy.adPrompts.kinds)}">${picks.map((pick) => `<button type="button" class="button" data-kind-pick="${pick.id}" aria-pressed="${pick.id === ''}">${escapeText(pick.label)}</button>`).join('')}</div>
    </form>
  </div>
</section>
<section class="block prompt-results" id="prompts" aria-label="${escapeAttr(title)}">
  <div class="wrap">
    ${cardGrid(entries.filter((entry) => entry.cover), locale)}
    ${cardGrid(entries.filter((entry) => !entry.cover), locale)}
    <div class="prompt-empty" data-prompt-empty hidden><p>${escapeText(copy.adPrompts.empty)}</p><button class="button" type="button">${escapeText(copy.adPrompts.showAll)}</button></div>
  </div>
</section>
${renderLibraryBand(locale)}`
  const canonical = `${runtimeFacts.siteUrl}${localizedPath(locale, path)}`
  const metadata = metadataFor(locale, runtimeFacts, {
    path,
    title: copy.effectGroup.metaTitle(label, entries.length, copy.kindWord.video),
    description: copy.adPrompts.metaDescription(entries.length),
    imageAlt: label,
    crumbs,
    pageType: 'CollectionPage',
    graph: [{ '@type': 'ItemList', '@id': `${canonical}#items`, numberOfItems: entries.length, itemListElement: entries.map((entry, index) => ({ '@type': 'ListItem', position: index + 1, name: entry.title, url: `${runtimeFacts.siteUrl}${localizedPath(locale, adPromptPath(entry.slug))}` })) }],
  })
  return renderDocument({ locale, pageKey: 'prompts', runtimeFacts, metadata, css: adPromptsCss(), main, alternateHref: localizedPath(otherLocale(locale), path), extraScripts: [FINDER_JS] })
}

/** 要换成自己的地方标色：目录里的条目用括号写着，自己那条按登记的词。 */
function markSwaps(text, swap = []) {
  const own = swap.map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
  const pattern = new RegExp([...own, String.raw`\{[^{}\n]+\}`, String.raw`\[(?:brand|product)\]`].join('|'), 'g')
  return escapeText(text).replace(pattern, (slot) => `<mark class="slot">${slot}</mark>`)
}

function renderPromptParts(entry, locale) {
  const copy = copyFor(locale)
  if (entry.parts.length === 1) return `<pre class="prompt-text" id="prompt">${markSwaps(entry.text)}</pre>`
  const steps = [...(entry.product ? [{ ...entry.product, id: 'product-photo', title: copy.adPrompts.productTitle }] : []), ...entry.parts.map((part, index) => ({ ...part, id: `shot-${index + 1}` }))]
  return `<ol class="prompt-shots" id="prompt">${steps.map((step) => `<li>
    <img src="${escapeAttr(step.media.src)}" alt="${escapeAttr(step.media.alt)}" width="${step.media.width}" height="${step.media.height}" decoding="async" />
    <div><h3>${escapeText(step.title)}</h3><p id="${step.id}">${markSwaps(step.text, entry.swap)}</p></div>
    <button class="button copy-button" type="button" data-copy="${step.id}" data-copy-text="${escapeAttr(step.text)}" aria-label="${escapeAttr(copy.adPrompts.copyOne(step.title))}">${copyLabel(copy.copy, copy.copied)}</button>
  </li>`).join('\n')}</ol>`
}

function factChips(entry, locale) {
  const copy = copyFor(locale).adPrompts
  return [
    entry.parts.length > 1 ? copy.shots(entry.parts.length, facts.seconds) : entry.seconds ? copy.seconds(entry.seconds) : null,
    entry.shape ? copy.shapes[entry.shape] : null,
    entry.ownFilm ? `Seedance 2.0 mini · ${facts.tier}` : null,
  ].filter(Boolean)
}

export function renderAdPromptDetail(locale, runtimeFacts, data, slug) {
  const copy = copyFor(locale)
  const entries = adPrompts(data, locale)
  const entry = entries.find((candidate) => candidate.slug === slug)
  const group = libraryGroups(data, 'effect').find((candidate) => candidate.id === AD_GROUP)
  const path = adPromptPath(slug)
  const crumbs = crumbsFor(locale, [{ name: localized(locale, group.label), path: libraryPaths.effectGroup(AD_GROUP) }, { name: entry.title, path }])
  const portrait = entry.cover && entry.cover.height > entry.cover.width
  const cover = entry.cover
    ? `<div class="prompt-cover">${renderFilmFrame({ poster: entry.cover, alt: entry.cover.alt, filmSrc: entry.ownFilm ? siteFilmSrc(entry.slug) : null, ariaLabel: entry.title, locale, eager: true })}</div>`
    : ''
  const swappable = entry.swap || /\{[^{}\n]+\}|\[(?:brand|product)\]/.test(entry.text)
  const primary = `<button class="button primary copy-button" type="button" ${copyAttrs(entry, 'prompt')}>${copyLabel(copy.adPrompts.copyPrompt, copy.copied)}</button>`
  const download = `<a class="button" data-download-nomi href="#download-options">${escapeText(copy.downloadNomi)}</a>`
  const related = entries.filter((other) => other.kind === entry.kind && other.slug !== slug && other.cover).slice(0, 4)
  const attribution = entry.item
    ? renderAttribution({ source: entry.item.source, license: entry.item.license, licenseText: entry.item.licenseText, repositoryPath: null, locale, shared: runtimeFacts, changes: localizedChanges(entry.item, locale) })
    : ''
  const main = `<section class="page-hero prompt-page${portrait ? ' is-portrait' : ''}${cover ? '' : ' is-text'}">
  <div class="wrap">
    ${renderBreadcrumbs(crumbs, locale)}
    <div class="prompt-layout">
      <div class="prompt-head"><h1>${escapeText(entry.title)}</h1><p class="lede">${escapeText(entry.summary)}</p><ul class="chips">${factChips(entry, locale).map((chip) => `<li>${escapeText(chip)}</li>`).join('')}</ul><div class="actions">${primary}${download}</div></div>
      ${cover}
      <div class="prompt-body">
        ${swappable ? `<p>${escapeText(copy.adPrompts.swapHint)}</p>` : ''}
        ${renderPromptParts(entry, locale)}
      </div>
    </div>
  </div>
</section>
<section class="block"><div class="wrap"><h2>${escapeText(copy.adPrompts.inNomiTitle)}</h2><p class="body">${escapeText(entry.ownFilm ? copy.adPrompts.inNomiFilm : copy.adPrompts.inNomi)}</p>${attribution}</div></section>
<section class="block"><div class="wrap"><div class="section-head"><h2>${escapeText(copy.adPrompts.related)}</h2><a class="text-link" href="${escapeAttr(localizedPath(locale, libraryPaths.effectGroup(AD_GROUP)))}">${escapeText(copy.adPrompts.seeAll(entries.length))}</a></div>${cardGrid(related, locale)}</div></section>
${renderLibraryBand(locale)}
${renderPhonebar({ html: primary + download })}`
  const canonical = `${runtimeFacts.siteUrl}${localizedPath(locale, path)}`
  const credit = entry.item ? authorCredit(entry.item.source.author) : null
  const metadata = metadataFor(locale, runtimeFacts, {
    path,
    title: copy.adPrompts.oneMetaTitle(entry.title),
    description: fitDescription(copy.adPrompts.oneMetaDescription(entry.title, entry.summary), { locale, suffix: copy.adPrompts.oneMetaSuffix }),
    imageAlt: entry.title,
    crumbs,
    image: entry.item?.preview?.[1280],
    graph: [{ '@type': 'CreativeWork', '@id': `${canonical}#prompt`, name: entry.title, text: entry.text, ...(entry.item ? { license: entry.item.license, author: { '@type': 'Person', name: credit.name, ...(credit.url ? { sameAs: entry.item.source.author } : {}) }, isBasedOn: entry.item.source.url } : {}) }],
  })
  return renderDocument({ locale, pageKey: 'prompts', runtimeFacts, metadata, css: adPromptsCss(), main, alternateHref: localizedPath(otherLocale(locale), path), extraScripts: [phonebarJs()] })
}

export function adPromptPages(data) {
  return adPrompts(data, 'zh-CN').map(({ slug }) => ({
    render: (locale, runtimeFacts) => renderAdPromptDetail(locale, runtimeFacts, data, slug),
    output: { 'zh-CN': `marketing/prompts/${slug}.html`, en: `marketing/en/prompts/${slug}.html` },
  }))
}
