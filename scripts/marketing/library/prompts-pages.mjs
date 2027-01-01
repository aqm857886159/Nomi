// 提示词库：库首页，和每一类的列表页。每条的单条页在 prompt-detail.mjs。
import { filmShowcaseCss, renderFilmDisclosure, renderFilmShowcase } from '../films.mjs'
import { outputPathFromRoute } from '../routes.mjs'
import { escapeAttr, escapeText, localizedPath, otherLocale, renderDocument } from '../shell.mjs'
import { copyFor, renderBreadcrumbs, renderCardGrid, renderLibraryBand, renderLibraryHero } from './common.mjs'
import { libraryPaths } from './data.mjs'
import { collectionCredit, promptCards, renderPromptDetail } from './prompt-detail.mjs'
import { promptGroups } from './prompt-entries.mjs'
import { crumbsFor, metadataFor } from './prompt-page-meta.mjs'
import { libraryCss, promptsCss } from './styles.mjs'

/** 来的人是找提示词的：第一屏就是各类的封面，怎么存一条放在最后。 */
export function renderPromptIndex(locale, runtimeFacts, data, groups) {
  const copy = copyFor(locale)
  const effects = groups.filter((group) => !group.collection)
  const countOf = (list) => list.reduce((sum, group) => sum + group.entries.length, 0)
  const total = countOf(groups)
  const crumbs = crumbsFor(locale)
  const effectCards = effects.map((group) => ({
    id: group.id,
    title: group.label,
    body: copy.groupIntro[group.id],
    meta: copy.prompts.count(group.entries.length),
    media: group.media,
    href: group.path,
    locale,
  }))
  const shipped = new Map(groups.map((group) => [group.id, group]))
  const collectionCards = data.collections.map((collection) => ({
    title: shipped.get(collection.id)?.label ?? copy.collectionLabels[collection.id] ?? collection.label,
    body: collection.sourceUrl.replace('https://github.com/', ''),
    meta: collection.prompts.length ? copy.prompts.count(collection.prompts.length) : null,
    href: shipped.get(collection.id)?.path ?? null,
    locale,
  }))
  const main = [
    renderLibraryHero({
      titleLead: copy.prompts.titleLead(total),
      titleEmphasis: copy.prompts.titleEmphasis,
      anchors: [
        { id: 'effects', label: copy.prompts.sections.effects, count: countOf(effects) },
        { id: 'collections', label: copy.prompts.sections.collections, count: data.collections.length },
      ],
      actions: [
        { label: copy.downloadNomi, href: '#download-options', download: true, primary: true },
      ],
      crumbs,
      locale,
    }),
    `<section class="block" id="effects"><div class="wrap"><div class="section-head"><h2>${escapeText(copy.prompts.sections.effects)}</h2></div>${renderCardGrid(effectCards, { eagerFirstRow: true })}</div></section>`,
    `<section class="block" id="collections"><div class="wrap"><div class="section-head"><h2>${escapeText(copy.prompts.sections.collections)}</h2></div>${renderCardGrid(collectionCards)}</div></section>`,
    renderFilmShowcase({ filmKey: 'roast', locale, id: 'recall-preset' }),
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

/** 搜字 + 选小类，都在这一页里筛；不开脚本时全部露着，搜索框不出来。 */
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

export function renderPromptGroup(locale, runtimeFacts, group) {
  const copy = copyFor(locale)
  const words = copy.promptPages
  const { entries, kinds = [] } = group
  const type = group.collection ? 'collection' : group.id
  const count = entries.length
  const crumbs = crumbsFor(locale, [{ name: group.label, path: group.path }])
  const title = type === 'collection' ? copy.collection.title(group.label, count) : type === 'expressions' ? copy.expressions.title(count) : words.title(count, words.groupWord[type] ?? group.label)
  const meta = type === 'collection'
    ? { title: copy.collection.metaTitle(group.label, count), description: copy.collection.metaDescription(group.label, count, group.collection.license) }
    : type === 'expressions'
      ? { title: copy.expressions.metaTitle(count), description: copy.expressions.metaDescription }
      : { title: copy.effectGroup.metaTitle(group.label, count, copy.kindWord[entries[0].medium]), description: words.groupDescription[type]?.(count) ?? copy.effectGroup.metaDescription(group.label, count) }
  const search = words.search[type] ?? words.search.other
  const picks = kinds.length ? [{ id: '', label: words.all }, ...kinds.map((kind) => ({ id: kind.id, label: kind.label[locale] }))] : []
  // 十来条以内一眼看得完，不摆搜索框。
  const finder = count > 12
    ? `<form class="prompt-finder" data-prompt-finder role="search">
      <h1>${escapeText(title)}</h1>
      <input type="search" class="field" hidden aria-label="${escapeAttr(search)}" placeholder="${escapeAttr(search)}" enterkeyhint="search" />
      ${picks.length ? `<div class="jump" role="group" hidden aria-label="${escapeAttr(words.kinds[type])}">${picks.map((pick) => `<button type="button" class="button" data-kind-pick="${pick.id}" aria-pressed="${pick.id === ''}">${escapeText(pick.label)}</button>`).join('')}</div>` : ''}
    </form>`
    : `<h1>${escapeText(title)}</h1>`
  const main = `<section class="page-hero">
  <div class="wrap">
    ${renderBreadcrumbs(crumbs, locale)}
    ${finder}
  </div>
</section>
<section class="block prompt-results" id="prompts" aria-label="${escapeAttr(title)}">
  <div class="wrap">
    <h2 class="visually-hidden">${escapeText(copy.prompts.count(count))}</h2>
    ${promptCards(entries, locale, { eagerFirstRow: true })}
    ${count > 12 ? `<div class="prompt-empty" data-prompt-empty hidden><p>${escapeText(words.empty)}</p><button class="button" type="button">${escapeText(words.showAll)}</button></div>` : ''}
  </div>
</section>
${group.collection ? `<section class="block"><div class="wrap"><p class="body">${escapeText(copy.collection.lede)}</p>${collectionCredit(group.collection, locale)}</div></section>` : ''}
${renderLibraryBand(locale)}`
  const canonical = `${runtimeFacts.siteUrl}${localizedPath(locale, group.path)}`
  const metadata = metadataFor(locale, runtimeFacts, {
    path: group.path,
    ...meta,
    imageAlt: group.label,
    crumbs,
    pageType: 'CollectionPage',
    graph: [{ '@type': 'ItemList', '@id': `${canonical}#items`, numberOfItems: count, itemListElement: entries.map((entry, index) => ({ '@type': 'ListItem', position: index + 1, name: entry.title, ...(entry.unlisted ? {} : { url: `${runtimeFacts.siteUrl}${localizedPath(locale, entry.path)}` }) })) }],
  })
  return renderDocument({ locale, pageKey: 'prompts', runtimeFacts, metadata, css: promptsCss(), main, alternateHref: localizedPath(otherLocale(locale), group.path), extraScripts: count > 12 ? [FINDER_JS] : [] })
}

export function promptPages(data) {
  const page = (route, render) => ({ render, output: { 'zh-CN': outputPathFromRoute(route), en: outputPathFromRoute(localizedPath('en', route)) } })
  const byLocale = Object.fromEntries(['zh-CN', 'en'].map((locale) => [locale, promptGroups(data, locale)]))
  return [
    page(libraryPaths.prompts, (locale, facts) => renderPromptIndex(locale, facts, data, byLocale[locale])),
    ...byLocale['zh-CN'].flatMap((group, at) => [
      ...(group.entries.length > 1 ? [page(group.path, (locale, facts) => renderPromptGroup(locale, facts, byLocale[locale][at]))] : []),
      ...group.entries.map((entry, index) => page(entry.path, (locale, facts) => renderPromptDetail(locale, facts, byLocale[locale][at], byLocale[locale][at].entries[index]))),
    ]),
  ]
}
