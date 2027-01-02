import { describe, expect, it } from 'vitest'

import { projectSpendCard, spendCardCommonParams, spendCardStoppedMessage, type SpendCardShotFacts, type SpendCardView } from './agentPanelSpendCard'
import type { PendingSpendConfirm, PendingSpendShot } from '../../../desktop/productionRunBridgeTypes'
import type { VendorPricePreview, VendorPriceQuote } from '../../../../electron/shared/contracts/vendorPricePreview'
import { priceTotalsForDisplay, priceTotalsText, sendCostPrinted, sendCostRoughPrinted } from '../../generationCanvas/spend/sendCostFormat'
import i18n from '../../../i18n'
import { enAgentPanelV4, zhAgentPanelV4 } from '../../../i18n/locales/agentPanelV4'

// 付费确认（D2 第③步起；2026-11-15 拆成对话里那一组 + 输入框上方那一条）每一句话都要能追到产地：几段、哪一镜没发出去、为什么、下一步、印不印钱。
// 这一组钉的是「说错了会怎样」——把去掉的也算进 N、结果未知说成没花钱、算不出价印 0、失败时给一条不存在的出路。

const t = (key: string, options?: Record<string, unknown>): string =>
  options ? `${key}(${Object.entries(options).map(([k, v]) => `${k}=${String(v)}`).join(',')})` : key

const realT = (locale: string) => i18n.getFixedT(locale) as unknown as typeof t

/** 桩翻译下，发送键那一句「约 N 积分」印成什么。 */
const about = (amount: string): string => t('generationCommon.composer.sendCost.amount.about', { amount })
const aboutCredits = (value: string): string => about(t('generationCommon.composer.sendCost.amount.credits', { value }))

const DRAFTED = { providerId: 'apimart', modelId: 'seedance-2-fast' } as const
/** 价目主人对 APIMart 一镜报的价（用户在目录里填的点数，带美元换算）：卡上照发送键那一格印。 */
const priced = (credits: number): VendorPriceQuote => ({ kind: 'estimate', origin: 'catalog', unit: 'usd', usd: credits / 10, credits, creditsConversionAsOf: '2026-11-23', vendorName: 'APIMart', source: 'catalog:apimart/seedance-2-fast' })
const rough = {
  kind: 'rough', mediaKind: 'video', origin: 'snapshot', source: 'test', sourceReason: 'token', basis: 'official-token',
  asOf: '2026-12-14', unit: 'usd', usd: 0.25, credits: 2.5, creditsConversionAsOf: '2026-11-23',
} as const satisfies VendorPricePreview

function shot(index: number, overrides: Partial<PendingSpendShot> = {}): PendingSpendShot {
  return { shotId: `s${index}`, nodeId: `n${index}`, index, kind: 'video', draftedModel: DRAFTED, offer: 'undecided', ...overrides }
}

function facts(index: number, overrides: Partial<SpendCardShotFacts> = {}): SpendCardShotFacts {
  return {
    present: true,
    shotRef: `镜 0${index}`,
    model: 'Seedance 2.0 Fast',
    aspect: '16:9',
    durationSec: 4,
    resolution: '480p',
    selected: DRAFTED,
    price: priced(0.7),
    ...overrides,
  }
}

function pending(shots: readonly PendingSpendShot[], overrides: Partial<PendingSpendConfirm> = {}): PendingSpendConfirm {
  return { projectId: 'p1', runId: 'r1', operationId: 'op-1', planVersion: 1, quoteId: 'q1', handOverRevision: 0, currency: 'CNY', shots, ...overrides }
}

const IDLE: SpendCardView = { busy: false, stopping: false,  }

function project(shots: readonly PendingSpendShot[], shotFacts: readonly SpendCardShotFacts[], view: Partial<SpendCardView> = {}, overrides: Partial<PendingSpendConfirm> = {}) {
  return projectSpendCard(pending(shots, overrides), shotFacts, { ...IDLE, ...view }, t, { locale: 'zh-CN', unit: 'credits' })!
}

describe('付费卡投影 · 等人决定', () => {
  it('单段：一行 + 「生成」；条上不画标题问话，共同参数就是这一镜的参数；不挂「不生成 ×」', () => {
    const card = project([shot(1)], [facts(1)])
    expect(card.slot.title).toBe('')
    expect(card.slot.confirmLabel).toBe(`agentPanelV4.spendCard.generate · ${aboutCredits('0.7')}`)
    expect(card.slot.price).toBeUndefined()
    expect(card.summary).toBe('agentPanelV4.spendCard.summaryPickedModel(model=Seedance 2.0 Fast,picked=agentPanelV4.spendParamsModelPicked) · 16:9 · 480p · 4s')
    expect(card.pointers).toEqual([{ shotId: 's1', nodeId: 'n1', shotRef: '镜 01', removed: false, exclusion: null }])
    expect(card.primary).toEqual({ kind: 'generate', shotIds: ['s1'] })
  })

  it('「Nomi 选的」并入只读摘要；节点里换过模型就不再这么说', () => {
    expect(project([shot(1), shot(2)], [facts(1), facts(2)]).summary).toContain('agentPanelV4.spendCard.summaryPickedModel')
    const changed = project([shot(1), shot(2)], [facts(1), facts(2, { selected: { providerId: 'apimart', modelId: 'seedance-2-pro' } })])
    expect(changed.summary).not.toContain('agentPanelV4.spendParamsModelPicked')
    const noModel = project([shot(1), shot(2)], [facts(1), facts(2, { selected: null })])
    expect(noModel.summary).not.toContain('agentPanelV4.spendParamsModelPicked')
  })

  it('三段同价：按钮写「全部生成（3）· 约多少」、不出逐镜折叠；逐镜不同的时长不进共同参数、回到各自那一行', () => {
    const card = project([shot(1), shot(2), shot(3)], [facts(1), facts(2), facts(3, { durationSec: 5 })])
    expect(card.slot.confirmLabel).toBe(`agentPanelV4.spendCard.generateAll(count=3) · ${aboutCredits('2.1')}`)
    expect(card.slot.price).toBeUndefined()
    expect(card.slot.account, '定过默认模型的人，按钮左边照旧什么都没有').toBeUndefined()
    expect(card.tier, '没有归两格管的镜头就没有两格').toBeUndefined()
    expect(card.summary).toBe('agentPanelV4.spendCard.summaryPickedModel(model=Seedance 2.0 Fast,picked=agentPanelV4.spendParamsModelPicked) · 16:9 · 480p')
    expect(card.pointers.map((pointer) => pointer.note)).toEqual(['4s', '4s', '5s'])
    const uniform = project([shot(1), shot(2), shot(3)], [facts(1), facts(2), facts(3)])
    expect(uniform.summary).toBe('agentPanelV4.spendCard.summaryPickedModel(model=Seedance 2.0 Fast,picked=agentPanelV4.spendParamsModelPicked) · 16:9 · 480p · agentPanelV4.spendCard.perShotSeconds(value=4s)')
    expect(uniform.pointers.every((pointer) => pointer.note === undefined), '每行都一样的事只在确认条上说一次').toBe(true)
    expect(card.pointers.map((pointer) => pointer.exclusion)).toEqual(['exclude', 'exclude', 'exclude'])
    expect(card.primary).toEqual({ kind: 'generate', shotIds: ['s1', 's2', 's3'] })
  })

  it('各镜价格不同：折叠明细逐镜印价（名字与指向元素同一个）+ 仅含已知项的小计，不标成总价（D5）', () => {
    const card = project([shot(1), shot(2)], [facts(1), facts(2, { aspect: '9:16', durationSec: 5, price: priced(0.88) })])
    expect(card.slot.price?.perItemLabel).toBe('agentPanelV4.spendParamsPerItem')
    expect(card.slot.confirmLabel).toBe(`agentPanelV4.spendCard.generateAll(count=2) · ${aboutCredits('1.58')}`)
    // 每镜那一格就是发送键那一格：单位写成字，不再印成「¥0.70」（旧卡把目录点数当人民币印，单位错）。
    expect(card.slot.price?.perItem).toEqual([
      { label: '镜 01 · Seedance 2.0 Fast · 16:9 · 4s', amount: aboutCredits('0.7'), unit: 'credits' },
      { label: '镜 02 · Seedance 2.0 Fast · 9:16 · 5s', amount: aboutCredits('0.88'), unit: 'credits' },
    ])
    expect(card.slot.price?.subtotal).toEqual({
      label: 'generationCommon.batchPlan.estCost',
      amount: aboutCredits('1.58'),
    })
    expect(card.slot.price?.summary).toBeUndefined()
    expect(card.summary).toBe('agentPanelV4.spendCard.summaryPickedModel(model=Seedance 2.0 Fast,picked=agentPanelV4.spendParamsModelPicked) · 480p')
    expect(card.summary, '不拆成「×2 · ×1」').not.toMatch(/×\d/)
    expect(card.pointers.map((pointer) => pointer.note)).toEqual(['16:9 · 4s', '9:16 · 5s'])
  })

  it.each(['zh-CN', 'en'] as const)('%s：粗估计入按钮和逐镜小计，同价才折叠，只有真未知才另列', (locale) => {
    const zh = locale === 'zh-CN'
    const pair = (other: VendorPricePreview) => projectSpendCard(
      pending([shot(1), shot(2)]), [facts(1, { price: rough }), facts(2, { price: other })],
      IDLE, realT(locale), { locale, unit: 'credits' },
    )!
    const mixed = pair(priced(0.7))
    const total = zh ? '约 3.2 积分' : 'about 3.2 credits'
    expect(mixed.slot.confirmLabel).toBe(zh ? '生成 2 段 · 约 3.2 积分' : 'Generate 2 · about 3.2 credits')
    expect(mixed.slot.price?.perItem.map(({ amount }) => amount)).toEqual(
      zh ? ['约 2.5 积分', '约 0.7 积分'] : ['about 2.5 credits', 'about 0.7 credits'],
    )
    expect(mixed.slot.price?.subtotal.amount).toBe(total)
    expect(mixed.slot.price?.summary).toBeUndefined()
    expect(mixed.primary).toEqual({ kind: 'generate', shotIds: ['s1', 's2'] })

    const same = pair(rough)
    expect(same.slot.confirmLabel).toBe(zh ? '生成 2 段 · 约 5 积分' : 'Generate 2 · about 5 credits')
    expect(same.slot.price).toBeUndefined()

    const partial = pair({ kind: 'unknown', reason: 'token', asOf: rough.asOf })
    expect(partial.slot.confirmLabel).toBe(zh ? '生成 2 段 · 至少 2.5 积分' : 'Generate 2 · at least 2.5 credits')
    expect(partial.slot.price?.perItem[1]).toMatchObject({ amount: '—', unit: 'none' })
    expect(partial.slot.price?.subtotal.amount).toBe(zh ? '约 2.5 积分' : 'about 2.5 credits')
    expect(partial.slot.price?.summary).toBe(zh ? '，另有 1 项没有价格' : ', 1 more without price')
  })

  it('混有算不出价的镜：折叠明细展示已知价+ 未知项印 —（unit=none，绝不写 0）+ 仅加已知项的小计与「另有 N 项没有价格」', () => {
    for (const price of [
      null,
      { kind: 'unknown', reason: 'token', asOf: '2026-12-14' },
      { ...rough, credits: NaN },
      { kind: 'estimate', origin: 'catalog', unit: 'usd', usd: 0, credits: 0, creditsConversionAsOf: '2026-11-23', source: 'catalog:bad' },
    ] as const) {
      const card = project([shot(1), shot(2)], [facts(1), facts(2, { price })])
      expect(card.slot.price?.perItem).toEqual([
        { label: '镜 01 · Seedance 2.0 Fast · 16:9 · 4s', amount: aboutCredits('0.7'), unit: 'credits' },
        { label: '镜 02 · Seedance 2.0 Fast · 16:9 · 4s', amount: '—', unit: 'none' },
      ])
      expect(card.slot.price?.subtotal).toEqual({
        label: 'generationCommon.batchPlan.estCost',
        amount: aboutCredits('0.7'),
      })
      expect(card.slot.price?.summary).toBe('agentPanelV4.spendPriceUnknownMore(count=1)')
      expect(card.slot.confirmLabel, '有一镜估不出：按钮说「至少」，不把半截的数当全部').toBe(`agentPanelV4.spendCard.generateAll(count=2) · ${t('generationCommon.composer.sendCost.amount.atLeast', { amount: t('generationCommon.composer.sendCost.amount.credits', { value: '0.7' }) })}`)
      expect(JSON.stringify(card)).not.toMatch(/¥0(?!\.\d*[1-9])/)
    }
    // 两镜已知同价 + 一镜未知：依然展开折叠，小计只加已知两镜，summary 只数未知的那 1 项。
    const sameKnown = project([shot(1), shot(2), shot(3)], [facts(1), facts(2), facts(3, { price: null })])
    expect(sameKnown.slot.price?.perItem.map((item) => ({ amount: item.amount, unit: item.unit }))).toEqual([
      { amount: aboutCredits('0.7'), unit: 'credits' },
      { amount: aboutCredits('0.7'), unit: 'credits' },
      { amount: '—', unit: 'none' },
    ])
    expect(sameKnown.slot.price?.subtotal).toEqual({
      label: 'generationCommon.batchPlan.estCost',
      amount: aboutCredits('1.4'),
    })
    expect(sameKnown.slot.price?.summary).toBe('agentPanelV4.spendPriceUnknownMore(count=1)')
    // 中英文真实词典下小计前缀与未知项说明都准确且不标成总价。
    const zh = projectSpendCard(pending([shot(1), shot(2)]), [facts(1), facts(2, { price: null })], IDLE, realT('zh-CN'), { locale: 'zh-CN', unit: 'credits' })!
    const en = projectSpendCard(pending([shot(1), shot(2)]), [facts(1), facts(2, { price: null })], IDLE, realT('en'), { locale: 'en', unit: 'credits' })!
    expect(zh.slot.price?.subtotal).toEqual({ label: '预估：', amount: '约 0.7 积分' })
    expect(zh.slot.price?.summary).toBe('，另有 1 项没有价格')
    expect(en.slot.price?.subtotal).toEqual({ label: 'Estimate:', amount: 'about 0.7 credits' })
    expect(en.slot.price?.summary).toBe(', 1 more without price')
    expect(zh.slot.price?.subtotal.label).not.toContain('总价')
    expect(en.slot.price?.subtotal.label).not.toMatch(/total/i)
  })

  it('全部镜算不出价：按钮照实写「价未知」、逐镜折叠不出，绝不写 0（3.5）', () => {
    for (const price of [
      null,
      { kind: 'unknown', reason: 'token', asOf: '2026-12-14' },
      { ...rough, usd: -1 },
    ] as const) {
      const card = project([shot(1), shot(2)], [facts(1, { price }), facts(2, { price })])
      expect(card.slot.price).toBeUndefined()
      expect(card.slot.confirmLabel).toBe('agentPanelV4.spendCard.generateAll(count=2) · generationCommon.composer.sendCost.unknownPill')
      expect(JSON.stringify(card)).not.toMatch(/¥0(?!\.\d*[1-9])/)
    }
  })

  it('本机跑（kind=local）已知不要钱：不计入未知项计数', () => {
    const local: VendorPricePreview = { kind: 'local', origin: 'local', source: 'comfy', unit: 'usd', usd: 0 }
    // 只有已知价 + 本机跑：没有未知项、已知价同价 → 不出折叠。
    expect(project([shot(1), shot(2)], [facts(1), facts(2, { price: local })]).slot.price).toBeUndefined()
    // 全在本机跑：不要钱，按钮上不写钱。
    expect(project([shot(1), shot(2)], [facts(1, { price: local }), facts(2, { price: local })]).slot.confirmLabel).toBe('agentPanelV4.spendCard.generateAll(count=2)')
    // 已知价 + 本机跑 + 未知价：summary 只数未知的那 1 项，小计只加已知价，本机跑同样不写 0。
    const mixed = project([shot(1), shot(2), shot(3)], [facts(1), facts(2, { price: local }), facts(3, { price: null })])
    expect(mixed.slot.price?.perItem.map((item) => ({ amount: item.amount, unit: item.unit }))).toEqual([
      { amount: aboutCredits('0.7'), unit: 'credits' },
      { amount: '—', unit: 'none' },
      { amount: '—', unit: 'none' },
    ])
    expect(mixed.slot.price?.subtotal).toEqual({
      label: 'generationCommon.batchPlan.estCost',
      amount: aboutCredits('0.7'),
    })
    expect(mixed.slot.price?.summary).toBe('agentPanelV4.spendPriceUnknownMore(count=1)')
    // 本机跑 + 未知价（无已知价）：整块不出。
    expect(project([shot(1), shot(2)], [facts(1, { price: local }), facts(2, { price: null })]).slot.price).toBeUndefined()
  })

  it.each(['credits', 'cny', 'usd'] as const)('逐镜价与小计走同一个出口、同一份单位偏好：%s', (unit) => {
    const prices = [priced(0.7), priced(0.88), rough]
    const card = projectSpendCard(pending([shot(1), shot(2), shot(3)]), prices.map((price, i) => facts(i + 1, { price })), IDLE, t, { locale: 'zh-CN', unit })!
    expect(card.slot.price?.perItem.map(({ amount, unit: printed }) => ({ text: amount, unit: printed })))
      .toEqual(prices.map((price) => price.kind === 'rough' ? sendCostRoughPrinted(price, 'zh-CN', unit, t)
        : sendCostPrinted(price, 'zh-CN', unit, t)))
    expect(card.slot.price?.subtotal.amount)
      .toBe(priceTotalsText(priceTotalsForDisplay(prices.map((price) => ({ vendorKey: 'apimart', price }))), 'zh-CN', unit, t).amount)
  })

  it('只有粗估的那一镜照样印「约」：按钮、逐镜那一格和它发送键上写的是同一句', () => {
    const rough: VendorPricePreview = { kind: 'rough', mediaKind: 'video', basis: 'input-media-assumed', sourceReason: 'input-media', origin: 'snapshot', asOf: '2026-12-14', unit: 'usd', usd: 0.34, credits: 3.4, creditsConversionAsOf: '2026-11-23', source: 'snapshot' }
    const onSendKey = sendCostRoughPrinted(rough, 'zh-CN', 'credits', t)
    expect(project([shot(1)], [facts(1, { price: rough })]).slot.confirmLabel).toBe(`agentPanelV4.spendCard.generate · ${onSendKey.text}`)
    const two = project([shot(1), shot(2)], [facts(1), facts(2, { price: rough })])
    expect(two.slot.price?.perItem[1]).toMatchObject({ amount: onSendKey.text, unit: onSendKey.unit })
    expect(two.slot.price?.summary, '粗估不算「价未知」').toBeUndefined()
    expect(two.slot.confirmLabel).toContain(aboutCredits('4.1'))
  })

  it('美元价与点数价印出来不一样就算不同价（不比内部数，比印出来的那一格）；跨单位分桶不相加', () => {
    const usdOnly: VendorPricePreview = { kind: 'estimate', origin: 'snapshot', asOf: '2026-12-14', unit: 'usd', usd: 0.07, source: 'snapshot' }
    const card = project([shot(1), shot(2)], [facts(1), facts(2, { price: usdOnly })])
    expect(card.slot.price?.perItem.map((item) => item.unit)).toEqual(['credits', 'usd'])
    // 同一美元桶混有「带换算」与「纯美元」：按 sumPricesByUnit 规则不混用换算值，回退美元小计。
    expect(card.slot.price?.subtotal.amount).toBe(about('$0.14'))
    // 美元 + 另一家原生点数：按单位分桶保留两段，永不跨单位相加。
    const relayCredits: VendorPricePreview = { kind: 'estimate', origin: 'catalog', vendorName: 'Acme Relay', unit: 'credits', credits: 5, source: 'catalog:relay/sora-2' }
    const multiUnit = projectSpendCard(
      pending([shot(1), shot(2)]),
      [facts(1, { vendorKey: 'apimart' }), facts(2, { vendorKey: 'relay', selected: { providerId: 'relay', modelId: 'sora-2' }, price: relayCredits })],
      IDLE,
      realT('zh-CN'),
      { locale: 'zh-CN', unit: 'credits' },
    )!
    expect(multiUnit.slot.price?.subtotal.amount).toBe(`${realT('zh-CN')('generationCommon.composer.sendCost.amount.about', { amount: `APIMart ${realT('zh-CN')('generationCommon.composer.sendCost.amount.credits', { value: '0.7' })}` })} + Acme Relay ${realT('zh-CN')('generationCommon.composer.sendCost.amount.credits', { value: '5' })}`)
  })

  it('图片：主按钮说「张」；有一段视频就说视频', () => {
    const images = project([shot(1, { kind: 'image' }), shot(2, { kind: 'image' })], [facts(1, { durationSec: null }), facts(2, { durationSec: null })])
    expect(images.slot.confirmLabel).toBe(`agentPanelV4.spendCard.generateAllImage(count=2) · ${aboutCredits('1.4')}`)
    const mixed = project([shot(1, { kind: 'image' }), shot(2)], [facts(1), facts(2)])
    expect(mixed.slot.confirmLabel).toBe(`agentPanelV4.spendCard.generateAll(count=2) · ${aboutCredits('1.4')}`)
  })

  it('逐镜不同的说明只给这一下要交的行：去掉了的不挂、也不参与算「哪一样不同」', () => {
    const card = project([shot(1), shot(2, { offer: 'removed' }), shot(3)], [facts(1), facts(2, { aspect: '1:1' }), facts(3, { aspect: '9:16' })])
    expect(card.summary).toBe('agentPanelV4.spendCard.summaryPickedModel(model=Seedance 2.0 Fast,picked=agentPanelV4.spendParamsModelPicked) · 480p · agentPanelV4.spendCard.perShotSeconds(value=4s)')
    expect(card.pointers.map((pointer) => pointer.note)).toEqual(['16:9', undefined, '9:16'])
  })
})

describe('付费卡投影 · 不生成 / 恢复 / 删除 / 节点上点过 ↑', () => {
  it('「不生成 ×」去掉一镜：N 减一、主按钮不交它、那一格改挂「恢复」（3.4）', () => {
    const card = project([shot(1), shot(2, { offer: 'removed' }), shot(3)], [facts(1), facts(2), facts(3)])
    expect(card.slot.title).toBe('')
    expect(card.slot.confirmLabel).toBe(`agentPanelV4.spendCard.generateAll(count=2) · ${aboutCredits('1.4')}`)
    expect(card.pointers.map((pointer) => pointer.exclusion)).toEqual(['exclude', 'restore', 'exclude'])
    expect(card.primary).toEqual({ kind: 'generate', shotIds: ['s1', 's3'] })
  })

  it('全部去掉：主按钮置灰只说「生成」，卡留着（每一格都能恢复），标题说没有要生成的了', () => {
    const card = project([shot(1, { offer: 'removed' }), shot(2, { offer: 'removed' })], [facts(1), facts(2)])
    expect(card.slot.title).toBe('agentPanelV4.spendCard.titleNothing')
    expect(card.slot.confirmLabel).toBe('agentPanelV4.spendCard.generate')
    expect(card.slot.actionsDisabled).toBe(true)
    expect(card.pointers.map((pointer) => pointer.exclusion)).toEqual(['restore', 'restore'])
    expect(card.primary).toEqual({ kind: 'generate', shotIds: [] })
  })

  it('拆解表里说了「不拍了」的一镜：和去掉一样，不数它、不算它的钱、不说成没发出去；宿主那本账晚一步也一样', () => {
    const card = project([shot(1), shot(2), shot(3, { offer: 'not_sent' })], [facts(1), facts(2, { dropped: true }), facts(3, { dropped: true })])
    expect(card.primary).toEqual({ kind: 'generate', shotIds: ['s1'] })
    expect(card.slot).not.toHaveProperty('failed')
    expect(card.pointers.map((pointer) => [pointer.exclusion, pointer.outcome])).toEqual([['exclude', undefined], ['restore', undefined], ['restore', undefined]])
  })

  it('节点被删：指向元素「已删除」、不能恢复，N 跟着变（3.12）；宿主还没记上删除时也不交它', () => {
    const card = project(
      [shot(1), shot(2, { offer: 'removed' }), shot(3)],
      [facts(1), facts(2, { present: false }), facts(3, { present: false })],
    )
    expect(card.pointers.map((pointer) => [pointer.removed, pointer.exclusion])).toEqual([[false, 'exclude'], [true, null], [false, null]])
    expect(card.primary).toEqual({ kind: 'generate', shotIds: ['s1'] })
    expect(card.slot.confirmLabel).toBe(`agentPanelV4.spendCard.generateAll(count=1) · ${aboutCredits('0.7')}`)
  })

  it('还没落到画布上的那一镜：指向元素是不可点的占位（nodeId 空），卡不算它、不交它', () => {
    const card = project([shot(1, { nodeId: undefined }), shot(2)], [facts(1, { present: false }), facts(2)])
    expect(card.pointers[0]).toMatchObject({ nodeId: '', removed: false, exclusion: null })
    expect(card.primary).toEqual({ kind: 'generate', shotIds: ['s2'] })
    const allLanding = project([shot(1, { nodeId: undefined }), shot(2, { nodeId: undefined })], [facts(1, { present: false }), facts(2, { present: false })])
    expect(allLanding.slot.confirmLabel).toBe('agentPanelV4.spendCard.generate')
    expect(allLanding.slot.actionsDisabled).toBe(true)
  })

  it('节点上点过 ↑（画布接走了）：卡说「生成剩下 N 段」，按钮只数剩下的（3.3）', () => {
    const card = project([shot(1, { offer: 'taken_by_canvas' }), shot(2), shot(3)], [facts(1), facts(2), facts(3)])
    expect(card.slot.title).toBe('')
    expect(card.slot.confirmLabel).toBe(`agentPanelV4.spendConfirmRemainingVideo(count=2) · ${aboutCredits('1.4')}`)
    expect(card.pointers[0]!.exclusion).toBeNull()
    expect(card.primary).toEqual({ kind: 'generate', shotIds: ['s2', 's3'] })
  })

  it('动作在路上：主按钮置灰（第二下不进）', () => {
    expect(project([shot(1)], [facts(1)], { busy: true }).slot.actionsDisabled).toBe(true)
  })
})

describe('付费卡投影 · 正在发出', () => {
  it('有镜在交：确认条只剩「正在发出 k/N 段」+ 取消，不画标题；不挂「不生成 ×」、没有主按钮（3.6）', () => {
    const card = project([shot(1, { offer: 'sent' }), shot(2, { offer: 'handing_over' }), shot(3, { offer: 'handing_over' })], [facts(1), facts(2), facts(3)])
    expect(card.slot.title).toBe('')
    expect(card.slot.progress).toEqual({ hint: 'agentPanelV4.spendBatchProgressVideo(current=2,total=3)' })
    expect(card.summary).toBeUndefined()
    expect(card.slot.confirmLabel).toBeUndefined()
    expect(card.primary).toEqual({ kind: 'none' })
    expect(card.pointers.every((pointer) => pointer.exclusion === null)).toBe(true)
  })

  it('点了「取消」、宿主还没停稳：那一行说正在停', () => {
    const card = project([shot(1, { offer: 'handing_over' }), shot(2, { offer: 'handing_over' })], [facts(1), facts(2)], { stopping: true })
    expect(card.slot.title).toBe('')
    expect(card.slot.progress).toEqual({ hint: 'agentPanelV4.spendBatchStopping' })
  })

  it('停下之后那一句只说事实：发了几段、没发几段；一段没剩就照实说已经发出去；一段都没交出去就说没发出去', () => {
    const shots = [shot(1), shot(2), shot(3)]
    expect(spendCardStoppedMessage(shots, { sent: 1, notSent: 2 }, t)).toBe('agentPanelV4.spendBatchStoppedVideo(sent=1,count=2,total=3)')
    expect(spendCardStoppedMessage(shots, { sent: 3, notSent: 0 }, t)).toBe('agentPanelV4.spendBatchAllSentVideo(sent=3,count=3)')
    expect(spendCardStoppedMessage([shot(1, { kind: 'image' })], { sent: 0, notSent: 1 }, t)).toBe('agentPanelV4.spendBatchNoneSentImage(count=1)')
    expect(spendCardStoppedMessage(shots, { sent: 0, notSent: 3 }, t)).toBe('agentPanelV4.spendBatchNoneSentVideo(count=3)')
  })
})

describe('付费卡投影 · 失败留在卡里', () => {
  it('没发出去：「先不发了 · 再试一次」，再试只重发没发出去的那几镜；别的几段此刻怎样写在原因下面（3.7）', () => {
    const card = project(
      [shot(1, { offer: 'sent' }), shot(2, { offer: 'not_sent', failure: { kind: 'not_sent', code: 'provider_not_reached' } }), shot(3)],
      [facts(1), facts(2), facts(3)],
    )
    expect(card.slot.title).toBe('agentPanelV4.spendCard.failedTitle.notSent(shot=镜 02)')
    expect(card.slot.failed).toBe(true)
    expect(card.slot.dismissLabel).toBe('agentPanelV4.spendCard.decline')
    expect(card.slot.confirmLabel).toBe(`agentPanelV4.spendCard.retry · ${aboutCredits('0.7')}`)
    expect(card.notices, '原因只说一遍：条上不再摆红字原因（2026-11-16）').toEqual([])
    expect(card.pointers[2]!.hostStatus).toBe('agentPanelV4.spendCard.pointerNotSentYet')
    expect(card.pointers[1]!.hostFailure).toBe('agentPanelV4.spendCard.pointerFailed')
    expect(card.pointers[1]!.outcome, '原因写在那一行').toBe('agentPanelV4.spendCard.failure.provider_not_reached')
    expect(card.primary).toEqual({ kind: 'retry', shotIds: ['s2'] })
  })

  it('旧出价失效只定位原镜头，混合重试也不再交这一镜', () => {
    const stale = shot(1, { offer: 'not_sent', failure: { kind: 'not_sent', code: 'generation_requote_required' } })
    const card = project([stale], [facts(1)])
    const guidance = [{ tone: 'neutral', text: t('agentPanelV4.spendCard.reconfirmAfterDismiss', { dismissLabel: card.slot.dismissLabel }) }]
    expect(card.notices).toEqual(guidance)
    expect(project([stale, shot(2, { offer: 'sent' })], [facts(1), facts(2)]).notices).toEqual(guidance)
    expect(project([stale, shot(2)], [facts(1), facts(2)]).notices).toEqual([])
    expect(card.pointers[0]!.outcome).toBe('agentPanelV4.spendCard.failure.generation_requote_required')
    expect(card.slot.confirmLabel).toBe('agentPanelV4.spendCard.goCheck(shot=镜 01)')
    expect(card.slot.dismissLabel).toBe('agentPanelV4.spendCard.decline')
    expect(card.primary).toEqual({ kind: 'locate', nodeId: 'n1', label: '镜 01', edit: false })

    // 仅点击后输入变化，按新的可见输入仍可重试，已送过或尚未决定的也不跟着送。
    const changed = shot(2, { offer: 'not_sent', failure: { kind: 'not_sent', code: 'generation_quote_changed' } })
    const retrying = [stale, changed, shot(3, { offer: 'sent' }), shot(4)]
    const amounts = [facts(1), facts(2, { resolution: '720p', price: priced(7) }), facts(3), facts(4)]
    const mixed = project(retrying, amounts)
    expect(mixed.primary).toEqual({ kind: 'retry', shotIds: ['s2'] })
    expect(mixed.slot.confirmLabel).toBe(`agentPanelV4.spendCard.retry · ${aboutCredits('7')}`)
    expect(mixed.summary).toContain('720p')
    expect(project(retrying, amounts, { repricing: true }).slot).toMatchObject({
      actionsDisabled: true, confirmLabel: 'agentPanelV4.spendCard.retry', dismissLabel: 'agentPanelV4.spendCard.decline',
    })
    expect(project([changed], [facts(2, { price: null })]).slot.confirmLabel)
      .toBe('agentPanelV4.spendCard.retry · generationCommon.composer.sendCost.unknownPill')
    const another = shot(3, { offer: 'not_sent', failure: { kind: 'not_sent', code: 'provider_not_reached' } })
    expect(project([another, changed], [facts(3, { price: priced(3) }), amounts[1]!]).slot.confirmLabel)
      .toBe(`agentPanelV4.spendCard.retry · ${aboutCredits('10')}`)
    expect(project([stale, changed], [facts(1), facts(2)]).notices, '还可重试别的镜，不能引导关掉整个出价').toEqual([])
  })

  it('参数被拒：「先不发了 · 去改镜 N」，点了定位到那个节点（不给「再试一次」：同样的参数再发一次还是被拒）', () => {
    const card = project(
      [shot(1, { offer: 'sent' }), shot(2, { offer: 'not_sent', failure: { kind: 'parameter_rejected', code: 'provider_rejected' } })],
      [facts(1), facts(2)],
    )
    expect(card.slot.title).toBe('agentPanelV4.spendCard.failedTitle.rejected(shot=镜 02)')
    expect(card.slot.confirmLabel).toBe('agentPanelV4.spendCard.goEdit(shot=镜 02)')
    expect(card.slot.confirmIcon).toBe('locate')
    expect(card.notices).toEqual([])
    expect(card.pointers[1]!.outcome).toBe('agentPanelV4.spendCard.failure.provider_rejected')
    expect(card.primary).toEqual({ kind: 'locate', nodeId: 'n2', label: '镜 02', edit: true })
  })

  it('结果未知：不说没花钱，下一步是去节点上核对（不是再发一次）', () => {
    const card = project([shot(1, { offer: 'unknown' }), shot(2)], [facts(1), facts(2)])
    expect(card.slot.title).toBe('agentPanelV4.spendCard.failedTitle.unclear(shot=镜 01)')
    expect(card.notices).toEqual([])
    expect(card.pointers[0]!.outcome).toBe('agentPanelV4.spendCard.failure.unclear')
    expect(JSON.stringify(card)).not.toContain('submissionNotSent')
    expect(card.slot.confirmLabel).toBe('agentPanelV4.spendCard.goCheck(shot=镜 01)')
    expect(card.primary).toEqual({ kind: 'locate', nodeId: 'n1', label: '镜 01', edit: false })
    expect(card.pointers[0]!.hostFailure).toBe('agentPanelV4.spendCard.pointerUnclear')
  })

  it('没登记的码按种类说：没发出去 = 这次没花钱、可以再试；参数被拒 = 去节点里改', () => {
    const notSent = project([shot(1, { offer: 'not_sent', failure: { kind: 'not_sent', code: 'some_new_code' } })], [facts(1)])
    expect(notSent.pointers[0]!.outcome).toBe('generationCommon.observability.error.submissionNotSent.reason')
    const rejected = project([shot(1, { offer: 'not_sent', failure: { kind: 'parameter_rejected', code: 'some_new_code' } })], [facts(1)])
    expect(rejected.pointers[0]!.outcome).toBe('agentPanelV4.spendCard.failure.rejectedFallback')
  })

  it('没发出去的节点已经不在画布上：不再当成要处理的那一镜', () => {
    const card = project([shot(1, { offer: 'not_sent', failure: { kind: 'not_sent', code: 'canvas_node_missing' } }), shot(2)], [facts(1, { present: false }), facts(2)])
    expect(card.slot.failed).toBeUndefined()
    expect(card.primary).toEqual({ kind: 'generate', shotIds: ['s2'] })
  })
})

describe('付费卡投影 · 本机预检（按下之前就判得出发不出去）', () => {
  const blocked = (code: string, kind: 'not_sent' | 'parameter_rejected' = 'parameter_rejected') => ({ blocked: { kind, code } })

  it('有别的段能发：那一镜一行红字说明、不进 N，指向元素写「发不出去」', () => {
    const card = project([shot(1), shot(2), shot(3)], [facts(1), facts(2, blocked('prompt_required')), facts(3)])
    expect(card.slot.failed).toBeUndefined()
    expect(card.slot.confirmLabel).toBe(`agentPanelV4.spendCard.generateAll(count=2) · ${aboutCredits('1.4')}`)
    expect(card.notices).toEqual([{ tone: 'danger', text: 'agentPanelV4.spendCard.blockedNotice(shot=镜 02,reason=agentPanelV4.spendCard.failure.prompt_required)' }])
    expect(card.pointers[1]).toMatchObject({ hostFailure: 'agentPanelV4.spendCard.pointerCannotSend', exclusion: 'exclude' })
    expect(card.primary).toEqual({ kind: 'generate', shotIds: ['s1', 's3'] })
  })

  it('一段能发的都没有：失败样子留在卡里，参数那一类「去改」，节点在忙那一类「去看」', () => {
    const rejected = project([shot(1)], [facts(1, blocked('model_not_selected'))])
    expect(rejected.slot.title).toBe('agentPanelV4.spendCard.failedTitle.blocked(shot=镜 01)')
    expect(rejected.slot.confirmLabel).toBe('agentPanelV4.spendCard.goEdit(shot=镜 01)')
    expect(rejected.primary).toEqual({ kind: 'locate', nodeId: 'n1', label: '镜 01', edit: true })
    const busy = project([shot(1)], [facts(1, blocked('node_generation_in_flight', 'not_sent'))])
    expect(busy.slot.confirmLabel).toBe('agentPanelV4.spendCard.goCheck(shot=镜 01)')
  })
})

describe('付费卡投影 · 托管披露、刹车、空卡', () => {

  it('直接生成档的刹车退回这张卡：三种样子都多一行说明，别的不变', () => {
    for (const [reason, key] of [['retry-limit', 'brakeRetry'], ['out-of-plan', 'brakeOutOfPlan'], ['stopped', 'brakeStopped'], ['recommended-model', 'brakeRecommendedModel']] as const) {
      const card = project([shot(1)], [facts(1)], {}, { brake: { reason } })
      expect(card.slot.summary).toBe(`agentPanelV4.${key}.title`)
      expect(card.slot.title).toBe('')
    }
    const failed = project([shot(1, { offer: 'unknown' })], [facts(1)], {}, { brake: { reason: 'retry-limit' } })
    expect(failed.slot.summary).toBe('agentPanelV4.brakeRetry.title')
  })

  it('一镜都没有：不出卡', () => {
    expect(projectSpendCard(pending([]), [], IDLE, t, { locale: 'zh-CN', unit: 'credits' })).toBeUndefined()
  })
})

describe('确认条第一行：这一批都一样的参数', () => {
  it('读不出就不印；逐镜不同的那一样不进这一行（回到各自那一行），不拆成「×2 · ×1」', () => {
    expect(spendCardCommonParams([], t)).toBeUndefined()
    expect(spendCardCommonParams([facts(1, { model: '', aspect: null, resolution: null, durationSec: null })], t)).toBeUndefined()
    expect(spendCardCommonParams([facts(1), facts(2, { model: 'Kling 2.5' })], t)).toBe('16:9 · 480p · agentPanelV4.spendCard.perShotSeconds(value=4s)')
    expect(spendCardCommonParams([facts(1), facts(2, { model: 'Kling 2.5' })], t, true), '「Nomi 选的」挂在模型上：模型逐镜不同就不出现').not.toContain('summaryPickedModel')
  })

  // 走查抓到的：两镜比例自动、一镜在节点里改成 16:9，整齐那一行只印第一镜的值——第一镜正好是 16:9 时，卡对三镜都说 16:9。
  // 读不出的那一格放在哪一镜、哪一样上都一样：它和读得出的不同，共同那一行永远不替它说一个值。
  const READS: ReadonlyArray<readonly ['aspect' | 'resolution' | 'model', string, null | '']> = [
    ['aspect', '16:9', null],
    ['resolution', '1K', null],
    ['model', 'GPT Image 2', ''],
  ]
  it.each(READS.flatMap(([key, value, empty]) => [0, 1, 2].map((readable) => [key, value, readable, empty] as const)))(
    '%s=%s，三镜里只有第 %i 镜（0 基）读得出：不被说成三镜都是它',
    (key, value, readable, empty) => {
      const shots = [1, 2, 3].map((index) => facts(index, { aspect: '16:9', resolution: '1K', model: 'GPT Image 2', [key]: index - 1 === readable ? value : empty } as Partial<SpendCardShotFacts>))
      const line = spendCardCommonParams(shots, t)!
      expect(line.split(' · ')).not.toContain(value)
    },
  )

  it('三镜都读不出那一样：整齐，那一样不印（不是「逐镜不同」）', () => {
    expect(spendCardCommonParams([1, 2, 3].map((index) => facts(index, { aspect: null })), t)).toBe('Seedance 2.0 Fast · 480p · agentPanelV4.spendCard.perShotSeconds(value=4s)')
  })
})

// 板 2026-11-15 ask.title：等人决定时确认条不画标题问话（按钮已经说了要做什么、几段）；只有一段都不剩要交时说那一句「没有要生成的了」。
describe('确认条 · 等人决定不画标题', () => {
  const dictionaries = { 'zh-CN': zhAgentPanelV4, en: enAgentPanelV4 } as const
  it.each(['zh-CN', 'en'] as const)('%s：「没有要生成的了」不带数量占位、没有数字；问话标题键已删', (locale) => {
    const dictionary = dictionaries[locale]
    expect(dictionary.spendCard.titleNothing).not.toMatch(/\{\{|\d/)
    expect(Object.keys(dictionary).filter((key) => key.startsWith('spendParamsTitle'))).toEqual([])
  })

  const shots = (count: number, kind: 'image' | 'video') => Array.from({ length: count }, (_, index) => shot(index + 1, { kind }))
  const factsFor = (count: number, kind: 'image' | 'video') => Array.from({ length: count }, (_, index) => facts(index + 1, kind === 'image' ? { durationSec: null } : {}))


  it.each(['zh-CN', 'en'] as const)('%s：1 / 3 / 12 段，图片和视频，标题都是空的；数量只在主按钮', (locale) => {
    for (const kind of ['image', 'video'] as const) {
      for (const count of [1, 3, 12]) {
        const card = projectSpendCard(pending(shots(count, kind)), factsFor(count, kind), IDLE, realT(locale), { locale, unit: 'credits' })!
        expect(card.slot.title, `${locale} ${kind} ${count}`).toBe('')
        if (count > 1) expect(card.slot.confirmLabel).toContain(String(count))
      }
    }
    const nothing = projectSpendCard(pending([shot(1, { offer: 'removed' }), shot(2, { offer: 'removed' })]), [facts(1), facts(2)], IDLE, realT(locale), { locale, unit: 'credits' })!
    expect(nothing.slot.title).toBe(dictionaries[locale].spendCard.titleNothing)
  })

  it('#81: 六镜同价时主按钮直接携带整批预估合计，去掉一镜跟着减；全未知标未知，重算中/本机不乱印', () => {
    const six = projectSpendCard(pending(shots(6, 'video')), factsFor(6, 'video'), IDLE, realT('zh-CN'), { locale: 'zh-CN', unit: 'credits' })!
    expect(six.slot.price, '同价不重复展开逐镜折叠').toBeUndefined()
    expect(six.slot.confirmLabel).toContain('4.2')

    const five = projectSpendCard(
      pending([shot(1), shot(2, { offer: 'removed' }), shot(3), shot(4), shot(5), shot(6)]),
      factsFor(6, 'video'),
      IDLE,
      realT('zh-CN'),
      { locale: 'zh-CN', unit: 'credits' },
    )!
    expect(five.slot.confirmLabel).toContain('3.5')

    const explicitUnknown: VendorPricePreview = { kind: 'unknown', reason: 'token', asOf: '2026-12-14' }
    const allUnknown = projectSpendCard(
      pending([shot(1), shot(2)]),
      [facts(1, { price: explicitUnknown }), facts(2, { price: explicitUnknown })],
      IDLE,
      realT('zh-CN'),
      { locale: 'zh-CN', unit: 'credits' },
    )!
    expect(allUnknown.slot.confirmLabel).toContain('价未知')

    const local: VendorPricePreview = { kind: 'local', origin: 'local', source: 'comfy', unit: 'usd', usd: 0 }
    const localCard = projectSpendCard(
      pending([shot(1), shot(2)]),
      [facts(1, { price: local }), facts(2, { price: local })],
      IDLE,
      realT('zh-CN'),
      { locale: 'zh-CN', unit: 'credits' },
    )!
    expect(localCard.slot.price).toBeUndefined()
    expect(localCard.slot.confirmLabel).not.toMatch(/积分|¥|\$|0/)

    const loading = projectSpendCard(
      pending(shots(2, 'video')),
      [facts(1), facts(2, { price: explicitUnknown })],
      { ...IDLE, repricing: true },
      realT('zh-CN'),
      { locale: 'zh-CN', unit: 'credits' },
    )!
    expect(loading.slot.confirmLabel).not.toContain('价未知')
    expect(loading.slot.confirmLabel).not.toContain('0.7')
  })
})
