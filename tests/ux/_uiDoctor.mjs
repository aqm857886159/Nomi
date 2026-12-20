// 走查经 ui.mjs 问常驻驱动「准备好没有」（doctor）时，「不行」有两种：
// 驱动答了，doctor 说还没好：ui.mjs 退出 1，stdout 仍是 doctor 的 JSON（ui.mjs 末尾那行 process.exit(1)）；
// 驱动根本没答、命令本身出错：stdout 里没有 doctor 报告。
// 轮询里前一种是「还没好，接着等」，后一种照抛。以前写成 `async () => (await ui('doctor')).doctor.ok`，前一种也抛；
// Playwright 的 expect.poll 不接回调抛出的异常，一抛整个轮询就结束，写着轮询其实只问了一次。

/** 从 ui.mjs 的 stdout 里读 doctor 报告；没有就返回 null。stdout 前面可能先有一行「假供应商：…」。 */
export function doctorReportFromStdout(stdout) {
  const text = String(stdout ?? '')
  const start = text.search(/^\{/m)
  if (start < 0) return null
  try {
    const report = JSON.parse(text.slice(start)).doctor
    return report && typeof report.ok === 'boolean' ? report : null
  } catch {
    return null
  }
}

/**
 * 给 expect.poll 用：doctor ok 回 true；doctor 答了「还没好」回 false，让轮询接着等；别的失败照抛。
 * @param {(action: 'doctor') => unknown} ui 调 ui.mjs 的函数（同步、异步都行），成功时返回解析好的 JSON，失败时抛出带 stdout 的错误
 */
export async function doctorReady(ui) {
  try {
    return (await ui('doctor')).doctor.ok === true
  } catch (error) {
    if (doctorReportFromStdout(error?.stdout)?.ok === false) return false
    throw error
  }
}
