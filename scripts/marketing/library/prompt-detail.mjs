// 提示词单条页（/prompts/<名字>）：左边画面，右边名字、一句话、原文、复制。卡片也在这儿，类目页和「同类的」共用。
import { facts } from '../../readme/facts.mjs'
import { renderFilmFrame } from '../films.mjs'
import { fitDescription } from '../seo-limits.mjs'
import { escapeAttr, escapeText, externalAttrs, localizedPath, otherLocale, renderDocument } from '../shell.mjs'
import { siteFilmSrc } from '../site-films-manifest.mjs'
import { authorCredit, copyFor, renderAttribution, renderBreadcrumbs, renderLibraryBand } from './common.mjs'
import { phonebarJs, renderPhonebar } from './phonebar.mjs'
import { SLOT } from './prompt-entries.mjs'
import { crumbsFor, metadataFor } from './prompt-page-meta.mjs'
import { localizedChanges } from './skill-i18n.mjs'
import { promptsCss } from './styles.mjs'

const LANGUAGE_NAME = { 'zh-CN': '中文', en: 'English' }

/** 这一页先放哪种语言的原文：有本页语言的就放它，没有就放原文自己的。 */
const shownBody = (entry, locale) => (entry.bodies[locale] ? locale : otherLocale(locale))

/** 复制的是整条原文；剪贴板被拒时，单条页选中原文，卡片带人去单条页。 */
const copyAttrs = (text, target) => `data-copy="${escapeAttr(target)}" data-copy-text="${escapeAttr(text)}"`
const copyLabel = (idle, done) => `<span class="copy-idle">${escapeText(idle)}</span><span class="copy-done">${escapeText(done)}</span>`

function promptCard(entry, locale, wide, eager) {
  const copy = copyFor(locale)
  const cover = entry.cover
    ? `<div class="card-media${wide ? '' : ' square'}"><img src="${escapeAttr(entry.thumb ?? entry.cover.src)}" alt=""${eager ? '' : ' loading="lazy"'} decoding="async" width="${entry.cover.width}" height="${entry.cover.height}" /></div>`
    : ''
  const seconds = entry.seconds ? ` ${entry.seconds}${locale === 'zh-CN' ? '秒' : 's'}` : ''
  return `<article class="media-card prompt-card" id="${escapeAttr(entry.name)}"${entry.kind ? ` data-kind="${entry.kind}"` : ''} data-find="${escapeAttr(`${entry.find}${seconds}`.toLowerCase())}">
  <a class="prompt-card-link" id="card-${escapeAttr(entry.name)}" href="${escapeAttr(localizedPath(locale, entry.path))}">${cover}<h3>${escapeText(entry.title)}</h3></a>
  ${entry.summary ? `<p class="card-text">${escapeText(entry.summary)}</p>` : ''}
  <button class="button copy-button" type="button" ${copyAttrs(entry.bodies[shownBody(entry, locale)].text, `card-${entry.name}`)} aria-label="${escapeAttr(copy.promptPages.copyOne(entry.title))}">${copyLabel(copy.copy, copy.copied)}</button>
</article>`
}

/** 有画面的一格一格排在前，只有字的另起一组。整组画面都是横的就按横的放，不裁成方的。 */
export function promptCards(entries, locale, { eagerFirstRow = false } = {}) {
  const wide = entries.every((entry) => !entry.cover || entry.cover.width > entry.cover.height)
  return [entries.filter((entry) => entry.cover), entries.filter((entry) => !entry.cover)]
    .filter((group) => group.length)
    .map((group) => `<div class="card-grid prompt-grid">${group.map((entry, position) => promptCard(entry, locale, wide, eagerFirstRow && entry.cover && position < 4)).join('\n')}</div>`).join('\n')
}

/** 要换成自己的地方标色：目录里的条目用括号写着，自己那条按登记的词。 */
function markSwaps(text, swap = []) {
  const own = swap.map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
  return escapeText(text).replace(new RegExp([...own, SLOT].join('|'), 'g'), (slot) => `<mark class="slot">${slot}</mark>`)
}

function renderBody(entry, body, language, locale) {
  const copy = copyFor(locale)
  const lang = language === locale ? '' : ` lang="${language}"`
  if (body.parts.length === 1) return `<pre class="prompt-text" id="prompt-${language}"${lang}>${markSwaps(body.text)}</pre>`
  const steps = [{ ...body.product, id: 'product-photo', title: copy.promptPages.productTitle }, ...body.parts.map((part, index) => ({ ...part, id: `shot-${index + 1}` }))]
  return `<h2 class="visually-hidden">${escapeText(copy.promptPages.stepsHeading)}</h2><ol class="prompt-shots" id="prompt-${language}"${lang}>${steps.map((step) => `<li>
    <img src="${escapeAttr(step.media.src)}" alt="${escapeAttr(step.media.alt)}" width="${step.media.width}" height="${step.media.height}" decoding="async" />
    <div><h3>${escapeText(step.title)}</h3><p id="${step.id}-${language}">${markSwaps(step.text, body.swap)}</p></div>
    <button class="button copy-button" type="button" ${copyAttrs(step.text, `${step.id}-${language}`)} aria-label="${escapeAttr(copy.promptPages.copyOne(step.title))}">${copyLabel(copy.copy, copy.copied)}</button>
  </li>`).join('\n')}</ol>`
}

/** 中英两份都有才出切换；换过去，「复制提示词」抄的也跟着换。不开脚本就只看本页语言那份。 */
const LANGUAGE_JS = (texts) => `(() => {
  const texts = ${JSON.stringify(texts).replaceAll('<', '\\u003c')}
  const picks = document.querySelector('[data-body-picks]')
  picks.hidden = false
  picks.addEventListener('click', (event) => {
    const lang = event.target.closest('[data-body-pick]')?.dataset.bodyPick
    if (!lang) return
    for (const pick of picks.children) pick.setAttribute('aria-pressed', String(pick.dataset.bodyPick === lang))
    for (const body of document.querySelectorAll('[data-body]')) body.hidden = body.dataset.body !== lang
    for (const button of document.querySelectorAll('[data-copy-whole]')) { button.dataset.copy = 'prompt-' + lang; button.dataset.copyText = texts[lang] }
  })
})()`

function factChips(entry, body, bodyLanguage, locale) {
  const copy = copyFor(locale).promptPages
  return [
    copy.media[entry.medium],
    body.parts.length > 1 ? copy.shots(body.parts.length, facts.seconds) : entry.seconds ? copy.seconds(entry.seconds) : null,
    entry.shape ? copy.shapes[entry.shape] : null,
    entry.ownFilm ? `Seedance 2.0 mini · ${facts.tier}` : null,
    bodyLanguage === locale ? null : copy.originalIn[bodyLanguage],
  ].filter(Boolean)
}

/** 同类的放四张：先挑同一小类里有画面的，从自己后面接着数；一张画面都凑不齐就放只有字的。 */
function relatedTo(entry, group) {
  const at = group.entries.indexOf(entry)
  const next = [...group.entries.slice(at + 1), ...group.entries.slice(0, at)]
  const same = entry.kind ? next.filter((other) => other.kind === entry.kind) : next
  const pictured = same.filter((other) => other.cover)
  return (pictured.length > 1 ? pictured : same.filter((other) => !other.cover)).slice(0, 4)
}

/** 公开合集的出处：原仓库和许可证，类目页和单条页同一块。 */
export const collectionCredit = (collection, locale) => {
  const copy = copyFor(locale)
  return `<aside class="attribution"><dl>
      <div><dt>${escapeText(copy.collection.upstream)}</dt><dd><a href="${escapeAttr(collection.sourceUrl)}" ${externalAttrs}>${escapeText(collection.sourceUrl.replace('https://github.com/', ''))}</a></dd></div>
      <div><dt>${escapeText(copy.license)}</dt><dd>${escapeText(collection.license)}</dd></div>
    </dl></aside>`
}

export function renderPromptDetail(locale, runtimeFacts, group, entry) {
  const copy = copyFor(locale)
  const words = copy.promptPages
  const alone = entry.path === group.path
  const crumbs = crumbsFor(locale, [...(alone ? [] : [{ name: group.label, path: group.path }]), { name: entry.title, path: entry.path }])
  const language = shownBody(entry, locale)
  const body = entry.bodies[language]
  const languages = [language, otherLocale(language)].filter((candidate) => entry.bodies[candidate])
  const portrait = entry.cover && entry.cover.height > entry.cover.width
  const cover = entry.cover
    ? `<div class="prompt-cover">${renderFilmFrame({ poster: entry.cover, alt: entry.cover.alt, filmSrc: entry.ownFilm ? siteFilmSrc(entry.slug) : null, ariaLabel: entry.title, locale, eager: true })}</div>`
    : ''
  const swappable = body.swap || new RegExp(SLOT).test(body.text)
  const primary = `<button class="button primary copy-button" type="button" data-copy-whole ${copyAttrs(body.text, `prompt-${language}`)}>${copyLabel(words.copyPrompt, copy.copied)}</button>`
  const download = `<a class="button" data-download-nomi href="#download-options">${escapeText(copy.downloadNomi)}</a>`
  const picks = languages.length > 1
    ? `<div class="jump" role="group" data-body-picks hidden aria-label="${escapeAttr(words.languages)}">${languages.map((candidate) => `<button type="button" class="button" data-body-pick="${candidate}" aria-pressed="${candidate === language}" lang="${candidate}">${escapeText(LANGUAGE_NAME[candidate])}</button>`).join('')}</div>`
    : ''
  const related = relatedTo(entry, group)
  const attribution = group.collection
    ? collectionCredit(group.collection, locale)
    : entry.source
      ? renderAttribution({ source: entry.source.source, license: entry.source.license, licenseText: entry.source.licenseText, repositoryPath: null, locale, shared: runtimeFacts, changes: localizedChanges(entry.source, locale), pictures: entry.ownPicture ? copy.ownFilmPictures : '' })
      : ''
  const main = `<section class="page-hero prompt-page${portrait ? ' is-portrait' : ''}${cover ? '' : ' is-text'}">
  <div class="wrap">
    ${renderBreadcrumbs(crumbs, locale)}
    <div class="prompt-layout">
      <div class="prompt-head"><h1>${escapeText(entry.title)}</h1>${entry.summary ? `<p class="lede">${escapeText(entry.summary)}</p>` : ''}<ul class="chips">${factChips(entry, body, language, locale).map((chip) => `<li>${escapeText(chip)}</li>`).join('')}</ul><div class="actions">${primary}${download}</div></div>
      ${cover}
      <div class="prompt-body">
        ${picks}
        ${swappable ? `<p>${escapeText(words.swapHint)}</p>` : ''}
        ${languages.map((candidate) => `<div data-body="${candidate}"${candidate === language ? '' : ' hidden'}>${renderBody(entry, entry.bodies[candidate], candidate, locale)}</div>`).join('\n')}
      </div>
    </div>
  </div>
</section>
<section class="block"><div class="wrap"><h2>${escapeText(words.inNomiTitle)}</h2><p class="body">${escapeText(entry.ownFilm ? words.inNomiFilm : words.inNomi)}</p>${attribution}</div></section>
${related.length ? `<section class="block" aria-labelledby="related-title"><div class="wrap"><div class="section-head"><h2 id="related-title">${escapeText(words.related)}</h2><a class="text-link" href="${escapeAttr(localizedPath(locale, group.path))}">${escapeText(words.seeAll(group.entries.length))}</a></div>${promptCards(related, locale)}</div></section>` : ''}
${renderLibraryBand(locale)}
${renderPhonebar({ html: primary + download })}`
  const canonical = `${runtimeFacts.siteUrl}${localizedPath(locale, entry.path)}`
  const credit = entry.source ? authorCredit(entry.source.source.author) : null
  const metadata = metadataFor(locale, runtimeFacts, {
    path: entry.path,
    unlisted: entry.unlisted,
    title: words.oneMetaTitle(entry.title),
    description: fitDescription(words.oneMetaDescription(entry.title, entry.summary), { locale, suffix: words.oneMetaSuffix }),
    imageAlt: entry.title,
    crumbs,
    image: entry.source?.preview?.[1280],
    graph: [{ '@type': 'CreativeWork', '@id': `${canonical}#prompt`, name: entry.title, text: body.text, ...(credit ? { license: entry.source.license, author: { '@type': 'Person', name: credit.name, ...(credit.url ? { sameAs: credit.url } : {}) }, isBasedOn: entry.source.source.url } : {}) }],
  })
  return renderDocument({
    locale, pageKey: 'prompts', runtimeFacts, metadata, css: promptsCss(), main,
    alternateHref: localizedPath(otherLocale(locale), entry.path),
    extraScripts: [phonebarJs(), ...(picks ? [LANGUAGE_JS(Object.fromEntries(languages.map((candidate) => [candidate, entry.bodies[candidate].text])))] : [])],
  })
}
