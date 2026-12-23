// 完成收据（GenerationReceiptPointers）要的几样事实（纯函数，可裸测；组件文件只导出组件，热更新不整页刷新）。
// 哪几镜、各指哪个节点，只问那一次出价（`offerShots`）与镜 ↔ 节点那一份对应（`productionNodeIdForShot`），不从收据正文猜。
import type { useProductionCanvasLandingStore } from '../../production/productionCanvasLandingStore'
import type { GenerationCanvasNode } from '../../generationCanvas/model/generationCanvasTypes'
import { getGenerationNodeExecutionKind } from '../../generationCanvas/model/generationNodeKinds'
import { generationPresentationOutcome, offerShots, presentationIsOpen } from '../../../../electron/shared/productionGenerationPresentation'
import { productionNodeIdForShot } from '../../../../electron/shared/productionShotPhase'
import type { V4FlowItem } from '../v4/agentPanelV4Types'

/** 落地 store 此刻持有的那几份 Run（渲染层不伸手进主进程的类型：形状跟着 store 走）。 */
export type LandingRuns = ReturnType<typeof useProductionCanvasLandingStore.getState>['runs']

/**
 * 那一次出价交出去的几镜指着的节点（按计划顺序）。「交出去的」只问宿主给回执的那一份结局（`generationPresentationOutcome`：
 * 在生成的——交到了 / 结果未知 / 还在交 / 制作流程批过且没在受理前失败——加上节点上自己拿走的），和 Agent 读到的回执同一个口径，
 * 本地不另列一份状态；没发出去、去掉了、没决定的不挂。出价还开着、找不到那个 Run、一镜都没交出去 → 空。
 * 只读落地投影缓存里的 Run（和节点上的「等你确认 / 排队中」同一份）。
 */
function receiptShots(runs: LandingRuns, operationId: string): readonly Readonly<{ nodeId: string; detached: boolean }>[] {
  const run = Object.values(runs).find((candidate) => candidate.generationPlan?.operationId === operationId)
  if (!run?.generationPlan || presentationIsOpen(run.generationPlan)) return []
  const outcome = generationPresentationOutcome(run)
  const wentOut = new Set([...(outcome?.generating ?? []), ...(outcome?.takenByCanvas ?? [])])
  const planShots = new Map((run.generationPlan.shots ?? []).map((candidate) => [candidate.shotId, candidate]))
  return offerShots(run).flatMap((shot) => {
    if (!wentOut.has(shot.shotId)) return []
    const nodeId = productionNodeIdForShot(run, shot.shotId)
    return nodeId ? [{ nodeId, detached: Boolean(planShots.get(shot.shotId)?.canvasDetached) }] : []
  })
}

export function receiptShotNodeIds(runs: LandingRuns, operationId: string): readonly string[] {
  return receiptShots(runs, operationId).map((shot) => shot.nodeId)
}

/** 已交接且宿主标记 `canvasDetached` 的节点 id（收据行标为「已删除」而非「现在还定位不到」）。 */
export function receiptShotDetachedIds(runs: LandingRuns, operationId: string): readonly string[] {
  return receiptShots(runs, operationId).flatMap((shot) => (shot.detached ? [shot.nodeId] : []))
}

export type ReceiptLine = Readonly<{
  unit: 'video' | 'image'
  phase: 'generating' | 'generated' | 'failed' | 'partial' | 'incomplete'
  total: number
  completed: number
  failed: number
}>

/** Run 只决定范围。完成与失败读画布节点此刻的状态，折起的行也算；未落定不算成功或失败，零失败但未全成时中性展示已生成数。 */
export function receiptLine(nodes: ReadonlyArray<Pick<GenerationCanvasNode, 'kind' | 'status'> | undefined>): ReceiptLine | null {
  const total = nodes.length
  if (!total) return null
  const unit = nodes.some((node) => node && getGenerationNodeExecutionKind(node.kind) === 'video') ? 'video' : 'image'
  const completed = nodes.filter(node => node?.status === 'success').length
  const failed = nodes.filter(node => node?.status === 'error').length
  const active = nodes.some(node => node?.status === 'queued' || node?.status === 'running')
  const phase = active
    ? 'generating'
    : completed === total
      ? 'generated'
      : failed === total
        ? 'failed'
        : failed > 0
          ? 'partial'
          : 'incomplete'
  return { unit, phase, total, completed, failed }
}

/** 一行流水（单条收据 / 工具组 / 过程行）里带着的那几次出价，收起的过程行也照样露在外面（和收据提示同一个摆法）。 */
export function flowItemGenerations(item: V4FlowItem): string[] {
  if (item.kind === 'tool') return item.receipt.generation ? [item.receipt.generation.operationId] : []
  if (item.kind === 'tool-group') return item.receipts.flatMap((receipt) => (receipt.generation ? [receipt.generation.operationId] : []))
  if (item.kind === 'process') return (item.details ?? []).flatMap((detail) => flowItemGenerations(detail.item))
  return []
}

type FlowRow = { item: V4FlowItem; index: number } | { operationId: string }

/** 每轮以用户消息为界。仅移动指向组，保留所有消息原文、动作索引和组的 React 身份。 */
export function flowWithReceipts(flow: readonly V4FlowItem[], offerId: string | undefined): FlowRow[] {
  const rows: FlowRow[] = []
  const seen = new Set<string>()
  const pending: string[] = []
  const endTurn = () => {
    for (const operationId of pending) rows.push({ operationId })
    pending.length = 0
  }
  flow.forEach((item, index) => {
    if (item.kind === 'user') endTurn()
    rows.push({ item, index })
    for (const operationId of flowItemGenerations(item)) {
      if (seen.has(operationId)) continue
      seen.add(operationId)
      if (operationId === offerId) rows.push({ operationId })
      else pending.push(operationId)
    }
  })
  endTurn()
  // 等确认时工具可能还没回包，或那条记录尚未翻入视口。确认条仍需有一组可操作的镜头。
  if (offerId && !seen.has(offerId)) rows.push({ operationId: offerId })
  return rows
}
