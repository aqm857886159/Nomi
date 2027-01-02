// 生成框（画布节点下面那张参数卡）的屏幕宽只有一个家：nodeSizing.ts 的 NODE_COMPOSER_WIDTH。
// 走查从源文件读，不再各抄一份数——11-14 从 560 加宽到 600 时三条走查都写死过。
import fs from 'node:fs'

export const NODE_COMPOSER_WIDTH = (() => {
  const source = fs.readFileSync(new URL('../../src/workbench/generationCanvas/nodes/nodeSizing.ts', import.meta.url), 'utf8')
  const match = /export const NODE_COMPOSER_WIDTH = (\d+)/.exec(source)
  if (!match) throw new Error('nodeSizing.ts 里找不到 NODE_COMPOSER_WIDTH')
  return Number(match[1])
})()

/** 在浏览器中独立量摘要槽剩余空间，核对明确选过的画幅是否真的需要让位。 */
export function readSummaryFit(button) {
  const slot = button?.closest('[data-parameter-summary-slot]')
  if (!slot) return null
  const text = button.textContent.trim()
  const title = button.title
  const style = getComputedStyle(button)
  const ruler = new OffscreenCanvas(1, 1).getContext('2d')
  ruler.font = [style.fontWeight, style.fontSize, style.fontFamily].join(' ')
  const extra = ruler.measureText(title).width - ruler.measureText(text).width
  const spare = parseFloat(getComputedStyle(slot).width) - parseFloat(style.width)
  return { text, title, extra, spare }
}

export function matchesExplicitAspect(summary, ratio, remaining) {
  const full = `${ratio} · ${remaining}`
  // 浏览器折行前保留半像素余量；只能退掉整个画幅，悬停始终有全文。
  return summary?.title === full && (summary.text === full || (summary.text === remaining && summary.extra > summary.spare - 0.5))
}
