// 模型库首页与单个模型页。能力表全部来自导出数据（模型档案取并集），文字介绍来自 marketing/content/models。
import { contentByLocale } from '../content.mjs'
import { buildMetadata } from '../metadata.mjs'
import { renderModelPriceCard } from '../prices.mjs'
import { escapeAttr, escapeText, externalAttrs, localizedPath, otherLocale, renderDocument } from '../shell.mjs'
import { DESCRIPTION_LENGTH, descriptionLength } from '../seo-limits.mjs'
import { formatBenchmarkMetric, getBenchmark } from './benchmarks.mjs'
import { copyFor, localized, renderBreadcrumbs, renderCopyButton, renderDownloadBand, renderLibraryHero, renderNodeCard, renderPromptText } from './common.mjs'
import { renderModelComparePage } from './compare-page.mjs'
import { libraryGroups, libraryPaths, modelEditorial, publicModels } from './data.mjs'
import { TIPS_SECTION_INDEX } from './editorial.mjs'
import { renderMarkdown } from './markdown.mjs'
import { libraryCss } from './styles.mjs'

const KIND_ORDER = ['video', 'image', 'audio']
const FLAGSHIP_SPOTLIGHTS = new Set(['kling-3-0', 'gemini-image-3-pro', 'gpt-image-2', 'seedance-2-0', 'seedance-2-5', 'veo3-1-fast-official', 'suno-v6'])
const SPOTLIGHT_ORDER = ['kling-3-0', 'seedance-2-5', 'seedance-2-0', 'veo3-1-fast-official', 'gemini-image-3-pro', 'gpt-image-2', 'suno-v6']

/** 模型在某种语言下的显示名：介绍里写了 name 就用它（英文页的「可灵」要叫 Kling），否则用目录名。 */
export function modelName(model, locale) {
  return modelEditorial(model.slug, locale)?.name ?? model.label
}

function apiVendors(model, locale) {
  const names = copyFor(locale).vendorNames
  return model.vendors
    .filter((vendor) => vendor.authType !== 'none')
    .map((vendor) => ({ ...vendor, name: names[vendor.key] ?? vendor.name }))
}

function intentLabels(model, locale) {
  const labels = copyFor(locale).intents[model.kind] ?? {}
  return model.facts.intents.map((intent) => labels[intent]).filter(Boolean)
}

/**
 * 模型页的 meta 描述：介绍前言里写了 description 就用它，否则用一句话定位（headline）。
 * 短于下限就补一句「在 Nomi 里支持哪几种生成」（跟能力表同一个数据来源，不引入新说法）；
 * 超过上限直接报错、不自动截断——截半句话比超长更糟，由写介绍的人在前言里补一条 description。
 */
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

/** 各家档案对清晰度的写法不一（4k / 4K / 1080P）：统一成 720p、1080p、2K、4K。 */
const normalizeResolution = (value) => String(value).trim().replace(/^(\d+)\s*[pP]$/, '$1p').replace(/^(\d+)\s*[kK]$/, '$1K')
const resolutionRank = (value) => {
  const progressive = /^(\d+)p$/.exec(value)
  if (progressive) return Number(progressive[1])
  const k = /^(\d+)K$/.exec(value)
  return k ? Number(k[1]) * 1000 : 0
}
const resolutionsOf = (model) => [...new Set(model.facts.resolutions.map(normalizeResolution))].sort((left, right) => resolutionRank(left) - resolutionRank(right))

/** 时长：给了最小和最大就写成区间；只给了几个可选值就按数字从小到大排好（各家档案取并集后顺序是乱的）。 */
const durationValues = (duration, copy) => {
  if (duration?.min != null && duration?.max != null) return [copy.model.seconds(duration.min, duration.max)]
  const options = [...new Set((duration?.options ?? []).map(Number).filter(Number.isFinite))].sort((left, right) => left - right)
  return options.map((value) => copy.model.seconds(value, value))
}

/**
 * 画幅：档案里有两种东西混在一起——真正的画幅（16:9、auto），和个别渠道逐个列出的固定像素尺寸（1696:2528）。
 * 前者逐个写，后者几十个全列出来就是一堵墙，只写一个「另有 N 种固定像素尺寸」；auto、adaptive、auto_1k 合成一个「自适应」。
 */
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
  const durations = durationValues(facts.durationSeconds, copy)
  const vendors = apiVendors(model, locale)
  for (const [key, seconds] of Object.entries(facts.fixedDurationByVendor ?? {})) {
    const vendor = vendors.find((item) => item.key === key)
    if (vendor) durations.push(`${vendor.name} · ${copy.model.seconds(seconds, seconds)}`)
  }
  if (durations.length) out.push([rows.duration, durations])
  const resolutions = resolutionsOf(model)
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

function modelCard(model, locale) {
  const copy = copyFor(locale)
  const editorial = modelEditorial(model.slug, locale)
  const facts = model.facts
  const duration = facts.durationSeconds?.max != null ? copy.model.seconds(facts.durationSeconds.min, facts.durationSeconds.max) : null
  const summary = [duration, resolutionsOf(model).at(-1), facts.audio ? copy.model.audioShort : null].filter(Boolean).join(' · ')
  return renderNodeCard({
    nodeTitle: editorial?.maker ?? '',
    title: modelName(model, locale),
    body: editorial?.headline ?? null,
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
  const byKind = KIND_ORDER.map((kind) => ({ kind, items: models.filter((model) => model.kind === kind) })).filter((group) => group.items.length)
  const count = (kind) => byKind.find((group) => group.kind === kind)?.items.length ?? 0
  const path = localizedPath(locale, libraryPaths.models)
  const crumbs = [{ name: copy.crumbHome, path: '/' }, { name: copy.models.name, path: libraryPaths.models }]
  const sections = byKind.map(({ kind, items }) => `<section class="block lib-section" id="${kind}" aria-labelledby="${kind}-title">
  <div class="wrap">
    <div class="section-head"><h2 id="${kind}-title">${escapeText(copy.models.sections[kind])}</h2><span class="count">${items.length}</span></div>
    <div class="card-grid">${items.map((model) => modelCard(model, locale)).join('\n')}</div>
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
      name: modelName(model, locale),
      ...(modelEditorial(model.slug, locale) ? { url: `${runtimeFacts.siteUrl}${localizedPath(locale, libraryPaths.model(model.slug))}` } : {}),
    })),
  }
  const metadata = buildMetadata(locale, {
    path,
    htmlLang: content.htmlLang,
    ogLocale: content.ogLocale,
    pageType: 'CollectionPage',
    meta: { title: copy.models.metaTitle(models.length), description: copy.models.metaDescription(count('video'), count('image')), imageAlt: copy.models.name },
    alternates: { 'zh-CN': libraryPaths.models, en: localizedPath('en', libraryPaths.models) },
    breadcrumbs: crumbs.map((crumb) => ({ name: crumb.name, path: localizedPath(locale, crumb.path) })),
    graph: [itemList],
  }, runtimeFacts)
  return renderDocument({ locale, pageKey: 'models', runtimeFacts, metadata, css: libraryCss(), main, alternateHref: localizedPath(otherLocale(locale), libraryPaths.models) })
}

function relatedCards(model, data, locale) {
  const copy = copyFor(locale)
  const cards = []
  for (const group of libraryGroups(data, 'effect')) {
    if (!group.items.some((item) => item.appliesTo.includes(model.kind))) continue
    const cover = group.items.find((item) => item.preview)?.preview
    cards.push(renderNodeCard({
      nodeTitle: copy.prompts.name,
      title: localized(locale, group.label),
      body: copy.groupIntro[group.id],
      meta: copy.prompts.count(group.items.length),
      media: cover ? { src: cover[640], alt: localized(locale, group.label) } : null,
      href: libraryPaths.effectGroup(group.id),
      locale,
    }))
  }
  for (const group of libraryGroups(data, 'skill')) {
    for (const item of group.items) {
      if (!item.preview || !item.appliesTo.includes(model.kind)) continue
      cards.push(renderNodeCard({
        nodeTitle: localized(locale, item.group),
        title: localized(locale, item.title),
        body: localized(locale, item.summary),
        media: { src: item.preview[640], alt: localized(locale, item.title) },
        href: libraryPaths.skill(item.name),
        locale,
      }))
    }
  }
  return cards.slice(0, 6)
}

function renderSpotlightComparison(data, currentSlug, locale) {
  const copy = copyFor(locale)
  const spotlight = copy.model.spotlight
  const bySlug = new Map(publicModels(data).map((item) => [item.slug, item]))
  const rows = SPOTLIGHT_ORDER.map((slug) => bySlug.get(slug)).filter(Boolean)
  if (!rows.length) return ''
  const headers = spotlight.compareCols.map((col) => `<th scope="col">${escapeText(col)}</th>`).join('')
  const bodyRows = rows.map((entry) => {
    const label = modelName(entry, locale)
    const kind = copy.kindWord[entry.kind] ?? entry.kind
    const res = resolutionsOf(entry).at(-1) ?? spotlight.no
    const dur = durationValues(entry.facts.durationSeconds, copy).at(-1) ?? spotlight.no
    const refs = Object.entries(entry.facts.references ?? {}).map(([k, v]) => `${copy.slots[k] ?? k}${v == null ? '' : ` ${v}`}`).slice(0, 2).join(' · ') || spotlight.no
    const audio = entry.facts.audio ? spotlight.yes : spotlight.no
    const nameCell = entry.slug === currentSlug
      ? `<strong>${escapeText(label)}</strong>`
      : `<a href="${escapeAttr(localizedPath(locale, libraryPaths.model(entry.slug)))}">${escapeText(label)}</a>`
    return `<tr${entry.slug === currentSlug ? ' class="is-current"' : ''}><th scope="row">${nameCell}</th><td>${escapeText(kind)}</td><td>${escapeText(res)}</td><td>${escapeText(dur)}</td><td>${escapeText(refs)}</td><td>${escapeText(audio)}</td></tr>`
  }).join('')
  return `<h3>${escapeText(spotlight.compareTitle)}</h3>
<div class="spotlight-compare"><table><thead><tr>${headers}</tr></thead><tbody>${bodyRows}</tbody></table></div>`
}

function renderVerdictBlock(editorial, copy) {
  if (!editorial.verdict) return ''
  return `<div class="model-verdict">
  <p class="model-verdict-label">${escapeText(copy.model.verdictLabel)}</p>
  <p>${escapeText(editorial.verdict)}</p>
</div>`
}

function renderTradeoffsSection(editorial, copy) {
  if (!editorial.bestFor?.length && !editorial.notFor?.length) return ''
  const bestCard = editorial.bestFor?.length
    ? `<div class="tradeoff-card is-best"><h3>${escapeText(copy.model.bestForTitle)}</h3><ul>${editorial.bestFor.map((item) => `<li>${escapeText(item)}</li>`).join('')}</ul></div>`
    : ''
  const notCard = editorial.notFor?.length
    ? `<div class="tradeoff-card"><h3>${escapeText(copy.model.notForTitle)}</h3><ul>${editorial.notFor.map((item) => `<li>${escapeText(item)}</li>`).join('')}</ul></div>`
    : ''
  return `<div class="tradeoff-grid" id="tradeoffs">${bestCard}${notCard}</div>`
}

function capabilitySummaryStrip(model, locale, copy) {
  const facts = model.facts ?? {}
  const maxDur = durationValues(facts.durationSeconds, copy).at(-1) ?? copy.model.capUnlimited
  const refs = ['image_ref', 'video_ref', 'audio_ref']
    .filter((key) => key in (facts.references ?? {}) && facts.references[key] != null)
    .map((key) => `${copy.slots[key]} ${facts.references[key]}`)
    .join(' · ') || ['first_frame', 'last_frame'].filter((key) => key in (facts.references ?? {})).map((key) => copy.slots[key]).join(' / ') || copy.model.spotlight.no
  const audio = facts.audio ? copy.model.capAudioYes : copy.model.capAudioNo
  const maxRes = resolutionsOf(model).at(-1) ?? (model.slug === 'magi-2' ? '1080p' : copy.model.spotlight.no)
  const items = [
    [copy.model.capLabels.duration, maxDur],
    [copy.model.capLabels.refs, refs],
    [copy.model.capLabels.audio, audio],
    [copy.model.capLabels.resolution, maxRes],
    [copy.model.capLabels.billing, copy.model.capBillingNote],
  ]
  return `<div class="cap-strip">${items.map(([label, val]) => `<div class="cap-pill"><span>${escapeText(label)}</span><strong>${escapeText(val)}</strong></div>`).join('')}</div>`
}

function renderEvaluationSection(model, editorial, locale, copy) {
  if (!editorial.evaluation?.length) return ''
  const cols = copy.model.evalCols
  const rows = editorial.evaluation.map((item) => {
    if (item.benchmark) {
      const bench = getBenchmark(item.benchmark)
      const variantSuffix = item.variant
        ? (locale === 'zh-CN' ? `（${escapeText(item.variant)}）` : ` (${escapeText(item.variant)})`)
        : ''
      const sourceCell = `<a href="${escapeAttr(bench.url)}" ${externalAttrs}>${escapeText(bench.name)}</a>${variantSuffix}`
      const metricText = formatBenchmarkMetric(item, locale)
      return `<tr><th scope="row">${sourceCell}</th><td>${escapeText(item.date)}</td><td>${escapeText(metricText)}</td><td>${escapeText(item.summary)}</td></tr>`
    }
    const sourceCell = `<a href="${escapeAttr(item.url)}" ${externalAttrs}>${escapeText(item.source)}</a>`
    return `<tr><th scope="row">${sourceCell}</th><td>${escapeText(item.date)}</td><td>${escapeText(item.claim)}</td><td>${escapeText(item.summary)}</td></tr>`
  }).join('')
  return `<h2 id="evaluation">${escapeText(copy.model.evalTitle)}</h2>
${capabilitySummaryStrip(model, locale, copy)}
<div class="eval-scroll"><table><thead><tr><th scope="col">${escapeText(cols.source)}</th><th scope="col">${escapeText(cols.date)}</th><th scope="col">${escapeText(cols.metric)}</th><th scope="col">${escapeText(cols.summary)}</th></tr></thead><tbody>${rows}</tbody></table></div>
<p class="eval-note">${escapeText(copy.model.evalNote)}</p>`
}

function renderCasesSection(editorial, modelSlug, locale, copy) {
  if (!editorial.cases?.length) return ''
  const cards = editorial.cases.map((item, index) => {
    const promptId = `case-${modelSlug}-${index + 1}`
    return `<article class="case-card">
  <h3>${escapeText(item.title)}</h3>
  <p class="case-meta"><span class="case-chip">${escapeText(copy.model.caseScenarioLabel)}</span><span>${escapeText(item.scenario)}</span></p>
  <p class="case-meta"><span class="case-chip">${escapeText(copy.model.caseSettingsLabel)}</span><span>${escapeText(item.settings)}</span></p>
  <div class="prompt-block">${renderPromptText(item.prompt, promptId)}${renderCopyButton(promptId, locale)}</div>
</article>`
  }).join('\n')
  return `<h2 id="cases">${escapeText(copy.model.casesTitle)}</h2>
<div class="case-grid">${cards}</div>`
}

function renderFaqSection(editorial, copy) {
  if (!editorial.faqs?.length) return ''
  const items = editorial.faqs.map((item) => `<details class="faq-item">
  <summary>${escapeText(item.q)}</summary>
  <p>${escapeText(item.a)}</p>
</details>`).join('\n')
  return `<h2 id="faq">${escapeText(copy.model.faqTitle)}</h2>
<div class="model-faq">${items}</div>`
}

function renderPeerModelsSection(data, model, editorial, locale, copy) {
  const published = publicModels(data)
  const bySlug = new Map(published.map((entry) => [entry.slug, entry]))
  const explicit = (editorial.relatedModels ?? []).filter((slug) => slug !== model.slug && bySlug.has(slug))
  const fallback = explicit.length ? explicit : published.filter((entry) => entry.kind === model.kind && entry.slug !== model.slug).slice(0, 4).map((entry) => entry.slug)
  const cards = fallback.map((slug) => {
    const peer = bySlug.get(slug)
    const peerEditorial = modelEditorial(slug, locale)
    return `<a class="peer-card" href="${escapeAttr(localizedPath(locale, libraryPaths.model(slug)))}">
  <strong>${escapeText(modelName(peer, locale))}</strong>
  <span>${escapeText(peerEditorial?.headline ?? '')}</span>
</a>`
  }).join('\n')
  return `<h2 id="alternatives">${escapeText(copy.model.peersTitle)}</h2>
${cards ? `<div class="peer-grid">${cards}</div>` : ''}
<a class="peer-compare-link" href="${escapeAttr(localizedPath(locale, libraryPaths.compare))}">${escapeText(copy.model.peersCompareCta)} →</a>`
}

export function renderModelDetail(locale, runtimeFacts, data, model) {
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
  const { html: articleHtml, toc } = renderMarkdown(editorial.body)
  const tipsAnchor = toc[TIPS_SECTION_INDEX]?.id ?? toc[0]?.id ?? ''
  // 每个值单独不折行，换行只发生在值与值之间（手机上不会把「首尾帧」拆成两行）。
  const specs = specRows(model, locale)
    .map(([label, values]) => `<div><dt>${escapeText(label)}</dt><dd>${values.map((value) => `<span>${escapeText(value)}</span>`).join('')}</dd></div>`)
    .join('')
  const howto = copy.model.howto(name, copy.kindWord[model.kind], intentLabels(model, locale).join(locale === 'zh-CN' ? '、' : ', '))
  const sources = editorial.sources
    .map((source) => `<li><a href="${escapeAttr(source.url)}" ${externalAttrs}>${escapeText(source.title)}</a></li>`)
    .join('')
  const related = relatedCards(model, data, locale)
  const isSpotlight = FLAGSHIP_SPOTLIGHTS.has(model.slug)
  const priceCardHtml = renderModelPriceCard(model.slug, locale)
  const priceSection = priceCardHtml
    ? `<div class="spotlight-price"><p class="spec-head">${escapeText(copy.model.spotlight.priceTitle)}</p>${priceCardHtml}<p class="spotlight-price-link"><a href="${escapeAttr(localizedPath(locale, '/pricing'))}">${escapeText(copy.model.spotlight.pricingLink)} →</a></p></div>`
    : ''
  const shotSuffix = locale === 'zh-CN' ? 'zh' : 'en'
  const howtoSteps = isSpotlight ? copy.model.spotlight.steps : copy.model.defaultSteps
  const stepsTitle = isSpotlight ? copy.model.spotlight.stepsTitle : copy.model.defaultStepsTitle
  const howtoStepsHtml = `<h3>${escapeText(stepsTitle)}</h3>
<ol class="spotlight-steps">${howtoSteps.map((step) => `<li>${escapeText(step)}</li>`).join('')}</ol>`
  const spotlightHowtoExtras = isSpotlight
    ? `${howtoStepsHtml}
<figure class="spotlight-shot"><img src="${escapeAttr(`/assets/features-2026-12-07/canvas-sample-mode-${shotSuffix}.webp`)}" alt="${escapeAttr(copy.model.spotlight.shotAlt)}" width="1200" height="496" loading="lazy" decoding="async" /></figure>
${renderSpotlightComparison(data, model.slug, locale)}`
    : howtoStepsHtml
  const main = `<section class="model-hero">
  <div class="wrap">
    ${renderBreadcrumbs(crumbs, locale)}
    <div class="model-hero-grid">
      <div>
        <p class="eyebrow">${escapeText(editorial.maker)} · ${escapeText(copy.models.sections[model.kind])}</p>
        <h1 class="display model-title">${escapeText(name)}</h1>
        <p class="lede">${escapeText(editorial.headline)}</p>
        ${renderVerdictBlock(editorial, copy)}
        <p class="model-dates">${editorial.released ? `${escapeText(copy.model.released)} ${escapeText(editorial.released)} · ` : ''}${escapeText(copy.model.checked)} ${escapeText(editorial.checkedAt)}</p>
        <div class="hero-actions">
          <a class="button primary" data-download-nomi href="#download-options">${escapeText(content.hero.download)}</a>
          ${tipsAnchor ? `<a class="button quiet" href="#${escapeAttr(tipsAnchor)}">${escapeText(copy.model.toTips)}</a>` : ''}
          <a class="button quiet" href="${escapeAttr(localizedPath(locale, libraryPaths.compare))}">${escapeText(copy.model.compareLink)}</a>
        </div>
        <p class="model-cta-note">${escapeText(copy.model.ctaStrip)}</p>
      </div>
      <aside class="spec-card" aria-labelledby="spec-title">
        <p class="spec-head" id="spec-title">${escapeText(copy.model.specTitle)}</p>
        <dl class="spec-rows">${specs}</dl>
        <p class="spec-note">${escapeText(copy.model.specNote)}</p>
      </aside>
    </div>
    ${priceSection}
  </div>
</section>
<section class="block model-body">
  <div class="wrap prose-wrap">
    <article class="prose">
      ${renderTradeoffsSection(editorial, copy)}
      ${renderEvaluationSection(model, editorial, locale, copy)}
      ${articleHtml}
      ${renderCasesSection(editorial, model.slug, locale, copy)}
      <h2 id="in-nomi">${escapeText(copy.model.howtoTitle)}</h2>
      <p>${escapeText(howto)}</p>
      ${spotlightHowtoExtras}
      ${renderFaqSection(editorial, copy)}
      ${renderPeerModelsSection(data, model, editorial, locale, copy)}
      <h2 id="sources">${escapeText(copy.model.sourcesTitle)}</h2>
      <ul class="source-list">${sources}</ul>
    </article>
  </div>
</section>
${related.length ? `<section class="block lib-section related" aria-labelledby="related-title">
  <div class="wrap">
    <div class="section-head"><h2 id="related-title">${escapeText(copy.model.relatedTitle)}</h2></div>
    <div class="card-grid">${related.join('\n')}</div>
  </div>
</section>` : ''}
${renderDownloadBand(locale)}`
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
  const howTo = {
    '@type': 'HowTo',
    '@id': `${canonical}#howto`,
    name: `${copy.model.howtoTitle}: ${name}`,
    description: howto,
    step: howtoSteps.map((text, index) => ({
      '@type': 'HowToStep',
      position: index + 1,
      text,
    })),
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
    graph: [article, howTo, ...faqEntity],
  }, runtimeFacts)
  return renderDocument({ locale, pageKey: 'models', runtimeFacts, metadata, css: libraryCss(), main, alternateHref: localizedPath(otherLocale(locale), libraryPaths.model(model.slug)) })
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
