import { autoReferenceFromCanvas, autoReferencedMode } from './storyboardAutoReference'
import { useGenerationQueueStore } from '../../../generationCanvas/runner/generationQueueStore'
import { assertKeyframeReferenceBindings } from '../shotRow/shotReferenceSlots'
import { keyframeNodeModel, resolveKeyframeModel } from '../shotRow/shotRowModel'
import type { StoryboardRowRuntime } from './storyboardRowStatus'
import { projectShotNode } from './storyboardProjection'
import { findAnchorNode, findShotKeyframeNode, findShotNode } from './storyboardNodeBinding'
import { ignoredShotAnchors, type IgnoredAnchor } from '../../../generationCanvas/agent/storyboardAnchorPolicy'
import type { GenerationCanvasNode } from '../../../generationCanvas/model/generationCanvasTypes'
import type { ArchetypeMode } from '../../../../../electron/shared/modelArchetypes/types'
import {
  stableShotId,
  storyboardAnchorToCreateNodesArgs,
  storyboardShotToCreateNodesArgs,
  type PlanAnchor,
  type PlanCreateNodesArgs,
  type PlanCreatedNode,
  type PlanShot,
  type StoryboardPlan,
  type StoryboardShotRowArgsOptions,
} from '../../../generationCanvas/agent/storyboardPlan'
import {
  listAvailableModelsForAgent,
  resolveStoryboardImageDefault,
  resolveStoryboardVideoDefault,
} from '../../../generationCanvas/agent/availableModels'
import { useGenerationCanvasStore } from '../../../generationCanvas/store/generationCanvasStore'
import { hasUsableResult } from '../../../generationCanvas/runner/generationScopeFacts'
import { priceCandidateOf, type PriceCandidate } from '../../../generationCanvas/spend/useNodePricePreview'
import type { ComposerGraph } from '../../../generationCanvas/nodes/composerGraphSnapshot'
import { buildModelEntryIndex } from '../../../generationCanvas/agent/plannedNodeMeta'
import type { AgentModelEntry } from '../../../../../electron/shared/agentCapabilities/availableModels'
import { getVendorPreference } from '../../../api/vendorPreferenceApi'

/**
 * 分镜一行**随后要落 / 要发的那份**（只读画布、不写、不过守卫）：默认模型、已建节点、要落的 args、要发的草稿和它们接在哪张图上，
 * 以及这几笔的问价单。写画布与生成在 `storyboardRowActions`，那边落地、单行「生成」、整批卡问价都从这里取同一份。
 */
export type StoryboardRowDraftContext = { documentId: string; designId: string; plan: StoryboardPlan }

export function anchorNodeFor(ctx: StoryboardRowDraftContext, nodes: GenerationCanvasNode[], anchor: PlanAnchor) {
  return findAnchorNode(nodes, ctx.designId, anchor)
}

export async function resolveDefaults(): Promise<Pick<StoryboardShotRowArgsOptions,
  'defaultImageModelKey' | 'defaultImageModelVendor' | 'defaultImageModeId' | 'defaultImageRefModeId' | 'defaultVideoModelKey' | 'defaultVideoModelVendor' | 'defaultVideoModeId'>> {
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

export function canvasState(): { nodes: GenerationCanvasNode[]; edges: ReturnType<typeof useGenerationCanvasStore.getState>['edges'] } {
  const state = useGenerationCanvasStore.getState()
  return { nodes: state.nodes, edges: state.edges }
}

/** 该行已建过的节点（重复 materialize 时复用不重建）。 */
export function existingRowBindings(ctx: StoryboardRowDraftContext, _shot: PlanShot): {
  shotNode: GenerationCanvasNode | null
  keyframeNode: GenerationCanvasNode | null
} {
  const { nodes } = canvasState()
  return {
    shotNode: findShotNode(nodes, ctx.designId, _shot),
    keyframeNode: findShotKeyframeNode(nodes, ctx.designId, _shot),
  }
}

export function draftNodeFromPlanNode(node: PlanCreatedNode): GenerationCanvasNode {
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
export function draftGraphOf(args: PlanCreateNodesArgs, drafts: readonly GenerationCanvasNode[]): ComposerGraph {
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

export type PreparedShotRow = {
  args: PlanCreateNodesArgs
  shot: PlanShot
  existing: ReturnType<typeof existingRowBindings>
  ignoredAnchors: IgnoredAnchor[]
  keyframeEnabled: boolean
  mode: ArchetypeMode | null
}

/** 一镜随后要落的那份 args（只读画布、不写、不过守卫）：落地前的守卫在 `prepareShotRow`，整批卡问价只用这一份。 */
export async function shotRowArgs(ctx: StoryboardRowDraftContext, shot: PlanShot, mode: ArchetypeMode | null): Promise<PreparedShotRow> {
  const existing = existingRowBindings(ctx, shot)
  const keyframeEnabled = shot.shotKind !== 'image' && shot.keyframe?.enabled === true
  const defaults = await resolveDefaults()
  if (keyframeEnabled) {
    const normalized = autoReferenceFromCanvas({ ...ctx.plan, shots: [shot] }, ctx.designId, canvasState().nodes, useGenerationQueueStore.getState().entries, {
      modelKey: defaults.defaultImageModelKey, modelVendor: defaults.defaultImageModelVendor, modeId: defaults.defaultImageModeId,
    }).shots[0]
    if (normalized.modeId !== shot.modeId) mode = autoReferencedMode(normalized)
    shot = normalized
  }
  const ignoredAnchors = ignoredShotAnchors(ctx.plan, shot, mode)
  if (keyframeEnabled && !hasUsableResult(existing.keyframeNode)) assertKeyframeReferenceBindings(resolveKeyframeModel(shot, existing.keyframeNode ? keyframeNodeModel(existing.keyframeNode) : { modelKey: defaults.defaultImageModelKey, modelVendor: defaults.defaultImageModelVendor, modeId: defaults.defaultImageModeId }).mode, shot.keyframe?.referenceBindings)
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
  return { args, shot, existing, ignoredAnchors, keyframeEnabled, mode }
}

/**
 * 跑之前写回节点用的模型索引：**真实目录** + 用户的供应商顺序（镜头行与参考卡同一口）。
 * 只记了模型名的旧镜头落哪家 = 模型框回显的那家：同一个判定口 + 同一份用户供应商顺序。
 */
export async function liveModelEntryIndex(): Promise<ReadonlyMap<string, AgentModelEntry>> {
  return buildModelEntryIndex(await listAvailableModelsForAgent(), (await getVendorPreference()).orderedVendorKeys)
}

/**
 * 一镜这次要发的那几个（首帧 + 镜头）：还没建的按草稿（id = clientId），建过的照原样，首帧已出好就不再发；
 * 连同它们接在画布上的那张图。单行「生成」的确认规划和整批卡问价同一份。
 */
export function shotRowDrafts(prepared: PreparedShotRow): GenerationCanvasNode[] {
  const shotId = stableShotId(prepared.shot)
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
export async function shotRowPrice(
  ctx: StoryboardRowDraftContext,
  prepared: PreparedShotRow,
  drafts: readonly GenerationCanvasNode[],
  entries: () => Promise<ReadonlyMap<string, AgentModelEntry>>,
  rowId?: string,
): Promise<PriceCandidate[]> {
  const { shot } = prepared
  const { shotNode, keyframeNode } = prepared.existing
  try {
    const projected = await Promise.all(drafts.map(async (node) => {
      if (node.id === shotNode?.id) return { ...node, ...projectShotNode(ctx.plan, shot, node, 'shot', await entries(), prepared.mode) }
      if (node.id === keyframeNode?.id) return { ...node, ...projectShotNode(ctx.plan, shot, node, 'keyframe', await entries(), resolveKeyframeModel(shot, keyframeNodeModel(node)).mode) }
      return node
    }))
    const graph = draftGraphOf(prepared.args, projected)
    return projected.map((node) => priceCandidateOf(node, graph, rowId ? { rowId } : {}))
  } catch {
    return drafts.map((node) => ({ rowId: rowId ?? node.id, request: null }))
  }
}

/** 模型索引只在真要写回建过的节点时读一次（整批共用一份）。 */
export function lazyModelEntryIndex(): () => Promise<ReadonlyMap<string, AgentModelEntry>> {
  let index: Promise<ReadonlyMap<string, AgentModelEntry>> | null = null
  return () => (index ??= liveModelEntryIndex())
}

/**
 * 整批卡上每一行要问的价：参考卡问那张卡（没建的按草稿），镜头问随后真发的首帧 + 镜头（`shotRowDrafts`，和单行「生成」同一份）。
 * 问价只走发送键那一个入口（`priceCandidateOf`），这里只负责说清「发的是哪几个、接在哪张图上」。
 */
export async function storyboardBatchPrice(ctx: StoryboardRowDraftContext, selection: { anchors: readonly PlanAnchor[]; rows: readonly Pick<StoryboardRowRuntime, 'shot' | 'mode'>[] }): Promise<PriceCandidate[]> {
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
      return await shotRowPrice(ctx, prepared, shotRowDrafts(prepared), entries, rowId)
    } catch {
      return [{ rowId, request: null }]
    }
  }))
  return [...anchorPrice, ...shotPrice.flat()]
}
