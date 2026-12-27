import { sameApprovableRequest, withAwaitedFilled } from '../../../../electron/shared/canvas/approvedRequest'
import type { GenerationScopePlan } from '../../../../electron/shared/agentCapabilities/generationShotScope'
import type { VendorPriceRequest } from '../../../../electron/shared/contracts/vendorPricePreview'
import { graphAwaiting, upstreamInBatch } from '../runner/approvedCanvasRequest'
import type { RunGraph } from '../runner/runProjectDelivery'
import { priceCandidateOf, type PriceCandidate } from './useNodePricePreview'

/**
 * 创作者在一张卡上看过价、点过头的那几份：节点 → 当时问价的那一份请求。后面再发这几张节点时交出它，现在要发的还是同一份就不再问；
 * 交不出、或者变了，就照现在的价再弹一张。没有「跳过确认」这个开关——少弹一张卡只能拿看过的那一份来换。
 */
export type ShownQuotes = ReadonlyMap<string, PriceCandidate>

/** 这一批每张节点要问的价。同批还没出的上一步按「出好了」算，和点头时封住的那一份（`approveCanvasRequests`）是同一张图。 */
export function planQuotes(plan: Pick<GenerationScopePlan, 'waves' | 'edgesUsed'>, graph: RunGraph, nodeIds: readonly string[] = plan.waves.flat()): PriceCandidate[] {
  return nodeIds.map((nodeId) => {
    const node = graph.nodes.find((candidate) => candidate.id === nodeId)
    return node ? priceCandidateOf(node, graphAwaiting(graph, upstreamInBatch(plan, nodeId))) : { rowId: nodeId, request: null }
  })
}

/** 只抹两样：节点号（没落画布时是方案里的号）；上传名单（从别处算出来的，参考图是本机的还是网上的会让它长短不同）。 */
function comparable({ request }: VendorPriceRequest): VendorPriceRequest['request'] {
  const { nodeId: _nodeId, activeAssetUrls: _activeAssetUrls, ...extras } = request.extras ?? {}
  return { ...request, extras }
}

/** 现在要发的，还是不是他在卡上看过价的那一份。提示词不在问价单里：只改了词不重问，照新词发。 */
export function stillAsShown(shown: PriceCandidate | undefined, now: PriceCandidate): boolean {
  if (!shown) return false
  if (!shown.request || !now.request) return shown.request === now.request
  return shown.request.vendorKey === now.request.vendorKey && sameApprovableRequest(comparable(shown.request), comparable(now.request))
}

/** 卡上那一份里还没出的图，现在有了着落（出好了的地址，或者换成了画布上的节点号）：填进去再比。 */
export function shownWith(shown: PriceCandidate, landed: Readonly<Record<string, string>>): PriceCandidate {
  return shown.request ? { ...shown, request: { ...shown.request, request: withAwaitedFilled(shown.request.request, landed) } } : shown
}
