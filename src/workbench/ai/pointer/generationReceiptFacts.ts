// 完成收据（GenerationReceiptPointers）要的几样事实（纯函数，可裸测；组件文件只导出组件，热更新不整页刷新）。
// 哪几镜、各指哪个节点，只问那一次出价（`offerShots`）与镜 ↔ 节点那一份对应（`productionNodeIdForShot`），不从收据正文猜。
import type { useProductionCanvasLandingStore } from '../../production/productionCanvasLandingStore'
import type { GenerationCanvasNode } from '../../generationCanvas/model/generationCanvasTypes'
import { getGenerationNodeExecutionKind } from '../../generationCanvas/model/generationNodeKinds'
import { generationPresentationOutcome, offerShots, presentationIsOpen, shotDetached } from '../../../../electron/shared/productionGenerationPresentation'
import { canvasRunRecordIdOf } from '../../../../electron/shared/canvas/canvasRunIdentity'
import { productionNodeIdForShot } from '../../../../electron/shared/productionShotPhase'
import type { ToolReceipt, V4FlowItem, WrittenStoryboard } from '../v4/agentPanelV4Types'

/** 落地 store 此刻持有的那几份 Run（渲染层不伸手进主进程的类型：形状跟着 store 走）。 */
export type LandingRuns = ReturnType<typeof useProductionCanvasLandingStore.getState>['runs']

export type ReceiptShot = Readonly<{
  nodeId: string | undefined
  detached: boolean
  failedBeforeSending?: true
  stop?: 'sent' | 'unsent' | 'unknown' | 'pending'
  canvasRunId?: string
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
export function receiptShots(runs: LandingRuns, operationId: string, stopped = false): readonly ReceiptShot[] {
  const run = Object.values(runs).find((candidate) => candidate.generationPlan?.operationId === operationId)
  const plan = run?.generationPlan
  if (!plan || presentationIsOpen(plan)) return []
  const outcome = generationPresentationOutcome(run)
  const failed = new Set(outcome?.failedBeforeSending ?? [])
  const wentOut = new Set([...(outcome?.generating ?? []), ...(outcome?.takenByCanvas ?? []), ...failed])
  const planShots = plan.shots ?? []
  const shots = offerShots(run)
  const singleStop = shots.length === 1 && (stopped || outcome?.closedBy === 'stopped')
  return shots.flatMap<ReceiptShot>((shot) => {
    if (!singleStop && !wentOut.has(shot.shotId)) return []
    const nodeId = productionNodeIdForShot(run, shot.shotId)
    const detached = shotDetached(plan, shot.shotId)
    if (singleStop && !detached) {
      const stop = shot.state === 'sent' ? 'sent'
        : shot.state === 'unknown' ? 'unknown'
          : shot.state === 'undecided' || shot.state === 'not_sent' ? 'unsent' : 'pending'
      return [{ nodeId, detached, stop, canvasRunId: shot.handOver?.canvasRunId }]
    }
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

/** 在画布 / 剪辑页写出来的那几镜：这份计划此刻落在画布上的草稿卡。 */
export function draftShotNodeIds(runs: LandingRuns, operationId: string): readonly string[] {
  const plan = Object.values(runs).find((run) => run.generationPlan?.operationId === operationId)?.generationPlan
  return (plan?.shots ?? []).flatMap((shot) => (shot.nodeId ? [shot.nodeId] : []))
}

/** @internal 只给测试用 */
export function receiptShotNodeIds(runs: LandingRuns, operationId: string): readonly string[] {
  return receiptShots(runs, operationId).flatMap((shot) => (shot.nodeId && !shot.failedBeforeSending && shot.stop !== 'unsent' ? [shot.nodeId] : []))
}

/** 把收据里一镜对应的画布节点折算成回执行状态：排队优先；受理前失败且节点仍空闲时记为失败，避免误报成未完成。 */
export function receiptNodeForLine(
  shot: ReceiptShot,
  node: Pick<GenerationCanvasNode, 'kind' | 'status' | 'runs'> | undefined,
  queued: boolean,
): ReceiptNode | undefined {
  if (shot.detached || !shot.nodeId || !node) return undefined
  if (shot.stop === 'unsent') return undefined
  if (shot.stop && shot.canvasRunId !== undefined) {
    const recordId = canvasRunRecordIdOf(shot.canvasRunId)
    if (!recordId) return undefined
    const run = node.runs?.find(candidate => candidate.id === recordId)
    if (!run || run.status === 'cancelled') return undefined
    return { kind: node.kind, status: run.status, submitted: Boolean(run.taskId) }
  }
  if (shot.stop && shot.stop !== 'sent') return undefined
  if (queued) return { kind: node.kind, status: 'queued' }
  if (shot.failedBeforeSending && node.status === 'idle') return { kind: node.kind, status: 'error' }
  return node
}

type ReceiptNode = Pick<GenerationCanvasNode, 'kind' | 'status'> & { submitted?: boolean }

export type ReceiptLine = Readonly<{
  unit: 'video' | 'image'
  phase: 'stopped' | 'unsent' | 'finishing' | 'ready' | 'unknown' | 'generating' | 'generated' | 'failed' | 'partial' | 'incomplete'
  total: number
  completed: number
  failed: number
}>

/** Run 只决定范围。完成与失败读画布节点此刻的状态，折起的行也算；未落定不算成功或失败，零失败但未全成时中性展示已生成数。 */
export function receiptLine(nodes: ReadonlyArray<ReceiptNode | undefined>, stop?: ReceiptShot['stop']): ReceiptLine | null {
  const total = nodes.length
  if (!total) return null
  const unit = nodes.some((node) => node && getGenerationNodeExecutionKind(node.kind) === 'video') ? 'video' : 'image'
  const completed = nodes.filter(node => node?.status === 'success').length
  const failed = nodes.filter(node => node?.status === 'error').length
  const active = nodes.some(node => node?.status === 'queued' || node?.status === 'running')
  if (stop) {
    const phase = stop === 'unsent' ? 'unsent'
      : completed === total ? 'ready'
        : stop === 'unknown' ? 'unknown'
          : failed ? 'failed'
            : active && (stop === 'sent' || nodes[0]?.submitted) ? 'finishing' : 'stopped'
    return { unit, phase, total, completed, failed }
  }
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
type GenerationRecord = NonNullable<ToolReceipt['generation']>

function generationRecords(item: V4FlowItem): GenerationRecord[] {
  if (item.kind === 'tool') return item.receipt.generation ? [item.receipt.generation] : []
  if (item.kind === 'tool-group') return item.receipts.flatMap((receipt) => (receipt.generation ? [receipt.generation] : []))
  if (item.kind === 'process') return (item.details ?? []).flatMap((detail) => generationRecords(detail.item))
  return []
}

export function flowItemGenerations(item: V4FlowItem): string[] {
  return generationRecords(item).map(record => record.operationId)
}

/** 同一处的写分镜（和生成一样，收起的过程行里的也算）。 */
function flowItemStoryboards(item: V4FlowItem): WrittenStoryboard[] {
  if (item.kind === 'tool') return item.receipt.storyboard ? [item.receipt.storyboard] : []
  if (item.kind === 'tool-group') return item.receipts.flatMap((receipt) => (receipt.storyboard ? [receipt.storyboard] : []))
  if (item.kind === 'process') return (item.details ?? []).flatMap((detail) => flowItemStoryboards(detail.item))
  return []
}

type FlowRow = { item: V4FlowItem; index: number } | GenerationRecord | { storyboard: WrittenStoryboard; handedOver: boolean }

/** 每轮以用户消息为界。仅移动指向组，保留所有消息原文、动作索引和组的 React 身份。 */
export function flowWithReceipts(flow: readonly V4FlowItem[], offerId: string | undefined): FlowRow[] {
  const rows: FlowRow[] = []
  const seen = new Set<string>()
  const pending: GenerationRecord[] = []
  // 一份分镜只有一条，跟着最后写它的那一回合走。
  const lastWrite = new Map(flow.flatMap((item, index) => flowItemStoryboards(item).map(({ operationId }) => [operationId, index] as const)))
  const generated = new Set(flow.flatMap(flowItemGenerations))
  const written: WrittenStoryboard[] = []
  const endTurn = () => {
    for (const storyboard of written) rows.push({ storyboard, handedOver: generated.has(storyboard.operationId) || storyboard.operationId === offerId })
    written.length = 0
    rows.push(...pending)
    pending.length = 0
  }
  flow.forEach((item, index) => {
    if (item.kind === 'user') endTurn()
    rows.push({ item, index })
    if (item.kind === 'assistant' && item.status === 'interrupted' && pending.length) {
      pending[pending.length - 1] = { ...pending[pending.length - 1]!, stopped: true }
    }
    for (const storyboard of flowItemStoryboards(item)) {
      if (lastWrite.get(storyboard.operationId) === index && !written.some(({ operationId }) => operationId === storyboard.operationId)) written.push(storyboard)
    }
    for (const record of generationRecords(item)) {
      const { operationId } = record
      if (seen.has(operationId)) continue
      seen.add(operationId)
      if (operationId === offerId) rows.push(record)
      else pending.push(record)
    }
  })
  endTurn()
  // 等确认时工具可能还没回包，或那条记录尚未翻入视口。确认条仍需有一组可操作的镜头。
  if (offerId && !seen.has(offerId)) rows.push({ operationId: offerId })
  return rows
}
