import React from 'react'
import { useTranslation } from 'react-i18next'
import { useShallow } from 'zustand/react/shallow'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { selectCanvasNodeById } from '../store/canvasNodeGenerationIndex'
import { filmCosts, isPaintedReference } from './filmCost'
import { priceLinesText, type SendCostPrinted } from './sendCostFormat'
import { useSendCostUnit } from './sendCostUnitStore'
import { useNodesPricePreview } from './useNodePricePreview'

export type FilmShot = Readonly<{ node: GenerationCanvasNode; dropped: boolean; pictures: readonly string[] }>

export type FilmCost = Readonly<{
  references: readonly SendCostPrinted[]
  shots: readonly SendCostPrinted[]
  reshoots: readonly SendCostPrinted[]
  total: readonly SendCostPrinted[]
  atLeast: boolean
}>

/**
 * 表底那一行的几个数。划掉的镜也一起问价（问过就留着），只是不加进去——所以划掉、找回时总数当场变，不闪。
 * 还没问全 = undefined。
 */
export function useFilmCost(film: readonly FilmShot[], readingUnknown: boolean): FilmCost | undefined {
  const { t, i18n } = useTranslation()
  const [unit] = useSendCostUnit()
  const sources = React.useMemo(() => [...new Set(film.flatMap((shot) => shot.pictures))], [film])
  const painted = useGenerationCanvasStore(useShallow((state) => sources.map((id) => selectCanvasNodeById(state, id)).filter(isPaintedReference)))
  const nodes = React.useMemo(() => [...film.map((shot) => shot.node), ...painted], [film, painted])
  const { items: prices } = useNodesPricePreview(React.useMemo(() => nodes.map((node) => node.id), [nodes]))
  return React.useMemo(() => {
    if (!prices || prices.length !== nodes.length) return undefined
    const used = new Set(film.filter((shot) => !shot.dropped).flatMap((shot) => [shot.node.id, ...shot.pictures]))
    const counted = nodes.flatMap((node, index) => used.has(node.id) ? [{ node, card: prices[index]!, shot: index < film.length }] : [])
    const costs = filmCosts(counted).map((cost, index) => ({ ...cost, shot: counted[index]!.shot }))
    const { lines, total, atLeast } = priceLinesText([
      // 历史拆片没有可关联的实收回执。未知的一笔仍计入合计的未知数，不取今天的目录价。
      readingUnknown ? [{ vendorKey: '', price: null }] : [],
      costs.filter((cost) => !cost.shot).flatMap((cost) => cost.now),
      costs.filter((cost) => cost.shot).flatMap((cost) => cost.now),
      costs.flatMap((cost) => cost.earlier),
    ], i18n.language, unit, t)
    return { references: lines[1]!, shots: lines[2]!, reshoots: lines[3]!, total, atLeast }
  }, [film, i18n.language, nodes, prices, readingUnknown, t, unit])
}
