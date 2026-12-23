// 完成收据（GenerationReceiptPointers）要的几样事实（纯函数，可裸测；组件文件只导出组件，热更新不整页刷新）。
// 哪几镜、各指哪个节点，只问那一次出价（`offerShots`）与镜 ↔ 节点那一份对应（`productionNodeIdForShot`），不从收据正文猜。
import type { useProductionCanvasLandingStore } from '../../production/productionCanvasLandingStore'
import type { GenerationCanvasNode } from '../../generationCanvas/model/generationCanvasTypes'
import { getGenerationNodeExecutionKind } from '../../generationCanvas/model/generationNodeKinds'
import type { OfferEnd } from '../../../../electron/shared/productionOfferEnd'
import { currentPresentation, generationPresentationOutcome, offerShots, presentationIsOpen, shotDetached } from '../../../../electron/shared/productionGenerationPresentation'
import { productionNodeIdForShot } from '../../../../electron/shared/productionShotPhase'
import type { V4FlowItem } from '../v4/agentPanelV4Types'

/** 落地 store 此刻持有的那几份 Run（渲染层不伸手进主进程的类型：形状跟着 store 走）。 */
export type LandingRuns = ReturnType<typeof useProductionCanvasLandingStore.getState>['runs']

export type ReceiptShot = Readonly<{
  nodeId: string | undefined
  detached: boolean
  shotNumber?: number
  title?: string
}>

/**
 * 那一次出价交出去的几镜（按计划顺序）。「交出去的」只问宿主给回执的那一份结局（`generationPresentationOutcome`：
 * 在生成的——交到了 / 结果未知 / 还在交 / 制作流程批过且没在受理前失败——加上节点上自己拿走的），和 Agent 读到的回执同一个口径，
 * 本地不另列一份状态；没发出去、去掉了、没决定的不挂。出价还开着、找不到那个 Run、一镜都没交出去 → 空。
 * 已删节点（`detachShotNodes` 标 `canvasDetached` 并删掉 `nodeId`）照样保留在列表和分母里，避免把「1 成 1 删」误报成全成打勾；
 * 同时带上计划里的镜号与标题，供删除行继续显示原镜头名。
 * 只读落地投影缓存里的 Run（和节点上的「等你确认 / 排队中」同一份）。
 */
export function receiptShots(runs: LandingRuns, operationId: string): readonly ReceiptShot[] {
  return listedShots(runOf(runs, operationId)).map(({ shotId: _shotId, ...shot }) => shot)
}

function runOf(runs: LandingRuns, operationId: string): LandingRuns[string] | undefined {
  return Object.values(runs).find((candidate) => candidate.generationPlan?.operationId === operationId)
}

function listedShots(run: LandingRuns[string] | undefined): readonly (ReceiptShot & { shotId: string })[] {
  const plan = run?.generationPlan
  if (!plan || presentationIsOpen(plan)) return []
  const outcome = generationPresentationOutcome(run)
  const wentOut = new Set([...(outcome?.generating ?? []), ...(outcome?.takenByCanvas ?? [])])
  const planShots = plan.shots ?? []
  return offerShots(run).flatMap<ReceiptShot & { shotId: string }>((shot) => {
    if (!wentOut.has(shot.shotId)) return []
    const nodeId = productionNodeIdForShot(run, shot.shotId)
    const detached = shotDetached(plan, shot.shotId)
    if (!nodeId && !detached) return []
    if (!detached) return [{ shotId: shot.shotId, nodeId, detached: false }]
    const planIndex = planShots.findIndex((candidate) => candidate.shotId === shot.shotId)
    const title = planIndex >= 0 ? planShots[planIndex]?.title?.trim() : undefined
    return [{
      shotId: shot.shotId,
      nodeId,
      detached: true,
      ...(planIndex >= 0 ? { shotNumber: planIndex + 1 } : {}),
      ...(title ? { title } : {}),
    }]
  })
}

type ShotEnd = OfferEnd['shots'][number]['end']
/** 没成的几类，按这个先后报数；每一类叫什么在词典 `receiptPart` 里按同一个键查。 */
const UNFINISHED = ['failed', 'unretrieved', 'unknown', 'not_sent', 'cancelled'] as const

/**
 * 那一行数的几镜：挂着缩略图的那几镜，加上账本说没发出去、不挂缩略图的那几镜；各带账本（`offerEnds`）的结论。
 * 节点删了的照旧不认账本：「1 成 1 删」不许打勾。
 */
export function receiptLineShots(runs: LandingRuns, operationId: string): readonly { nodeId?: string; detached: boolean; end?: ShotEnd }[] {
  const run = runOf(runs, operationId)
  const listed = listedShots(run)
  if (!run || !listed.length) return []
  const id = currentPresentation(run.generationPlan)?.presentationId
  const ledger = new Map(run.offerEnds?.find((offer) => offer.presentationId === id)?.shots.map((shot) => [shot.shotId, shot.end]))
  const shown = new Set(listed.map((shot) => shot.shotId))
  return [
    ...listed.map(({ shotId, nodeId, detached }) => ({ nodeId, detached, end: detached ? undefined : ledger.get(shotId) })),
    ...[...ledger].flatMap(([shotId, end]) => (shown.has(shotId) ? [] : [{ nodeId: productionNodeIdForShot(run, shotId), detached: false, end }])),
  ]
}

export function receiptShotNodeIds(runs: LandingRuns, operationId: string): readonly string[] {
  return receiptShots(runs, operationId).flatMap((shot) => (shot.nodeId ? [shot.nodeId] : []))
}

export type ReceiptLine = Readonly<{
  unit: 'video' | 'image'
  phase: 'generating' | 'generated' | 'failed' | 'partial' | 'incomplete'
  total: number
  completed: number
  failed: number
  /** 只有「失败」之外还有别的没成时才带：逐类几镜。 */
  unfinished?: Readonly<Partial<Record<(typeof UNFINISHED)[number], number>>>
}>

/**
 * 几成几败以账本为准（`ends` 与 `nodes` 逐位对应）：账本说成了就是成了，他后来重做失败不改口；账本说没成的，
 * 节点现在是成的就算成、正在跑就算还在跑（和缩略图对得上）。账本没有结论的（旧认领、还没读到）照节点说。
 */
export function receiptLine(
  nodes: ReadonlyArray<Pick<GenerationCanvasNode, 'kind' | 'status'> | undefined>,
  ends: ReadonlyArray<ShotEnd | undefined> = [],
): ReceiptLine | null {
  const total = nodes.length
  if (!total) return null
  const unit = nodes.some((node) => node && getGenerationNodeExecutionKind(node.kind) === 'video') ? 'video' : 'image'
  const states = nodes.map((node, index) => {
    const end = ends[index]
    if (end === 'done' || node?.status === 'success') return 'done'
    if (node?.status === 'queued' || node?.status === 'running') return 'running'
    return end ?? (node?.status === 'error' ? 'failed' : undefined)
  })
  const count = (state: (typeof states)[number]) => states.filter((value) => value === state).length
  const completed = count('done')
  const failed = count('failed')
  const unfinished = Object.fromEntries(UNFINISHED.flatMap((state) => (count(state) ? [[state, count(state)]] : [])))
  const itemized = Object.keys(unfinished).some((state) => state !== 'failed')
  const phase = count('running')
    ? 'generating'
    : completed === total
      ? 'generated'
      : failed === total
        ? 'failed'
        : failed > 0 || itemized
          ? 'partial'
          : 'incomplete'
  return { unit, phase, total, completed, failed, ...(itemized ? { unfinished } : {}) }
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
