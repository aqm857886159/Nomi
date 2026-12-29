// 比对节点当前的提示词与批准 / 提交时存下的提示词（不新增任何持久化存储字段）。
// 兼容 `electron/shared/canvas/approvedRequest.ts` 的 `ApprovedRequest` 形状、已有 `ProductionRun` 计划 / 合同、
// 内存队列批准闭包与已落盘的 `node.result.provenance.prompt`。
import type { ProductionRun } from '../../../electron/shared/contracts/productionRunTypes'
import { collapsePromptWhitespace, hasMentions, projectPromptForSend } from '../../../electron/shared/storyboard/promptMentions'
import type { GenerationCanvasNode } from '../generationCanvas/model/generationCanvasTypes'
import { productionMetaOf } from '../generationCanvas/model/productionMeta'
import { useGenerationQueueStore, type GenerationQueueBatch, type GenerationQueueEntry } from '../generationCanvas/runner/generationQueueStore'
import { useProductionCanvasLandingStore } from '../production/productionCanvasLandingStore'

/** 与 `electron/shared/canvas/approvedRequest.ts` 同构的只读请求形状（不新增字段）。 */
export type ApprovedRequestPromptSource = Readonly<{
  requests?: readonly Readonly<{ prompt?: string }>[]
}>

export type PromptComparisonSources = Readonly<{
  /** 显式传入的批准请求（与 `ApprovedRequest` 同构，优先读取 `requests[0].prompt`）。 */
  approvedRequest?: ApprovedRequestPromptSource | null
  /** 节点此刻是否处于排队态（来自内存队列）。 */
  queued?: boolean
  /** 内存批次在批准那一刻记下的节点原始提示词（瞬态，不落盘）。 */
  batchApprovedPrompt?: string | null
  /** 已有制作 Run 投影缓存（只读，不新增字段）。 */
  productionRuns?: Readonly<Record<string, ProductionRun>>
}>

function asPromptString(value: unknown): string | null {
  return typeof value === 'string' ? value : null
}

function promptFromApprovedRequest(approved: unknown): string | null {
  if (!approved || typeof approved !== 'object') return null
  const requests = (approved as ApprovedRequestPromptSource).requests
  if (!Array.isArray(requests) || requests.length === 0) return null
  return asPromptString(requests[0]?.prompt)
}

function promptFromParameters(parameters: Record<string, unknown> | undefined): string | null {
  if (!parameters) return null
  const fromApproved = promptFromApprovedRequest(parameters.approvedRequest ?? parameters.approved)
  if (fromApproved !== null) return fromApproved
  const request = parameters.request
  if (request && typeof request === 'object') {
    const nested = asPromptString((request as { prompt?: unknown }).prompt)
    if (nested !== null) return nested
  }
  return asPromptString(parameters.prompt)
}

function productionRunPromptOf(
  node: Pick<GenerationCanvasNode, 'meta'>,
  runs: Readonly<Record<string, ProductionRun>> | undefined,
): string | null {
  const link = productionMetaOf(node)
  if (!link?.runId || !runs) return null
  const run = runs[link.runId]
  const plan = run?.generationPlan
  if (!plan) return null
  if (link.shotId && Array.isArray(plan.shots)) {
    const shot = plan.shots.find((candidate) => candidate.shotId === link.shotId)
    if (shot) {
      const fromShot = promptFromParameters(shot.contract?.parameters) ?? promptFromParameters(shot.candidate?.parameters)
      if (fromShot !== null) return fromShot
    }
  }
  return promptFromParameters(plan.contract?.parameters) ?? promptFromParameters(plan.candidate?.parameters)
}

/** 这一镜在排队中、生成中或已完成时，批准 / 提交那一份里存下的提示词；查不到返回 null。 */
export function approvedPromptForNode(
  node: Pick<GenerationCanvasNode, 'id' | 'status' | 'prompt' | 'meta' | 'result' | 'runs'>,
  sources: PromptComparisonSources = {},
): string | null {
  const isQueued = sources.queued === true || node.status === 'queued'
  const isGenerating = !isQueued && node.status === 'running'
  const isFinished = !isQueued && node.status === 'success' && Boolean(node.result)
  if (!isQueued && !isGenerating && !isFinished) return null

  const fromExplicit = promptFromApprovedRequest(sources.approvedRequest)
  if (fromExplicit !== null) return fromExplicit

  if (isQueued || isGenerating) {
    const fromBatch = asPromptString(sources.batchApprovedPrompt)
    if (fromBatch !== null) return fromBatch
    return productionRunPromptOf(node, sources.productionRuns)
  }

  const fromProvenance = asPromptString(node.result?.provenance?.prompt)
  if (fromProvenance !== null) return fromProvenance
  const fromBatch = asPromptString(sources.batchApprovedPrompt)
  if (fromBatch !== null) return fromBatch
  return productionRunPromptOf(node, sources.productionRuns)
}

function normalizedPrompt(text: string): string {
  return collapsePromptWhitespace(text)
}

/** 判断节点当前的提示词是否相对批准时（或出图时）那一份发生了变化。未变或无从比对一律返回 false。 */
export function hasPromptChangedSinceApproval(
  node: Pick<GenerationCanvasNode, 'id' | 'status' | 'prompt' | 'meta' | 'result' | 'runs'> | null | undefined,
  sources: PromptComparisonSources = {},
): boolean {
  if (!node) return false
  const approved = approvedPromptForNode(node, sources)
  if (approved === null) return false
  const current = normalizedPrompt(node.prompt ?? '')
  const saved = normalizedPrompt(approved)
  if (current === saved) return false
  // 含 @ 引用标记的提示词，落盘 / 请求里可能已投影为 @imageN：若投影后一致，不算改词。
  if (hasMentions(current) && !hasMentions(saved)) {
    const refs = Array.isArray(node.meta?.referenceImageUrls)
      ? node.meta.referenceImageUrls.filter((value): value is string => typeof value === 'string')
      : []
    if (normalizedPrompt(projectPromptForSend(current, refs)) === saved) return false
  }
  return true
}

/** 从当前内存队列里取这个节点最近一笔活跃（排队 / 生成中）批次的批准提示词与排队状态。 */
export function activeQueuePromptContext(
  nodeId: string,
  entries: readonly GenerationQueueEntry[],
  batches: Readonly<Record<string, GenerationQueueBatch>>,
): { queued: boolean; batchApprovedPrompt: string | null } {
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    const entry = entries[index]!
    if (entry.nodeId !== nodeId) continue
    if (entry.state === 'queued' || entry.state === 'running') {
      const prompt = batches[entry.batchId]?.inspectApproval?.approvedPrompt?.(nodeId)
      return { queued: entry.state === 'queued', batchApprovedPrompt: typeof prompt === 'string' ? prompt : null }
    }
  }
  return { queued: false, batchApprovedPrompt: null }
}

/** 响应式判断画布节点（或其关键帧）的提示词是否在批准后改过。 */
export function useNodePromptChanged(
  node: GenerationCanvasNode | null | undefined,
  keyframeNode?: GenerationCanvasNode | null,
): boolean {
  const entries = useGenerationQueueStore((state) => state.entries)
  const batches = useGenerationQueueStore((state) => state.batches)
  const productionRuns = useProductionCanvasLandingStore((state) => state.runs)
  const check = (candidate: GenerationCanvasNode | null | undefined): boolean => {
    if (!candidate) return false
    const { queued, batchApprovedPrompt } = activeQueuePromptContext(candidate.id, entries, batches)
    return hasPromptChangedSinceApproval(candidate, { queued, batchApprovedPrompt, productionRuns })
  }
  return check(node) || check(keyframeNode)
}
