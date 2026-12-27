import { describe, expect, it } from 'vitest'
import { INTAKE_MAX_QUESTIONS, buildIntakeMessage, buildIntakeQuestions } from './mcpBriefIntake'

// W3 幕 0 · 开场收敛。铁律来自 C 路调研的跨产品共识：
//  ① 题数硬上限 3（>3 就是审讯，正是用户骂过的「反复确认」观感）；
//  ② 跳过永远安全（留空/「按你判断」/非法值 → 一律走系统默认，绝不报错拦住用户）；
//  ③ 一屏问全（不逐条追问）。

describe('题数与形态', () => {
  it('恒 ≤3 题（硬上限，加题也截断）', () => {
    for (const kind of ['', 'brand.promo', '短剧', 'unknown-kind']) {
      expect(buildIntakeQuestions({ kind }).length).toBeLessThanOrEqual(INTAKE_MAX_QUESTIONS)
    }
  })

  it('题面随片型 derive（宣传片与剧情片基调候选不同），但维度恒是那三个', () => {
    const promo = buildIntakeQuestions({ kind: 'brand.promo' })
    const drama = buildIntakeQuestions({ kind: '短剧' })
    expect(promo.map((q) => q.key)).toEqual(['tone', 'aspect', 'look'])
    expect(drama.map((q) => q.key)).toEqual(['tone', 'aspect', 'look'])
    expect(promo[0].optionLabels).not.toEqual(drama[0].optionLabels) // 基调候选按片型变
  })

  it('文案一屏问全，且明说「只问这一次」（打消「又要被反复问」的焦虑）', () => {
    const msg = buildIntakeMessage(buildIntakeQuestions())
    expect(msg).toContain('只问这一次')
    expect(msg).toContain('按你判断')
    expect(msg.split('\n').length).toBeLessThanOrEqual(6) // 一屏
  })
})

