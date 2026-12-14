import { canvasFitViewButton, canvasZoomPercent, collapseAgentPanel } from './_shell.mjs'
import { panCanvasUntilInside, waitForCanvasViewportSettled } from './_canvasHit.mjs'
import { stationTimeout } from './_station-budget.mjs'

/** 按钮此刻在不在视口里、禁没禁用、中心点上是不是它自己（被别的元素盖着 = 真鼠标点不到）。 */
export function readButtonReach(button) {
  return button.evaluateAll((matches) => {
    if (matches.length !== 1) return { matchCount: matches.length, hitIsButton: false, error: `按钮定位器匹配 ${matches.length} 个元素` }
    const [element] = matches
    const rect = element.getBoundingClientRect()
    const top = rect.width > 0 && rect.height > 0
      ? document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2)
      : null
    const describe = (el) => (el ? `${el.tagName.toLowerCase()}.${String(el.className).slice(0, 60)}${el.getAttribute('aria-label') ? ` [${el.getAttribute('aria-label')}]` : ''}` : null)
    return {
      rect: { x: Math.round(rect.x), y: Math.round(rect.y), w: Math.round(rect.width), h: Math.round(rect.height) }, viewport: { w: innerWidth, h: innerHeight },
      disabled: element.disabled, hitIsButton: Boolean(top && (top === element || element.contains(top))), hitElement: describe(top),
    }
  }).catch((error) => ({ error: String(error?.message ?? error), hitIsButton: false }))
}

/** 手动全览只框节点。生成框反向缩放，缩小控件被遮时点空白还会取消选中、卸载生成框。 */
export async function bringButtonIntoReach(win, button, label) {
  const steps = []
  await collapseAgentPanel(win)
  let state = await readButtonReach(button)
  // Fit can remount a virtualized card or clear an overlapping card at high zoom.
  // Only use the dock if it can be clicked without deselecting the target.
  if (state.matchCount === 0 || (!state.disabled && !state.hitIsButton && state.hitElement)) {
    const fit = canvasFitViewButton(win)
    const fitState = await readButtonReach(fit)
    if (fitState.hitIsButton && !fitState.disabled) {
      await fit.click({ timeout: stationTimeout() })
      await waitForCanvasViewportSettled(win)
      steps.push('fit-view')
      state = await readButtonReach(button)
    }
  }
  if (!state.error && !state.disabled && !state.hitIsButton) {
    const pan = await panCanvasUntilInside(win, button)
    steps.push(`pan (${pan.step})`)
    state = await readButtonReach(button)
  }
  if (state.error || state.disabled || !state.hitIsButton) {
    throw new Error(`点不到「${label}」：${state.error ?? (state.disabled ? '禁用' : state.hitElement ?? '视口外')}；${JSON.stringify({ steps, state })}`)
  }
  return { ...state, steps, zoom: await canvasZoomPercent(win).catch(() => null) }
}
