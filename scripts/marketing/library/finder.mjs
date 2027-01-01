// 库页的「搜字 + 选小类」：提示词类目页和模型库用同一份。不开脚本时全部露着，搜索框和小类钮不出来。
import { escapeAttr, escapeText } from '../shell.mjs'

/** 搜索框和一排小类钮。`anchors` 开着时每颗钮带同名 id，`页面#video` 打开就停在这一类。 */
export function renderFinder({ search, picks = [], picksLabel, anchors = false }) {
  const buttons = picks.map((pick) => `<button type="button" class="button"${anchors && pick.id ? ` id="${escapeAttr(pick.id)}"` : ''} data-kind-pick="${escapeAttr(pick.id)}" aria-pressed="${pick.id === ''}">${escapeText(pick.label)}${pick.count != null ? `<span>${pick.count}</span>` : ''}</button>`).join('')
  return `<input type="search" class="field" hidden aria-label="${escapeAttr(search)}" placeholder="${escapeAttr(search)}" enterkeyhint="search" />
      ${picks.length ? `<div class="jump" role="group" hidden aria-label="${escapeAttr(picksLabel)}">${buttons}</div>` : ''}`
}

/** 筛选结果为空时那一句和「全部显示」。 */
export const renderFinderEmpty = ({ empty, showAll }) =>
  `<div class="finder-empty" data-finder-empty hidden><p>${escapeText(empty)}</p><button class="button" type="button">${escapeText(showAll)}</button></div>`

/** 筛的是带 `data-find` 的卡；一组卡全被筛掉时连组一起收起。 */
export const FINDER_JS = `(() => {
  const root = document.querySelector('[data-finder]')
  if (!root) return
  const field = root.querySelector('input')
  const picks = [...root.querySelectorAll('[data-kind-pick]')]
  const cards = [...document.querySelectorAll('[data-find]')]
  const grids = [...new Set(cards.map((card) => card.parentElement))]
  const empty = document.querySelector('[data-finder-empty]')
  let kind = ''
  const words = () => field.value.toLowerCase().replace(/(\\d)\\s+(?=秒|s\\b)/g, '$1').split(/\\s+/).filter(Boolean)
  // 「5秒」不能连「15秒」一起搜出来。
  const has = (find, word) => /^\\d+(秒|s)$/.test(word) ? new RegExp('(^|\\\\D)' + word).test(find) : find.includes(word)
  // 从单条页退回来，搜的词和选的小类还在。
  const remember = () => history.replaceState({ ...history.state, find: field.value, kind }, '')
  const fromHash = () => picks.find((pick) => pick.id && '#' + pick.id === location.hash)?.dataset.kindPick
  const recall = () => { field.value = history.state?.find ?? field.value; kind = history.state?.kind ?? fromHash() ?? kind; apply() }
  const apply = () => {
    const wanted = words()
    let shown = 0
    for (const card of cards) {
      const hit = (!kind || card.dataset.kind === kind) && wanted.every((word) => has(card.dataset.find, word))
      card.hidden = !hit
      if (hit) shown += 1
    }
    for (const grid of grids) grid.hidden = ![...grid.children].some((card) => !card.hidden)
    for (const pick of picks) pick.setAttribute('aria-pressed', String(pick.dataset.kindPick === kind))
    empty.hidden = shown > 0
  }
  field.addEventListener('input', () => { apply(); remember() })
  root.addEventListener('submit', (event) => event.preventDefault())
  root.addEventListener('click', (event) => {
    const pick = event.target.closest('[data-kind-pick]')
    if (!pick) return
    kind = pick.dataset.kindPick
    apply()
    remember()
  })
  empty.querySelector('button').addEventListener('click', () => { field.value = ''; kind = ''; apply(); remember(); field.focus() })
  window.addEventListener('hashchange', () => { kind = fromHash() ?? kind; apply(); remember() })
  for (const part of root.querySelectorAll('[hidden]')) part.hidden = false
  window.addEventListener('pageshow', recall)
})()`
