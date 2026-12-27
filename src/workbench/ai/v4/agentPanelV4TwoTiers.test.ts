import { describe, expect, it } from 'vitest'
import * as logic from './agentPanelV4Logic'
import * as types from './agentPanelV4Types'
import { enAgentPanelV4, zhAgentPanelV4 } from '../../../i18n/locales/agentPanelV4'

// 面板侧的两档：有哪几档、映射到合同、文案说的是拍板的事实。点一下就切（2026-12-26），没有第二张卡，所以菜单和悬停两处要把话说全。

describe('挡位列表：两档，请求批准是默认', () => {
  it('PERMISSION_TIERS === [request, direct]，默认 request', () => {
    expect([...types.PERMISSION_TIERS]).toEqual(['request', 'direct'])
    expect(types.DEFAULT_PERMISSION_TIER).toBe('request')
  })
  it('两档映射到合同', () => {
    expect(logic.approvalPolicyForTier('request' as never).mode).toBe('request')
    expect(logic.approvalPolicyForTier('direct' as never).mode).toBe('direct')
  })
})

describe('文案：每档一行灰字，说清会发生什么；不出现价格 / 预算 / 额度', () => {
  // 词典的形状按「可能还没有这些键」来读（第一轮必红时它们不存在），所以先抹成这份最小形状再断言。
  type TierCopy = Readonly<{
    permission: Readonly<Record<string, string>>
    permissionWhy: Readonly<Record<string, string>>
    permissionLine: Readonly<Record<string, string>>
    permissionStillAsks: string
    brakeRetry?: Readonly<{ title?: unknown }>
    brakeOutOfPlan?: Readonly<{ title?: unknown }>
    brakeStopped?: Readonly<{ title?: unknown }>
  }>
  const zh = zhAgentPanelV4 as unknown as TierCopy
  const en = enAgentPanelV4 as unknown as TierCopy
  // 不抄整句：check:test-copy-literals 禁止测试一字不差地复制词典文案（两份真相）；这里钉的是拍板的每一个事实。
  it('zh 每档一行灰字，说的是拍板的事实', () => {
    expect(Object.keys(zh.permission)).toEqual(['request', 'direct'])
    // 请求批准：能撤销的直接做；要生成、做撤销不了的事先停下等确认。
    expect(zh.permissionWhy.request).toMatch(/能撤销的直接做/)
    expect(zh.permissionWhy.request).toMatch(/要生成.*撤销不了.*确认/)
    // 直接生成：直接开跑不用逐次确认；连续失败 / 计划外会停；随时可停止。
    expect(zh.permissionWhy.direct).toMatch(/直接开跑/)
    expect(zh.permissionWhy.direct).toMatch(/不用一次次确认/)
    expect(zh.permissionWhy.direct).toMatch(/连续失败/)
    expect(zh.permissionWhy.direct).toMatch(/计划外/)
    expect(zh.permissionWhy.direct).toMatch(/停止/)
    expect(zh.permissionWhy.request).not.toBe(zh.permissionWhy.direct)
  })
  // 已知限制如实说（2026-10-16 协调裁定 A）：按文稿里的分镜方案出图走的是另一条确认路，两档下都仍会每批问一次。
  it('直接生成的规矩说清「按文稿方案出图仍会每批问一次」「撤销不了的照旧问」（zh + en）', () => {
    expect(zh.permissionWhy.direct).toMatch(/文稿.*分镜方案.*每批问一次/)
    expect(en.permissionWhy.direct).toMatch(/storyboard plan.*still asks once per batch/)
    expect(zh.permissionStillAsks).toMatch(/撤销不了.*每次问/)
    expect(en.permissionStillAsks).toMatch(/irreversible.*every time/)
  })
  it('en 同样只有两档', () => {
    expect(Object.keys(en.permission)).toEqual(['request', 'direct'])
    expect(Object.keys(en.permissionWhy)).toEqual(['request', 'direct'])
  })
  // 切过去就不再问了，所以菜单那一行自己要说清两件事：不再问、照样要花钱（新装的人那一句再带上哪一档、多少钱）。
  it('菜单里「直接生成」那一行说清不再问、照样扣费；带价的那句有档、有秒数、有钱', () => {
    expect(zh.permissionLine.direct).toMatch(/不再问.*扣费/)
    expect(en.permissionLine.direct).toMatch(/without asking.*charges/)
    for (const bag of [zh, en]) {
      expect(bag.permissionLine.directLead?.trim()).toBeTruthy()
      for (const key of ['directAt', 'directFrom'] as const) expect(bag.permissionLine[key]).toMatch(/\{\{resolution\}\}.*\{\{seconds\}\}.*\{\{amount\}\}/)
      expect(bag.permissionLine.directUnpriced).toMatch(/\{\{resolution\}\}/)
    }
  })
  it('刹车触发时报价卡多一行说明（zh + en）：连续失败 / 计划外 / 已停止各一条', () => {
    for (const bag of [zh, en]) {
      for (const key of ['brakeRetry', 'brakeOutOfPlan', 'brakeStopped'] as const) expect(typeof bag[key]?.title).toBe('string')
    }
  })
})
