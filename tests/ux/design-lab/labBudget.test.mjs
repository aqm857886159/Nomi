// 设计实验室时间预算的回归测试：超预算必须判红并点名哪一道、多少分钟；正常耗时判绿。
// 旧案：2026-12-14 #1931 逐格孤字检查把 Design Lab 拖到 40 分钟被 CI 取消，只剩「cancelled」。
import { describe, expect, it } from 'vitest'
import { createStageClock, judgeBudget, LAB_BUDGET_MS, orphanShards, STATES_PER_ORPHAN_SHARD } from './labBudget.mjs'

const MIN = 60_000

describe('设计实验室时间预算', () => {
  it('预算是 36 分钟（临时，留给 CI 的 40 分钟超时余量；末行孤字挪到 Linux 后改回 30 分钟）', () => {
    expect(LAB_BUDGET_MS).toBe(36 * MIN)
  })

  it('短末行的片数跟着格数走：多出一格就多开一片，永远没有哪一片超过每片的格数', () => {
    expect(orphanShards(STATES_PER_ORPHAN_SHARD)).toEqual([1])
    expect(orphanShards(STATES_PER_ORPHAN_SHARD + 1)).toEqual([1, 2])
    expect(orphanShards(STATES_PER_ORPHAN_SHARD * 20)).toHaveLength(20)
  })

  it('正常耗时判绿（main 上平时 6–9 分钟）', () => {
    const verdict = judgeBudget([{ name: '类型检查', ms: 0.5 * MIN }, { name: '视觉基线', ms: 8 * MIN }])
    expect(verdict.ok).toBe(true)
    expect(verdict.message).toContain('视觉基线：8.0 分')
  })

  it('旧案：视觉 8 分 + 逐格孤字 31 分判红，点名孤字这一道和分钟数', () => {
    const verdict = judgeBudget([{ name: '类型检查', ms: 0.5 * MIN }, { name: '视觉基线', ms: 8 * MIN }, { name: '短末行（逐格）', ms: 31 * MIN }])
    expect(verdict.ok).toBe(false)
    expect(verdict.culprit).toBe('短末行（逐格）')
    expect(verdict.message).toContain('超在「短末行（逐格）」（这一道 31.0 分）')
    expect(verdict.message).toContain('预算 36.0 分')
    expect(verdict.message).toContain('视觉基线：8.0 分')
  })

  it('刚好等于预算不算超', () => {
    expect(judgeBudget([{ name: 'a', ms: 36 * MIN }]).ok).toBe(true)
  })

  it('运行中到点：不等这一道跑完就报，点名正在跑的那一道', () => {
    let clock = 0
    const timers = []
    let exceeded = null
    const stages = createStageClock({
      now: () => clock,
      setTimer: (fn, ms) => { const timer = { fn, ms, unref() {} }; timers.push(timer); return timer },
      clearTimer: () => {},
      onExceeded: (verdict) => { exceeded = verdict },
    })
    expect(timers[0].ms).toBe(LAB_BUDGET_MS)
    stages.begin('视觉基线')
    clock = 8 * MIN
    stages.begin('短末行（逐格）')
    clock = 36 * MIN + 1
    timers[0].fn()
    expect(exceeded.ok).toBe(false)
    expect(exceeded.culprit).toBe('短末行（逐格）')
    expect(exceeded.message).toContain('还在跑')
    expect(exceeded.message).toContain('视觉基线：8.0 分')
  })

  it('正常收尾：各道记下耗时，报告判绿，定时器被撤', () => {
    let clock = 0
    let disposed = false
    const stages = createStageClock({ now: () => clock, setTimer: () => ({ unref() {} }), clearTimer: () => { disposed = true } })
    stages.begin('视觉基线')
    clock = 7 * MIN
    stages.end()
    stages.dispose()
    expect(stages.report().ok).toBe(true)
    expect(stages.report().message).toContain('视觉基线：7.0 分')
    expect(disposed).toBe(true)
  })
})
