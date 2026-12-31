import { requiresGenerationRequote } from '../../../../electron/shared/generationFailureDetect'
import type { GateDismissal } from '../../../../electron/shared/capabilityApplyReply'
import { parameterReferenceModelIdentity } from '../../../../electron/shared/contracts/parameterReferenceContract'
import type { GenerationCanvasNode, GenerationNodeKind } from '../model/generationCanvasTypes'
import { getGenerationNodeExecutionKind } from '../model/generationNodeKinds'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { declareStoreLifetime } from '../../project/storeLifetime'
import { isProjectExecutionContextCurrent, type ProjectExecutionContext } from '../../project/projectCanvasReadSurface'
import { DEFAULT_CANVAS_BATCH_CONCURRENCY } from '../components/canvasProductionScope'
import { isComfyuiVendorKey } from '../model/comfyuiVendor'
import { create } from 'zustand'
import type { ProductionContractView } from './productionContractView'
import type { AnchorCheckpointCardModel } from './anchorCheckpointView'
import i18n from '../../../i18n'
import { getDesktopBridge } from '../../../desktop/bridge'
import type { PlanRow } from '../../shared/PlanRows'
import type { PricedItem } from '../../../../electron/shared/contracts/vendorPriceTotals'
import type { PriceCandidate } from './useNodePricePreview'
import type { CanvasQuoteRow, SpendQuoteLine } from '../../../../electron/shared/contracts/spendQuote'
import type { ComposerGraph } from '../nodes/composerGraphSnapshot'
import { madeWithDetails, madeWithLine, nodeMadeWith } from './nodeMadeWith'

/** 付费卡上这一行这次算不算进去（勾着且没锁）。确认后真跑哪几项、卡上合计算哪几项，都只认这一个判据。 */
export function planRowTicked(row: PlanRow): boolean {
  return row.checked && !row.disabled && !row.blocked
}

/** 要先有的那一行没勾、或根本不在这张卡上 → 这一行这次发不出去：灰着写明缺什么，不让他点了确认却一声不吭。 */
export function settlePlanRows(rows: readonly PlanRow[]): PlanRow[] {
  const ticked = new Set(rows.filter((row) => row.checked && !row.disabled).map((row) => row.id))
  return rows.map((row) => row.needs ? { ...row, blocked: row.needs.find((need) => !ticked.has(need.rowId))?.missing } : row)
}
export type { PlanRow }

/**
 * 勾选清单里「合计要算哪几份价」的**唯一主人**：
 * 一镜先出首帧再出视频有两份问价单（同 rowId）；传进来的项带 `rowId` 后，由 `vendorPriceTotals` 按行归并未知数并标注「有一步价未知」，
 * 与按钮按勾选行数计数的 `countTickedSpendItems` 口径一致。
 * 勾着却没有任何问价单的行计 1 项「价未知」（不丢、不当 0）。
 */
export function selectTickedSpendPriceItems(
  planRows: readonly PlanRow[] | undefined,
  price: readonly PriceCandidate[],
  items: readonly PricedItem[],
): PricedItem[] {
  if (!planRows?.length) return [...items]
  const selected: PricedItem[] = []
  for (const row of planRows) {
    if (!planRowTicked(row)) continue
    let matched = false
    if (row.id !== undefined) {
      for (let index = 0; index < price.length; index += 1) {
        if (price[index]?.rowId === row.id) {
          selected.push(items[index] ?? { vendorKey: '', price: null })
          matched = true
        }
      }
    }
    if (!matched) selected.push({ vendorKey: '', price: null })
  }
  return selected
}

/** 勾选清单上此刻勾中的行数（与 `vendorPriceTotals` 按 `rowId` 归并的未知价行数同一口径，按钮、标题与费用块数同一样东西）。 */
export function countTickedSpendItems(planRows: readonly PlanRow[] | undefined): number {
  if (!planRows?.length) return 0
  return planRows.filter(planRowTicked).length
}

/** 一批待确认节点实际要产出的张数/条数（由各最终请求的 `outputCount` 唯一算出，不重复手算）。 */
export function confirmedOutputCount(runs: number, price: readonly PriceCandidate[] = []): number {
  return runs + price.reduce((extra, candidate) => {
    const count = candidate.outputCount
    return extra + (typeof count === 'number' && Number.isSafeInteger(count) && count >= 1 ? count : 1) - 1
  }, 0)
}

type GenerationEtaBucket = {
  key: string
  vendorKey: string
  modelKey: string
  kind: 'image' | 'video' | 'audio' | 'model3d' | 'text'
  sampleCount: number
  p50Seconds: number
  p90Seconds: number
}

export function generationCostContextForNode(
  node: { meta?: Record<string, unknown> | null } | undefined,
  /** 发起确认那一刻签发的项目（它的历史耗时统计）；null = 不属于任何项目，只给冷启动估计。 */
  projectId: string | null,
): GenerationCostContext {
  const meta = node?.meta || {}
  const { vendorKey, modelKey } = parameterReferenceModelIdentity(meta)
  const recipeAlias = typeof meta.modelAlias === 'string' ? meta.modelAlias.trim() : ''
  return {
    vendorKey: vendorKey || undefined,
    // generationEtaStats indexes the recipe identity from provenance, where modelAlias wins.
    // Keep the confirmation card on that same identity or known history silently becomes cold start.
    modelKey: recipeAlias || modelKey || undefined,
    ...(projectId ? { projectId } : {}),
  }
}

export function generationCostContextForNodes(
  nodes: readonly ({ meta?: Record<string, unknown> | null } | undefined)[],
  projectId: string | null,
): GenerationCostContext {
  const contexts = nodes.map((node) => generationCostContextForNode(node, projectId))
  const vendorKeys = new Set(contexts.map((context) => context.vendorKey).filter(Boolean))
  const modelKeys = new Set(contexts.map((context) => context.modelKey).filter(Boolean))
  return vendorKeys.size === 1 && modelKeys.size === 1
    ? { concurrency: DEFAULT_CANVAS_BATCH_CONCURRENCY, vendorKey: [...vendorKeys][0], modelKey: [...modelKeys][0], projectId: contexts.find((context) => context.projectId)?.projectId }
    : { concurrency: DEFAULT_CANVAS_BATCH_CONCURRENCY }
}

/** 节点 kind → 付费预估用的产物口径，喂给 describeGenerationCost 报对名词与时长。 */
export function spendCostKind(kind: GenerationNodeKind): Exclude<GenerationCostKind, 'mixed'> {
  const exec = getGenerationNodeExecutionKind(kind)
  // model3d 同为一等产物口径——落回 'image' 会让花钱确认卡把 3D 生成说成「1 张画面」（同族 kind 边界漏 3D）。
  return exec === 'text' || exec === 'video' || exec === 'audio' || exec === 'model3d' ? exec : 'image'
}

/** 一批节点的产物口径：全同则取该类，混合则 'mixed'，喂给 describeGenerationCost 报对名词。 */
export function spendCostKindForNodes(nodes: readonly (GenerationCanvasNode | undefined)[]): GenerationCostKind {
  const kinds = new Set(nodes.flatMap((node) => (node ? [spendCostKind(node.kind)] : [])))
  if (kinds.size === 1) return [...kinds][0]
  return kinds.size === 0 ? 'image' : 'mixed'
}

/** Every media execution has a recoverable Run, including local ComfyUI queues. */
export function generationNodeLedger(node: GenerationCanvasNode | undefined): 'run' | undefined {
  if (!node || getGenerationNodeExecutionKind(node.kind) === 'text') return undefined
  return 'run'
}





// 付费生成确认（渲染层单一收口）。
// 方案：docs/plan/2026-06-21-spend-confirmation-gate.md；发动机收敛第一刀（2026-10-05）之后，批准住在制作流程的 Run 里：
// 单节点 ↑ 那一下点击由主进程铸手势收据批；批量卡点了确认，卡上每一镜在主进程各开一份出价（consentCanvasShots）。
// 卡展示主进程这次的逐笔问价。引用只能把那一笔的价交回主进程，不是批准。Agent 发起的一律走这张卡。

export type SpendConfirmRequest = {
  title: string
  message: string
  confirmLabel?: string
  cancelLabel?: string
  /** 来源：'agent' = 外部 AI 助手（MCP）驱动，换机器人图标 + 副标。缺省按用户直发（金币图标）。 */
  source?: 'user' | 'agent'
  /**
   * 确认门类别（Phase B·分步确认门 surfacing）——决定图标/语气，UI 单一收口不另造并行卡（P1，见 §3.5）：
   * - 'generation'（缺省）= 生成门：要花额度出镜头，金币/机器人图标。
   * - 'reference'         = 参考图门：要花额度出参考图（定妆/场景卡），相机图标。
   * - 'plan'              = 方案门：AI 要往画布落一套节点方案（免费、可撤），分镜图标。
   */
  kind?: 'generation' | 'trust' | 'reference' | 'plan' | 'contract' | 'anchorCheckpoint'
  /** Durable production summary shown inside the existing confirmation shell. */
  contract?: ProductionContractView
  /**
   * P4 §3.2 形象确认卡（anchor_checkpoint 门·免费质量门）：定妆照就绪、等真人过目后开拍镜头批。
   * 与花钱确认卡同一条对话框轨道（P1 一功能一个家），kind:'anchorCheckpoint' 时渲染 AnchorCheckpointCard。
   * 只读模型（哪些定妆照/缩略图/名称/新拍还是复用）由 buildAnchorCheckpointCard 从 Run 投影，卡不自己翻 run。
   */
  anchorCheckpoint?: AnchorCheckpointCardModel
  /**
   * 「重拍选中的」：点它 = 不确认（不 decide approved），把选中的 shotId 沿确认链回传（沿用
   * onOpenPolicySettings 的「请求对象带回调」模式，不改 boolean 契约）。view 层据此 decide rejected +
   * 对选中锚走 S6 返工链。为空则卡不进选中态（无重拍能力）。
   */
  onRework?: (shotIds: string[]) => void
  /**
   * B1 方向门候选（仅 kind:'plan' 的创意方向门）：显示单选行（默认选第一个），确认时把选中的 key
   * 经 onDirectionDecision 回传。为空则方向门退回普通「批准/取消」文案（LLM 关着没拟出候选的兜底）。
   */
  directionCandidates?: Array<{ key: string; title: string; oneLiner: string }>
  /** B1：方向门确认时回传选中候选 key（沿用 onOpenPolicySettings 的「请求对象带回调」模式，不改 boolean 契约）。 */
  onDirectionDecision?: (choiceKey: string | null) => void
  /** Recovery for an incomplete contract policy. Closing through this action is not a rejection. */
  onOpenPolicySettings?: () => void
  /** 主进程发来的那一问。用户的原动作只交还给发起它的卡，不从一个 false 推测。 */
  challengeId?: string
  onGateDismissed?: (reason: GateDismissal | 'trial') => void
  /** 明细行（节点 / 模型 / 预估），让用户一眼看懂谁要花钱、花在哪。 */
  details?: Array<{ label: string; value: string }>
  /** 主按钮上印的价（和发送键同一句，钱只印在按钮上、正文不写）。估不出 = 不带，按钮只写字，不印数、不写 0。 */
  confirmCredits?: string
  /** Optional checklist for a batch whose entries are not materialized yet. */
  planRows?: readonly PlanRow[]
  /** Receives the user's checklist edits before the batch is materialized. */
  onPlanToggle?: (row: PlanRow, checked: boolean) => void
  /** 勾选变化时按「勾中的实际请求项数」同步重算标题和主按钮文案，确保按钮计数与费用未知数口径完全一致。 */
  labelsFor?: (count: number) => Pick<SpendConfirmRequest, 'title' | 'confirmLabel'>
  /**
   * 这一批每一笔要问的价（卡上那一格「预估」从这里出，和发送键 / 批量条同一个问价入口、同一个费用块）。
   * 有勾选清单时只合计勾着的行（`planRowTicked`）；勾选变了不重问，合计当场变。
   */
  price?: readonly PriceCandidate[]
  /** 主进程发来时已经逐单问好价的那一批（拆一条长片）：印在同一格，不再问一遍。 */
  quoted?: readonly SpendQuoteLine[]
  agentDeconstruction?: Readonly<{ projectId: string; shots: number }>
}

/** `cardKey` = 这一张卡是哪一张：换到下一张卡时，上一张卡上的勾选、大图、单选都跟着它走，不留给下一张。 */
type Pending = SpendConfirmRequest & { cardKey: string; resolve: (ok: boolean, reason?: GateDismissal | 'trial') => void }

export type SpendConfirmState = {
  /** 空闲助手的展示位置。只有宿主能展示和决议当前队首。 */
  agentOutlet?: Readonly<{ projectId: string; element: HTMLDivElement }>
  /** 当前显示的确认（队首）。null = 无待确认。对话框只读这一个。 */
  pending: Pending | null
  /**
   * B4：等待中的确认队列（队首之外的排队者）。根治「单槽覆盖」——
   * 两个审批同时来时后者不再冲掉前者的 resolve，而是排队，前一个决议后自动出下一个。
   * FIFO：先到先显。
   */
  queue: Pending[]
  /** 弹确认；resolve true/false。要不要弹由调用方先过 spendConfirmationRequirement。已有在显 → 入队等候（不覆盖）。 */
  requestConfirm: (req: SpendConfirmRequest) => Promise<boolean>
  /** 对话框按钮回调：ok=确认。决议队首后自动晋升下一个。 */
  resolvePending: (ok: boolean, cardKey?: string, reason?: GateDismissal | 'trial') => void
  withdrawChallenge: (challengeId: string) => void
  /**
   * 清单行的勾选：显示的状态只来自队首那一份行数据（受控框），调用方的 onPlanToggle 只是观察者。
   * 锁住的行不翻转。所有带清单的确认（画布组框 / 列表分区头 / 分镜批量）共用这一个口。
   */
  togglePlanRow: (row: PlanRow, checked: boolean) => void
}

export const useSpendConfirmStore = create<SpendConfirmState>()((set, get) => ({
  pending: null,
  queue: [],
  requestConfirm: (req) => {
    return new Promise<boolean>((resolve) => {
      const entry: Pending = {
        ...req,
        cardKey: globalThis.crypto.randomUUID(),
        resolve: (ok, reason) => {
          if (!ok) req.onGateDismissed?.(reason ?? 'unshown')
          resolve(ok)
        },
      }
      // 队首空着就直接显；否则排队（根治：绝不覆盖已在等待的 resolve）。
      if (get().pending) set((state) => ({ queue: [...state.queue, entry] }))
      else set({ pending: entry })
    })
  },
  withdrawChallenge: (challengeId) => {
    if (!challengeId) return
    const { pending, queue, resolvePending } = get()
    if (pending?.challengeId === challengeId) return resolvePending(false, pending.cardKey, 'withdrawn')
    const waiting = queue.find((entry) => entry.challengeId === challengeId)
    if (!waiting) return
    set({ queue: queue.filter((entry) => entry !== waiting) })
    waiting.resolve(false, 'withdrawn')
  },
  resolvePending: (ok, cardKey, reason) => {
    const p = get().pending
    if (!p || (cardKey !== undefined && cardKey !== p.cardKey)) return
    // 先决议当前队首，再从队列晋升下一个到显示位（空则 null）。
    set((state) => {
      const [next, ...rest] = state.queue
      return {
        pending: next ?? null,
        queue: rest,
      }
    })
    p.resolve(ok, reason)
  },
  togglePlanRow: (row, checked) => {
    const p = get().pending
    if (!p?.planRows || row.disabled || row.blocked) return
    const planRows = settlePlanRows(p.planRows.map((candidate) => (candidate === row || (row.id !== undefined && candidate.id === row.id) ? { ...candidate, checked } : candidate)))
    set({ pending: { ...p, planRows, ...p.labelsFor?.(countTickedSpendItems(planRows)) } })
    p.onPlanToggle?.(row, checked)
  },
}))

/**
 * 这批节点跑起来**花不花额度**——本地 ComfyUI 跑在用户自己的显卡上，一分钱不花。
 *
 * 真机走查抓到的：给本地 ComfyUI 点生成，弹的卡上写着「会消耗模型额度」。这既是**假话**，
 * 又白挡一次点击——ComfyUI 用户一天点几十次生成，这一下下全是白费的摩擦。
 * 付费确认卡的存在意义是「别让人意外花钱」；不花钱就没有要防的东西。
 */
export function generationSpendsCredits(nodes: readonly ({ meta?: Record<string, unknown> | null } | undefined)[]): boolean {
  // 每一个都认得出是本机的才免问；有一个认不出供应商就当付费（宁可多问一次，不可偷偷花钱）。
  if (nodes.length === 0) return true
  return !nodes.every((node) => isComfyuiVendorKey(parameterReferenceModelIdentity(node?.meta ?? undefined).vendorKey))
}

/** 谁发起的这一下生成：用户自己在画布 / 分镜表上点的，还是 Agent（含外部 MCP）替他发起的。 */
export type SpendInitiator = 'user' | 'agent'

/**
 * 「这一下要不要弹付费确认」的**唯一判据**（2026-09-25 用户拍板：单个节点生成不弹窗）。
 *
 * 为什么是这几条、别的都不问：确认卡的存在意义是「别让人意外花钱」。用户自己点一个节点的 ↑ / 分镜表的
 * 「生成镜 N」，就是他本人要这一张，再弹一张卡让他再点一次，是每天几十次的白摩擦。剩下的都是「意外」的来源：
 *   - Agent / 外部 MCP 发起：人不一定在看，钱这一步必须人点头；
 *   - 一下跑 ≥2 个（×N、多选、批量、先补参考再生成）：点一次花好几份，数目要人看一眼；
 *   - 他在前一张卡上看过价，等到要发时变了（换了模型、清晰度、参考）：只剩一个也再问，点的头不顶替另一份；
 * **不看金额**（2026-09-26 用户拍板「先把价格这个维度隐藏掉，等后续官方上线再说」）：现在所有模型都走中转、
 * 各家价格不一，Nomi 不计算价格，内置目录里的生成模型一条价都没有——拿金额当判据只会是永远不生效的死判据，
 * 「拿不到报价就问」也会变成每次都问。等有了官方模型供应、价格可算时再重新设计。
 *
 * 纯函数、调用方只报事实（谁发起、跑几个），不在入口上各判各的——
 * Ctrl+Enter 单选、重试、分镜行生成、结果卡重新生成走的是不同函数，但都落到这一个判据上。
 */
export function spendConfirmationRequirement(input: {
  initiator: SpendInitiator
  runCount: number
  changedSinceShown?: boolean
}): boolean {
  return input.initiator === 'agent' || input.runCount > 1 || input.changedSinceShown === true
}

export function generationSpendNeedsCard(
  nodes: readonly (GenerationCanvasNode | undefined)[],
  opts: { initiator: SpendInitiator; changedSinceShown?: boolean },
): boolean {
  return generationSpendsCredits(nodes) && spendConfirmationRequirement({
    initiator: opts.initiator,
    runCount: nodes.length,
    changedSinceShown: opts.changedSinceShown || requiresGenerationRequote(nodes[0]?.error),
  })
}

/**
 * 出卡前的最后一步：点的时候那个项目还在屏幕上才出卡。
 *
 * 从点下去到出卡，中间要等报价、等预计时长、等主进程说谁在生成。这几步里换了项目，换走时清掉的是**已经排上的**卡
 * （文件末尾的 `release`），这一张还没排上，照样会冒出来：人已经在乙项目，弹的却是甲项目那一批，点了也什么都不发。
 * `project` 是点击那一刻签发的身份，必填；一开始就没有打开的项目时传 null，那没有「离开」可言。
 */
function askInProject(project: ProjectExecutionContext | null, req: SpendConfirmRequest): Promise<boolean> {
  if (project && !isProjectExecutionContextCurrent(project)) return Promise.resolve(false)
  return useSpendConfirmStore.getState().requestConfirm(req)
}

/** 本次确认里每一笔的身份按问价单保留，不能拿 rowId 做键（一镜可能有首帧和视频）。 */
export type CardPrices = {
  shown: ReadonlyMap<PriceCandidate, PriceCandidate>
  quoted?: SpendConfirmRequest['quoted']
  release: () => void
}

async function quoteCardRows(projectId: string, rows: CanvasQuoteRow[]) {
  const tasks = getDesktopBridge()?.tasks
  if (rows.length && tasks?.canvasSubmit && !tasks.canvasQuote) throw new Error('generation_requote_required')
  const quoted = rows.length && tasks?.canvasQuote ? await tasks.canvasQuote({ projectId, rows }) : undefined
  return { tasks, quoted }
}

export async function checkCardPrice(projectId: string, nodeId: string, approved?: PriceCandidate) {
  if (!approved?.quoteId) return
  const { quoted } = await quoteCardRows(projectId, [{ nodeId, request: approved.request, checkQuoteId: approved.quoteId }])
  if (quoted?.[0]?.quoteId !== approved.quoteId) throw new Error('generation_requote_required')
}

export async function prepareCardPrices(projectId: string, price: readonly PriceCandidate[], drafts = false) {
  const rows = price.map(({ rowId, request }) => ({ ...(drafts ? {} : { nodeId: rowId }), request }))
  const { tasks, quoted } = await quoteCardRows(projectId, rows)
  const quoteIds = quoted?.flatMap(line => line.quoteId ? [line.quoteId] : []) ?? []
  const release = () => {
    if (quoteIds.length) void tasks?.canvasWithdraw?.({ projectId, quoteIds: quoteIds.splice(0), runRecordIds: [], by: 'stopped' })?.catch(() => undefined)
  }
  if (quoted && quoted.length !== rows.length) {
    release()
    throw new Error('generation_requote_required')
  }
  const shown = new Map(price.map((candidate, index) => {
    const quoteId = quoted?.[index]?.quoteId
    return [candidate, quoteId ? { ...candidate, quoteId } : candidate] as const
  }))
  return { shown, release, quoted }
}

async function askWithPrices(
  project: ProjectExecutionContext | null,
  req: SpendConfirmRequest & { price: readonly PriceCandidate[] },
  onConfirmed: ((card: CardPrices) => void) | undefined,
  drafts = false,
): Promise<boolean> {
  if (!project || !onConfirmed) return askInProject(project, req)
  const card = await prepareCardPrices(project.binding.projectId, req.price, drafts)
  let transferred = false
  try {
    const accepted = await askInProject(project, card.quoted ? { ...req, quoted: card.quoted } : req)
    if (accepted && isProjectExecutionContextCurrent(project)) {
      onConfirmed(card)
      transferred = true
    }
    return accepted
  } finally {
    if (!transferred) card.release()
  }
}

/**
 * 付费确认（不花额度就直接放行，不弹卡；判据见 `spendConfirmationRequirement`）。返回 false = 用户取消。
 * 卡上印这一批的**预估**（用户 2026-11-15 改口：可以印标明「预估」的约数，不断言实扣、算不出不写 0）：
 * `price` 必填——每个入口都得说清这一批每一笔问的是哪一份请求（`priceCandidateOf`），漏了编译不过，
 * 不会再出现「卡弹了、价没有」的入口。批准与记账在制作流程的 Run 里。
 * 拿什么做（模型、画幅、清晰度、时长）也只在这里写上去：有勾选清单的写在各自那一行底下，没有的归成几行。
 * `graph` = 这几个节点读参考的那张图，缺省就是画布；还没落到画布上的草稿传草稿图。
 */
export async function confirmGenerationSpend(
  nodes: readonly (GenerationCanvasNode | undefined)[],
  opts: { project: ProjectExecutionContext | null; title: string; message: string; confirmLabel?: string; initiator: SpendInitiator; price: readonly PriceCandidate[]; graph?: ComposerGraph; changedSinceShown?: boolean; onPriceConfirmed?: (card: CardPrices) => void; drafts?: boolean; planRows?: readonly PlanRow[]; onPlanToggle?: (row: PlanRow, checked: boolean) => void },
): Promise<boolean> {
  if (!generationSpendNeedsCard(nodes, opts)) return true
  const graph = opts.graph ?? useGenerationCanvasStore.getState()
  const made = new Map(await Promise.all(nodes.map(async (node) => [node?.id, node ? await nodeMadeWith(node, graph) : null] as const)))
  return askWithPrices(opts.project, {
    title: opts.title,
    message: opts.message,
    ...(opts.confirmLabel ? { confirmLabel: opts.confirmLabel } : {}),
    price: opts.price,
    ...(opts.planRows?.length
      ? {
        planRows: opts.planRows.map((row) => row.detail || !madeWithLine(made.get(row.id) ?? null) ? row : { ...row, detail: madeWithLine(made.get(row.id) ?? null) }),
        ...(opts.onPlanToggle ? { onPlanToggle: opts.onPlanToggle } : {}),
      }
      : { details: madeWithDetails([...made.values()]) }),
  }, opts.onPriceConfirmed, opts.drafts)
}

/**
 * 分镜方案整批生成的确认卡（文稿方案的「生成未生成的 N 镜」，用户自己点的与 Agent 的 `generate` 同一张）。
 *
 * 为什么它住在这里、不让调用方自己弹框：「这一笔问不问用户」只有这个模块回答（概念 `spend.confirmation-requirement`）。
 * 2026-10-16 真付费验收发现分镜批量那一处直接调 `requestConfirm`，绕过了 owner——于是「直接生成」档对它
 * 完全不起作用，而且没有任何东西会红。现在的行为原样保留：这张卡**每一批都问**，因为它同时是勾选清单
 * （用户在卡上挑这一批跑哪几镜），不只是一道花钱闸；两档下都照旧问一次（已知限制，结构解见
 * docs/plan/2026-10-16-manuscript-plan-own-run.md）。返回 false = 用户取消。
 */
export async function confirmStoryboardPlanBatch(opts: {
  project: ProjectExecutionContext | null
  labelsFor: NonNullable<SpendConfirmRequest['labelsFor']>
  cancelLabel: string
  planRows: readonly PlanRow[]
  onPlanToggle: (row: PlanRow, checked: boolean) => void
  /** 每一行要问的价（`rowId` = 行 id；一镜可以有首帧 + 镜头两笔）。同 `confirmGenerationSpend` 的 `price`，必填。 */
  price: readonly PriceCandidate[]
  onPriceConfirmed?: (card: CardPrices) => void
}): Promise<boolean> {
  return askWithPrices(opts.project, {
    ...opts.labelsFor(countTickedSpendItems(opts.planRows)),
    labelsFor: opts.labelsFor,
    message: '',
    kind: 'generation',
    cancelLabel: opts.cancelLabel,
    planRows: opts.planRows,
    onPlanToggle: opts.onPlanToggle,
    price: opts.price,
  }, opts.onPriceConfirmed, true)
}

export type ResendPrice = {
  quoted?: SpendConfirmRequest['quoted']
  /**
   * 同一条样片第二次出高清（第一次不问）：同一张「再发一次」卡，只换文案、主按钮印 1080p 价（估不出不印数）。
   * 板 SampleMode：sample.confirm-second-hd。
   */
  secondSampleFinal?: { resolution: string; credits?: string }
}

/** Explicitly resending an unfinished request always requires the existing spend card. */
export async function confirmGenerationResend(input: ResendPrice & {
  resultUnknown: boolean
  /** True only when an existing order still has a providerTaskId and can be retrieved for free. */
  unretrieved?: boolean
  /** True when the original canvas card was deleted: confirming only dismisses the old unconfirmed record and sends 0 new requests. */
  nodeDeleted?: boolean
  kind: string
}): Promise<boolean> {
  if (input.nodeDeleted) {
    return useSpendConfirmStore.getState().requestConfirm({
      kind: 'generation',
      title: i18n.t('generationCommon.spend.resend.deletedNode.title'),
      message: i18n.t('generationCommon.spend.resend.deletedNode.message'),
      confirmLabel: i18n.t('generationCommon.spend.resend.deletedNode.confirm'),
      cancelLabel: i18n.t('common.cancel'),
    })
  }
  if (input.secondSampleFinal) {
    const { resolution, credits } = input.secondSampleFinal
    return useSpendConfirmStore.getState().requestConfirm({
      kind: 'generation',
      title: i18n.t('generationCommon.sample.secondFinal.title', { resolution }),
      message: i18n.t('generationCommon.sample.secondFinal.message', { resolution }),
      confirmLabel: i18n.t('generationCommon.sample.secondFinal.confirm'),
      cancelLabel: i18n.t('common.cancel'),
      ...(credits ? { confirmCredits: credits } : {}),
    })
  }
  const kind = input.kind === 'image' || input.kind === 'video' ? input.kind : 'other'
  return useSpendConfirmStore.getState().requestConfirm({
    kind: 'generation',
    title: kind === 'image' ? i18n.t('generationCommon.spend.resend.title.image') : kind === 'video' ? i18n.t('generationCommon.spend.resend.title.video') : i18n.t('generationCommon.spend.resend.title.other'),
    ...(input.quoted ? { quoted: input.quoted } : {}),
    message: input.unretrieved
      ? i18n.t('generationCommon.spend.resend.unretrieved')
      : input.resultUnknown
        ? i18n.t('generationCommon.spend.resend.unknown')
        : i18n.t('generationCommon.spend.resend.waiting'),
    confirmLabel: i18n.t('generationCommon.observability.action.releaseRegenerate.main'),
    cancelLabel: i18n.t('common.cancel'),
  })
}

export type GenerationCostKind = 'text' | 'image' | 'video' | 'audio' | 'model3d' | 'mixed'

export type GenerationCostContext = {
  vendorKey?: string
  modelKey?: string
  projectId?: string
  concurrency?: number
  waveSizes?: readonly number[]
  etaStats?: readonly GenerationEtaBucket[]
}

/** 耗时只是参考：过了这么久还没回话就先出卡（按没有历史估），不让点「生成」的人对着没反应的按钮等。 */
const ETA_STATS_WAIT_MS = 1_000
const etaStatsCache = new Map<string, { readAt: number; stats: readonly GenerationEtaBucket[] }>()
const COLD_START_SECONDS: Record<Exclude<GenerationCostKind, 'text' | 'mixed'>, readonly [number, number]> = {
  image: [30, 180],
  video: [300, 1200],
  audio: [30, 300],
  model3d: [120, 900],
}

/**
 * 付费确认卡要的历史耗时：发卡之前异步取好，塞进 context.etaStats，卡出现时数字已经在上面（不先出卡再跳数）。
 * 以前是在下面 historicalEta 里同步问主进程（sendSync）：生成结果落地时主进程正忙，点「生成」的那一下渲染层就跟着冻住。
 * 取不到（通道被拒、没回话）照旧当没有历史、给冷启动估计，且不记缓存；回了但没有 stats（ok:false、没有桥）记成空历史——和同步版逐项相同。
 */
export async function withGenerationEtaStats(context: GenerationCostContext): Promise<GenerationCostContext> {
  const projectId = context.projectId
  if (context.etaStats || !projectId || !context.vendorKey || !context.modelKey) return context
  const cached = etaStatsCache.get(projectId)
  if (cached && Date.now() - cached.readAt < 10_000) return { ...context, etaStats: cached.stats }
  let stats: readonly GenerationEtaBucket[]
  try {
    const readEtaStats = getDesktopBridge()?.events?.generationEtaStats
    if (readEtaStats) {
      const reply = await Promise.race([
        readEtaStats(projectId),
        new Promise<undefined>((resolve) => { setTimeout(() => resolve(undefined), ETA_STATS_WAIT_MS) }),
      ])
      if (Array.isArray(reply?.stats)) {
        stats = reply.stats as GenerationEtaBucket[]
        etaStatsCache.set(projectId, { readAt: Date.now(), stats })
      } else {
        stats = []
      }
    } else {
      stats = []
    }
  } catch {
    stats = []
  }
  return { ...context, etaStats: stats }
}

function historicalEta(context: GenerationCostContext | undefined, kind: GenerationCostKind): GenerationEtaBucket | undefined {
  if (!context?.vendorKey || !context.modelKey || kind === 'text' || kind === 'mixed') return undefined
  return context.etaStats?.find((item) => item.vendorKey === context.vendorKey && item.modelKey === context.modelKey && item.kind === kind)
}

function etaMinutes(count: number, kind: GenerationCostKind, context?: GenerationCostContext): string {
  const concurrency = Math.max(1, context?.concurrency ?? 1)
  const batches = (context?.waveSizes ?? [count]).reduce((sum, size) => sum + Math.ceil(size / concurrency), 0)
  const sample = historicalEta(context, kind)
  const [lowSeconds, highSeconds] = sample
    ? [sample.p50Seconds * batches, sample.p90Seconds * batches]
    : kind === 'text' || kind === 'mixed' ? [0, 0] : COLD_START_SECONDS[kind].map((seconds) => seconds * batches) as [number, number]
  const low = Math.max(1, Math.round(lowSeconds / 60))
  const high = Math.max(low, Math.round(highSeconds / 60))
  return low === high ? String(low) : `${low}–${high}`
}

/** 件数 + 额度提示；文本耗时无可靠估计，不沿用媒体的固定时长。 */
export function describeGenerationCost(runs: number, kind: GenerationCostKind = 'image', context?: GenerationCostContext, price: readonly PriceCandidate[] = []): string {
  const count = confirmedOutputCount(runs, price)
  if (kind === 'text') return i18n.t('generationCommon.spend.cost.text', { count })
  const minutes = etaMinutes(runs, kind, context)
  const unit = i18n.t(`generationCommon.spend.cost.units.${kind}`, { count })
  return i18n.t('generationCommon.spend.cost.media', { count, unit, minutes })
}


/**
 * C1 寿命声明：付费待确认队列（审计 §9 点名「最值得先做真机的一条，涉钱」）。
 *
 * **释放不能只是置空**：`pending`/`queue` 里挂着还没 resolve 的 Promise 回调——
 * 直接 `setState({ pending: null })` 会让等它的那次生成**永远等下去**（一个不会返回的
 * await，任务卡就此停在「等待确认」）。所以这里逐个 `resolve(false)`：
 * 离开项目 = 没有人会去答这张卡了，那就是「不确认」。
 */
declareStoreLifetime({
  store: 'useSpendConfirmStore',
  fields: { pending: 'project', queue: 'project' },
  releaseProject: () => {
    const { pending, queue } = useSpendConfirmStore.getState()
    useSpendConfirmStore.setState({ pending: null, queue: [] })
    for (const entry of [pending, ...queue]) entry?.resolve(false)
  },
})
