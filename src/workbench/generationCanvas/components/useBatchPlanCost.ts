import React from 'react'
import type { PriceTotals } from '../../../../electron/shared/contracts/vendorPriceTotals'
import { previewTotalsWhenReady } from '../../ai/v4/spendCardMoney'
import type { ComposerGraph } from '../nodes/composerGraphSnapshot'
import { graphAwaiting, upstreamInBatch } from '../runner/approvedCanvasRequest'
import { useSpendCardPrices } from '../spend/useNodePricePreview'
import { useBatchPlanPreviewStore } from './batchPlanPreview'

/** 与确认卡一样，后续波次按本批上游已出图询价。只问当前档，报价回齐后再显示合计。 */
export function useBatchPlanCost(nodeIds: readonly string[]): PriceTotals | null {
  const plan = useBatchPlanPreviewStore(state => state.plan)
  const batch = React.useMemo(() => ({
    ids: nodeIds,
    prepare: () => (id: string, graph: ComposerGraph) =>
      plan ? graphAwaiting(graph, upstreamInBatch(plan, id)) : graph,
  }), [nodeIds, plan])
  const { prices } = useSpendCardPrices(nodeIds, false, batch)
  return React.useMemo(() => previewTotalsWhenReady(prices?.flat()), [prices])
}
