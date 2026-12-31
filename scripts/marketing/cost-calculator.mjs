// 算账页第一屏那块：左边选，右边出总价；手机上总价钉在屏幕底部。金额都由 prices.mjs 的 estimateFilm 现算。
import { copyFor } from './library/common.mjs'
import { renderPhonebar } from './library/phonebar.mjs'
import { note } from './note.mjs'
import {
  CALCULATOR_CATALOG,
  CALCULATOR_CHECKED,
  CALCULATOR_DEFAULT_STATE,
  CALCULATOR_PRESETS,
  calculatorInput,
  estimateFilm,
} from './prices.mjs'
import { escapeAttr, escapeText } from './shell.mjs'
import { disclaimerHtml } from './snapshot-cost-breakdown.mjs'

const COPY = {
  'zh-CN': {
    region: '成本计算器',
    length: '片长',
    versions: '要几版',
    swap: '版本之间换什么',
    swaps: { all: '整条都换', opening: '只换开头 1 镜' },
    draft: '先用低清试',
    noDraft: '不试，直接出片',
    final: '再出成片',
    takes: '每镜出几次',
    take: (n) => `每镜 ${n} 次`,
    perSecond: '每秒单价',
    more: '细调镜头和首帧图',
    shots: '镜头数',
    secs: '每镜几秒',
    sec: (n) => `${n} 秒`,
    image: '首帧图，每镜出 2 张',
    noImage: '不出首帧图',
    perImage: '每张单价',
    total: '预估总价',
    extra: '配音和配乐另算。',
    rates: '看单价',
    // 下面这组页面脚本也要用，只放文字。
    words: {
      minutes: '{n} 分钟', seconds: '{n} 秒', minutesSeconds: '{m} 分 {n} 秒',
      oneVersion: '1 版', manyVersions: '{n} 版',
      oneShot: '1 镜', manyShots: '{n} 镜',
      rate: '每秒约 {money}',
      images: '首帧图 {n} 张',
      draft: '试拍 {shots} × {secs} 秒 × {takes} 次',
      final: '成片 {shots} × {secs} 秒 × {takes} 次',
      compare: '试拍也用成片的模型，要 {money}',
    },
  },
  en: {
    region: 'Cost calculator',
    length: 'Length',
    versions: 'Versions',
    swap: 'What changes between versions',
    swaps: { all: 'The whole film', opening: 'Only the opening shot' },
    draft: 'Draft in low-res',
    noDraft: 'No drafts, straight to final',
    final: 'Then render the final',
    takes: 'Takes per shot',
    take: (n) => (n === 1 ? '1 take' : `${n} takes`),
    perSecond: 'per second',
    more: 'Shots and first frames',
    shots: 'Shots',
    secs: 'Seconds per shot',
    sec: (n) => `${n}s`,
    image: 'First frames, 2 per shot',
    noImage: 'No first frames',
    perImage: 'per image',
    total: 'Estimated total',
    extra: 'Voice and music are extra.',
    rates: 'See rates',
    words: {
      minutes: '{n} min', seconds: '{n}s', minutesSeconds: '{m} min {n}s',
      oneVersion: '1 version', manyVersions: '{n} versions',
      oneShot: '1 shot', manyShots: '{n} shots',
      rate: 'about {money} per second',
      images: '{n} first frames',
      draft: 'Drafts: {shots} × {secs}s × {takes}',
      final: 'Final: {shots} × {secs}s × {takes}',
      compare: 'Drafting on the final model too: {money}',
    },
  },
}

const VERSION_CHOICES = [1, 2, 3, 5]
const TAKE_CHOICES = [1, 2, 3]
const SECOND_CHOICES = [5, 10]

/** 算出来的数变成页面上那几句话。和 estimateFilm 一样会原样带到浏览器里，不能用到外面的东西。 */
export function describeEstimate(estimate, input, words) {
  const fill = (text, values) => text.replace(/\{(\w+)\}/g, (_, key) => String(values[key]))
  const money = (value) => '$' + value.toFixed(2)
  const minutes = Math.floor(estimate.seconds / 60)
  const rest = estimate.seconds % 60
  const length = !minutes ? fill(words.seconds, { n: rest }) : rest ? fill(words.minutesSeconds, { m: minutes, n: rest }) : fill(words.minutes, { n: minutes })
  const versions = input.versions === 1 ? words.oneVersion : fill(words.manyVersions, { n: input.versions })
  const shots = estimate.clips === 1 ? words.oneShot : fill(words.manyShots, { n: estimate.clips })
  const lines = [
    [estimate.images, fill(words.images, { n: estimate.clips * input.imageTakes })],
    [estimate.draft, fill(words.draft, { shots, secs: input.secs, takes: input.draftTakes })],
    [estimate.final, fill(words.final, { shots, secs: input.secs, takes: input.finalTakes })],
  ].filter(([cost]) => cost > 0).map(([cost, what]) => ({ what, cost: money(cost) }))
  return {
    total: money(estimate.total),
    size: length + ' · ' + versions,
    rate: fill(words.rate, { money: money(estimate.perSecond) }),
    lines,
    compare: input.draftTakes && estimate.draftedAtFinalRate > estimate.total ? fill(words.compare, { money: money(estimate.draftedAtFinalRate) }) : '',
  }
}

export function renderPriceCalculator(locale, { catalog = CALCULATOR_CATALOG, state = CALCULATOR_DEFAULT_STATE } = {}) {
  const copy = COPY[locale]
  if (!copy) throw new Error(`Unknown calculator locale: ${locale}`)
  const input = calculatorInput(state, catalog)
  const shown = describeEstimate(estimateFilm(input), input, copy.words)
  const seconds = state.shots * state.secs

  const choices = (key, label, options, current) => `<div class="jump" role="group" aria-label="${escapeAttr(label)}">${options.map(([value, text]) => `<button class="button" type="button" data-set="${key}" value="${value}" aria-pressed="${String(value) === String(current)}">${escapeText(text)}</button>`).join('')}</div>`
  const picker = (key, label, unit, options, current) => `<div class="calc-label"><label for="calc-${key}">${escapeText(label)}</label><span>${escapeText(unit)}</span></div>
        <select class="field" id="calc-${key}" data-set="${key}">${options.map(([value, text]) => `<option value="${escapeAttr(value)}"${value === current ? ' selected' : ''}>${escapeText(text)}</option>`).join('')}</select>`
  const model = (item) => [item.id, `${item.label[locale]}  ${item.apimart}`]
  const takes = (key, current) => choices(key, copy.takes, TAKE_CHOICES.map((n) => [n, copy.take(n)]), current)
  const lengths = CALCULATOR_PRESETS.map(({ shots, secs }) => {
    const total = shots * secs
    return [total, (total % 60 ? copy.words.seconds : total === 60 ? copy.words.seconds : copy.words.minutes).replace('{n}', total % 60 || total === 60 ? total : total / 60)]
  })

  return `<section class="calc" aria-label="${escapeAttr(copy.region)}" data-price-calculator data-checked="${CALCULATOR_CHECKED}" data-board="calculator.panel">
  <div class="card calc-form">
    <div class="cols">
      <div class="calc-row">
        <span class="calc-label">${escapeText(copy.length)}</span>
        ${choices('length', copy.length, lengths, seconds)}
      </div>
      <div class="calc-row">
        <span class="calc-label">${escapeText(copy.versions)}</span>
        ${choices('versions', copy.versions, VERSION_CHOICES.map((n) => [n, n]), state.versions)}
        <div data-when="versions"${state.versions > 1 ? '' : ' hidden'}>${choices('swap', copy.swap, Object.entries(copy.swaps), state.swap)}</div>
      </div>
    </div>
    <div class="cols">
      <div class="calc-row">
        ${picker('draft', copy.draft, copy.perSecond, [...catalog.videos.filter((item) => item.lowRes).map(model), ['none', copy.noDraft]], state.draft)}
        <div data-when="draft"${state.draft === 'none' ? ' hidden' : ''}>${takes('draftTakes', state.draftTakes)}</div>
      </div>
      <div class="calc-row">
        ${picker('final', copy.final, copy.perSecond, catalog.videos.map(model), state.final)}
        ${takes('finalTakes', state.finalTakes)}
      </div>
    </div>
    <details class="fold">
      <summary>${escapeText(copy.more)}</summary>
      <div class="cols">
        <div class="calc-row">
          <label class="calc-label" for="calc-shots">${escapeText(copy.shots)}</label>
          <input class="field" id="calc-shots" type="number" inputmode="numeric" min="1" max="120" step="1" value="${state.shots}" data-set="shots" />
        </div>
        <div class="calc-row">
          <span class="calc-label">${escapeText(copy.secs)}</span>
          ${choices('secs', copy.secs, SECOND_CHOICES.map((n) => [n, copy.sec(n)]), state.secs)}
        </div>
        <div class="calc-row">
          ${picker('image', copy.image, copy.perImage, [...catalog.images.map(model), ['none', copy.noImage]], state.image)}
        </div>
      </div>
    </details>
  </div>
  <div class="card calc-result" data-board="calculator.summary">
    <p class="calc-label">${escapeText(copy.total)}</p>
    <p class="t-big" data-calc-total aria-live="polite">${escapeText(shown.total)}</p>
    <p class="calc-size"><span data-calc-size>${escapeText(shown.size)}</span> · <span data-calc-rate>${escapeText(shown.rate)}</span></p>
    <ul class="calc-lines" data-calc-lines>${shown.lines.map((line) => `<li><span>${escapeText(line.what)}</span><span>${escapeText(line.cost)}</span></li>`).join('')}</ul>
    <p class="calc-size" data-calc-compare${shown.compare ? '' : ' hidden'}>${escapeText(shown.compare)}</p>
    <div class="actions">
      <a class="button primary" data-download-nomi href="#download-options">${escapeText(copyFor(locale).downloadNomi)}</a>
      <a class="button" href="#rates">${escapeText(copy.rates)}</a>
    </div>
    ${note(`${disclaimerHtml(locale)}${locale === 'en' ? ' ' : ''}${escapeText(copy.extra)}`)}
  </div>
  ${renderPhonebar({ html: `<p class="calc-bar"><strong data-calc-total>${escapeText(shown.total)}</strong><span data-calc-size>${escapeText(shown.size)}</span></p><a class="button primary" data-download-nomi href="#download-options">${escapeText(copyFor(locale).downloadNomi)}</a>` })}
</section>`
}

export function calculatorClientJs(locale) {
  const data = {
    state: CALCULATOR_DEFAULT_STATE,
    words: COPY[locale].words,
    videos: CALCULATOR_CATALOG.videos.map(({ id, rate }) => ({ id, rate })),
    images: CALCULATOR_CATALOG.images.map(({ id, rate }) => ({ id, rate })),
  }
  return `(() => {
  const root = document.querySelector('[data-price-calculator]')
  if (!root) return
  const data = ${JSON.stringify(data)}
  const estimateFilm = ${estimateFilm.toString()}
  const calculatorInput = ${calculatorInput.toString().replace('catalog = CALCULATOR_CATALOG', 'catalog')}
  const describeEstimate = ${describeEstimate.toString()}
  const state = { ...data.state }
  const put = (name, text) => root.querySelectorAll('[data-calc-' + name + ']').forEach((el) => { el.textContent = text })
  const splitInto = (seconds) => Math.min(120, Math.max(1, Math.round(seconds / state.secs)))
  const set = (key, raw) => {
    const value = typeof state[key] === 'number' || key === 'length' ? Number(raw) : raw
    if (Number.isNaN(value) || raw === '') return
    if (key === 'length') state.shots = splitInto(value)
    else if (key === 'secs') { const seconds = state.shots * state.secs; state.secs = value; state.shots = splitInto(seconds) }
    else if (key === 'shots') state.shots = Math.min(120, Math.max(1, Math.round(value)))
    else state[key] = value
    show()
  }
  const show = () => {
    const input = calculatorInput(state, data)
    const shown = describeEstimate(estimateFilm(input), input, data.words)
    put('total', shown.total); put('size', shown.size); put('rate', shown.rate); put('compare', shown.compare)
    root.querySelector('[data-calc-compare]').hidden = !shown.compare
    root.querySelector('[data-calc-lines]').replaceChildren(...shown.lines.map((line) => {
      const row = document.createElement('li')
      row.append(...[line.what, line.cost].map((text) => Object.assign(document.createElement('span'), { textContent: text })))
      return row
    }))
    root.querySelector('[data-when="versions"]').hidden = state.versions === 1
    root.querySelector('[data-when="draft"]').hidden = state.draft === 'none'
    root.querySelectorAll('button[data-set]').forEach((button) => {
      const current = button.dataset.set === 'length' ? state.shots * state.secs : state[button.dataset.set]
      button.setAttribute('aria-pressed', String(String(current) === button.value))
    })
    const shots = root.querySelector('#calc-shots')
    if (document.activeElement !== shots) shots.value = state.shots
  }
  root.addEventListener('click', (event) => {
    const button = event.target.closest('button[data-set]')
    if (button) set(button.dataset.set, button.value)
  })
  root.addEventListener('input', (event) => {
    const { set: key } = event.target.dataset
    if (key) set(key, event.target.value)
  })
  // 浏览器后退回来会记住上次选的模型，总价跟着它算。
  root.querySelectorAll('select[data-set]').forEach((select) => { state[select.dataset.set] = select.value })
  show()
})()`
}

export const costCalculatorCss = `
.calc { display: grid; grid-template-columns: minmax(0, 2fr) minmax(0, 1fr); gap: var(--space-4); margin-top: var(--space-4); }
.calc > .card { align-content: start; }
.calc-form, .calc-form .cols { gap: var(--space-4); }
.calc-row { display: grid; gap: var(--space-2); align-content: start; }
.calc-label { display: flex; justify-content: space-between; gap: var(--space-2); font: var(--type-caption); color: var(--fg-secondary); }
.page-hero .calc .jump { margin-top: 0; }
.page-hero .calc-result .actions { margin-top: var(--space-2); }
.calc .fold > .cols { padding-bottom: var(--space-3); }
.calc-result > [data-calc-total] { color: var(--fg-primary); }
.calc select.field { padding-inline: var(--space-2); }
.calc [data-calc-total], .calc-lines, .rate-table td { font-variant-numeric: tabular-nums; }
.calc-size { font: var(--type-caption); }
.calc-lines { display: grid; gap: var(--space-2); margin-block: var(--space-2); padding: var(--space-3) 0 0; border-top: 1px solid var(--border-subtle); list-style: none; font: var(--type-caption); }
.calc-lines li { display: flex; justify-content: space-between; gap: var(--space-3); }
.calc-lines li > :first-child { color: var(--fg-secondary); }
.calc-bar { flex: 1; display: grid; min-width: 0; font: var(--type-caption); color: var(--fg-secondary); }
.calc-bar strong { font: var(--type-body-strong); color: var(--fg-primary); }
.phonebar .calc-bar + .primary { flex: none; }
.rate-table :is(td, thead th:not(:first-child)) { text-align: right; }
@media (max-width: 960px) { .calc { grid-template-columns: minmax(0, 1fr); } }
@media (max-width: 760px) {
  .calc .jump .button { flex: 1 1 auto; padding-inline: var(--space-2); }
  .rate-table thead { display: none; }
  .rate-table tr { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: var(--space-2); padding: var(--space-3); border-bottom: 1px solid var(--border-subtle); }
  .rate-table tr:last-child { border-bottom: 0; }
  .rate-table :is(th, td) { display: block; padding: 0; border: 0; }
  .rate-table th { grid-column: 1 / span 2; }
  .rate-table td:nth-child(2) { white-space: nowrap; }
  .rate-table td:nth-child(2)::before { content: attr(data-head) ' '; }
  .rate-table td:nth-child(n + 3) { text-align: left; color: var(--fg-primary); }
  .rate-table td:nth-child(n + 3)::before { content: attr(data-head); display: block; color: var(--fg-secondary); }
}
`
