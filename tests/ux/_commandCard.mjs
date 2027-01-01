// 走查里命令卡的唯一主人。命令卡 = 卡上摆着要运行的原文，按「运行」就是在这台电脑上真跑那一句。
// 走查一律不按：要按的那一条必须先用 `allowCommandOnce` 逐字写明。别的脚本不管怎么按（选择器、坐标、`el.click()`），
// 页面里这道闸都拦下、替它点「取消」、记一笔，这一趟按失败退出。装在唯一的启动器里，脚本绕不过去。

/** 页面里拦下一次时打的那一行，开头是它。 */
export const REFUSED_MARK = '[walk-command-card-refused]'

/** 注进页面的闸。只带函数体过去，所以不能引用模块里的任何东西。 */
export function commandCardGuardInPage(mark) {
  if (window.__nomiWalkCommandGuard) return
  const guard = window.__nomiWalkCommandGuard = { allowed: [], refused: [] }
  window.addEventListener('click', (event) => {
    const button = event.target?.closest?.('[data-v4-control="confirm"]')
    const card = button?.closest('[data-v4-block="intervention"]')
    const command = card?.querySelector('[data-v4-command-text="true"]')?.textContent
    if (command == null) return
    const at = guard.allowed.indexOf(command)
    if (at >= 0) { guard.allowed.splice(at, 1); return }
    event.preventDefault()
    event.stopImmediatePropagation()
    guard.refused.push(command)
    console.warn(`${mark} ${command}`)
    card.querySelector('[data-v4-control="slot-dismiss"]')?.click()
  }, true)
}

/** 启动器用：给这个 App 的每个页面装闸；拦下过一次，这一趟就按失败退出（脚本自己 `exit(0)` 也改不回来）。 */
export async function installCommandCardGuard(win) {
  const context = win.context()
  context.on('console', (message) => {
    const text = message.text()
    if (!text.startsWith(REFUSED_MARK)) return
    console.error(`[walk] 有脚本按了命令卡的「运行」，已拦下并取消，这一趟记失败：${text.slice(REFUSED_MARK.length).trim()}`)
    process.once('exit', () => { process.exitCode = 1 })
  })
  await context.addInitScript(commandCardGuardInPage, REFUSED_MARK)
  await win.evaluate(commandCardGuardInPage, REFUSED_MARK)
}

/** 走查要真跑某一条命令时先写明原文（逐字相同才放行，用一次作废）。 */
export async function allowCommandOnce(win, command) {
  await win.evaluate((text) => window.__nomiWalkCommandGuard.allowed.push(text), command)
}

/** 驱动脚本碰到介入卡先问它：是命令卡就点「取消」、交回原文（记断点用）；不是就回 null，照原来的路走。 */
export async function refuseCommandCard(card) {
  const shown = card.locator('[data-v4-command-text="true"]')
  if (!await shown.count()) return null
  const command = await shown.first().textContent()
  await card.locator('[data-v4-control="slot-dismiss"]').click()
  return command
}
