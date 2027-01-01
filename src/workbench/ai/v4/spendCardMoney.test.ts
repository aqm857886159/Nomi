import { describe, expect, it } from 'vitest'
import type { VendorAccountBalance } from '../../../../electron/shared/contracts/vendorAccountBalance'
import type { VendorPricePreview } from '../../../../electron/shared/contracts/vendorPricePreview'
import type { StarterVideoResolution } from '../../../../electron/shared/contracts/generationModelDefaultsContract'
import i18n from '../../../i18n'
import { projectSpendCard, spendCardPayeeKey, type SpendCardShotFacts } from './agentPanelSpendCard'
import type { SpendCardMoneyOptions } from './spendCardMoney'

// 带 480p / 720p 两格的确认卡（没定过默认视频模型的新装的人）：格子上的数、主按钮上的数、按钮左边的余额，说的是同一件事。
// 每条测试都看整张卡（`projectSpendCard`），不单看某个小函数：改一处忘了另一处，这里就红。

/** 价那一句（`priceTotalsText`）的几个词照真的写，断言读得出他看到的是什么。 */
const SAID: Record<string, string> = { credits: '{} 积分', about: '约 {}', atLeast: '至少 {}', unknownPill: '价未知' }
const t = (key: string, options?: Record<string, unknown>): string =>
  SAID[key.split('.').pop()!]?.replace('{}', String(options && Object.values(options)[0])) ?? (options ? `${key.split('.').slice(-2).join('.')}(${Object.values(options).join('|')})` : key.split('.').slice(-2).join('.'))
const realT = (locale: string) => i18n.getFixedT(locale) as unknown as typeof t
const PER_SECOND: Record<StarterVideoResolution, number> = { '480p': 0.0181512, '720p': 0.0390344 }
const usd = (value: number, kind: 'estimate' | 'lower-bound' = 'estimate'): VendorPricePreview =>
  ({ kind, origin: 'snapshot', asOf: '2026-12-27', unit: 'usd', usd: value, credits: value * 10, creditsConversionAsOf: '2026-11-23', source: 'snapshot' })
const PAYEE = { vendorKey: 'apimart', vendorName: 'APIMart', topUpUrl: 'https://example.com/top-up', balance: null } as const
const balance = (remainCredits: number | null, unlimited = false) => ({ remainCredits, unlimited }) as unknown as VendorAccountBalance

function starterShot(at: StarterVideoResolution = '480p', overrides: Partial<SpendCardShotFacts> & { durationSec?: number; prices?: Record<StarterVideoResolution, VendorPricePreview | null> } = {}): SpendCardShotFacts {
  const { prices: given, ...rest } = overrides
  const seconds = rest.durationSec ?? 5
  const prices = given ?? { '480p': usd(PER_SECOND['480p'] * seconds), '720p': usd(PER_SECOND['720p'] * seconds) }
  return {
    present: true, shotRef: '镜 01', model: 'Seedance 2.0 Mini', aspect: '9:16', durationSec: seconds, resolution: at,
    selected: { providerId: 'apimart', modelId: 'mini' }, vendorKey: 'apimart', price: prices[at], starter: { resolution: at, prices }, ...rest,
  }
}
const named = (overrides: Partial<SpendCardShotFacts> = {}): SpendCardShotFacts => ({
  ...starterShot(), model: 'Kling V4', resolution: '1080p', price: usd(0.5), ...overrides, starter: undefined,
})

function card(facts: readonly SpendCardShotFacts[], options: Partial<SpendCardMoneyOptions> = {}, view: { repricing?: boolean } = {}, offers: Record<number, 'taken_by_canvas'> = {}) {
  return projectSpendCard({
    projectId: 'p', runId: 'r', operationId: 'op', planVersion: 1, quoteId: 'q', handOverRevision: 0, currency: 'CNY',
    shots: facts.map((_, index) => ({ shotId: `s${index}`, nodeId: `n${index}`, index: index + 1, kind: 'video' as const, draftedModel: { providerId: 'apimart', modelId: 'mini' }, offer: offers[index] ?? 'undecided' as const })),
  }, facts, { busy: false, stopping: false, ...view }, options.locale ? realT(options.locale) : t,
  { locale: 'zh-CN', unit: 'cny', payee: PAYEE, ...options })!
}
const cells = (facts: readonly SpendCardShotFacts[], options: Partial<SpendCardMoneyOptions> = {}) =>
  Object.fromEntries(card(facts, options).tier!.cells.map(({ value, price }) => [value, price]))
const three = (at: StarterVideoResolution = '480p') => [starterShot(at), starterShot(at), starterShot(at)]

describe('两格写的是整批的数，按钮写的是选中那一格的数', () => {
  it('三条 5 秒：¥1.83 / ¥3.93；停在哪一格，按钮上就是哪一格的数，全卡只写这一遍', () => {
    expect(cells(three())).toEqual({ '480p': '约 ¥1.83', '720p': '约 ¥3.93' })
    expect(card(three()).tier!.selected).toBe('480p')
    expect(card(three()).slot.confirmLabel).toBe('tier.generate(3) · 约 ¥1.83')
    expect(JSON.stringify(card(three()).slot.account), '按钮左边不再说扣多少').not.toContain('1.83')
    expect(card(three('720p')).tier!.selected).toBe('720p')
    expect(card(three('720p')).slot.confirmLabel).toBe('tier.generate(3) · 约 ¥3.93')
    expect(card(three()).slot.confirmReserve, '两档都按更长的那一句占宽，换格按钮不跳').toHaveLength(card(three('720p')).slot.confirmReserve!.length)
    expect(card(three()).slot.price, '两格已经写了钱，不再出逐镜折叠').toBeUndefined()
  })

  it('自己挑过型号的那条不跟着换，但它的钱两格都算进去；行尾说清是哪个型号、哪一档', () => {
    const facts = [starterShot(), named()]
    expect(cells(facts)).toEqual({ '480p': '约 ¥3.97', '720p': '约 ¥4.67' })
    expect(card(facts).summary).toBe('tier.restModel(1|Seedance 2.0 Mini) · 9:16 · tier.eachSeconds(5)')
    expect(card(facts).pointers.map((pointer) => pointer.note)).toEqual([undefined, 'Kling V4 · 1080p'])
  })

  it('更长的那条用另一个型号：第一行说短的，长的自己说型号、清晰度、几秒', () => {
    const facts = [starterShot(), starterShot(), starterShot('480p', { model: 'Seedance 2.5', durationSec: 20 })]
    expect(card(facts).summary).toBe('tier.restModel(2|Seedance 2.0 Mini) · 9:16 · tier.eachSeconds(5)')
    expect(card(facts).pointers.map((pointer) => pointer.note)).toEqual([undefined, undefined, 'Seedance 2.5 · 480p · tier.seconds(20)'])
  })

  it('几条不在同一格上：两格都不亮，按钮写的是它们此刻各自那一档加起来的数', () => {
    const mixed = card([starterShot('480p'), starterShot('720p')])
    expect(mixed.tier!.selected).toBeNull()
    expect(mixed.slot.confirmLabel).toBe('tier.generate(2) · 约 ¥1.92')
  })

  it('没有归两格管的镜头：不出两格', () => {
    expect(card([named(), named()]).tier).toBeUndefined()
  })
})

describe('估不准就照实说，不给偏低的数', () => {
  it('一条估不出、或供应商带参考图可能更贵：两格和按钮都说「至少」；一条都估不出：说价未知，不写 0', () => {
    const lower = { '480p': usd(0.1, 'lower-bound'), '720p': usd(0.2, 'lower-bound') }
    expect(cells([starterShot(), starterShot('480p', { prices: lower })])).toEqual({ '480p': '至少 ¥1.28', '720p': '至少 ¥2.65' })
    expect(card([starterShot(), starterShot('480p', { prices: { '480p': null, '720p': null } })]).slot.confirmLabel).toBe('tier.generate(2) · 至少 ¥0.61')
    const none = [starterShot('480p', { prices: { '480p': null, '720p': null } })]
    expect(cells(none)).toEqual({ '480p': '价未知', '720p': '价未知' })
    expect(card(none).slot.confirmLabel).toBe('tier.generate(1) · 价未知')
  })

  it('换了格、新价还没回来：主按钮不让按，也不闪一下「价未知」；老用户的卡没有这一条', () => {
    const waiting = card([starterShot('480p', { prices: { '480p': null, '720p': null } })], {}, { repricing: true })
    expect([waiting.slot.confirmLabel, waiting.tier!.cells.map((cell) => cell.price)]).toEqual(['tier.generate(1)', [null, null]])
    expect(card(three(), {}, { repricing: true }).slot.actionsDisabled).toBe(true)
    expect(card(three()).slot.actionsDisabled).toBeUndefined()
    expect(card([named()], {}, { repricing: true }).slot.actionsDisabled).toBeUndefined()
  })
})

describe('从谁的账户扣', () => {
  const at = (remain: VendorAccountBalance | null, options: Partial<SpendCardMoneyOptions> = {}) =>
    card(three(), { payee: { ...PAYEE, balance: remain }, ...options })

  it.each(['zh-CN', 'en'])('%s：两档和回执含粗估，只有正式报价超过余额才改为充值', (locale) => {
    const zh = locale === 'zh-CN'
    const rough = (credits: number): VendorPricePreview => ({
      kind: 'rough', origin: 'snapshot', asOf: '2026-12-27', source: 'snapshot', mediaKind: 'video',
      basis: 'official-token', sourceReason: 'token', unit: 'usd', usd: credits / 10, credits, creditsConversionAsOf: '2026-11-23',
    })
    const starter = starterShot('480p', { prices: { '480p': rough(2), '720p': rough(4) } })
    const show = (remain: number, price: VendorPricePreview | null) => card([starter, named({ price })], {
      locale, unit: 'credits', payee: { ...PAYEE, balance: balance(remain) },
    })
    const mixed = show(1, usd(0.1))
    expect(mixed.tier!.cells.map(cell => cell.price)).toEqual(zh ? ['约 3 积分', '约 5 积分'] : ['about 3 credits', 'about 5 credits'])
    expect(mixed.slot.confirmLabel).toBe(zh ? '生成 2 条 · 约 3 积分' : 'Generate 2 · about 3 credits')
    expect(mixed.asking).toMatchObject({ nodeIds: ['n0', 'n1'], totals: { unknownCount: 0, subtotals: [{ credits: 3 }] } })
    expect(mixed.primary).toEqual({ kind: 'generate', shotIds: ['s0', 's1'] })
    expect(mixed.slot.account?.short).toBeUndefined()

    const short = show(0.25, usd(0.1))
    expect(short.primary).toEqual({ kind: 'topUp', vendorKey: PAYEE.vendorKey, url: PAYEE.topUpUrl })
    expect(short.slot.confirmLabel).toBe(zh ? '去充值' : 'Top up')
    expect(short.slot.account?.short).toBe(zh ? '还差 0.75 积分' : '0.75 credits short')

    const onlyRough = show(0, rough(1))
    expect(onlyRough.slot.confirmLabel).toBe(mixed.slot.confirmLabel)
    expect(onlyRough.primary).toEqual(mixed.primary)
    expect(onlyRough.slot.account?.short).toBeUndefined()
    expect(show(0, { kind: 'local', origin: 'local', unit: 'usd', usd: 0, source: 'local' }).slot.confirmLabel)
      .toBe(zh ? '生成 2 条 · 约 2 积分' : 'Generate 2 · about 2 credits')
    for (const price of [null, usd(NaN), rough(0), usd(0.1, 'lower-bound')]) {
      const floor = price?.kind === 'lower-bound' ? 3 : 2
      expect(show(2, price).slot.confirmLabel).toBe(zh ? `生成 2 条 · 至少 ${floor} 积分` : `Generate 2 · at least ${floor} credits`)
    }
  })

  it('输入变化后，按重试镜当前 720p 的金额核余额，不借已过期或尚未决定镜头的付款方', () => {
    const facts = [named({ vendorKey: 'expired' }), starterShot('720p'), named({ vendorKey: 'other' })]
    const pending = {
      projectId: 'p', runId: 'r', operationId: 'op', planVersion: 1, quoteId: 'q', handOverRevision: 1, currency: 'CNY',
      shots: facts.map((_, index) => ({
        shotId: `s${index}`, nodeId: `n${index}`, index: index + 1, kind: 'video' as const,
        draftedModel: { providerId: 'apimart', modelId: 'mini' },
        ...(index === 2 ? { offer: 'undecided' as const } : {
          offer: 'not_sent' as const,
          failure: { kind: 'not_sent' as const, code: index === 0 ? 'generation_requote_required' as const : 'generation_quote_changed' as const },
        }),
      })),
    } as const
    expect(spendCardPayeeKey(pending.shots, facts)).toBe(PAYEE.vendorKey)
    const retryAt = (credits: number) => projectSpendCard(pending, facts, { busy: false, stopping: false }, t,
      { locale: 'zh-CN', unit: 'cny', payee: { ...PAYEE, balance: balance(credits) } })!
    expect(retryAt(1.5).primary).toEqual({ kind: 'topUp', vendorKey: 'apimart', url: PAYEE.topUpUrl })
    expect(retryAt(1.5).slot.confirmIcon).toBe('external')
    expect(retryAt(2).primary).toEqual({ kind: 'retry', shotIds: ['s1'] })
  })

  it('余额读得到：只说余额多少，和按钮上的价同一个单位；点余额去那一家的账户页', () => {
    expect(at(balance(23.4)).slot.account).toEqual({ text: 'account.balance(APIMart|约 ¥15.71)', hint: 'account.payee(APIMart)', url: PAYEE.topUpUrl })
  })

  it('余额读不到 / 不限额：不编余额，说从谁的账户扣', () => {
    for (const remain of [null, balance(null), balance(0, true)]) {
      expect(at(remain).slot.account).toMatchObject({ text: 'account.fromAccount(APIMart)' })
    }
  })

  it('余额不够：说还差多少，主按钮变成去充值；够了就还是生成', () => {
    const short = at(balance(1.5))
    expect(short.slot.account).toMatchObject({ text: 'account.balance(APIMart|约 ¥1.01)', short: 'account.short(¥0.82)' })
    expect([short.slot.confirmLabel, short.slot.confirmReserve]).toEqual(['sendCostLowBalance.topUp', 'tier.generate(3) · 约 ¥1.83'])
    expect(short.primary).toEqual({ kind: 'topUp', vendorKey: 'apimart', url: PAYEE.topUpUrl })
    expect(short.slot.confirmIcon).toBe('external')
    // 只有粗估时价照写、余额照写，但粗估可能比真扣的高：不说「还差」，也不把他拦去充值。
    const guess = Object.fromEntries((['480p', '720p'] as const).map((value) => [value, { ...usd(PER_SECOND[value] * 5), kind: 'rough' }])) as unknown as Record<StarterVideoResolution, VendorPricePreview>
    const rough = card([starterShot('480p', { prices: guess })], { payee: { ...PAYEE, balance: balance(0.1) } })
    expect(rough.slot).toMatchObject({ confirmLabel: expect.stringContaining('约 ¥0.61'), account: { text: expect.stringContaining('account.balance') } })
    expect(rough.primary.kind).toBe('generate')
    expect(at(balance(2.8)).primary).toMatchObject({ kind: 'generate' })
  })

  it('单位是积分：整张卡都写「积分」两个字，没有第二种', () => {
    const credits = at(balance(23.4), { unit: 'credits' })
    expect(credits.tier!.cells.map((cell) => cell.price)).toEqual(['约 2.72 积分', '约 5.86 积分'])
    expect(credits.tier!.cells.map((cell) => cell.bare), '窄了先让掉「约」，数和单位不动').toEqual(['2.72 积分', '5.86 积分'])
    expect(credits.slot.confirmLabel).toBe('tier.generate(3) · 约 2.72 积分')
    expect(credits.slot.account!.text).toBe('account.balance(APIMart|23.4 积分)')
    expect(JSON.stringify(credits)).not.toMatch(/[¥$]/)
  })

  it('不止一家收钱：不说余额；一共多少照旧在按钮上', () => {
    const { slot } = card(three(), { payee: undefined })
    expect([slot.account, slot.confirmLabel]).toEqual([undefined, 'tier.generate(3) · 约 ¥1.83'])
  })

  it('有一条已经在画布上单独出了：按钮说剩下几条、多少钱', () => {
    expect(card(three(), {}, {}, { 0: 'taken_by_canvas' }).slot.confirmLabel).toBe('tier.generateRest(2) · 约 ¥1.22')
  })
})

it.each(['zh-CN', 'en'] as const)('%s 词典里每一句都有，没有露出占位', (locale) => {
  const real = realT(locale)
  for (const remain of [null, balance(23.4), balance(1.5)]) {
    const model = projectSpendCard({
      projectId: 'p', runId: 'r', operationId: 'op', planVersion: 1, quoteId: 'q', handOverRevision: 0, currency: 'CNY',
      shots: [{ shotId: 's', nodeId: 'n', index: 1, kind: 'video', draftedModel: { providerId: 'apimart', modelId: 'mini' }, offer: 'undecided' }],
    }, [starterShot()], { busy: false, stopping: false }, real, { locale, unit: 'usd', payee: { ...PAYEE, balance: remain } })!
    expect(JSON.stringify(model)).not.toMatch(/agentPanelV4\.|\{\{/)
  }
})
