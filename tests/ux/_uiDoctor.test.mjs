// 走查里「等 doctor 好」的轮询必须真轮询：回放 12-17 复查夜跑 generation-scope-old-project 重载后那次
// （第一次 doctor 读不到窗口、ui.mjs 退出 1；新窗口出现后 doctor 才 ok）。用的是走查自己的 expect（Playwright）。
import { describe, expect as vitestExpect, it } from 'vitest'

import { expect } from './_assert.mjs'
import { doctorReady, doctorReportFromStdout } from './_uiDoctor.mjs'

/** 照 ui.mjs 的样子：doctor 不 ok 时进程退出 1，execFile 抛出的错误上带着 stdout（doctor 的 JSON）。 */
function exitOne(report, prefix = '') {
  const error = new Error('Command failed: node tests/ux/ui.mjs doctor')
  error.code = 1
  error.stdout = `${prefix}${JSON.stringify({ doctor: report }, null, 2)}\n`
  return error
}

function scriptedUi(steps) {
  const calls = []
  const ui = async (action) => {
    calls.push(action)
    const step = steps[Math.min(calls.length, steps.length) - 1]
    if (step instanceof Error) throw step
    return step
  }
  return { ui, calls }
}

const notReady = { ok: false, problems: ['读不到窗口：page.evaluate: Target page, context or browser has been closed'] }

describe('等 doctor 好的轮询', () => {
  it('旧案：重载后第一次 doctor 说读不到窗口（退出 1），轮询接着等，到新窗口好了才过', async () => {
    const { ui, calls } = scriptedUi([exitOne(notReady), exitOne(notReady), { doctor: { ok: true, problems: [] } }])
    await expect.poll(() => doctorReady(ui), { timeout: 5_000, intervals: [20] }).toBe(true)
    vitestExpect(calls).toHaveLength(3)
  })

  it('驱动根本没答（stdout 里没有 doctor）：照抛，不当成「还没好」一直等', async () => {
    const driverGone = new Error('Command failed: node tests/ux/ui.mjs doctor\n驱动没在跑')
    driverGone.stdout = ''
    const { ui, calls } = scriptedUi([driverGone])
    await vitestExpect(expect.poll(() => doctorReady(ui), { timeout: 2_000, intervals: [20] }).toBe(true)).rejects.toThrow(/驱动没在跑/)
    vitestExpect(calls).toHaveLength(1)
  })

  it('stdout 前面有「假供应商」那一行也读得出 doctor 报告；不是 doctor 的 JSON 读不出', () => {
    vitestExpect(doctorReportFromStdout(exitOne(notReady, '假供应商：apimart @ 127.0.0.1:5555\n').stdout)).toEqual(notReady)
    vitestExpect(doctorReportFromStdout('{"error":"unknown action: doctr"}')).toBeNull()
    vitestExpect(doctorReportFromStdout('')).toBeNull()
  })
})
