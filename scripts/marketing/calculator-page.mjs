// AI 视频成本计算器与 30 秒 AI 广告片预算拆解页（/tools/ai-video-cost-calculator 与 /en/tools/ai-video-cost-calculator）。
// 所有价格、预设与默认算术结果只来自 scripts/marketing/prices.mjs（renderPriceCalculator + renderAdCostBreakdown）；
// 本文件不写任何价格数字。无 JS 时直接输出默认预设与 30 秒广告片快照算例，开 JS 后计算器原地响应交互。
import { contentByLocale } from './content.mjs'
import { renderBreadcrumbs } from './library/common.mjs'
import { libraryCss } from './library/styles.mjs'
import { buildMetadata } from './metadata.mjs'
import {
  CALCULATOR_CHECKED,
  calculatorClientData,
  formatCalculatorDuration,
  renderAdCostBreakdown,
  renderPriceCalculator,
} from './prices.mjs'
import { escapeAttr, escapeText, localizedPath, otherLocale, renderDocument } from './shell.mjs'

const zhCN = {
  path: '/tools/ai-video-cost-calculator',
  meta: {
    title: '一条 30 秒 AI 广告片要花多少钱？按镜数清晰度算清楚｜Nomi',
    description: '接单拍一条 30 秒 AI 广告片，按 6 镜 × 5 秒写出低清试拍、高清出片与重做次数的完整算式，附在线成本计算器与真实实测片消耗参考。',
    imageAlt: '30 秒 AI 广告片成本拆解与在线计算器',
  },
  crumbHome: '首页',
  crumbSelf: '30 秒 AI 广告片成本与计算器',
  title: '一条 30 秒的 AI 广告片要花多少钱？',
  lede: '按 6 镜 × 每镜 5 秒算，真正把预算拉开差距的不是软件，而是清晰度和重做次数。先用低清试动作、定稿后再出高清正片，视频开销能压到全程直出高清的一半以下。',
  workflowTitle: '点生成前怎么把花费控在预算内？',
  workflowSteps: [
    '先在脚本和关键帧阶段定画面，不要一上来直接用高清视频模型试构图。',
    '在画布输入框里先选 480p 或 Seedance 2.5（样片模式）试动作；发送键旁会按 APIMart 公开价提前显示这一镜约多少积分，超过预算先调时长或清晰度。',
    '动作和节奏通过后，普通模型再切到 720p 或 1080p 重跑成片，Seedance 2.5（样片模式）可直接点「出高清」照着样片升 1080p，不满意的只重跑那一镜。',
  ],
  workflowShot: {
    src: '/assets/ad-guides-2026-12-29/05-canvas-refs-and-cost-zh.webp',
    alt: 'Nomi 画布上参考图和首尾帧接好后，发送键旁显示这一镜约多少积分',
    width: 1280,
    height: 800,
    label: '画布发任务前，发送键旁会先显示这一镜约多少积分，确认后再点发送。',
  },
  caseTitle: '我们自己做过的一条实测片：为什么重做预算不能按 1 次算',
  caseBody: '我们做过一条 22.25 秒的雪夜车站短片，最后成片只用了 2 镜（1 条远景接 1 条已有近景）。就为了远景里四只小鸟落位不乱，那一轮 MiniMax H3 跑了 8 次有效生成才挑出第 7 条，而且第 56 帧还是多飞进来一只鸟，最后在第 53 帧切走并用落地声接上。',
  caseNote: '这条片子说明两件事：普通过场镜按 2 次算够用，但多主体或主角近景要预留 3 次以上的重做额度，否则客户一挑毛病就会倒贴。',
  caseShot: {
    src: '/assets/video/watch/sound-bridge-zh.jpg',
    alt: '雪夜车站四只小鸟短片画面',
    width: 864,
    height: 1080,
    linkLabel: '看这条 22 秒短片的完整复盘 →',
    linkPath: '/watch/sound-bridge',
  },
  calcHeading: '换你自己的镜数和模型算一遍',
  calcIntro: '把你这一单的镜头数、每镜秒数和重抽次数填进去，直接看预估总额。',
  howTitle: '计算器里的算式',
  howItems: [
    { head: '视频', body: '镜头数 × 每镜秒数 × 平均生成几次 × 每秒单价' },
    { head: '关键帧', body: '镜头数 × 平均生成几次 × 每张单价' },
    { head: '配乐与配音', body: '按所选音频模型单独计算，不摊进每镜单价' },
  ],
  sourceTitle: '价格从哪来',
  sourceBody: `本页 30 秒拆解表与计算器均按 APIMart ${CALCULATOR_CHECKED} 的公开价算，实际以扣费为准。更多模型与厂商官方价对照可以看价格页。`,
  sourceLink: '看价格页与出处 →',
  nextTitle: '预算算清了，下一步看什么',
  nextLinks: [
    { label: '按八步把这条 AI 广告片从一句话做到交片', path: '/docs/start/first-project' },
    { label: '客户只说「这一镜不行」，怎么只改那一镜不白花预算', path: '/docs/guides/redo-one-shot' },
    { label: '怎么让产品和人物每一镜都一样，少走返工', path: '/docs/guides/consistent-product-character' },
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
  crumbSelf: '30s AI Ad Cost & Calculator',
  title: 'How much does a 30-second AI ad actually cost?',
  lede: 'For a 6-shot × 5-second ad, resolution and retake count drive almost the entire bill. Testing motion at 480p first and rendering winners once at 1080p cuts video spend by more than half.',
  workflowTitle: 'How do you keep a client shoot under budget?',
  workflowSteps: [
    'Lock the script and keyframes first instead of burning video renders to test framing.',
    'Run motion drafts at 480p or in Seedance 2.5 (Draft mode); check the live credit estimate next to the send button before submitting each clip.',
    'Once timing and camera motion are approved, re-run standard models at 720p or 1080p — or click Make HD on a Seedance 2.5 draft — and only re-roll shots that miss.',
  ],
  workflowShot: {
    src: '/assets/ad-guides-2026-12-29/05-canvas-refs-and-cost-en.webp',
    alt: 'Nomi canvas showing reference and start/end frames wired to a shot with the pre-run credit estimate next to Send',
    width: 1280,
    height: 800,
    label: 'The canvas shows the estimated credits next to the send button before you submit a shot.',
  },
  caseTitle: 'A real short we built: why 1-take budgets fail in practice',
  caseBody: 'In our 22.25-second snow-station short, the final edit uses just 2 shots (one wide shot cut into an existing close-up). Getting the wide shot clean took 8 completed MiniMax H3 takes before we picked take 7 — and an extra bird still entered at frame 56, so we cut away at frame 53 and landed the fourth thump over the close-up.',
  caseNote: 'That single shot is why freelance quotes need a 2× baseline retake buffer and 3× on hero product or multi-subject clips.',
  caseShot: {
    src: '/assets/video/watch/sound-bridge-en.jpg',
    alt: 'Snow station short film frame with four pale blue chicks flying toward a bench',
    width: 864,
    height: 1080,
    linkLabel: 'Watch the 22s edit breakdown →',
    linkPath: '/watch/sound-bridge',
  },
  calcHeading: 'Run the numbers for your own brief',
  calcIntro: 'Adjust shot count, clip length, retakes, and models below to estimate your next client job.',
  howTitle: 'Formulas used in the calculator',
  howItems: [
    { head: 'Video', body: 'shots × seconds per shot × average takes × unit rate per second' },
    { head: 'Keyframes', body: 'shots × average takes × unit rate per image' },
    { head: 'Music & VO', body: 'billed separately by whichever audio model you pick' },
  ],
  sourceTitle: 'Where the numbers come from',
  sourceBody: `Both the 30-second tables and the interactive calculator above are based on APIMart public rates (${CALCULATOR_CHECKED}); actual billing is determined by your provider. Full model tables live on the pricing page.`,
  sourceLink: 'View pricing & sources →',
  nextTitle: 'What to read next once the quote is approved',
  nextLinks: [
    { label: 'Follow the 8-step workflow from client brief to final delivery', path: '/docs/start/first-project' },
    { label: 'Client rejected one shot? How to redo only that shot without blowing the budget', path: '/docs/guides/redo-one-shot' },
    { label: 'Keep your product and talent consistent across every shot to cut retakes', path: '/docs/guides/consistent-product-character' },
  ],
}

const byLocale = { 'zh-CN': zhCN, en: english }

export function calculatorClientJs(locale) {
  const data = calculatorClientData(locale)
  return `(() => {
  const root = document.querySelector('[data-price-calculator]')
  if (!root) return
  const cfg = ${JSON.stringify(data)}
  const zh = cfg.locale === 'zh-CN'
  const formatDuration = ${formatCalculatorDuration.toString()}
  const videoRates = new Map(cfg.videos.map((v) => [v.id, v.rate]))
  const imageRates = new Map(cfg.images.map((v) => [v.id, v.rate]))
  const state = Object.assign({}, cfg.defaults)
  const shotsEl = root.querySelector('[data-calc-shots]')
  const totalEl = root.querySelector('[data-calc-total]')
  const lengthEl = root.querySelector('[data-calc-length]')
  const perSecondEl = root.querySelector('[data-calc-per-second]')
  const linesEl = root.querySelector('[data-calc-lines]')
  const musicInput = root.querySelector('[data-calc-music]')
  const setPressed = (selector, matchValue, attr) => {
    root.querySelectorAll(selector).forEach((btn) => {
      const on = btn.getAttribute(attr) === String(matchValue)
      btn.classList.toggle('is-active', on)
      btn.setAttribute('aria-pressed', String(on))
    })
  }
  const render = () => {
    const videoRate = videoRates.get(state.video)
    const imageRate = imageRates.get(state.image) ?? 0
    if (!Number.isFinite(videoRate)) return
    const videoCost = state.shots * state.secs * state.takes * videoRate
    const imageCost = state.shots * state.takes * imageRate
    const useMusic = Boolean(state.music && cfg.musicRate > 0)
    const musicCost = useMusic ? cfg.musicTracks * cfg.musicRate : 0
    const total = videoCost + imageCost + musicCost
    const seconds = state.shots * state.secs
    const perSecond = total / seconds
    setPressed('[data-calc-preset]', state.preset, 'data-calc-preset')
    setPressed('[data-calc-secs]', state.secs, 'data-calc-secs')
    setPressed('[data-calc-takes]', state.takes, 'data-calc-takes')
    setPressed('[data-calc-video]', state.video, 'data-calc-video')
    setPressed('[data-calc-image]', state.image, 'data-calc-image')
    if (shotsEl) shotsEl.textContent = String(state.shots)
    if (totalEl) totalEl.textContent = '$' + total.toFixed(2)
    if (lengthEl) lengthEl.textContent = formatDuration(seconds, cfg.locale)
    if (perSecondEl) perSecondEl.textContent = '$' + perSecond.toFixed(2)
    if (musicInput) musicInput.checked = useMusic
    if (linesEl) {
      const rows = [
        [zh ? ('视频 ' + state.shots + ' 镜 × ' + state.secs + ' 秒 × ' + state.takes + ' 次') : ('Video ' + state.shots + ' shots × ' + state.secs + 's × ' + state.takes + ' takes'), '$' + videoCost.toFixed(2)],
      ]
      if (imageRate > 0) {
        rows.push([zh ? ('关键帧 ' + state.shots + ' 张 × ' + state.takes + ' 次') : ('Keyframes ' + state.shots + ' images × ' + state.takes + ' takes'), '$' + imageCost.toFixed(2)])
      }
      if (useMusic) {
        rows.push([zh ? ('配乐 ' + cfg.musicTracks + ' 首') : ('Music ' + cfg.musicTracks + ' tracks'), '$' + musicCost.toFixed(2)])
      }
      linesEl.textContent = ''
      for (const [what, cost] of rows) {
        const row = document.createElement('div')
        row.className = 'calc-line'
        const left = document.createElement('span')
        left.className = 'calc-line-what'
        left.textContent = what
        const right = document.createElement('span')
        right.className = 'calc-line-cost'
        right.textContent = cost
        row.append(left, right)
        linesEl.append(row)
      }
    }
  }
  root.querySelectorAll('[data-calc-preset]').forEach((btn) => btn.addEventListener('click', () => {
    const id = btn.getAttribute('data-calc-preset')
    state.preset = id
    const shots = Number(btn.getAttribute('data-shots'))
    const secs = Number(btn.getAttribute('data-secs'))
    if (Number.isFinite(shots) && shots > 0) state.shots = shots
    if (Number.isFinite(secs) && secs > 0) state.secs = secs
    render()
  }))
  root.querySelector('[data-calc-minus]')?.addEventListener('click', () => {
    state.shots = Math.max(1, state.shots - 1)
    state.preset = 'custom'
    render()
  })
  root.querySelector('[data-calc-plus]')?.addEventListener('click', () => {
    state.shots = Math.min(120, state.shots + 1)
    state.preset = 'custom'
    render()
  })
  root.querySelectorAll('[data-calc-secs]').forEach((btn) => btn.addEventListener('click', () => {
    state.secs = Number(btn.getAttribute('data-calc-secs'))
    state.preset = 'custom'
    render()
  }))
  root.querySelectorAll('[data-calc-takes]').forEach((btn) => btn.addEventListener('click', () => {
    state.takes = Number(btn.getAttribute('data-calc-takes'))
    render()
  }))
  root.querySelectorAll('[data-calc-video]').forEach((btn) => btn.addEventListener('click', () => {
    state.video = btn.getAttribute('data-calc-video')
    render()
  }))
  root.querySelectorAll('[data-calc-image]').forEach((btn) => btn.addEventListener('click', () => {
    state.image = btn.getAttribute('data-calc-image')
    render()
  }))
  musicInput?.addEventListener('change', () => {
    state.music = Boolean(musicInput.checked)
    render()
  })
})()`
}

export function renderCalculatorPage(locale, runtimeFacts) {
  const content = contentByLocale[locale]
  const page = byLocale[locale]
  if (!page) throw new Error(`Unknown calculator locale: ${locale}`)
  const crumbs = [
    { name: page.crumbHome, path: '/' },
    { name: page.crumbSelf, path: '/tools/ai-video-cost-calculator' },
  ]
  const howList = page.howItems
    .map((item) => `<li><strong>${escapeText(item.head)}</strong> = ${escapeText(item.body)}</li>`)
    .join('')
  const workflowList = page.workflowSteps.map((step) => `<li>${escapeText(step)}</li>`).join('')
  const nextList = page.nextLinks
    .map((item) => `<li><a class="text-link" href="${escapeAttr(localizedPath(locale, item.path))}">${escapeText(item.label)} →</a></li>`)
    .join('')
  const main = `<section class="page-hero">
  <div class="wrap">
    ${renderBreadcrumbs(crumbs, locale)}
    <h1 data-board="calculator.hero">${escapeText(page.title)}</h1>
    <p class="lede">${escapeText(page.lede)}</p>
  </div>
</section>
${renderAdCostBreakdown(locale)}
<section class="block" id="calculator" aria-labelledby="calc-heading">
  <div class="wrap">
    <h2 id="calc-heading">${escapeText(page.calcHeading)}</h2>
    <p class="section-intro">${escapeText(page.calcIntro)}</p>
    ${renderPriceCalculator(locale)}
  </div>
</section>
<section class="block" aria-labelledby="workflow-title">
  <div class="wrap reading">
    <h2 id="workflow-title">${escapeText(page.workflowTitle)}</h2>
    <div class="stack">
      <ol class="bullets">${workflowList}</ol>
      <figure class="shot"><img src="${escapeAttr(page.workflowShot.src)}" alt="${escapeAttr(page.workflowShot.alt)}" width="${page.workflowShot.width}" height="${page.workflowShot.height}" loading="lazy" decoding="async" /></figure>
      <p class="note">${escapeText(page.workflowShot.label)}</p>
    </div>
  </div>
</section>
<section class="block" aria-labelledby="case-title">
  <div class="wrap reading">
    <h2 id="case-title">${escapeText(page.caseTitle)}</h2>
    <div class="stack">
      <p>${escapeText(page.caseBody)}</p>
      <p>${escapeText(page.caseNote)}</p>
      <figure class="shot calc-case"><img src="${escapeAttr(page.caseShot.src)}" alt="${escapeAttr(page.caseShot.alt)}" width="${page.caseShot.width}" height="${page.caseShot.height}" loading="lazy" decoding="async" /></figure>
      <a class="text-link" href="${escapeAttr(localizedPath(locale, page.caseShot.linkPath))}">${escapeText(page.caseShot.linkLabel)}</a>
    </div>
  </div>
</section>
<section class="block" id="prices" aria-labelledby="how-title" data-board="calculator.explain">
  <div class="wrap cols">
    <div class="stack">
      <h2 id="how-title">${escapeText(page.howTitle)}</h2>
      <ul class="bullets">${howList}</ul>
    </div>
    <div class="stack">
      <h2>${escapeText(page.sourceTitle)}</h2>
      <p>${escapeText(page.sourceBody)}</p>
      <a class="text-link" href="${escapeAttr(localizedPath(locale, '/pricing'))}">${escapeText(page.sourceLink)}</a>
    </div>
  </div>
</section>
<section class="block" aria-labelledby="next-title">
  <div class="wrap reading">
    <h2 id="next-title">${escapeText(page.nextTitle)}</h2>
    <ul class="bullets">${nextList}</ul>
  </div>
</section>`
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
    css: libraryCss() + calculatorCss,
    main,
    alternateHref: byLocale[otherLocale(locale)].path,
    extraScripts: [calculatorClientJs(locale)],
  })
}

const calculatorCss = `
.calc-case img { width: auto; max-height: calc(var(--rail-toc) * 2); margin-inline: auto; }
.calc-grid { display: grid; grid-template-columns: minmax(0, 2fr) minmax(0, 1fr); gap: var(--space-4); align-items: start; }
.calc-controls { gap: var(--space-4); }
.calc-summary { position: sticky; top: calc(var(--header-height) + var(--space-3)); gap: var(--space-3); }
.calc-group { border: 0; margin: 0; padding: 0; min-width: 0; }
.calc-group legend { padding: 0; }
.calc-label, .calc-sub, .calc-line, .calc-music { font-size: var(--text-caption); line-height: var(--leading-caption); color: var(--fg-secondary); }
.calc-label { display: block; margin-bottom: var(--space-2); }
.calc-chips, .calc-inline-row { display: flex; flex-wrap: wrap; gap: var(--space-2); }
.calc-inline-row { gap: var(--space-3) var(--space-4); }
.calc-chip, .calc-option, .calc-stepper { border: 1px solid var(--border-subtle); border-radius: var(--radius-control); background: var(--bg-canvas); color: var(--fg-primary); font-size: var(--text-caption); line-height: var(--leading-caption); }
.calc-chip { padding: var(--space-2) var(--space-3); cursor: pointer; }
.calc-chip:hover, .calc-option:hover { border-color: var(--accent); }
.calc-chip.is-active, .calc-option.is-active { border-color: var(--accent); background: var(--accent-tint); }
.calc-stepper { display: inline-flex; align-items: center; }
.calc-stepper button { padding: var(--space-2) var(--space-3); border: 0; background: none; cursor: pointer; }
.calc-stepper button:hover { color: var(--accent); }
.calc-stepper-val { min-width: var(--space-4); text-align: center; font-variant-numeric: tabular-nums; }
.calc-options { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--space-2); }
.calc-option { display: flex; align-items: center; justify-content: space-between; gap: var(--space-3); padding: var(--space-3); text-align: left; cursor: pointer; }
.calc-option-rate, .calc-line-cost, .calc-mono { font-variant-numeric: tabular-nums; }
.calc-option-rate { flex: none; color: var(--fg-secondary); white-space: nowrap; }
.calc-music { display: flex; align-items: center; gap: var(--space-2); cursor: pointer; }
.calc-music input { accent-color: var(--accent); }
.calc-total { font-size: var(--text-hero); font-weight: 600; line-height: var(--leading-tight); letter-spacing: -0.025em; font-variant-numeric: tabular-nums; }
.calc-summary > .calc-total { color: var(--fg-primary); }
.calc-lines { padding-top: var(--space-3); border-top: 1px solid var(--border-subtle); display: grid; gap: var(--space-2); }
.calc-line { display: flex; align-items: baseline; justify-content: space-between; gap: var(--space-3); }
.calc-line-cost { color: var(--fg-primary); white-space: nowrap; }
@media (max-width: 960px) {
  .calc-grid { grid-template-columns: minmax(0, 1fr); }
  .calc-summary { position: static; }
}
@media (max-width: 760px) { .calc-options { grid-template-columns: minmax(0, 1fr); } }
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
