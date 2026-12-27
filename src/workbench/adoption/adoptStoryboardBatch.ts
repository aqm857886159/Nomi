import { readShotDialogue } from '../../../electron/shared/storyboard/shotDialogue'
import { isTimelineTransitionType } from '../../../electron/shared/timeline/transitionTypes'
import { buildGenerationNodeTimelineClip } from '../timeline/buildGenerationNodeTimelineClip'
import type { PlaceInOrder, UntimedCaption } from '../timeline/kernel/timelineOrder'
import type { TimelineState, TimelineTransition } from '../timeline/timelineTypes'
import type { GenerationCanvasNode } from '../generationCanvas/model/generationCanvasTypes'
import type { StoryboardTimelineUnit } from '../generationCanvas/agent/storyboardTimelinePlan'
import type { PreviewAspectRatio } from '../workbenchTypes'
import { capabilityOfAdoptedNode, trackTimelineAdopted } from './adoptGenerationNode'
import { applyAdoption } from './adoptionApply'
import { contractHashOfResult, proposalKeyForBatch, runIdOfNode, timelineRevisionOf } from './adoptionProposalKey'
import { lookupAdoptionProposal, proposalIsLanded, registerAdoptionProposal } from './adoptionProposalRegistry'
import { createWorkbenchAdoptionPorts } from './adoptionStorePorts'
import type { AdoptionApplyPorts, AdoptionOutcome } from './adoptionTypes'

/**
 * 批量采纳：**整批按分镜顺序排进时间轴**（Master Plan §5.1 E1 的批量版）。
 *
 * 收敛掉的旧路径：`sendStoryboardToTimeline.ts` 的 `placeUnitsSequentially`——
 * 那是个「算一个写一个」的循环，两个后果：
 *  ① 第 N 个算失败时前 N-1 个已经落轴了（半落的轴，没人告诉用户）；
 *  ② 每个 clip 压一层撤销栈，12 个镜头要按 12 次 Cmd+Z。
 * 这里改成「全算完 → 一次写 → 一层栈」，两个问题一起消失。
 *
 * 排序仍由既有纯规划器 `planStoryboardTimeline` 负责（shotIndex 镜序），本模块不重排——
 * 采纳桥管的是「怎么落」，不是「谁先谁后」。
 */

type AdoptStoryboardBatchOptions = {
  /** 已按镜序排好的单位（来自 planStoryboardTimeline）。 */
  units: readonly StoryboardTimelineUnit[]
  /** 规划阶段就跳过的单位（没生成画面等），原样透传进回执。 */
  skipped?: Array<{ nodeId: string; reason: string }>
  readNodes: () => readonly GenerationCanvasNode[]
  ports?: AdoptionApplyPorts
  /** 这份分镜要的画幅，和排镜头同一步换上。 */
  aspect?: PreviewAspectRatio
}

/** 轴上已落 clip 的 sourceNodeId 集合。 */
function timelineSourceNodeIds(timeline: TimelineState): Set<string> {
  const ids = new Set<string>()
  for (const track of timeline.tracks) {
    for (const clip of track.clips) {
      if (clip.sourceNodeId) ids.add(clip.sourceNodeId)
    }
  }
  return ids
}

/**
 * append 幂等：把已在轴上的单位（按 sourceNodeId）滤掉。
 * 选「跳过」而非「替换」——arrange 是「追加整条故事板到末尾」的语义（用户拍板），
 * 重复触发不该把已排好（可能用户已手动调过位/裁过）的 clip 再复制一份到末尾。
 */
export function partitionUnitsByTimelinePresence<T extends { nodeId: string }>(
  units: ReadonlyArray<T>,
  presentSourceNodeIds: ReadonlySet<string>,
): { kept: T[]; skipped: Array<{ nodeId: string; reason: string }> } {
  const kept: T[] = []
  const skipped: Array<{ nodeId: string; reason: string }> = []
  for (const unit of units) {
    if (presentSourceNodeIds.has(unit.nodeId)) skipped.push({ nodeId: unit.nodeId, reason: 'already_on_timeline' })
    else kept.push(unit)
  }
  return { kept, skipped }
}

/** Prefer an authored subtitle; the spoken words are the honest fallback when no subtitle was supplied. */
export function storyboardCaptionText(node: { meta?: Record<string, unknown> }): string | undefined {
  const meta = node.meta || {}
  for (const value of [meta.subtitle, readShotDialogue(meta.dialogue)?.words]) {
    if (typeof value === 'string' && value.trim()) return value.trim()
  }
  return undefined
}

/** 镜头自带的那条字幕。占满它的片段，所以从第几帧到第几帧由落轨的一方填。 */
export function storyboardCaption(node: { id: string; meta?: Record<string, unknown> }): UntimedCaption | undefined {
  const text = storyboardCaptionText(node)
  return text === undefined ? undefined
    : { id: `storyboard-caption-${node.id.replace(/[^A-Za-z0-9._-]+/g, '-')}`, sourceNodeId: node.id, text, style: 'caption' }
}

export function storyboardTransition(
  node: { meta?: Record<string, unknown> },
): Omit<TimelineTransition, 'fromClipId' | 'toClipId'> | undefined {
  const raw = node.meta?.transition
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined
  const record = raw as Record<string, unknown>
  const type = record.type
  if (!isTimelineTransitionType(type)) return undefined
  const durationFrames = Number.isInteger(record.durationFrames) && Number(record.durationFrames) > 0
    ? Number(record.durationFrames)
    : undefined
  return { type, ...(durationFrames ? { durationFrames } : {}) }
}

/** 每镜落点明细：供 Agent 向用户复述「镜 N 用视频 / 用关键帧占位、落在第几帧」。 */
type BatchPlacedItem = {
  nodeId: string
  clipId: string
  trackType: string
  startFrame: number
  role: StoryboardTimelineUnit['role']
}

export type BatchAdoptionResult = AdoptionOutcome & {
  /** 规划总数（含被跳过的），给回执文案用。 */
  total?: number
  /** 本次落点明细。幂等重放/stale 时为空数组（因为这次没落任何东西）。 */
  placedItems?: BatchPlacedItem[]
}

/** 提案的键里，一镜用哪份产物。 */
function keyUnitOf(node: GenerationCanvasNode | undefined) {
  if (!node?.result?.url) return []
  const { id, createdAt } = node.result
  return [{ nodeId: node.id, artifactId: id, artifactVersion: String(createdAt), contractHash: contractHashOfResult(node.result), runId: runIdOfNode(node) }]
}

export async function adoptStoryboardBatch(options: AdoptStoryboardBatchOptions): Promise<BatchAdoptionResult> {
  const ports = options.ports || createWorkbenchAdoptionPorts()
  const readNodes = options.readNodes
  const total = options.units.length
  const planSkipped = [...(options.skipped || [])]

  const timeline = ports.readTimeline()
  const baseRevision = timelineRevisionOf(timeline)
  const baseFps = timeline.fps
  const nodesAtRequest = readNodes()
  // 先查整批身份，再按 sourceNodeId 去重。否则第二次点「一键拼片」时，旧实现会
  // 先看到所有镜头都已在轴上，直接返回 nothing_to_adopt，丢掉了原 Proposal。
  // 这里允许自身上一次 apply 造成的 revision 变化走 replay；真正的外部轴编辑仍 stale。
  const requestKeyUnits = options.units.flatMap((unit) => keyUnitOf(nodesAtRequest.find((candidate) => candidate.id === unit.nodeId)))
  if (requestKeyUnits.length > 0) {
    const requestLookup = lookupAdoptionProposal(proposalKeyForBatch(requestKeyUnits, timeline), timeline)
    if (requestLookup.kind === 'replay') {
      return { status: 'applied', proposal: requestLookup.proposal, replayed: true, total }
    }
    if (requestLookup.kind === 'stale' && proposalIsLanded(requestLookup.proposal, timeline)) {
      return { status: 'applied', proposal: requestLookup.proposal, replayed: true, total }
    }
    if (requestLookup.kind === 'stale') return { status: 'stale', proposal: requestLookup.proposal, total }
    if (requestLookup.kind === 'needs_attention') {
      return { status: 'needs_attention', proposal: requestLookup.proposal, reason: 'artifact_version_changed', total }
    }
  }
  const { kept, skipped: alreadyPlaced } = partitionUnitsByTimelinePresence(
    options.units,
    timelineSourceNodeIds(timeline),
  )
  const skipped = [...planSkipped, ...alreadyPlaced]
  if (kept.length === 0) return { status: 'nothing_to_adopt', skipped, total }

  // ── 阶段 ①：每一镜备好素材、字幕和到下一镜的转场（不写轴）。落在第几帧由内核算。
  const sequence: PlaceInOrder['sequence'][number][] = []
  const placedNodes: Array<{ node: GenerationCanvasNode; role: StoryboardTimelineUnit['role'] }> = []
  for (const unit of kept) {
    const node = nodesAtRequest.find((candidate) => candidate.id === unit.nodeId)
    const clip = node?.result?.url ? await buildGenerationNodeTimelineClip(node, { fps: timeline.fps }) : null
    if (!node || !clip) {
      skipped.push({ nodeId: unit.nodeId, reason: 'clip_unavailable' })
      continue
    }
    sequence.push({ clip, caption: storyboardCaption(node), transition: storyboardTransition(node) })
    placedNodes.push({ node, role: unit.role })
  }
  if (sequence.length === 0) return { status: 'nothing_to_adopt', skipped, total }

  // ── 阶段 ②：提交前复核。上面 await 期间轴的 revision / fps 或参与镜头的产物版本可能被别处改动，先验后写。
  const freshTimeline = ports.readTimeline()
  const freshNodes = readNodes()
  const key = proposalKeyForBatch(placedNodes.flatMap(({ node }) => keyUnitOf(node)), timeline)
  const nodeVersionChanged = placedNodes.some(({ node }) => {
    const freshNode = freshNodes.find((candidate) => candidate.id === node.id)
    return JSON.stringify([freshNode?.result?.url ?? null, keyUnitOf(freshNode)])
      !== JSON.stringify([node.result?.url ?? null, keyUnitOf(node)])
  })
  if (nodeVersionChanged) {
    const proposal = registerAdoptionProposal(key, 'needs_attention', { placementKind: 'batch', placedCount: 0, skipped })
    return { status: 'needs_attention', proposal, reason: 'artifact_version_changed', total }
  }
  if (timelineRevisionOf(freshTimeline) !== baseRevision || freshTimeline.fps !== baseFps) {
    const proposal = registerAdoptionProposal(key, 'stale', { placementKind: 'batch', placedCount: 0, skipped })
    return { status: 'stale', proposal, total }
  }
  const lookup = lookupAdoptionProposal(key, freshTimeline)
  if (lookup.kind === 'replay') return { status: 'applied', proposal: lookup.proposal, replayed: true, total }
  if (lookup.kind === 'stale') return { status: 'stale', proposal: lookup.proposal, total }
  if (lookup.kind === 'needs_attention') {
    return { status: 'needs_attention', proposal: lookup.proposal, reason: 'artifact_version_changed', total }
  }

  // ── 阶段 ③：一次写定，一层撤销栈。不写位置 = 接在片尾，片尾在哪由内核说。
  const applied = applyAdoption(ports, { kind: 'place', sequence }, options.aspect)
  if (applied.ok) {
    const proposal = registerAdoptionProposal(key, 'applied', {
      placementKind: 'batch',
      clipIds: applied.clipIds,
      placedCount: sequence.length,
      appliedRevision: timelineRevisionOf(applied.timeline),
      skipped,
    })
    const landed = new Map(applied.timeline.tracks.flatMap((track) => track.clips).map((clip) => [clip.id, clip]))
    const placedItems = placedNodes.map(({ node, role }, index) => {
      const clip = landed.get(applied.clipIds[index]) ?? sequence[index].clip
      trackTimelineAdopted(capabilityOfAdoptedNode(node, clip.type), 'storyboard')
      return { nodeId: node.id, clipId: clip.id, trackType: clip.type, startFrame: clip.startFrame, role }
    })
    return { status: 'applied', proposal, replayed: false, total, placedItems }
  }
  const status = applied.recovered ? 'failed' : 'needs_recovery'
  const proposal = registerAdoptionProposal(key, status, { placementKind: 'batch', placedCount: 0, skipped })
  return applied.recovered
    ? { status: 'failed', proposal, error: applied.error, total }
    : { status: 'needs_recovery', proposal, error: applied.error, total }
}
