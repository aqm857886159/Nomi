import type { TFunction } from 'i18next'
import React from 'react'
import { useTranslation } from 'react-i18next'
import type { VendorPricePreview, VendorPriceRequest } from '../../../../../electron/shared/contracts/vendorPricePreview'
import type { PricedItem } from '../../../../../electron/shared/contracts/vendorPriceTotals'
import { stableShotId, type PlanAnchor, type PlanShot } from '../../../generationCanvas/agent/storyboardPlan'
import { readPricePreviewOnce } from '../../../generationCanvas/spend/useNodePricePreview'
import type { SendCostLabel, SendCostPart } from '../../../generationCanvas/spend/SendCostAmount'
import { PRICE_TOTALS_JOINER, priceTotalsForDisplay, priceTotalsText } from '../../../generationCanvas/spend/sendCostFormat'
import { useSendCostUnit, type SendCostUnit } from '../../../generationCanvas/spend/sendCostUnitStore'
import { printedSendCost } from '../../../generationCanvas/spend/useSendCost'
import { anchorCardArgs, anchorCardDraft, lazyModelEntryIndex, shotRowArgs, shotRowDrafts, type StoryboardRowDraftContext } from './storyboardRowDrafts'
import type { ArchetypeMode } from '../../../../../electron/shared/modelArchetypes/types'

/**
 * 分镜表每一行「生成」上印的约价。问的就是这一行按下去要发的那几份（`shotRowDrafts` / `anchorCardDraft`，和真生成同一份草稿），
 * 价由发送键那一条 IPC 回；助手写完分镜的回执也读这一份，所以钮上、确认卡上、助手嘴里是同一个数。
 */
export const shotPriceKey = (shot: PlanShot): string => `shot:${stableShotId(shot)}`
export const cardPriceKey = (anchor: PlanAnchor): string => `card:${anchor.id}`

export type StoryboardRowsToPrice = Readonly<{
  shots: readonly Readonly<{ shot: PlanShot; mode: ArchetypeMode | null }>[]
  cards: readonly PlanAnchor[]
}>

type RowRequests = ReadonlyMap<string, readonly (VendorPriceRequest | null)[]>
export type StoryboardRowPrices = ReadonlyMap<string, readonly PricedItem[]>

/** 每一行按下去要发的那几份请求。草稿造不出来（没有可用模型）= 这一行没有价可问。 */
export async function storyboardRowRequests(ctx: StoryboardRowDraftContext, rows: StoryboardRowsToPrice): Promise<RowRequests> {
  const readEntries = lazyModelEntryIndex()
  const requests = new Map<string, readonly (VendorPriceRequest | null)[]>()
  for (const { shot, mode } of rows.shots) {
    const drafts = await shotRowArgs(ctx, shot, mode).then((prepared) => shotRowDrafts(ctx, shot, prepared, readEntries)).catch(() => [])
    requests.set(shotPriceKey(shot), drafts.map((draft) => draft.price.request))
  }
  for (const anchor of rows.cards) {
    const draft = await anchorCardArgs(ctx, anchor).then((args) => anchorCardDraft(ctx, anchor, args, readEntries)).catch(() => null)
    requests.set(cardPriceKey(anchor), draft ? [draft.price.request] : [])
  }
  return requests
}

/** 读回每一行的价：几行问的是同一份就只问一次（`known` = 上一轮已经读回来的）。 */
export async function readStoryboardRowPrices(
  requests: RowRequests, known: ReadonlyMap<string, VendorPricePreview | null> = new Map(),
): Promise<{ prices: StoryboardRowPrices; read: ReadonlyMap<string, VendorPricePreview | null> }> {
  const asked = new Map<string, VendorPriceRequest>()
  for (const request of [...requests.values()].flat()) if (request) asked.set(JSON.stringify(request), request)
  const read = new Map(await Promise.all([...asked].map(async ([key, request]) => [key, known.get(key) ?? await readPricePreviewOnce(request)] as const)))
  const prices = new Map([...requests].map(([row, list]) => [row, list.map((request): PricedItem => (
    { vendorKey: request?.vendorKey ?? '', price: request ? read.get(JSON.stringify(request)) ?? null : null }
  ))]))
  return { prices, read }
}

/**
 * 一行按下去要发的那几份（首帧 + 镜头）合起来印成什么：一份时和画布发送键印的字、说的话一样；几份按单位加起来，
 * 每一份怎么算的在悬停里各说一句；一份都估不出是「价未知」。都不走公开价、都在本机跑 → undefined（不印）。
 */
export function storyboardRowCost(items: readonly PricedItem[], t: TFunction, language: string, unit: SendCostUnit): SendCostLabel | undefined {
  const printed = items.flatMap(({ vendorKey, price }) => printedSendCost({ vendorKey, quote: price, pending: false }, { idle: true }, t, language, unit) ?? [])
  if (printed.length === 0) return undefined
  const totals = items.length > 1 ? priceTotalsText(priceTotalsForDisplay(items), language, unit, t).parts : []
  const parts: readonly SendCostPart[] = totals.length > 0 ? totals : [{ text: printed[0].text, unit: printed[0].unit }]
  return { parts, text: parts.map((part) => part.text).join(PRICE_TOTALS_JOINER), description: printed.map((item) => item.description).join('\n') }
}

/** 没有外层（设计实验室、单独渲染一行）= 不印价。 */
export const StoryboardRowPricesContext = React.createContext<StoryboardRowPrices>(new Map())

export function useStoryboardRowCost(row: string): SendCostLabel | undefined {
  const { t, i18n: { language } } = useTranslation()
  const [unit] = useSendCostUnit()
  const items = React.useContext(StoryboardRowPricesContext).get(row)
  return React.useMemo(() => storyboardRowCost(items ?? [], t, language, unit), [items, t, language, unit])
}
