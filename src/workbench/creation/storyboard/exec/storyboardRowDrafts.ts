import { defaultModelOf, hasReferenceBindings, shotDefaultModel, storyboardDefaultLandingOptions } from '../../../generationCanvas/agent/storyboardModelDefaults'
import { deriveStoryboardRowRuntimes, type AnchorCardRuntime, type StoryboardRowRuntime } from './storyboardRowStatus'
import { autoReferenceFromCanvas, referenceWaveFromCanvas, autoReferencedMode, upgradeShotReferenceUrls, type StoryboardModelDefaults } from './storyboardAutoReference'
import { draftParameterIssue, projectAnchorNode, projectFrameForGeneration, projectShotNode, rawShotParameters, resolveShotParameterMode, shotParameterIssue } from './storyboardProjection'
import { findAnchorNode, findShotFrameNode, findShotKeyframeNode, findShotNode, storedAnchorImage } from './storyboardNodeBinding'
import { frameImagePlanFromSource, hasOpeningGeneratedFrame, openingGeneratedFrame, shotFrameById } from '../../../../../electron/shared/storyboard/shotFrames'
import { resolveShotFramesForModel } from '../../../../../electron/shared/storyboard/shotFrameResolver'
import { assertKeyframeReferenceBindings } from '../shotRow/shotReferenceSlots'
import { resolveFrameModel } from '../shotRow/shotRowModel'
import { loadStoryboardDefaultModels } from '../shotRow/useStoryboardDefaultModel'
import { ignoredShotAnchors, type IgnoredAnchor } from '../../../generationCanvas/agent/storyboardAnchorPolicy'
import type { GenerationCanvasNode } from '../../../generationCanvas/model/generationCanvasTypes'
import type { ArchetypeMode } from '../../../../../electron/shared/modelArchetypes/types'
import {
  shotFrameClientId,
  stableShotId,
  storyboardAnchorToCreateNodesArgs,
  storyboardShotFrameToCreateNodesArgs,
  storyboardShotToCreateNodesArgs,
  type PlanAnchor,
  type PlanCreateNodesArgs,
  type PlanCreatedNode,
  type PlanModelChoice,
  type PlanShot,
  type StoryboardPlan,
  type StoryboardPlanToArgsOptions,
} from '../../../generationCanvas/agent/storyboardPlan'
import {
  listAvailableModelsForAgent,
  resolveStoryboardImageDefault,
  resolveStoryboardVideoDefault,
} from '../../../generationCanvas/agent/availableModels'
import { validateReferenceEdge } from '../../../generationCanvas/agent/referenceEdgeCapability'
import { buildModelEntryIndex, plannedNodeMetaOf } from '../../../../../electron/shared/canvas/plannedNodeMeta'
import { completeNodeModelRecord, preloadNodeModelRecords } from '../../../generationCanvas/nodes/nodeModelRecord'
import { resolveCanvasReferenceConnection, resolvePlainEdgeMode } from '../../../generationCanvas/model/canvasReferenceConnection'
import { connectNodes } from '../../../generationCanvas/model/graphOps'
import { normalizeParameterEdges, readParameterReferenceSlots } from '../../../generationCanvas/model/parameterReferenceSlots'
import { isAspectInputEdgeMode } from '../../../generationCanvas/nodes/aspectRatio'
import type { ComposerGraph } from '../../../generationCanvas/nodes/composerGraphSnapshot'
import { useGenerationQueueStore } from '../../../generationCanvas/runner/generationQueueStore'
import { collectUngeneratedReferenceAncestors, hasUsableResult } from '../../../generationCanvas/runner/generationScopeFacts'
import { asAwaited, unsendableNow } from '../../../generationCanvas/runner/approvedCanvasRequest'
import { encodeMention, hasMentions, parsePromptSegments } from '../../../assets/promptMentions'
import { withAwaitedFilled } from '../../../../../electron/shared/canvas/approvedRequest'
import { shownWith, stillAsShown } from '../../../generationCanvas/spend/shownQuote'
import { priceCandidateOf, type PriceCandidate } from '../../../generationCanvas/spend/useNodePricePreview'
import { madeWithLine, nodeMadeWith } from '../../../generationCanvas/spend/nodeMadeWith'
import { connectedVideoAspectMeta } from '../../../generationCanvas/store/canvasConnectDerivations'
import { useGenerationCanvasStore } from '../../../generationCanvas/store/generationCanvasStore'
import { peekGenerationRecommendations } from '../../../../config/modelCatalogCache'
import { preloadModelOptions } from '../../../../config/useModelOptions'
import type { AgentModelEntry } from '../../../../../electron/shared/agentCapabilities/availableModels'
import { readVendorPreferenceOrder } from '../../../common/useVendorPreference'
import i18n from '../../../../i18n'
import { resolveFrameParams } from '../../../generationCanvas/agent/storyboardShotScope'
import { classifyGenerationError } from '../../../observability/classifyError'
import type { ProjectBinding } from '../../../../../electron/shared/projectBinding'

/**
 * 分镜一行**随后要落 / 要发的那份**（只读画布、不写、不过守卫）：默认模型、已建节点、要落的 args、要发的草稿和它们的问价单。
 * 写画布与生成在 `storyboardRowActions`；那边落地、单行「生成」、整批卡问价都从这里取同一份。
 *
 * 草稿不另拼一份请求：节点的 meta 和落画布同一个构造器（`plannedNodeMetaOf`），行编辑和写回画布同一个投影
 * （`projectShotNode` / `projectAnchorNode`）。档位 / 清晰度 / 画幅因此只有一种放法——放错了，两边一起错，走查当场看见；
 * 不会再有「卡上按 720p 横屏报、真发 480p 竖屏」。
 */
export type StoryboardRowDraftContext = { documentId: string; designId: string; plan: StoryboardPlan }

type ModelEntries = ReadonlyMap<string, AgentModelEntry>

/** 还没落（或还没写回）的一个节点，和它随后真要发的那份请求。没建过的 id = clientId。 */
export type RowDraft = Readonly<{ node: GenerationCanvasNode; graph: ComposerGraph; price: PriceCandidate; parameterIssue?: string }>

export function anchorNodeFor(ctx: StoryboardRowDraftContext, nodes: GenerationCanvasNode[], anchor: PlanAnchor) {
  return findAnchorNode(nodes, ctx.designId, anchor)
}

/**
 * 没选模型的镜头和首帧图真会用哪个。报价、带参考、落画布、真发都只问这里；和整方案落画布同一套解析
 * （图片偏好 GPT Image 2、视频偏好 Seedance；解析失败 = 空，不阻断）。
 */
export async function storyboardModelDefaults() {
  const [image, video] = await Promise.all([resolveStoryboardImageDefault(), resolveStoryboardVideoDefault(), readVendorPreferenceOrder()])
  const modelEntries = peekGenerationRecommendations() ? await liveModelEntryIndex() : undefined
  const landing = { ...storyboardDefaultLandingOptions(image, video), ...(modelEntries ? { modelEntries } : {}) }
  return { image, video, landing } satisfies StoryboardModelDefaults
}

/** 默认模型 + 这份方案的身份标记。 */
function landingOptions(ctx: StoryboardRowDraftContext, { landing }: Awaited<ReturnType<typeof storyboardModelDefaults>>): StoryboardPlanToArgsOptions {
  return {
    ...landing,
    creationDocumentId: ctx.documentId,
    storyboardDesignId: ctx.designId,
    materializationOperationId: `storyboard:${ctx.designId}`,
  }
}

/** Every generated image uses its own image task, independent of the main shot's task. */
export function storyboardFrameDefault(shot: PlanShot, frameId: string, landing: StoryboardPlanToArgsOptions): PlanModelChoice {
  const frame = shotFrameById(shot, frameId)
  if (frame?.source.kind !== 'generate') return {}
  return defaultModelOf(landing, 'image', hasReferenceBindings(frame.source), frame.source.params)
}

export function canvasState(): ComposerGraph {
  const { nodes, edges } = useGenerationCanvasStore.getState()
  return { nodes, edges }
}

/** 该行已建过的节点（重复 materialize 时复用不重建）。被排除的画面节点不归这次视频生成。 */
export function existingRowBindings(ctx: StoryboardRowDraftContext, shot: PlanShot): {
  shotNode: GenerationCanvasNode | null
  keyframeNode: GenerationCanvasNode | null
  frameNodes: Record<string, GenerationCanvasNode>
} {
  const { nodes } = canvasState()
  const frameNodes: Record<string, GenerationCanvasNode> = {}
  if (shot.shotKind !== 'image') {
    for (const frame of shot.frames ?? []) {
      if (frame.source.kind !== 'generate') continue
      const found = findShotFrameNode(nodes, ctx.designId, shot, frame.id)
      if (found) frameNodes[frame.id] = found
    }
  }
  return {
    shotNode: findShotNode(nodes, ctx.designId, shot),
    keyframeNode: hasKeyframe(shot) ? findShotKeyframeNode(nodes, ctx.designId, shot) : null,
    frameNodes,
  }
}

export function includedGeneratedFrameIds(shot: PlanShot, mode?: ArchetypeMode | null): string[] {
  return resolveShotFramesForModel(shot, { mode }).items
    .filter((item) => item.included && item.frame.source.kind === 'generate')
    .map((item) => item.frame.id)
}

/** 放置按钮看当前行；执行前用活画布复核。与 buildShotRowNodes 一致，素材和本次排除的画面不建卡。 */
export function isStoryboardRowPlaced(
  { shot, mode, exec }: StoryboardRowRuntime,
  bound?: ReturnType<typeof existingRowBindings>,
): boolean {
  if (!(bound ? bound.shotNode : exec.node)) return false
  return includedGeneratedFrameIds(shot, mode).every(id => bound ? bound.frameNodes[id] : exec.frameStates?.[id]?.nodeId)
}

/** 整组落位后才可以直接跳转，避免只放了部分画面就显示「查看画布」。 */
export function isStoryboardPlaced(rows: readonly StoryboardRowRuntime[], cards: readonly AnchorCardRuntime[]): boolean {
  return rows.length > 0 && rows.every(row => isStoryboardRowPlaced(row)) &&
    cards.every(({ anchor, node }) => anchor.carrier === 'text' || anchor.referenceUrl || anchor.referenceSourceNodeId || node)
}

/** 这一批落在画布上的全部卡：镜头、首帧、各张画面、角色和场景。 */
export function storyboardBatchCards(rows: readonly StoryboardRowRuntime[], cards: readonly AnchorCardRuntime[]): string[] {
  const ids = [
    ...rows.flatMap(({ exec }) => [exec.node?.id, exec.keyframeNode?.id, ...Object.values(exec.frameStates ?? {}).map((frame) => frame.nodeId)]),
    ...cards.map((card) => card.node?.id),
  ]
  return [...new Set(ids.filter((id): id is string => Boolean(id)))]
}

function hasKeyframe(shot: PlanShot): boolean {
  return hasOpeningGeneratedFrame(shot)
}

/**
 * 首帧关掉、或换到收更少画面的模型后，画布上仍从被排除画面连进这一镜的线：图留着，线不算数。
 * 不断开的话，那张没出图时这一镜一直等它、出了图又会带着它发出去。报价和写回画布都按这一份断。
 */
export function switchedOffKeyframeEdges(
  ctx: StoryboardRowDraftContext,
  shot: PlanShot,
  graph: ComposerGraph,
  mode?: ArchetypeMode | null,
): string[] {
  const target = findShotNode(graph.nodes, ctx.designId, shot)
  if (!target) return []
  const includedGeneratedIds = new Set(includedGeneratedFrameIds(shot, mode))
  const shotId = stableShotId(shot)
  const excludedSourceIds = new Set<string>()
  for (const node of graph.nodes) {
    const meta = node.meta as Record<string, unknown> | undefined
    if (!meta || meta.storyboardDesignId !== ctx.designId || meta.shotId !== shotId) continue
    const isFrameNode = meta.storyboardKeyframe === true || typeof meta.storyboardFrameId === 'string'
    if (!isFrameNode) continue
    const frameId = typeof meta.storyboardFrameId === 'string' ? meta.storyboardFrameId : undefined
    if (!frameId) {
      if (!hasKeyframe(shot) || !includedGeneratedIds.has(openingGeneratedFrame(shot)?.id ?? '')) {
        excludedSourceIds.add(node.id)
      }
    } else if (!includedGeneratedIds.has(frameId)) {
      excludedSourceIds.add(node.id)
    }
  }
  if (excludedSourceIds.size === 0) return []
  return graph.edges
    .filter((edge) => excludedSourceIds.has(edge.source) && edge.target === target.id)
    .map((edge) => edge.id)
}

export type PreparedShotRow = {
  args: PlanCreateNodesArgs
  shot: PlanShot
  existing: ReturnType<typeof existingRowBindings>
  frameDefaults: Readonly<Record<string, PlanModelChoice>>
  shotDefault: PlanModelChoice
  ignoredAnchors: IgnoredAnchor[]
  keyframeEnabled: boolean
  /** 本次模型会发出去的待生成画面 ID（按画面顺序）。 */
  includedFrameIds: string[]
  mode: ArchetypeMode | null
}

/** 一镜随后要落的那份 args（只读画布、不写、不过守卫）：落地前的守卫在 `prepareShotRow`，整批卡问价只用这一份。 */
export async function shotRowArgs(ctx: StoryboardRowDraftContext, shot: PlanShot, mode: ArchetypeMode | null): Promise<PreparedShotRow> {
  const existing = existingRowBindings(ctx, shot)
  const keyframeEnabled = hasKeyframe(shot)
  const defaults = await storyboardModelDefaults()
  const options = landingOptions(ctx, defaults)
  if (keyframeEnabled) {
    const normalized = autoReferenceFromCanvas(
      { ...ctx.plan, shots: [shot] },
      ctx.designId,
      canvasState().nodes,
      useGenerationQueueStore.getState().entries,
      defaults,
    ).shots[0]
    if (normalized !== shot) mode = autoReferencedMode(normalized, defaults) ?? mode
    shot = normalized
  }
  shot = upgradeShotReferenceUrls(shot, canvasState().nodes)
  const shotDefault = shotDefaultModel(shot, options)
  // A following-default row may have a new recommendation since its last render.
  if (!mode || (!shot.modelKey && shotDefault.modelKey)) {
    const fallback = shotDefault
    // 和行上同一份目录档案：只按型号名认，同名的两家会认成别家的档案，挑出行上没写的方式。
    mode = resolveShotParameterMode(shot, existing.shotNode, fallback, options.modelEntries)
    // 目录中继的型号不一定能从名称认出：此时才读取真实目录，保留其实际供应商及档案。
    if (!mode && (shot.modelKey || existing.shotNode?.meta?.modelKey || fallback.modelKey)) {
      const entries = await liveModelEntryIndex().catch(() => new Map<string, AgentModelEntry>())
      mode = resolveShotParameterMode(shot, existing.shotNode, fallback, entries)
    }
  }
  const ignoredAnchors = ignoredShotAnchors(ctx.plan, shot, mode)
  const includedFrameIds = includedGeneratedFrameIds(shot, mode)
  const frameDefaults = Object.fromEntries(includedFrameIds.map(frameId => [frameId, storyboardFrameDefault(shot, frameId, options)]))
  for (const frameId of includedFrameIds) {
    const existingFrameNode = existing.frameNodes[frameId] ?? null
    if (!hasUsableResult(existingFrameNode)) {
      const frame = shotFrameById(shot, frameId)
      const framePlan = frame?.source.kind === 'generate' ? frameImagePlanFromSource(frame.source) : null
      assertKeyframeReferenceBindings(
        resolveFrameModel(shot, frameId, frameDefaults[frameId], existingFrameNode).mode,
        framePlan?.referenceBindings,
      )
    }
  }
  const existingFrameNodeIds = Object.fromEntries(
    includedFrameIds.flatMap((frameId) => (existing.frameNodes[frameId] ? [[frameId, existing.frameNodes[frameId]!.id] as const] : [])),
  )
  const args = storyboardShotToCreateNodesArgs(ctx.plan, shot, {
    ...options,
    mode,
    ...(existing.keyframeNode ? { existingKeyframeNodeId: existing.keyframeNode.id } : {}),
    ...(Object.keys(existingFrameNodeIds).length > 0 ? { existingFrameNodeIds } : {}),
  })
  if (existing.shotNode) {
    const clientId = stableShotId(shot)
    args.nodes = args.nodes.filter(node => node.clientId !== clientId)
    args.edges = args.edges.map(edge => ({ ...edge,
      sourceClientId: edge.sourceClientId === clientId ? existing.shotNode!.id : edge.sourceClientId,
      targetClientId: edge.targetClientId === clientId ? existing.shotNode!.id : edge.targetClientId,
    }))
  }
  return { args, shot, existing, frameDefaults, shotDefault, ignoredAnchors, keyframeEnabled, includedFrameIds, mode }
}

/** 页脚先出图也服从这一行选定的方式与首尾，手动单张出图仍由其自己的按钮决定。 */
export function includedOpeningFrame({ shot, mode }: Pick<StoryboardRowRuntime, 'shot' | 'mode'>) {
  const opening = openingGeneratedFrame(shot)
  return opening && resolveShotFramesForModel(shot, { mode }).includedIds.has(opening.id) ? opening : null
}

/** 单张画面的 materialize 参数（不建视频节点或其他画面）；已建过或非生成帧返回 null。 */
export async function shotFrameArgs(
  ctx: StoryboardRowDraftContext,
  shot: PlanShot,
  frameId: string,
): Promise<PlanCreateNodesArgs | null> {
  shot = upgradeShotReferenceUrls(shot, canvasState().nodes)
  const frame = shotFrameById(shot, frameId)
  if (!frame || frame.source.kind !== 'generate') return null
  const existing = findShotFrameNode(canvasState().nodes, ctx.designId, shot, frameId)
  const defaults = await storyboardModelDefaults()
  const options = landingOptions(ctx, defaults)
  assertKeyframeReferenceBindings(
    resolveFrameModel(shot, frameId, storyboardFrameDefault(shot, frameId, options), existing).mode,
    frame.source.referenceBindings,
  )
  if (existing) return null
  return storyboardShotFrameToCreateNodesArgs(ctx.plan, shot, frameId, options)
}

/** 单张生成画面的待发草稿（用于单帧「生成图片」与「先出首帧」批量问价）。 */
export async function shotFrameDraft(
  ctx: StoryboardRowDraftContext,
  shot: PlanShot,
  frameId: string,
  args: PlanCreateNodesArgs | null,
  readEntries: () => Promise<ModelEntries>,
  rowId?: string,
): Promise<RowDraft | null> {
  const frame = shotFrameById(shot, frameId)
  if (!frame || frame.source.kind !== 'generate') return null
  const { entries, quote } = await entriesOrUnknown(readEntries)
  const graph = args ? landedGraph(args, entries) : canvasState()
  const existing = findShotFrameNode(graph.nodes, ctx.designId, shot, frameId)
  const clientId = shotFrameClientId(shot, frameId)
  const landed = existing ?? graph.nodes.find((node) => node.id === clientId)
  if (!landed) return null
  const synced = existing && !args
    ? {
      ...landed,
      ...projectFrameForGeneration(
        ctx.plan, shot, landed, { kind: 'frame', frameId }, entries,
        storyboardFrameDefault(shot, frameId, (await storyboardModelDefaults()).landing), canvasState().nodes,
      ),
    }
    : landed
  const nextGraph = withLinkedDrawn(synced === landed ? graph : replaceNode(graph, synced), synced.id)
  return {
    node: synced, graph: nextGraph, price: quote(synced, nextGraph, rowId ? { rowId } : {}),
    parameterIssue: draftParameterIssue(synced, nextGraph, resolveFrameParams(ctx.plan, shot, frameId)),
  }
}

/** 一张参考卡没建过时随后要落的那份 args；建过的、只有文字的（不出图）→ null。 */
export async function anchorCardArgs(ctx: StoryboardRowDraftContext, anchor: PlanAnchor): Promise<PlanCreateNodesArgs | null> {
  const canvas = useGenerationCanvasStore.getState()
  if (storedAnchorImage(anchor, canvas.projectId) || anchorNodeFor(ctx, canvas.nodes, anchor)) return null
  return storyboardAnchorToCreateNodesArgs(ctx.plan, anchor, landingOptions(ctx, await storyboardModelDefaults()))
}

/**
 * 跑之前写回节点用的模型索引：**真实目录** + 用户的供应商顺序（镜头行与参考卡同一口）。
 * 只记了模型名的旧镜头落哪家 = 模型框回显的那家：同一个判定口 + 同一份用户供应商顺序。
 */
export async function liveModelEntryIndex(): Promise<ModelEntries> {
  const [entries, orderedVendorKeys] = await Promise.all([listAvailableModelsForAgent(), readVendorPreferenceOrder(), preloadNodeModelRecords()])
  return buildModelEntryIndex(entries, orderedVendorKeys)
}

/** 整批共用一份模型索引，真用到才读。 */
export function lazyModelEntryIndex(): () => Promise<ModelEntries> {
  let index: Promise<ModelEntries> | null = null
  return () => (index ??= liveModelEntryIndex())
}

// ── 确认之后画布会变成什么样，先在内存里走一遍 ──

function plannedNode(node: PlanCreatedNode, entries: ModelEntries): GenerationCanvasNode {
  return {
    id: node.clientId,
    kind: node.kind as GenerationCanvasNode['kind'],
    title: node.title,
    prompt: node.prompt,
    position: { x: 0, y: 0 },
    meta: completeNodeModelRecord(plannedNodeMetaOf(node, entries) ?? {}, node.kind as GenerationCanvasNode['kind']),
  }
}

/**
 * 接上一条要落的边。画布只有一张、没法拿它试落，所以照着落画布那一串走：收不收、进哪个槽、顶掉谁、视频画幅跟不跟首帧，
 * 每一步都问画布自己的那个函数；顺序和它对不对得上由 `storyboardQuoteParity.matrix` 逐格对拍真落地。
 */
function connectPlanned(graph: ComposerGraph, edge: PlanCreateNodesArgs['edges'][number]): ComposerGraph {
  const source = graph.nodes.find((node) => node.id === edge.sourceClientId)
  const target = graph.nodes.find((node) => node.id === edge.targetClientId)
  if (!source || !target || !validateReferenceEdge(source, target, edge.mode).ok) return graph
  const slot = readParameterReferenceSlots(target.meta).length
    ? resolveCanvasReferenceConnection(source, target, graph.nodes, graph.edges, edge.mode)
    : { ok: true as const, mode: resolvePlainEdgeMode(source, target, graph.nodes, graph.edges, edge.mode), targetParamKey: undefined }
  if (!slot.ok) return graph
  const connected = connectNodes(graph.edges, source.id, target.id, slot.mode, slot.targetParamKey, edge.order)
  if (connected === graph.edges) return graph
  const kept = slot.targetParamKey
    ? connected.filter((other) => other.target !== target.id || other.targetParamKey !== slot.targetParamKey || (other.source === source.id && other.mode === slot.mode))
    : connected
  const next = { nodes: graph.nodes, edges: normalizeParameterEdges(graph.nodes, kept) }
  const meta = isAspectInputEdgeMode(slot.mode) ? connectedVideoAspectMeta(next, target) : undefined
  return meta ? replaceNode(next, { ...target, meta }) : next
}

function replaceNode(graph: ComposerGraph, node: GenerationCanvasNode): ComposerGraph {
  return { ...graph, nodes: graph.nodes.map((candidate) => (candidate.id === node.id ? node : candidate)) }
}

function landedGraph(args: PlanCreateNodesArgs, entries: ModelEntries): ComposerGraph {
  const { nodes, edges } = canvasState()
  return args.edges.reduce(connectPlanned, { nodes: [...nodes, ...args.nodes.map((node) => plannedNode(node, entries))], edges })
}

/** 上游那张图还没出：按「出好了」算，用点头封请求时的同一个占位（`asAwaited`）。只在内存里，不上传、不发。 */
const asDrawn = (node: GenerationCanvasNode): GenerationCanvasNode => ({ ...asAwaited(node), status: 'success' })

/** 连进这张卡、还没图的那几张都按「出好了」算：它们和它一起报、排在它前面出，这张要发的是带着它们的那一份。 */
export function withLinkedDrawn(graph: ComposerGraph, nodeId: string): ComposerGraph {
  const waiting = new Set(collectUngeneratedReferenceAncestors(nodeId, graph))
  return waiting.size ? { ...graph, nodes: graph.nodes.map((node) => (waiting.has(node.id) ? asDrawn(node) : node)) } : graph
}

/**
 * 卡上那一份，等着的图现在有了着落：`landed` = 当时的草稿 → 现在画布上的那张。出好了的填真图，这一批才出的填它现在的占位。
 * 拿它和现在要发的那一份比，就知道他点过头的还算不算数（`stillAsShown`）。
 */
export function shownNow(draft: RowDraft, landed: ReadonlyArray<readonly [draft: RowDraft, node: GenerationCanvasNode]>): PriceCandidate {
  return shownWith(draft.price, Object.fromEntries(landed.map(([from, node]) =>
    [asDrawn(from.node).result!.url!, (hasUsableResult(node) ? node : asDrawn(node)).result!.url!])))
}

function filledPrompt(prompt: string | undefined, replacements: Readonly<Record<string, string>>): string {
  const text = prompt ?? ''
  if (!Object.keys(replacements).length) return text
  const replaced = hasMentions(text)
    ? parsePromptSegments(text).map(seg => (seg.type === 'mention' ? encodeMention(replacements[seg.url] ?? seg.url) : seg.value)).join('')
    : text
  return withAwaitedFilled({ kind: 'prompt', prompt: replaced }, replacements).prompt
}

/** 这一镜现在要发的每一份（含首帧）是不是和他点头那份完全一致（模型、方式、参数、参考和提示词，已把落地的参考卡地址代进去）。 */
export function sameApprovedDrafts(
  approved: readonly RowDraft[],
  fresh: readonly RowDraft[],
  landedCards: ReadonlyArray<readonly [draft: RowDraft, node: GenerationCanvasNode]>,
): boolean {
  if (!approved.length || approved.length !== fresh.length) return false
  const replacements: Record<string, string> = Object.fromEntries(landedCards.map(([from, node]) =>
    [asDrawn(from.node).result!.url!, (hasUsableResult(node) ? node : asDrawn(node)).result!.url!]))
  for (let index = 0; index < approved.length; index += 1) {
    const before = approved[index]!
    const now = fresh[index]!
    if (now.parameterIssue) return false
    if (!stillAsShown(shownWith(before.price, replacements), now.price)) return false
    if (filledPrompt(before.node.prompt, replacements) !== (now.node.prompt ?? '')) return false
    if (index < approved.length - 1) {
      replacements[asDrawn(before.node).result!.url!] = (hasUsableResult(now.node) ? now.node : asDrawn(now.node)).result!.url!
    }
  }
  return true
}

/** 模型清单读不出来：草稿照造（卡照开、点得出名字），价写未知，不当 0。 */
async function entriesOrUnknown(readEntries: () => Promise<ModelEntries>): Promise<{ entries: ModelEntries; quote: typeof priceCandidateOf }> {
  try {
    return { entries: await readEntries(), quote: priceCandidateOf }
  } catch {
    return { entries: new Map(), quote: (node, _graph, options) => ({ rowId: options?.rowId ?? node.id, request: null }) }
  }
}

/**
 * 一镜这次要发的那几个，按发的先后：所有当前模型包含且尚未出图的画面（按镜内序）、再是视频镜头。
 * 单行「生成」和整批卡问价同一份；视频镜头排在所有待出画面之后，按「画面都已出好」问价。
 */
export async function shotRowDrafts(
  ctx: StoryboardRowDraftContext,
  shot: PlanShot,
  prepared: PreparedShotRow,
  readEntries: () => Promise<ModelEntries>,
  rowId?: string,
): Promise<RowDraft[]> {
  shot = prepared.shot
  const { entries, quote } = await entriesOrUnknown(readEntries)
  const { shotNode, frameNodes } = prepared.existing
  const nodeIn = (graph: ComposerGraph, id: string) => {
    const node = graph.nodes.find((candidate) => candidate.id === id)
    if (!node) throw new Error('materialize failed: shot draft missing')
    return node
  }
  const shotId = shotNode?.id ?? stableShotId(shot)
  let graph = landedGraph(prepared.args, entries)
  const switchedOff = switchedOffKeyframeEdges(ctx, shot, graph, prepared.mode)
  graph = { ...graph, edges: graph.edges.filter((edge) => !switchedOff.includes(edge.id)) }
  const edgeFrameIds = new Set(prepared.includedFrameIds)
  const landedShot = nodeIn(graph, shotId)
  graph = replaceNode(graph, {
    ...landedShot,
    ...projectShotNode(
      ctx.plan,
      shot,
      landedShot,
      'shot',
      entries,
      canvasState().nodes,
      prepared.mode,
      { ...(edgeFrameIds.size > 0 ? { edgeFrameIds } : {}), shotDefault: prepared.shotDefault, requireModelIdentity: true },
    ),
  })
  const pendingFrames: Array<{ node: GenerationCanvasNode; frameId: string }> = []
  for (const frameId of prepared.includedFrameIds) {
    const existingFrame = frameNodes[frameId]
    if (existingFrame && !hasUsableResult(existingFrame)) {
      graph = replaceNode(graph, {
        ...existingFrame,
        ...projectFrameForGeneration(ctx.plan, shot, existingFrame, { kind: 'frame', frameId }, entries, prepared.frameDefaults[frameId], canvasState().nodes),
      })
    }
    const frameNode = nodeIn(graph, existingFrame?.id ?? shotFrameClientId(shot, frameId))
    if (!hasUsableResult(frameNode)) pendingFrames.push({ node: frameNode, frameId })
  }
  const draft = (node: GenerationCanvasNode, at: ComposerGraph, raw: Record<string, unknown>, issue?: string): RowDraft => ({
    node, graph: at, price: quote(node, at, rowId ? { rowId } : {}),
    parameterIssue: draftParameterIssue(node, at, raw) ?? issue,
  })
  const videoGraph = pendingFrames.reduce((at, { node }) => replaceNode(at, asDrawn(node)), withLinkedDrawn(graph, shotId))
  return [
    ...pendingFrames.map(({ node, frameId }) => draft(node, withLinkedDrawn(graph, node.id), resolveFrameParams(ctx.plan, shot, frameId))),
    draft(nodeIn(videoGraph, shotId), videoGraph, rawShotParameters(ctx.plan, shot, shotNode),
      shotParameterIssue(ctx.plan, shot, prepared.mode, shotNode)),
  ]
}

/** 一张参考卡这次要发的那份：没建过的按 `args`，建过的先套上卡上的编辑（真跑写回的同一个投影）。 */
export async function anchorCardDraft(
  ctx: StoryboardRowDraftContext,
  anchor: PlanAnchor,
  args: PlanCreateNodesArgs | null,
  readEntries: () => Promise<ModelEntries>,
  rowId?: string,
): Promise<RowDraft | null> {
  const { entries, quote } = await entriesOrUnknown(readEntries)
  const landedIn = args ? landedGraph(args, entries) : canvasState()
  const landed = args ? landedIn.nodes.find((node) => node.id === anchor.id) : anchorNodeFor(ctx, landedIn.nodes, anchor)
  if (!landed) return null
  const node = args ? landed : { ...landed, ...projectAnchorNode(anchor, landed, entries) }
  const graph = withLinkedDrawn(node === landed ? landedIn : replaceNode(landedIn, node), node.id)
  return {
    node, graph, price: quote(node, graph, rowId ? { rowId } : {}),
    parameterIssue: draftParameterIssue(node, graph, anchor.params ?? {}),
  }
}

export async function afterReferenceWave(ctx: StoryboardRowDraftContext) {
  const defaults = await storyboardModelDefaults()
  return referenceWaveFromCanvas(ctx.plan, ctx.designId, canvasState().nodes, useGenerationQueueStore.getState().entries, defaults)
}

/** 这几镜按此刻的方案、画布和已发布模型重算出来的行（自动引用可能刚切过方式）。真跑和报价同一份。 */
export async function currentShotRows(ctx: StoryboardRowDraftContext, shots: readonly PlanShot[]): Promise<StoryboardRowRuntime[]> {
  const [imageModelOptions, videoModelOptions] = await Promise.all([preloadModelOptions('image', 'any-published'), preloadModelOptions('video', 'any-published')])
  const ids = new Set(shots.map(stableShotId))
  const defaultModels = await loadStoryboardDefaultModels(imageModelOptions, videoModelOptions)
  return deriveStoryboardRowRuntimes({ plan: ctx.plan, designId: ctx.designId, nodes: canvasState().nodes, imageModelOptions, videoModelOptions, defaultModels })
    .filter((row) => ids.has(stableShotId(row.shot)))
}

/**
 * 整批卡上每一行随后真要发的那几份草稿，按行号取。参考卡一份；镜头是首帧 + 镜头（和单行「生成」同一份），都按参考卡已经
 * 出好算——真跑就是先出卡、再把卡绑进镜头。卡上报的价和写的模型都从这里读，不另外去翻方案。
 * 一行造不出草稿 = 空数组：那一行价未知，不拦开卡、不当 0。
 */
export async function storyboardBatchDrafts(
  ctx: StoryboardRowDraftContext,
  selection: { anchors: readonly PlanAnchor[]; rows: readonly Pick<StoryboardRowRuntime, 'shot'>[] },
  options?: { firstFramesOnly?: boolean },
): Promise<ReadonlyMap<string, readonly RowDraft[]>> {
  const entries = lazyModelEntryIndex()
  const anchorDrafts = selection.anchors.map(async (anchor): Promise<[string, RowDraft[]]> => {
    const rowId = anchorRowId(anchor)
    const draft = await anchorCardArgs(ctx, anchor).then((args) => anchorCardDraft(ctx, anchor, args, entries, rowId)).catch(() => null)
    return [rowId, draft ? [draft] : []]
  })
  const after = { ...ctx, plan: (await afterReferenceWave(ctx)).plan }
  const rows = await currentShotRows(after, selection.rows.map((row) => row.shot)).catch((): StoryboardRowRuntime[] => [])
  const shotDrafts = selection.rows.map(async ({ shot }): Promise<[string, RowDraft[]]> => {
    const rowId = shotRowId(shot)
    const row = rows.find((candidate) => stableShotId(candidate.shot) === stableShotId(shot))
    if (!row) return [rowId, []]
    if (options?.firstFramesOnly) {
      const opening = includedOpeningFrame(row)
      if (!opening) return [rowId, []]
      const existingOpening = findShotFrameNode(canvasState().nodes, ctx.designId, row.shot, opening.id)
      if (hasUsableResult(existingOpening)) return [rowId, []]
      const draft = await shotFrameArgs(after, row.shot, opening.id)
        .then((args) => shotFrameDraft(after, row.shot, opening.id, args, entries, rowId))
        .catch(() => null)
      return [rowId, draft ? [draft] : []]
    }
    const drafts = await shotRowArgs(after, row.shot, row.mode).then((prepared) => shotRowDrafts(after, prepared.shot, prepared, entries, rowId)).catch((): RowDraft[] => [])
    return [rowId, drafts]
  })
  return new Map(await Promise.all([...anchorDrafts, ...shotDrafts]))
}

/** 卡上的行号：参考卡和镜头各一套前缀，不撞号。 */
export const anchorRowId = (anchor: Pick<PlanAnchor, 'id'>): string => `anchor:${anchor.id}`
export const shotRowId = (shot: PlanShot): string => `shot:${stableShotId(shot)}`

/** 整批卡问的价。问价只走发送键那一个入口（`priceCandidateOf`，造草稿时已经问好单子）。 */
export function storyboardBatchPrice(drafts: ReadonlyMap<string, readonly RowDraft[]>): PriceCandidate[] {
  return [...drafts].flatMap(([rowId, row]) => (row.length ? row.map((draft) => draft.price) : [{ rowId, request: null }]))
}

/** 整批卡上一行底下的小字：随后真要发的那几份各拿什么做，先出首帧的那一镜首帧一行、镜头一行。 */
export async function rowMadeWith(row: readonly RowDraft[]): Promise<string> {
  const lines = await Promise.all(row.map(async ({ node, graph }) => madeWithLine(await nodeMadeWith(node, graph))))
  return lines.map((line, index) => (line && index < lines.length - 1 ? `${i18n.t('storyboardEditor.slot.plannedFirstFrame')} · ${line}` : line)).filter(Boolean).join('\n')
}

export function rowParameterIssue(row: readonly RowDraft[]): string | undefined {
  return row.find(draft => draft.parameterIssue)?.parameterIssue
}

export function assertRowParameters(row: readonly RowDraft[]): void {
  const issue = rowParameterIssue(row)
  if (issue) throw new Error(issue)
}

/** 这一行此刻就发不出去（模型停用、供应商断开……）→ 写给创作者的那句为什么；发得出去 → undefined。 */
export async function rowUnsendable(row: readonly RowDraft[], projectTarget: ProjectBinding): Promise<string | undefined> {
  const last = row.at(-1)
  if (!last) return undefined
  const [error] = (await unsendableNow({ plan: { waves: row.map(({ node }) => [node.id]), edgesUsed: [] }, graph: last.graph, projectTarget })).values()
  return error && classifyGenerationError(error.message).reason
}
