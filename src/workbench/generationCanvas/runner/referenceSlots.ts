import { remainingReferenceCapacity } from '../../../../electron/shared/videoCapabilities/crossFieldConstraints'
// 能力驱动的参考槽解析 —— **唯一真相源**（方案 docs/plan/2026-06-14-connection-reference-capability-model.md）。
//
// 一个函数把「目标当前模式声明的槽」+「指向它的画布边」+「meta 里手动上传的值」解析成
// 每个槽的有序填充。显示 / 生成 / 校验 / 对账 四处共用它，杜绝「显示读 meta、生成读边」的分裂。
//
// 设计要点（已过对抗评审）：
// - **能力驱动**：槽由 archetype 当前模式声明，边按「源资产类型 ∩ 槽 accept」一对一落槽（不靠连边时猜 mode）。
// - **有序**：fills 按位置（Kling image_ref[0]=首帧 [1]=尾帧），不是无序集。
// - **未解析态**：连了边但源未生成 = pending-generation；视频源待抽帧 = pending-extraction。
//   故 fills 即使 url 为 null 也保留，显示画「已连接·待生成」占位 → 不再「连线没用」。
// - **来源判别**：每个 fill 标明来自边（带源节点 id + 语义）还是上传。
import { staysOffTail } from '../../../../electron/shared/visualAnchorKind'
import { takesFramesOnly } from '../../../../electron/shared/modelArchetypes/anchorPolicy'
import type { GenerationCanvasEdge, GenerationCanvasEdgeMode, GenerationCanvasNode } from '../model/generationCanvasTypes'
import { isVideoLikeGenerationNodeKind } from '../model/generationNodeKinds'
import { effectiveArchetypeMode, type ModeGraph } from '../nodes/controls/archetypeMeta'
import { referenceAssetKindForNode, validateReferenceEdge, } from '../agent/referenceEdgeCapability'
import { DECLARED_ONLY_LAYOUT, genericReferenceLayout, nodeReferenceArm, type ReferenceLayout } from './nodeReferenceLayout'
import { sortEdgesByOrder } from '../model/graphOps'
import { isReferenceLine } from '../model/referenceImageUrlsToEdges'
import { asUrl, findNodeResultUrl } from './referenceUrl'
import { canvasReferenceAssets } from '../../../../electron/shared/canvas/canvasReferenceUrl'
import { ARRAY_REFERENCE_SLOT_FIELD_PREFIX } from '../agent/reconcile'
import { validateEdgeKinds } from '../../../../electron/shared/canvas/edgeAdmission'
import { isDerivedOutputPair } from '../model/derivedOutput'
import { LEGACY_KEYFRAME_FRAME_ID } from '../../../../electron/shared/storyboard/shotFrames'
import {
  arrangeReferences, edgeSlotCandidates, referenceSlotStorage,
  type ReferenceArrangement, type ReferenceConnection, type ReferencePlacementOptions, type ResolvedReferenceSlot,
} from './referencePlacementCore'
export type { ReferencePlacementOptions, ResolvedReferenceSlot } from './referencePlacementCore'

/**
 * 删掉连线中点的用途胶囊后，「这张图是首帧」要在节点上看得见（用户 10-08 拍板，铁律⑩）。
 * 只有没有独立首帧槽、首帧落在 image_ref[0] 的档案（如 runway-gen4.5）才需要：槽里看不出来。
 * 返回要给第一张缩略图标「首帧」的那个 image_ref 槽；没有 first_frame 边（或那张图还没生成）→ null。
 */
export function firstFrameTaggedSlot(resolved: readonly ResolvedReferenceSlot[]): ResolvedReferenceSlot | null {
  if (resolved.some((slot) => slot.slotKind === 'first_frame')) return null
  const refs = resolved.find((slot) => slot.slotKind === 'image_ref')
  const first = refs?.fills[0]
  return refs && first && first.position === 0 && first.url && first.origin.type === 'edge' && first.origin.semantic === 'first_frame' ? refs : null
}

/**
 * 这个节点的参考区此刻按什么摆（三臂见 nodeReferenceLayout）：认得档案 → 这张画布上现算的方式；没档案 → 通用列表格；
 * 只有平铺参数的工作流 → 零格。参考行、落格、@、连线放不放得下都从这里拿摆法，不各自解析档案。
 */
function referenceLayoutOf(target: Pick<GenerationCanvasNode, 'id' | 'kind' | 'meta'>, graph: ModeGraph): ReferenceLayout {
  const arm = nodeReferenceArm(target.meta)
  if (arm.kind === 'archetype') return effectiveArchetypeMode(arm.archetype, target, graph).mode
  return arm.kind === 'generic' ? genericReferenceLayout(target.kind) : DECLARED_ONLY_LAYOUT
}

/** 解析目标节点当前摆法每个槽的填充（三臂同一个推导；ComfyUI 零格 → []）。 */
export function resolveReferenceSlots(
  target: GenerationCanvasNode,
  nodes: GenerationCanvasNode[],
  edges: GenerationCanvasEdge[],
): ResolvedReferenceSlot[] {
  return resolveReferencePlacement(target, nodes, edges).slots
}

/**
 * 同 resolveReferenceSlots，另给出节点参考列表里**这次用不上**的图（unused，参考行淡显「未用到」），
 * 其中「先放一边」的旧工程残留另列在 parked（点一下放回在用）。在用 ∪ unused = 节点上那一份参考列表，一张不少。
 */
export function resolveReferencePlacement(
  target: GenerationCanvasNode,
  nodes: GenerationCanvasNode[],
  edges: GenerationCanvasEdge[],
  options: ReferencePlacementOptions = {},
): ReferenceArrangement {
  // 参考行按这次真发的摆法摆（显示的 = 发的）。模型自己放不下的那几张落不进格子，留在 unused（淡显「不会发」）。
  const mode = options.layout ?? referenceLayoutOf(target, { nodes, edges })
  return arrangeReferences((target.meta || {}) as Record<string, unknown>, mode, referenceConnections(target, nodes, edges), {
    ...options, assets: canvasReferenceAssets(nodes),
  })
}

/**
 * 画布上连进这个节点的东西，按 edge.order 排好。目标这一类不收的旧边、只属于某个命名参数槽的边、
 * 源不是可参考资产的边都不算——卡和发送读同一份，连了但发不出的东西两边一起没有。
 */
export function referenceConnections(
  target: GenerationCanvasNode,
  nodes: GenerationCanvasNode[],
  edges: GenerationCanvasEdge[],
): ReferenceConnection[] {
  const nodesById = new Map(nodes.map((n) => [n.id, n]))
  return sortEdgesByOrder(edges).flatMap((edge): ReferenceConnection[] => {
    if (edge.target !== target.id || edge.targetParamKey) return []
    const source = nodesById.get(edge.source)
    const asset = source && referenceAssetKindForNode(source)
    if (!source || !asset || !isAdmittedEdge(source, target, edge)) return []
    const assetId = canvasReferenceAssets(nodes).ofNode(source)
    return [{
      ...(assetId ? { assetId } : {}),
      ...(edge.mode ? { edgeMode: edge.mode } : {}),
      asset,
      url: findNodeResultUrl(nodesById, edge.source),
      sourceNodeId: edge.source,
      ...(staysOffTail(source) ? { card: true as const } : {}),
      ...storyboardFrameOf(source.meta),
    }]
  })
}

function storyboardFrameOf(meta: Record<string, unknown> | undefined): Pick<ReferenceConnection, 'frame'> {
  const id = meta?.storyboardFrameId ?? (meta?.storyboardKeyframe === true ? LEGACY_KEYFRAME_FRAME_ID : null)
  return meta && typeof id === 'string' ? { frame: { designId: meta.storyboardDesignId, shotId: meta.shotId, frameId: id } } : {}
}

/** 旧项目里已经存在的非法旧边不删用户数据，执行和显示时一律忽略；出处边（派生输出）不在此列。 */
export function isAdmittedEdge(source: GenerationCanvasNode, target: GenerationCanvasNode, edge: GenerationCanvasEdge): boolean {
  return validateEdgeKinds(source, target, edge.mode).ok || isDerivedOutputPair(source, target.kind)
}

/**
 * 参考栏上叉掉的是一张图，不是一条线：返回这条线，加上把同一张图接进同一张卡的其它参考线。
 * 同一张来源卡连了两条、它的复制卡也连着，都算；分镜按画面排的卡各占各的一格（同一张图排两次就发两次），不连坐。
 */
export function referenceLinesOfPicture(edgeId: string, nodes: readonly GenerationCanvasNode[], edges: readonly GenerationCanvasEdge[]): string[] {
  const picked = edges.find((edge) => edge.id === edgeId)
  if (!picked) return [edgeId]
  const byId = new Map(nodes.map((node) => [node.id, node]))
  const sequenced = Array.isArray(byId.get(picked.target)?.meta?.storyboardFrameOrder)
  const { ofNode } = canvasReferenceAssets(nodes)
  const pictureOf = (sourceId: string) => {
    const source = byId.get(sourceId)
    return source && !(sequenced && storyboardFrameOf(source.meta).frame) ? ofNode(source) : undefined
  }
  const picture = pictureOf(picked.source)
  const others = edges.filter((edge) => edge.id !== picked.id && edge.target === picked.target && isReferenceLine(edge)
    && (edge.source === picked.source || (picture !== undefined && pictureOf(edge.source) === picture)))
  return [picked.id, ...others.map((edge) => edge.id)]
}

/**
 * 数组参考槽「×」删除的来源判定（单一真相源）。
 * 显示值 = resolveReferenceSlots 的有 url fills（边+上传合并），故删除也必须按这一项的 origin 决定：
 * 来自边 → 断边；来自上传 → 按 url 删 meta。只删 meta 不断边 = 边来源的图重渲染又被解析回来（「叉不掉」根因）。
 * index 是显示列表（有 url fills）的下标，不是 meta 数组下标，两者不一一对应。
 */
export type ArrayReferenceRemoval =
  | { kind: 'disconnect-edge'; edgeId: string; url: string | null }
  | { kind: 'remove-upload'; url: string }
  | { kind: 'noop' }

/**
 * 地基收口对账（audit 2026-06-16 §1c+§1d）：扫全图，找出「应是边、却以 meta-only 上传形态显示」的
 * 数组参考孤儿——即某节点数组槽里以 `upload` 来源显示的参考，其 URL 其实对应**画布内某节点的产物**
 * （本该建成有序边，却残留在 meta 里，会和未来重连的边重复显示 / 顺序不可控）。连线路径已不再写
 * meta-only（completeNodeConnection 改建有序边）、迁移层把旧 meta 反查建边，故正常态返回空；
 * 非空 = 有路径绕过了「建边」收口（或脏数据），对账如实报，把整类分裂钉在 CI。
 * 同时校验：标 `edge` 来源的 fill 必有真实边（双向不变量）。返回人话偏差列表，喂 reconcileProposal
 * 的 auditOrphanArrayReferences 注入点。
 */
export function findOrphanArrayReferences(
  nodes: readonly GenerationCanvasNode[],
  edges: readonly GenerationCanvasEdge[],
): Array<{ where: string; field: string; expected: unknown; actual: unknown }> {
  const out: Array<{ where: string; field: string; expected: unknown; actual: unknown }> = []
  const nodeList = nodes as GenerationCanvasNode[]
  const edgeList = edges as GenerationCanvasEdge[]
  // URL → 画布内产出它的源节点 id（与迁移层同口径 providerUrl/url/thumbnailUrl）。
  const sourceByUrl = new Map<string, string>()
  for (const node of nodeList) {
    for (const candidate of [node.result?.providerUrl, node.result?.url, node.result?.thumbnailUrl, ...(node.history || []).flatMap((h) => [h.providerUrl, h.url, h.thumbnailUrl])]) {
      const u = asUrl(candidate)
      if (u && !sourceByUrl.has(u)) sourceByUrl.set(u, node.id)
    }
  }
  for (const node of nodeList) {
    for (const slot of resolveReferenceSlots(node, nodeList, edgeList)) {
      for (const fill of slot.fills) {
        if (fill.origin.type === 'edge') {
          // 标 edge 来源 → 必有真实边（构造性应恒真；脏快照则如实报）。
          const hasEdge = edgeList.some((e) => e.source === (fill.origin as { sourceNodeId: string }).sourceNodeId && e.target === node.id)
          if (!hasEdge) {
            out.push({ where: `「${node.title || node.id}」`, field: `${ARRAY_REFERENCE_SLOT_FIELD_PREFIX}${slot.label}`, expected: '有对应已提交边', actual: '显示出边参考但无边' })
          }
          continue
        }
        // 标 upload 来源、但 URL 其实是画布内某节点的产物 → 本该建边的孤儿（meta-only 残留）。
        const sourceId = fill.url ? sourceByUrl.get(fill.url) : undefined
        if (sourceId && sourceId !== node.id) {
          out.push({ where: `「${node.title || node.id}」`, field: `${ARRAY_REFERENCE_SLOT_FIELD_PREFIX}${slot.label}`, expected: '画布内来源应建成有序边', actual: 'meta-only 残留（无边有图）' })
        }
      }
    }
  }
  return out
}

export function decideArrayReferenceRemoval(
  target: GenerationCanvasNode,
  nodes: GenerationCanvasNode[],
  edges: GenerationCanvasEdge[],
  metaKey: string,
  index: number,
): ArrayReferenceRemoval {
  for (const rs of resolveReferenceSlots(target, nodes, edges)) {
    const storage = referenceSlotStorage({ kind: rs.slotKind })
    if (!storage || storage.metaKey !== metaKey) continue
    const fill = rs.fills.filter((f) => Boolean(f.url))[index]
    if (!fill) return { kind: 'noop' }
    if (fill.origin.type === 'edge') {
      const { sourceNodeId, semantic } = fill.origin
      const edge =
        edges.find((e) => e.source === sourceNodeId && e.target === target.id && (semantic ? e.mode === semantic : true)) ||
        edges.find((e) => e.source === sourceNodeId && e.target === target.id)
      return edge ? { kind: 'disconnect-edge', edgeId: edge.id, url: fill.url } : { kind: 'noop' }
    }
    return { kind: 'remove-upload', url: fill.url as string }
  }
  return { kind: 'noop' }
}

/**
 * 一条没明说是哪一帧的图片线连上来时，它该叫什么。首帧格里现在落着的是用户传的图、尾帧空着 → 记成尾帧：
 * 不记，这条线会把上传的那张从首帧格挤到尾帧（连线排在上传前面落格）。按连上之后的方式看；其余情况交回 null，照原样。
 */
export function tailModeWhenFirstHoldsUpload(source: GenerationCanvasNode, target: GenerationCanvasNode, nodes: readonly GenerationCanvasNode[], edges: readonly GenerationCanvasEdge[]): 'last_frame' | null {
  if (staysOffTail(source) || referenceAssetKindForNode(source) !== 'image' || nodeReferenceArm(target.meta).kind !== 'archetype') return null
  const pending: GenerationCanvasEdge = { id: `pending-${source.id}-${target.id}`, source: source.id, target: target.id, mode: 'reference' }
  const layout = referenceLayoutOf(target, { nodes, edges: [...edges, pending] })
  const placed = (withEdges: readonly GenerationCanvasEdge[]) => {
    const { slots } = resolveReferencePlacement(target, [...nodes], [...withEdges], { layout })
    return { first: slots.find((slot) => slot.slotKind === 'first_frame'), last: slots.find((slot) => slot.slotKind === 'last_frame') }
  }
  const before = placed(edges)
  if (before.first?.fills[0]?.origin.type !== 'upload' || !before.last || before.last.fills.length) return null
  // 只在这条线照原样连会占掉首帧格时才换：另有参考图位的方式里，它本来就不碰首帧。
  return placed([...edges, pending]).first?.fills[0]?.origin.type === 'edge' ? 'last_frame' : null
}

/** Same slot placement and aggregate budget for uploads and pending connections. */
export function canFitReferenceEdge(source: GenerationCanvasNode, target: GenerationCanvasNode, nodes: readonly GenerationCanvasNode[], edges: readonly GenerationCanvasEdge[], semantic: GenerationCanvasEdgeMode): boolean {
  const asset = referenceAssetKindForNode(source)
  // 平铺参数槽由 canvasReferenceConnection 先按参数键判，不进这一份列表格。
  const arm = nodeReferenceArm(target.meta)
  if (!asset || arm.kind === 'declared-only') return true
  // 通用视频的首帧接力由 pickGenericFrames 单独显示为待抽帧，不占参考视频或参考图列表。
  if (arm.kind === 'generic' && semantic === 'first_frame' && asset === 'video') {
    return isVideoLikeGenerationNodeKind(target.kind) && validateReferenceEdge(source, target, semantic).ok
      && !edges.some(edge => edge.target === target.id && edge.mode === semantic)
  }
  // 连上之后这一格按什么摆，由连上之后的输入现算（不再先把方式写进节点）；已有的东西按那个摆法排一遍再看有没有空位。
  const pending: GenerationCanvasEdge = { id: `pending-${source.id}-${target.id}`, source: source.id, target: target.id, mode: semantic }
  const mode = referenceLayoutOf(target, { nodes, edges: [...edges, pending] })
  const candidates = edgeSlotCandidates(semantic, asset, mode.slots)
  if (!candidates.length) return false
  // 只有画面格的方式里参考类的图给别的画面让位：它占着首帧不算满。
  const yields = !staysOffTail(source, semantic) && takesFramesOnly(mode.slots)
  const held = yields ? edges.filter((edge) => !staysOffTail(nodes.find((node) => node.id === edge.source), edge.mode)) : edges
  const filled = resolveReferencePlacement(target, [...nodes], [...held], { layout: mode }).slots
  const hasRoom = candidates.some(({ slotIndex }) => {
    const slot = filled[slotIndex]!
    return slot.max === undefined || slot.fills.length < slot.max
  })
  if (!hasRoom) return false
  return remainingReferenceCapacity(mode, Object.fromEntries(filled.map((item) => [item.slotKind, item.fills.length]))) > 0
}
