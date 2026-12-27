import { describe, expect, it } from 'vitest'
import type { VendorAccountBalance } from '../../../../electron/shared/contracts/vendorAccountBalance'
import type { VendorPricePreview } from '../../../../electron/shared/contracts/vendorPricePreview'
import type { StarterVideoResolution } from '../../../../electron/shared/contracts/generationModelDefaultsContract'
import i18n from '../../../i18n'
import { projectSpendCard, type SpendCardShotFacts } from './agentPanelSpendCard'
import type { SpendCardMoneyOptions } from './spendCardMoney'

// 带 480p / 720p 两格的确认卡（没定过默认视频模型的新装的人）：格子上的数、左下角的数、主按钮，三处说的是同一件事。
// 每条测试都看整张卡（`projectSpendCard`），不单看某个小函数：改一处忘了另一处，这里就红。

const t = (key: string, options?: Record<string, unknown>): string =>
  options ? `${key.split('.').slice(-2).join('.')}(${Object.values(options).join('|')})` : key.split('.').slice(-2).join('.')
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
  }, facts, { busy: false, stopping: false, ...view }, t, { locale: 'zh-CN', unit: 'cny', payee: PAYEE, ...options })!
}
const cells = (facts: readonly SpendCardShotFacts[], options: Partial<SpendCardMoneyOptions> = {}) =>
  card(facts, options).tier!.cells.map(({ value, total }) => [value, total.words, total.atLeast])
const three = (at: StarterVideoResolution = '480p') => [starterShot(at), starterShot(at), starterShot(at)]

describe('两格写的是整批的数，左下角写的是选中那一格的数', () => {
  it('三条 5 秒：¥1.83 / ¥3.93；停在哪一格，左下角就是哪一格的数', () => {
    expect(cells(three())).toEqual([['480p', '¥1.83', false], ['720p', '¥3.93', false]])
    expect(card(three()).tier!.selected).toBe('480p')
    expect(card(three()).slot.total?.text).toBe('total.amount(¥1.83)')
    expect(card(three('720p')).tier!.selected).toBe('720p')
    expect(card(three('720p')).slot.total?.text).toBe('total.amount(¥3.93)')
    expect(card(three()).slot.price, '两格已经写了钱，不再出逐镜折叠').toBeUndefined()
    expect(card(three()).slot.confirmLabel).toBe('tier.generate(3)')
  })

  it('自己挑过型号的那条不跟着换，但它的钱两格都算进去；行尾说清是哪个型号、哪一档', () => {
    const facts = [starterShot(), named()]
    expect(cells(facts)).toEqual([['480p', '¥3.97', false], ['720p', '¥4.67', false]])
    expect(card(facts).summary).toBe('tier.restModel(1|Seedance 2.0 Mini) · 9:16 · tier.eachSeconds(5)')
    expect(card(facts).pointers.map((pointer) => pointer.note)).toEqual([undefined, 'Kling V4 · 1080p'])
  })

  it('更长的那条用另一个型号：第一行说短的，长的自己说型号、清晰度、几秒', () => {
    const facts = [starterShot(), starterShot(), starterShot('480p', { model: 'Seedance 2.5', durationSec: 20 })]
    expect(card(facts).summary).toBe('tier.restModel(2|Seedance 2.0 Mini) · 9:16 · tier.eachSeconds(5)')
    expect(card(facts).pointers.map((pointer) => pointer.note)).toEqual([undefined, undefined, 'Seedance 2.5 · 480p · tier.seconds(20)'])
  })

  it('几条不在同一格上：两格都不亮，左下角写的是它们此刻各自那一档加起来的数', () => {
    const mixed = card([starterShot('480p'), starterShot('720p')])
    expect(mixed.tier!.selected).toBeNull()
    expect(mixed.slot.total?.text).toBe('total.amount(¥1.92)')
  })

  it('没有归两格管的镜头：不出两格', () => {
    expect(card([named(), named()]).tier).toBeUndefined()
  })
})

describe('估不准就照实说，不给偏低的数', () => {
  it('一条估不出、或供应商带参考图可能更贵：两格和左下角都说「至少」；一条都估不出：说价未知，不写 0', () => {
    const lower = { '480p': usd(0.1, 'lower-bound'), '720p': usd(0.2, 'lower-bound') }
    expect(cells([starterShot(), starterShot('480p', { prices: lower })])).toEqual([['480p', '¥1.28', true], ['720p', '¥2.65', true]])
    expect(card([starterShot(), starterShot('480p', { prices: { '480p': null, '720p': null } })]).slot.total?.text).toBe('total.amountAtLeast(¥0.61)')
    const none = [starterShot('480p', { prices: { '480p': null, '720p': null } })]
    expect(cells(none)).toEqual([['480p', null, true], ['720p', null, true]])
    expect(card(none).slot.total).toMatchObject({ text: 'total.unknown' })
  })

  it('换了格、新价还没回来：主按钮不让按；老用户的卡没有这一条', () => {
    expect(card(three(), {}, { repricing: true }).slot.actionsDisabled).toBe(true)
    expect(card(three()).slot.actionsDisabled).toBeUndefined()
    expect(card([named()], {}, { repricing: true }).slot.actionsDisabled).toBeUndefined()
  })
})

describe('从谁的账户扣', () => {
  const at = (remain: VendorAccountBalance | null, options: Partial<SpendCardMoneyOptions> = {}) =>
    card(three(), { payee: { ...PAYEE, balance: remain }, ...options })

  it('余额读得到：扣约多少 + 余额多少，同一个单位；点余额去那一家的账户页', () => {
    expect(at(balance(23.4)).slot.total).toEqual({
      text: 'total.charge(¥1.83)',
      account: { text: 'total.balance(APIMart|≈¥15.71)', hint: 'total.payee(APIMart)', url: PAYEE.topUpUrl },
    })
  })

  it('余额读不到 / 不限额：不编余额，说从谁的账户扣', () => {
    for (const remain of [null, balance(null), balance(0, true)]) {
      expect(at(remain).slot.total).toMatchObject({ text: 'total.amount(¥1.83)', account: { text: 'total.fromAccount(APIMart)' } })
    }
  })

  it('余额不够：说还差多少，主按钮变成去充值；够了就还是生成', () => {
    const short = at(balance(1.5))
    expect(short.slot.total).toMatchObject({ text: 'total.short(¥0.82)', short: true, reserve: 'total.charge(¥1.83)' })
    expect(short.primary).toEqual({ kind: 'topUp', vendorKey: 'apimart', url: PAYEE.topUpUrl })
    expect(short.slot.confirmIcon).toBe('external')
    expect(at(balance(2.8)).primary).toMatchObject({ kind: 'generate' })
  })

  it('选的单位是积分：整张卡都是积分；格子里写着扣多少了，左下角只留余额', () => {
    const credits = at(balance(23.4), { unit: 'credits' })
    expect(credits.tier!.cells.map((cell) => cell.total.parts)).toEqual([[{ text: '2.72', unit: 'credits' }], [{ text: '5.86', unit: 'credits' }]])
    expect(credits.slot.total).toMatchObject({ account: { text: 'total.balance(APIMart|23.4)' } })
    expect(credits.slot.total!.text).toBeUndefined()
    expect(JSON.stringify(credits)).not.toMatch(/[¥$]/)
  })

  it('不止一家收钱：不说余额，只说一共扣多少', () => {
    expect(card(three(), { payee: undefined }).slot.total).toEqual({ text: 'total.charge(¥1.83)' })
  })

  it('有一条已经在画布上单独出了：按钮说剩下几条、多少钱', () => {
    expect(card(three(), {}, {}, { 0: 'taken_by_canvas' }).slot.confirmLabel).toBe('tier.generateRest(2|≈¥1.22)')
  })
})

it.each(['zh-CN', 'en'] as const)('%s 词典里每一句都有，没有露出占位', (locale) => {
  const real = i18n.getFixedT(locale) as unknown as typeof t
  for (const remain of [null, balance(23.4), balance(1.5)]) {
    const model = projectSpendCard({
      projectId: 'p', runId: 'r', operationId: 'op', planVersion: 1, quoteId: 'q', handOverRevision: 0, currency: 'CNY',
      shots: [{ shotId: 's', nodeId: 'n', index: 1, kind: 'video', draftedModel: { providerId: 'apimart', modelId: 'mini' }, offer: 'undecided' }],
    }, [starterShot()], { busy: false, stopping: false }, real, { locale, unit: 'usd', payee: { ...PAYEE, balance: remain } })!
    expect(JSON.stringify(model)).not.toMatch(/agentPanelV4\.|\{\{/)
  }
})
