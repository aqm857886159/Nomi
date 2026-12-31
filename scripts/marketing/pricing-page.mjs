// 价格页：软件免费，模型的单价一张表。只写单价，不替人把一条片子加成总价。金额只由 prices.mjs 渲染，出处和核对日期写在表下。
import { localizedRoutes } from './routes.mjs'
import { contentByLocale } from './content.mjs'
import { filmShowcaseCss, renderFilmDisclosure, renderFilmShowcase } from './films.mjs'
import { renderDownloadBand, renderLibraryHero } from './library/common.mjs'
import { libraryCss } from './library/styles.mjs'
import { buildMetadata } from './metadata.mjs'
import { priceCss } from './styles.mjs'
import { ALL_PRICING_ROWS, PRICE_CHECKED, priceCheckedLine, renderAllPricesTable } from './prices.mjs'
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
    description: `Nomi 不收订阅费、不抽成、不卖点数。APIMart 公开价（${PRICE_CHECKED} 核对）与厂商官方价逐行对照；能估价的模型，点生成之前按钮上写着大约花多少。`,
    imageAlt: 'Nomi 价格透明与参考价表',
  },
  crumbs: ['首页', '价格'],
  titleLead: '软件免费，',
  titleEmphasis: '生成费直接付给模型平台',
  lede: '我们不加价，也不经手。APIMart、Kie、火山方舟、魔搭，或你电脑上的 ComfyUI，接哪家都行。',
  tableTitle: '模型单价，以 APIMart 为例',
  tableIntro: '一条片子花多少，看你选的模型、清晰度和重做几次。能估价的模型，点生成之前按钮上就写着这次大约花多少。',
  sources: '价格出处',
}

const english = {
  path: '/en/pricing',
  meta: {
    title: 'Transparent Pricing & Public Reference Rates | Nomi',
    description: `Nomi charges zero subscription and zero platform fee. APIMart rates checked ${PRICE_CHECKED} vs official vendor pricing. When a run can be estimated, the Generate button shows roughly what it costs.`,
    imageAlt: 'Nomi transparent pricing reference',
  },
  crumbs: ['Home', 'Pricing'],
  titleLead: 'Nomi is free,',
  titleEmphasis: 'and you pay model providers directly',
  lede: 'No markup, and the money never passes through us. Connect APIMart, Kie, Volcano Engine, ModelScope, or ComfyUI on your own computer.',
  tableTitle: 'Model prices on APIMart',
  tableIntro: 'What a film costs depends on the models you pick, the resolution and how many times you redo a shot. When a run can be estimated, the Generate button shows roughly what it costs before you click.',
  sources: 'Price sources',
}

const japanese = {
  path: '/ja/pricing',
  meta: {
    title: 'Nomiの料金 | AI動画・画像生成の費用とモデル別の参考価格',
    description: `Nomiの月額料金と手数料は無料です。各社の公式料金とAPIMartの公開料金を比較し、生成前に費用を見積もる方法と無料で試す方法を紹介します（APIMartは${PRICE_CHECKED}確認）。`,
    imageAlt: 'モデル別の生成料金と見積もり',
  },
  crumbs: ['ホーム', '料金'],
  titleLead: 'アプリは無料、', titleEmphasis: '生成料金はモデルの提供元へ直接',
  lede: '上乗せはなく、代金がNomiを通ることもありません。APIMart、Kie、Volcano Engine、ModelScope、自分のPCのComfyUIに接続できます。',
  tableTitle: 'モデル別の料金（APIMartの例）',
  tableIntro: '1本の費用は、選ぶモデル、解像度、撮り直す回数で変わります。見積もれるモデルなら、押す前に生成ボタンに今回の費用の目安が表示されます。',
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
<section class="block">
  <div class="wrap">
    <h2>${escapeText(page.tableTitle)}</h2>
    <p class="section-intro">${escapeText(page.tableIntro)}</p>
    ${renderAllPricesTable(locale, (slug) => localizedPath(locale, `/models/${slug}`))}
    <details class="attribution">
      <summary>${escapeText(page.sources)} · ${escapeText(priceCheckedLine(ALL_PRICING_ROWS, locale))}</summary>
      <ul class="bullets">${sources}</ul>
    </details>
  </div>
</section>
${renderFilmShowcase({ filmKey: 'ember', locale, id: 'look-test' })}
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
    css: libraryCss() + filmShowcaseCss + priceCss,
    main,
    alternateHref: byLocale[otherLocale(locale)].path,
  })
}

export function pricingPages() {
  return [{ render: renderPricingPage, output: { 'zh-CN': 'marketing/pricing.html', en: 'marketing/en/pricing.html' } }]
}
