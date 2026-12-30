// 提示词库：库首页、效果分类页（一类一页，每条带锚点）、表情预设、开源合集。
// 一条只有一句话的效果不单独成页（方案 §4：薄页），合集也不拆成一条一页（原文早已公开，是重复内容）。
import { contentByLocale } from '../content.mjs'
import { filmShowcaseCss, renderFilmDisclosure, renderFilmShowcase } from '../films.mjs'
import { note } from '../note.mjs'
import { buildMetadata } from '../metadata.mjs'
import { escapeAttr, escapeText, externalAttrs, localizedPath, otherLocale, renderDocument } from '../shell.mjs'
import { authorCredit, copyFor, localized, renderAttribution, renderCardGrid, renderJump, renderLibraryBand, renderLibraryHero, renderPromptBlock } from './common.mjs'
import { collectionsWithPages, libraryGroups, libraryPaths } from './data.mjs'
import { isEnglishText, localizedChanges, skillSummary, zhCollectionEntry } from './skill-i18n.mjs'
import { groupMedia, skillMedia } from './skill-stills.mjs'
import { libraryCss } from './styles.mjs'

const crumbsFor = (locale, tail = []) => [
  { name: copyFor(locale).crumbHome, path: '/' },
  { name: copyFor(locale).prompts.name, path: libraryPaths.prompts },
  ...tail,
]

function metadataFor(locale, runtimeFacts, { path, title, description, imageAlt, crumbs, pageType, graph = [], image }) {
  const content = contentByLocale[locale]
  return buildMetadata(locale, {
    path: localizedPath(locale, path),
    htmlLang: content.htmlLang,
    ogLocale: content.ogLocale,
    pageType,
    image,
    meta: { title, description, imageAlt },
    alternates: { 'zh-CN': path, en: localizedPath('en', path) },
    breadcrumbs: crumbs.map((crumb) => ({ name: crumb.name, path: localizedPath(locale, crumb.path) })),
    graph,
  }, runtimeFacts)
}

const groupKindWord = (group, locale) => copyFor(locale).kindWord[group.items[0].appliesTo[0]] ?? ''

/** 合集在这种语言的页面上叫什么：copy 里登记了就用登记的，没有就用 App 提示词来源里的名字。 */
const collectionName = (collection, locale) => copyFor(locale).collectionLabels[collection.id] ?? collection.label

export function renderPromptIndex(locale, runtimeFacts, data) {
  const copy = copyFor(locale)
  const groups = libraryGroups(data, 'effect')
  const effectCount = groups.reduce((sum, group) => sum + group.items.length, 0)
  const total = effectCount + data.expressions.length + data.collections.reduce((sum, collection) => sum + collection.prompts.length, 0)
  const crumbs = crumbsFor(locale)
  const expressionCover = data.expressions.find((item) => item.media)?.media
  const effectCards = [
    ...groups.map((group) => ({
      title: localized(locale, group.label),
      body: copy.groupIntro[group.id],
      meta: copy.prompts.count(group.items.length),
      media: groupMedia(group, locale, localized(locale, group.label)),
      href: libraryPaths.effectGroup(group.id),
      locale,
    })),
    {
      id: 'expressions',
      title: copy.expressions.name,
      body: copy.expressions.lede,
      meta: copy.prompts.count(data.expressions.length),
      media: expressionCover ? { src: expressionCover[640], alt: copy.expressions.name } : null,
      href: libraryPaths.expressions,
      locale,
    },
  ]
  const withPages = new Set(collectionsWithPages(data).map((collection) => collection.id))
  const collectionCards = data.collections.map((collection) => ({
    title: collectionName(collection, locale),
    body: collection.sourceUrl.replace('https://github.com/', ''),
    meta: collection.prompts.length ? copy.prompts.count(collection.prompts.length) : null,
    href: withPages.has(collection.id) ? libraryPaths.collection(collection.id) : null,
    locale,
  }))
  const main = [
    renderLibraryHero({
      titleLead: copy.prompts.titleLead(total),
      titleEmphasis: copy.prompts.titleEmphasis,
      anchors: [
        { id: 'effects', label: copy.prompts.sections.effects, count: effectCount + data.expressions.length },
        { id: 'collections', label: copy.prompts.sections.collections, count: data.collections.length },
      ],
      actions: [
        { label: copy.downloadNomi, href: '#download-options', download: true, primary: true },
      ],
      crumbs,
      locale,
    }),
    renderFilmShowcase({ filmKey: 'roast', locale, id: 'recall-preset', eager: true }),
    `<section class="block" id="effects"><div class="wrap"><div class="section-head"><h2>${escapeText(copy.prompts.sections.effects)}</h2></div>${renderCardGrid(effectCards)}</div></section>`,
    `<section class="block" id="collections"><div class="wrap"><div class="section-head"><h2>${escapeText(copy.prompts.sections.collections)}</h2></div>${renderCardGrid(collectionCards)}</div></section>`,
    renderFilmDisclosure(locale, { hasSyntheticVoice: true, includeEarthCredits: false }),
    renderLibraryBand(locale),
  ].join('\n')
  const metadata = metadataFor(locale, runtimeFacts, {
    path: libraryPaths.prompts,
    title: copy.prompts.metaTitle(total),
    description: copy.prompts.metaDescription,
    imageAlt: copy.prompts.name,
    crumbs,
    pageType: 'CollectionPage',
  })
  return renderDocument({ locale, pageKey: 'prompts', runtimeFacts, metadata, css: libraryCss() + filmShowcaseCss, main, alternateHref: localizedPath(otherLocale(locale), libraryPaths.prompts) })
}

/**
 * 一条效果：真画面（有才放）、中英名、一句说明、原文（槽位高亮）、复制。锚点用条目名，分享链接能直达这一条。
 * 中文页遇到英文提示词原文时，上方始终给出一句中文说明，保留原文不改动。
 */
function effectEntry(item, media, locale, showSummary) {
  const textId = `prompt-${item.name}`
  const other = otherLocale(locale)
  const summary = skillSummary(item, locale)
  const displaySummary = showSummary || (locale === 'zh-CN' && isEnglishText(item.body))
  return promptCard({
    id: item.name,
    media,
    heading: `${escapeText(localized(locale, item.title))} <span class="alt-name" lang="${other === 'en' ? 'en' : 'zh-CN'}">${escapeText(localized(other, item.title))}</span>`,
    summary: displaySummary ? summary : '',
    text: item.body,
    textId,
    locale,
  })
}

/** 一条能直接复制的提示词：画面（有才放）、名字、一句话、原文 + 复制。 */
function promptCard({ id, media, square = false, heading, summary = '', text, textId, locale }) {
  const body = `<h3>${heading}</h3>${summary ? `<p class="card-text">${escapeText(summary)}</p>` : ''}${renderPromptBlock(text, textId, locale)}`
  if (!media) return `<article class="card" id="${escapeAttr(id)}">${body}</article>`
  return `<article class="media-card" id="${escapeAttr(id)}"><div class="card-media${square ? ' square' : ''}"><img src="${escapeAttr(media.src)}" alt="${escapeAttr(media.alt)}" loading="lazy" decoding="async" width="${media.width}" height="${media.height}" /></div><div class="card-body">${body}</div></article>`
}

/** 两列排：有画面的凑满整行在前，其余只留字在后，同一行高低一致。 */
function promptGrid(items, render) {
  const pictured = items.filter((entry) => entry.media)
  const keep = pictured.length === items.length ? pictured.length : pictured.length - (pictured.length % 2)
  const first = pictured.slice(0, keep)
  const rest = items.filter((entry) => !first.includes(entry)).map((entry) => ({ ...entry, media: null }))
  return [first, rest].filter((group) => group.length).map((group) => `<div class="card-grid two">${group.map(render).join('\n')}</div>`).join('\n')
}

export function renderEffectGroup(locale, runtimeFacts, data, group) {
  const copy = copyFor(locale)
  const label = localized(locale, group.label)
  const path = libraryPaths.effectGroup(group.id)
  const crumbs = crumbsFor(locale, [{ name: label, path }])
  // 同一个来源地址下的几条合成一块署名，但每一位作者都要署上，一位都不能被去重吃掉。
  const bySource = new Map()
  for (const item of group.items) {
    const entry = bySource.get(item.source.url) ?? { item, authors: [] }
    bySource.set(item.source.url, { item, authors: [...new Set([...entry.authors, item.source.author])] })
  }
  const sources = [...bySource.values()]
  const others = libraryGroups(data, 'effect').filter((other) => other.id !== group.id)
  const hasSlots = group.items.some((item) => /\{[^{}\n]+\}/.test(item.body))
  const entries = group.items.map((item) => ({ item, media: skillMedia(item, locale, localized(locale, item.title)) }))
  const ownFilm = entries.some((entry) => entry.media?.ownFilm)
  const showSummary = new Set(group.items.map((item) => skillSummary(item, locale))).size > 1
  const main = `${renderLibraryHero({
    titleLead: `${group.items.length} ${locale === 'zh-CN' ? '条' : ''}`.trim(),
    titleEmphasis: locale === 'zh-CN' ? `${label}提示词` : `${label.toLowerCase()} ${group.items.length === 1 ? 'prompt' : 'prompts'}`,
    actions: [
      { label: copy.downloadNomi, href: '#download-options', download: true, primary: true },
    ],
    crumbs,
    locale,
  })}
<section class="block">
  <div class="wrap">
    ${hasSlots ? note(escapeText(copy.effectGroup.slotHint)) : ''}
    ${promptGrid(entries, (entry) => effectEntry(entry.item, entry.media, locale, showSummary))}
  </div>
</section>
<section class="block">
  <div class="wrap reading">
    <h2>${escapeText(copy.effectGroup.howtoTitle)}</h2>
    <div class="skill-main">
      <p>${escapeText(copy.effectGroup.howto)}</p>
      ${sources.map(({ item, authors }, index) => renderAttribution({ source: item.source, authors, license: item.license, licenseText: item.licenseText, repositoryPath: null, locale, shared: runtimeFacts, changes: localizedChanges(item, locale), pictures: index === 0 && ownFilm ? copy.ownFilmPictures : '' })).join('\n')}
    </div>
  </div>
</section>
<section class="block">
  <div class="wrap">
    <div class="section-head"><h2>${escapeText(copy.effectGroup.otherGroups)}</h2></div>
    ${renderJump(others.map((other) => ({ href: localizedPath(locale, libraryPaths.effectGroup(other.id)), label: localized(locale, other.label), count: other.items.length })), copy.effectGroup.otherGroups)}
  </div>
</section>
${renderLibraryBand(locale)}`
  const canonical = `${runtimeFacts.siteUrl}${localizedPath(locale, path)}`
  const works = group.items.map((item) => ({
    '@type': 'CreativeWork',
    '@id': `${canonical}#${item.name}`,
    name: localized(locale, item.title),
    text: item.body,
    license: item.license,
    author: { '@type': 'Person', name: authorCredit(item.source.author).name, ...(authorCredit(item.source.author).url ? { sameAs: item.source.author } : {}) },
    isBasedOn: item.source.url,
  }))
  const metadata = metadataFor(locale, runtimeFacts, {
    path,
    title: copy.effectGroup.metaTitle(label, group.items.length, groupKindWord(group, locale)),
    description: copy.effectGroup.metaDescription(label, group.items.length),
    imageAlt: label,
    crumbs,
    pageType: 'CollectionPage',
    graph: [{ '@type': 'ItemList', '@id': `${canonical}#items`, numberOfItems: works.length, itemListElement: works.map((work, index) => ({ '@type': 'ListItem', position: index + 1, item: work })) }],
  })
  return renderDocument({ locale, pageKey: 'prompts', runtimeFacts, metadata, css: libraryCss(), main, alternateHref: localizedPath(otherLocale(locale), path) })
}

export function renderExpressions(locale, runtimeFacts, data) {
  const copy = copyFor(locale)
  const crumbs = crumbsFor(locale, [{ name: copy.expressions.name, path: libraryPaths.expressions }])
  const entries = data.expressions.map((item) => ({ item, media: item.media ? { src: item.media[640], alt: item.title, width: 640, height: 640 } : null }))
  const main = `${renderLibraryHero({
    titleLead: copy.expressions.title(data.expressions.length),
    lede: copy.expressions.lede,
    actions: [
      { label: copy.downloadNomi, href: '#download-options', download: true, primary: true },
    ],
    crumbs,
    locale,
  })}
<section class="block"><div class="wrap">${promptGrid(entries, ({ item, media }) => promptCard({ id: item.id, media, square: true, heading: escapeText(item.title), text: item.prompt, textId: `prompt-${item.id}`, locale }))}</div></section>
${renderLibraryBand(locale)}`
  const metadata = metadataFor(locale, runtimeFacts, { path: libraryPaths.expressions, title: copy.expressions.metaTitle(data.expressions.length), description: copy.expressions.metaDescription, imageAlt: copy.expressions.name, crumbs, pageType: 'CollectionPage' })
  return renderDocument({ locale, pageKey: 'prompts', runtimeFacts, metadata, css: libraryCss(), main, alternateHref: localizedPath(otherLocale(locale), libraryPaths.expressions) })
}

export function renderCollection(locale, runtimeFacts, collection) {
  const copy = copyFor(locale)
  const path = libraryPaths.collection(collection.id)
  const label = collectionName(collection, locale)
  const crumbs = crumbsFor(locale, [{ name: label, path }])
  const entries = collection.prompts.map((prompt, index) => {
    const zh = locale === 'zh-CN' ? zhCollectionEntry(collection.id, index, prompt.title) : null
    return promptCard({ id: `p${index + 1}`, heading: escapeText(zh ? zh.title : prompt.title), summary: zh?.note ?? '', text: prompt.prompt, textId: `prompt-${collection.id}-${index + 1}`, locale })
  }).join('\n')
  const main = `${renderLibraryHero({
    titleLead: label,
    titleEmphasis: copy.prompts.count(collection.prompts.length),
    lede: copy.collection.lede,
    actions: [
      { label: copy.downloadNomi, href: '#download-options', download: true, primary: true },
    ],
    crumbs,
    locale,
  })}
<section class="block">
  <div class="wrap">
    <div class="card-grid two">${entries}</div>
    <aside class="attribution"><dl>
      <div><dt>${escapeText(copy.collection.upstream)}</dt><dd><a href="${escapeAttr(collection.sourceUrl)}" ${externalAttrs}>${escapeText(collection.sourceUrl.replace('https://github.com/', ''))}</a></dd></div>
      <div><dt>${escapeText(copy.license)}</dt><dd>${escapeText(collection.license)}</dd></div>
    </dl></aside>
  </div>
</section>
${renderLibraryBand(locale)}`
  const metadata = metadataFor(locale, runtimeFacts, {
    path,
    title: copy.collection.metaTitle(label, collection.prompts.length),
    description: copy.collection.metaDescription(label, collection.prompts.length, collection.license),
    imageAlt: label,
    crumbs,
    pageType: 'CollectionPage',
  })
  return renderDocument({ locale, pageKey: 'prompts', runtimeFacts, metadata, css: libraryCss(), main, alternateHref: localizedPath(otherLocale(locale), path) })
}

export function promptPages(data) {
  return [
    { render: (locale, facts) => renderPromptIndex(locale, facts, data), output: { 'zh-CN': 'marketing/prompts.html', en: 'marketing/en/prompts.html' } },
    ...libraryGroups(data, 'effect').map((group) => ({
      render: (locale, facts) => renderEffectGroup(locale, facts, data, group),
      output: { 'zh-CN': `marketing/prompts/${group.id}.html`, en: `marketing/en/prompts/${group.id}.html` },
    })),
    { render: (locale, facts) => renderExpressions(locale, facts, data), output: { 'zh-CN': 'marketing/prompts/expressions.html', en: 'marketing/en/prompts/expressions.html' } },
    ...collectionsWithPages(data).map((collection) => ({
      render: (locale, facts) => renderCollection(locale, facts, collection),
      output: { 'zh-CN': `marketing/prompts/collections/${collection.id}.html`, en: `marketing/en/prompts/collections/${collection.id}.html` },
    })),
  ]
}
