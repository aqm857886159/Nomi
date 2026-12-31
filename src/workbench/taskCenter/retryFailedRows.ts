// 任务中心「全部重试」：失败行按自己的种类走（D-1126-sd-hd-retry-route）。
// 普通失败 → 照节点设置重新生成（失败范围计划，走原来那张批量卡）；出高清 / 改一块失败 → 再发同一份，
// 和这一行自己的「重试」同一条路，不会顺手按节点设置再出一条样片。
import i18n from '../../i18n'
import { batchPlacement } from '../generationCanvas/components/batchPlacement'
import { confirmAndRunPlan, unsendableNotice } from '../generationCanvas/components/batchPlanPreview'
import type { GenerationCanvasNode } from '../generationCanvas/model/generationCanvasTypes'
import { sampleByTaskId, sampleFinalExecutionNode } from '../generationCanvas/model/sampleFacts'
import { regionEditExecutionNode } from '../generationCanvas/regionEdit/regionEdit'
import { unsendableNow } from '../generationCanvas/runner/approvedCanvasRequest'
import { confirmAndRunNode } from '../generationCanvas/runner/generationRunController'
import { planCanvasGenerationScope } from '../generationCanvas/runner/generationScopeFacts'
import { type CardPrices, confirmGenerationSpend, describeGenerationCost, generationCostContextForNodes, spendCostKindForNodes, withGenerationEtaStats } from '../generationCanvas/spend/spendConfirm'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import { planQuotes } from '../generationCanvas/spend/shownQuote'
import { priceCandidateOf } from '../generationCanvas/spend/useNodePricePreview'
import { isProjectExecutionContextCurrent, withProjectAction } from '../project/projectCanvasReadSurface'
import type { OneOffRunRequest, TaskCenterProjection } from './taskCenterProjection'

export type FailedRetries = {
  /** 照节点设置重新生成的节点。 */
  regenerate: string[]
  /** 再出高清 / 再改一块的节点：各带自己那一份。 */
  oneOffs: Array<{ nodeId: string; run: OneOffRunRequest }>
}

/**
 * 「全部重试」要发哪些：每个节点只重试一次（同一节点两次同时发会被主进程拒），按它最新那条失败行（行是新的在前）的种类走。
 * 行上没有重试动作的（样片不在了 / 过期了的出高清行、不能重试的失败）不进。
 */
export function splitFailedRetries(rows: readonly TaskCenterProjection[]): FailedRetries {
  const seen = new Set<string>()
  const out: FailedRetries = { regenerate: [], oneOffs: [] }
  for (const row of rows) {
    if (row.kind !== 'generation' || seen.has(row.nodeId)) continue
    seen.add(row.nodeId)
    const action = row.action
    if (action?.kind === 'retry_generation' || (action?.kind === 'fix_failure' && action.batchRetry)) out.regenerate.push(row.nodeId)
    else if (action?.kind === 'retry_one_off') out.oneOffs.push({ nodeId: row.nodeId, run: action.run })
  }
  return out
}

/** 「全部重试」里没发出去的那几镜（交回面板，挂到各自那一行上说一句）。 */
export type RetryFailure = { nodeId: string; error: unknown }

/**
 * 发出去。只有普通失败时一字不改走原来那条（失败范围计划 + 批量卡）。混着出高清 / 改一块时：这一下点击要花几笔就问一次（≥2 笔才问，
 * 判据仍归 confirmGenerationSpend），问过之后普通那几镜照原计划跑（不再弹第二张卡），那几镜各走自己那一行的重试。
 * 它们的身份照自己那一份（不看节点现在选着谁），卡上的花不花钱、名词也按它算。
 */
export async function retryFailedGenerationRows(rows: readonly TaskCenterProjection[]): Promise<RetryFailure[]> {
  // 项目身份在点击这一刻签发（函数第一行，签发前没有任何 await）；卡开着时换了项目 = 出高清、改一块那几镜什么都不发。
  // 只有普通失败时用不到它：原来那条批量卡自己签发。
  const project = withProjectAction((issued) => issued)
  const placement = batchPlacement({ kind: 'tasks' })
  const { regenerate, oneOffs } = splitFailedRetries(rows)
  const graph = useGenerationCanvasStore.getState()
  const plan = planCanvasGenerationScope('retry-failed', regenerate, graph)
  if (oneOffs.length === 0) {
    await confirmAndRunPlan(plan, { placement, initiator: 'user' })
    return []
  }
  if (!project) return []
  const nodesById = new Map(graph.nodes.map((node) => [node.id, node]))
  const oneOffNodes = oneOffs.flatMap(({ nodeId, run }): GenerationCanvasNode[] => {
    const node = nodesById.get(nodeId)
    if (!node) return []
    if ('regionEdit' in run) return [regionEditExecutionNode(node, run.regionEdit)]
    const sample = sampleByTaskId(node, run.sampleFinal.draftTaskId)
    return sample ? [sampleFinalExecutionNode(node, sample, run.sampleFinal)] : []
  })
  const unsendable = await unsendableNow({ plan, graph, projectTarget: project.binding })
  const sendable = plan.waves.flat().filter((id) => !unsendable.has(id))
  const spendNodes = [...sendable.map((id) => nodesById.get(id)), ...oneOffNodes]
  // 卡上的预估：普通那几镜问发送键那一份，出高清、改一块那几镜各问自己那一份（传原节点）。读不到节点的那一笔计「价未知」，不丢。
  const regenerateQuotes = planQuotes(plan, graph, sendable)
  const price = [
    ...regenerateQuotes,
    ...oneOffs.map(({ nodeId, run }) => { const node = nodesById.get(nodeId); return node ? priceCandidateOf(node, graph, run) : { rowId: nodeId, request: null } }),
  ]
  const held: { card?: CardPrices } = {}
  const ok = await confirmGenerationSpend(spendNodes, {
    onPriceConfirmed: card => { held.card = card },
    project,
    initiator: 'user',
    price,
    title: i18n.t('generationCommon.batchPlan.startTitle'),
    message: [
      describeGenerationCost(spendNodes.length, spendCostKindForNodes(spendNodes), await withGenerationEtaStats(generationCostContextForNodes(spendNodes, project.binding.projectId)), price),
      unsendableNotice(unsendable),
    ].filter(Boolean).join('\n'),
    confirmLabel: i18n.t('generationCommon.batchPlan.confirmGenerate'),
  })
  try {
    if (!ok || !isProjectExecutionContextCurrent(project)) return []
    const shown = new Map(regenerateQuotes.map(quote => [quote.rowId, held.card?.shown.get(quote) ?? quote]))
    const sends = [
      ...(regenerate.length ? [{ nodeIds: regenerate, send: confirmAndRunPlan(plan, { placement, initiator: 'user', shown, unsendable }) }] : []),
      ...oneOffs.map(({ nodeId, run }, index) => {
        const quoted = held.card?.shown.get(price[regenerateQuotes.length + index])
        return { nodeIds: [nodeId], send: confirmAndRunNode(nodeId, { initiator: 'user', ...run, ...(quoted ? { shown: quoted } : {}) }) }
      }),
    ]
    const settled = await Promise.allSettled(sends.map(({ send }) => send))
    return settled.flatMap((result, index) => (result.status === 'rejected' ? sends[index].nodeIds.map((nodeId) => ({ nodeId, error: result.reason })) : []))
  } finally { held.card?.release() }
}
