import type { GenerationCanvasEdge, GenerationCanvasNode } from '../../model/generationCanvasTypes'
import type { FrameLink } from '../LinkedFrameTile'
import {
  resolveParameterReferenceAssignments,
  type ImageUrlSlot,
  type ParameterReferenceAssignment,
} from '../../model/parameterReferenceSlots'
import { firstFrameTaggedSlot, resolveReferencePlacement, type ResolvedReferenceSlot } from '../../runner/referenceSlots'
import { resolveGenericFrames, type GenericFrameSource } from '../../runner/generationReferenceResolver'
import { nodeReferenceArm } from '../../runner/nodeReferenceLayout'
import { type ArchetypeArraySlot, type effectiveArchetypeMode, readArchetypeArray, type archetypeModeSourceVideoSlot } from './archetypeMeta'
import { referenceSlotStorage } from '../../runner/referencePlacementCore'
import type { archetypeModeSlotReachByKey } from './channelModeReach'
import { getSlotNodeRef, getSlotThumbUrl, readMeta, resultPreviewUrl } from './parameterControlModel'

type ArchMode = NonNullable<ReturnType<typeof effectiveArchetypeMode>>['mode']
type SourceVideoSlot = ReturnType<typeof archetypeModeSourceVideoSlot>
type ResolvedPlacement = ReturnType<typeof resolveReferencePlacement>
type SlotReachByKey = ReturnType<typeof archetypeModeSlotReachByKey>

/**
 * 节点参考槽当前值与已占用位置数的唯一投影（从 NodeParameterControls 拆出以保持壳文件精简）。
 * 列表格（参考图 / 视频 / 音频）三臂都由 `resolveReferencePlacement`（边 + 上传单一真相源）派生；
 * 通用臂的首尾帧兜底格问发送侧同一个判据（resolveGenericFrames），别的单格沿用参数边与 meta 回退。
 * 通用臂里一张图只出现在一个格：已经在单格里的那条边，列表格不再显示。
 */
export function resolveNodeAssetSlotValues({
  node,
  nodes,
  edges,
  meta,
  archMode,
  slotReachByKey,
  imageUrlSlots,
  arraySlots,
  sourceVideoSlot,
  frameFallback = false,
}: {
  node: GenerationCanvasNode
  nodes: GenerationCanvasNode[]
  edges: GenerationCanvasEdge[]
  meta: Record<string, unknown>
  archMode: ArchMode | null
  slotReachByKey: SlotReachByKey
  imageUrlSlots: readonly ImageUrlSlot[]
  arraySlots: readonly ArchetypeArraySlot[]
  sourceVideoSlot: SourceVideoSlot
  /** imageUrlSlots 是不是视频的首尾帧兜底格（没档案、模型也没声明图片参数时生成框给的那两格）。 */
  frameFallback?: boolean
}): {
  referencePlacement: ResolvedPlacement
  firstFrameSlotKey: string | undefined
  arrayOccupiedByKey: Map<string, number>
  assetValuesByKey: Record<string, string | string[]>
  parameterAssignments: ParameterReferenceAssignment[]
  /** 单帧格接着线、还没有图可摆的那几格（按槽 key）。 */
  frameLinksByKey: Record<string, FrameLink>
  /** 首尾帧格里那张来自哪个源节点（× 断边、对调跟着边走）；上传的 / 空的 → undefined。 */
  slotEdgeSource: (slot: ImageUrlSlot) => string | undefined
} {
  const resolvedFillUrlsByMetaKey = new Map<string, string[]>()
  let firstFrameSlotKey: string | undefined
  const arrayOccupiedByKey = new Map<string, number>()

  const arm = nodeReferenceArm(node.meta).kind
  const placement: ResolvedPlacement = resolveReferencePlacement(node, nodes, edges, {
    capOf: (slot) => {
      const storage = referenceSlotStorage(slot)
      const reach = storage ? slotReachByKey[storage.metaKey] : undefined
      return reach === 'none' ? 0 : reach === 'single' ? 1 : undefined
    },
  })
  const parameterAssignments = resolveParameterReferenceAssignments(node, nodes, edges, [...imageUrlSlots])
  const genericFrames = arm === 'generic' && frameFallback ? resolveGenericFrames(node, { nodes, edges }) : null
  const frameOf = (slot: ImageUrlSlot): GenericFrameSource | null | undefined =>
    !genericFrames ? undefined : slot.group === 'first_frame' ? genericFrames.first : slot.group === 'last_frame' ? genericFrames.last : undefined
  const isGenericFrameCell = (slot: ImageUrlSlot) => Boolean(genericFrames) && (slot.group === 'first_frame' || slot.group === 'last_frame')

  // 通用臂：已经显示在单格里的边（首尾帧格问 genericFrames，别的单格问参数认领），列表格里不再出现第二次；
  // 尾帧接力的视频边只当首帧来源、从不当参考视频发，也不进列表格。
  const shownInSingle = new Set<string>()
  if (arm === 'generic') {
    for (const { slot, edge } of parameterAssignments) if (edge && !isGenericFrameCell(slot)) shownInSingle.add(edge.source)
    for (const frame of [genericFrames?.first, genericFrames?.last]) if (frame?.edgeId && frame.sourceNodeId) shownInSingle.add(frame.sourceNodeId)
    const relaySource = genericFrames?.relayEdgeId ? edges.find((edge) => edge.id === genericFrames.relayEdgeId)?.source : undefined
    if (relaySource) shownInSingle.add(relaySource)
  }
  const resolvedSlots: ResolvedReferenceSlot[] = shownInSingle.size
    ? placement.slots.map((slot) => ({ ...slot, fills: slot.fills.filter((fill) => fill.origin.type !== 'edge' || !shownInSingle.has(fill.origin.sourceNodeId)) }))
    : placement.slots
  // 被明确的首 / 尾帧边盖住、这次不发的单格图：留在参考行里淡显「未用到」（不凭空消失，断开那条边它回到格里）。
  const referencePlacement: ResolvedPlacement = {
    ...placement,
    slots: resolvedSlots,
    unused: genericFrames?.covered.length ? [...placement.unused, ...genericFrames.covered] : placement.unused,
  }

  const taggedSlot = firstFrameTaggedSlot(resolvedSlots)
  for (const rs of resolvedSlots) {
    const storage = referenceSlotStorage({ kind: rs.slotKind })
    if (!storage) continue
    resolvedFillUrlsByMetaKey.set(storage.metaKey, rs.fills.map((f) => f.url).filter((u): u is string => Boolean(u)))
    arrayOccupiedByKey.set(storage.metaKey, rs.fills.length)
    if (rs === taggedSlot) firstFrameSlotKey = storage.metaKey
  }

  const assetValuesByKey: Record<string, string | string[]> = {}
  for (const s of imageUrlSlots) {
    if (archMode && resolvedFillUrlsByMetaKey.has(s.key)) {
      assetValuesByKey[s.key] = resolvedFillUrlsByMetaKey.get(s.key)![0] || ''
      continue
    }
    if (isGenericFrameCell(s)) {
      const frame = frameOf(s)
      const thumbNode = frame?.sourceNodeId ? nodes.find((n) => n.id === frame.sourceNodeId) : undefined
      assetValuesByKey[s.key] = (thumbNode ? resultPreviewUrl(thumbNode) : '') || frame?.url || ''
      continue
    }
    const edgeSource = parameterAssignments.find((assignment) => assignment.slot.key === s.key)?.edge?.source
    const nodeRef = edgeSource || getSlotNodeRef(meta, s.key)
    const thumbNode = nodeRef ? nodes.find((n) => n.id === nodeRef) : undefined
    assetValuesByKey[s.key] = edgeSource
      ? resultPreviewUrl(thumbNode)
      : (thumbNode ? resultPreviewUrl(thumbNode) : null) || getSlotThumbUrl(meta, s.key, nodes) || readMeta(meta, s.key) || ''
  }
  for (const s of arraySlots) {
    assetValuesByKey[s.metaKey] = resolvedFillUrlsByMetaKey.get(s.metaKey) ?? readArchetypeArray(meta, s.metaKey)
  }
  if (sourceVideoSlot) {
    assetValuesByKey[sourceVideoSlot.metaKey] =
      resolvedFillUrlsByMetaKey.get(sourceVideoSlot.metaKey)?.[0] || readMeta(meta, sourceVideoSlot.metaKey) || ''
  }
  const slotEdgeSource = (slot: ImageUrlSlot): string | undefined => isGenericFrameCell(slot)
    ? (frameOf(slot)?.edgeId ? frameOf(slot)?.sourceNodeId : undefined)
    : parameterAssignments.find((assignment) => assignment.slot.key === slot.key)?.edge?.source

  const frameLinksByKey = linkedFrameSlots({ node, edges, imageUrlSlots, resolvedSlots, frameOf, assetValuesByKey })

  return {
    frameLinksByKey,
    referencePlacement,
    firstFrameSlotKey,
    arrayOccupiedByKey,
    assetValuesByKey,
    parameterAssignments,
    slotEdgeSource,
  }
}

/**
 * 接了线但还没有图（尾帧接力待抽帧 / 源节点没出好）的首 / 尾帧格：不能画成空的「+」。
 * 档案臂问落槽结果（与发送同一份）；通用臂问通用臂自己的首尾帧判据和进来的首 / 尾帧边。
 */
function linkedFrameSlots({ node, edges, imageUrlSlots, resolvedSlots, frameOf, assetValuesByKey }: {
  node: GenerationCanvasNode
  edges: GenerationCanvasEdge[]
  imageUrlSlots: readonly ImageUrlSlot[]
  resolvedSlots: readonly ResolvedReferenceSlot[]
  /** 通用臂首 / 尾帧格里是谁；不是那两格 → undefined。 */
  frameOf: (slot: ImageUrlSlot) => GenericFrameSource | null | undefined
  assetValuesByKey: Record<string, string | string[]>
}): Record<string, FrameLink> {
  const links: Record<string, FrameLink> = {}
  const linkFor = (sourceNodeId: string, semantic?: string): FrameLink | undefined => {
    const edge = edges.find((e) => e.source === sourceNodeId && e.target === node.id && (!semantic || e.mode === semantic))
    return edge && { sourceNodeId, edgeId: edge.id }
  }
  for (const slot of imageUrlSlots) {
    let link: FrameLink | undefined
    const frame = frameOf(slot)
    if (frame !== undefined) {
      if (frame?.url) continue
      const waiting = edges.find((e) => e.target === node.id && e.mode === slot.group)
      link = frame?.sourceNodeId ? linkFor(frame.sourceNodeId) : waiting && linkFor(waiting.source, slot.group)
    } else {
      if (assetValuesByKey[slot.key]) continue
      const fill = resolvedSlots.find((rs) => referenceSlotStorage({ kind: rs.slotKind })?.metaKey === slot.key)?.fills[0]
      if (fill && !fill.url && fill.origin.type === 'edge') link = linkFor(fill.origin.sourceNodeId, fill.origin.semantic)
    }
    if (!link) continue
    links[slot.key] = link
    assetValuesByKey[slot.key] = ''
  }
  return links
}
