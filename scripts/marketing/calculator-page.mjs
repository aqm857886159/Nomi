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
  calculatorInteger,
  calculatorSeconds,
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
  const integer = ${calculatorInteger.toString()}
  const secondsFor = ${calculatorSeconds.toString()}
  const videos = new Map(cfg.videos.map(v => [v.id, v]))
  const durationGroup = root.querySelector('[data-calc-durations]')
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
    const { rate: videoRate, durations } = videos.get(state.video)
    const secs = secondsFor(state.secs, durations)
    if (secs !== state.secs) state.preset = 'custom'
    state.secs = secs
    if (durationGroup.dataset.model !== state.video) {
      durationGroup.dataset.model = state.video
      durationGroup.replaceChildren(...durations.map(n => {
        const button = document.createElement('button')
        button.type = 'button'
        button.className = 'calc-chip'
        button.dataset.calcSecs = String(n)
        button.textContent = n + (zh ? ' 秒' : 's')
        return button
      }))
    }
    root.querySelector('[data-calc-plus]').disabled = state.shots === Number.MAX_SAFE_INTEGER
    root.querySelector('[data-calc-minus]').disabled = state.shots === 1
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
    if (shots) state.shots = integer(shots)
    if (Number.isFinite(secs) && secs > 0) state.secs = secs
    render()
  }))
  root.querySelector('[data-calc-minus]')?.addEventListener('click', () => {
    state.shots = integer(state.shots - 1)
    state.preset = 'custom'
    render()
  })
  root.querySelector('[data-calc-plus]')?.addEventListener('click', () => {
    state.shots = integer(state.shots + 1)
    state.preset = 'custom'
    render()
  })
  durationGroup.addEventListener('click', event => {
    const button = event.target.closest('[data-calc-secs]')
    if (!button) return
    state.secs = integer(button.dataset.calcSecs)
    state.preset = 'custom'
    render()
  })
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
    .map((item) => `<li><span class="calc-how-head">${escapeText(item.head)}</span> = ${escapeText(item.body)}</li>`)
    .join('')
  const workflowList = page.workflowSteps.map((step) => `<li>${escapeText(step)}</li>`).join('')
  const nextList = page.nextLinks
    .map((item) => `<li><a href="${escapeAttr(localizedPath(locale, item.path))}">${escapeText(item.label)} →</a></li>`)
    .join('')
  const main = `<section class="calc-hero">
  <div class="wrap">
    ${renderBreadcrumbs(crumbs, locale)}
    <h1 class="display calc-title" data-board="calculator.hero">${escapeText(page.title)}</h1>
    <p class="lede">${escapeText(page.lede)}</p>

    ${renderAdCostBreakdown(locale)}

    <section class="ad-cost-section" aria-labelledby="workflow-title">
      <h2 id="workflow-title">${escapeText(page.workflowTitle)}</h2>
      <ol class="ad-cost-steps">${workflowList}</ol>
      <figure class="ad-cost-figure">
        <img src="${escapeAttr(page.workflowShot.src)}" alt="${escapeAttr(page.workflowShot.alt)}" width="${page.workflowShot.width}" height="${page.workflowShot.height}" loading="lazy" decoding="async" />
        <figcaption class="ad-cost-media-text">${escapeText(page.workflowShot.label)}</figcaption>
      </figure>
    </section>

    <section class="ad-cost-section" aria-labelledby="case-title">
      <h2 id="case-title">${escapeText(page.caseTitle)}</h2>
      <p class="ad-cost-body">${escapeText(page.caseBody)}</p>
      <p class="ad-cost-body">${escapeText(page.caseNote)}</p>
      <figure class="ad-cost-figure ad-cost-figure-portrait">
        <img src="${escapeAttr(page.caseShot.src)}" alt="${escapeAttr(page.caseShot.alt)}" width="${page.caseShot.width}" height="${page.caseShot.height}" loading="lazy" decoding="async" />
        <figcaption class="ad-cost-media-text"><a href="${escapeAttr(localizedPath(locale, page.caseShot.linkPath))}">${escapeText(page.caseShot.linkLabel)}</a></figcaption>
      </figure>
    </section>

    <section class="ad-cost-section" id="calculator" aria-labelledby="calc-heading">
      <h2 id="calc-heading">${escapeText(page.calcHeading)}</h2>
      <p class="ad-cost-body">${escapeText(page.calcIntro)}</p>
      <div class="calc-wrap">
        ${renderPriceCalculator(locale)}
      </div>
    </section>

    <section class="calc-explain" id="prices" aria-labelledby="how-title" data-board="calculator.explain">
      <div class="calc-explain-col">
        <h2 id="how-title">${escapeText(page.howTitle)}</h2>
        <ul class="calc-how-list">${howList}</ul>
      </div>
      <div class="calc-explain-col">
        <h2>${escapeText(page.sourceTitle)}</h2>
        <p class="calc-explain-body">${escapeText(page.sourceBody)}</p>
        <a class="calc-source-link" href="${escapeAttr(localizedPath(locale, '/pricing'))}">${escapeText(page.sourceLink)}</a>
      </div>
    </section>

    <section class="ad-cost-section ad-cost-next" aria-labelledby="next-title">
      <h2 id="next-title">${escapeText(page.nextTitle)}</h2>
      <ul class="ad-cost-next-list">${nextList}</ul>
    </section>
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
.calc-hero { padding-block: 32px 96px; }
.calc-title { font-size: clamp(36px, 4.8vw, 60px); line-height: 1.15; }
.calc-wrap { margin-top: 24px; }
.ad-cost-breakdown, .ad-cost-section { margin-top: 56px; max-width: 820px; }
.ad-cost-section#calculator { max-width: none; }
.ad-cost-breakdown h2, .ad-cost-section h2 { margin: 0 0 14px; font-size: clamp(24px, 3vw, 32px); line-height: 1.25; }
.ad-cost-breakdown h3 { margin: 32px 0 10px; font-size: 20px; line-height: 1.35; }
.ad-cost-body { margin: 0 0 14px; font-size: 16px; line-height: 1.75; color: var(--ink-2); }
.ad-cost-source { margin: 16px 0 0; font-size: 15px; line-height: 1.65; color: var(--ink-3); }
.ad-cost-missing { margin: 16px 0 0; padding: 14px 16px; border: 1px dashed var(--line-strong); border-radius: var(--radius); background: var(--paper); font-size: 15px; line-height: 1.6; color: var(--ink-3); }
.ad-cost-table-wrap { margin: 18px 0 8px; overflow-x: auto; border: 1px solid var(--line); border-radius: var(--radius); background: var(--paper); }
.ad-cost-table-wrap table { width: 100%; border-collapse: collapse; text-align: left; font-size: 15px; }
.ad-cost-table-wrap th, .ad-cost-table-wrap td { padding: 12px 14px; border-bottom: 1px solid var(--line-soft); vertical-align: top; }
.ad-cost-table-wrap tbody tr:last-child th, .ad-cost-table-wrap tbody tr:last-child td { border-bottom: 0; }
.ad-cost-table-wrap thead th { font-size: 14px; color: var(--ink-3); font-weight: 500; }
.ad-cost-table-wrap tbody th { color: var(--ink); font-weight: 500; }
.ad-cost-table-wrap tbody td { font-family: var(--font-mono); color: var(--ink-2); font-variant-numeric: tabular-nums; white-space: nowrap; }
.ad-cost-list, .ad-cost-steps { margin: 0 0 16px; padding-left: 1.3em; display: flex; flex-direction: column; gap: 10px; font-size: 16px; line-height: 1.7; color: var(--ink-2); }
.ad-cost-figure { margin: 22px 0 0; }
.ad-cost-figure img { display: block; width: 100%; height: auto; border-radius: var(--radius-lg); border: 1px solid var(--line); background: var(--paper); }
.ad-cost-figure-portrait { max-width: 380px; }
.ad-cost-media-text { margin-top: 10px; font-size: 15px; line-height: 1.6; color: var(--ink-3); }
.ad-cost-media-text a { color: var(--accent); text-decoration: none; }
.ad-cost-media-text a:hover { text-decoration: underline; }
.ad-cost-next { border-top: 1px solid var(--line); padding-top: 36px; }
.ad-cost-next-list { margin: 0; padding-left: 1.2em; display: flex; flex-direction: column; gap: 10px; font-size: 16px; line-height: 1.65; }
.ad-cost-next-list a { color: var(--accent); text-decoration: none; }
.ad-cost-next-list a:hover { text-decoration: underline; }
.calc-grid { display: flex; flex-wrap: wrap; gap: 24px; align-items: flex-start; }
.calc-controls {
  flex: 999 1 560px; min-width: 0;
  display: flex; flex-direction: column; gap: 24px;
  background: var(--paper); border: 1px solid var(--line); border-radius: var(--radius-lg); padding: 28px;
}
.calc-summary {
  flex: 1 1 360px; min-width: 0; position: sticky; top: calc(var(--header-stuck) + 16px);
  display: flex; flex-direction: column; gap: 18px;
  background: var(--paper); border: 1px solid var(--line-strong); border-radius: var(--radius-lg); padding: 28px;
}
@media (max-width: 980px) { .calc-summary { position: static; } }
@media (max-width: 560px) {
  .calc-hero { padding-block: 24px 64px; }
  .calc-controls, .calc-summary { padding: 20px; }
}
.calc-group { border: 0; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 10px; min-width: 0; }
.calc-group legend { padding: 0; margin-bottom: 10px; }
.calc-label { margin: 0; font-size: 14px; color: var(--ink-3); }
.calc-chips { display: flex; flex-wrap: wrap; gap: 8px; }
.calc-chip {
  font-family: var(--font-ui); font-size: 15px; line-height: 1.2;
  padding: 10px 16px; min-height: 44px; border-radius: 999px; cursor: pointer;
  border: 1px solid var(--line-strong); background: transparent; color: var(--ink-2);
  transition: border-color 140ms ease, background-color 140ms ease, color 140ms ease;
}
.calc-chip:hover { border-color: var(--ink-3); color: var(--ink); }
.calc-chip.is-active { border-color: var(--accent); background: var(--accent-soft); color: var(--ink); }
.calc-inline-row { display: flex; flex-wrap: wrap; gap: 20px 24px; align-items: flex-start; }
.calc-param { display: flex; flex-direction: column; gap: 10px; }
.calc-stepper {
  display: inline-flex; align-items: center; gap: 4px;
  border: 1px solid var(--line-strong); border-radius: 999px; padding: 3px;
}
.calc-stepper button {
  width: 38px; height: 38px; border-radius: 999px; border: 0; background: transparent;
  color: var(--ink); cursor: pointer; font-family: var(--font-ui); font-size: 20px; line-height: 1;
}
.calc-stepper button:hover { background: var(--accent-soft); color: var(--accent); }
.calc-stepper-val { min-width: 44px; text-align: center; font-family: var(--font-mono); font-size: 18px; font-variant-numeric: tabular-nums; }
.calc-options { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
@media (max-width: 640px) { .calc-options { grid-template-columns: 1fr; } }
.calc-option {
  display: flex; justify-content: space-between; align-items: center; gap: 12px; text-align: left;
  padding: 12px 14px; min-height: 48px; border-radius: var(--radius); cursor: pointer;
  border: 1px solid var(--line); background: var(--ground); color: var(--ink);
  font-family: var(--font-ui);
  transition: border-color 140ms ease, background-color 140ms ease;
}
.calc-option:hover { border-color: var(--line-strong); }
.calc-option.is-active { border-color: var(--accent); background: var(--accent-soft); }
.calc-option-name { font-size: 15px; line-height: 1.4; min-width: 0; }
.calc-option-rate { font-family: var(--font-mono); font-size: 13px; color: var(--ink-2); white-space: nowrap; flex-shrink: 0; font-variant-numeric: tabular-nums; }
.calc-music { display: flex; align-items: flex-start; gap: 12px; font-size: 15px; line-height: 1.5; color: var(--ink-2); cursor: pointer; }
.calc-music input { width: 18px; height: 18px; margin-top: 3px; flex-shrink: 0; accent-color: var(--accent); cursor: pointer; }
.calc-mono { font-family: var(--font-mono); font-variant-numeric: tabular-nums; }
.calc-total { margin: 0; font-family: var(--font-mono); font-size: clamp(42px, 5vw, 56px); line-height: 1; color: var(--ink); font-variant-numeric: tabular-nums; }
.calc-sub { margin: 0; font-size: 15px; color: var(--ink-2); }
.calc-lines { border-top: 1px solid var(--line); padding-top: 16px; display: flex; flex-direction: column; gap: 10px; }
.calc-line { display: flex; justify-content: space-between; align-items: baseline; gap: 16px; font-size: 14px; }
.calc-line-what { color: var(--ink-2); min-width: 0; }
.calc-line-cost { font-family: var(--font-mono); color: var(--ink); white-space: nowrap; font-variant-numeric: tabular-nums; }
.calc-actions { display: flex; flex-wrap: wrap; gap: 12px; }
.calc-explain {
  margin-top: 64px; border-top: 1px solid var(--line); padding-top: 40px;
  display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 40px 48px;
}
@media (max-width: 760px) { .calc-explain { grid-template-columns: 1fr; margin-top: 48px; gap: 32px; } }
.calc-explain-col { display: flex; flex-direction: column; gap: 14px; min-width: 0; }
.calc-explain-col h2 { margin: 0; font-size: clamp(26px, 3vw, 32px); line-height: 1.25; }
.calc-how-list { margin: 0; padding-left: 20px; display: flex; flex-direction: column; gap: 8px; font-size: 16px; color: var(--ink-2); }
.calc-how-head { color: var(--ink); font-weight: 500; }
.calc-explain-body { margin: 0; font-size: 16px; color: var(--ink-2); line-height: 1.7; }
.calc-source-link { align-self: flex-start; font-size: 15px; color: var(--ink); text-decoration: none; font-weight: 500; }
.calc-source-link:hover { color: var(--accent); text-decoration: underline; }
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
