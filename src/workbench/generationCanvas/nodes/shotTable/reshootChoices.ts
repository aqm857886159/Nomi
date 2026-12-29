// 「重拍」菜单里摆哪几档：最便宜的一档先试，往下每个型号给它能出的最清楚的那一档。全从这个节点自己的模型档案里算，不写型号名。
import { archetypeForMeta } from '../../../../../electron/shared/canvas/edgeAdmission'
import { rescopeArchetypeVariant } from '../../../../../electron/shared/modelArchetypes'
import type { PricedItem } from '../../../../../electron/shared/contracts/vendorPriceTotals'
import { priceTotalsForDisplay } from '../../spend/sendCostFormat'
import type { GenerationCanvasNode } from '../../model/generationCanvasTypes'
import type { ComposerGraph } from '../composerGraphSnapshot'
import { applyArchetypeVariantSwitch, archetypeVariantChoices, currentArchetypeVariant, effectiveArchetypeMode } from '../controls/archetypeMeta'

const RESOLUTION = 'resolution'
/** 比 1080p 更清楚的不摆在这儿：一镜要好几倍的价，去卡上挑。 */
const CLEAREST_LINES = 1080

export type ReshootChoice = Readonly<{
  id: string
  variantId?: string
  resolution?: string
  /** 他这一镜现在就是这一档。 */
  current: boolean
  /** 这个型号最省的一档：几个型号里只留最便宜的那一个。 */
  cheapest: boolean
  /** 换成这一档之后的这个节点——只拿去问价和取名字，不落盘。 */
  node: GenerationCanvasNode
}>

/** `720p` → 720，`4k` → 2160；认不出的当最清楚（不往「便宜」那头排）。 */
function linesOf(resolution: string): number {
  const [, digits, scale] = /^(\d+(?:\.\d+)?)\s*(p|k)/i.exec(resolution.trim()) ?? []
  return digits ? Number(digits) * (scale!.toLowerCase() === 'k' ? 540 : 1) : Number.MAX_SAFE_INTEGER
}

/** 这个节点能换成的每一档：每个型号最省的、最清楚的，加上它现在这一档。不分型号的模型就是它自己的几档清晰度。 */
export function reshootCandidates(node: GenerationCanvasNode, graph: ComposerGraph): ReshootChoice[] {
  const meta = (node.meta ?? {}) as Record<string, unknown>
  const archetype = archetypeForMeta(meta)
  if (!archetype) return []
  const modeId = effectiveArchetypeMode(archetype, node, graph).mode.id
  const variantNow = currentArchetypeVariant(archetype, meta)?.id
  const resolutionNow = typeof meta[RESOLUTION] === 'string' ? meta[RESOLUTION] : undefined
  const choice = (variantId: string | undefined, resolution: string | undefined, cheapest: boolean): ReshootChoice => ({
    id: [variantId, resolution].filter(Boolean).join(':'),
    ...(variantId ? { variantId } : {}), ...(resolution ? { resolution } : {}),
    current: variantId === variantNow && resolution === resolutionNow, cheapest,
    node: { ...node, meta: { ...(variantId ? applyArchetypeVariantSwitch(meta, archetype, variantId) : meta), ...(resolution ? { [RESOLUTION]: resolution } : {}) } },
  })
  const resolutionsOf = (variantId: string | undefined): string[] => {
    const scoped = variantId ? rescopeArchetypeVariant(archetype, { variantId, modelId: undefined }) : archetype
    const mode = scoped.modes.find((candidate) => candidate.id === modeId) ?? scoped.modes[0]
    return (mode?.params.find((param) => param.key === RESOLUTION)?.options ?? []).map((option) => String(option.value))
      .filter((resolution) => linesOf(resolution) < Number.MAX_SAFE_INTEGER).sort((left, right) => linesOf(left) - linesOf(right))
  }
  const variants = archetypeVariantChoices(archetype)
  const all = variants.length
    ? variants.flatMap(({ id }) => {
      const resolutions = resolutionsOf(id)
      const lowest = resolutions[0]
      const clearest = resolutions.filter((resolution) => linesOf(resolution) <= CLEAREST_LINES).pop() ?? lowest
      return clearest === lowest ? [choice(id, lowest, false)] : [choice(id, lowest, true), choice(id, clearest, false)]
    })
    : resolutionsOf(undefined).map((resolution) => choice(undefined, resolution, false))
  return all.some((item) => item.current) ? all : [choice(variantNow, resolutionNow, false), ...all]
}

export type OfferedReshoot = ReshootChoice & Readonly<{ price: PricedItem | undefined }>

function amountOf(price: PricedItem | undefined): number | null {
  const subtotals = price ? priceTotalsForDisplay([price]).subtotals : []
  const only = subtotals[0]
  return only ? (only.unit === 'usd' ? only.usd : only.credits) : null
}

/** 价问回来之后真正摆出来的几档，便宜的在上。有一档估不出就排不出「越往下越贵」：改按清晰度从低到高摆，也不挑最便宜的。 */
export function offeredReshoots(candidates: readonly ReshootChoice[], prices: readonly PricedItem[] | undefined): { choices: OfferedReshoot[]; ranked: boolean } {
  const priced = candidates.map((candidate, index) => ({ ...candidate, price: prices?.[index], amount: amountOf(prices?.[index]) }))
  if (priced.some((item) => item.amount === null)) {
    const lines = (item: ReshootChoice): number => linesOf(item.resolution ?? '')
    return { choices: priced.filter((item) => !item.cheapest || item.current).sort((left, right) => lines(left) - lines(right)), ranked: false }
  }
  const ranked = [...priced].sort((left, right) => left.amount! - right.amount!)
  const cheapest = ranked.find((item) => item.cheapest)
  return { choices: ranked.filter((item) => !item.cheapest || item.current || item === cheapest), ranked: true }
}
