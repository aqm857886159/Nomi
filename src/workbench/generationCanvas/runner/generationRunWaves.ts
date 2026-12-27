import type { RunGenerationNodesBatchResult } from './generationRunOutcome'
// 依赖波次的执行层：把 `GenerationScopePlan`（共用主人给的规划）按波次交给既有的 `runGenerationNodesBatch`，
// 上游失败就显式挡住下游（不裸跑、不死等）。
//
// 为什么单独一个文件：`generationRunController.ts` 是「一个节点怎么跑完」的 owner，
// 这里是「一批节点按什么顺序跑」的 owner —— 两件事，分开之后控制器回到 800 行门岗之内
// （R9）。**没有在旧文件留 re-export**：留了就是 P1 说的逃生口，两个入口迟早各长一份。
import i18n from '../../../i18n'
import { withdrawCanvasShots } from '../../api/taskApi'
import { deliverRunOutcome, readRunGraph } from './runProjectDelivery'
import { describeOpaqueFailure } from '../../observability/opaqueFailure'
import { useGenerationQueueStore } from './generationQueueStore'
import { consentRecordIds } from './approvedCanvasRequest'
import type { GenerationScopeBlockReason, GenerationScopePlan } from '../../../../electron/shared/agentCapabilities/generationShotScope'
import {
  runGenerationNodesBatch,
  type RunGenerationNodesBatchOptions,
} from './generationRunController'

/** Execute dependency waves through the batch runner; failed upstreams block downstreams.
 * 这是画布按边分波的唯一发动机（D2）：依赖只认画布上的边，冻结门与「上游没好不发」都在这里生效。 */
export async function runGenerationNodesByPlan(
  plan: GenerationScopePlan,
  options: RunGenerationNodesBatchOptions & {
    /** 点头那一刻就造不出请求的：没开同意，轮到时照这个原因记失败（`approveCanvasRequests`）。 */
    unsendable?: ReadonlyMap<string, Error>
  },
): Promise<RunGenerationNodesBatchResult> {
  const successes: RunGenerationNodesBatchResult['successes'] = []
  const failures: RunGenerationNodesBatchResult['failures'] = []
  const skipped: RunGenerationNodesBatchResult['skipped'] = []
  // Register all waves and blocked nodes together so queued work remains visible in the task center.
  const batchId = useGenerationQueueStore
    .getState()
    .enqueueBatch([...plan.waves, plan.blocked.map((blocked) => blocked.nodeId)], options.target.projectId)
  const canvas = options.assertApprovedInputs?.inspect
  const author = options.assertAuthorCurrent?.inspect
  if (options.canvasConsents?.size || canvas || author) {
    const inspectApproval = Object.assign(
      (graph: Parameters<NonNullable<typeof canvas>>[0], id: string, plan?: Parameters<NonNullable<typeof author>>[2]) => {
        const row = author?.(graph, id, plan)
        if (row === 'content') return row
        const node = canvas?.(graph, id)
        if (node === 'content' || node === 'upstream') return node
        if ((options.assertAuthorCurrent && !row) || (options.assertApprovedInputs && !node)) return undefined
        return row ?? node
      },
      { approvedPrompt: (id: string) => canvas?.approvedPrompt?.(id) ?? author?.approvedPrompt?.(id) },
    )
    useGenerationQueueStore.getState().attachCanvasConsent(batchId, consentRecordIds(options.canvasConsents), inspectApproval)
  }
  const { unsendable, ...batchOptions } = options
  const runOptions: RunGenerationNodesBatchOptions = { ...batchOptions, batchId }
  try {
    const failNode = async (nodeId: string, message: string) => {
      const error = new Error(message)
      await deliverRunOutcome(options.target, nodeId, { kind: 'status', status: 'error', error: message })
      // 「上游缺果/成环」与「上游本批失败的连带」都不是模型挂了 → 不进刹车计数，否则一个上游失败
      // 会把下游连锁标失败、瞬间凑满 3 个，误停整条队列。
      useGenerationQueueStore.getState().markSettled(batchId, nodeId, 'error', { error: message, countsTowardBrake: false })
      failures.push({ nodeId, error })
      options.onNodeResult?.({ ok: false, nodeId, error })
    }
    // Missing prerequisites keep nodes idle and settle the unsubmitted queue entry as cancelled;
    // they neither count toward the failure brake nor enter paid retry. The existing notice explains why.
    const waitNode = async (nodeId: string) => {
      await deliverRunOutcome(options.target, nodeId, { kind: 'status', status: 'idle' })
      useGenerationQueueStore.getState().markSettled(batchId, nodeId, 'cancelled', { countsTowardBrake: false })
    }
    const isWaitingReason = (reason: GenerationScopeBlockReason): boolean =>
      reason === 'missing-upstream'
    for (const blocked of plan.blocked) {
      if (isWaitingReason(blocked.reason)) await waitNode(blocked.nodeId)
      else await failNode(blocked.nodeId, blocked.detail) // cycle 等结构错误 = 真失败桶（红），可单独处理
    }

    const plannedIds = new Set(plan.waves.flat())
    const internalDeps = new Map<string, GenerationScopePlan['edgesUsed']>()
    for (const edge of plan.edgesUsed) {
      if (!plannedIds.has(edge.source) || !plannedIds.has(edge.target)) continue
      internalDeps.set(edge.target, [...(internalDeps.get(edge.target) ?? []), edge])
    }

    const failedIds = new Set(plan.blocked.map((blocked) => blocked.nodeId))
    for (const wave of plan.waves) {
      // 上游本批失败 → 下游显式失败(不裸跑、不死等),其余照常并行。
      const runnable: string[] = []
      for (const nodeId of wave) {
        const deps = internalDeps.get(nodeId) ?? []
        // 上游没做出来；或者要接进提示词的那段字没写成（写失败也算）：不拿旧的字去花钱，这一个不发，算没生成。
        if (deps.some(({ source, gives }) => skipped.some(entry => entry.nodeId === source) || (gives === 'words' && failedIds.has(source)))) {
          skipped.push({ nodeId, because: 'upstream' })
          await waitNode(nodeId)
          continue
        }
        const failedDep = deps.find(({ source }) => failedIds.has(source))?.source
        if (failedDep) {
          failedIds.add(nodeId)
          const depTitle =
            (await readRunGraph(options.target))?.nodes.find((node) => node.id === failedDep)?.title || failedDep
          await failNode(nodeId, i18n.t('generationCommon.runner.upstreamFailed', { title: depTitle }))
        } else if (unsendable?.has(nodeId)) {
          failedIds.add(nodeId)
          await failNode(nodeId, describeOpaqueFailure(unsendable.get(nodeId)))
        } else {
          runnable.push(nodeId)
        }
      }
      if (runnable.length === 0) continue
      const result = await runGenerationNodesBatch(runnable, runOptions)
      successes.push(...result.successes)
      skipped.push(...result.skipped)
      for (const failure of result.failures) {
        failedIds.add(failure.nodeId)
        failures.push(failure)
      }
    }
    return { totalCount: plan.waves.flat().length + plan.blocked.length, successes, failures, skipped }
  } catch (error) {
    for (const entry of useGenerationQueueStore.getState().entries.filter(item => item.batchId === batchId && item.state === 'queued')) {
      useGenerationQueueStore.getState().markSettled(batchId, entry.nodeId, 'error', {
        error: describeOpaqueFailure(error), countsTowardBrake: false,
      })
    }
    throw error
  } finally {
    // 卡上点过确认、这一批跑完都没轮到的（上游失败、缺料、刹车后取消）：收回出价。已经交了的主进程不动它。
    if (options.canvasConsents?.size) {
      withdrawCanvasShots({ projectId: options.target.projectId, runRecordIds: [...consentRecordIds(options.canvasConsents).values()], by: 'stopped' })
    }
    useGenerationQueueStore.getState().finishBatch(batchId)
  }
}