// 模型库首页与单个模型详情页（v2 方案 A「作品在前」）。
// 能力表来自 site-data.json，作品来自 works.mjs，榜单来自 benchmarks.mjs 快照，价格来自 prices.mjs，文案来自 marketing/content/models。
import { localizedRoutes } from '../routes.mjs'
import { contentByLocale } from '../content.mjs'
import { buildMetadata } from '../metadata.mjs'
import {
  MODEL_PRICING_BY_SLUG,
  METASO_PRICING_BY_SLUG,
  MODEL_PRICE_CHECKED,
} from '../prices.mjs'
import { DESCRIPTION_LENGTH, descriptionLength } from '../seo-limits.mjs'
import { escapeAttr, escapeText, localizedPath, otherLocale, renderDocument } from '../shell.mjs'
import { compareEntry, lessonEntry } from '../watch-pages.mjs'
import { resolveModelEvaluations } from './benchmarks.mjs'
import { apiVendors, copyFor, formatDurationRangeText, renderBreadcrumbs, renderCardGrid, renderDownloadBand, renderJump, renderLibraryHero } from './common.mjs'
import { FINDER_JS, renderFinder, renderFinderEmpty } from './finder.mjs'
import { modelCovers } from './model-covers.mjs'
import { renderModelComparePage } from './compare-page.mjs'
import { libraryPaths, modelEditorial, publicModels } from './data.mjs'
import { launchCard, renderLaunchPage } from './launch-page.mjs'
import { launchStatus, loadModelSince, modelLaunches } from './launches.mjs'
import { renderMarkdown } from './markdown.mjs'
import { renderScoresSection } from './model-charts.mjs'
import { hasSound, modelUse } from './model-use.mjs'
import {
  extractMarkdownSections,
  formatHeroLede,
  pickHeroStats,
  renderBottomBandAndSources,
  renderDetailsDisclosureSection,
  renderFaqSectionV2,
  renderPriceAndCautionsSection,
  renderPromptsSection,
} from './model-detail-sections.mjs'
import { renderWorksZone, worksWallClientJs } from './model-works-wall.mjs'
import { creatorGuide, guideFaqs } from './creator-guide.mjs'
import { guideCss } from './creator-guide-style.mjs'
import { phonebarJs } from './phonebar.mjs'
import { libraryCss, modelCss } from './styles.mjs'
import { selectWorksForLocale } from './works.mjs'

const KIND_ORDER = ['video', 'image', 'audio']

/** 模型在某种语言下的显示名：介绍里写了 name 就用它（英文页的「可灵」要叫 Kling），否则用目录名。 */
export function modelName(model, locale) {
  return modelEditorial(model.slug, locale)?.name ?? model.label
}

function intentLabels(model, locale) {
  const labels = copyFor(locale).intents[model.kind] ?? {}
  return model.facts.intents.map((intent) => labels[intent]).filter(Boolean)
}

export function modelMetaDescription(model, editorial, locale) {
  const base = String(editorial.description ?? editorial.headline).trim()
  const text = descriptionLength(base) < DESCRIPTION_LENGTH.min
    ? `${base}${locale === 'zh-CN' ? '' : ' '}${copyFor(locale).model.capabilitySentence(intentLabels(model, locale))}`
    : base
  const length = descriptionLength(text)
  if (length < DESCRIPTION_LENGTH.min || length > DESCRIPTION_LENGTH.max) {
    throw new Error(`模型页描述长度 ${length} 不在 ${DESCRIPTION_LENGTH.min}–${DESCRIPTION_LENGTH.max} 之内：${model.slug}.${locale}（在介绍前言里写一条 description）`)
  }
  return text
}

const normalizeResolution = (value) => String(value).trim().replace(/^(\d+)\s*[pP]$/, '$1p').replace(/^(\d+)\s*[kK]$/, '$1K')
const resolutionRank = (value) => {
  const progressive = /^(\d+)p$/.exec(value)
  if (progressive) return Number(progressive[1])
  const k = /^(\d+(?:\.\d+)?)K$/.exec(value)
  return k ? Number(k[1]) * 1000 : 0
}
const resolutionsOf = (model) => [...new Set(model.facts.resolutions.map(normalizeResolution))].sort((left, right) => resolutionRank(left) - resolutionRank(right))

const durationValues = (duration, copy) => {
  if (duration?.min != null && duration?.max != null) return [copy.model.seconds(duration.min, duration.max)]
  const options = [...new Set((duration?.options ?? []).map(Number).filter(Number.isFinite))].sort((left, right) => left - right)
  return options.map((value) => copy.model.seconds(value, value))
}

const isPixelSize = (value) => /^\d+:\d+$/.test(value) && Math.max(...value.split(':').map(Number)) > 64
const isAdaptive = (value) => value === 'adaptive' || /^auto(?:_.*)?$/.test(value)
function aspectValues(aspectRatios, copy) {
  const ratios = aspectRatios.filter((value) => !isPixelSize(value) && !isAdaptive(value))
  const sizes = aspectRatios.filter(isPixelSize).length
  return [...(aspectRatios.some(isAdaptive) ? [copy.model.adaptive] : []), ...new Set(ratios), ...(sizes ? [copy.model.fixedSizes(sizes)] : [])]
}

/** 能力表的每一行：[标签, 值的列表]；没有这项能力的行不出现（不写「不支持」占位）。 */
export function specRows(model, locale) {
  const copy = copyFor(locale)
  const { rows } = copy.model
  const facts = model.facts
  const out = [[rows.can, intentLabels(model, locale)]]
  const refs = ['image_ref', 'video_ref', 'audio_ref']
    .filter((kind) => kind in facts.references)
    .map((kind) => (facts.references[kind] == null ? copy.slots[kind] : `${copy.slots[kind]} ${facts.references[kind]}`))
  if (refs.length) out.push([rows.refs, refs])
  const vendors = apiVendors(model, locale)
  const orderedVendors = [
    ...vendors.filter((v) => v.key === 'apimart'),
    ...vendors.filter((v) => v.key !== 'apimart'),
  ]
  let durations
  if (facts.durationByVendor) {
    const groups = new Map()
    for (const vendor of orderedVendors) {
      const dur = facts.durationByVendor[vendor.key]
      if (!dur) continue
      const sig = JSON.stringify(dur)
      if (!groups.has(sig)) groups.set(sig, { names: [], dur })
      groups.get(sig).names.push(vendor.name)
    }
    durations = [...groups.values()]
      .map(({ names, dur }) => `${names.join(' / ')} · ${durationValues(dur, copy).join(' / ')}`)
    for (const [key, seconds] of Object.entries(facts.fixedDurationByVendor ?? {})) {
      if (key in facts.durationByVendor) continue
      const vendor = vendors.find((item) => item.key === key)
      if (vendor) durations.push(`${vendor.name} · ${copy.model.seconds(seconds, seconds)}`)
    }
  } else {
    durations = durationValues(facts.durationSeconds, copy)
    for (const [key, seconds] of Object.entries(facts.fixedDurationByVendor ?? {})) {
      const vendor = vendors.find((item) => item.key === key)
      if (vendor) durations.push(`${vendor.name} · ${copy.model.seconds(seconds, seconds)}`)
    }
  }
  if (durations.length) out.push([rows.duration, durations])
  let resolutions
  if (facts.resolutionsByVendor) {
    const groups = new Map()
    for (const vendor of orderedVendors) {
      const list = facts.resolutionsByVendor[vendor.key]
      if (!list?.length) continue
      const sorted = [...new Set(list.map(normalizeResolution))].sort((left, right) => resolutionRank(left) - resolutionRank(right))
      const sig = JSON.stringify(sorted)
      if (!groups.has(sig)) groups.set(sig, { names: [], sorted })
      groups.get(sig).names.push(vendor.name)
    }
    resolutions = [...groups.values()].map(({ names, sorted }) => `${names.join(' / ')} · ${sorted.join(' / ')}`)
  } else {
    resolutions = resolutionsOf(model)
  }
  if (resolutions.length) out.push([rows.resolution, resolutions])
  const aspects = aspectValues(facts.aspectRatios, copy)
  if (aspects.length) out.push([rows.aspect, aspects])
  if (facts.audio) {
    const names = vendors.filter((vendor) => facts.audioVendors?.includes(vendor.key)).map((vendor) => vendor.name)
    out.push([rows.audio, [copy.model.audioYes, ...names]])
  }
  if (facts.variants.length) out.push([rows.variants, facts.variants])
  out.push([rows.vendors, vendors.map((vendor) => vendor.name)])
  return out
}

/** 这个模型任一接入能出的每一个整秒数：搜「15秒」要能搜到 4–15 秒的那些。 */
function secondsOf(model) {
  const facts = model.facts
  const out = new Set(Object.values(facts.fixedDurationByVendor ?? {}).map(Number))
  for (const duration of [facts.durationSeconds, ...Object.values(facts.durationByVendor ?? {})]) {
    if (!duration) continue
    for (const option of duration.options ?? []) out.add(Number(option))
    if (duration.min != null && duration.max != null) for (let second = Math.ceil(duration.min); second <= duration.max; second += 1) out.add(second)
  }
  return [...out].filter(Number.isFinite).sort((left, right) => left - right)
}

function modelCard(model, locale, detailLocale, art, guide) {
  const copy = copyFor(locale)
  const editorial = modelEditorial(model.slug, detailLocale)
  const duration = formatDurationRangeText(model, locale)
  const summary = [duration, resolutionsOf(model).at(-1), hasSound(model) ? copy.model.audioShort : null].filter(Boolean).join(' · ')
  const title = editorial?.name ?? model.label
  const vendorNames = apiVendors(model, locale).map((vendor) => vendor.name)
  const unit = locale === 'en' ? 's' : '秒'
  const use = modelUse(model, locale).text
  // 版本共用同一页。带上用户在价格表看到的版本名，排除同表里的其它模型。
  const aliases = guide ? [
    model.slug, model.label.replaceAll(' ', ''), model.label.replaceAll(' ', '-'),
    ...guide.compare.filter((row) => row.slug === model.slug).map((row) => row.version?.[locale]),
  ] : []
  return {
    title,
    media: art ? { ...art, alt: art.alt[locale] ?? art.alt.en } : null,
    kind: model.kind,
    find: [title, model.label, ...aliases, editorial?.maker, ...vendorNames, ...intentLabels(model, locale), copy.models.sections[model.kind], use, summary, ...secondsOf(model).map((second) => `${second}${unit}`)]
      .filter(Boolean).join(' ').toLowerCase(),
    maker: editorial?.maker ?? null,
    body: use,
    chips: intentLabels(model, locale),
    // A provider name is one label. Wrap between providers, never inside a name.
    meta: [summary, `${copy.models.vendorsLabel} ${vendorNames.map((name) => name.replaceAll(' ', '\u00a0')).join(' · ')}`].filter(Boolean).join('\n'),
    href: editorial ? libraryPaths.model(model.slug) : null,
    locale,
  }
}

export function renderModelIndex(locale, runtimeFacts, data) {
  const content = contentByLocale[locale]
  const copy = copyFor(locale)
  const models = publicModels(data)
  const detailLocale = locale === 'ja' ? 'en' : locale
  const { standalone: launches, guides } = modelLaunches()
  const covers = modelCovers(launches)
  const byKind = KIND_ORDER.map((kind) => ({ kind, items: models.filter((model) => model.kind === kind) })).filter((group) => group.items.length)
  const count = (kind) => byKind.find((group) => group.kind === kind)?.items.length ?? 0
  const path = localizedPath(locale, libraryPaths.models)
  const crumbs = [{ name: copy.crumbHome, path: '/' }, { name: copy.models.name, path: libraryPaths.models }]
  const finder = copy.models.finder
  const picks = [{ id: '', label: finder.all, count: models.length }, ...byKind.map(({ kind, items }) => ({ id: kind, label: copy.models.sections[kind], count: items.length }))]
  const cards = byKind.flatMap(({ items }) => items).map((model) =>
    modelCard(model, locale, detailLocale, covers[model.slug], locale === detailLocale ? guides.get(model.slug) : undefined))
  const modelSince = loadModelSince()
  const launchSection = launches.length ? `<section class="block" id="new" aria-labelledby="new-title">
  <div class="wrap">
    <div class="section-head"><h2 id="new-title">${{ 'zh-CN': '刚上架', en: 'Just launched', ja: '新着' }[locale]}</h2></div>
    ${renderCardGrid(launches.map((launch) => launchCard(launch, launchStatus(launch.slug, data, modelSince), locale)))}
  </div>
</section>` : ''
  const main = [
    renderLibraryHero({
      titleLead: copy.models.titleLead(models.length),
      titleEmphasis: copy.models.titleEmphasis,
      lede: copy.models.lede,
      actions: [
        { label: copy.models.compareCta, href: libraryPaths.compare },
      ],
      crumbs,
      locale,
      after: `<form class="finder" data-finder role="search">
      ${renderFinder({ search: finder.search, picks, picksLabel: finder.label, anchors: true })}
    </form>`,
    }),
    launchSection,
    // 一条清单不分节：有自家画面的卡自成一组排最前，其余是字卡另起一组，两种卡不同行；组内按视频、图片、音频。
    `<section class="block finder-results" aria-label="${escapeAttr(copy.models.name)}">
  <div class="wrap">
    ${[true, false].map((pictured) => renderCardGrid(cards.filter((card) => Boolean(card.media) === pictured), { halves: false })).join('\n    ')}
    ${renderFinderEmpty(finder)}
  </div>
</section>`,
    renderDownloadBand(locale),
  ].join('\n')
  const itemList = {
    '@type': 'ItemList',
    '@id': `${runtimeFacts.siteUrl}${path}#models`,
    numberOfItems: models.length,
    itemListElement: models.map((model, index) => ({
      '@type': 'ListItem',
      position: index + 1,
      name: modelName(model, detailLocale),
      ...(modelEditorial(model.slug, detailLocale) ? { url: `${runtimeFacts.siteUrl}${localizedPath(locale, libraryPaths.model(model.slug))}` } : {}),
    })),
  }
  const metadata = buildMetadata(locale, {
    path,
    htmlLang: content.htmlLang,
    ogLocale: content.ogLocale,
    pageType: 'CollectionPage',
    meta: { title: copy.models.metaTitle(models.length), description: copy.models.metaDescription(count('video'), count('image'), count('audio')), imageAlt: copy.models.name },
    alternates: localizedRoutes(path),
    breadcrumbs: crumbs.map((crumb) => ({ name: crumb.name, path: localizedPath(locale, crumb.path) })),
    graph: [itemList],
  }, runtimeFacts)
  return renderDocument({ locale, pageKey: 'models', runtimeFacts, metadata, css: libraryCss(), main, alternateHref: localizedPath(otherLocale(locale), libraryPaths.models), extraScripts: [FINDER_JS] })
}

export function renderModelDetail(locale, runtimeFacts, data, model, options = {}) {
  const { worksDir, clipsDir, pricingMap = MODEL_PRICING_BY_SLUG, metasoPricingMap = METASO_PRICING_BY_SLUG } = options
  const isZh = locale === 'zh-CN'
  const copy = copyFor(locale)
  const { guide } = options
  const editorial = modelEditorial(model.slug, locale)
  if (!editorial) throw new Error(`没有介绍的模型不出详情页：${model.slug}`)

  const name = editorial.name ?? model.label
  const crumbs = [
    { name: copy.crumbHome, path: '/' },
    { name: copy.models.name, path: libraryPaths.models },
    { name: copy.models.sections[model.kind], path: `${libraryPaths.models}#${model.kind}` },
    { name, path: libraryPaths.model(model.slug) },
  ]

  const worksSelection = selectWorksForLocale(model.slug, locale, worksDir, clipsDir)
  if (guide) {
    const faqs = guideFaqs(editorial.faqs, model.facts, locale)
    const { main, citations } = creatorGuide({ guide, model, locale, name, crumbs, editorial, faqs, worksSelection, data, modelName })
    return modelDocument({ locale, runtimeFacts, model, editorial: { ...editorial, faqs }, name, crumbs, main, citations, css: modelCss() + guideCss, extraScripts: [worksWallClientJs()] })
  }
  const resolvedEvaluations = resolveModelEvaluations(editorial.evaluation, model.slug, { locale, worksDir })
  const mdSections = extractMarkdownSections(editorial.body)
  const { html: articleHtml } = renderMarkdown(editorial.body)

  const heroStats = pickHeroStats(model, resolvedEvaluations, locale, pricingMap, resolutionsOf)
  const hasHeroPrice = heroStats.some((s) => s.isPrice)
  const vendors = apiVendors(model, locale)
  const hasApimart = model.vendors.some((v) => v.key === 'apimart')
  const keyLabel = hasApimart ? 'APIMart Key' : `${vendors[0]?.name ?? 'API'} Key`

  const works = renderWorksZone(worksSelection, locale)
  const worksWallHtml = works.html
  const scoresHtml = renderScoresSection({
    model,
    editorial,
    resolvedEvaluations,
    locale,
    data,
    modelNameFn: modelName,
    resolutionsOfFn: resolutionsOf,
    pricingMap,
    worksDir,
  })
  const promptsHtml = renderPromptsSection({
    model,
    editorial,
    mdSections,
    locale,
    includeLegacyCasesAnchor: !worksWallHtml,
    defaultIntentLabel: intentLabels(model, locale)[0] ?? '',
    // 分镜课人人给；对比总表只在上面「分数」区没给过、且总表收这一类（图片 / 视频）时补一条。
    entryLinks: [lessonEntry(locale), scoresHtml || model.kind === 'audio' ? null : compareEntry(locale)].filter(Boolean),
  })
  const { html: priceSectionHtml, hasPriceTable } = renderPriceAndCautionsSection({
    model,
    editorial,
    mdSections,
    locale,
    pricingMap, metasoPricingMap,
  })
  const faqHtml = renderFaqSectionV2(editorial, locale)
  const detailsHtml = renderDetailsDisclosureSection({
    editorial,
    articleHtml,
    locale,
    copy,
    specRowsList: specRows(model, locale),
    includeLegacyEvalAnchor: !scoresHtml,
  })

  const tocItems = []
  if (scoresHtml) {
    const scoresHasPrice = scoresHtml.includes('data-model-scores-price')
    tocItems.push({
      id: 'scores',
      label: scoresHasPrice ? (isZh ? '分数和价钱' : 'Scores & price') : (isZh ? '分数' : 'Scores'),
    })
  }
  tocItems.push({ id: 'prompts', label: isZh ? '提示词' : 'Prompts' })
  if (hasPriceTable) tocItems.push({ id: 'price', label: isZh ? '多少钱' : 'Price' })
  if (faqHtml) tocItems.push({ id: 'faq', label: isZh ? '常见问题' : 'FAQ' })
  tocItems.push({ id: 'details', label: isZh ? '详细介绍' : 'Full guide' })

  const tocHtml = `<div class="jump-bar" data-board="model.sticky-toc"><div class="wrap">${renderJump(tocItems, isZh ? '本页目录' : 'On this page')}</div></div>`

  const statsHtml = heroStats.length > 0
    ? `<div class="mp-stats" data-board="model.hero-stats">${heroStats.map((s) => `<div class="mp-stat"${s.isPrice ? ' data-hero-price-stat' : ''}><span class="mp-stat-val t-title">${escapeText(s.value)}</span><span class="mp-stat-lbl">${escapeText(s.label)}</span></div>`).join('')}</div>`
    : ''

  const makerParts = [editorial.maker, editorial.released].filter(Boolean)
  const heroPriceAttrs = hasHeroPrice ? ` data-model-hero-price data-checked="${MODEL_PRICE_CHECKED}"` : ''
  const heroLede = formatHeroLede(editorial, resolvedEvaluations, locale)

  // 首屏：左边模型名、一句话、按钮、三个数；只有一条作品时放右半边，两条及以上在下面铺成整宽的墙。
  const heroCopy = `<div data-board="model.hero-copy">
      <h1>${escapeText(name)}</h1>
      <p class="maker-line">${escapeText(makerParts.join(' · '))}</p>
      <p class="lede">${escapeText(heroLede)}</p>
      <div class="actions" data-board="model.hero-actions">
        <a class="button primary" data-download-nomi href="#download-options">${isZh ? '免费下载 Nomi' : 'Download Nomi free'}</a>
        <a class="button" href="#prompts">${isZh ? '抄一条提示词' : 'Copy a prompt'}</a>
      </div>
      ${statsHtml}
    </div>`
  const topHtml = `<section class="page-hero"${heroPriceAttrs} data-board="model.hero">
  <div class="wrap">
    ${renderBreadcrumbs(crumbs, locale)}
    ${works.mode === 'single' ? `<div class="pair">${heroCopy}${worksWallHtml}</div>` : heroCopy}
    ${works.mode === 'wall' ? worksWallHtml : ''}
  </div>
</section>`

  const bottomBandHtml = renderBottomBandAndSources({
    model,
    name,
    editorial,
    resolvedEvaluations,
    worksSelection,
    keyLabel,
    runtimeFacts,
    locale,
    pricingMap, metasoPricingMap,
  })

  const main = [topHtml, tocHtml, scoresHtml, promptsHtml, priceSectionHtml, faqHtml, detailsHtml, bottomBandHtml].filter(Boolean).join('\n')

  const extraScripts = [phonebarJs(), ...(works.mode === 'none' ? [] : [worksWallClientJs()])]

  return modelDocument({ locale, runtimeFacts, model, editorial, name, crumbs, main, css: modelCss(), extraScripts })
}

function modelDocument({ locale, runtimeFacts, model, editorial, name, crumbs, main, css, extraScripts, citations = [] }) {
  const content = contentByLocale[locale]
  const copy = copyFor(locale)
  const path = localizedPath(locale, libraryPaths.model(model.slug))
  const canonical = `${runtimeFacts.siteUrl}${path}`
  const article = {
    '@type': 'TechArticle',
    '@id': `${canonical}#article`,
    headline: copy.model.metaTitle(name),
    description: editorial.headline,
    inLanguage: content.htmlLang,
    dateModified: String(editorial.checkedAt),
    mainEntityOfPage: { '@id': canonical },
    about: { '@type': 'Thing', name },
    author: { '@id': `${runtimeFacts.siteUrl}/#organization` },
    citation: [...editorial.sources.map((source) => source.url), ...citations],
  }
  const faqEntity = editorial.faqs?.length
    ? [{
        '@type': 'FAQPage',
        '@id': `${canonical}#faq`,
        mainEntity: editorial.faqs.map((item) => ({
          '@type': 'Question',
          name: item.q,
          acceptedAnswer: { '@type': 'Answer', text: item.a },
        })),
      }]
    : []
  const metadata = buildMetadata(locale, {
    path,
    htmlLang: content.htmlLang,
    ogLocale: content.ogLocale,
    meta: { title: copy.model.metaTitle(name), description: modelMetaDescription(model, editorial, locale), imageAlt: name },
    alternates: { 'zh-CN': libraryPaths.model(model.slug), en: localizedPath('en', libraryPaths.model(model.slug)) },
    breadcrumbs: crumbs.map((crumb) => ({ name: crumb.name, path: localizedPath(locale, crumb.path) })),
    graph: [article, ...faqEntity],
  }, runtimeFacts)

  return renderDocument({
    locale,
    pageKey: 'models',
    runtimeFacts,
    metadata,
    css,
    main,
    alternateHref: localizedPath(otherLocale(locale), libraryPaths.model(model.slug)),
    extraScripts,
  })
}

/** 所有模型页：库首页 + 对比选型中心 + 写了介绍的模型（中英两份介绍都要有，缺一种语言就不出，免得 hreflang 指空）。 */
export function modelPages(data) {
  const { standalone, guides } = modelLaunches()
  const withEditorial = publicModels(data).filter((model) => modelEditorial(model.slug, 'zh-CN') && modelEditorial(model.slug, 'en'))
  return [
    ...standalone.map((launch) => ({
      render: (locale, facts) => renderLaunchPage(locale, facts, data, launch),
      output: { 'zh-CN': `marketing/models/${launch.slug}.html`, en: `marketing/en/models/${launch.slug}.html` },
    })),
    { render: (locale, facts) => renderModelIndex(locale, facts, data), output: { 'zh-CN': 'marketing/models.html', en: 'marketing/en/models.html' } },
    {
      render: (locale, facts) => renderModelComparePage(locale, facts, data, { modelName, apiVendors, resolutionsOf, durationValues }),
      output: { 'zh-CN': 'marketing/models/compare.html', en: 'marketing/en/models/compare.html' },
    },
    ...withEditorial.map((model) => ({
      render: (locale, facts) => renderModelDetail(locale, facts, data, model, { guide: guides.get(model.slug) }),
      output: { 'zh-CN': `marketing/models/${model.slug}.html`, en: `marketing/en/models/${model.slug}.html` },
    })),
  ]
}
