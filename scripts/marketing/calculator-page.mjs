// AI 视频成本计算器独立页（/tools/ai-video-cost-calculator 与 /en/tools/ai-video-cost-calculator）。
// 所有价格、预设与默认算术结果只来自 scripts/marketing/prices.mjs（renderPriceCalculator + calculatorClientData）；
// 本文件不写任何价格数字。无 JS 时直接输出默认预设的静态计算结果，开 JS 后原地响应交互。
import { contentByLocale } from './content.mjs'
import { renderBreadcrumbs } from './library/common.mjs'
import { libraryCss } from './library/styles.mjs'
import { buildMetadata } from './metadata.mjs'
import {
  PRICE_CHECKED,
  calculatorClientData,
  formatCalculatorDuration,
  renderPriceCalculator,
} from './prices.mjs'
import { escapeAttr, escapeText, localizedPath, otherLocale, renderDocument } from './shell.mjs'

const zhCN = {
  path: '/tools/ai-video-cost-calculator',
  meta: {
    title: 'AI 视频成本计算器：按片型与模型预估整条片花费｜Nomi',
    description: '选片型、镜头数、重抽次数与视频、关键帧和配乐模型，按 APIMart 公开价在线预估一整条 AI 视频花费。开源免费的 Nomi 在每镜点生成前也显示同口径预估。',
    imageAlt: 'Nomi AI 视频成本计算器',
  },
  crumbHome: '首页',
  crumbSelf: 'AI 视频成本计算器',
  eyebrow: '工具 · AI 视频成本计算器',
  title: 'AI 视频成本计算器',
  lede: '选片型和模型，按 APIMart 公开价估一整条片要花多少。到了 Nomi 里，每一镜点生成之前也会显示这个数。',
  howTitle: '怎么算的',
  howItems: [
    { head: '视频', body: '镜头数 × 每镜秒数 × 平均生成几次 × 每秒单价' },
    { head: '关键帧', body: '镜头数 × 平均生成几次 × 每张单价' },
    { head: '配乐', body: '首数 × 每首单价' },
  ],
  howNote: '一镜往往要抽两三次才满意，所以「平均生成几次」默认按 2 次算。',
  sourceTitle: '单价从哪来',
  sourceBody: `只用核对过的 APIMart 公开价（${PRICE_CHECKED}），出处都在价格页。没公开单价的模型不进计算器，也不编数。`,
  sourceLink: '看价格页与出处 →',
}

const english = {
  path: '/en/tools/ai-video-cost-calculator',
  meta: {
    title: 'AI Video Cost Calculator: Estimate Full Project Spend | Nomi',
    description: 'Estimate an AI video project by shots, duration, retakes, and video, keyframe, and music models at verified APIMart public rates.',
    imageAlt: 'Nomi AI Video Cost Calculator',
  },
  crumbHome: 'Home',
  crumbSelf: 'AI Video Cost Calculator',
  eyebrow: 'Tools · AI Video Cost Calculator',
  title: 'AI Video Cost Calculator',
  lede: 'Pick a format and models to estimate a full video project at APIMart public rates. Inside Nomi, the same estimate appears before every shot.',
  howTitle: 'How the estimate works',
  howItems: [
    { head: 'Video', body: 'shots × seconds per shot × average takes × unit rate per second' },
    { head: 'Keyframes', body: 'shots × average takes × unit rate per image' },
    { head: 'Music', body: 'tracks × unit rate per track' },
  ],
  howNote: 'Most shots take two or three tries to nail, so average takes defaults to 2.',
  sourceTitle: 'Where the rates come from',
  sourceBody: `Only verified APIMart public rates (${PRICE_CHECKED}), with full vendor links on the pricing page. Models without a published unit rate are left out rather than guessed.`,
  sourceLink: 'View pricing & sources →',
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
    .map((item) => `<li><span class="calc-how-head">${escapeText(item.head)}</span> = ${escapeText(item.body)}</li>`)
    .join('')
  const main = `<section class="calc-hero">
  <div class="wrap">
    ${renderBreadcrumbs(crumbs, locale)}
    <p class="eyebrow">${escapeText(page.eyebrow)}</p>
    <h1 class="display calc-title" data-board="calculator.hero">${escapeText(page.title)}</h1>
    <p class="lede">${escapeText(page.lede)}</p>
    <div class="calc-wrap">
      ${renderPriceCalculator(locale)}
    </div>
    <section class="calc-explain" id="prices" aria-labelledby="how-title" data-board="calculator.explain">
      <div class="calc-explain-col">
        <h2 id="how-title">${escapeText(page.howTitle)}</h2>
        <ul class="calc-how-list">${howList}</ul>
        <p class="calc-explain-note">${escapeText(page.howNote)}</p>
      </div>
      <div class="calc-explain-col">
        <h2>${escapeText(page.sourceTitle)}</h2>
        <p class="calc-explain-body">${escapeText(page.sourceBody)}</p>
        <a class="calc-source-link" href="${escapeAttr(localizedPath(locale, '/pricing'))}">${escapeText(page.sourceLink)}</a>
      </div>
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
    extraScript: calculatorClientJs(locale),
  })
}

const calculatorCss = `
.calc-hero { padding-block: 32px 96px; }
.calc-title { font-size: clamp(36px, 4.8vw, 60px); line-height: 1.15; }
.calc-wrap { margin-top: 40px; }
.calc-grid { display: flex; flex-wrap: wrap; gap: 24px; align-items: flex-start; }
.calc-controls {
  flex: 999 1 560px; min-width: 0;
  display: flex; flex-direction: column; gap: 24px;
  background: var(--paper); border: 1px solid var(--line); border-radius: var(--radius-lg); padding: 28px;
}
.calc-summary {
  flex: 1 1 360px; min-width: 0; position: sticky; top: 24px;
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
.calc-hint { margin: 0; padding: 12px 14px; border-radius: var(--radius); background: var(--accent-soft); color: var(--ink); font-size: 14px; line-height: 1.6; }
.calc-disclaimer { margin: 0; font-size: 13px; line-height: 1.6; color: var(--ink-3); }
.calc-actions { display: flex; flex-wrap: wrap; gap: 12px; }
.calc-explain {
  margin-top: 80px; border-top: 1px solid var(--line); padding-top: 40px;
  display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 40px 48px;
}
@media (max-width: 760px) { .calc-explain { grid-template-columns: 1fr; margin-top: 56px; gap: 32px; } }
.calc-explain-col { display: flex; flex-direction: column; gap: 14px; min-width: 0; }
.calc-explain-col h2 { margin: 0; font-size: clamp(26px, 3vw, 32px); line-height: 1.25; }
.calc-how-list { margin: 0; padding-left: 20px; display: flex; flex-direction: column; gap: 8px; font-size: 16px; color: var(--ink-2); }
.calc-how-head { color: var(--ink); font-weight: 500; }
.calc-explain-note { margin: 0; font-size: 15px; color: var(--ink-3); }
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
