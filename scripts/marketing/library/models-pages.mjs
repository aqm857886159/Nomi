// 模型库首页与单个模型详情页（v2 方案 A「作品在前」）。
// 能力表来自 site-data.json，作品来自 works.mjs，榜单来自 benchmarks.mjs 快照，价格来自 prices.mjs，文案来自 marketing/content/models。
import { Marked } from 'marked'
import { contentByLocale } from '../content.mjs'
import { downloadUrls } from '../downloads.mjs'
import { buildMetadata } from '../metadata.mjs'
import {
  MODEL_HERO_PRICE_NOTES,
  MODEL_PRICING_BY_SLUG,
  PRICE_CHECKED,
  estimateVideo10s1080p,
  getModelPricing,
  primaryNonVideoPriceStat,
  renderModelDetailPriceTable,
} from '../prices.mjs'
import { DESCRIPTION_LENGTH, descriptionLength } from '../seo-limits.mjs'
import { escapeAttr, escapeText, externalAttrs, localizedPath, otherLocale, renderDocument } from '../shell.mjs'
import { getBenchmark, resolveModelEvaluations } from './benchmarks.mjs'
import { copyFor, renderBreadcrumbs, renderDownloadBand, renderLibraryHero, renderNodeCard } from './common.mjs'
import { renderModelComparePage } from './compare-page.mjs'
import { libraryPaths, modelEditorial, publicModels } from './data.mjs'
import { renderMarkdown } from './markdown.mjs'
import { renderScoresSection } from './model-charts.mjs'
import {
  liteYoutubeHeadTags,
  phonebarObserverJs,
  renderHeroWorkFigure,
  renderWorksWallSection,
  xEmbedObserverJs,
} from './model-embeds.mjs'
import { libraryCss } from './styles.mjs'
import { selectWorksForLocale } from './works.mjs'

const KIND_ORDER = ['video', 'image', 'audio']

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
  return renderDocument({ locale, pageKey: 'models', runtimeFacts, metadata, css: libraryCss(), main, alternateHref: localizedPath(otherLocale(locale), libraryPaths.model ? libraryPaths.models : '/models') })
}

// ---------------------------------------------------------------------------
// 模型详情页 v2 辅助提取器（从固定四节 Markdown 提取提示词要点与已知限制，不存两份文案）
// ---------------------------------------------------------------------------

function extractMarkdownSections(body) {
  const tokens = new Marked({ gfm: true }).lexer(body)
  const sections = []
  let current = null
  for (const token of tokens) {
    if (token.type === 'heading' && token.depth === 2) {
      current = { title: token.text.trim(), tokens: [] }
      sections.push(current)
    } else if (current) {
      current.tokens.push(token)
    }
  }
  return sections
}

function findFirstTokenDeep(tokens, type) {
  for (const token of tokens || []) {
    if (token.type === type) return token
    if (Array.isArray(token.items)) {
      for (const item of token.items) {
        const hit = findFirstTokenDeep(item.tokens, type)
        if (hit) return hit
      }
    }
  }
  return null
}

function inlineMdToSafeHtml(mdText) {
  let out = escapeText(String(mdText ?? '').trim())
  out = out.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
  out = out.replace(/`([^`]+)`/g, '<code>$1</code>')
  return out
}

function stripMarkdownPlain(mdText) {
  return String(mdText ?? '')
    .replace(/```[\s\S]*?```/g, '')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/\s+/g, ' ')
    .trim()
}

function parseTipBullets(sectionTokens) {
  const list = findFirstTokenDeep(sectionTokens, 'list')
  if (!list) return []
  return list.items
    .map((item) => {
      const firstLine = (item.tokens || [])
        .filter((t) => t.type === 'text' || t.type === 'paragraph')
        .map((t) => t.text)
        .join(' ')
        .trim()
      if (!firstLine) return null
      const boldSplit = /^\*\*([^*]+)\*\*\s*[：:—–-]\s*([\s\S]+)$/.exec(firstLine)
      if (boldSplit) {
        return { lead: inlineMdToSafeHtml(boldSplit[1]), desc: inlineMdToSafeHtml(boldSplit[2]) }
      }
      const colonSplit = /^([^：:]{2,26})[：:]\s*([\s\S]+)$/.exec(firstLine)
      if (colonSplit) {
        return { lead: inlineMdToSafeHtml(colonSplit[1]), desc: inlineMdToSafeHtml(colonSplit[2]) }
      }
      return { lead: inlineMdToSafeHtml(firstLine), desc: '' }
    })
    .filter(Boolean)
    .slice(0, 5)
}

function parseLimitBullets(sectionTokens) {
  const list = findFirstTokenDeep(sectionTokens, 'list')
  if (!list) return []
  return list.items
    .map((item) => stripMarkdownPlain(item.text))
    .filter(Boolean)
    .slice(0, 5)
}

function pickHeroStats(model, resolvedEvaluations, locale, pricingMap) {
  const isZh = locale === 'zh-CN'
  const stats = []
  const facts = model.facts ?? {}
  const rankedEvals = resolvedEvaluations
    .filter((item) => item.benchmark && item.status !== 'unlisted' && Number.isInteger(item.rank))
    .sort((a, b) => a.rank - b.rank)
  const bestBench = rankedEvals[0] ?? null

  const refs = facts.references ?? {}
  const multiRefSum = ['image_ref', 'video_ref', 'audio_ref']
    .map((k) => (Number.isInteger(refs[k]) && refs[k] > 0 ? refs[k] : 0))
    .reduce((a, b) => a + b, 0)
  const onlyImageRef = multiRefSum > 0 && multiRefSum === (refs.image_ref ?? 0)
  const maxRes = (resolutionsOf(model).at(-1) ?? (model.slug === 'magi-2' ? '1080p' : null))?.toUpperCase() ?? null

  if (model.kind === 'video') {
    const est10s = estimateVideo10s1080p(model.slug, pricingMap)
    if (est10s) {
      stats.push({
        value: est10s.formatted,
        label: isZh ? '10 秒 1080P 预估' : '10 s · 1080p, estimated',
        isPrice: true,
      })
    }
    const maxDur = facts.durationSeconds?.max ?? Math.max(0, ...(facts.durationSeconds?.options ?? []).map(Number).filter(Number.isFinite))
    if (maxDur > 0) {
      stats.push({
        value: isZh ? `${maxDur} 秒` : `${maxDur} s`,
        label: isZh ? '最长一条' : 'longest clip',
      })
    }
    if (multiRefSum > 0 && stats.length < 3) {
      stats.push({
        value: onlyImageRef ? (isZh ? `${multiRefSum} 张` : `${multiRefSum}`) : (isZh ? `${multiRefSum} 份` : `${multiRefSum}`),
        label: onlyImageRef
          ? (isZh ? '最多参考图' : 'reference images')
          : (isZh ? '最多参考素材' : 'reference files'),
      })
    }
    if (bestBench && stats.length < 3) {
      const b = getBenchmark(bestBench.benchmark)
      stats.push({
        value: isZh ? `第 ${bestBench.rank}` : `#${bestBench.rank}`,
        label: b?.displayTitle[locale] ?? b?.shortName ?? '',
      })
    }
    if (maxRes && stats.length < 3) {
      stats.push({
        value: maxRes,
        label: isZh ? '最高清晰度' : 'max resolution',
      })
    }
    return stats.slice(0, 3)
  }

  // Image & Audio models
  if (bestBench) {
    const b = getBenchmark(bestBench.benchmark)
    stats.push({
      value: isZh ? `第 ${bestBench.rank}` : `#${bestBench.rank}`,
      label: b?.displayTitle[locale] ?? b?.shortName ?? '',
    })
  }
  if (maxRes && stats.length < 3) {
    stats.push({
      value: maxRes,
      label: isZh ? '最高清晰度' : 'max resolution',
    })
  }
  if (multiRefSum > 0 && stats.length < 3) {
    stats.push({
      value: isZh ? `${multiRefSum} 张` : `${multiRefSum}`,
      label: isZh ? '最多参考图' : 'reference images',
    })
  }
  if (stats.length < 3) {
    const unitPrice = primaryNonVideoPriceStat(model.slug, locale, pricingMap)
    if (unitPrice) {
      stats.push({
        value: unitPrice.value,
        label: unitPrice.label,
        isPrice: true,
      })
    }
  }
  return stats.slice(0, 3)
}

function renderPromptCardItem(item, promptId, locale) {
  const isZh = locale === 'zh-CN'
  const copyIdle = isZh ? '复制' : 'Copy'
  const copyDone = isZh ? '已复制' : 'Copied'
  const openLabel = isZh ? '在 Nomi 里打开' : 'Open in Nomi'
  const metaPart = item.meta ? ` <span class="mp-prompt-meta">· ${escapeText(item.meta)}</span>` : ''
  return `<div class="mp-prompt-card">
  <p class="mp-prompt-title">${escapeText(item.title)}${metaPart}</p>
  <pre class="mp-prompt-code prompt-text" id="${escapeAttr(promptId)}">${escapeText(item.prompt)}</pre>
  <div class="mp-prompt-actions">
    <button class="mp-btn-copy" type="button" data-copy="${escapeAttr(promptId)}"><span class="copy-idle">${escapeText(copyIdle)}</span><span class="copy-done">${escapeText(copyDone)}</span></button>
    <a class="mp-btn-open" data-download-nomi href="#download-options">${escapeText(openLabel)}</a>
  </div>
</div>`
}

function renderPromptsSection({ model, editorial, mdSections, locale, includeLegacyCasesAnchor }) {
  const isZh = locale === 'zh-CN'
  const tipsSection = mdSections[2] ?? { tokens: [] }
  const bullets = parseTipBullets(tipsSection.tokens)
  const codeBlock = findFirstTokenDeep(tipsSection.tokens, 'code')

  const cases = Array.isArray(editorial.cases) ? editorial.cases : []
  const primaryPrompt = cases.length > 0
    ? {
        title: cases[0].title,
        meta: cases[0].settings,
        prompt: cases[0].prompt.trim(),
      }
    : codeBlock
      ? {
          title: isZh ? '可直接套用的提示词模板' : 'Copy-ready prompt template',
          meta: intentLabels(model, locale)[0] ?? '',
          prompt: codeBlock.text.trim(),
        }
      : null

  const bulletsHtml = bullets
    .map((b) => `<li><span class="mp-tip-lead">${b.lead}</span>${b.desc ? `<span class="mp-tip-desc">${b.desc}</span>` : ''}</li>`)
    .join('')

  const primaryCardHtml = primaryPrompt
    ? renderPromptCardItem(primaryPrompt, `prompt-${model.slug}-1`, locale)
    : ''

  const extraCases = cases.slice(1)
  const moreHtml = extraCases.length > 0
    ? `<details class="mp-details-box">
  <summary>${escapeText(isZh ? `再看 ${extraCases.length} 条提示词` : `See ${extraCases.length} more prompt${extraCases.length === 1 ? '' : 's'}`)}</summary>
  <div class="mp-details-body mp-more-prompts">
    ${extraCases.map((c, idx) => renderPromptCardItem({ title: c.title, meta: c.settings, prompt: c.prompt.trim() }, `prompt-${model.slug}-${idx + 2}`, locale)).join('\n')}
  </div>
</details>`
    : ''

  return `<section class="mp-sec" aria-labelledby="prompts" data-board="model.prompts">
  ${includeLegacyCasesAnchor ? '<span id="cases" class="mp-anchor-alias" aria-hidden="true"></span>' : ''}
  <div class="mp-two-col">
    <div class="mp-col-stack">
      <div class="mp-sec-head"><h2 id="prompts">${isZh ? '提示词怎么写' : 'How to prompt it'}</h2></div>
      <ul class="mp-tips-list">${bulletsHtml}</ul>
    </div>
    <div class="mp-col-stack">
      ${primaryCardHtml}
      ${moreHtml}
    </div>
  </div>
</section>`
}

function renderPriceAndCautionsSection({ model, editorial, mdSections, locale, pricingMap }) {
  const isZh = locale === 'zh-CN'
  const maxDurationSeconds = model.facts?.durationSeconds?.max ?? null
  const priceTableHtml = renderModelDetailPriceTable(model.slug, locale, {
    maxDurationSeconds,
    calculatorHref: localizedPath(locale, '/tools/ai-video-cost-calculator'),
    pricingMap,
  })

  const limitsSection = mdSections[3] ?? { tokens: [] }
  const cautions = (Array.isArray(editorial.notFor) && editorial.notFor.length > 0)
    ? editorial.notFor
    : parseLimitBullets(limitsSection.tokens)

  if (!priceTableHtml && cautions.length === 0) {
    return { html: '', hasPriceTable: false }
  }

  const cautionBlock = cautions.length > 0
    ? `<div class="mp-caution-col${priceTableHtml ? '' : ' is-standalone'}" data-board="model.cautions">
  ${priceTableHtml ? `<p class="mp-caution-head">${isZh ? '要注意' : 'Watch out for'}</p>` : `<div class="mp-sec-head"><h2 id="cautions">${isZh ? '要注意' : 'Watch out for'}</h2></div>`}
  <ul class="mp-caution-list">${cautions.map((item) => `<li>${escapeText(item)}</li>`).join('')}</ul>
</div>`
    : ''

  if (!priceTableHtml) {
    return {
      html: `<section class="mp-sec" aria-labelledby="cautions">${cautionBlock}</section>`,
      hasPriceTable: false,
    }
  }

  return {
    html: `<section class="mp-sec" aria-labelledby="price" data-board="model.price-section">
  <div class="mp-two-col">
    ${priceTableHtml}
    ${cautionBlock}
  </div>
</section>`,
    hasPriceTable: true,
  }
}

function renderFaqSectionV2(editorial, locale) {
  if (!editorial.faqs?.length) return ''
  const isZh = locale === 'zh-CN'
  const items = editorial.faqs
    .map((item) => `<details class="mp-faq-item"><summary>${escapeText(item.q)}</summary><p>${escapeText(item.a)}</p></details>`)
    .join('\n')
  return `<section class="mp-sec" aria-labelledby="faq" data-board="model.faq">
  <div class="mp-sec-head"><h2 id="faq">${isZh ? '常见问题' : 'FAQ'}</h2></div>
  <div class="mp-faq-grid">${items}</div>
</section>`
}

function renderDetailsDisclosureSection({ model, editorial, articleHtml, locale, copy, includeLegacyEvalAnchor }) {
  const isZh = locale === 'zh-CN'
  const specs = specRows(model, locale)
    .map(([label, values]) => `<div><dt>${escapeText(label)}</dt><dd>${values.map((value) => `<span>${escapeText(value)}</span>`).join('')}</dd></div>`)
    .join('')
  const bestForHtml = editorial.bestFor?.length
    ? `<div><h3>${escapeText(copy.model.bestForTitle)}</h3><ul>${editorial.bestFor.map((item) => `<li>${escapeText(item)}</li>`).join('')}</ul></div>`
    : ''

  return `<section class="mp-sec" aria-labelledby="details" data-board="model.details">
  ${includeLegacyEvalAnchor ? '<span id="evaluation" class="mp-anchor-alias" aria-hidden="true"></span>' : ''}
  <details class="mp-details-box">
    <summary><span id="details">${isZh ? '详细介绍（完整参数表与使用说明）' : 'Full guide (complete specs & notes)'}</span></summary>
    <div class="mp-details-body">
      <div>
        <p class="spec-head">${escapeText(copy.model.specTitle)}</p>
        <dl class="spec-rows">${specs}</dl>
        <p class="spec-note">${escapeText(copy.model.specNote)}</p>
      </div>
      <div class="prose-wrap">
        <article class="prose">
          ${bestForHtml}
          ${articleHtml}
        </article>
      </div>
    </div>
  </details>
</section>`
}

function renderBottomBandAndSources({
  model,
  name,
  editorial,
  resolvedEvaluations,
  worksSelection,
  keyLabel,
  runtimeFacts,
  locale,
  pricingMap,
}) {
  const isZh = locale === 'zh-CN'
  const bandTitle = isZh ? `在 Nomi 里用 ${name} 做一条片子` : `Make a clip with ${name} in Nomi`
  const bandSub = isZh
    ? `下载 → 填 ${keyLabel} → 在画布里选 ${name}。开源，不收订阅费。`
    : `Download → add your ${keyLabel} → pick ${name} on the canvas. Open source, zero subscription.`

  const sourceLinks = []
  const seenUrls = new Set()
  const pushSource = (title, url) => {
    if (!title || !url || seenUrls.has(url)) return
    seenUrls.add(url)
    sourceLinks.push(`<a href="${escapeAttr(url)}" ${externalAttrs}>${escapeText(title)}</a>`)
  }

  for (const s of editorial.sources ?? []) pushSource(s.title, s.url)
  const priceEntry = getModelPricing(model.slug, pricingMap)
  if (priceEntry?.page) pushSource(isZh ? 'APIMart 模型价格页' : 'APIMart model pricing', priceEntry.page)
  for (const ev of resolvedEvaluations) {
    if (ev.benchmark) {
      const b = getBenchmark(ev.benchmark)
      if (b) pushSource(b.shortName, b.url)
    } else if (ev.source && ev.url) {
      pushSource(ev.source, ev.url)
    }
  }
  for (const via of worksSelection.vias ?? []) {
    pushSource(via.name, via.url)
  }

  const dates = [
    editorial.checkedAt,
    worksSelection.checkedAt,
    priceEntry ? PRICE_CHECKED : null,
    ...resolvedEvaluations.map((e) => e.date).filter(Boolean),
  ].filter(Boolean).sort()
  const latestDate = dates.at(-1) ?? editorial.checkedAt

  const worksTail = worksSelection.items.length > 0
    ? (isZh ? ' · 各作品原帖' : ' · original creator posts')
    : ''
  const sourcesPrefix = isZh ? `出处（核对于 ${latestDate}）：` : `Sources (checked ${latestDate}): `

  return `<section class="mp-band" id="in-nomi" aria-labelledby="in-nomi-title" data-board="model.download-band">
  <div class="mp-band-inner">
    <div class="mp-band-copy">
      <h2 class="mp-band-title" id="in-nomi-title">${escapeText(bandTitle)}</h2>
      <p class="mp-band-sub">${escapeText(bandSub)}</p>
    </div>
    <div class="mp-band-actions">
      <a class="mp-pill is-primary" data-download-nomi href="${escapeAttr(downloadUrls.macArm64)}">${isZh ? '下载 macOS 版' : 'Download for macOS'}</a>
      <a class="mp-pill is-quiet" href="${escapeAttr(downloadUrls.windowsX64)}">${isZh ? '下载 Windows 版' : 'Download for Windows'}</a>
      <a class="mp-pill is-quiet" href="${escapeAttr(runtimeFacts.repositoryUrl)}" ${externalAttrs}>★ GitHub</a>
    </div>
  </div>
  <p class="mp-sources-line" id="sources" data-board="model.sources">${escapeText(sourcesPrefix)}${sourceLinks.join(' · ')}${escapeText(worksTail)}。</p>
</section>
<div class="mp-phonebar" data-board="model.phonebar">
  <a class="mp-phone-dl" data-download-nomi href="#download-options">${isZh ? '免费下载' : 'Free download'}</a>
  <a class="mp-phone-gh" href="${escapeAttr(runtimeFacts.repositoryUrl)}" ${externalAttrs}>★ GitHub</a>
</div>`
}

export function renderModelDetail(locale, runtimeFacts, data, model, options = {}) {
  const { worksDir, pricingMap = MODEL_PRICING_BY_SLUG } = options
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

  const worksSelection = selectWorksForLocale(model.slug, locale, worksDir)
  const resolvedEvaluations = resolveModelEvaluations(editorial.evaluation, model.slug)
  const mdSections = extractMarkdownSections(editorial.body)
  const { html: articleHtml } = renderMarkdown(editorial.body)

  const heroStats = pickHeroStats(model, resolvedEvaluations, locale, pricingMap)
  const hasHeroPrice = heroStats.some((s) => s.isPrice)
  const hasAnyModelPrice = Boolean(getModelPricing(model.slug, pricingMap))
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

  const heroFigureHtml = renderHeroWorkFigure(worksSelection.hero, locale)
  const worksWallHtml = renderWorksWallSection(worksSelection, locale)
  const scoresHtml = renderScoresSection({
    model,
    editorial,
    resolvedEvaluations,
    locale,
    data,
    modelNameFn: modelName,
    resolutionsOfFn: resolutionsOf,
    pricingMap,
  })
  const promptsHtml = renderPromptsSection({
    model,
    editorial,
    mdSections,
    locale,
    includeLegacyCasesAnchor: !worksWallHtml,
  })
  const { html: priceSectionHtml, hasPriceTable } = renderPriceAndCautionsSection({
    model,
    editorial,
    mdSections,
    locale,
    pricingMap,
  })
  const faqHtml = renderFaqSectionV2(editorial, locale)
  const detailsHtml = renderDetailsDisclosureSection({
    model,
    editorial,
    articleHtml,
    locale,
    copy,
    includeLegacyEvalAnchor: !scoresHtml,
  })

  // 吸顶目录：只列本页实际出现的块
  const tocItems = []
  if (worksWallHtml) tocItems.push({ id: 'cases', label: isZh ? '大家的作品' : 'Community work' })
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

  const heroHtml = `<section class="mp-hero${heroFigureHtml ? '' : ' is-text-only'}"${heroPriceAttrs} data-board="model.hero">
  <div class="mp-hero-left" data-board="model.hero-copy">
    <div class="mp-hero-topmeta">
      ${renderBreadcrumbs(crumbs, locale)}
      <p class="mp-maker-line">${escapeText(makerParts.join(' · '))}</p>
    </div>
    <h1 class="mp-h1">${escapeText(name)}</h1>
    <p class="mp-lede">${escapeText(editorial.headline)}</p>
    ${statsHtml}
    <div class="mp-actions" data-board="model.hero-actions">
      <a class="mp-pill is-primary" data-download-nomi href="#download-options">${isZh ? '免费下载 Nomi' : 'Download Nomi free'}</a>
      <a class="mp-pill is-quiet" href="${escapeAttr(runtimeFacts.repositoryUrl)}" ${externalAttrs}>★ GitHub</a>
      <a class="mp-pill is-quiet" href="#prompts">${isZh ? '抄一条提示词' : 'Copy a prompt'}</a>
    </div>
    <p class="mp-hero-note">${escapeText(heroNote)}</p>
  </div>
  ${heroFigureHtml}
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
    pricingMap,
  })

  const main = `<div class="mp-shell">
${[heroHtml, tocHtml, worksWallHtml, scoresHtml, promptsHtml, priceSectionHtml, faqHtml, detailsHtml].filter(Boolean).join('\n')}
</div>
${bottomBandHtml}`

  const hasYoutube = worksSelection.items.some((w) => w.platform === 'youtube')
  const hasX = worksSelection.items.some((w) => w.platform === 'x')
  const extraHead = hasYoutube ? liteYoutubeHeadTags() : ''
  const extraScript = [phonebarObserverJs(), hasX ? xEmbedObserverJs() : ''].filter(Boolean).join('\n')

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
    extraHead,
    extraScript,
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
