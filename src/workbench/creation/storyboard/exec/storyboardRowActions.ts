import { canvasOpenRuns } from '../../../api/taskApi'
import { withProjectAction } from '../../../project/projectCanvasReadSurface'
import { groupGenerateRows } from '../../../generationCanvas/components/groupGenerate'
import { preloadModelOptions } from '../../../../config/useModelOptions'
import type { StoryboardActionGuard } from './storyboardActionGuard'
import { autoReferenceFromCanvas } from './storyboardAutoReference'
import { useGenerationQueueStore } from '../../../generationCanvas/runner/generationQueueStore'
import { withCanvasGestureContext, type CanvasGestureContext } from '../../../generationCanvas/events/canvasGestureContext'
import { pushUndoSnapshot, getUndoJournalGeneration } from '../../../generationCanvas/events/canvasPatchHistory'
import { projectShotNode } from './storyboardProjection'
import type { GenerationRunOutcome } from '../../../generationCanvas/runner/generationRunOutcome'
import { ignoredShotAnchors, type IgnoredAnchor } from '../../../generationCanvas/agent/storyboardAnchorPolicy'
import type { GenerationCanvasNode } from '../../../generationCanvas/model/generationCanvasTypes'
import type { ArchetypeMode } from '../../../../../electron/shared/modelArchetypes/types'
import type { PlanAnchor, PlanShot, StoryboardPlan, PlanCreatedNode } from '../../../generationCanvas/agent/storyboardPlan'
import { anchorCarriesOwnMaterial, isVisualAnchor, buildAnchorSheetPrompt } from '../../../generationCanvas/agent/storyboardPromptCompiler'
import {
  stableShotId,
  storyboardAnchorToCreateNodesArgs,
  storyboardShotToCreateNodesArgs,
  type PlanCreateNodesArgs,
  type StoryboardShotRowArgsOptions,
} from '../../../generationCanvas/agent/storyboardPlan'
import {
  listAvailableModelsForAgent,
  resolveStoryboardImageDefault,
  resolveStoryboardVideoDefault,
} from '../../../generationCanvas/agent/availableModels'
import { applyCanvasToolCall } from '../../../generationCanvas/agent/applyCanvasToolCall'
import { useGenerationCanvasStore } from '../../../generationCanvas/store/generationCanvasStore'
import { hasSelectableCanvasScope, hasUsableResult, planCanvasGenerationScope, storyboardAnchorScopeItem } from '../../../generationCanvas/runner/generationScopeFacts'
import { priceCandidateOf, type PriceCandidate } from '../../../generationCanvas/spend/useNodePricePreview'
import type { ComposerGraph } from '../../../generationCanvas/nodes/composerGraphSnapshot'
import { classifyGenerationScope } from '../../../../../electron/shared/agentCapabilities/generationShotScope'
import { confirmAndRunNode, regenerateNodeInPlace, type GenerationApprovalGuards, type GenerationConfirmationGuards, type DeferredNodeMaterialization } from '../../../generationCanvas/runner/generationRunController'
import { confirmAndRunPlan, reportOpenRunSkips } from '../../../generationCanvas/components/batchPlanPreview'
import i18n from '../../../../i18n'
import { buildModelEntryIndex } from '../../../generationCanvas/agent/plannedNodeMeta'
import type { AgentModelEntry } from '../../../../../electron/shared/agentCapabilities/availableModels'
import { getVendorPreference } from '../../../api/vendorPreferenceApi'
import { ANCHOR_META_KEYS } from '../../../generationCanvas/model/anchorBibleKeys'
import { toggleNodeBatchFrozen } from '../../../generationCanvas/fixation/freezeAnchor'
import { findAnchorNode, findShotKeyframeNode, findShotNode } from './storyboardNodeBinding'
import { deriveAnchorCardRuntimes, deriveStoryboardRowRuntimes, type StoryboardRowRuntime } from './storyboardRowStatus'
import { storyboardComposerMeta } from '../shotRow/storyboardComposerModel'
import { missingRequiredSlots } from '../shotRow/shotRowModel'
import { confirmStoryboardPlanBatch, planRowTicked } from '../../../generationCanvas/spend/spendConfirm'
import type { PlanRow } from '../../../shared/PlanRows'

/**
 * 分镜表的**执行动作层**（v5 B）：行内/批量生成 = 按需 materialize（没建过的节点此刻建）+
 * 既有 canvas runner 通路（confirmAndRunNode / regenerateNodeInPlace /
 * confirmAndRunPlan）。**只有这一条执行通路**：spendConfirm、批量卡开的出价、失败即停、队列刹车、
 * undo journal 全部沿用，不另起循环（check:batch-machines 钉死 runGenerationNode 不外扩）。
 *
 * 运行前通过 projectShotNode 投影方案；节点明确覆写的字段保留画布值。
 * 方案是内容正本，行内采纳/丢弃控制字段归属，生成不静默夺回覆写字段。
 */

/**
 * 付费来源二选一、没有缺省：带着这一次的手势（来源从 gesture.source 推），或没有手势时显式写 initiator。
 * 两样都没有 = 编译不过——缺省成「用户」就是 fail-open（R17）。
 */
export type RowActionContext = GenerationApprovalGuards & {
  documentId: string
  designId: string
  plan: StoryboardPlan
  actionGuard?: StoryboardActionGuard
} & (
  | { gesture: CanvasGestureContext; initiator?: never }
  | { gesture?: undefined; initiator: GenerationConfirmationGuards['initiator'] }
)

function confirmationGuards(ctx: RowActionContext): GenerationConfirmationGuards {
  // 来源跟着这一次的手势走：Agent 替他点的（presentStoryboard 的 gesture.source='agent'）必须弹付费确认，
  // 用户自己在分镜表上点的单个生成与画布 ↑ 同一条判据（spendConfirmationRequirement）。
  // 'runtime'（系统自己续跑）同样不是人按的这一下，按 Agent 口径问。
  const initiator = ctx.gesture ? (ctx.gesture.source === 'user' ? 'user' as const : 'agent' as const) : ctx.initiator
  return ctx.assertCurrent ? { assertCurrent: ctx.assertCurrent, assertAuthorCurrent: ctx.assertAuthorCurrent, initiator } : { initiator }
}

function anchorNodeFor(ctx: RowActionContext, nodes: GenerationCanvasNode[], anchor: PlanAnchor) {
  return findAnchorNode(nodes, ctx.designId, anchor)
}

async function resolveDefaults(): Promise<Pick<StoryboardShotRowArgsOptions,
  'defaultImageModelKey' | 'defaultImageModeId' | 'defaultImageRefModeId' | 'defaultVideoModelKey' | 'defaultVideoModeId'>> {
  // 与整方案落画布同一套默认模型解析（图片偏好 GPT Image 2、视频偏好 Seedance；解析失败=空，不阻断）。
  const [imageDefault, videoDefault] = await Promise.all([
    resolveStoryboardImageDefault(),
    resolveStoryboardVideoDefault(),
  ])
  return {
    ...(imageDefault.modelKey ? { defaultImageModelKey: imageDefault.modelKey } : {}),
    ...(imageDefault.modelVendor ? { defaultImageModelVendor: imageDefault.modelVendor } : {}),
    ...(imageDefault.modeId ? { defaultImageModeId: imageDefault.modeId } : {}),
    ...(imageDefault.refModeId ? { defaultImageRefModeId: imageDefault.refModeId } : {}),
    ...(videoDefault.modelKey ? { defaultVideoModelKey: videoDefault.modelKey } : {}),
    ...(videoDefault.modelVendor ? { defaultVideoModelVendor: videoDefault.modelVendor } : {}),
    ...(videoDefault.modeId ? { defaultVideoModeId: videoDefault.modeId } : {}),
  }
}

function canvasState(): { nodes: GenerationCanvasNode[]; edges: ReturnType<typeof useGenerationCanvasStore.getState>['edges'] } {
  const state = useGenerationCanvasStore.getState()
  return { nodes: state.nodes, edges: state.edges }
}

/** 该行已建过的节点（重复 materialize 时复用不重建）。 */
function existingRowBindings(ctx: RowActionContext, _shot: PlanShot): {
  shotNode: GenerationCanvasNode | null
  keyframeNode: GenerationCanvasNode | null
} {
  const { nodes } = canvasState()
  return {
    shotNode: findShotNode(nodes, ctx.designId, _shot),
    keyframeNode: findShotKeyframeNode(nodes, ctx.designId, _shot),
  }
}

type CreateNodesResult = { createdNodeIds?: string[]; clientIdToNodeId?: Record<string, string> }

async function applyCreate(args: PlanCreateNodesArgs, gesture?: CanvasGestureContext, assertCurrent?: () => Promise<void>): Promise<Record<string, string>> {
  await assertCurrent?.()
  if (gesture?.canWrite && !gesture.canWrite()) throw new Error('Canvas changed before storyboard landing')
  const result = (await applyCanvasToolCall('create_canvas_nodes', args, gesture, gesture?.canWrite, undefined, undefined, assertCurrent)) as CreateNodesResult
  return result?.clientIdToNodeId ?? {}
}

function draftNodeFromPlanNode(node: PlanCreatedNode): GenerationCanvasNode {
  return {
    id: node.clientId,
    kind: node.kind as GenerationCanvasNode['kind'],
    title: node.title,
    prompt: node.prompt,
    position: { x: 0, y: 0 },
    meta: {
      ...(node.metadata ?? {}),
      ...(node.modelKey ? { modelKey: node.modelKey } : {}),
      ...(node.modelVendor ? { modelVendor: node.modelVendor } : {}),
      ...(node.modeId ? { modeId: node.modeId } : {}),
      ...(node.params ? { params: node.params } : {}),
    },
  }
}

/**
 * 草稿接到此刻的画布上（草稿 id = clientId，草稿边按 clientId / 已有节点 id 连——和落地后是同一张图）。
 * 问价读参考要用它：比如首帧已出好、镜头还没建，镜头草稿就从这条边读到首帧图。
 */
function draftGraphOf(args: PlanCreateNodesArgs, drafts: readonly GenerationCanvasNode[]): ComposerGraph {
  const { nodes, edges } = canvasState()
  const draftIds = new Set(drafts.map((node) => node.id))
  return {
    nodes: [...nodes.filter((node) => !draftIds.has(node.id)), ...drafts],
    edges: [...edges, ...args.edges.map((edge, index) => ({
      id: `storyboard-draft-edge-${index}`,
      source: edge.sourceClientId,
      target: edge.targetClientId,
      ...(edge.mode ? { mode: edge.mode } : {}),
      ...(edge.order !== undefined ? { order: edge.order } : {}),
    }))],
  }
}

type PreparedShotRow = {
  args: PlanCreateNodesArgs
  existing: ReturnType<typeof existingRowBindings>
  ignoredAnchors: IgnoredAnchor[]
  keyframeEnabled: boolean
  mode: ArchetypeMode | null
}

async function prepareShotRow(ctx: RowActionContext, shot: PlanShot, mode: ArchetypeMode | null): Promise<PreparedShotRow> {
  await ctx.assertCurrent?.()
  const prepared = await shotRowArgs(ctx, shot, mode)
  if (ctx.gesture?.canWrite && !ctx.gesture.canWrite()) throw new Error('Canvas changed before storyboard materialization')
  return prepared
}

/** 一镜随后要落的那份 args（只读画布、不写、不过守卫）：落地前的守卫在 `prepareShotRow`，整批卡问价只用这一份。 */
async function shotRowArgs(ctx: RowActionContext, shot: PlanShot, mode: ArchetypeMode | null): Promise<PreparedShotRow> {
  const ignoredAnchors = ignoredShotAnchors(ctx.plan, shot, mode)
  const existing = existingRowBindings(ctx, shot)
  const keyframeEnabled = shot.shotKind !== 'image' && shot.keyframe?.enabled === true
  const defaults = await resolveDefaults()
  const args = storyboardShotToCreateNodesArgs(ctx.plan, shot, {
    ...defaults,
    creationDocumentId: ctx.documentId,
    storyboardDesignId: ctx.designId,
    materializationOperationId: `storyboard:${ctx.designId}`,
    ...(existing.keyframeNode ? { existingKeyframeNodeId: existing.keyframeNode.id } : {}),
  })
  if (existing.shotNode) {
    const clientId = stableShotId(shot)
    args.nodes = args.nodes.filter(node => node.clientId !== clientId)
    args.edges = args.edges.map(edge => ({ ...edge,
      sourceClientId: edge.sourceClientId === clientId ? existing.shotNode!.id : edge.sourceClientId,
      targetClientId: edge.targetClientId === clientId ? existing.shotNode!.id : edge.targetClientId,
    }))
  }
  return { args, existing, ignoredAnchors, keyframeEnabled, mode }
}

async function finishMaterializedShotRow(
  ctx: RowActionContext,
  shot: PlanShot,
  prepared: PreparedShotRow,
  preserveExisting: boolean,
): Promise<{ shotNodeId: string; keyframeNodeId: string | null; ignoredAnchors: IgnoredAnchor[] }> {
  const clientIdToNodeId = await applyCreate(prepared.args, ctx.gesture, ctx.assertCurrent)
  const shotNodeId = prepared.existing.shotNode?.id ?? clientIdToNodeId[stableShotId(shot)]
  if (!shotNodeId) throw new Error('materialize failed: shot node missing')
  const keyframeNodeId = prepared.existing.keyframeNode?.id
    ?? (prepared.keyframeEnabled ? clientIdToNodeId[`${stableShotId(shot)}-keyframe`] ?? null : null)
  const created = canvasState().nodes.find((node) => node.id === shotNodeId)
  if (created && (!preserveExisting || !prepared.existing.shotNode)) await syncShotNodeWithRow(ctx, shot, created, 'shot', prepared.mode)
  if (prepared.existing.keyframeNode && !preserveExisting) await syncShotNodeWithRow(ctx, shot, prepared.existing.keyframeNode, 'keyframe')
  return { shotNodeId, keyframeNodeId, ignoredAnchors: prepared.ignoredAnchors }
}

// ── 行编辑写回节点（跑之前的唯一收口）──

/**
 * 跑之前写回节点用的模型索引：**真实目录** + 用户的供应商顺序（镜头行与参考卡同一口）。
 * 只记了模型名的旧镜头落哪家 = 模型框回显的那家：同一个判定口 + 同一份用户供应商顺序。
 */
async function liveModelEntryIndex(): Promise<ReadonlyMap<string, AgentModelEntry>> {
  return buildModelEntryIndex(await listAvailableModelsForAgent(), (await getVendorPreference()).orderedVendorKeys)
}

function isCanvasNodeActivelyGenerating(node: GenerationCanvasNode): boolean {
  return node.status === 'queued' || node.status === 'running'
    || useGenerationQueueStore.getState().entries.some(entry => entry.nodeId === node.id && (entry.state === 'queued' || entry.state === 'running'))
}

async function syncShotNodeWithRow(ctx: RowActionContext, shot: PlanShot, node: GenerationCanvasNode, part: 'shot' | 'keyframe', mode?: ArchetypeMode | null): Promise<void> {
  const entries = await liveModelEntryIndex()
  if (ctx.gesture?.canWrite && !ctx.gesture.canWrite()) throw new Error('Canvas changed before storyboard update')
  await ctx.assertCurrent?.()
  const current = useGenerationCanvasStore.getState().nodes.find(candidate => candidate.id === node.id)
  if (!current || isCanvasNodeActivelyGenerating(current)) return
  const patch = projectShotNode(ctx.plan, shot, current, part, entries, mode)
  const write = () => useGenerationCanvasStore.getState().updateNode(node.id, patch, { origin: 'storyboard-projection' })
  if (ctx.gesture) withCanvasGestureContext(ctx.gesture, write)
  else write()
}

/**
 * 按需 materialize 一行：缺什么建什么（该行引用且没建过的锚卡 / 首帧图 / 本体节点），
 * 建过的写回行编辑后复用。返回本体与首帧图的真实节点 id。
 */
export async function materializeShotRow(
  ctx: RowActionContext,
  shot: PlanShot,
  mode: ArchetypeMode | null,
  preserveExisting = false,
): Promise<{ shotNodeId: string; keyframeNodeId: string | null; ignoredAnchors: IgnoredAnchor[] }> {
  // 单行先构造草稿，确认通过后才 materialize，再沿用既有单发通路。
  const prepared = await prepareShotRow(ctx, shot, mode)
  return finishMaterializedShotRow(ctx, shot, prepared, preserveExisting)
}

/**
 * 一镜这次要发的那几个（首帧 + 镜头）：还没建的按草稿（id = clientId），建过的照原样，首帧已出好就不再发；
 * 连同它们接在画布上的那张图。单行「生成」的确认规划和整批卡问价同一份。
 */
function shotRowDrafts(shot: PlanShot, prepared: PreparedShotRow): GenerationCanvasNode[] {
  const shotId = stableShotId(shot)
  const drafts = prepared.args.nodes
    .filter((node) => node.clientId === shotId || node.clientId === `${shotId}-keyframe`)
    .map(draftNodeFromPlanNode)
  const { shotNode, keyframeNode } = prepared.existing
  if (shotNode && !drafts.some((node) => node.id === shotNode.id)) drafts.push(shotNode)
  if (keyframeNode && !hasUsableResult(keyframeNode)) drafts.push(keyframeNode)
  return drafts
}

/**
 * 这几个要问的价：建过的节点先套上行编辑（确认后 `syncShotNodeWithRow` 写回的同一份投影），问的就是随后真发的那份；
 * 按草稿的边接到此刻的画布上读参考。估价本身出错（比如读模型列表失败）= 这几笔价未知，不拦开卡、不当 0。
 */
async function shotRowPrice(
  ctx: RowActionContext,
  shot: PlanShot,
  prepared: PreparedShotRow,
  drafts: readonly GenerationCanvasNode[],
  entries: () => Promise<ReadonlyMap<string, AgentModelEntry>>,
  rowId?: string,
): Promise<PriceCandidate[]> {
  const { shotNode, keyframeNode } = prepared.existing
  try {
    const projected = await Promise.all(drafts.map(async (node) => {
      if (node.id === shotNode?.id) return { ...node, ...projectShotNode(ctx.plan, shot, node, 'shot', await entries(), prepared.mode) }
      if (node.id === keyframeNode?.id) return { ...node, ...projectShotNode(ctx.plan, shot, node, 'keyframe', await entries()) }
      return node
    }))
    const graph = draftGraphOf(prepared.args, projected)
    return projected.map((node) => priceCandidateOf(node, graph, rowId ? { rowId } : {}))
  } catch {
    return drafts.map((node) => ({ rowId: rowId ?? node.id, request: null }))
  }
}

/** 模型索引只在真要写回建过的节点时读一次（整批共用一份）。 */
function lazyModelEntryIndex(): () => Promise<ReadonlyMap<string, AgentModelEntry>> {
  let index: Promise<ReadonlyMap<string, AgentModelEntry>> | null = null
  return () => (index ??= liveModelEntryIndex())
}

/**
 * 行内「生成」：单行 materialize → 既有单发通路。图片+视频镜（首帧还没出）走依赖波次
 * （首帧先、视频后，一次确认；未定妆锚会被 W2 冻结门人话拦下——与画布批量同语义）。
 */
export async function generateShotRow(
  ctx: RowActionContext,
  shot: PlanShot,
  mode: ArchetypeMode | null,
): Promise<void> {
  if (missingRequiredSlots(mode, shot, ctx.plan.anchors).length > 0) return
  const prepared = await prepareShotRow(ctx, shot, mode)
  if (prepared.existing.shotNode && !prepared.keyframeEnabled) {
    await ctx.assertCurrent?.()
    await syncShotNodeWithRow(ctx, shot, prepared.existing.shotNode, 'shot', mode)
    await confirmAndRunNode(prepared.existing.shotNode.id, confirmationGuards(ctx))
    return
  }
  const draftNodes = shotRowDrafts(shot, prepared)
  const price = await shotRowPrice(ctx, shot, prepared, draftNodes, lazyModelEntryIndex())
  const shotDraft = draftNodes.find((node) => node.id === stableShotId(shot)) ?? prepared.existing.shotNode
  if (!shotDraft) throw new Error('materialize failed: shot draft missing')
  const deferred: DeferredNodeMaterialization = {
    draftNode: shotDraft,
    price: price[draftNodes.indexOf(shotDraft)] ?? { rowId: shotDraft.id, request: null },
    materialize: async () => (await finishMaterializedShotRow(ctx, shot, prepared, false)).shotNodeId,
  }
  const keyframeNode = prepared.existing.keyframeNode
  const keyframeDraft = draftNodes.find((node) => node.id === `${stableShotId(shot)}-keyframe`)
  if ((!keyframeNode && !keyframeDraft) || (keyframeNode && hasUsableResult(keyframeNode))) {
    await ctx.assertCurrent?.()
    await confirmAndRunNode(shotDraft.id, { ...confirmationGuards(ctx), deferredMaterialization: deferred })
    return
  }
  const draftPlan = planCanvasGenerationScope('shot-row', draftNodes.map((node) => node.id), { nodes: draftNodes, edges: [] })
  await ctx.assertCurrent?.()
  await confirmAndRunPlan(draftPlan, {
    ...confirmationGuards(ctx),
    deferredMaterialization: {
      draftNodes,
      price,
      materialize: async () => {
        const materialized = await finishMaterializedShotRow(ctx, shot, prepared, false)
        const state = canvasState()
        return planCanvasGenerationScope(
          'shot-row',
          [materialized.keyframeNodeId ?? materialized.shotNodeId, materialized.shotNodeId],
          state,
        )
      },
    },
  })
}

/** 悬停浮条 ↻：写回行编辑 + 原地重生成（同节点、不换 id、时间轴回填闸沿用）。 */
export async function regenerateShotRow(
  ctx: RowActionContext,
  shot: PlanShot,
  node: GenerationCanvasNode,
  mode: ArchetypeMode | null,
  confirmOpts?: { title?: string; confirmLabel?: string },
): Promise<void> {
  await syncShotNodeWithRow(ctx, shot, node, 'shot', mode)
  await ctx.assertCurrent?.()
  await regenerateNodeInPlace(node.id, { ...confirmOpts, ...confirmationGuards(ctx) })
}

/**
 * 「用新图重跑」（参考已变链，B3）：参考直接连在本体上 → 原地重生成即用新图；
 * 锚边连在首帧图上（图片+视频镜）→ 首帧、本体按波次连跑（首帧先出新图、视频再用它），
 * 一次花钱确认。提交时 runner 重新打 refSnapshot 戳 → 亮标自然消。
 */
export async function rerunShotRowWithFreshRefs(
  ctx: RowActionContext,
  shot: PlanShot,
  exec: { node: GenerationCanvasNode | null; keyframeNode: GenerationCanvasNode | null },
  mode: ArchetypeMode | null,
): Promise<void> {
  if (!exec.node) return
  if (!exec.keyframeNode) {
    // 确认卡回声按钮文案「用新图重跑」——警示行刚说完「此镜用的还是旧图」，通用「重新生成」
    // 卡会让人迟疑这一下到底用没用新图（图+视频分支走批量波次卡，卡上列出首帧+视频，语义自明）。
    const rerunLabel = i18n.t('storyboardEditor.row.rerunFreshRefs')
    await regenerateShotRow(ctx, shot, exec.node, mode, { title: rerunLabel, confirmLabel: rerunLabel })
    return
  }
  await syncShotNodeWithRow(ctx, shot, exec.keyframeNode, 'keyframe')
  await syncShotNodeWithRow(ctx, shot, exec.node, 'shot', mode)
  const { nodes, edges } = canvasState()
  await ctx.assertCurrent?.()
  await confirmAndRunPlan(planCanvasGenerationScope('shot-row', [exec.keyframeNode.id, exec.node.id], { nodes, edges }), confirmationGuards(ctx))
}

/**
 * 定妆开关（B2 镜行 / B3 参考卡共用）：与画布定妆是同一个东西（meta.frozen 同键同形，
 * anchorBibleKeys 单源）。定妆 = 满意了别动它：不进批量、不被表内重跑。只有已生成的可定妆。
 */
export function toggleNodeFrozen(nodeId: string): void {
  toggleNodeBatchFrozen(nodeId)
}

// ── 参考卡（锚）的就地生成（B3 图卡用；B1 先落通路）──

/** 锚卡「生成」：没建过则 materialize，再走单发通路（参考卡不吃参考，无波次）。 */
export async function generateAnchorCard(ctx: RowActionContext, anchor: PlanAnchor): Promise<GenerationRunOutcome> {
  const { nodes } = canvasState()
  const node = anchorNodeFor(ctx, nodes, anchor)
  if (!node) {
    const defaults = await resolveDefaults()
    const args = storyboardAnchorToCreateNodesArgs(ctx.plan, anchor, {
      ...defaults,
      creationDocumentId: ctx.documentId,
      storyboardDesignId: ctx.designId,
      materializationOperationId: `storyboard:${ctx.designId}`,
    })
    if (!args) return 'nothing-to-run' // 文本锚不生成图（按钮态就不该出现）
    const draftNode = draftNodeFromPlanNode(args.nodes[0])
    return confirmAndRunNode(draftNode.id, {
      ...confirmationGuards(ctx),
      deferredMaterialization: {
        draftNode,
        price: priceCandidateOf(draftNode, draftGraphOf(args, [draftNode])),
        materialize: async () => {
          const clientIdToNodeId = await applyCreate(args, ctx.gesture, ctx.assertCurrent)
          const nodeId = clientIdToNodeId[anchor.id]
          if (!nodeId) throw new Error('materialize failed: anchor node missing')
          return nodeId
        },
      },
    })
  }
  await ctx.assertCurrent?.()
  await syncAnchorNodeWithCard(ctx, anchor, node)
  await ctx.assertCurrent?.()
  return confirmAndRunNode(node.id, confirmationGuards(ctx))
}

/** 锚卡「重生成」：写回描述编辑 + 原地重出（引用它的镜之后经「参考已变」提示重跑，绝不自动跑）。 */
export async function regenerateAnchorCard(ctx: RowActionContext, anchor: PlanAnchor, node: GenerationCanvasNode): Promise<GenerationRunOutcome> {
  await ctx.assertCurrent?.()
  await syncAnchorNodeWithCard(ctx, anchor, node)
  await ctx.assertCurrent?.()
  // 结局要往回送：Agent 的 `generate` 对文稿方案就是经这条链问的用户（见 `generationRunOutcome.ts`）。
  return regenerateNodeInPlace(node.id, confirmationGuards(ctx))
}

/**
 * 锚卡编辑写回节点（描述 / 静动特征 / **模型与参数**改了再生成，出的是改后的卡）。
 *
 * 模型与参数（审计 A2）：参考卡底栏显示的那份 meta 由 `storyboardComposerMeta` 算出（落画布同一个构造器），
 * 写回节点也只用它——界面上选的模型 / 比例 / 清晰度就是重生成时发出去的。以前这里只同步提示词与特征，
 * 改了模型再点重试，节点仍用旧模型（「界面说的 ≠ 发出的」）。没选模型（默认模型）就不动节点的模型。
 * 模型索引取真实目录（`liveModelEntryIndex`，与镜头写回同一口）：现拼的单条索引认不出只靠目录元数据定档案的模型，
 * 那时写回是空的、节点照旧用旧模型（2026-10-06 真 App 审计走查实测）。
 */
async function syncAnchorNodeWithCard(ctx: RowActionContext, anchor: PlanAnchor, node: GenerationCanvasNode): Promise<void> {
  const entries = await liveModelEntryIndex()
  if (ctx.gesture?.canWrite && !ctx.gesture.canWrite()) throw new Error('Canvas changed before storyboard anchor update')
  await ctx.assertCurrent?.()
  const current = useGenerationCanvasStore.getState().nodes.find((candidate) => candidate.id === node.id) ?? node
  const prompt = buildAnchorSheetPrompt(anchor)
  const meta: Record<string, unknown> = { ...(current.meta || {}), ...storyboardComposerMeta(anchor, entries) }
  const staticFeatures = (anchor.staticFeatures || '').trim()
  const dynamicFeatures = (anchor.dynamicFeatures || '').trim()
  if (staticFeatures) meta[ANCHOR_META_KEYS.staticFeatures] = staticFeatures
  if (dynamicFeatures) meta[ANCHOR_META_KEYS.dynamicFeatures] = dynamicFeatures
  const patch: { prompt?: string; title?: string; meta: Record<string, unknown> } = { meta }
  if ((current.prompt || '') !== prompt) patch.prompt = prompt
  if (anchor.name.trim() && current.title !== anchor.name.trim()) patch.title = anchor.name.trim()
  const write = () => useGenerationCanvasStore.getState().updateNode(node.id, patch, { origin: 'storyboard-projection' })
  if (ctx.gesture) withCanvasGestureContext(ctx.gesture, write)
  else write()
}

// ── 批量（footer 主按钮）──

type StoryboardBatchSelection = {
  skipped?: number
  rows: StoryboardRowRuntime[]
  anchors: PlanAnchor[]
}

function storyboardBatchRows(ctx: RowActionContext, rows: readonly StoryboardRowRuntime[], occupied = new Set<string>()): { planRows: PlanRow[]; selection: StoryboardBatchSelection } {
  const anchorCards = deriveAnchorCardRuntimes({ plan: ctx.plan, designId: ctx.designId, nodes: canvasState().nodes })
  const neededAnchorIds = new Set(rows.flatMap((row) => row.shot.anchorIds))
  // 哪几张参考卡先跑一波：共用主人的 anchor-wave 意图（已出图 / 生成中 / 被别处占着 / 可找回的都不进——可找回的已经付过钱）。
  const candidates = anchorCards.filter((card) => card.visual && neededAnchorIds.has(card.anchor.id))
  const picked = new Set(classifyGenerationScope('anchor-wave', candidates.map((card) => storyboardAnchorScopeItem(card.anchor.id, card.node, { occupied })))
    .filter((row) => row.state === 'checked').map((row) => row.id))
  const anchors = candidates.filter((card) => picked.has(card.anchor.id)).map((card) => card.anchor)
  const anchorRows: PlanRow[] = anchors.map((anchor) => ({
    id: `anchor:${anchor.id}`,
    label: anchor.name.trim() || anchor.id,
    checked: true,
    group: i18n.t('storyboardEditor.batch.groupAnchors', { count: anchors.length }),
    aside: anchor.kind,
  }))
  const shotRows: PlanRow[] = rows.map((row) => ({
    id: `shot:${stableShotId(row.shot)}`,
    label: i18n.t('storyboardEditor.batch.shotLabel', { index: row.shot.index, text: row.shot.prompt.trim() || row.shot.shotKind }),
    checked: true,
    group: i18n.t('storyboardEditor.batch.groupShots', { count: rows.length }),
    aside: row.shot.modelKey || i18n.t('storyboardEditor.aspectScope.modelDefault'),
  }))
  return { planRows: [...anchorRows, ...shotRows], selection: { rows: [...rows], anchors } }
}

/**
 * 整批卡上每一行要问的价：参考卡问那张卡（没建的按草稿），镜头问随后真发的首帧 + 镜头（`shotRowDrafts`，和单行「生成」同一份）。
 * 问价只走发送键那一个入口（`priceCandidateOf`），这里只负责说清「发的是哪几个、接在哪张图上」。
 */
async function storyboardBatchPrice(ctx: RowActionContext, selection: StoryboardBatchSelection): Promise<PriceCandidate[]> {
  const entries = lazyModelEntryIndex()
  const anchorPrice = await Promise.all(selection.anchors.map(async (anchor): Promise<PriceCandidate> => {
    const rowId = `anchor:${anchor.id}`
    const existing = anchorNodeFor(ctx, canvasState().nodes, anchor)
    if (existing) return priceCandidateOf(existing, canvasState(), { rowId })
    try {
      const args = storyboardAnchorToCreateNodesArgs(ctx.plan, anchor, { ...(await resolveDefaults()), creationDocumentId: ctx.documentId, storyboardDesignId: ctx.designId, materializationOperationId: `storyboard:${ctx.designId}` })
      const draft = args ? draftNodeFromPlanNode(args.nodes[0]) : null
      return args && draft ? priceCandidateOf(draft, draftGraphOf(args, [draft]), { rowId }) : { rowId, request: null }
    } catch {
      return { rowId, request: null }
    }
  }))
  const shotPrice = await Promise.all(selection.rows.map(async (row): Promise<PriceCandidate[]> => {
    const rowId = `shot:${stableShotId(row.shot)}`
    try {
      // 不过写画布前的守卫（还没确认、不写）：只造这一镜随后要落的那份 args。
      const prepared = await shotRowArgs(ctx, row.shot, row.mode)
      return await shotRowPrice(ctx, row.shot, prepared, shotRowDrafts(row.shot, prepared), entries, rowId)
    } catch {
      return [{ rowId, request: null }]
    }
  }))
  return [...anchorPrice, ...shotPrice.flat()]
}

async function confirmStoryboardBatch(ctx: RowActionContext, rows: readonly StoryboardRowRuntime[]): Promise<StoryboardBatchSelection | null> {
  const projectId = withProjectAction(project => project.binding.projectId)
  const occupied = new Set(projectId ? (await canvasOpenRuns({ projectId })).map(entry => entry.nodeId) : [])
  let skipped = 0
  if (projectId && occupied.size) {
    const needed = new Set(rows.flatMap(row => row.shot.anchorIds))
    const targets = new Set([...rows.flatMap(row => [row.exec.node?.id, row.exec.keyframeNode?.id]), ...ctx.plan.anchors.filter(anchor => needed.has(anchor.id)).map(anchor => anchorNodeFor(ctx, canvasState().nodes, anchor)?.id)])
    skipped = [...occupied].filter(id => targets.has(id)).length
  }
  // 出卡前按主进程此刻占着的再问一次主人：首帧或镜头任一个不能勾（在生成 / 被占 / 可找回 / 定了妆），整镜不上卡。
  rows = rows.filter(row => [row.exec.node, row.exec.keyframeNode].every(node => !node || hasSelectableCanvasScope('shot-row', [node.id], [node], { occupied })))
  const { planRows, selection } = storyboardBatchRows(ctx, rows, occupied)
  if (planRows.length === 0) return { rows: [], anchors: [], skipped }
  const checked = new Set(planRows.filter(planRowTicked).map((row) => row.id))
  const ok = await confirmStoryboardPlanBatch({
    title: i18n.t('storyboardEditor.batch.title', { count: planRows.length }),
    confirmLabel: i18n.t('storyboardEditor.batch.confirm', { count: planRows.length }),
    cancelLabel: i18n.t('storyboardEditor.batch.cancel'),
    planRows,
    onPlanToggle: (row, isChecked) => {
      if (!row.id) return
      if (isChecked) checked.add(row.id)
      else checked.delete(row.id)
    },
    price: await storyboardBatchPrice(ctx, selection),
  })
  if (!ok) return null
  return {
    skipped,
    rows: selection.rows.filter((row) => checked.has(`shot:${stableShotId(row.shot)}`)),
    anchors: selection.anchors.filter((anchor) => checked.has(`anchor:${anchor.id}`)),
  }
}

async function materializeAnchorCard(ctx: RowActionContext, anchor: PlanAnchor): Promise<string | null> {
  const existing = anchorNodeFor(ctx, canvasState().nodes, anchor)
  if (existing) return existing.id
  const defaults = await resolveDefaults()
  const args = storyboardAnchorToCreateNodesArgs(ctx.plan, anchor, {
    ...defaults,
    creationDocumentId: ctx.documentId,
    storyboardDesignId: ctx.designId,
    materializationOperationId: `storyboard:${ctx.designId}`,
  })
  if (!args) return null
  const clientIdToNodeId = await applyCreate(args, ctx.gesture, ctx.assertCurrent)
  return clientIdToNodeId[anchor.id] ?? null
}

type StoryboardShotRuns = readonly ({ id: string; runId: string | undefined } | null)[]

/** Confirmation owns existing runs only; another action taking either node owns the whole shot. */
function storyboardNodeRunUnclaimed(node: GenerationCanvasNode | null | undefined, before: StoryboardShotRuns[number] | undefined): boolean {
  if (before === undefined) return false
  if (!node) return !before
  // 卡开着时开始生成 / 变可找回 / 被定了妆的，确认后不发——由共用主人按此刻的事实再判一次（shot-row 意图：灰行 = 不归这次确认）。
  if (!hasSelectableCanvasScope('shot-row', [node.id], [node])) return false
  if (!before || node.id !== before.id) return !node.runs?.length
  return node.runs?.[0]?.id === before.runId
}

function storyboardBatchShotUnclaimed(ctx: RowActionContext, shot: PlanShot, approved: StoryboardShotRuns | undefined): boolean {
  if (!approved) return false
  const bound = existingRowBindings(ctx, shot)
  return storyboardNodeRunUnclaimed(bound.shotNode, approved[0])
    && (!(shot.shotKind !== 'image' && shot.keyframe?.enabled) || storyboardNodeRunUnclaimed(bound.keyframeNode, approved[1]))
}

/**
 * 「生成未生成的 N 镜」：把就绪行（含失败重试）一次 materialize，再交给既有批量通路
 * confirmAndRunPlan（一次花钱确认 + 依赖波次「首帧先、镜头后」+ 失败汇总/重试）。
 * 等待/缺料/待锁定/已锁/生成中的行由 deriveStoryboardBatch 提前排除，footer 写明原因。
 */
export async function runStoryboardBatch(
  ctx: RowActionContext,
  rows: readonly StoryboardRowRuntime[],
  landing?: { groupTitle: string; placementOnly?: boolean },
  /** 卡上点了确认、出价开好的那一刻（见 `confirmAndRunPlan` 的同名项）。Agent 的 `generate` 据此当场交回，不等整批跑完。 */
  onConsented?: (runIds: string[]) => void,
): Promise<GenerationRunOutcome> {
  if (rows.length === 0 && !landing?.placementOnly) return 'nothing-to-run'
  if (landing?.placementOnly && rows.every(row => {
    const bound = existingRowBindings(ctx, row.shot)
    return bound.shotNode && (!(row.shot.shotKind !== 'image' && row.shot.keyframe?.enabled) || bound.keyframeNode)
  }) && ctx.plan.anchors.every(anchor => !isVisualAnchor(anchor) || anchorCarriesOwnMaterial(anchor) || anchorNodeFor(ctx, canvasState().nodes, anchor))) return 'nothing-to-run'
  const projectId = withProjectAction(project => project.binding.projectId)
  const existingNodeIds = new Set(canvasState().nodes.map(node => node.id))
  if (landing) {
    const generation = getUndoJournalGeneration()
    pushUndoSnapshot()
    const canWrite = ctx.gesture?.canWrite
    // 落地事务换一个手势，但**来源照旧**：谁发起的这一批不因为包了一层事务就变成「用户」（付费确认按它判）。
    const source = ctx.gesture ? ctx.gesture.source : ctx.initiator === 'agent' ? 'agent' as const : 'user' as const
    const { documentId, designId, plan, assertCurrent, assertAuthorCurrent, actionGuard } = ctx
    const gesture = { source, txnId: `storyboard-batch-shot-ownership-v2-${crypto.randomUUID()}`, suppressUndoBarriers: true, canWrite: () => getUndoJournalGeneration() === generation && (canWrite?.() ?? true) }
    ctx = assertCurrent
      ? { documentId, designId, plan, assertCurrent, assertAuthorCurrent, actionGuard, gesture }
      : { documentId, designId, plan, gesture }
  }
  // Placement includes the original reference pool, including unused visual anchors.
  if (landing?.placementOnly) {
    for (const anchor of ctx.plan.anchors) {
      if (!isVisualAnchor(anchor) || anchorCarriesOwnMaterial(anchor) || anchorNodeFor(ctx, canvasState().nodes, anchor)) continue
      const defaults = await resolveDefaults()
      if (ctx.gesture?.canWrite && !ctx.gesture.canWrite()) throw new Error('Canvas changed before storyboard anchor placement')
      const args = storyboardAnchorToCreateNodesArgs(ctx.plan, anchor, { ...defaults, creationDocumentId: ctx.documentId, storyboardDesignId: ctx.designId, materializationOperationId: `storyboard:${ctx.designId}` })
      if (args) await applyCreate(args, ctx.gesture, ctx.assertCurrent)
    }
  }
  const confirmedAnchorRuns = new Map(ctx.plan.anchors.map(anchor => {
    const node = anchorNodeFor(ctx, canvasState().nodes, anchor)
    return [anchor.id, node ? { id: node.id, runId: node.runs?.[0]?.id } : null] as const
  }))
  const confirmedShotRuns = new Map(rows.map(row => {
    const bound = existingRowBindings(ctx, row.shot)
    return [stableShotId(row.shot), [bound.shotNode, bound.keyframeNode].map(node => node ? { id: node.id, runId: node.runs?.[0]?.id } : null)] as const
  }))
  const confirmed = landing?.placementOnly
    ? { rows: [...rows], anchors: [] as PlanAnchor[] }
    : await confirmStoryboardBatch(ctx, rows)
  if (!confirmed) return 'declined'
  if (!landing?.placementOnly && confirmed.rows.length === 0 && confirmed.anchors.length === 0) {
    if (confirmed.skipped && projectId) reportOpenRunSkips(projectId, confirmed.skipped)
    return 'nothing-to-run'
  }


  // Reference cards are a separate wave. A failed card stops here; shot nodes are not even materialized,
  // so a missing reference can never be silently dispatched as a shot without it.
  if (!landing?.placementOnly && confirmed.anchors.length > 0) {
    const anchorRunIds: string[] = []
    for (const anchor of confirmed.anchors) {
      const nodeId = await materializeAnchorCard(ctx, anchor)
      if (nodeId) anchorRunIds.push(nodeId)
    }
    if (anchorRunIds.length > 0) {
      const anchorOutcome = await confirmAndRunPlan(
        planCanvasGenerationScope('anchor-wave', anchorRunIds, canvasState()),
        { ...confirmationGuards(ctx), skipSpendConfirmation: true, filterBeforeEnqueue: ids => {
          const available = new Set(confirmed.anchors.filter(anchor => storyboardNodeRunUnclaimed(anchorNodeFor(ctx, canvasState().nodes, anchor), confirmedAnchorRuns.get(anchor.id)))
            .map(anchor => anchorNodeFor(ctx, canvasState().nodes, anchor)?.id))
          return ids.filter(id => available.has(id))
        } },
      )
      if (anchorOutcome === 'unavailable' || anchorOutcome === 'declined') return anchorOutcome
      const afterAnchors = useGenerationCanvasStore.getState().nodes
      if (anchorRunIds.some((id) => !hasUsableResult(afterAnchors.find((node) => node.id === id)))) return 'started'
    }
  }
  if (confirmed.skipped && projectId) reportOpenRunSkips(projectId, confirmed.skipped)
  if (!landing?.placementOnly) {
    const needed = new Set(confirmed.rows.flatMap(row => row.shot.anchorIds))
    if (ctx.plan.anchors.some(anchor => needed.has(anchor.id) && isVisualAnchor(anchor) && !anchorCarriesOwnMaterial(anchor)
      && !hasUsableResult(anchorNodeFor(ctx, canvasState().nodes, anchor)))) return 'started'
  }
  if (!landing?.placementOnly) ctx.plan = ctx.actionGuard
    ? await ctx.actionGuard.refreshReferences()
    : autoReferenceFromCanvas(ctx.plan, ctx.designId, canvasState().nodes, useGenerationQueueStore.getState().entries)
  const [imageModelOptions, videoModelOptions] = await Promise.all([preloadModelOptions('image', 'any-published'), preloadModelOptions('video', 'any-published')])
  const selectedIds = new Set(confirmed.rows.map(row => stableShotId(row.shot)))
  const currentRows = deriveStoryboardRowRuntimes({ plan: ctx.plan, designId: ctx.designId, nodes: canvasState().nodes, imageModelOptions, videoModelOptions })
    .filter(row => selectedIds.has(stableShotId(row.shot)))
  const stillOwned = (row: StoryboardRowRuntime) =>
    storyboardBatchShotUnclaimed(ctx, row.shot, confirmedShotRuns.get(stableShotId(row.shot)))
  const stillOwnedRows = () => currentRows.filter(stillOwned)
  const runIds: string[] = []
  for (const row of currentRows) {
    if (ctx.gesture?.canWrite && !ctx.gesture.canWrite()) throw new Error('Canvas changed before storyboard batch')
    // A concurrent row click may now own this shot. Deleted nodes still need rebuilding.
    if (existingRowBindings(ctx, row.shot).shotNode && !stillOwned(row)) continue
    const { shotNodeId, keyframeNodeId } = await materializeShotRow(ctx, row.shot, row.mode, landing?.placementOnly)
    const { nodes } = canvasState()
    const keyframeNode = keyframeNodeId ? nodes.find((node) => node.id === keyframeNodeId) ?? null : null
    if (keyframeNode && !hasUsableResult(keyframeNode)) runIds.push(keyframeNode.id)
    runIds.push(shotNodeId)
  }
  if (landing && ctx.gesture) {
    withCanvasGestureContext(ctx.gesture, () => {
      const store = useGenerationCanvasStore.getState()
      if (ctx.gesture?.canWrite && !ctx.gesture.canWrite()) throw new Error('Canvas changed before storyboard grouping')
      const createdIds = store.nodes.filter(node => !existingNodeIds.has(node.id) && node.meta?.storyboardDesignId === ctx.designId).map(node => node.id)
      if (createdIds.length) store.createGroup('shots', landing.groupTitle, { nodeIds: createdIds })
    })
  }
  if (ctx.gesture?.canWrite && !ctx.gesture.canWrite()) throw new Error('Canvas changed before storyboard confirmation')
  // 只摆位不生成：一张卡都没弹过。
  if (landing?.placementOnly) return 'nothing-to-run'
  await ctx.assertCurrent?.()
  const spendChanged = ctx.actionGuard?.hasSpendChanges(stillOwnedRows().map(row => stableShotId(row.shot)))
  const { nodes, edges } = canvasState()
  const filterBeforeEnqueue = (ids: string[]) => {
    const unclaimedIds = new Set(stillOwnedRows()
      .flatMap(row => { const bound = existingRowBindings(ctx, row.shot); return [bound.shotNode?.id, bound.keyframeNode?.id] }))
    return ids.filter(id => unclaimedIds.has(id))
  }

  // 结局要往回送：Agent 的 `generate` 对文稿方案就是经这条链问的用户（见 `generationRunOutcome.ts`）。
  // 第一张卡上人已经勾过这几行（已出图的也可能被他勾上重跑）：按人勾的算（shot-row 意图：有结果的也进），不再按「默认进不进批」筛一遍。
  const plan = planCanvasGenerationScope('shot-row', runIds, { nodes, edges })
  return confirmAndRunPlan(plan, { ...confirmationGuards(ctx), filterBeforeEnqueue, skipSpendConfirmation: !spendChanged,
    ...(spendChanged ? { itemized: { rows: groupGenerateRows(plan) } } : {}), ...(onConsented ? { onConsented } : {}) })
}
