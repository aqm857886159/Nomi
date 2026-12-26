import React, { type JSX } from 'react'
import { useTranslation } from 'react-i18next'
import { cn } from '../../../utils/cn'
import { sumPricesByUnit, type PriceTotals, type PricedItem } from '../../../../electron/shared/contracts/vendorPriceTotals'
import { formatContractAmount, priceTotalsText, printableRough, sendCostRoughDescription, sendCostRoughPrinted, sendCostUnknownPill } from './sendCostFormat'
import { SendCostTotalsAmount } from './SendCostAmount'
import { useSendCostUnit } from './sendCostUnitStore'

/**
 * 一批要花多少的那一格——画布批量条、「开始生成」确认卡（逐项勾选、普通、分镜方案整批）共用这一个（一物一家）。
 * 字只从 `priceTotalsText` 出（和发送键同一个印法：估价带 ≈、有估不出的合计前加 ≥、各单位小计用「 + 」连），这里只管排版：
 * - 有能印的小计：「预估：<合计>」；有估不出的另起一行写几项、写明未计入（不当成 0）；
 * - 一个能印的都没有、但有估不出的：「价未知」（不写 0）；
 * - 价还没问回来 / 一项都没有（全勾掉）/ 全是本机跑：什么都不出。
 * - `displayPrices` 仅用于展示：把 `rough` 粗估（如按 token 计费模型）与发送键同一口径印出，绝不进入 `spendGrant` / 正式合计。
 * 锚点沿用批量条原来的 `data-batch-plan-cost*`（走查按它认这一格）；宿主有自己的拍板图元素时传 `board`（确认卡 = `cost.batch-card`）。
 */
export function PriceTotalsEstimate({ totals, displayPrices, className, board }: { totals: PriceTotals | null | undefined; displayPrices?: readonly PricedItem[]; className?: string; board?: string }): JSX.Element | null {
  const { t, i18n } = useTranslation()
  const [unit] = useSendCostUnit()
  if (!totals) return null
  const roughs = displayPrices?.flatMap(item => {
    const rough = printableRough(item.price)
    return rough ? [{ item, rough }] : []
  }) ?? []
  const effectiveTotals = roughs.length > 0 && displayPrices
    ? sumPricesByUnit(displayPrices.map(item => {
      const rough = printableRough(item.price)
      return rough ? { vendorKey: item.vendorKey, price: { ...rough, kind: 'estimate' as const } } : item
    }))
    : totals
  const printed = priceTotalsText(effectiveTotals, i18n.language, unit, t)
  const roughTitle = roughs.length === 1 && roughs.length === (displayPrices?.length ?? 0)
    ? sendCostRoughDescription(roughs[0].rough, t, i18n.language, sendCostRoughPrinted(roughs[0].rough, i18n.language, unit, t).unit)
    : undefined
  if (printed.amount === null && printed.unknownCount === 0) return null
  return (
    // 这一格不被挤（#1982）：整格 shrink-0；里面是合计一行 + 估不出小字一行。
    <span className={cn('flex shrink-0 flex-col', className)} data-batch-plan-cost data-board={board} title={roughTitle}>
      <span className={cn('inline-flex items-center gap-1 text-caption whitespace-nowrap', printed.amount !== null ? 'text-nomi-ink-60' : 'text-nomi-ink-40')}>
        {printed.amount !== null ? (
          <>
            {t('generationCommon.batchPlan.estCost')}
            <span className={cn('inline-flex items-center gap-1')} data-batch-plan-cost-amount>
              <SendCostTotalsAmount parts={printed.parts} />
            </span>
          </>
        ) : sendCostUnknownPill(t)}
      </span>
      {printed.amount !== null && printed.unknownCount > 0 ? (
        <span className={cn('text-micro text-nomi-ink-40 whitespace-nowrap')} data-batch-plan-cost-unknown>
          {t('generationCommon.batchPlan.estCostUnknownCount', { count: printed.unknownCount })}
        </span>
      ) : null}
    </span>
  )
}

export function ContractEstimateTotal({ knownSubtotal, unknownShotCount, count, currency }: { knownSubtotal: number; unknownShotCount: number; count: number; currency: string }): JSX.Element {
  const { t, i18n } = useTranslation()
  if (unknownShotCount === count) return <>{t('generationCommon.production.batch.shotPriceUnknown')}</>
  const amount = formatContractAmount(i18n.language, currency, knownSubtotal)
  return <>{unknownShotCount > 0 ? t('generationCommon.production.batch.estimateTotalWithUnknown', { amount, count: unknownShotCount }) : t('generationCommon.production.batch.estimateTotal', { amount })}</>
}

export function ContractShotPrice({ price, currency }: { price: { known: true; amount: number } | { known: false }; currency: string }): JSX.Element {
  const { t, i18n } = useTranslation()
  return <>{price.known ? t('generationCommon.production.batch.shotPrice', { amount: formatContractAmount(i18n.language, currency, price.amount) }) : t('generationCommon.production.batch.shotPriceUnknown')}</>
}
