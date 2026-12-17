import { describe, expect, it } from 'vitest'
import { COMPOSER_YIELD_NONE, composerBarWidth, composerRulerOrder, composerRulerSlots, composerYieldPick, type ComposerBarMeasure, type ComposerYieldStep } from './composerBarYield'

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

// 量具尺子的先后和整条宽的算式各只有一份：底栏挑样子、校准走查对照真画宽都从这里取（2026-12-17 夜跑：
// #2002 在尺子末尾加了模型名、方式格收起多省一个小箭头，走查按位置数尺子、自己抄的算式没跟上，整页红）。
describe('composerRulerOrder / composerRulerSlots 同一份先后', () => {
  it('排出去再拆回来，名字对得上（摘要几档都一样）', () => {
    for (const summaries of [['a'], ['a · b', 'b'], ['a · b · c', 'b · c', 'c', '']]) {
      const slots = { summaries, mode: 'mode', send: 'send', model: 'model' }
      expect(composerRulerSlots(composerRulerOrder(slots))).toEqual(slots)
    }
  })

  it('格数不够一档摘要 + 三格就报错，不猜', () => {
    expect(() => composerRulerSlots(['mode', 'send', 'model'])).toThrow(/needs at least one summary/)
  })
})

describe('composerBarWidth 按样子算整条宽', () => {
  const FRAME = { label: 36, icon: 28 }
  const measure: ComposerBarMeasure = {
    identity: 200,
    modeDelta: 70,
    summary: { frame: 20, candidates: [120, 80, 30], gap: 6 },
    send: { label: 50 },
    fixed: 40,
    status: (iconOnly) => (iconOnly ? 28 : 60),
  }
  it('全展开 = 身份 + 摘要外框 + 第 0 档 + 缝 + 钮上的字 + 外框 + 其余 + 小标', () => {
    expect(composerBarWidth(measure, COMPOSER_YIELD_NONE, FRAME)).toBe(200 + 20 + 120 + 6 + 50 + 36 + 40 + 60)
  })

  it('每一件收起各自省下自己那份', () => {
    const full = composerBarWidth(measure, COMPOSER_YIELD_NONE, FRAME)
    expect(full - composerBarWidth(measure, { ...COMPOSER_YIELD_NONE, modeIconOnly: true }, FRAME)).toBe(70)
    expect(full - composerBarWidth(measure, { ...COMPOSER_YIELD_NONE, summaryIndex: 2 }, FRAME)).toBe(90)
    expect(full - composerBarWidth(measure, { ...COMPOSER_YIELD_NONE, sendIconOnly: true }, FRAME)).toBe(50 + 36 - 28)
    expect(full - composerBarWidth(measure, { ...COMPOSER_YIELD_NONE, statusIconOnly: true }, FRAME)).toBe(32)
  })

  it('钮上没字（不可收）按它本来占的宽，没有摘要就不算摘要和缝', () => {
    const bare: ComposerBarMeasure = { ...measure, summary: null, send: { occupied: 30 }, status: () => 0 }
    expect(composerBarWidth(bare, { ...COMPOSER_YIELD_NONE, sendIconOnly: true }, FRAME)).toBe(200 + 30 + 40)
  })
})
