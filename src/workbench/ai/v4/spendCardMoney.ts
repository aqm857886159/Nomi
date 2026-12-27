// 确认卡上的钱：这一下一共多少、两格各多少、从哪个账户扣。只算、只选词，不画。
//
// 数只有一个来源——每一镜问价目主人要回来的那一份（`SpendCardMoneyShot.price`，和这一镜发送键同一份请求）；
// 停在便宜档的那几镜两档一起问回来（`starter.prices`），所以格子上写的、左下角写的、点下去真发出去的是同一个数。
// 求和只走 `sumPricesByUnit`，印法只走 `priceTotalsPlain`：有估不出的就说「至少约」，一个都估不出就说「价未知」，不写 0。
import {
  STARTER_VIDEO_RESOLUTIONS,
  type StarterVideoResolution,
} from '../../../../electron/shared/contracts/generationModelDefaultsContract'
import type { VendorAccountBalance } from '../../../../electron/shared/contracts/vendorAccountBalance'
import type { VendorPricePreview } from '../../../../electron/shared/contracts/vendorPricePreview'
import { sumPricesByUnit, type PriceTotals } from '../../../../electron/shared/contracts/vendorPriceTotals'
import { priceTotalsPlain, printableQuote, type PriceTotalsPlain } from '../../generationCanvas/spend/sendCostFormat'
import type { SendCostUnit } from '../../generationCanvas/spend/sendCostUnitStore'
import type { InterventionData } from './agentPanelV4Types'

type Translate = (key: string, options?: Record<string, unknown>) => string

export type SpendCardMoneyShot = Readonly<{
  model: string
  aspect: string | null
  durationSec: number | null
  resolution: string | null
  selected: Readonly<{ providerId: string; modelId: string }> | null
  vendorKey?: string
  price: VendorPricePreview | null
  /** 归卡上两格管的那一镜（没人点过名、停在便宜档）：此刻哪一格 + 两档各自的约价。别的镜头没有这一项。 */
  starter?: Readonly<{ resolution: StarterVideoResolution; prices: Readonly<Record<StarterVideoResolution, VendorPricePreview | null>> }>
}>

export type SpendCardMoneyOptions = Readonly<{
  locale: string
  unit: SendCostUnit
  /** 收钱那一家（只有一家时）和它此刻的余额；余额读不到 = null。只有带两格的卡说它。 */
  payee?: Readonly<{ vendorKey: string; vendorName: string; topUpUrl: string | null; balance: VendorAccountBalance | null }>
}>

/** 这几镜一共多少（`at` 给了就按那一格算归两格管的那几镜）。非正数 / 坏价按估不出，本机跑的不要钱、跳过。 */
export function spendCardTotals(shots: readonly SpendCardMoneyShot[], at?: StarterVideoResolution): PriceTotals {
  return sumPricesByUnit(shots.map((shot) => {
    const price = at && shot.starter ? shot.starter.prices[at] : shot.price
    return {
      vendorKey: shot.vendorKey ?? shot.selected?.providerId ?? '',
      price: price?.kind === 'local' || printableQuote(price) ? price : null,
    }
  }))
}

export type SpendCardTierChoice = Readonly<{
  /** 此刻停在哪一格；归它管的几镜不在同一格上时是 null，点一格就统一。 */
  selected: StarterVideoResolution | null
  /** 这一下要交几条（两格写的都是它们一共多少）。 */
  count: number
  cells: readonly Readonly<{ value: StarterVideoResolution; total: PriceTotalsPlain }>[]
}>

/** 两格。这一批里没有归它管的镜头（老用户、都点过型号、只出图）→ 没有。 */
export function spendCardTierChoice(shots: readonly SpendCardMoneyShot[], options: SpendCardMoneyOptions, t: Translate): SpendCardTierChoice | undefined {
  const at = new Set(shots.flatMap((shot) => (shot.starter ? [shot.starter.resolution] : [])))
  if (at.size === 0) return undefined
  return {
    selected: at.size === 1 ? [...at][0]! : null,
    count: shots.length,
    cells: STARTER_VIDEO_RESOLUTIONS.map((value) => ({
      value,
      total: priceTotalsPlain(spendCardTotals(shots, value), options.locale, options.unit, t),
    })),
  }
}

/** 带两格的卡第一行说的是哪几镜：归两格管的里面短的那几条；一条短的都没有就是长的那几条。 */
function tierHead(shots: readonly SpendCardMoneyShot[]): readonly SpendCardMoneyShot[] {
  const governed = shots.filter((shot) => shot.starter)
  const shortest = governed.reduce((least, shot) => ((shot.durationSec ?? 0) < (least.durationSec ?? 0) ? shot : least), governed[0]!)
  return governed.filter((shot) => shot.model === shortest.model)
}

const same = (shots: readonly SpendCardMoneyShot[], key: 'aspect' | 'durationSec'): boolean =>
  shots.every((shot) => shot[key] === shots[0]![key])

const join = (parts: ReadonlyArray<string | null | undefined>): string => parts.filter(Boolean).join(' · ')

/** 第一行：「Seedance 2.0 Mini · 9:16 · 每条 5 秒」；一批里还有别的型号时前面加「其余 N 条」。清晰度写在格子里，不在这里再说。 */
export function spendCardTierSummary(shots: readonly SpendCardMoneyShot[], t: Translate): string {
  const head = tierHead(shots)
  const first = head[0]!
  const model = head.length < shots.length ? t('agentPanelV4.spendCard.tier.restModel', { count: head.length, model: first.model }) : first.model
  const seconds = first.durationSec && same(head, 'durationSec')
    ? t(shots.length > 1 ? 'agentPanelV4.spendCard.tier.eachSeconds' : 'agentPanelV4.spendCard.tier.seconds', { value: first.durationSec })
    : null
  return join([model, same(head, 'aspect') ? first.aspect : null, seconds])
}

/** 那一行自己要说的：第一行没说到它的（别的型号、更长的那条）写「型号 · 清晰度 · 几秒」；说到了的只补逐镜不同的那几样。 */
export function spendCardTierNote(shot: SpendCardMoneyShot, shots: readonly SpendCardMoneyShot[], t: Translate): string | undefined {
  const head = tierHead(shots)
  const inHead = head.includes(shot)
  const seconds = shot.durationSec ? t('agentPanelV4.spendCard.tier.seconds', { value: shot.durationSec }) : null
  const line = inHead
    ? join([same(head, 'aspect') ? null : shot.aspect, same(head, 'durationSec') ? null : seconds])
    : join([shot.model, shot.resolution, same(head, 'durationSec') && shot.durationSec === head[0]!.durationSec ? null : seconds])
  return line || undefined
}

type SpendTotal = NonNullable<InterventionData['total']>

/** 这一批都在一家出、余额读得到、又换算得出来时：余额按他选的单位怎么写、够不够、还差多少。 */
function accountOf(totals: PriceTotals, options: SpendCardMoneyOptions, t: Translate): { balance: string; short: string | null } | null {
  const balance = options.payee?.balance
  const subtotal = totals.subtotals.length === 1 ? totals.subtotals[0]! : null
  if (!balance || balance.unlimited || balance.remainCredits === null || !Number.isFinite(balance.remainCredits)) return null
  if (!subtotal || subtotal.unit !== 'usd' || subtotal.credits === undefined) return null
  // 余额和报价都按这一家自己的积分比；要写成钱时用这份报价自带的换算，不另写汇率。
  const perCredit = subtotal.usd / subtotal.credits
  const worth = (credits: number): PriceTotalsPlain => priceTotalsPlain({
    ...totals, unknownCount: 0, includesLowerBound: false,
    subtotals: [{ ...subtotal, usd: credits * perCredit, credits }],
  }, options.locale, options.unit, t)
  const left = Math.max(0, balance.remainCredits)
  const shown = worth(left).parts[0]!
  const short = subtotal.credits - left
  return { balance: shown.unit === 'credits' ? shown.text : `≈${shown.text}`, short: short > 1e-6 ? worth(short).words : null }
}

/**
 * 按钮那一行左边：这一下一共扣多少。
 *  · 没有两格的卡（老用户）：只在逐镜明细不出来、又全都有价时写一句「扣约 X」——每条一样价时以前一个数都没有；
 *  · 带两格的卡：再加一行「APIMart 余额 X」，点开就是那一家的账户页；不够时改说「还差 X」。
 */
export function spendCardTotalLine(
  shots: readonly SpendCardMoneyShot[],
  tier: SpendCardTierChoice | undefined,
  options: SpendCardMoneyOptions,
  t: Translate,
): SpendTotal | undefined {
  const totals = spendCardTotals(shots)
  const plain = priceTotalsPlain(totals, options.locale, options.unit, t)
  const charge = (): string => t(plain.atLeast ? 'agentPanelV4.spendCard.total.chargeAtLeast' : 'agentPanelV4.spendCard.total.charge', { amount: plain.words })
  if (!tier) return plain.words && totals.unknownCount === 0 ? { text: charge() } : undefined
  const { payee } = options
  if (!payee) return { text: plain.words ? charge() : t('agentPanelV4.spendCard.total.unknown') }
  const account = accountOf(totals, options, t)
  const line = {
    text: account
      ? t('agentPanelV4.spendCard.total.balance', { vendor: payee.vendorName, amount: account.balance })
      : t('agentPanelV4.spendCard.total.fromAccount', { vendor: payee.vendorName }),
    hint: t('agentPanelV4.spendCard.total.payee', { vendor: payee.vendorName }),
    ...(payee.topUpUrl ? { url: payee.topUpUrl } : {}),
  }
  if (!plain.words) return { text: t('agentPanelV4.spendCard.total.unknown'), account: line }
  // 账户那一行已经说了「扣」，上面就只写数。
  const text = account ? charge() : t(plain.atLeast ? 'agentPanelV4.spendCard.total.amountAtLeast' : 'agentPanelV4.spendCard.total.amount', { amount: plain.words })
  if (account?.short) return { text: t('agentPanelV4.spendCard.total.short', { amount: account.short }), short: true, reserve: text, account: line }
  // 选的就是积分、又停在一格上：格子里写着扣多少了，这里只留账户那一行。
  return tier.selected && plain.parts.every((part) => part.unit === 'credits') ? { account: line } : { text, account: line }
}
