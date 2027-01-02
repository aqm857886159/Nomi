import type { PresentationTarget } from '../../../../../electron/shared/agentCapabilities/generationPlanSchemas'
import { CANDIDATE_META_KEYS } from '../../../generationCanvas/agent/candidateNodeMeta'
import { LEGACY_OMITTED_SHOT_KIND } from '../../../../../electron/shared/storyboard/storyboardPlan'
import { LEGACY_KEYFRAME_FRAME_ID, openingGeneratedFrame, shotFrameById } from '../../../../../electron/shared/storyboard/shotFrames'
import type { GenerationCanvasNode } from '../../../generationCanvas/model/generationCanvasTypes'
import type { PlanAnchor, PlanShot, StoryboardPlan } from '../../../generationCanvas/agent/storyboardPlan'
import { compileShotOutbound, isVisualAnchor } from '../../../generationCanvas/agent/storyboardPromptCompiler'
import { parseNomiLocalAssetUrl } from '../../../../media/nomiLocalAssetUrl'
import { renderShotNodePrompt, stableShotId } from '../../../generationCanvas/agent/storyboardPlan'

/**
 * 分镜表 ↔ 画布节点的**绑定层**（纯函数，v5 B）：表是节点的表格表示版，绑定键落在节点 meta 里
 * （落画布时由 storyboardPlan 转换器写入，随项目持久化、重启仍在）——
 * - 镜行 ↔ 节点：`meta.storyboardDesignId × meta.shotId × kind`（首帧图节点另带 `meta.storyboardKeyframe`）；
 * - 参考卡 ↔ 节点：`meta.storyboardDesignId × meta.anchorId`（B 起写入；旧落的卡回退
 *   `meta.referenceSheet + title === anchor.name` 匹配，不丢老项目）。
 * 「基于此生成变体」会复制出同绑定键的新节点（regeneratedFrom 血缘）——绑定优先认**原节点**，
 * 变体是画布上的分支产物，不抢表行的身份。
 */

function metaOf(node: GenerationCanvasNode): Record<string, unknown> {
  const meta = node.meta
  return meta && typeof meta === 'object' && !Array.isArray(meta) ? (meta as Record<string, unknown>) : {}
}

function belongsToDesign(node: GenerationCanvasNode, designId: string): boolean {
  return Boolean(designId) && metaOf(node).storyboardDesignId === designId
}

/** 同键多节点（变体复制）时优先无 regeneratedFrom 的原节点，其次第一个匹配。 */
function preferOriginal(matches: GenerationCanvasNode[]): GenerationCanvasNode | null {
  return matches.find((node) => !node.regeneratedFrom) ?? matches[0] ?? null
}

/** 该镜行绑定的画布主节点（图片镜/视频镜本体；首帧图节点不算）。 */
function shotNodes(
  nodes: readonly GenerationCanvasNode[],
  designId: string,
  shot: Pick<PlanShot, 'shotId' | 'index' | 'shotKind'>,
) {
  const shotId = stableShotId(shot)
  const kind = shot.shotKind ?? LEGACY_OMITTED_SHOT_KIND
  return nodes.filter((node) => {
    const meta = metaOf(node)
    return node.kind === kind && belongsToDesign(node, designId) && meta.shotId === shotId
      && meta.storyboardKeyframe !== true && typeof meta.storyboardFrameId !== 'string'
      && !node.regeneratedFrom && !node.derivedFrom
  })
}

export function findShotNode(...args: Parameters<typeof shotNodes>): GenerationCanvasNode | null {
  return preferOriginal(shotNodes(...args))
}

// A quote or a write receipt must never pick a winner among competing originals.
function uniqueOwner(matches: GenerationCanvasNode[], designId: string, shotId: string) {
  if (matches.length !== 1) return undefined
  const [node] = matches
  const { productionRunId, productionShotId } = metaOf(node)
  if ((productionRunId && productionRunId !== designId) || (productionShotId && productionShotId !== shotId)) return undefined
  return node
}

export function findUniqueShotNode(...args: Parameters<typeof shotNodes>) {
  return uniqueOwner(shotNodes(...args), args[1], stableShotId(args[2]))
}

const anchorOriginals = (nodes: readonly GenerationCanvasNode[], designId: string, anchor: PlanAnchor) =>
  nodes.filter(node => belongsToDesign(node, designId) && metaOf(node).anchorId === anchor.id
    && !node.regeneratedFrom && !node.derivedFrom && metaOf(node).storyboardKeyframe !== true)

export function findUniqueAnchorNode(nodes: readonly GenerationCanvasNode[], designId: string, anchor: PlanAnchor) {
  const owner = uniqueOwner(anchorOriginals(nodes, designId, anchor), designId, anchor.id)
  return owner && findAnchorNode(nodes, designId, anchor) === owner ? owner : undefined
}

/** 这一行在画布上的主卡。正常只有一张；他复制过就不止一张。 */
export const originalCards = (nodes: readonly GenerationCanvasNode[], designId: string, row: { kind: 'shot'; shot: PlanShot } | { kind: 'anchor'; anchor: PlanAnchor }) =>
  row.kind === 'shot' ? shotNodes(nodes, designId, row.shot) : anchorOriginals(nodes, designId, row.anchor)

export function presentationTarget(shotId: string, node: GenerationCanvasNode): PresentationTarget {
  const prior = node.meta?.[CANDIDATE_META_KEYS.candidateRevision]
  return { shotId, nodeId: node.id, ...(typeof prior === 'number' ? { prior } : {}),
    ...(node.result?.id ? { resultId: node.result.id } : {}),
    ...(node.result?.versionNo !== undefined ? { versionNo: node.result.versionNo } : {}) }
}

/** 一次收齐本方案仍有结果、进度或撤销记录的画面编号。删格不等于删画布卡。 */
export function reservedFrameIdsByShot(
  designId: string, nodes: readonly GenerationCanvasNode[], past: readonly { before: StoryboardPlan }[] = [],
): ReadonlyMap<string, ReadonlySet<string>> {
  const result = new Map<string, Set<string>>()
  const reserve = (shotId: string, id: string) => {
    const ids = result.get(shotId) ?? new Set<string>()
    ids.add(id)
    result.set(shotId, ids)
  }
  for (const node of nodes) {
    if (!belongsToDesign(node, designId)) continue
    const { shotId, storyboardFrameId, storyboardKeyframe } = metaOf(node)
    if (typeof shotId !== 'string') continue
    if (typeof storyboardFrameId === 'string') reserve(shotId, storyboardFrameId)
    else if (storyboardKeyframe === true) reserve(shotId, LEGACY_KEYFRAME_FRAME_ID)
  }
  for (const entry of past) {
    for (const shot of entry.before.shots) {
      for (const frame of shot.frames ?? []) reserve(stableShotId(shot), frame.id)
    }
  }
  return result
}

/** 按 `storyboardDesignId × shotId × storyboardFrameId` 绑定该镜某张生成画面的画布节点；兼容无 `storyboardFrameId` 的旧首帧节点。 */
export function findShotFrameNode(
  nodes: readonly GenerationCanvasNode[],
  designId: string,
  shot: PlanShot,
  frameId: string,
): GenerationCanvasNode | null {
  const shotId = stableShotId(shot)
  const byFrameId = preferOriginal(nodes.filter((node) => {
    const meta = metaOf(node)
    return belongsToDesign(node, designId) && meta.shotId === shotId && meta.storyboardFrameId === frameId
  }))
  if (byFrameId) return byFrameId
  // 旧首帧读入时已固定为 frame-1。调序或删后再加不能把旧节点转给第一格的新主人。
  if (frameId !== LEGACY_KEYFRAME_FRAME_ID) return null
  return preferOriginal(nodes.filter((node) => {
    const meta = metaOf(node)
    return belongsToDesign(node, designId) && meta.shotId === shotId
      && meta.storyboardKeyframe === true && meta.storyboardFrameId === undefined
  }))
}

/** 只允许把确认过的帧交给执行器。落图返回的 id 也可能来自旧卡的幂等命中。 */
export function requireLandedFrameId(
  nodes: readonly GenerationCanvasNode[],
  designId: string,
  shot: PlanShot,
  frameId: string,
  nodeId: string | undefined,
): string {
  const bound = findShotFrameNode(nodes, designId, shot, frameId)
  if (!nodeId || bound?.id !== nodeId || bound.kind !== 'image') {
    throw new Error('materialize failed: shot frame identity mismatch')
  }
  return nodeId
}

/** 该镜行（图片+视频模式）绑定的生成首帧图节点。 */
export function findShotKeyframeNode(
  nodes: readonly GenerationCanvasNode[],
  designId: string,
  shot: PlanShot,
): GenerationCanvasNode | null {
  const frame = openingGeneratedFrame(shot)
  return findShotFrameNode(nodes, designId, shot, frame?.id ?? LEGACY_KEYFRAME_FRAME_ID)
}

/** 反过来找：这张卡是哪份分镜的哪一镜。 */
export function shotOfNode<Design extends { id: string; plan: StoryboardPlan }>(
  node: GenerationCanvasNode,
  designs: readonly Design[],
): { design: Design; shot: PlanShot } | null {
  const { storyboardDesignId, shotId } = metaOf(node)
  const design = designs.find((candidate) => candidate.id === storyboardDesignId)
  const shot = design?.plan.shots.find((candidate) => stableShotId(candidate) === shotId)
  return design && shot ? { design, shot } : null
}

/** 这一镜已经写好、该落在这张卡上的字；首帧图卡是首帧那段。查不到是哪一镜就是空的。 */
export function shotPromptOfNode(node: GenerationCanvasNode, designs: readonly { id: string; plan: StoryboardPlan }[]): string {
  const bound = shotOfNode(node, designs)
  if (!bound) return ''
  const { storyboardFrameId, storyboardKeyframe } = metaOf(node)
  const id = typeof storyboardFrameId === 'string' ? storyboardFrameId
    : storyboardKeyframe === true ? LEGACY_KEYFRAME_FRAME_ID : null
  if (!id) return renderShotNodePrompt(bound.design.plan, bound.shot)
  if (shotFrameById(bound.shot, id)?.source.kind !== 'generate') return ''
  return compileShotOutbound(bound.shot, { kind: 'frame', frameId: id }).prompt
}

/** 该参考卡绑定的画布节点（B 起按 meta.anchorId；旧项目回退 referenceSheet + 同名匹配）。 */
export function findAnchorNode(
  nodes: readonly GenerationCanvasNode[],
  designId: string,
  anchor: PlanAnchor,
): GenerationCanvasNode | null {
  return preferOriginal(anchorCandidates(nodes, designId, anchor))
}

function anchorCandidates(nodes: readonly GenerationCanvasNode[], designId: string, anchor: PlanAnchor) {
  const byId = nodes.filter(node => belongsToDesign(node, designId) && metaOf(node).anchorId === anchor.id)
  if (byId.length) return byId
  const name = anchor.name.trim()
  if (!name) return []
  return nodes.filter((node) => {
    const meta = metaOf(node)
    return belongsToDesign(node, designId) && meta.referenceSheet === true && meta.anchorId === undefined && node.title.trim() === name
  })
}

function projectImage(url: string | undefined, projectId: string | null | undefined, includeImports = false): string | null {
  const target = parseNomiLocalAssetUrl(url)
  return url && !/[?#]/.test(url) && projectId && target?.projectId === projectId
    && (target.relativePath.startsWith('assets/generated/') || (includeImports && target.relativePath.startsWith('assets/imported/')))
    ? url : null
}

/** 静态原图只供预览和显式选用，没有可写节点，也不是一次新出图。 */
export function storedAnchorImage(anchor: PlanAnchor, projectId: string | null | undefined): string | null {
  return anchor.referenceKind === 'image' && !anchor.referenceSourceNodeId ? projectImage(anchor.referenceUrl, projectId, true) : null
}

/** 保留镜头绑定与锚本身的输入。只固定源方案的主图，不复制节点、任务、历史或生成权限。 */
export function copyStoryboardPlan(
  source: { id: string; plan: StoryboardPlan },
  canvas: { projectId: string | null; isReady: boolean; nodes: readonly GenerationCanvasNode[] },
): StoryboardPlan | null {
  const plan = structuredClone(source.plan)
  for (const anchor of plan.anchors) {
    if (!isVisualAnchor(anchor)) continue
    const candidates = anchorCandidates(canvas.nodes, source.id, anchor)
    if (!candidates.length) continue
    const originals = candidates.filter(node => !node.regeneratedFrom && !node.derivedFrom)
    const node = originals.length === 1 ? originals[0] : undefined
    // 找不到唯一归属时，不能用同名卡或变体的图，也不把在途、可找回或已有结果的卡复制成空卡。
    if (!node || (!metaOf(node).anchorId && plan.anchors.filter(a => a.name.trim() === anchor.name.trim()).length !== 1)) {
      if (candidates.some(hasPendingOrExistingImage)) return null
      continue
    }
    if (!hasPendingOrExistingImage(node)) continue
    const url = canvas.isReady && node.kind === 'image' && node.result?.type === 'image'
      ? projectImage(node.result.url, canvas.projectId) : null
    if (!url) return null
    anchor.referenceUrl = url
    anchor.referenceKind = 'image'
    delete anchor.referenceSourceNodeId
  }
  return plan
}

function hasPendingOrExistingImage(node: GenerationCanvasNode): boolean {
  return Boolean(node.result || node.history?.length || node.status === 'success' || node.status === 'queued' || node.status === 'running' || node.status === 'recoverable')
}

/** 已建节点的镜数（方案卡「已建 N 镜」与 committed 语义的 derive 源）。 */
export function materializedShotIds(nodes: readonly GenerationCanvasNode[], designId: string): Set<string> {
  const ids = new Set<string>()
  for (const node of nodes) {
    const meta = metaOf(node)
    if (belongsToDesign(node, designId) && typeof meta.shotId === 'string' && meta.storyboardKeyframe !== true) {
      ids.add(meta.shotId)
    }
  }
  return ids
}

/**
 * 方案「已落画布」的 v5 语义：**至少一镜已建节点**（derive 自画布，节点删光即回草稿——诚实）。
 * 旧项目（确认落画布时代、节点 meta 无 designId 可查）回退存量 committed 标记。
 */
export function designCommittedNow(
  design: { id: string; committed: boolean },
  nodes: readonly GenerationCanvasNode[],
): boolean {
  return materializedShotIds(nodes, design.id).size > 0 || design.committed
}
