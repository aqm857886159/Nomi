// 监视器读付费确认「答应的是几镜」（铁律 3 card-scope-mismatch 拿它比还没决定的镜数）。
// 2026-11-15 拆开起确认条不画标题问话，数量只在主按钮上：单段那一句「生成」没有数字，读成 1；多段读数字。
// 原场景（2026-10-25 全功能走查 pb01 英文场）：两镜去掉一镜，单数那一句没有数字，监视器回落到出价里的镜数（含去掉的那一镜）读成 2，报了一条假的 card-scope-mismatch。
import { describe, expect, it } from 'vitest'

import { spendButtonCount, UI_LOCALES, uiTextWith } from './invariants.mjs'

describe('spendButtonCount：照词典认主按钮答应的是几镜', () => {
  for (const locale of UI_LOCALES) {
    it(`${locale}：单段「生成」认成 1，「生成 N 段 / 张」读数字，带 ⏎ 也认`, () => {
      expect(spendButtonCount(uiTextWith(locale, 'agentPanelV4.spendCard.generate', {}), locale)).toBe(1)
      expect(spendButtonCount(`${uiTextWith(locale, 'agentPanelV4.spendCard.generate', {})} ⏎`, locale)).toBe(1)
      expect(spendButtonCount(uiTextWith(locale, 'agentPanelV4.spendCard.generateAll', { count: 12 }), locale)).toBe(12)
      expect(spendButtonCount(uiTextWith(locale, 'agentPanelV4.spendCard.generateAllImage', { count: 1 }), locale)).toBe(1)
    })
    it(`${locale}：报价和操作分开读，单镜、两镜去掉一镜、带编号的定位动作都不借价格凑数量`, () => {
      const single = uiTextWith(locale, 'agentPanelV4.spendCard.generate')
      const kept = uiTextWith(locale, 'agentPanelV4.spendCard.generateAllImage', { count: 1 })
      const amount = uiTextWith(locale, 'generationCommon.composer.sendCost.amount.credits', { value: '0.3' })
      const quote = uiTextWith(locale, 'generationCommon.composer.sendCost.amount.about', { amount })
      const unknown = uiTextWith(locale, 'generationCommon.composer.sendCost.unknownPill')
      expect(spendButtonCount(`${single} · ${quote}⏎`, locale)).toBe(1)
      expect(spendButtonCount(`${single} · ${unknown}⏎`, locale)).toBe(1)
      expect(spendButtonCount(`${kept} · ${quote}⏎`, locale)).toBe(1)
      expect(spendButtonCount(uiTextWith(locale, 'agentPanelV4.spendCard.goCheck', { shot: '02' }), locale)).toBeNull()
    })
  }

  it('英文主按钮不带名词（SpendAskSplit 板 source/Split.dc.html:183「Generate 12」）；中文照旧带量词「段 / 张」', () => {
    const KEYS = ['agentPanelV4.spendCard.generateAll', 'agentPanelV4.spendCard.generateAllImage', 'agentPanelV4.spendConfirmRemainingVideo', 'agentPanelV4.spendConfirmRemainingImage']
    for (const key of KEYS) {
      for (const count of [1, 12]) {
        const en = uiTextWith('en', key, { count })
        expect(en, key).toBe(`Generate ${count}`)
        expect(en, key).not.toMatch(/video|image|clip|shot/i)
        expect(spendButtonCount(en, 'en'), key).toBe(count)
      }
    }
    expect(uiTextWith('zh-CN', 'agentPanelV4.spendCard.generateAll', { count: 12 })).toBe('生成 12 段')
    expect(uiTextWith('zh-CN', 'agentPanelV4.spendCard.generateAllImage', { count: 12 })).toBe('生成 12 张')
  })

  it('不是那几句 → null（不猜，交给监视器照实报）', () => {
    expect(spendButtonCount(uiTextWith('en', 'agentPanelV4.spendCard.retry', {}), 'en')).toBeNull()
    expect(spendButtonCount('', 'zh-CN')).toBeNull()
  })
})
