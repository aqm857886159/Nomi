// 算账页（/tools/ai-video-cost-calculator）：第一屏就能算（cost-calculator.mjs），下面是每个模型的单价、省钱的做法、一条真片子和算式。
// 这里不写任何金额，都从 prices.mjs 现算。
import { contentByLocale, homeShot } from './content.mjs'
import { calculatorClientJs, costCalculatorCss, renderPriceCalculator } from './cost-calculator.mjs'
import { renderBreadcrumbs, renderDownloadBand } from './library/common.mjs'
import { phonebarJs } from './library/phonebar.mjs'
import { libraryCss } from './library/styles.mjs'
import { buildMetadata } from './metadata.mjs'
import { escapeAttr, escapeText, localizedPath, otherLocale, renderDocument, titleTurns } from './shell.mjs'
import { renderModelCostTable } from './snapshot-cost-breakdown.mjs'

const zhCN = {
  path: '/tools/ai-video-cost-calculator',
  meta: {
    title: '一条 30 秒 AI 广告片要花多少钱？按镜数清晰度算清楚｜Nomi',
    description: '接单拍一条 30 秒 AI 广告片，按 6 镜 × 5 秒写出低清试拍、高清出片与重做次数的完整算式，附在线成本计算器与真实实测片消耗参考。',
    imageAlt: '30 秒 AI 广告片成本拆解与在线计算器',
  },
  crumbHome: '首页',
  crumbSelf: '成本计算器',
  title: '一条 30 秒的 AI 广告片要花多少钱？',
  lede: '选好片长、版数和模型，总价马上出来。',
  draft: {
    title: '低清试，定了再出高清',
    steps: [
      '先出图，画面定了再让它动。',
      '用低清试动作。发送前，按钮旁就写着这一镜约多少积分。',
      '动作对了出高清，不满意的只重跑那一镜。',
    ],
    body: 'Seedance 2.5 的样片模式能照着样片直接出高清；别的模型换清晰度重跑，画面会有些变化。',
    shot: { ...homeShot('calculator-estimate', 'zh-CN'), alt: '首尾帧放好、写好提示词，发送键旁写着这一镜约 7.1 积分' },
  },
  film: {
    title: '这一镜，跑了 8 次',
    body: '远景里要四只小鸟落位不乱，MiniMax H3 跑了 8 次，用的是第 7 条。主体多、动作难的镜头，报价时多留几次。',
    shot: { src: '/assets/video/watch/sound-bridge-zh.jpg', alt: '雪夜车站四只小鸟短片画面', width: 864, height: 1080 },
    link: { label: '看这条 22 秒的片子怎么做的', path: '/watch/sound-bridge' },
  },
  howTitle: '怎么算的',
  how: [
    '视频 = 镜头数 × 每镜几秒 × 每镜几次 × 每秒单价',
    '首帧图 = 镜头数 × 每镜 2 张 × 每张单价',
    '多做几版：整条都换，每版的镜头全部重做；只换开头，每多一版多做 1 镜',
  ],
  nextTitle: '接着看',
  next: [
    { label: '从一句话做到交片，一共八步', path: '/docs/start/first-project' },
    { label: '客户说「这一镜不行」，怎么只改那一镜', path: '/docs/guides/redo-one-shot' },
    { label: '产品和人物每一镜都一样，少返工', path: '/docs/guides/consistent-product-character' },
  ],
}

const english = {
  path: '/en/tools/ai-video-cost-calculator',
  meta: {
    title: 'How Much Does a 30-Second AI Ad Cost? Full Formula & Calculator | Nomi',
    description: 'Calculate a 30-second AI UGC or product ad by shot count, clip length, resolution, and retakes using verified APIMart snapshot rates plus a live calculator.',
    imageAlt: '30-second AI ad cost breakdown and live calculator',
  },
  crumbHome: 'Home',
  crumbSelf: 'Cost calculator',
  title: 'How much does a 30-second AI ad actually cost?',
  lede: 'Pick a length, the number of versions, and your models. The total updates as you go.',
  draft: {
    title: 'Test in low-res, then render the keeper',
    steps: [
      'Start with stills. Animate once the picture is right.',
      'Test the motion in low-res. The estimate sits next to Send before you spend anything.',
      'Render in high-res when the motion works, and redo only the shots that miss.',
    ],
    body: 'A re-render at another resolution won’t match frame for frame. Draft mode in Seedance 2.5 can take a draft straight to HD.',
    shot: { ...homeShot('calculator-estimate', 'en'), alt: 'First and last frames in place, prompt written, and about 7.1 credits shown next to Send' },
  },
  film: {
    title: 'This one shot took 8 tries',
    body: 'Four small birds had to land in order in a wide shot. MiniMax H3 ran 8 times and we kept number 7. Quote extra takes for busy shots and tricky motion.',
    shot: { src: '/assets/video/watch/sound-bridge-en.jpg', alt: 'Snow station short film frame with four pale blue chicks flying toward a bench', width: 864, height: 1080 },
    link: { label: 'See how this 22s film was made', path: '/watch/sound-bridge' },
  },
  howTitle: 'How it adds up',
  how: [
    'Video = shots × seconds per shot × takes per shot × rate per second',
    'First frames = shots × 2 images × rate per image',
    'More versions: “The whole film” redoes every shot for each version; “Only the opening shot” adds one shot per extra version',
  ],
  nextTitle: 'Read next',
  next: [
    { label: 'From one sentence to a finished ad in eight steps', path: '/docs/start/first-project' },
    { label: 'Client rejected one shot? Redo only that one', path: '/docs/guides/redo-one-shot' },
    { label: 'Keep the product and people the same in every shot', path: '/docs/guides/consistent-product-character' },
  ],
}

const byLocale = { 'zh-CN': zhCN, en: english }

const shotFigure = (shot, className = '') => `<figure class="shot${className}"><img src="${escapeAttr(shot.src)}" alt="${escapeAttr(shot.alt)}" width="${shot.width}" height="${shot.height}" loading="lazy" decoding="async" /></figure>`

export function renderCalculatorPage(locale, runtimeFacts) {
  const content = contentByLocale[locale]
  const page = byLocale[locale]
  if (!page) throw new Error(`Unknown calculator locale: ${locale}`)
  const crumbs = [
    { name: page.crumbHome, path: '/' },
    { name: page.crumbSelf, path: '/tools/ai-video-cost-calculator' },
  ]
  const link = (item) => `<a class="text-link" href="${escapeAttr(localizedPath(locale, item.path))}">${escapeText(item.label)} →</a>`
  const main = `<section class="page-hero">
  <div class="wrap">
    ${renderBreadcrumbs(crumbs, locale)}
    <h1 data-board="calculator.hero">${escapeText(page.title)}</h1>
    <p class="lede">${escapeText(page.lede)}</p>
    ${renderPriceCalculator(locale)}
  </div>
</section>
${renderModelCostTable(locale, { pricingHref: localizedPath(locale, '/pricing') })}
<section class="block" aria-labelledby="draft-title">
  <div class="wrap pair">
    <div>
      <h2 id="draft-title">${titleTurns(page.draft.title)}</h2>
      <ol class="bullets">${page.draft.steps.map((step) => `<li>${escapeText(step)}</li>`).join('')}</ol>
      <p class="body">${escapeText(page.draft.body)}</p>
    </div>
    ${shotFigure(page.draft.shot)}
  </div>
</section>
<section class="block" aria-labelledby="film-title">
  <div class="wrap pair flip">
    <div>
      <h2 id="film-title">${titleTurns(page.film.title)}</h2>
      <p class="body">${escapeText(page.film.body)}</p>
      <div class="actions">${link(page.film.link)}</div>
    </div>
    ${shotFigure(page.film.shot, ' calc-film')}
  </div>
</section>
<section class="block" data-board="calculator.explain">
  <div class="wrap cols">
    <div class="stack">
      <h2>${escapeText(page.howTitle)}</h2>
      <ul class="bullets">${page.how.map((item) => `<li>${escapeText(item)}</li>`).join('')}</ul>
    </div>
    <div class="stack">
      <h2>${escapeText(page.nextTitle)}</h2>
      <ul class="bullets">${page.next.map((item) => `<li>${link(item)}</li>`).join('')}</ul>
    </div>
  </div>
</section>
${renderDownloadBand(locale)}`
  const metadata = buildMetadata(locale, {
    path: page.path,
    htmlLang: content.htmlLang,
    ogLocale: content.ogLocale,
    meta: page.meta,
    alternates: { 'zh-CN': zhCN.path, en: english.path },
    breadcrumbs: crumbs.map((c) => ({ name: c.name, path: localizedPath(locale, c.path) })),
  }, runtimeFacts)
  return renderDocument({
    locale,
    pageKey: 'calculator',
    runtimeFacts,
    metadata,
    css: libraryCss() + costCalculatorCss + calculatorPageCss,
    main,
    alternateHref: byLocale[otherLocale(locale)].path,
    extraScripts: [calculatorClientJs(locale), phonebarJs()],
  })
}

const calculatorPageCss = `
.calc-film { width: fit-content; }
.calc-film img { width: auto; max-height: calc(var(--rail-toc) * 2); }
`

export function calculatorPages() {
  return [{
    render: renderCalculatorPage,
    output: {
      'zh-CN': 'marketing/tools/ai-video-cost-calculator.html',
      en: 'marketing/en/tools/ai-video-cost-calculator.html',
    },
  }]
}
