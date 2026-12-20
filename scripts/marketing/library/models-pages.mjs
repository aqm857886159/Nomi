// 模型库首页与单个模型详情页（v2 方案 A「作品在前」）。
// 能力表来自 site-data.json，作品来自 works.mjs，榜单来自 benchmarks.mjs 快照，价格来自 prices.mjs，文案来自 marketing/content/models。
import { localizedRoutes } from '../routes.mjs'
import { contentByLocale } from '../content.mjs'
import { buildMetadata } from '../metadata.mjs'
import {
  MODEL_HERO_PRICE_NOTES,
  MODEL_PRICING_BY_SLUG,
  METASO_PRICING_BY_SLUG,
  getMetasoPricing,
  PRICE_CHECKED,
  getModelPricing,
} from '../prices.mjs'
import { DESCRIPTION_LENGTH, descriptionLength } from '../seo-limits.mjs'
import { escapeAttr, escapeText, externalAttrs, localizedPath, otherLocale, renderDocument } from '../shell.mjs'
import { resolveModelEvaluations } from './benchmarks.mjs'
import { apiVendors, copyFor, formatDurationRangeText, renderBreadcrumbs, renderDownloadBand, renderLibraryHero, renderNodeCard } from './common.mjs'
import { renderModelComparePage } from './compare-page.mjs'
import { libraryPaths, modelEditorial, publicModels } from './data.mjs'
import { renderMarkdown } from './markdown.mjs'
import { renderScoresSection } from './model-charts.mjs'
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
import { phonebarObserverJs, renderWorksZone, worksWallClientJs } from './model-works-wall.mjs'
import { libraryCss } from './styles.mjs'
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

function modelCard(model, locale, detailLocale) {
  const copy = copyFor(locale)
  const editorial = modelEditorial(model.slug, detailLocale)
  const facts = model.facts
  const duration = formatDurationRangeText(model, locale)
  const summary = [duration, resolutionsOf(model).at(-1), facts.audio ? copy.model.audioShort : null].filter(Boolean).join(' · ')
  return renderNodeCard({
    nodeTitle: editorial?.maker ?? '',
    title: editorial?.name ?? model.label,
    body: locale === 'ja' ? copy.models.headlines[model.slug] : editorial?.headline ?? null,
    chips: intentLabels(model, locale),
    meta: [summary, `${copy.models.vendorsLabel} ${apiVendors(model, locale).map((vendor) => vendor.name).join(' · ')}`].filter(Boolean).join('  ·  '),
    href: editorial ? libraryPaths.model(model.slug) : null,
    locale,
  })
}

export function renderModelIndex(locale, runtimeFacts, data) {
  const content = contentByLocale[locale]
  const copy = copyFor(locale)
  const models = publicModels(data)
  const detailLocale = locale === 'ja' ? 'en' : locale
  const byKind = KIND_ORDER.map((kind) => ({ kind, items: models.filter((model) => model.kind === kind) })).filter((group) => group.items.length)
  const count = (kind) => byKind.find((group) => group.kind === kind)?.items.length ?? 0
  const path = localizedPath(locale, libraryPaths.models)
  const crumbs = [{ name: copy.crumbHome, path: '/' }, { name: copy.models.name, path: libraryPaths.models }]
  const sections = byKind.map(({ kind, items }) => `<section class="block lib-section" id="${kind}" aria-labelledby="${kind}-title">
  <div class="wrap">
    <div class="section-head"><h2 id="${kind}-title">${escapeText(copy.models.sections[kind])}</h2><span class="count">${items.length}</span></div>
    <div class="card-grid">${items.map((model) => modelCard(model, locale, detailLocale)).join('\n')}</div>
  </div>
</section>`).join('\n')
  const compareBanner = `<section class="block" style="padding-block: 16px 8px; border-top: 0;">
  <div class="wrap">
    <div class="compare-banner">
      <div>
        <strong>${escapeText(copy.models.compareBannerTitle)}</strong>
        <p>${escapeText(copy.models.compareBannerBody)}</p>
      </div>
      <a class="button quiet small" href="${escapeAttr(localizedPath(locale, libraryPaths.compare))}">${escapeText(copy.models.compareBannerLink)} →</a>
    </div>
  </div>
</section>`
  const main = [
    renderLibraryHero({
      eyebrow: copy.models.eyebrow,
      titleLead: copy.models.titleLead(models.length),
      titleEmphasis: copy.models.titleEmphasis,
      lede: copy.models.lede,
      anchors: byKind.map(({ kind, items }) => ({ id: kind, label: copy.models.sections[kind], count: items.length })),
      actions: [
        { label: copy.models.compareCta, href: libraryPaths.compare },
      ],
      crumbs,
      locale,
    }),
    compareBanner,
    sections,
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
    meta: { title: copy.models.metaTitle(models.length), description: copy.models.metaDescription(count('video'), count('image')), imageAlt: copy.models.name },
    alternates: localizedRoutes(path),
    breadcrumbs: crumbs.map((crumb) => ({ name: crumb.name, path: localizedPath(locale, crumb.path) })),
    graph: [itemList],
  }, runtimeFacts)
  return renderDocument({ locale, pageKey: 'models', runtimeFacts, metadata, css: libraryCss(), main, alternateHref: localizedPath(otherLocale(locale), libraryPaths.models) })
}

export function renderModelDetail(locale, runtimeFacts, data, model, options = {}) {
  const { worksDir, clipsDir, pricingMap = MODEL_PRICING_BY_SLUG, metasoPricingMap = METASO_PRICING_BY_SLUG } = options
  const isZh = locale === 'zh-CN'
  const content = contentByLocale[locale]
  const copy = copyFor(locale)
  const editorial = modelEditorial(model.slug, locale)
  if (!editorial) throw new Error(`没有介绍的模型不出详情页：${model.slug}`)

  const name = editorial.name ?? model.label
  const path = localizedPath(locale, libraryPaths.model(model.slug))
  const crumbs = [
    { name: copy.crumbHome, path: '/' },
    { name: copy.models.name, path: libraryPaths.models },
    { name: copy.models.sections[model.kind], path: `${libraryPaths.models}#${model.kind}` },
    { name, path: libraryPaths.model(model.slug) },
  ]

  const worksSelection = selectWorksForLocale(model.slug, locale, worksDir, clipsDir)
  const resolvedEvaluations = resolveModelEvaluations(editorial.evaluation, model.slug, { locale, worksDir })
  const mdSections = extractMarkdownSections(editorial.body)
  const { html: articleHtml } = renderMarkdown(editorial.body)

  const heroStats = pickHeroStats(model, resolvedEvaluations, locale, pricingMap, resolutionsOf)
  const hasHeroPrice = heroStats.some((s) => s.isPrice)
  const hasAnyModelPrice = Boolean(getModelPricing(model.slug, pricingMap) || getMetasoPricing(model.slug, metasoPricingMap))
  const vendors = apiVendors(model, locale)
  const hasApimart = model.vendors.some((v) => v.key === 'apimart')
  const keyLabel = hasApimart ? 'APIMart Key' : `${vendors[0]?.name ?? 'API'} Key`

  let heroNote
  if (hasHeroPrice) {
    heroNote = isZh
      ? `用你自己的 ${keyLabel}，Nomi 不加价 · ${MODEL_HERO_PRICE_NOTES['zh-CN']}`
      : `Bring your own ${keyLabel}; Nomi adds no markup · ${MODEL_HERO_PRICE_NOTES.en}`
  } else if (hasAnyModelPrice) {
    heroNote = isZh
      ? `用你自己的 ${keyLabel}，Nomi 不加价 · 公开预估单价见下方「多少钱」`
      : `Bring your own ${keyLabel}; Nomi adds no markup · see public rate estimates below`
  } else {
    heroNote = isZh
      ? `用你自己的 ${keyLabel}，Nomi 不加价`
      : `Bring your own ${keyLabel}; Nomi adds no markup`
  }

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

  const tocHtml = `<nav class="mp-toc" aria-label="${isZh ? '本页目录' : 'On this page'}" data-board="model.sticky-toc">${tocItems.map((item) => `<a href="#${escapeAttr(item.id)}">${escapeText(item.label)}</a>`).join('')}</nav>`

  const statsHtml = heroStats.length > 0
    ? `<div class="mp-stats" data-board="model.hero-stats">${heroStats.map((s) => `<div class="mp-stat"${s.isPrice ? ' data-hero-price-stat' : ''}><span class="mp-stat-val">${escapeText(s.value)}</span><span class="mp-stat-lbl">${escapeText(s.label)}</span></div>`).join('')}</div>`
    : ''

  const makerParts = [copy.kindWord[model.kind] ?? model.kind, editorial.maker, editorial.released ?? null].filter(Boolean)
  const heroPriceAttrs = hasHeroPrice ? ` data-model-hero-price data-checked="${PRICE_CHECKED}"` : ''
  const heroLede = formatHeroLede(editorial, resolvedEvaluations, locale)

  // 首屏三种形态：没有片段 = 只有文字；1 条 = 文字左、片子右；2 条及以上 = 文字带（左模型名，右数字和按钮）+ 下方作品网格
  const heroMode = { none: 'is-text-only', single: 'is-single', wall: 'is-band' }[works.mode]
  const heroHtml = `<section class="mp-hero ${heroMode}"${heroPriceAttrs} data-board="model.hero">
  <div class="mp-hero-copy" data-board="model.hero-copy">
    <div class="mp-hero-topmeta">
      ${renderBreadcrumbs(crumbs, locale)}
      <p class="mp-maker-line">${escapeText(makerParts.join(' · '))}</p>
    </div>
    <h1 class="mp-h1">${escapeText(name)}</h1>
    <p class="mp-lede">${escapeText(heroLede)}</p>
  </div>
  <div class="mp-hero-aside">
    ${statsHtml}
    <div class="mp-actions" data-board="model.hero-actions">
      <a class="mp-pill is-primary" data-download-nomi href="#download-options">${isZh ? '免费下载 Nomi' : 'Download Nomi free'}</a>
      <a class="mp-pill is-quiet" href="${escapeAttr(runtimeFacts.repositoryUrl)}" ${externalAttrs}>★ GitHub</a>
      <a class="mp-pill is-quiet" href="#prompts">${isZh ? '抄一条提示词' : 'Copy a prompt'}</a>
    </div>
    <p class="mp-hero-note">${escapeText(heroNote)}</p>
  </div>
  ${works.mode === 'single' ? worksWallHtml : ''}
</section>`
  const topHtml = `<div class="mp-top">\n${[heroHtml, works.mode === 'wall' ? worksWallHtml : ''].filter(Boolean).join('\n')}\n</div>`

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

  const main = `<div class="mp-shell">
${[topHtml, tocHtml, scoresHtml, promptsHtml, priceSectionHtml, faqHtml, detailsHtml].filter(Boolean).join('\n')}
</div>
${bottomBandHtml}`

  const extraScripts = [phonebarObserverJs(), ...(works.mode === 'none' ? [] : [worksWallClientJs()])]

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
    citation: editorial.sources.map((source) => source.url),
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
    css: libraryCss(),
    main,
    alternateHref: localizedPath(otherLocale(locale), libraryPaths.model(model.slug)),
    extraScripts,
  })
}

/** 所有模型页：库首页 + 对比选型中心 + 写了介绍的模型（中英两份介绍都要有，缺一种语言就不出，免得 hreflang 指空）。 */
export function modelPages(data) {
  const withEditorial = publicModels(data).filter((model) => modelEditorial(model.slug, 'zh-CN') && modelEditorial(model.slug, 'en'))
  return [
    { render: (locale, facts) => renderModelIndex(locale, facts, data), output: { 'zh-CN': 'marketing/models.html', en: 'marketing/en/models.html' } },
    {
      render: (locale, facts) => renderModelComparePage(locale, facts, data, { modelName, apiVendors, resolutionsOf, durationValues }),
      output: { 'zh-CN': 'marketing/models/compare.html', en: 'marketing/en/models/compare.html' },
    },
    ...withEditorial.map((model) => ({
      render: (locale, facts) => renderModelDetail(locale, facts, data, model),
      output: { 'zh-CN': `marketing/models/${model.slug}.html`, en: `marketing/en/models/${model.slug}.html` },
    })),
  ]
}
