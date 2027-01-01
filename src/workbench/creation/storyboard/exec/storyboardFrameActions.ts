import { hasOpeningGeneratedFrame, shotFrameById } from '../../../../../electron/shared/storyboard/shotFrames'
import { applyCanvasToolCall } from '../../../generationCanvas/agent/applyCanvasToolCall'
import { shotFrameClientId, type PlanCreateNodesArgs, type PlanShot, type StoryboardPlan } from '../../../generationCanvas/agent/storyboardPlan'
import { withCanvasGestureContext, type CanvasGestureContext } from '../../../generationCanvas/events/canvasGestureContext'
import type { GenerationCanvasNode } from '../../../generationCanvas/model/generationCanvasTypes'
import { isUnsettledQueueEntry, useGenerationQueueStore } from '../../../generationCanvas/runner/generationQueueStore'
import { readQueuedSendState } from '../../../generationCanvas/runner/queueJump'
import { confirmAndRunNode, regenerateNodeInPlace, type GenerationConfirmationGuards } from '../../../generationCanvas/runner/generationRunController'
import type { GenerationRunOutcome } from '../../../generationCanvas/runner/generationRunOutcome'
import { hasUsableResult } from '../../../generationCanvas/runner/generationScopeFacts'
import { useGenerationCanvasStore } from '../../../generationCanvas/store/generationCanvasStore'
import { findShotFrameNode, requireLandedFrameId } from './storyboardNodeBinding'
import { upgradeShotReferenceUrls } from './storyboardAutoReference'
import { projectFrameForGeneration } from './storyboardProjection'
import {
  canvasState,
  includedOpeningFrame,
  lazyModelEntryIndex,
  liveModelEntryIndex,
  rowMadeWith,
  rowUnsendable,
  shotFrameArgs,
  shotFrameDraft,
  shotRowId,
  storyboardModelDefaults,
  type RowDraft,
} from './storyboardRowDrafts'
import { storyboardBatchNeeds, type StoryboardBatchSelection } from './storyboardBatchSelection'
import type { ProjectExecutionContext } from '../../../project/projectCanvasReadSurface'
import { settlePlanRows } from '../../../generationCanvas/spend/spendConfirm'
import type { PlanRow } from '../../../shared/PlanRows'
import { projectPromptForDisplay } from '../../../../../electron/shared/storyboard/promptMentions'
import i18n from '../../../../i18n'
import type { RowActionContext } from './storyboardRowActions'
import type { deriveStoryboardBatch, StoryboardRowRuntime } from './storyboardRowStatus'

type CreateNodesResult = { createdNodeIds?: string[]; clientIdToNodeId?: Record<string, string> }

async function applyFrameCreate(
  args: PlanCreateNodesArgs,
  gesture?: CanvasGestureContext,
  assertCurrent?: () => Promise<void>,
): Promise<Record<string, string>> {
  await assertCurrent?.()
  if (gesture?.canWrite && !gesture.canWrite()) throw new Error('Canvas changed before storyboard frame landing')
  const result = (await applyCanvasToolCall('create_canvas_nodes', args, gesture, gesture?.canWrite, undefined, undefined, assertCurrent)) as CreateNodesResult
  return result?.clientIdToNodeId ?? {}
}

function frameConfirmationGuards(ctx: RowActionContext): GenerationConfirmationGuards {
  const initiator = ctx.gesture ? (ctx.gesture.source === 'user' ? 'user' as const : 'agent' as const) : ctx.initiator
  return ctx.assertCurrent ? { assertCurrent: ctx.assertCurrent, assertAuthorCurrent: ctx.assertAuthorCurrent, initiator } : { initiator }
}

function isFrameNodeActive(node: GenerationCanvasNode): boolean {
  // 排队时他改过内容（同意已收回）的不算忙：分镜行的「生成」要照常发得出去。
  const queuedState = readQueuedSendState(node.id)
  return node.status === 'queued' || node.status === 'running'
    || useGenerationQueueStore.getState().entries.some((entry) => entry.nodeId === node.id && isUnsettledQueueEntry(entry) && !(queuedState === 'send' && entry.state === 'queued'))
}

async function syncFrameNodeWithPlan(
  ctx: RowActionContext,
  shot: PlanShot,
  frameId: string,
  node: GenerationCanvasNode,
): Promise<void> {
  const { image } = await storyboardModelDefaults()
  const entries = await liveModelEntryIndex()
  if (ctx.gesture?.canWrite && !ctx.gesture.canWrite()) throw new Error('Canvas changed before storyboard frame update')
  await ctx.assertCurrent?.()
  const current = useGenerationCanvasStore.getState().nodes.find((candidate) => candidate.id === node.id)
  if (!current || isFrameNodeActive(current)) return
  const resolvedShot = upgradeShotReferenceUrls(shot, canvasState().nodes)
  const patch = projectFrameForGeneration(ctx.plan, resolvedShot, current, { kind: 'frame', frameId }, entries, image)
  const write = () => {
    useGenerationCanvasStore.getState().updateNode(node.id, patch, { origin: 'storyboard-projection' })
  }
  if (ctx.gesture) withCanvasGestureContext(ctx.gesture, write)
  else write()
}

/**
 * 单帧「生成图片」与失败格「重试」：只落/只跑这一张生成画面，绝不连带生成其他画面或视频。
 */
export async function generateShotFrame(
  ctx: RowActionContext,
  shot: PlanShot,
  frameId: string,
): Promise<GenerationRunOutcome> {
  const frame = shotFrameById(shot, frameId)
  if (!frame || frame.source.kind !== 'generate') return 'nothing-to-run'
  const existing = findShotFrameNode(canvasState().nodes, ctx.designId, shot, frameId)
  if (!existing) {
    const args = await shotFrameArgs(ctx, shot, frameId)
    const draft = args && await shotFrameDraft(ctx, shot, frameId, args, lazyModelEntryIndex())
    if (!args || !draft) return 'nothing-to-run'
    const clientId = shotFrameClientId(shot, frameId)
    return confirmAndRunNode(draft.node.id, {
      ...frameConfirmationGuards(ctx),
      deferredMaterialization: {
        draftNode: draft.node,
        price: draft.price,
        graph: draft.graph,
        materialize: async () => {
          const clientIdToNodeId = await applyFrameCreate(args, ctx.gesture, ctx.assertCurrent)
          return requireLandedFrameId(canvasState().nodes, ctx.designId, shot, frameId, clientIdToNodeId[clientId])
        },
      },
    })
  }
  await ctx.assertCurrent?.()
  await syncFrameNodeWithPlan(ctx, shot, frameId, existing)
  await ctx.assertCurrent?.()
  if (hasUsableResult(existing)) {
    return regenerateNodeInPlace(existing.id, frameConfirmationGuards(ctx))
  }
  return confirmAndRunNode(existing.id, frameConfirmationGuards(ctx))
}

/** 「先出首帧」批次里筛出仍有待出首帧的镜（已出好首帧的自动跳过、不重出）。 */
export function rowsNeedingOpeningFrame(
  ctx: Pick<RowActionContext, 'designId'>,
  rows: readonly StoryboardRowRuntime[],
): StoryboardRowRuntime[] {
  const { nodes } = canvasState()
  return rows.filter((row) => {
    const opening = includedOpeningFrame(row)
    if (!opening) return false
    const existing = findShotFrameNode(nodes, ctx.designId, row.shot, opening.id)
    return !hasUsableResult(existing)
  })
}

/** 「先出首帧」批次落盘：只建或同步这一镜的首帧图节点，绝不建视频节点。 */
export async function materializeOpeningFrameOnly(
  ctx: RowActionContext,
  row: StoryboardRowRuntime,
): Promise<string | null> {
  const { shot } = row
  const opening = includedOpeningFrame(row)
  if (!opening) return null
  const existing = findShotFrameNode(canvasState().nodes, ctx.designId, shot, opening.id)
  if (existing) {
    if (!hasUsableResult(existing)) {
      await syncFrameNodeWithPlan(ctx, shot, opening.id, existing)
    }
    return existing.id
  }
  const args = await shotFrameArgs(ctx, shot, opening.id)
  if (!args) return null
  const clientIdToNodeId = await applyFrameCreate(args, ctx.gesture, ctx.assertCurrent)
  return requireLandedFrameId(canvasState().nodes, ctx.designId, shot, opening.id, clientIdToNodeId[shotFrameClientId(shot, opening.id)])
}

/** 表头动作与页脚摘要只看将进入这一批的镜头。 */
export function resolveStoryboardBatchPlanMode(
  plan: StoryboardPlan,
  designId: string,
  runnable: readonly StoryboardRowRuntime[],
  excluded: ReturnType<typeof deriveStoryboardBatch>['excluded'],
  t: (key: string, params?: Record<string, unknown>) => string,
): { firstFramesOnly: boolean; generateLabel: string; summary?: { images: number; videos: number } } {
  const videoShots = plan.shots.filter((shot) => shot.shotKind !== 'image')
  const filmFirstFrameOn = videoShots.length > 0 && videoShots.every(hasOpeningGeneratedFrame)
  const pendingFirstFrameCount = filmFirstFrameOn ? rowsNeedingOpeningFrame({ designId }, runnable).length : 0
  if (filmFirstFrameOn && pendingFirstFrameCount > 0) {
    return { firstFramesOnly: true, generateLabel: t('storyboardEditor.batch.generateFirstFrames', { count: pendingFirstFrameCount }) }
  }
  // 没有可发的就不写数（钮同时是灰的）。缺参考、可找回的还欠着，不能说「在生成」或「已生成」。
  if (runnable.length === 0) {
    const owed = excluded.missingRequired + excluded.recoverable
    const busy = excluded.generating + excluded.queued
    return {
      firstFramesOnly: false,
      generateLabel: t(owed > 0 ? 'storyboardEditor.footer.generateRemaining' : busy > 0 ? 'storyboardEditor.batch.allBusy' : 'storyboardEditor.batch.allDone'),
    }
  }
  // pendingFrameCount 已按发送范围排除了有结果的图和换模型后「这次不发」的图。单图镜也可能需要补图。
  const pending = runnable.reduce((sum, row) => sum + (row.exec.pendingFrameCount ?? 0), 0)
  const imageShots = runnable.filter(row => row.shot.shotKind === 'image').length
  return {
    firstFramesOnly: false,
    generateLabel: t('storyboardEditor.batch.generateRemaining', { shots: t('storyboardEditor.shotCount', { count: runnable.length }) }),
    summary: pending > 0 ? { images: pending + imageShots, videos: runnable.length - imageShots } : undefined,
  }
}

/** 从已落地的帧节点里筛出仍需排队出图的帧节点 ID，并把卡上报过的出价挂上。 */
export function collectPendingFrameRuns(input: {
  frameNodeIds: Readonly<Record<string, string>>
  nodes: readonly GenerationCanvasNode[]
  frameDrafts: readonly import('./storyboardRowDrafts').RowDraft[]
  landedCards: ReadonlyArray<readonly [import('./storyboardRowDrafts').RowDraft, GenerationCanvasNode]>
  runIds: string[]
  shown: Map<string, import('../../../generationCanvas/spend/useNodePricePreview').PriceCandidate>
  shownNow: typeof import('./storyboardRowDrafts').shownNow
}): Array<readonly [import('./storyboardRowDrafts').RowDraft, GenerationCanvasNode]> {
  const { frameNodeIds, nodes, frameDrafts, landedCards, runIds, shown, shownNow } = input
  const landedFrames: Array<readonly [import('./storyboardRowDrafts').RowDraft, GenerationCanvasNode]> = []
  for (const [index, nodeId] of Object.values(frameNodeIds).entries()) {
    const frameNode = nodes.find((candidate) => candidate.id === nodeId) ?? null
    if (!frameNode) continue
    if (!hasUsableResult(frameNode)) runIds.push(frameNode.id)
    const frameDraft = frameDrafts.find((draft) => draft.node.meta?.storyboardFrameId === frameNode.meta?.storyboardFrameId) ?? frameDrafts[index]
    if (frameDraft) {
      shown.set(frameNode.id, shownNow(frameDraft, landedCards))
      landedFrames.push([frameDraft, frameNode])
    }
  }
  return landedFrames
}

/** 构造整批确认卡上的行清单（参考卡 + 镜头，按草稿读出模型/参数与不可发送理由）。 */
export async function buildStoryboardBatchPlanRows(
  ctx: RowActionContext,
  selection: StoryboardBatchSelection,
  drafts: ReadonlyMap<string, readonly RowDraft[]>,
  project: ProjectExecutionContext | null,
  firstFramesOnly = false,
): Promise<PlanRow[]> {
  const { first, needsOf } = await storyboardBatchNeeds(ctx, selection, firstFramesOnly)
  const row = async (id: string, label: string, group: string, cards: readonly { rowId: string; name: string }[]): Promise<PlanRow> => {
    const own = drafts.get(id) ?? []
    const unsendable = project ? await rowUnsendable(own, project.binding) : undefined
    if (unsendable) return { id, label, checked: false, disabled: true, group, detail: unsendable }
    const detail = await rowMadeWith(own)
    const needs = cards.map(({ rowId, name }) => ({ rowId, missing: i18n.t('storyboardEditor.batch.needsReference', { name }) }))
    return { id, label, checked: true, group, ...(detail ? { detail } : {}), ...(needs.length ? { needs } : {}) }
  }
  return settlePlanRows(await Promise.all([
    ...first.map((card) => row(card.rowId, card.name, i18n.t('storyboardEditor.batch.groupAnchors', { count: first.length }), card.needs)),
    ...selection.rows.map(async (runtime) => row(
      shotRowId(runtime.shot),
      i18n.t('storyboardEditor.batch.shotLabel', { index: runtime.shot.index, text: projectPromptForDisplay(runtime.shot.prompt, []).trim() || runtime.shot.shotKind }),
      i18n.t('storyboardEditor.batch.groupShots', { count: selection.rows.length }),
      await needsOf(runtime),
    )),
  ]))
}
