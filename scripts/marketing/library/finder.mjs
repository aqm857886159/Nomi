// 库页的「搜字 + 选小类」：提示词类目页和模型库用同一份。不开脚本时全部露着，搜索框和小类钮不出来。
import { escapeAttr, escapeText } from '../shell.mjs'

/** 搜索框和一排小类钮。`anchors` 开着时每颗钮带同名 id，`页面#video` 打开就停在这一类。 */
export function renderFinder({ search, picks = [], picksLabel, anchors = false }) {
  const buttons = picks.map((pick) => `<button type="button" class="button"${anchors && pick.id ? ` id="${escapeAttr(pick.id)}"` : ''} data-kind-pick="${escapeAttr(pick.id)}" aria-pressed="${pick.id === ''}">${escapeText(pick.label)}${pick.count != null ? `<span data-count-of="${escapeAttr(pick.id)}">${pick.count}</span>` : ''}</button>`).join('')
  return `<input type="search" class="field" hidden aria-label="${escapeAttr(search)}" placeholder="${escapeAttr(search)}" enterkeyhint="search" />
      ${picks.length ? `<div class="jump" role="group" hidden aria-label="${escapeAttr(picksLabel)}">${buttons}</div>` : ''}`
}

/** 筛选结果为空时那一句和「全部显示」。 */
export const renderFinderEmpty = ({ empty, showAll }) =>
  `<div class="finder-empty" data-finder-empty hidden><p>${escapeText(empty)}</p><button class="button" type="button">${escapeText(showAll)}</button></div>`

/**
 * 筛的是带 `data-find` 的卡；一组卡全被筛掉时连组一起收起。
 * `data-find-more` 是弱一档的词（卡所在那一类的名字和说明）：也搜得到，排在标题、说明直接写着的后面。
 * 表单带 `data-find-body="网址"` 时还搜正文（`{ 卡的链接: 正文 }`），排在最后；点进搜索框才去取，不拖首屏。
 * `data-count-of="类"` 的数字（钮上的、标题里的）在搜的时候跟着结果走（类＝卡的 data-kind，或外层的 data-find-group；
 * 空串＝全部）；一条都搜不到的那一类写 0、点不动。清空后还原。带 `data-uncounted` 的卡（别的库的入口卡）不计数。
 */
export const FINDER_JS = `(() => {
  const root = document.querySelector('[data-finder]')
  if (!root) return
  const field = root.querySelector('input')
  const picks = [...root.querySelectorAll('[data-kind-pick]')]
  const cards = [...document.querySelectorAll('[data-find]')]
  const grids = [...new Set(cards.map((card) => card.parentElement))]
  const empty = document.querySelector('[data-finder-empty]')
  let kind = ''
  const counts = [...document.querySelectorAll('[data-count-of]')].map((el) => ({ el, key: el.dataset.countOf, all: el.textContent }))
  const groupOf = (card) => card.closest('[data-find-group]')?.dataset.findGroup ?? card.dataset.kind
  let bodies = null
  let asked = false
  const loadBodies = () => {
    if (asked || !root.dataset.findBody) return
    asked = true
    fetch(root.dataset.findBody).then((response) => response.ok ? response.json() : Promise.reject(response.status))
      .then((data) => { bodies = data; apply() }).catch(() => { asked = false })
  }
  const words = () => field.value.toLowerCase().replace(/(\\d)\\s+(?=秒|s\\b)/g, '$1').split(/\\s+/).filter(Boolean)
  // 「5秒」不能连「15秒」一起搜出来。
  const has = (find, word) => /^\\d+(秒|s)$/.test(word) ? new RegExp('(^|\\\\D)' + word).test(find) : find.includes(word)
  // 从单条页退回来，搜的词和选的小类还在。
  const remember = () => history.replaceState({ ...history.state, find: field.value, kind }, '')
  const fromHash = () => picks.find((pick) => pick.id && '#' + pick.id === location.hash)?.dataset.kindPick
  const recall = () => { field.value = history.state?.find ?? field.value; kind = history.state?.kind ?? fromHash() ?? kind; if (field.value) loadBodies(); apply() }
  const apply = () => {
    const wanted = words()
    let shown = 0
    const matched = []
    for (const card of cards) {
      const { find, findMore } = card.dataset
      const body = bodies?.[card.getAttribute('href')]
      const near = (term) => has(find, term) || (findMore != null && has(findMore, term))
      const word = (term) => near(term) || (body != null && has(body, term))
      const found = wanted.every(word)
      if (found) matched.push(card)
      const hit = found && (!kind || card.dataset.kind === kind)
      card.hidden = !hit
      if (hit) shown += 1
      if (findMore != null) {
        const title = card.querySelector('h3')?.textContent.toLowerCase() ?? ''
        card.style.order = !wanted.length ? '' : wanted.every((term) => has(title, term)) ? 0 : wanted.every((term) => has(find, term)) ? 1 : wanted.every(near) ? 2 : 3
      }
    }
    const numberOf = (key) => matched.filter((card) => !('uncounted' in card.dataset) && (!key || groupOf(card) === key)).length
    for (const { el, key, all } of counts) el.textContent = wanted.length ? numberOf(key) : all
    for (const control of document.querySelectorAll('[data-kind-pick], [data-stage-anchor]')) {
      const key = control.dataset.kindPick ?? control.dataset.stageAnchor
      const off = Boolean(wanted.length && key) && !numberOf(key)
      if (control.tagName === 'BUTTON') control.disabled = off
      else control.setAttribute('aria-disabled', String(off))
    }
    for (const grid of grids) grid.hidden = ![...grid.children].some((card) => !card.hidden)
    for (const pick of picks) pick.setAttribute('aria-pressed', String(pick.dataset.kindPick === kind))
    empty.hidden = shown > 0
  }
  field.addEventListener('focus', loadBodies)
  field.addEventListener('input', () => { loadBodies(); apply(); remember() })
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
