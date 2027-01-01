import { canFitReferenceEdge, resolveReferencePlacement, tailModeWhenFirstHoldsUpload } from '../runner/referenceSlots'
import type { ArchetypeReferenceSlotKind } from '../../../../electron/shared/modelArchetypes'
import { effectiveArchetypeModeWithUpload } from '../nodes/controls/archetypeMeta'
import type { GenerationCanvasEdge, GenerationCanvasEdgeMode, GenerationCanvasNode } from './generationCanvasTypes'
import { acceptsParameterReferenceSource, nextParameterReferenceKey, readParameterReferenceSlots } from './parameterReferenceSlots'
import { isTextPromptEdge, selectConnectionEdgeMode, validateReferenceEdge, type EdgeSkipReason } from '../agent/referenceEdgeCapability'
import { genericReferenceLayout, nodeReferenceArm } from '../runner/nodeReferenceLayout'

/** Manual, group and explicit-slot connections share declaration-based capacity and media validation. */
export function resolveCanvasReferenceConnection(
  source: GenerationCanvasNode,
  target: GenerationCanvasNode,
  nodes: readonly GenerationCanvasNode[],
  edges: readonly GenerationCanvasEdge[],
  requestedMode?: GenerationCanvasEdgeMode,
  requestedKey?: string,
): { ok: true; mode: GenerationCanvasEdgeMode; targetParamKey?: string } | { ok: false; reason: EdgeSkipReason } {
  const slots = readParameterReferenceSlots(target.meta)
  if (slots.length) {
    if (!requestedKey && isTextPromptEdge(source, target, requestedMode)) return { ok: true, mode: 'reference' }
    const key = requestedKey ?? nextParameterReferenceKey(target, nodes, edges, source.id, requestedMode)
    const slot = slots.find((candidate) => candidate.key === key)
    if (!slot || !acceptsParameterReferenceSource(slot, source, requestedMode)) return { ok: false, reason: 'unsupported_reference' }
    return { ok: true, mode: requestedMode ?? slot.group, targetParamKey: slot.key }
  }
  if (requestedKey) return { ok: false, reason: 'unsupported_reference' }
  const mode = requestedMode ?? tailModeWhenFirstHoldsUpload(source, target, nodes, edges) ?? selectConnectionEdgeMode(source, target, nodes, edges)
  const verdict = validateReferenceEdge(source, target, mode)
  if (!verdict.ok) return verdict
  const existing = edges.some((edge) => edge.source === source.id && edge.target === target.id && edge.mode === mode)
  if (!existing && !isTextPromptEdge(source, target, mode) && !canFitReferenceEdge(source, target, nodes, edges, mode)) return { ok: false, reason: 'unsupported_reference' }
  return { ok: true, mode }
}

/** 直接建线（「+」选卡、助手）没指定是哪一帧时记什么。和拖线读同一个判断。 */
export function resolvePlainEdgeMode(
  source: GenerationCanvasNode | undefined,
  target: GenerationCanvasNode | undefined,
  nodes: readonly GenerationCanvasNode[],
  edges: readonly GenerationCanvasEdge[],
  requestedMode?: GenerationCanvasEdgeMode,
): GenerationCanvasEdgeMode {
  const mode = requestedMode ?? 'reference'
  return mode === 'reference' && source && target ? tailModeWhenFirstHoldsUpload(source, target, nodes, edges) ?? mode : mode
}

export type MentionMediaKind = 'image' | 'video' | 'audio'

/** @ 能落的槽：每种媒体只有一种「参考」槽。chip 编号（mentionCandidates.currentReferenceMedia）按同一张表读。 */
export const MENTION_SLOT_BY_MEDIA: Record<MentionMediaKind, ArchetypeReferenceSlotKind> = {
  image: 'image_ref',
  video: 'video_ref',
  audio: 'audio_ref',
}

export type MentionReferencePlan =
  | { ok: true; edgeMode: 'reference' | 'character_ref' }
  | { ok: false; reason: 'unsupported' | 'blocked_by_frame_edges' }
  | { ok: false; reason: 'full'; max: number }

/**
 * 在提示词里 @ 一个素材，它该落在哪——@ 的唯一规则（2026-09-25 用户：「用 @ 的时候应该是参考图模式，不是首尾帧的逻辑」）。
 *
 * @ 的意思是「参考这个」（「以 @图片1 的人物走向 @图片2」），所以只落参考槽，**永远不建首帧 / 尾帧边**。
 * 673e6c5f4（2026-08-28，给 @ 加视频 / 音频时）把 @ 接到了拖线的 selectConnectionEdgeMode 上，
 * 于是图生视频里第 1、2 张 @ 成了首帧 / 尾帧边，@ 视频进了「待抽帧」的首帧槽、编号为空、chip 不出、边还留着。
 * 拖线（把手连线）的首尾帧规则不走这里、不变。
 *
 * - 落哪一格按「@ 进来之后的输入」现算摆法（不写方式进节点，方式在发送时按输入现算）；
 * - 节点连着首帧 / 尾帧边、@ 进来之后的摆法却没有首帧格（首帧要被挪去当参考）→ 明说被首尾帧挡着，不悄悄改掉人连的首帧；
 * - 那个摆法没有对应参考槽 → 不支持；
 * - 放满了 → 明说上限，调用方不建边、不写上传。
 * 哪一臂问 nodeReferenceArm：没档案（没选模型 / 中转）→ 通用列表格，不设上限，也没有「摆法变了把首帧挪走」这回事；
 * ComfyUI → 只认工作流声明的参数槽，@ 不落（以前建了边又读不回来、撤回后报「放满了」）。
 */
export function resolveMentionReference(
  target: GenerationCanvasNode,
  nodes: readonly GenerationCanvasNode[],
  edges: readonly GenerationCanvasEdge[],
  mediaKind: MentionMediaKind,
): MentionReferencePlan {
  const slotKind = MENTION_SLOT_BY_MEDIA[mediaKind]
  const arm = nodeReferenceArm(target.meta)
  if (arm.kind === 'declared-only') return { ok: false, reason: 'unsupported' }
  const layout = arm.kind === 'archetype'
    ? effectiveArchetypeModeWithUpload(arm.archetype, target, { nodes, edges }, mediaKind).mode
    : genericReferenceLayout(target.kind)
  const hasFrameEdges = arm.kind === 'archetype'
    && edges.some((edge) => edge.target === target.id && (edge.mode === 'first_frame' || edge.mode === 'last_frame'))
  const keepsFrames = layout.slots.some((slot) => slot.kind === 'first_frame' || slot.kind === 'last_frame')
  if (hasFrameEdges && (!keepsFrames || !layout.slots.some((slot) => slot.kind === slotKind))) return { ok: false, reason: 'blocked_by_frame_edges' }
  if (!layout.slots.some((slot) => slot.kind === slotKind)) return { ok: false, reason: 'unsupported' }
  const slot = resolveReferencePlacement(target, nodes as GenerationCanvasNode[], edges as GenerationCanvasEdge[], { layout }).slots
    .find((candidate) => candidate.slotKind === slotKind)
  if (!slot) return { ok: false, reason: 'unsupported' }
  if (slot.max !== undefined && slot.fills.length >= slot.max) return { ok: false, reason: 'full', max: slot.max }
  const characterIndexed = mediaKind === 'image'
    && layout.slots.some((candidate) => candidate.kind === 'image_ref' && Boolean(candidate.characterIndexed))
  return { ok: true, edgeMode: characterIndexed ? 'character_ref' : 'reference' }
}
