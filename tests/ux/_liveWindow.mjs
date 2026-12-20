// 「此刻要操作的 Nomi 窗口」的唯一主人：常驻驱动（ui-driver.mjs）和体验巡检（ux-audit-sweep.walk.mjs）都从这里取。
// 打开项目、按 Ctrl/Cmd+R 重载都会换窗口：旧窗口先关，新窗口过一会儿才出现，这段空档里没有活窗口。
// 以前空档里直接交出已经关掉的旧窗口，命令落在死窗口上：12-17 复查夜跑里 generation-scope-old-project 重载后，
// doctor 读的是关掉的窗口，报「读不到窗口」；新窗口其实 1 秒后就出现了。
// 现在空档里先等下一个窗口（有上限），等不到就交 null，由调用方明说「没有活窗口」，不拿关掉的窗口顶上。

/** 等下一个窗口的上限。重载换窗口在夜跑里约 1 秒；上限给足慢机器，又不至于让真没窗口的情况拖很久。 */
export const WINDOW_HANDOFF_TIMEOUT_MS = 15_000

const urlOf = (win) => { try { return win.url() } catch { return '' } }

/** 从活窗口里挑：优先打开了项目的 studio 窗口（hash 含 projectId），再是项目库 / 起始页，最后取最新的。没有活窗口返回 null。 */
export function pickLiveWin(windows) {
  const live = windows.filter((win) => !win.isClosed())
  if (live.length === 0) return null
  return live.find((win) => /projectId=/.test(urlOf(win)))
    ?? live.find((win) => /studio|library|#\//.test(urlOf(win)))
    ?? live[live.length - 1]
}

/**
 * 取活窗口；此刻一个都没有时等下一个窗口出现、等它的文档加载完，合计最多 timeoutMs。
 * 先同步看一眼再同步挂上监听，中间没有 await，不会漏掉恰好在两步之间出现的窗口。
 * @param {{ windows(): any[], waitForEvent(event: 'window', options: { timeout: number }): Promise<unknown> }} app
 * @returns {Promise<{ win: any | null, waitedMs: number }>}
 */
export async function awaitLiveWin(app, { timeoutMs = WINDOW_HANDOFF_TIMEOUT_MS } = {}) {
  const now = pickLiveWin(app.windows())
  if (now) return { win: now, waitedMs: 0 }
  const startedAt = Date.now()
  const left = () => Math.max(1, timeoutMs - (Date.now() - startedAt))
  // 到点没来、应用整个退出：都落到下面 pickLiveWin 返回 null，由调用方报「没有活窗口」。
  await app.waitForEvent('window', { timeout: timeoutMs }).catch(() => {})
  const win = pickLiveWin(app.windows())
  // 刚出现的窗口还在导航，马上 evaluate 会撞上「执行上下文已销毁」；等文档加载完再交出去（同一个上限内）。
  if (win) await win.waitForLoadState('domcontentloaded', { timeout: left() }).catch(() => {})
  return { win, waitedMs: Date.now() - startedAt }
}

export const noLiveWindowMessage = (waitedMs) => `没有活窗口：等了 ${(waitedMs / 1000).toFixed(1)} 秒也没有新窗口出现`

/** 一定要拿到活窗口：等过换窗口的空档还没有，就抛「没有活窗口」，不交 null、不交关掉的窗口。 */
export async function requireLiveWin(app, options) {
  const { win, waitedMs } = await awaitLiveWin(app, options)
  if (!win) throw new Error(noLiveWindowMessage(waitedMs))
  return win
}
