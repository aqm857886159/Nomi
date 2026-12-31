// 手机底部那条：最要紧的一两个按钮一直够得着，滚到下载条就收走。模型页和提示词单条页共用。
// 给了 `after`（页头里的按钮那一排），就等它滚出去再出来；不给就一直在。
export const renderPhonebar = ({ html, after = '', board = '' }) =>
  `<div class="phonebar${after ? '' : ' is-stuck'}" data-phonebar${after ? ` data-after="${after}"` : ''}${board ? ` data-board="${board}"` : ''}>${html}</div>`

export function phonebarJs() {
  return `(() => {
  const bar = document.querySelector('[data-phonebar]')
  if (!bar) return
  const first = bar.dataset.after ? document.querySelector('[data-board="' + bar.dataset.after + '"]') : null
  if (bar.dataset.after && !first) return
  const band = document.querySelector('.download-band')
  const sync = () => {
    const started = !first || first.getBoundingClientRect().bottom < 0
    const atBand = band ? band.getBoundingClientRect().top < window.innerHeight - 24 : false
    bar.classList.toggle('is-stuck', started && !atBand)
  }
  sync()
  window.addEventListener('scroll', sync, { passive: true })
  window.addEventListener('resize', sync, { passive: true })
})()`
}
