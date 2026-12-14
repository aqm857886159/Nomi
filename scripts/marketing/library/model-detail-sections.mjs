// 模型详情页 v2 区块提取与组装辅助模块（供 scripts/marketing/library/models-pages.mjs 调用）。
// 负责从四节 Markdown 提取提示词要点与限制、挑选首屏最多 3 个可溯源关键数，以及渲染提示词区、价格与要注意区、FAQ、详细介绍折叠区、下载横条与一行出处。
import { Marked } from 'marked'
import { downloadUrls } from '../downloads.mjs'
import {
  PRICE_CHECKED,
  estimateVideo10s1080p,
  getModelPricing,
  primaryNonVideoPriceStat,
  renderModelDetailPriceTable,
} from '../prices.mjs'
import { escapeAttr, escapeText, externalAttrs, localizedPath } from '../shell.mjs'
import { getBenchmark } from './benchmarks.mjs'

export function extractMarkdownSections(body) {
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

function stripMakerPrefixZh(text) {
  let s = String(text ?? '').trim()
  const clause = /^([^，：；。]+)[，：]\s*(.+)$/.exec(s)
  if (clause) {
    const head = clause[1]
    const rest = clause[2]
    if (
      /(?:模型|出品|官方渠道)$/.test(head) ||
      /^(?:阿里通义万相\s*3\.0|阿里云百炼出品的\s*HappyHorse\s*1\.1|MiniMax\s*海螺（Hailuo）2\.3)$/.test(head)
    ) {
      return rest
    }
  }
  s = s.replace(
    /^(?:OpenAI|字节跳动|阿里通义实验室|阿里通义|谷歌\s*DeepMind|谷歌|快手|Black Forest Labs|Higgsfield|Runway)\s*(?:的)?(?=\S)/,
    '',
  )
  return s
}

function capFirst(str) {
  return str ? str[0].toUpperCase() + str.slice(1) : str
}

function stripMakerPrefixEn(text) {
  let s = String(text ?? '').trim()
  const rules = [
    /^(?:OpenAI|Kuaishou|MiniMax|ByteDance|Alibaba(?:\s+ATH\s+Lab|\s+Tongyi\s+Lab|\s+Qwen|\s+Cloud)?|Google(?:\s+DeepMind)?|Black Forest Labs|Meta|xAI|ShengShu Technology|Suno|Runway|Sand AI|Agnes AI|Higgsfield)[’']s?\s+(?:current\s+)?(?:flagship\s+|newest\s+|own\s+|in-house\s+|open-weight\s+)?(?:[\w.-]+\s+){0,4}?(?:audio-video|multimodal\s+video|image-to-video|music\s+generation|reference-based\s+image|fashion-portrait|image(?:\s+generation\s+and\s+editing)?|video)\s+model(?:\s+that\s+|\s*[,—–-]\s*(?:for\s+|with\s+)?|\s+(?:for\s+|with\s+)|\s+(?=built\b|tuned\b|fusing\b|generating\b|supporting\b|served\b|treating\b))/i,
    /^A\s+[^,]+?\s+model\s+from\s+Black Forest Labs and Krea\s+that\s+/i,
    /^HappyHorse 1\.1 from Alibaba Cloud Bailian,\s*/i,
    /^(?:Alibaba[’']s\s+Wan\s+3\.0|MiniMax[’']s\s+Hailuo\s+2\.3),\s*(?:for\s+|with\s+)?/i,
    /^(?:OpenAI|ByteDance|Google(?:\s+DeepMind)?|Alibaba(?:\s+Tongyi\s+Lab|\s+Qwen)?|Black Forest Labs|Runway|Higgsfield|MiniMax)[’']s?\s+/i,
  ]
  for (const re of rules) {
    if (re.test(s)) {
      s = s.replace(re, '')
      break
    }
  }
  s = s.replace(/^,\s*/, '')
  return capFirst(s)
}

export function formatHeroLede(editorial, resolvedEvaluations, locale) {
  const isZh = locale === 'zh-CN'
  let base = isZh
    ? stripMakerPrefixZh(editorial?.headline)
    : stripMakerPrefixEn(editorial?.headline)
  base = base.trim()
  if (base && !/[.!?。！？]$/.test(base)) {
    base += isZh ? '。' : '.'
  }

  const top3 = (resolvedEvaluations || [])
    .filter(
      (item) =>
        item.benchmark &&
        item.status !== 'unlisted' &&
        Number.isInteger(item.rank) &&
        item.rank >= 1 &&
        item.rank <= 3,
    )
    .sort((a, b) => Number(Boolean(a.borrowed)) - Number(Boolean(b.borrowed)) || a.rank - b.rank)[0]

  if (!top3) return base
  const bench = getBenchmark(top3.benchmark)
  const benchTitle = bench?.displayTitle?.[locale] ?? bench?.shortName ?? ''
  if (!benchTitle) return base
  if (top3.borrowed && top3.ownerName) {
    return isZh
      ? `${base}榜单测的是 ${top3.ownerName}：${benchTitle}第 ${top3.rank}。`
      : `${base} Ranked as ${top3.ownerName}: #${top3.rank} on ${benchTitle}.`
  }
  return isZh
    ? `${base}${benchTitle}第 ${top3.rank}。`
    : `${base} #${top3.rank} on ${benchTitle}.`
}

export function pickHeroStats(model, resolvedEvaluations, locale, pricingMap, resolutionsOfFn) {
  const isZh = locale === 'zh-CN'
  const stats = []
  const facts = model.facts ?? {}
  const rankedEvals = resolvedEvaluations
    .filter((item) => item.benchmark && item.status !== 'unlisted' && Number.isInteger(item.rank))
    .sort((a, b) => Number(Boolean(a.borrowed)) - Number(Boolean(b.borrowed)) || a.rank - b.rank)
  const bestBench = rankedEvals[0] ?? null
  const formatBenchStatLabel = (item) => {
    const b = getBenchmark(item.benchmark)
    const baseLabel = b?.displayTitle[locale] ?? b?.shortName ?? ''
    return item.borrowed && item.ownerName
      ? (isZh ? `${baseLabel}（${item.ownerName}）` : `${baseLabel} (${item.ownerName})`)
      : baseLabel
  }

  const refs = facts.references ?? {}
  const multiRefSum = ['image_ref', 'video_ref', 'audio_ref']
    .map((k) => (Number.isInteger(refs[k]) && refs[k] > 0 ? refs[k] : 0))
    .reduce((a, b) => a + b, 0)
  const onlyImageRef = multiRefSum > 0 && multiRefSum === (refs.image_ref ?? 0)
  const maxRes = (resolutionsOfFn(model).at(-1) ?? (model.slug === 'magi-2' ? '1080p' : null))?.toUpperCase() ?? null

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
      stats.push({
        value: isZh ? `第 ${bestBench.rank}` : `#${bestBench.rank}`,
        label: formatBenchStatLabel(bestBench),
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

  if (bestBench) {
    stats.push({
      value: isZh ? `第 ${bestBench.rank}` : `#${bestBench.rank}`,
      label: formatBenchStatLabel(bestBench),
    })
  }
  if (maxRes && stats.length < 3) {
    stats.push({
      value: maxRes,
      label: isZh ? '最高清晰度' : 'max resolution',
    })
  }
  if (model.kind === 'audio' && Number.isInteger(refs.audio_ref) && refs.audio_ref > 0 && stats.length < 3) {
    stats.push({
      value: isZh ? `${refs.audio_ref} 段` : `${refs.audio_ref}`,
      label: isZh ? '最多参考音频' : 'reference audio',
    })
  } else if (multiRefSum > 0 && stats.length < 3) {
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

function renderCasePlaceholder(item, locale) {
  if (item.media !== 'placeholder') return ''
  const isZh = locale === 'zh-CN'
  return `<div class="mp-case-slot" role="note">
  <p class="mp-case-badge">${escapeText(isZh ? '占位' : 'Placeholder')}</p>
  <p class="mp-case-note">${escapeText(item.mediaNote)}</p>
  ${item.scenario ? `<p class="mp-case-scenario">${escapeText(item.scenario)}</p>` : ''}
</div>`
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

export function renderPromptsSection({ model, editorial, mdSections, locale, includeLegacyCasesAnchor, defaultIntentLabel }) {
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
          meta: defaultIntentLabel ?? '',
          prompt: codeBlock.text.trim(),
        }
      : null

  const bulletsHtml = bullets
    .map((b) => `<li><span class="mp-tip-lead">${b.lead}</span>${b.desc ? `<span class="mp-tip-desc">${b.desc}</span>` : ''}</li>`)
    .join('')

  const primaryCardHtml = primaryPrompt
    ? `${renderCasePlaceholder(cases[0] ?? {}, locale)}${renderPromptCardItem(primaryPrompt, `prompt-${model.slug}-1`, locale)}`
    : ''

  const extraCases = cases.slice(1)
  const moreHtml = extraCases.length > 0
    ? `<details class="mp-details-box">
  <summary>${escapeText(isZh ? `再看 ${extraCases.length} 条提示词` : `See ${extraCases.length} more prompt${extraCases.length === 1 ? '' : 's'}`)}</summary>
  <div class="mp-details-body mp-more-prompts">
    ${extraCases.map((c, idx) => `${renderCasePlaceholder(c, locale)}${renderPromptCardItem({ title: c.title, meta: c.settings, prompt: c.prompt.trim() }, `prompt-${model.slug}-${idx + 2}`, locale)}`).join('\n')}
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

export function renderPriceAndCautionsSection({ model, editorial, mdSections, locale, pricingMap }) {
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

export function renderProtocolSection(editorial, locale) {
  const dimensions = Array.isArray(editorial.dimensions) ? editorial.dimensions.filter((item) => typeof item === 'string' && item.trim()) : []
  const protocol = typeof editorial.protocol === 'string' ? editorial.protocol.trim() : ''
  if (!protocol && dimensions.length === 0) return ''
  const isZh = locale === 'zh-CN'
  const dims = dimensions.length
    ? `<ul class="mp-dim-list">${dimensions.map((item) => `<li>${escapeText(item)}</li>`).join('')}</ul>`
    : ''
  return `<section class="mp-sec" aria-labelledby="method" data-board="model.method">
  <div class="mp-sec-head"><h2 id="method">${isZh ? '怎么测' : 'How this page is measured'}</h2></div>
  ${protocol ? `<p class="mp-method-copy">${escapeText(protocol)}</p>` : ''}
  ${dims}
</section>`
}

export function renderFaqSectionV2(editorial, locale) {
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

export function renderDetailsDisclosureSection({ editorial, articleHtml, locale, copy, specRowsList, includeLegacyEvalAnchor }) {
  const isZh = locale === 'zh-CN'
  const specs = specRowsList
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

export function renderBottomBandAndSources({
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
