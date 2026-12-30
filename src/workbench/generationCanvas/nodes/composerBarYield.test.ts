import { describe, expect, it } from 'vitest'
import { COMPOSER_FIT_MARGIN, COMPOSER_YIELD_NONE, composerBarLines, composerRulerOrder, composerRulerSlots, composerYieldPick, type ComposerBarMeasure, type ComposerYieldStep } from './composerBarYield'

// 重要性清单的顺序（钮上的字 > 方式名 > 摘要从后往前的整值 > 状态小标；模型名永远写全，一行放不下就折两行）只在这里钉住：
// 真窗口 G2–G4 / G6 只判「不多让」，把方式名和摘要调个个儿，两边都还是绿的（2026-11-22 反例①实测）；
// 12-16 验收：钮上的字是主按钮的标签，别的格还能收时它不许先收（1280 默认窗口图片镜只剩「↑」）。
// 量具：每件按固定宽算，每一行 ≤ 预算 − 半像素就算放得下——和底栏一样只看自己的宽。两行 = [身份（模型 + 方式）, 后半组]。
const WIDTH = { model: 100, mode: 50, summary: [90, 60, 30], send: 40, cost: 25, status: 40 }
const lineWidths = (step: ComposerYieldStep, hasStatus: boolean, hasCost = false): number[] => {
  const identity = WIDTH.model + (step.modeIconOnly ? 0 : WIDTH.mode)
  const tail = WIDTH.summary[step.summaryIndex]! + (step.sendIconOnly ? 0 : WIDTH.send + (hasCost && !step.sendCostHidden ? WIDTH.cost : 0)) + (hasStatus && !step.statusIconOnly ? WIDTH.status : 0)
  return step.wrapped ? [identity, tail] : [identity + tail]
}
const pick = (budget: number, statusCollapsible = false, costCollapsible = false) => composerYieldPick({ sendCollapsible: true, costCollapsible, modeCollapsible: true, statusCollapsible, summaryCandidates: 3, lines: (step) => lineWidths(step, statusCollapsible, costCollapsible), available: budget })
const shape = (step: ComposerYieldStep) => ({ mode: !step.modeIconOnly, summaryIndex: step.summaryIndex, send: !step.sendIconOnly, status: !step.statusIconOnly, wrapped: step.wrapped })

describe('composerYieldPick 按重要性清单放回', () => {
  it('全收一行还放不下就折两行，两行各按自己的宽放回（模型名不省略）', () => {
    // 全收一行 130 > 128.5 → 两行 [100, 30]；钮上的字 → 后半组 70 放得下；方式名 → 身份 150 放不下；摘要两个值 → 100 放得下；三个值 130 放不下
    expect(shape(pick(129))).toEqual({ mode: false, summaryIndex: 1, send: true, status: true, wrapped: true })
  })

  it('名字单独比整条还宽：身份那一行只许是全收时的宽，后半组照样按整条宽放回', () => {
    // 两行 [100, 30]、整条 80：身份行上限 100（名字在格内折），方式名 +50 放不下；后半组钮上的字 70 放得下，摘要再多一个值 100 放不下
    expect(shape(pick(80))).toEqual({ mode: false, summaryIndex: 2, send: true, status: true, wrapped: true })
  })

  it('钮上的字先于方式名放回（两样只放得下一样时留钮上的字）', () => {
    // 全收 130；钮上的字 +40 = 170 放得下；之后方式名 +50 = 220 放不下
    expect(shape(pick(190))).toEqual({ mode: false, summaryIndex: 2, send: true, status: true, wrapped: false })
  })

  it('方式名先于任何一个摘要值放回（两样只放得下一样时留方式名）', () => {
    // 钮上的字 170 → 方式名 220 放得下 → 摘要多一个值 +30 = 250 放不下
    expect(shape(pick(240))).toEqual({ mode: true, summaryIndex: 2, send: true, status: true, wrapped: false })
  })

  it('放不下的那件跳过，后面放得下的照样放回', () => {
    // 钮上的字 170 → 方式名 220 放不下 → 摘要两个值 200 放得下
    expect(shape(pick(205))).toEqual({ mode: false, summaryIndex: 1, send: true, status: true, wrapped: false })
  })

  it('钮上的约价排在字后面、方式名前面放回；没价可印的底栏不受影响', () => {
    const priced = (budget: number) => { const step = pick(budget, false, true); return { ...shape(step), cost: !step.sendCostHidden } }
    // 全收 130；字 +40 = 170 放得下；价 +25 = 195 放不下 190；方式名 220 也放不下
    expect(priced(190)).toEqual({ mode: false, summaryIndex: 2, send: true, cost: false, status: true, wrapped: false })
    // 价 195 放得下 → 方式名 245 放不下 → 摘要两个值 225 放不下
    expect(priced(222)).toEqual({ mode: false, summaryIndex: 2, send: true, cost: true, status: true, wrapped: false })
    expect(pick(190).sendCostHidden).toBe(false)
  })

  it('状态小标最后放回：别的都放得下它才展开', () => {
    // 带小标的全收 130（小标收成图标）；其余都放回 = 280；再放小标 +40 = 320（每一行留半像素余量）
    expect(shape(pick(280.5, true))).toMatchObject({ mode: true, send: true, summaryIndex: 0, status: false })
    expect(shape(pick(320, true)).status).toBe(false)
    expect(shape(pick(320.5, true)).status).toBe(true)
  })

  it('全放得下就一件都不收', () => {
    expect(pick(1000)).toEqual(COMPOSER_YIELD_NONE)
  })

  it('锁单行（allowWrap: false）：宽不够也绝不折两行，优先把圆钮约价收进悬停省出宽度', () => {
    const hudLines = (s: ComposerYieldStep) => [290 + (s.modeIconOnly ? 0 : 50) + WIDTH.summary[s.summaryIndex]! + (s.sendCostHidden ? 30 : 104) + 160]
    const extreme = composerYieldPick({
      sendCollapsible: false, costCollapsible: true, modeCollapsible: true, statusCollapsible: false, summaryCandidates: 3,
      lines: hudLines, available: 574, allowWrap: false,
    })
    expect(extreme).toEqual({ sendIconOnly: false, sendCostHidden: true, modeIconOnly: false, statusIconOnly: false, summaryIndex: 2, wrapped: false })
    const roomy = composerYieldPick({
      sendCollapsible: false, costCollapsible: true, modeCollapsible: true, statusCollapsible: false, summaryCandidates: 3,
      lines: hudLines, available: 620, allowWrap: false,
    })
    expect(roomy).toEqual({ sendIconOnly: false, sendCostHidden: false, modeIconOnly: true, statusIconOnly: false, summaryIndex: 1, wrapped: false })
  })

  it('一行放得下就不折：逐宽扫，折行只出现在全收一行也放不下的宽（留半像素余量，宁可多折不让浏览器替我们折）', () => {
    for (let budget = 60; budget <= 400; budget += 0.25) {
      expect(pick(budget).wrapped).toBe(lineWidths({ ...COMPOSER_YIELD_NONE, sendIconOnly: true, modeIconOnly: true, summaryIndex: 2 }, false)[0]! > budget - COMPOSER_FIT_MARGIN)
    }
  })
})

// 量具尺子的先后和整条宽的算式各只有一份：底栏挑样子、校准走查对照真画宽都从这里取（2026-12-17 夜跑：
// #2002 在尺子末尾加了模型名、方式格收起多省一个小箭头，走查按位置数尺子、自己抄的算式没跟上，整页红）。
describe('composerRulerOrder / composerRulerSlots 同一份先后', () => {
  it('排出去再拆回来，名字对得上（摘要几档都一样）', () => {
    for (const summaries of [['a'], ['a · b', 'b'], ['a · b · c', 'b · c', 'c', '']]) {
      const slots = { summaries, mode: 'mode', send: 'send', cost: 'cost', model: 'model' }
      expect(composerRulerSlots(composerRulerOrder(slots))).toEqual(slots)
    }
  })

  it('格数不够一档摘要 + 四格就报错，不猜', () => {
    expect(() => composerRulerSlots(['mode', 'send', 'cost', 'model'])).toThrow(/needs at least one summary/)
  })
})

describe('composerBarLines 按样子算每一行要多宽', () => {
  const FRAME = { label: 36, icon: 28 }
  const measure: ComposerBarMeasure = {
    identity: 200,
    modeDelta: 70,
    summary: { frame: 20, candidates: [120, 80, 30] },
    send: { label: 50, cost: 0 },
    fixed: 40,
    rowGap: 6,
    status: (iconOnly) => (iconOnly ? 28 : 60),
  }
  it('一行 = 身份 + 行缝 + 摘要外框 + 第 0 档 + 钮上的字 + 外框 + 其余 + 小标', () => {
    expect(composerBarLines(measure, COMPOSER_YIELD_NONE, FRAME)).toEqual([200 + 6 + 20 + 120 + 50 + 36 + 40 + 60])
  })

  it('两行 = [身份, 后半组]，不算行缝', () => {
    expect(composerBarLines(measure, { ...COMPOSER_YIELD_NONE, wrapped: true }, FRAME)).toEqual([200, 20 + 120 + 50 + 36 + 40 + 60])
    expect(composerBarLines(measure, { ...COMPOSER_YIELD_NONE, wrapped: true, modeIconOnly: true }, FRAME)).toEqual([130, 20 + 120 + 50 + 36 + 40 + 60])
  })

  it('每一件收起各自省下自己那份', () => {
    const [full] = composerBarLines(measure, COMPOSER_YIELD_NONE, FRAME)
    const line = (patch: Partial<ComposerYieldStep>) => composerBarLines(measure, { ...COMPOSER_YIELD_NONE, ...patch }, FRAME)[0]!
    expect(full! - line({ modeIconOnly: true })).toBe(70)
    expect(full! - line({ summaryIndex: 2 })).toBe(90)
    expect(full! - line({ sendIconOnly: true })).toBe(50 + 36 - 28)
    expect(full! - line({ statusIconOnly: true })).toBe(32)
  })

  it('约价跟着钮上的字走：收价省价那一格，收字两样一起省', () => {
    const priced: ComposerBarMeasure = { ...measure, send: { label: 50, cost: 33 } }
    const line = (patch: Partial<ComposerYieldStep>) => composerBarLines(priced, { ...COMPOSER_YIELD_NONE, ...patch }, FRAME)[0]!
    expect(line({}) - line({ sendCostHidden: true })).toBe(33)
    expect(line({}) - line({ sendIconOnly: true, sendCostHidden: true })).toBe(50 + 36 + 33 - 28)
  })

  it('可收价的画布圆钮按完整胶囊宽 / 纯圆钮宽算，不读活 DOM 防震荡', () => {
    const roundPriced: ComposerBarMeasure = { ...measure, send: { roundCost: 98, icon: 30 }, status: () => 0 }
    const full = composerBarLines(roundPriced, COMPOSER_YIELD_NONE, FRAME)[0]!
    const hidden = composerBarLines(roundPriced, { ...COMPOSER_YIELD_NONE, sendCostHidden: true }, FRAME)[0]!
    expect(full - hidden).toBe(68)
  })

  it('钮上没字（不可收）按它本来占的宽，没有摘要就不算摘要', () => {
    const bare: ComposerBarMeasure = { ...measure, summary: null, send: { occupied: 30 }, status: () => 0 }
    expect(composerBarLines(bare, { ...COMPOSER_YIELD_NONE, sendIconOnly: true }, FRAME)).toEqual([200 + 6 + 30 + 40])
  })
})
