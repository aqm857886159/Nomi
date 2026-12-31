import i18next, { type TFunction } from 'i18next'
import React from 'react'
import { useTranslation } from 'react-i18next'
import type { VendorPricePreview, VendorPriceQuote, VendorPriceRough, VendorPriceUnknown } from '../../../../electron/shared/contracts/vendorPricePreview'
import { peekVendorDisplayName } from '../../../config/modelCatalogCache'
import { translateModelDisplayText } from '../../../i18n/modelDisplayText'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import type { SampleFacts } from '../model/sampleFacts'
import type { RegionEditRequest } from '../regionEdit/regionEdit'
import type { ComposerGraph } from '../nodes/composerGraphSnapshot'
import {
  composerEstimateText,
  printableQuote,
  printableRough,
  sendCostRoughDescription,
  sendCostRoughPrinted,
  sendCostDescription,
  sendCostPrinted,
  sendCostUnknownDescription,
  sendCostUnknownPill,
  sendCostUnitMenuAria,
  sendCostUnitMenuHeading,
  sendCostUnitOptions,
  sendCostUnitSwitchAria,
  type SendCostAmountUnit,
  type SendCostUnitOption,
} from './sendCostFormat'
import { getSendCostUnit, useSendCostUnit, type SendCostUnit } from './sendCostUnitStore'
import { priceCandidateOf, readPricePreviewOnce, sampleFinalPriceRequest, useNodePricePreview, usePricePreview, type NodePricePreview } from './useNodePricePreview'

/** 发送键那一格要说的：键上的约数、当前单位与切换菜单数据、悬停那一句、估价从哪来。 */
export type SendCost = {
  /** 键上印的约数（「约 / 最多 / 至少」+ 数 + 单位）；估不出时印「价未知」（`unit` 为 `none`）；不走公开价 / 忙着 / 新价没回来 = undefined（钮上只剩 ↑）。 */
  credits?: string
  /** 只有生成浮框使用。粗估永远不作为正式报价传出。 */
  hudEstimate?: string
  /** 当前展示单位（积分 / 人民币 / 美元；估不出的「价未知」没有单位 = `none`）。 */
  unit?: SendCostAmountUnit
  /** 单位切换菜单三项与分组标题（「预计 / Estimated」）。 */
  unitOptions?: readonly SendCostUnitOption[]
  unitMenuHeading?: string
  unitMenuAriaLabel?: string
  unitSwitchAriaLabel?: string
  onUnitChange?: (unit: SendCostUnit) => void
  /** 悬停 / 读屏那一句（有价说口径与价目日期，估不出说原因与价目日期）；不走公开价的那家、忙着、新价没回来又没有旧数可留 = undefined。 */
  description?: string
  /** 估价从哪来（走查锚点）。 */
  source?: string
  /** 只传可供下游使用的正式报价。粗估仅有展示字段。 */
  quote?: VendorPriceQuote
  /** 这次请求走的是有公开价目的那家时才有。 */
  vendorKey?: string
}

/**
 * 画布节点发送键上的约价（板 ModelSurfaces：cost.send-pill / cost.hover）。
 * 只是显示：能不能发、要不要确认，仍归原来的发送流程；这里没有任何一处能创建任务或授权。
 */
export function useSendCost(node: GenerationCanvasNode, graph: ComposerGraph, { idle }: { idle: boolean }): SendCost {
  return useCostOf(useNodePricePreview(node, graph), { idle })
}

/** 节点下方「出高清」钮上的价：样片冻结的请求按成片清晰度约价（同发送键一套暂留 / 防抖 / 不印 0）。 */
export function useSampleFinalCost(sample: SampleFacts | null, resolution: string | undefined, { idle }: { idle: boolean }): SendCost {
  const input = React.useMemo(() => (sample && resolution ? sampleFinalPriceRequest(sample, resolution) : null), [sample, resolution])
  return useCostOf(usePricePreview(input), { idle })
}

/** 「改一块」写字框发送键上的价：问的就是点下去要发的那一份（带圈图、清晰度照写字框里选的）。`request` 为空 = 还不知道图多大，先不印数。 */
export function useRegionEditCost(node: GenerationCanvasNode | null, request: RegionEditRequest | null, { idle }: { idle: boolean }): SendCost {
  const input = React.useMemo(() => (node && request ? priceCandidateOf(node, { nodes: [], edges: [] }, { regionEdit: request }).request : null), [node, request])
  return useCostOf(usePricePreview(input), { idle })
}

export function resolveQuoteVendorDisplayName(vendorKey: string | undefined, payloadVendorName: string | undefined): string | undefined {
  const raw = (typeof payloadVendorName === 'string' && payloadVendorName.trim())
    || (vendorKey ? peekVendorDisplayName(vendorKey)?.trim() : '')
  if (!raw) return undefined
  const translated = translateModelDisplayText(raw).trim()
  return translated || undefined
}

/** 第二次出高清确认框主按钮上的价（一次性读，单位同发送键）：估不出 / 不走公开价 → undefined（按钮只写字，不印数、不写 0）。 */
export async function sampleFinalCredits(sample: SampleFacts, resolution: string, locale: string, shown?: VendorPricePreview | null): Promise<string | undefined> {
  const input = sampleFinalPriceRequest(sample, resolution)
  const quote = shown === undefined ? await readPricePreviewOnce(input) : shown
  const state = sendCostState({ vendorKey: input?.vendorKey, quote, pending: false }, { idle: true })
  if (state.kind !== 'quote') return undefined
  return sendCostPrinted(state.quote, locale, getSendCostUnit(), i18next.t.bind(i18next)).text
}

/** 一份约价印成的那一格和悬停那句话：画布发送键、分镜行「生成」、助手的回执同一个出口。不走公开价、忙着、新价没回来 → null。 */
export function printedSendCost(
  preview: Pick<NodePricePreview, 'vendorKey' | 'quote' | 'pending'>, { idle }: { idle: boolean }, t: TFunction, language: string, preferred: SendCostUnit,
): { text: string; description: string } & ({ unit: SendCostUnit; price: VendorPriceQuote | VendorPriceRough } | { unit: 'none'; price: null }) | null {
  const state = sendCostState(preview, { idle })
  if (state.kind === 'none') return null
  const price = state.kind === 'unknown' ? state.unknown : state.kind === 'rough' ? state.rough : state.quote
  const vendorName = resolveQuoteVendorDisplayName(preview.vendorKey, price.vendorName)
  if (price.kind === 'unknown') return { text: sendCostUnknownPill(t), unit: 'none', description: sendCostUnknownDescription(price, t, language, vendorName), price: null }
  const rough = price.kind === 'rough'
  const { text, unit } = rough ? sendCostRoughPrinted(price, language, preferred, t) : sendCostPrinted(price, language, preferred, t)
  return { text, unit, price, description: rough ? sendCostRoughDescription(price, t, language, unit, vendorName) : sendCostDescription(price, t, language, unit, vendorName) }
}

function useCostOf(preview: NodePricePreview, { idle }: { idle: boolean }): SendCost {
  const { t, i18n } = useTranslation()
  const [unit, setUnit] = useSendCostUnit()
  const { language } = i18n
  const printed = printedSendCost(preview, { idle }, t, language, unit)
  if (!printed) return { vendorKey: preview.vendorKey }
  const { text: credits, description } = printed
  if (printed.price === null) return { vendorKey: preview.vendorKey, credits, unit: printed.unit, description }
  const { price, unit: effectiveUnit } = printed
  const unitOptions = sendCostUnitOptions(price, t, language)
  return {
    credits,
    hudEstimate: composerEstimateText(price, language, effectiveUnit, t),
    unit: effectiveUnit,
    ...(unitOptions.length > 0 ? {
      unitOptions,
      unitMenuHeading: sendCostUnitMenuHeading(t),
      unitMenuAriaLabel: sendCostUnitMenuAria(t),
      unitSwitchAriaLabel: sendCostUnitSwitchAria(printed, t),
      onUnitChange: setUnit,
    } : {}),
    description,
    source: price.source,
    ...(price.kind === 'rough' ? {} : { quote: price }),
    vendorKey: preview.vendorKey,
  }
}

/**
 * 发送键那一格该是哪一态（纯函数，单测钉住）：
 * - `none`：不走公开价的那家 / 忙着 / 要先备齐参考 / 新价没回来又没旧数可留 —— 钮原样，不多说一句；
 * - `unknown`：价目主人说这次估不出，**带着原因和价目日期** —— 钮上写「价未知」，悬停按原因说；
 * - `rough`：只显示带依据的约数，确认入口拿不到正式价；
 * - `quote`：有价（约价 / 仅输出 / 上限 / 下限），按 `quote.unit` 严格收窄后允许在发送键旁切换（能不能印的判据是 `printableQuote`，Agent 卡逐镜同一个）。
 */
export function sendCostState(
  preview: { vendorKey?: string; quote: VendorPricePreview | null; pending: boolean },
  { idle }: { idle: boolean },
): { kind: 'none' } | { kind: 'unknown'; unknown: VendorPriceUnknown } | { kind: 'rough'; rough: VendorPriceRough } | { kind: 'quote'; quote: VendorPriceQuote } {
  if (!idle || !preview.vendorKey || !preview.quote) return { kind: 'none' }
  const { quote } = preview
  if (quote.kind === 'unknown') return { kind: 'unknown', unknown: quote }
  if (quote.kind === 'rough') {
    const rough = printableRough(quote)
    return rough ? { kind: 'rough', rough } : { kind: 'none' }
  }
  const printable = printableQuote(quote)
  return printable ? { kind: 'quote', quote: printable } : { kind: 'none' }
}
