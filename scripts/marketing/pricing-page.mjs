// 价格页：先答「拍一条大概多少钱」，再给一张单价表。所有金额只由 prices.mjs 渲染，出处和核对日期收在表下。
import { localizedRoutes } from './routes.mjs'
import { contentByLocale } from './content.mjs'
import { filmShowcaseCss, renderFilmDisclosure, renderFilmShowcase } from './films.mjs'
import { renderDownloadBand, renderLibraryHero } from './library/common.mjs'
import { libraryCss } from './library/styles.mjs'
import { buildMetadata } from './metadata.mjs'
import { PRICE_CHECKED, renderAllPricesTable, renderPriceExamples } from './prices.mjs'
import { escapeAttr, escapeText, externalAttrs, localizedPath, otherLocale, renderDocument } from './shell.mjs'

const SOURCES = [
  { label: 'APIMart · 可灵 3.0 价格页', enLabel: 'APIMart · Kling 3.0 pricing', jaLabel: 'APIMart · Kling 3.0 料金', url: 'https://apimart.ai/zh/model/kling' },
  { label: 'Kling AI 官方视频定价文档', enLabel: 'Kling AI official video pricing', jaLabel: 'Kling AI 動画の公式料金', url: 'https://kling.ai/document-api/pricing/base/video' },
  { label: 'APIMart · Nano Banana Pro 价格页', enLabel: 'APIMart · Nano Banana Pro pricing', jaLabel: 'APIMart · Nano Banana Pro 料金', url: 'https://apimart.ai/zh/model/nano-banana-pro' },
  { label: 'Google AI Studio 官方定价', enLabel: 'Google AI Studio official pricing', jaLabel: 'Google AI Studio 公式料金', url: 'https://aistudio.google.com/docs/pricing' },
  { label: 'APIMart · GPT Image 2 价格页', enLabel: 'APIMart · GPT Image 2 pricing', jaLabel: 'APIMart · GPT Image 2 料金', url: 'https://apimart.ai/zh/model/gpt-image-2' },
  { label: 'OpenAI 官方 API 定价', enLabel: 'OpenAI official API pricing', jaLabel: 'OpenAI API公式料金', url: 'https://developers.openai.com/api/docs/pricing' },
  { label: 'APIMart · 价格汇总页', enLabel: 'APIMart · Pricing overview', jaLabel: 'APIMart · 料金一覧', url: 'https://apimart.ai/zh/pricing' },
  { label: 'APIMart · Seedance 2.0', enLabel: 'APIMart · Seedance 2.0', jaLabel: 'APIMart · Seedance 2.0', url: 'https://apimart.ai/zh/model/doubao-seedance-2-0' },
  { label: 'APIMart · Seedance 2.5', enLabel: 'APIMart · Seedance 2.5', jaLabel: 'APIMart · Seedance 2.5', url: 'https://apimart.ai/zh/model/doubao-seedance-2-5' },
  { label: 'APIMart · Veo 3.1', enLabel: 'APIMart · Veo 3.1', jaLabel: 'APIMart · Veo 3.1', url: 'https://apimart.ai/zh/model/veo-3-1' },
  { label: 'APIMart · Suno V6', enLabel: 'APIMart · Suno V6', jaLabel: 'APIMart · Suno V6', url: 'https://apimart.ai/zh/model/music-api' },
]

const zhCN = {
  path: '/pricing',
  meta: {
    title: '价格透明与参考价表：零订阅费与 APIMart 公开价对照｜Nomi',
    description: `Nomi 不收订阅费、不抽成、不卖点数。核对 APIMart 公开价与厂商官方价对照表（${PRICE_CHECKED}），查看每镜预估规则、免费路由与公开出处。`,
    imageAlt: 'Nomi 价格透明与参考价表',
  },
  crumbs: ['首页', '价格'],
  titleLead: '软件免费，',
  titleEmphasis: '生成费直接付给模型平台。',
  lede: '我们不加价，也不经手。APIMart、Kie、火山方舟、魔搭，或你电脑上的 ComfyUI，接哪家都行。',
  examplesTitle: '拍一条大概多少钱',
  calculator: '换模型、换镜头数，自己算',
  tableTitle: '模型单价，以 APIMart 为例',
  sources: '价格出处',
}

const english = {
  path: '/en/pricing',
  meta: {
    title: 'Transparent Pricing & Public Reference Rates | Nomi',
    description: `Nomi charges zero subscription and zero platform fee. Verified APIMart rates vs official vendor pricing (${PRICE_CHECKED}), pre-run estimates, and free local routes.`,
    imageAlt: 'Nomi transparent pricing reference',
  },
  crumbs: ['Home', 'Pricing'],
  titleLead: 'Nomi is free.',
  titleEmphasis: 'You pay model providers directly.',
  lede: 'No markup, and the money never passes through us. Connect APIMart, Kie, Volcano Engine, ModelScope, or ComfyUI on your own computer.',
  examplesTitle: 'What one video costs',
  calculator: 'Work out your own video',
  tableTitle: 'Model prices on APIMart',
  sources: 'Price sources',
}

const japanese = {
  path: '/ja/pricing',
  meta: {
    title: 'Nomiの料金 | AI動画・画像生成の費用とモデル別の参考価格',
    description: `Nomiの月額料金と手数料は無料です。各社の公式料金とAPIMartの公開料金を比較し、生成前に費用を見積もる方法と無料で試す方法を紹介します（${PRICE_CHECKED}確認）。`,
    imageAlt: 'モデル別の生成料金と見積もり',
  },
  crumbs: ['ホーム', '料金'],
  titleLead: 'アプリは無料。', titleEmphasis: '生成料金はモデルの提供元へ直接。',
  lede: '上乗せはなく、代金がNomiを通ることもありません。APIMart、Kie、Volcano Engine、ModelScope、自分のPCのComfyUIに接続できます。',
  examplesTitle: '1本作るといくら？',
  calculator: '自分の動画で計算する（英語）',
  tableTitle: 'モデル別の料金（APIMartの例）',
  sources: '料金の出典',
}

const byLocale = { 'zh-CN': zhCN, en: english, ja: japanese }

export function renderPricingPage(locale, runtimeFacts) {
  const content = contentByLocale[locale]
  const page = byLocale[locale]
  const crumbs = [{ name: page.crumbs[0], path: '/' }, { name: page.crumbs[1], path: '/pricing' }]
  const sourceLabel = (source) => (locale === 'ja' ? source.jaLabel : locale === 'zh-CN' ? source.label : source.enLabel)
  const sources = SOURCES.map((source) => `<li><a href="${escapeAttr(source.url)}" ${externalAttrs}>${escapeText(sourceLabel(source))}</a></li>`).join('')
  const main = `${renderLibraryHero({
    titleLead: page.titleLead,
    titleEmphasis: page.titleEmphasis,
    lede: page.lede,
    actions: [{ label: content.hero.download, href: '#download-options', download: true, primary: true }],
    crumbs,
    locale,
  })}
<section class="pricing-section">
  <div class="wrap">
    <h2>${escapeText(page.examplesTitle)}</h2>
    ${renderPriceExamples(locale)}
    <a class="pricing-more" data-board="pricing.calculator-link" href="${escapeAttr(localizedPath(locale, '/tools/ai-video-cost-calculator'))}">${escapeText(page.calculator)} →</a>
  </div>
</section>
${renderFilmShowcase({ filmKey: 'ember', locale, id: 'look-test' })}
<section class="pricing-section">
  <div class="wrap">
    <h2>${escapeText(page.tableTitle)}</h2>
    ${renderAllPricesTable(locale, (slug) => localizedPath(locale, `/models/${slug}`))}
    <details class="pricing-sources">
      <summary>${escapeText(page.sources)} · ${PRICE_CHECKED}</summary>
      <ul>${sources}</ul>
    </details>
  </div>
</section>
${renderFilmDisclosure(locale, { hasSyntheticVoice: false, includeEarthCredits: false })}
${renderDownloadBand(locale)}`
  const metadata = buildMetadata(locale, {
    path: page.path,
    htmlLang: content.htmlLang,
    ogLocale: content.ogLocale,
    meta: page.meta,
    alternates: localizedRoutes(page.path),
    breadcrumbs: crumbs.map((c) => ({ name: c.name, path: localizedPath(locale, c.path) })),
  }, runtimeFacts)
  return renderDocument({
    locale,
    pageKey: 'pricing',
    runtimeFacts,
    metadata,
    css: libraryCss() + filmShowcaseCss + pricingCss,
    main,
    alternateHref: byLocale[otherLocale(locale)].path,
  })
}

const pricingCss = `
.lib-hero .lede { max-width: none; word-break: keep-all; overflow-wrap: anywhere; }
.pricing-section { padding-block: 40px 56px; }
.pricing-section h2 { margin: 0 0 24px; font-size: clamp(26px, 2.8vw, 36px); }
.price-examples ul { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); border-block: 1px solid var(--line); }
.price-examples li { display: grid; gap: 10px; padding: 28px 24px; }
.price-examples li + li { border-left: 1px solid var(--line); }
.price-examples li:first-child { padding-left: 0; }
.price-example-name { font-size: 17px; color: var(--ink); }
.price-examples strong { font-weight: 500; font-size: clamp(40px, 5vw, 64px); line-height: 1; letter-spacing: -0.02em; font-variant-numeric: tabular-nums; }
.price-example-shots, .price-examples p { font-size: 15px; color: var(--ink-3); }
.price-examples p { margin: 16px 0 0; }
.pricing-more { display: inline-block; margin-top: 20px; font-size: 16px; color: var(--accent); text-decoration: none; }
.pricing-more:hover { text-decoration: underline; }
.pricing-section .price-table table { width: 100%; border-collapse: collapse; table-layout: fixed; font-size: 16px; text-align: left; }
.pricing-section .price-table th, .pricing-section .price-table td { padding: 14px 0; vertical-align: baseline; font-weight: 400; border-top: 1px solid var(--line-soft); }
.pricing-section .price-table thead th { border-top: 0; padding-top: 0; font-size: 14px; color: var(--ink-3); }
.pricing-section .price-table thead th:first-child { width: 50%; }
.pricing-section .price-table tbody th a { color: var(--ink); text-decoration: none; }
.pricing-section .price-table tbody th a:hover { color: var(--accent); }
.pricing-section .price-table .price-group th { padding-top: 36px; font-size: 18px; font-weight: 500; color: var(--ink); border-top-color: var(--line); }
.price-official { color: var(--ink-3); font-variant-numeric: tabular-nums; }
.price-apimart { font-variant-numeric: tabular-nums; }
.price-apimart .price-unit { margin-left: 8px; font-size: 14px; color: var(--ink-3); }
.pricing-sources { margin-top: 16px; font-size: 14px; color: var(--ink-3); }
.pricing-sources summary { cursor: pointer; }
.pricing-sources ul { margin: 12px 0 0; padding-left: 1.2em; display: grid; gap: 6px; }
.pricing-sources a { color: var(--ink-2); }
@media (max-width: 640px) {
  .lib-title em { display: block; }
  .price-examples ul { grid-template-columns: 1fr; }
  .price-examples li, .price-examples li:first-child { grid-template-columns: 1fr auto; align-items: baseline; padding: 18px 0; }
  .price-examples li + li { border-left: 0; border-top: 1px solid var(--line); }
  .price-examples strong { font-size: 34px; grid-row: span 2; }
  .price-example-name { grid-column: 1; }
  .price-example-shots { grid-column: 1; grid-row: 2; }
  .price-examples strong { grid-column: 2; grid-row: 1 / span 2; }
  .pricing-section .price-table table { font-size: 15px; }
  .pricing-section .price-table th, .pricing-section .price-table td { padding-right: 10px; }
  .pricing-section .price-table thead th:first-child { width: 48%; }
  .pricing-section .price-table thead th:nth-child(2) { width: 20%; }
  .price-apimart .price-unit { display: block; margin: 2px 0 0; }
  /* 日文「100万トークンあたり」放不下时只在零宽断点处换行，不把「トークン」拆开 */
  :lang(ja) .price-apimart .price-unit { word-break: keep-all; }
}
`

export function pricingPages() {
  return [{ render: renderPricingPage, output: { 'zh-CN': 'marketing/pricing.html', en: 'marketing/en/pricing.html' } }]
}
