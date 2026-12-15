import i18next from 'i18next'
import React from 'react'
import { useTranslation } from 'react-i18next'
import type { VendorPricePreview, VendorPriceQuote, VendorPriceUnknown } from '../../../../electron/shared/contracts/vendorPricePreview'
import { peekVendorDisplayName } from '../../../config/modelCatalogCache'
import { translateModelDisplayText } from '../../../i18n/modelDisplayText'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import type { SampleFacts } from '../model/sampleFacts'
import type { ComposerGraph } from '../nodes/composerGraphSnapshot'
import {
  resolveSendCostUnit,
  sendCostDescription,
  sendCostPillText,
  sendCostUnknownDescription,
  sendCostUnknownPill,
  sendCostUnitMenuAria,
  sendCostUnitMenuHeading,
  sendCostUnitOptions,
  sendCostUnitSwitchAria,
  type SendCostUnitOption,
} from './sendCostFormat'
import type { SendCostAmountUnit } from './SendCostAmount'
import { getSendCostUnit, useSendCostUnit, type SendCostUnit } from './sendCostUnitStore'
import { readPricePreviewOnce, sampleFinalPriceRequest, useNodePricePreview, usePricePreview, type NodePricePreview } from './useNodePricePreview'

/** 发送键那一格要说的：键上的约数、当前单位与切换菜单数据、悬停那一句、估价从哪来。 */
export type SendCost = {
  /** 键上印的约数（积分恢复纯数字、货币用紧凑 ≈ / ≥ / ≤）；估不出时印「价未知」（`unit` 为 `none`）；不走公开价 / 忙着 / 新价没回来 = undefined（钮上只剩 ↑）。 */
  credits?: string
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
  /** 已就绪的估价原值（仅在有价时提供，供下游独立模块只读消费；估不出时没有）。 */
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

export function resolveQuoteVendorDisplayName(vendorKey: string | undefined, payloadVendorName: string | undefined): string | undefined {
  const raw = (typeof payloadVendorName === 'string' && payloadVendorName.trim())
    || (vendorKey ? peekVendorDisplayName(vendorKey)?.trim() : '')
  if (!raw) return undefined
  const translated = translateModelDisplayText(raw).trim()
  return translated || undefined
}

/** 第二次出高清确认框主按钮上的价（一次性读，单位同发送键）：估不出 / 不走公开价 → undefined（按钮只写字，不印数、不写 0）。 */
export async function sampleFinalCredits(sample: SampleFacts, resolution: string, locale: string): Promise<{ text: string; unit: SendCostUnit } | undefined> {
  const input = sampleFinalPriceRequest(sample, resolution)
  const quote = await readPricePreviewOnce(input)
  const state = sendCostState({ vendorKey: input?.vendorKey, quote, pending: false }, { idle: true })
  if (state.kind !== 'quote') return undefined
  const unit = resolveSendCostUnit(state.quote, getSendCostUnit())
  const t = i18next.isInitialized ? i18next.t.bind(i18next) : undefined
  return { text: sendCostPillText(state.quote, locale, unit, t), unit }
}

function useCostOf(preview: NodePricePreview, { idle }: { idle: boolean }): SendCost {
  const { t, i18n } = useTranslation()
  const [unit, setUnit] = useSendCostUnit()
  const state = sendCostState(preview, { idle })
  if (state.kind === 'none') return { vendorKey: preview.vendorKey }
  if (state.kind === 'unknown') {
    const vendorName = resolveQuoteVendorDisplayName(preview.vendorKey, state.unknown.vendorName)
    return {
      vendorKey: preview.vendorKey,
      credits: sendCostUnknownPill(t),
      unit: 'none',
      description: sendCostUnknownDescription(state.unknown, t, i18n.language, vendorName),
    }
  }
  const vendorName = resolveQuoteVendorDisplayName(preview.vendorKey, state.quote.vendorName)
  const unitOptions = sendCostUnitOptions(state.quote, t, i18n.language)
  const effectiveUnit: SendCostUnit = unitOptions.some((o) => o.unit === unit) ? unit : state.quote.unit
  return {
    credits: sendCostPillText(state.quote, i18n.language, effectiveUnit, t),
    unit: effectiveUnit,
    ...(unitOptions.length > 0 ? {
      unitOptions,
      unitMenuHeading: sendCostUnitMenuHeading(t),
      unitMenuAriaLabel: sendCostUnitMenuAria(t),
      unitSwitchAriaLabel: sendCostUnitSwitchAria(state.quote, t, i18n.language, effectiveUnit),
      onUnitChange: setUnit,
    } : {}),
    description: sendCostDescription(state.quote, t, i18n.language, effectiveUnit, vendorName),
    source: state.quote.source,
    quote: state.quote,
    vendorKey: preview.vendorKey,
  }
}

const isPositiveAmount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0

/**
 * 发送键那一格该是哪一态（纯函数，单测钉住）：
 * - `none`：不走公开价的那家 / 忙着 / 要先备齐参考 / 新价没回来又没旧数可留 —— 钮原样，不多说一句；
 * - `unknown`：价目主人说这次估不出，**带着原因和价目日期** —— 钮上写「价未知」，悬停按原因说；
 * - `quote`：有价（约价 / 仅输出 / 上限 / 下限），按 `quote.unit` 严格收窄后允许在发送键旁切换。
 */
export function sendCostState(
  preview: { vendorKey?: string; quote: VendorPricePreview | null; pending: boolean },
  { idle }: { idle: boolean },
): { kind: 'none' } | { kind: 'unknown'; unknown: VendorPriceUnknown } | { kind: 'quote'; quote: VendorPriceQuote } {
  if (!idle || !preview.vendorKey || !preview.quote) return { kind: 'none' }
  const { quote } = preview
  if (quote.kind === 'unknown') return { kind: 'unknown', unknown: quote }
  if (quote.unit === 'usd') {
    if (!isPositiveAmount(quote.usd)) return { kind: 'none' }
    if (quote.credits !== undefined && !isPositiveAmount(quote.credits)) return { kind: 'none' }
    return { kind: 'quote', quote }
  }
  if (quote.unit === 'credits') {
    if (!isPositiveAmount(quote.credits)) return { kind: 'none' }
    if (quote.usd !== undefined && !isPositiveAmount(quote.usd)) return { kind: 'none' }
    return { kind: 'quote', quote }
  }
  return { kind: 'none' }
}
