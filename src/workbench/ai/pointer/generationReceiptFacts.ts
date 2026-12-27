// 完成收据（GenerationReceiptPointers）要的几样事实（纯函数，可裸测；组件文件只导出组件，热更新不整页刷新）。
// 哪几镜、各指哪个节点，只问那一次出价（`offerShots`）与镜 ↔ 节点那一份对应（`productionNodeIdForShot`），不从收据正文猜。
import type { useProductionCanvasLandingStore } from '../../production/productionCanvasLandingStore'
import type { GenerationCanvasNode } from '../../generationCanvas/model/generationCanvasTypes'
import { getGenerationNodeExecutionKind } from '../../generationCanvas/model/generationNodeKinds'
import { generationPresentationOutcome, offerShots, presentationIsOpen, sentShotsPerOffer, shotDetached } from '../../../../electron/shared/productionGenerationPresentation'
import { productionNodeIdForShot } from '../../../../electron/shared/productionShotPhase'
import type { V4FlowItem } from '../v4/agentPanelV4Types'

/** 落地 store 此刻持有的那几份 Run（渲染层不伸手进主进程的类型：形状跟着 store 走）。 */
export type LandingRuns = ReturnType<typeof useProductionCanvasLandingStore.getState>['runs']

export type ReceiptShot = Readonly<{
  nodeId: string | undefined
  detached: boolean
  failedBeforeSending?: true
  shotNumber?: number
  title?: string
}>

/**
 * 那一次出价交出去的几镜（按计划顺序）。「交出去的」只问宿主给回执的那一份结局（`generationPresentationOutcome`：
 * 在生成的——交到了 / 结果未知 / 还在交 / 制作流程批过且没在受理前失败——加上节点上自己拿走的，再加受理前就失败的），
 * 和 Agent 读到的回执同一个口径，本地不另列一份状态；去掉了、没决定的不挂。受理前失败的镜带着 `failedBeforeSending: true`，
 * 让关掉出价后的收据仍能如实露出来，而不是悄悄渲染成空。出价还开着、找不到那个 Run、一镜都没交出去 → 空。
 * 已删节点（`detachShotNodes` 标 `canvasDetached` 并删掉 `nodeId`）照样保留在列表和分母里，避免把「1 成 1 删」误报成全成打勾；
 * 同时带上计划里的镜号与标题，供删除行继续显示原镜头名。
 * 只读落地投影缓存里的 Run（和节点上的「等你确认 / 排队中」同一份）。
 */
export function receiptShots(runs: LandingRuns, operationId: string): readonly ReceiptShot[] {
  const run = Object.values(runs).find((candidate) => candidate.generationPlan?.operationId === operationId)
  const plan = run?.generationPlan
  if (!plan || presentationIsOpen(plan)) return []
  const outcome = generationPresentationOutcome(run)
  const failed = new Set(outcome?.failedBeforeSending ?? [])
  const wentOut = new Set([...(outcome?.generating ?? []), ...(outcome?.takenByCanvas ?? []), ...failed])
  const planShots = plan.shots ?? []
  return offerShots(run).flatMap<ReceiptShot>((shot) => {
    if (!wentOut.has(shot.shotId)) return []
    const nodeId = productionNodeIdForShot(run, shot.shotId)
    const detached = shotDetached(plan, shot.shotId)
    if (!nodeId && !detached) return []
    const failureFlag = failed.has(shot.shotId) ? { failedBeforeSending: true as const } : {}
    if (!detached) return [{ nodeId, detached: false, ...failureFlag }]
    const planIndex = planShots.findIndex((candidate) => candidate.shotId === shot.shotId)
    const title = planIndex >= 0 ? planShots[planIndex]?.title?.trim() : undefined
    return [{
      nodeId,
      detached: true,
      ...failureFlag,
      ...(planIndex >= 0 ? { shotNumber: planIndex + 1 } : {}),
      ...(title ? { title } : {}),
    }]
  })
}

/** @internal 只给测试用 */
export function receiptShotNodeIds(runs: LandingRuns, operationId: string): readonly string[] {
  return receiptShots(runs, operationId).flatMap((shot) => (shot.nodeId && !shot.failedBeforeSending ? [shot.nodeId] : []))
}

/**
 * 这一单里单独交出去过的那几镜的节点，先后排着。同一单常分几回问（先拍最难的一镜，再拍其余的），前一回单拍的那一镜不因为又问了一回就没了；
 * 它后来又交过一次（重拍，或并进了别的一批），前一回就不算了。
 */
export function shotsSentAlone(runs: LandingRuns, operationId: string): readonly string[] {
  const offers = Object.values(runs).flatMap((run) => sentShotsPerOffer(run).map((offer, index) => ({
    ...offer, index, operationId: run.generationPlan?.operationId,
    nodeIds: offer.shotIds.flatMap((shotId) => productionNodeIdForShot(run, shotId) ?? []),
  })))
  return offers.flatMap((offer) => {
    if (offer.operationId !== operationId || offer.open || offer.shotIds.length !== 1) return []
    return offer.nodeIds.filter((nodeId) => !offers.some((later) => later.nodeIds.includes(nodeId)
      && (later.operationId === operationId ? later.index > offer.index : later.openedAt > offer.openedAt)))
  })
}

/** 把收据里一镜对应的画布节点折算成回执行状态：排队优先；受理前失败且节点仍空闲时记为失败，避免误报成未完成。 */
export function receiptNodeForLine(
  shot: ReceiptShot,
  node: Pick<GenerationCanvasNode, 'kind' | 'status'> | undefined,
  queued: boolean,
): Pick<GenerationCanvasNode, 'kind' | 'status'> | undefined {
  if (shot.detached || !shot.nodeId || !node) return undefined
  if (queued) return { kind: node.kind, status: 'queued' }
  if (shot.failedBeforeSending && node.status === 'idle') return { kind: node.kind, status: 'error' }
  return node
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

/** 这一条里助手动过时间轴、而且动成了（收起的过程行也往里找）。 */
function cutFilm(item: V4FlowItem): boolean {
  if (item.kind === 'tool') return (item.receipt.action === 'edit' || item.receipt.action === 'transition') && item.receipt.status === 'output-available'
  if (item.kind === 'tool-group') return item.receipts.some((receipt) => cutFilm({ kind: 'tool', receipt }))
  return item.kind === 'process' && Boolean(item.details?.some((detail) => cutFilm(detail.item)))
}

/** 片子那张卡跟在最后一次剪好的那一轮末尾，整段对话只有一张；那一轮还在做就先不摆。 */
export function flowWithFilm(rows: readonly FlowRow[], working: boolean): readonly (FlowRow | { film: true })[] {
  const cut = rows.reduce((last, row, index) => ('item' in row && cutFilm(row.item) ? index : last), -1)
  if (cut < 0) return rows
  const next = rows.findIndex((row, index) => index > cut && 'item' in row && row.item.kind === 'user')
  if (next < 0 && working) return rows
  const end = next < 0 ? rows.length : next
  return [...rows.slice(0, end), { film: true }, ...rows.slice(end)]
}
