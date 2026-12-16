import { describe, expect, it } from 'vitest'
import { COMPOSER_YIELD_NONE, composerYieldPick, type ComposerYieldStep } from './composerBarYield'

// 重要性清单的顺序（模型名 > 钮上的字 > 方式名 > 摘要从后往前的整值 > 状态小标）只在这里钉住：
// 真窗口 G2–G4 / G6 只判「不多让」，把方式名和摘要调个个儿，两边都还是绿的（2026-11-22 反例①实测）；
// 12-16 验收：钮上的字是主按钮的标签，别的格还能收时它不许先收（1280 默认窗口图片镜只剩「↑」）。
// 量具：每件按固定宽算，整条 ≤ 预算就算放得下——和底栏一样只看自己的宽。
const WIDTH = { model: 100, modelEllipsis: 60, mode: 50, summary: [90, 60, 30], send: 40, status: 40 }
const width = (step: ComposerYieldStep, hasStatus: boolean) =>
  (step.modelEllipsis ? WIDTH.modelEllipsis : WIDTH.model)
  + (step.modeIconOnly ? 0 : WIDTH.mode)
  + WIDTH.summary[step.summaryIndex]
  + (step.sendIconOnly ? 0 : WIDTH.send)
  + (hasStatus && !step.statusIconOnly ? WIDTH.status : 0)
const pick = (budget: number, statusCollapsible = false) => composerYieldPick({ sendCollapsible: true, modeCollapsible: true, statusCollapsible, summaryCandidates: 3, fits: (step) => width(step, statusCollapsible) <= budget })
const shape = (step: ComposerYieldStep) => ({ mode: !step.modeIconOnly, summaryIndex: step.summaryIndex, send: !step.sendIconOnly, status: !step.statusIconOnly, modelEllipsis: step.modelEllipsis })

describe('composerYieldPick 按重要性清单放回', () => {
  it('模型名都放不下就全收，后面一样都不放', () => {
    expect(shape(pick(129))).toEqual({ mode: false, summaryIndex: 2, send: false, status: true, modelEllipsis: true })
  })

  it('钮上的字先于方式名放回（两样只放得下一样时留钮上的字）', () => {
    // 全收 130；钮上的字 +40 = 170 放得下；之后方式名 +50 = 220 放不下
    expect(shape(pick(190))).toEqual({ mode: false, summaryIndex: 2, send: true, status: true, modelEllipsis: false })
  })

  it('方式名先于任何一个摘要值放回（两样只放得下一样时留方式名）', () => {
    // 钮上的字 170 → 方式名 220 放得下 → 摘要多一个值 +30 = 250 放不下
    expect(shape(pick(240))).toEqual({ mode: true, summaryIndex: 2, send: true, status: true, modelEllipsis: false })
  })

  it('放不下的那件跳过，后面放得下的照样放回', () => {
    // 钮上的字 170 → 方式名 220 放不下 → 摘要两个值 200 放得下
    expect(shape(pick(205))).toEqual({ mode: false, summaryIndex: 1, send: true, status: true, modelEllipsis: false })
  })

  it('状态小标最后放回：别的都放得下它才展开', () => {
    // 带小标的全收 130（小标收成图标）；其余都放回 = 280；再放小标 +40 = 320
    expect(shape(pick(280, true))).toMatchObject({ mode: true, send: true, summaryIndex: 0, status: false })
    expect(shape(pick(319, true)).status).toBe(false)
    expect(shape(pick(320, true)).status).toBe(true)
  })

  it('全放得下就一件都不收', () => {
    expect(pick(1000)).toEqual(COMPOSER_YIELD_NONE)
  })
})
