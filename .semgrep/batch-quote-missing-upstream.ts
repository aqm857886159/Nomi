// 规则 batch-quote-missing-upstream 的测试夹具

declare function useSpendCardPrices(ids: readonly string[], bothTiers: boolean, batch?: unknown): unknown
declare function useNodesPricePreview(ids: readonly string[]): unknown

export function useBadSpendCard(nodeIds: string[], unpicked: unknown) {
  // ruleid: batch-quote-missing-upstream
  return useSpendCardPrices(nodeIds, unpicked !== null)
}

export function useBadFilmBatch(nodeIds: string[]) {
  // ruleid: batch-quote-missing-upstream
  return useNodesPricePreview(nodeIds)
}

export function createPriceRequestsSelector(nodeIds: string[], requestsOf: (node: unknown, graph: unknown) => unknown[]) {
  const nodes: unknown[] = []
  const graphs: unknown[] = []
  // ruleid: batch-quote-missing-upstream
  return JSON.stringify(nodes.map((node, index) => (node ? requestsOf(node, graphs[index]!) : [null])))
}

export function useGoodSpendCard(nodeIds: string[], unpicked: unknown, priceBatch: unknown) {
  // ok: batch-quote-missing-upstream
  return useSpendCardPrices(nodeIds, unpicked !== null, priceBatch)
}

export function goodCreatePriceRequestsSelector(
  nodeIds: string[],
  requestsOf: (node: unknown, graph: unknown) => unknown[],
  context?: { prepare: (state: unknown) => (id: string, graph: unknown) => unknown },
) {
  const nodes: Array<{ id: string }> = []
  const graphs: unknown[] = []
  const prepare = context?.prepare({})
  // ok: batch-quote-missing-upstream
  return JSON.stringify(nodes.map((node, index) => (node ? requestsOf(node, prepare ? prepare(node.id, graphs[index]!) : graphs[index]!) : [null])))
}
