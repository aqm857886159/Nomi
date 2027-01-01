// 确认条「本波预估额度」的取价 hook（F15 F11）。
// 价不在渲染层算：计划里每一镜问的都是发送键问的那一份请求（`useNodesPricePreview`，同一条 IPC、同一个价目主人
// `quoteFinalRequest`），合计只走画面上唯一那个按单位分桶的出口 `priceTotalsForDisplay`——美元和某家的点数永远不加在一起。
// 未知 ≠ 0：估不出的、节点不在的都只计个数（共用费用块 PriceTotalsEstimate 印「其中 K 项价未知，未计入」并在合计前加「≥」）。

import React from 'react'
import type { PriceTotals } from '../../../../electron/shared/contracts/vendorPriceTotals'
import { priceTotalsForDisplay } from '../spend/sendCostFormat'
import { useNodesPricePreview } from '../spend/useNodePricePreview'

/** 计划内 nodeIds → 按单位分桶的合计；还没全部问回来 = null（条上先不印）。 */
export function useBatchPlanCost(nodeIds: readonly string[]): PriceTotals | null {
  const { items } = useNodesPricePreview(nodeIds)
  return React.useMemo(() => (items ? priceTotalsForDisplay(items) : null), [items])
}
