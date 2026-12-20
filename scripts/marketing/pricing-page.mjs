// 价格透明 / 参考价页（/pricing 与 /en/pricing）：完整展示 §9 核实过的官方价对照、APIMart 公开参考价、
// 零订阅费用结构、点选参数预估规则与出处链接。所有金额仅通过 prices.mjs 的 [data-price-table] 渲染。
import { localizedRoutes } from './routes.mjs'
import { contentByLocale } from './content.mjs'
import { renderDownloadBand, renderLibraryHero } from './library/common.mjs'
import { libraryCss } from './library/styles.mjs'
import { buildMetadata } from './metadata.mjs'
import { PRICE_CHECKED, renderPriceTable, renderReferencePriceTable } from './prices.mjs'
import { escapeAttr, escapeText, externalAttrs, localizedPath, otherLocale, renderDocument } from './shell.mjs'

const SOURCES_VERIFIED = [
  { label: 'APIMart · 可灵 3.0 价格页', enLabel: 'APIMart · Kling 3.0 pricing', jaLabel: 'APIMart · Kling 3.0 料金', url: 'https://apimart.ai/zh/model/kling' },
  { label: 'Kling AI 官方视频定价文档', enLabel: 'Kling AI official video pricing', jaLabel: 'Kling AI 動画の公式料金', url: 'https://kling.ai/document-api/pricing/base/video' },
  { label: 'APIMart · Nano Banana Pro 价格页', enLabel: 'APIMart · Nano Banana Pro pricing', jaLabel: 'APIMart · Nano Banana Pro 料金', url: 'https://apimart.ai/zh/model/nano-banana-pro' },
  { label: 'Google AI Studio 官方定价', enLabel: 'Google AI Studio official pricing', jaLabel: 'Google AI Studio 公式料金', url: 'https://aistudio.google.com/docs/pricing' },
  { label: 'APIMart · GPT Image 2 价格页', enLabel: 'APIMart · GPT Image 2 pricing', jaLabel: 'APIMart · GPT Image 2 料金', url: 'https://apimart.ai/zh/model/gpt-image-2' },
  { label: 'OpenAI 官方 API 定价', enLabel: 'OpenAI official API pricing', jaLabel: 'OpenAI API公式料金', url: 'https://developers.openai.com/api/docs/pricing' },
]

const SOURCES_REF = [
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
  eyebrow: `价格透明 · 核对日期 ${PRICE_CHECKED}`,
  titleLead: '不收订阅费，',
  titleEmphasis: '生成费用直付你接的渠道。',
  lede: 'Nomi 是开源桌面工作台（AGPL-3.0），软件本身免费。调用云端模型时由你直接和 APIMart、Kie.ai、火山方舟、魔搭社区或任意中转站结算，也可以接本地 ComfyUI。',
  faqCta: '看 24 题常见问题',
  calcCard: {
    tag: '工具 · 整片预估',
    title: 'AI 视频成本计算器',
    body: '按片型、镜头数、重抽次数和所选模型，用本页同一套 APIMart 公开价估出整条片的预估花费。',
    cta: '打开成本计算器 →',
  },
  s1Kicker: '01 / 已对照厂商官方价',
  s1Title: '可灵 3.0 · Nano Banana Pro · GPT Image 2',
  s1Body: `下表仅保留我们于 ${PRICE_CHECKED} 核实过、APIMart 页面标价与厂商官网公开页一致的规格，方便直接对照单价与单位。`,
  s1Sources: '本表核对出处',
  s2Kicker: '02 / 更多旗舰模型参考价',
  s2Title: 'Seedance 2.0 · 2.5 · Veo 3.1 Fast · Seedream · Suno V6',
  s2Body: '以下模型因厂商未公布统一的按次或按秒公开 API 单价，或页面标价口径存在差异，遵循事实核查原则只列 APIMart 当日公开价，不附官方划线对比。',
  s2Models: [
    { label: '可灵 3.0 专题页', href: '/models/kling-3-0' },
    { label: 'Nano Banana Pro 专题页', href: '/models/gemini-image-3-pro' },
    { label: 'GPT Image 2 专题页', href: '/models/gpt-image-2' },
    { label: 'Seedance 2.0 专题页', href: '/models/seedance-2-0' },
    { label: 'Seedance 2.5 专题页', href: '/models/seedance-2-5' },
    { label: 'Veo 3.1 Fast 专题页', href: '/models/veo3-1-fast-official' },
    { label: 'Suno V6 专题页', href: '/models/suno-v6' },
  ],
  s3Kicker: '03 / 计费与预估规则',
  s3Title: '每一镜点生成前，先看清大概花多少',
  cards: [
    {
      tag: 'Nomi 软件自身',
      title: '零订阅 · 零抽成 · 不经手资金',
      body: '不用注册 Nomi 账号，没有月租或会员抽水。你的 API Key 加密存放在本机系统钥匙串中，请求直接发往你选择的模型服务商。',
    },
    {
      tag: '点前计费胶囊',
      title: '按 APIMart 公开价预估，以实际扣费为准',
      body: '在画布选中模型、清晰度与时长后，发送键旁的胶囊会提前给出本次约价；生成完成后按服务商返回的实际用量记账。',
    },
    {
      tag: '可选低成本与免费路线',
      title: '先跑样片或接魔搭免费额度、本地 ComfyUI',
      body: '支持先用低规格或样片模式试构图，确认后再出高清成片；有独立显卡可接入本地或云端 ComfyUI 工作流。',
    },
  ],
  shotAlt: 'Nomi 画布输入框内展示模型选择与预估用量提示',
  shotCaption: 'Nomi 画布真实截图：点击生成前显示按 APIMart 公开价估出的参考用量，以实际扣费为准。',
}

const english = {
  path: '/en/pricing',
  meta: {
    title: 'Transparent Pricing & Public Reference Rates | Nomi',
    description: `Nomi charges zero subscription and zero platform fee. Verified APIMart rates vs official vendor pricing (${PRICE_CHECKED}), pre-run estimates, and free local routes.`,
    imageAlt: 'Nomi transparent pricing reference',
  },
  eyebrow: `Transparent Pricing · Checked ${PRICE_CHECKED}`,
  titleLead: 'No subscription.',
  titleEmphasis: 'Pay the provider you choose directly.',
  lede: 'Nomi is open-source desktop software under AGPL-3.0. Connect your own APIMart, Kie.ai, Volcano Engine, ModelScope, OpenAI-compatible relay keys, or local ComfyUI with zero Nomi surcharge.',
  faqCta: 'Read 24 Q&As',
  calcCard: {
    tag: 'Tool · Project Estimate',
    title: 'AI Video Cost Calculator',
    body: 'Estimate a full project across shots, duration, retakes, video models, keyframes, and music using these same verified APIMart public rates.',
    cta: 'Open cost calculator →',
  },
  s1Kicker: '01 / Official Vendor Baseline Checked',
  s1Title: 'Kling 3.0 · Nano Banana Pro · GPT Image 2',
  s1Body: `Rows below include only specs where APIMart’s listed baseline matched the vendor’s official public pricing page on ${PRICE_CHECKED}.`,
  s1Sources: 'Verified sources',
  s2Kicker: '02 / Additional Flagship Reference Rates',
  s2Title: 'Seedance 2.0 · 2.5 · Veo 3.1 Fast · Seedream · Suno V6',
  s2Body: `For models whose makers do not publish matching public unit API rates, only APIMart’s public rate as of ${PRICE_CHECKED} is shown without an unverified strikethrough baseline.`,
  s2Models: [
    { label: 'Kling 3.0 guide', href: '/models/kling-3-0' },
    { label: 'Nano Banana Pro guide', href: '/models/gemini-image-3-pro' },
    { label: 'GPT Image 2 guide', href: '/models/gpt-image-2' },
    { label: 'Seedance 2.0 guide', href: '/models/seedance-2-0' },
    { label: 'Seedance 2.5 guide', href: '/models/seedance-2-5' },
    { label: 'Veo 3.1 Fast guide', href: '/models/veo3-1-fast-official' },
    { label: 'Suno V6 guide', href: '/models/suno-v6' },
  ],
  s3Kicker: '03 / How Cost Estimation Works',
  s3Title: 'See an estimate before every generation click',
  cards: [
    {
      tag: 'Nomi Software',
      title: 'Zero subscription · Zero platform fee · Direct billing',
      body: 'No Nomi account required and no platform surcharge. API keys stay encrypted in your local OS keychain and requests go straight to your configured provider.',
    },
    {
      tag: 'Pre-run Estimate Capsule',
      title: 'Estimated at public APIMart rates, billed by upstream',
      body: 'After selecting model, resolution, and duration on the canvas, the capsule previews an estimated cost before you click Generate; final ledger reflects upstream billing.',
    },
    {
      tag: 'Draft & Local Routes',
      title: 'Test drafts cheaply or run local ComfyUI',
      body: 'Use draft/sample modes to validate framing before full-res renders, or connect ModelScope free tiers and your own local/cloud ComfyUI workflow.',
    },
  ],
  shotAlt: 'Nomi canvas composer showing model selection and pre-run APIMart estimate tooltip',
  shotCaption: 'Actual Nomi UI: pre-run estimate tooltip displays APIMart public-rate estimation before generation.',
}

const japanese = {
  path: '/ja/pricing',
  meta: {
    title: 'Nomiの料金 | AI動画・画像生成の費用とモデル別の参考価格',
    description: `Nomiの月額料金と手数料は無料です。各社の公式料金とAPIMartの公開料金を比較し、生成前に費用を見積もる方法と無料で試す方法を紹介します（${PRICE_CHECKED}確認）。`,
    imageAlt: 'モデル別の生成料金と見積もり',
  },
  eyebrow: `料金表 · ${PRICE_CHECKED}確認`,
  titleLead: '月額料金は不要。', titleEmphasis: '生成料金は接続先へ。',
  lede: 'NomiはAGPL-3.0で公開している無料のデスクトップアプリです。APIMart、Kie.ai、Volcano Engine、ModelScope、OpenAI互換の中継サービスやローカルのComfyUIに接続できます。Nomiの手数料はかかりません。',
  faqCta: 'よくある質問を見る',
  calcCard: {
    tag: '制作費の見積もり', title: '作品全体でいくらかかる？',
    body: 'カット数、尺、撮り直しの回数、動画モデル、キーフレーム、音楽を指定すると、下の表と同じAPIMartの公開料金で概算できます。',
    cta: '費用を計算する（英語）→',
  },
  s1Kicker: '01 / 公式料金との比較', s1Title: english.s1Title,
  s1Body: `${PRICE_CHECKED}時点で、APIMartが比較用に掲載する料金と、モデル提供元の公式料金が同じ条件で一致したものを掲載しています。`,
  s1Sources: '料金の出典',
  s2Kicker: '02 / その他の主要モデルの参考料金', s2Title: english.s2Title,
  s2Body: `同じ条件で比較できる公式単価が公開されていないモデルは、${PRICE_CHECKED}時点のAPIMartの参考料金のみを掲載しています。`,
  s2Models: english.s2Models.map(({ label, href }) => ({ label: label.replace(/ guide$/, 'の解説（英語）'), href })),
  s3Kicker: '03 / 料金の仕組み', s3Title: '生成する前に費用を確認',
  cards: [
    { tag: 'アプリの利用料', title: '登録不要、支払いは接続先へ直接', body: 'Nomiのアカウントは不要です。APIキーはOSの機能で暗号化して保存し、生成のリクエストは接続先に直接送信します。' },
    { tag: 'カットごとの概算', title: 'モデルや尺を変えて比べる', body: 'キャンバスでモデル、解像度、尺を選ぶと、APIMartの公開料金に基づく概算が表示されます。実際の料金は接続先の請求額で確定します。' },
    { tag: '試し撮り', title: 'まずは低コストで構図を確認', body: '本番の前にサンプルモードで構図を試せます。ModelScopeの無料枠や、手元のComfyUIも使えます。' },
  ],
  shotAlt: 'モデル選択欄と生成前の概算料金', shotCaption: 'キャンバスに表示されるAPIMartの公開料金に基づく概算（英語版の画面）',
}

const byLocale = { 'zh-CN': zhCN, en: english, ja: japanese }

export function renderPricingPage(locale, runtimeFacts) {
  const content = contentByLocale[locale]
  const page = byLocale[locale]
  const crumbs = [
    { name: locale === 'ja' ? 'ホーム' : locale === 'zh-CN' ? '首页' : 'Home', path: '/' },
    { name: locale === 'ja' ? content.footer.pricing : locale === 'zh-CN' ? '价格透明' : 'Pricing', path: '/pricing' },
  ]
  const s1Links = SOURCES_VERIFIED.map((s) => `<li><a href="${escapeAttr(s.url)}" ${externalAttrs}>${escapeText(locale === 'ja' ? s.jaLabel : locale === 'zh-CN' ? s.label : s.enLabel)}</a></li>`).join('')
  const s2Links = SOURCES_REF.map((s) => `<li><a href="${escapeAttr(s.url)}" ${externalAttrs}>${escapeText(locale === 'ja' ? s.jaLabel : locale === 'zh-CN' ? s.label : s.enLabel)}</a></li>`).join('')
  const modelChips = page.s2Models.map((m) => `<a class="pricing-chip" href="${escapeAttr(localizedPath(locale, m.href))}">${escapeText(m.label)} →</a>`).join('')
  const cardsHtml = page.cards.map((card) => `<article class="pricing-card">
  <p class="pricing-card-tag">${escapeText(card.tag)}</p>
  <h3>${escapeText(card.title)}</h3>
  <p>${escapeText(card.body)}</p>
</article>`).join('')
  const shotSuffix = locale === 'zh-CN' ? 'zh' : 'en'
  const main = `${renderLibraryHero({
    eyebrow: page.eyebrow,
    titleLead: page.titleLead,
    titleEmphasis: page.titleEmphasis,
    lede: page.lede,
    actions: [
      { label: content.hero.download, href: '#download-options', download: true, primary: true },
      { label: page.faqCta, href: '/faq' },
    ],
    crumbs,
    locale,
  })}
<section class="pricing-calc-band">
  <div class="wrap">
    <div class="pricing-calc-card" data-board="pricing.calculator-link-card">
      <div>
        <p class="pricing-card-tag">${escapeText(page.calcCard.tag)}</p>
        <h2>${escapeText(page.calcCard.title)}</h2>
        <p>${escapeText(page.calcCard.body)}</p>
      </div>
      <a class="button primary small" href="${escapeAttr(localizedPath(locale, '/tools/ai-video-cost-calculator'))}">${escapeText(page.calcCard.cta)}</a>
    </div>
  </div>
</section>
<section class="block pricing-section">
  <div class="wrap">
    <p class="pricing-kicker">${escapeText(page.s1Kicker)}</p>
    <h2>${escapeText(page.s1Title)}</h2>
    <p class="pricing-lede">${escapeText(page.s1Body)}</p>
    <div class="pricing-box">${renderPriceTable(locale, { full: true })}</div>
    <details class="pricing-sources">
      <summary>${escapeText(page.s1Sources)} (${PRICE_CHECKED})</summary>
      <ul>${s1Links}</ul>
    </details>
  </div>
</section>
<section class="block pricing-section">
  <div class="wrap">
    <p class="pricing-kicker">${escapeText(page.s2Kicker)}</p>
    <h2>${escapeText(page.s2Title)}</h2>
    <p class="pricing-lede">${escapeText(page.s2Body)}</p>
    <div class="pricing-box">${renderReferencePriceTable(locale)}</div>
    <div class="pricing-chips">${modelChips}</div>
    <details class="pricing-sources">
      <summary>${escapeText(page.s1Sources)} (${PRICE_CHECKED})</summary>
      <ul>${s2Links}</ul>
    </details>
  </div>
</section>
<section class="block pricing-section">
  <div class="wrap">
    <p class="pricing-kicker">${escapeText(page.s3Kicker)}</p>
    <h2>${escapeText(page.s3Title)}</h2>
    <div class="pricing-cards">${cardsHtml}</div>
    <figure class="pricing-shot">
      <img src="${escapeAttr(`/assets/features-2026-12-07/canvas-sample-mode-${shotSuffix}.webp`)}" alt="${escapeAttr(page.shotAlt)}" width="1200" height="496" loading="lazy" decoding="async" />
      <figcaption>${escapeText(page.shotCaption)}</figcaption>
    </figure>
  </div>
</section>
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
    css: libraryCss() + pricingCss,
    main,
    alternateHref: byLocale[otherLocale(locale)].path,
  })
}

const pricingCss = `
.pricing-calc-band { padding-block: 16px 36px; }
.pricing-calc-card {
  display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 18px 28px;
  padding: 24px 28px; border-radius: 16px; background: var(--paper); border: 1px solid var(--line-strong);
}
.pricing-calc-card h2 { margin: 6px 0 0; font-size: clamp(22px, 2.4vw, 28px); line-height: 1.3; }
.pricing-calc-card p:last-child { margin: 8px 0 0; max-width: 48em; font-size: 15px; line-height: 1.65; color: var(--ink-2); }
.pricing-section { padding-block: 44px; border-top: 1px solid var(--line-soft); }
.pricing-kicker { margin: 0; font-family: var(--font-mono, var(--font-ui)); font-size: 12px; letter-spacing: 0.08em; text-transform: uppercase; color: var(--accent); }
.pricing-section h2 { margin-top: 8px; font-size: clamp(24px, 2.8vw, 34px); }
.pricing-lede { margin: 10px 0 0; max-width: 52em; color: var(--ink-2); font-size: 16px; line-height: 1.7; }
.pricing-box { margin-top: 24px; }
.pricing-box .price-scroll { overflow-x: auto; border: 1px solid var(--line); border-radius: 16px; background: var(--paper); }
.pricing-box table { width: 100%; border-collapse: collapse; text-align: left; }
.pricing-box th, .pricing-box td { padding: 18px 22px; border-bottom: 1px solid var(--line-soft); vertical-align: middle; font-size: 16px; }
.pricing-box tbody tr:last-child th, .pricing-box tbody tr:last-child td { border-bottom: 0; }
.pricing-box thead th { font-family: var(--font-mono, var(--font-ui)); font-size: 11px; letter-spacing: 0.08em; text-transform: uppercase; color: var(--ink-3); }
.pricing-box .price-official { color: var(--ink-3); white-space: nowrap; }
.pricing-box .price-apimart { color: var(--accent); font-weight: 600; white-space: nowrap; font-variant-numeric: tabular-nums; }
.pricing-box .price-unit { display: block; margin-top: 4px; font-size: 13px; color: var(--ink-3); font-weight: 400; }
.pricing-box .price-note { margin: 12px 0 0; font-family: var(--font-mono, var(--font-ui)); font-size: 12px; color: var(--ink-3); }
.pricing-sources { margin-top: 16px; background: var(--paper); border: 1px solid var(--line); border-radius: 12px; padding: 12px 16px; }
.pricing-sources summary { cursor: pointer; font-family: var(--font-mono, var(--font-ui)); font-size: 12px; color: var(--ink-2); }
.pricing-sources ul { margin: 10px 0 0; padding-left: 1.2em; display: grid; gap: 6px; font-size: 14px; }
.pricing-sources a { color: var(--accent); text-decoration: none; }
.pricing-sources a:hover { text-decoration: underline; }
.pricing-chips { margin-top: 18px; display: flex; flex-wrap: wrap; gap: 10px; }
.pricing-chip { display: inline-flex; align-items: center; padding: 7px 14px; border: 1px solid var(--line); border-radius: 999px; background: var(--paper); color: var(--ink-2); font-size: 13px; text-decoration: none; transition: border-color .16s ease, color .16s ease; }
.pricing-chip:hover { border-color: var(--accent); color: var(--ink); }
.pricing-cards { margin-top: 24px; display: grid; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); gap: 18px; }
.pricing-card { background: var(--paper); border: 1px solid var(--line); border-radius: 16px; padding: 24px; }
.pricing-card-tag { margin: 0; font-family: var(--font-mono, var(--font-ui)); font-size: 11px; letter-spacing: 0.08em; text-transform: uppercase; color: var(--accent); }
.pricing-card h3 { margin: 8px 0 0; font-size: 19px; line-height: 1.4; }
.pricing-card p:last-child { margin: 10px 0 0; font-size: 15px; line-height: 1.65; color: var(--ink-2); }
.pricing-shot { margin: 28px 0 0; border-radius: 16px; overflow: hidden; border: 1px solid var(--line); background: var(--paper); box-shadow: 0 24px 60px rgba(0, 0, 0, 0.5), 0 0 80px rgba(125, 180, 255, 0.08); }
.pricing-shot img { width: 100%; height: auto; display: block; }
.pricing-shot figcaption { padding: 12px 18px; font-family: var(--font-mono, var(--font-ui)); font-size: 12px; color: var(--ink-3); border-top: 1px solid var(--line-soft); }
`

export function pricingPages() {
  return [{ render: renderPricingPage, output: { 'zh-CN': 'marketing/pricing.html', en: 'marketing/en/pricing.html' } }]
}
