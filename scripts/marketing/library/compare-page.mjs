// 双语模型横向对比与选型中心页（/models/compare 与 /en/models/compare）。
// 规格与渠道全部实时读自 site-data.json（单一数据源），公开评测严格标注排行榜版本与日期，绝不跨榜混算。
import { contentByLocale } from '../content.mjs'
import { buildMetadata } from '../metadata.mjs'
import { escapeAttr, escapeText, localizedPath, otherLocale, renderDocument } from '../shell.mjs'
import { copyFor, renderBreadcrumbs, renderDownloadBand, renderLibraryHero } from './common.mjs'
import { libraryPaths, modelEditorial, publicModels } from './data.mjs'
import { libraryCss } from './styles.mjs'

const VIDEO_COMPARE_ROWS = [
  {
    slug: 'happywan',
    tier: { 'zh-CN': '45s 超长叙事 / 70 参考', en: '45 s single take / 70 refs' },
    benchmark: {
      'zh-CN': 'Higgsfield Video Arena #1（代号 Black Falcon，~1,173–1,199 Elo，2026-12）；截至 2026-12-10 暂无 AA-Video v2.1 官方榜分',
      en: 'Higgsfield Video Arena #1 (codename Black Falcon, ~1,173–1,199 Elo, Dec 2026); no official AA-Video v2.1 entry as of 2026-12-10',
    },
    tradeoff: {
      'zh-CN': '优势：最长 45 秒单次成片、50 图 + 10 视频 + 10 音频参考；注意：长镜头需分段写时间码防跳切，Nomi 内置通道暂不接续写编辑',
      en: 'Best for 30–45 s multi-beat stories and 70-asset IP worlds; needs beat timestamps to avoid jump cuts, edit/extend not wired in Nomi yet',
    },
  },
  {
    slug: 'wan-3-0',
    tier: { 'zh-CN': '旗舰 30s 音画同步', en: 'Flagship 30 s audio-video' },
    benchmark: {
      'zh-CN': 'AA-Video-T2V v2.1 并列 #1/#2（~1,171–1,173 Elo，2026-12-10 核）',
      en: 'AA-Video-T2V v2.1 #1/#2 (~1,171–1,173 Elo, checked 2026-12-10)',
    },
    tradeoff: {
      'zh-CN': '优势：2–30 秒稳健音画与 20 份全能参考；注意：最高 1080p / 30fps（无原生 4K），标准 1080p 排队较慢可先用 720p 或 Prime 档',
      en: 'Top-ranked 30 s audio-video with 20 omni refs; caps at 1080p / 30fps (no native 4K) and standard 1080p renders slower than Prime',
    },
  },
  {
    slug: 'minimax-h3',
    tier: { 'zh-CN': '2K 重绘 / 招牌文字', en: '2K redraw / crisp text' },
    benchmark: {
      'zh-CN': 'AA-Video-T2V v2.1 ~1,163 Elo（768p，2026-12）；Hugging Face 发布卡引述编辑 #1 / T2V #2 / I2V #3',
      en: 'AA-Video-T2V v2.1 ~1,163 Elo (768p, Dec 2026); HF launch card cites #1 Editing / #2 T2V / #3 I2V',
    },
    tradeoff: {
      'zh-CN': '优势：2K 上下文内重生成保留小字招牌与细腻纹理；注意：单次最长 15 秒，Nomi 中仅 APIMart 通道开启原生立体声',
      en: 'Sharp in-frame signage and 2K In-Context Regeneration; 15 s cap and native audio runs via APIMart in Nomi',
    },
  },
  {
    slug: 'seedance-2-5',
    tier: { 'zh-CN': '旗舰 4K / 50 全能参考', en: 'Flagship 4K / 50 omni refs' },
    benchmark: {
      'zh-CN': 'AA-Video-T2V v2.1 1,151 Elo · I2V 1,160 Elo（2026-12-10 核）；Higgsfield Arena #2（~1,142–1,143 Elo）',
      en: 'AA-Video-T2V v2.1 1,151 Elo · I2V 1,160 Elo (checked 2026-12-10); Higgsfield Arena #2 (~1,142–1,143 Elo)',
    },
    tradeoff: {
      'zh-CN': '优势：30 图 + 10 视频 + 10 音频参考与原生 4K，支持 480p 样片试拍；注意：首尾帧模式与全能参考互斥',
      en: '50-asset reference pool, native 4K, and 480p sample pre-vis; first/last frame and omni-ref cannot be combined',
    },
  },
  {
    slug: 'magi-2',
    tier: { 'zh-CN': '1080p 连续长镜头', en: '1080p continuous cinema' },
    benchmark: {
      'zh-CN': 'AA-Video-T2V v2.1 ~1,149–1,150 Elo · I2V ~1,162 Elo（2026-12-10 核）',
      en: 'AA-Video-T2V v2.1 ~1,149–1,150 Elo · I2V ~1,162 Elo (checked 2026-12-10)',
    },
    tradeoff: {
      'zh-CN': '优势：4–30 秒单遍 1080p 音画同出与首尾帧过渡极稳；注意：Nomi 内置通道当前只接文生与首尾帧（未接多参考），图生不收 21:9',
      en: 'Strong 4–30 s 1080p single-take and I2V motion; Nomi currently exposes T2V and first/last frame only (no 21:9 in I2V)',
    },
  },
  {
    slug: 'kling-3-0',
    tier: { 'zh-CN': '多镜头 / 原生 4K 锚点', en: 'Multi-cut / native 4K anchor' },
    benchmark: {
      'zh-CN': 'AA-Video v2.1 官方基准锚点模型（Kling 3.0 1080p Pro = 1,000 Elo，2026-12-10 核）',
      en: 'AA-Video v2.1 official anchor baseline (Kling 3.0 1080p Pro = 1,000 Elo, checked 2026-12-10)',
    },
    tradeoff: {
      'zh-CN': '优势：单次 3–15 秒内排多镜头切换并支持原生 4K 与多语种音画同步；注意：单次上限 15 秒，Nomi 参考图上限 2 张',
      en: 'Up to 6 scripted cuts, native 4K, and multilingual dialogue sync; 15 s ceiling and 2 image_ref slots in Nomi',
    },
  },
  {
    slug: 'veo-3-1',
    tier: { 'zh-CN': 'Ingredients 竖屏写实', en: 'Ingredients portrait realism' },
    benchmark: {
      'zh-CN': 'AA-Video-T2V v2.1 964 Elo（95% CI ~952–976，2026-12-10 核）',
      en: 'AA-Video-T2V v2.1 964 Elo (95% CI ~952–976, checked 2026-12-10)',
    },
    tradeoff: {
      'zh-CN': '优势：3 图 Ingredients 保持角色/产品一致、原生 9:16 与 48kHz 立体声；注意：单次最长 8 秒且需单动作单运镜',
      en: 'Natural skin lighting, 3-image Ingredients consistency, and native 9:16; 8 s single-clip ceiling and one-action rule',
    },
  },
]

const IMAGE_COMPARE_ROWS = [
  {
    slug: 'gpt-image-2-6-sunburst',
    tier: { 'zh-CN': '旗舰精修 / 复杂排版', en: 'Flagship precision & type' },
    strengths: { 'zh-CN': '15 档画幅 + 自适应；6 档质量（含 xhigh/max）与透明背景', en: '15 ratios + auto; 6 quality tiers (up to max) and alpha background' },
    benchmark: {
      'zh-CN': 'AA-Image-T2I v2.1 #1（1,266 Elo）· 改图 #2（1,211 Elo，2026-12 快照）',
      en: 'AA-Image-T2I v2.1 #1 (1,266 Elo) · Image Editing #2 (1,211 Elo, Dec 2026)',
    },
    tradeoff: {
      'zh-CN': '优势：文生图与密集文字排版精度榜首，16 图改图稳；注意：高档位推理更慢且成本明显高于 Nano Banana 系列',
      en: 'Top T2I fidelity, packaging text, and 16-ref edits; max quality is slower and higher-cost per image than Nano Banana',
    },
  },
  {
    slug: 'gpt-image-2-6-flare',
    tier: { 'zh-CN': '高速探索 / 批量试稿', en: 'Fast iteration & drafts' },
    strengths: { 'zh-CN': '同 2.6 架构 15 档画幅 + 透明底；官方推荐日常试稿默认档', en: 'Shared 2.6 ratios + transparent background; speed-first daily tier' },
    benchmark: {
      'zh-CN': 'AA-Image-T2I v2.1 #2（1,227 Elo）· 改图 #3（1,207 Elo，2026-12 快照）',
      en: 'AA-Image-T2I v2.1 #2 (1,227 Elo) · Image Editing #3 (1,207 Elo, Dec 2026)',
    },
    tradeoff: {
      'zh-CN': '优势：速度显著快于 Sunburst 且排名紧随其后；注意：复杂多段小字与精细终稿仍建议切回 Sunburst',
      en: 'Much faster draft loop while keeping top-3 Elo; switch to Sunburst for dense multi-line typography finals',
    },
  },
  {
    slug: 'nano-banana-3',
    tier: { 'zh-CN': '8K 放大 / 品牌色透明底', en: '8K upscale / exact brand HEX' },
    strengths: { 'zh-CN': '支持 1K–8K 直出、1:4 / 4:1 / 1:8 / 8:1 极端横幅比例与提示词透明底', en: '1K–8K output, ultra-wide 1:4 / 8:1 banners, prompt-driven alpha' },
    benchmark: {
      'zh-CN': 'AA-Image-T2I v2.1 #4（1,212 ± 14 Elo，95% CI 1,198–1,226，2026-12）',
      en: 'AA-Image-T2I v2.1 #4 (1,212 ± 14 Elo, 95% CI 1,198–1,226, Dec 2026)',
    },
    tradeoff: {
      'zh-CN': '优势：性价比极高且支持 8K、精确 HEX 与 14 图参考；注意：Nomi 内置通道暂未单独拆出图层/SVG 开关，提示词勿写 checkerboard',
      en: 'Cost-efficient #4 T2I with 8K upscale and 14 refs; Nomi exposes raster ratio/res only (avoid "checkerboard" in alpha prompts)',
    },
  },
  {
    slug: 'nano-banana-2',
    tier: { 'zh-CN': '多渠道快出 / 71 尺寸', en: 'Multi-vendor fast / 71 sizes' },
    strengths: { 'zh-CN': '71 种画幅与固定像素尺寸、14 张参考、4 家渠道高可用', en: '71 aspect ratios & pixel presets, 14 refs, 4 Nomi vendors' },
    benchmark: {
      'zh-CN': 'AA-Image-T2I v2.1 ~1,145 Elo（Nano Banana 2.1 升级档达 ~1,212 Elo，2026-12-10 核）',
      en: 'AA-Image-T2I v2.1 ~1,145 Elo (2.1 checkpoint reaches ~1,212 Elo, checked 2026-12-10)',
    },
    tradeoff: {
      'zh-CN': '优势：四家供应商随时切换不易拥堵，适合日常广告与信息图；注意：最高 4K，无 8K 放大能力',
      en: 'Reliable 4-vendor availability and 71 sizes for daily production; caps at 4K without Nano Banana 3’s 8K upscale',
    },
  },
  {
    slug: 'seedream-5-0-pro',
    tier: { 'zh-CN': '图层分离 / 东方审美', en: 'Layer split / editorial craft' },
    strengths: { 'zh-CN': '支持文生图、改图与图层分离，1K / 1.5K / 2K 多渠道接入', en: 'Text-to-image, editing, and layer separation up to 2K across 5 vendors' },
    benchmark: {
      'zh-CN': '2026-12 AA-Image v2.1 快照未单独列榜；以 Nomi 实测 10 图参考与图层分离能力为准',
      en: 'Not separately ranked in Dec 2026 AA-Image v2.1 snapshot; valued for 10-ref consistency and layer split',
    },
    tradeoff: {
      'zh-CN': '优势：5 家渠道覆盖广且支持图层分离；注意：最高 2K 分辨率，超高清印刷需配合放大或 Nano Banana 3',
      en: 'Wide 5-vendor support with layer separation; maxes at 2K so print finals need upscaling or Nano Banana 3',
    },
  },
  {
    slug: 'flux-2-pro',
    tier: { 'zh-CN': '电影写实光影', en: 'Photoreal cinema stills' },
    strengths: { 'zh-CN': '1K / 2K 真实摄影质感与 8 张参考图锁定', en: '1K / 2K photographic lighting and 8-image consistency' },
    benchmark: {
      'zh-CN': '2026-12 AA-Image v2.1 快照未引用同代分支；以 Kie.ai 官方实测档案为准',
      en: 'No matching branch in Dec 2026 AA-Image v2.1 snapshot; see official Kie.ai production specs',
    },
    tradeoff: {
      'zh-CN': '优势：人物皮肤与自然光学质感稳重，适合电影关键帧；注意：仅 Kie.ai 接入且最高 2K、长段英文外复杂文字较弱',
      en: 'Natural skin and camera realism for storyboard keyframes; Kie.ai only, 2K cap, and weaker on dense typography',
    },
  },
]

function maxRefText(model, locale, copy) {
  const refs = model.facts?.references ?? {}
  const parts = ['image_ref', 'video_ref', 'audio_ref']
    .filter((key) => key in refs && refs[key] != null)
    .map((key) => `${copy.slots[key]} ${refs[key]}`)
  if (parts.length) return parts.join(' · ')
  const frameParts = ['first_frame', 'last_frame'].filter((key) => key in refs).map((key) => copy.slots[key])
  return frameParts.length ? frameParts.join(' / ') : copy.model.spotlight.no
}

export function renderModelComparePage(locale, runtimeFacts, data, helpers) {
  const { modelName, apiVendors, resolutionsOf, durationValues } = helpers
  const content = contentByLocale[locale]
  const copy = copyFor(locale)
  const c = copy.compare
  const bySlug = new Map(data.models.map((item) => [item.slug, item]))
  const published = new Set(publicModels(data).map((item) => item.slug))
  const path = localizedPath(locale, libraryPaths.compare)
  const crumbs = [
    { name: copy.crumbHome, path: '/' },
    { name: copy.models.name, path: libraryPaths.models },
    { name: c.name, path: libraryPaths.compare },
  ]

  const modelLinkCell = (slug, tier) => {
    const model = bySlug.get(slug)
    const label = model ? modelName(model, locale) : slug
    const titleHtml = published.has(slug)
      ? `<a href="${escapeAttr(localizedPath(locale, libraryPaths.model(slug)))}">${escapeText(label)}</a>`
      : escapeText(label)
    return `<th scope="row">${titleHtml}<span class="compare-tier">${escapeText(tier[locale])}</span></th>`
  }

  const videoRowsHtml = VIDEO_COMPARE_ROWS.map((row) => {
    const model = bySlug.get(row.slug)
    if (!model) return ''
    const dur = durationValues(model.facts.durationSeconds, copy).at(-1) ?? copy.model.spotlight.no
    const res = resolutionsOf(model).at(-1) ?? (row.slug === 'magi-2' ? '1080p' : copy.model.spotlight.no)
    const refs = maxRefText(model, locale, copy)
    const audio = model.facts.audio ? copy.model.spotlight.yes : copy.model.spotlight.no
    const vendors = apiVendors(model, locale).map((v) => v.name).join(' · ')
    return `<tr>${modelLinkCell(row.slug, row.tier)}<td>${escapeText(dur)}</td><td>${escapeText(res)}</td><td>${escapeText(refs)}</td><td>${escapeText(audio)}</td><td>${escapeText(row.benchmark[locale])}</td><td>${escapeText(row.tradeoff[locale])}</td><td>${escapeText(vendors)}</td></tr>`
  }).filter(Boolean).join('\n')

  const imageRowsHtml = IMAGE_COMPARE_ROWS.map((row) => {
    const model = bySlug.get(row.slug)
    if (!model) return ''
    const res = resolutionsOf(model).at(-1) ?? copy.model.spotlight.no
    const refs = model.facts.references?.image_ref != null ? `${model.facts.references.image_ref}` : copy.model.spotlight.no
    const vendors = apiVendors(model, locale).map((v) => v.name).join(' · ')
    return `<tr>${modelLinkCell(row.slug, row.tier)}<td>${escapeText(res)}</td><td>${escapeText(refs)}</td><td>${escapeText(row.strengths[locale])}</td><td>${escapeText(row.benchmark[locale])}</td><td>${escapeText(row.tradeoff[locale])}</td><td>${escapeText(vendors)}</td></tr>`
  }).filter(Boolean).join('\n')

  const picksHtml = c.picks.map((pick) => {
    const href = published.has(pick.slug) ? localizedPath(locale, libraryPaths.model(pick.slug)) : localizedPath(locale, libraryPaths.models)
    return `<a class="compare-pick" href="${escapeAttr(href)}">
  <p class="compare-pick-tag">${escapeText(pick.tag)}</p>
  <h3>${escapeText(pick.title)}</h3>
  <p>${escapeText(pick.body)}</p>
  <span class="compare-pick-open">${escapeText(c.pickOpen)}</span>
</a>`
  }).join('\n')

  const faqHtml = c.faqs.map((item) => `<details class="faq-item">
  <summary>${escapeText(item.q)}</summary>
  <p>${escapeText(item.a)}</p>
</details>`).join('\n')

  const main = [
    renderLibraryHero({
      eyebrow: c.eyebrow,
      titleLead: c.titleLead,
      titleEmphasis: c.titleEmphasis,
      lede: c.lede,
      anchors: c.anchors,
      actions: [
        { label: c.ctaDownload, href: '#download-options', download: true, primary: true },
        { label: c.ctaAllModels, href: libraryPaths.models },
        { label: c.ctaPricing, href: '/pricing' },
      ],
      crumbs,
      locale,
    }),
    `<section class="block lib-section" id="picks" aria-labelledby="picks-title">
  <div class="wrap">
    <p class="spec-head">${escapeText(c.picksKicker)}</p>
    <h2 id="picks-title">${escapeText(c.picksTitle)}</h2>
    <p class="model-cta-note">${escapeText(c.ctaNote)}</p>
    <div class="compare-picks">${picksHtml}</div>
  </div>
</section>`,
    `<section class="block lib-section" id="video-matrix" aria-labelledby="video-matrix-title">
  <div class="wrap">
    <p class="spec-head">${escapeText(c.videoKicker)}</p>
    <h2 id="video-matrix-title">${escapeText(c.videoTitle)}</h2>
    <div class="compare-table-wrap">
      <table class="compare-matrix">
        <thead><tr>${c.videoCols.map((col) => `<th scope="col">${escapeText(col)}</th>`).join('')}</tr></thead>
        <tbody>${videoRowsHtml}</tbody>
      </table>
    </div>
    <p class="compare-note">${escapeText(c.videoNote)}</p>
  </div>
</section>`,
    `<section class="block lib-section" id="image-matrix" aria-labelledby="image-matrix-title">
  <div class="wrap">
    <p class="spec-head">${escapeText(c.imageKicker)}</p>
    <h2 id="image-matrix-title">${escapeText(c.imageTitle)}</h2>
    <div class="compare-table-wrap">
      <table class="compare-matrix">
        <thead><tr>${c.imageCols.map((col) => `<th scope="col">${escapeText(col)}</th>`).join('')}</tr></thead>
        <tbody>${imageRowsHtml}</tbody>
      </table>
    </div>
    <p class="compare-note">${escapeText(c.imageNote)}</p>
  </div>
</section>`,
    `<section class="block lib-section" id="compare-faq" aria-labelledby="compare-faq-title">
  <div class="wrap prose-wrap">
    <p class="spec-head">${escapeText(c.faqKicker)}</p>
    <h2 id="compare-faq-title">${escapeText(c.faqTitle)}</h2>
    <div class="compare-faq-list">${faqHtml}</div>
  </div>
</section>`,
    renderDownloadBand(locale),
  ].join('\n')

  const canonical = `${runtimeFacts.siteUrl}${path}`
  const comparedSlugs = [...VIDEO_COMPARE_ROWS, ...IMAGE_COMPARE_ROWS].map((row) => row.slug).filter((slug) => published.has(slug))
  const itemList = {
    '@type': 'ItemList',
    '@id': `${canonical}#compared-models`,
    numberOfItems: comparedSlugs.length,
    itemListElement: comparedSlugs.map((slug, index) => {
      const model = bySlug.get(slug)
      const label = model ? modelName(model, locale) : slug
      return {
        '@type': 'ListItem',
        position: index + 1,
        name: label,
        url: `${runtimeFacts.siteUrl}${localizedPath(locale, libraryPaths.model(slug))}`,
      }
    }),
  }
  const faqEntity = {
    '@type': 'FAQPage',
    '@id': `${canonical}#faq`,
    mainEntity: c.faqs.map((item) => ({
      '@type': 'Question',
      name: item.q,
      acceptedAnswer: { '@type': 'Answer', text: item.a },
    })),
  }
  const metadata = buildMetadata(locale, {
    path,
    htmlLang: content.htmlLang,
    ogLocale: content.ogLocale,
    pageType: 'CollectionPage',
    meta: { title: c.metaTitle, description: c.metaDescription, imageAlt: c.name },
    alternates: { 'zh-CN': libraryPaths.compare, en: localizedPath('en', libraryPaths.compare) },
    breadcrumbs: crumbs.map((crumb) => ({ name: crumb.name, path: localizedPath(locale, crumb.path) })),
    graph: [itemList, faqEntity],
  }, runtimeFacts)
  return renderDocument({ locale, pageKey: 'models', runtimeFacts, metadata, css: libraryCss(), main, alternateHref: localizedPath(otherLocale(locale), libraryPaths.compare) })
}
