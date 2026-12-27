import React from 'react'
import { useTranslation } from 'react-i18next'
import { useShallow } from 'zustand/react/shallow'
import type { VendorPriceRequest } from '../../../../electron/shared/contracts/vendorPricePreview'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { selectCanvasNodeById } from '../store/canvasNodeGenerationIndex'
import { isPaintedReference, nodeCost } from './filmCost'
import { priceLinesText, type SendCostPrinted } from './sendCostFormat'
import { useSendCostUnit } from './sendCostUnitStore'
import { useNodesPricePreview, usePricePreview } from './useNodePricePreview'

export type FilmShot = Readonly<{ node: GenerationCanvasNode; dropped: boolean; references: readonly Readonly<{ sourceNodeId?: string }>[] }>

/** 读原片这一笔：读一镜问的是哪份请求、一共读几镜、还有没有另外付费的转写。 */
export type FilmReading = Readonly<{ request: VendorPriceRequest | null; shots: number; paidTranscript: boolean }>

export type FilmCost = Readonly<{
  reading: readonly SendCostPrinted[]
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
export function useFilmCost(film: readonly FilmShot[], reading: FilmReading): FilmCost | undefined {
  const { t, i18n } = useTranslation()
  const [unit] = useSendCostUnit()
  const sources = React.useMemo(() => [...new Set(film.flatMap((shot) => shot.references.flatMap((reference) => reference.sourceNodeId ?? [])))], [film])
  const painted = useGenerationCanvasStore(useShallow((state) => sources.map((id) => selectCanvasNodeById(state, id)).filter(isPaintedReference)))
  const nodes = React.useMemo(() => [...film.map((shot) => shot.node), ...painted], [film, painted])
  const prices = useNodesPricePreview(React.useMemo(() => nodes.map((node) => node.id), [nodes]))
  const perShot = usePricePreview(reading.request)
  const readingPending = perShot.pending && !perShot.quote
  return React.useMemo(() => {
    if (!prices || prices.length !== nodes.length || readingPending) return undefined
    const used = new Set(film.filter((shot) => !shot.dropped).flatMap((shot) => [shot.node.id, ...shot.references.map((reference) => reference.sourceNodeId)]))
    const costs = nodes.flatMap((node, index) => used.has(node.id) ? [{ shot: index < film.length, ...nodeCost(node, prices[index]!) }] : [])
    const readOne = { vendorKey: perShot.vendorKey ?? '', price: perShot.quote }
    const { lines, total, atLeast } = priceLinesText([
      [...Array.from({ length: reading.shots }, () => readOne), ...(reading.paidTranscript ? [{ vendorKey: '', price: null }] : [])],
      costs.filter((cost) => !cost.shot).map((cost) => cost.now),
      costs.filter((cost) => cost.shot).map((cost) => cost.now),
      costs.flatMap((cost) => cost.earlier),
    ], i18n.language, unit, t)
    return { reading: lines[0]!, references: lines[1]!, shots: lines[2]!, reshoots: lines[3]!, total, atLeast }
  }, [film, i18n.language, nodes, perShot.quote, perShot.vendorKey, prices, reading.paidTranscript, reading.shots, readingPending, t, unit])
}
