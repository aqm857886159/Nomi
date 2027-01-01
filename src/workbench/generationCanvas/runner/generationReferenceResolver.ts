import type { GenerationCanvasEdge, GenerationCanvasNode } from '../model/generationCanvasTypes'
import type { MeasuredReference } from '../../../../electron/shared/videoCapabilities/crossFieldConstraints'
import { sortEdgesByOrder } from '../model/graphOps'
import { archetypeForNode, referenceAssetKindForNode } from '../agent/referenceEdgeCapability'
import { effectiveArchetypeMode, type ArchetypeModeResolution } from '../nodes/controls/archetypeMeta'
import { isAdmittedEdge, referenceConnections, resolveReferencePlacement } from './referenceSlots'
import type { ReferenceConnection } from './referencePlacementCore'
import { asUrl, findNodeResultUrl, resolveReferenceUrl } from './referenceUrl'
import { canvasReferenceAssets, nodeReferenceAssetId, type ReferenceAssetId, type ReferenceAssetIndex } from '../../../../electron/shared/canvas/canvasReferenceUrl'
import { resolveIndexedParameterReferenceAssignments } from '../model/parameterReferenceSlots'
import { isComfyuiVendorKey } from '../model/comfyuiVendor'
import { readParameterReferenceContract } from '../../../../electron/shared/contracts/parameterReferenceContract'
import { nodeReferenceArm } from './nodeReferenceLayout'
import { awaitedFrameToken } from '../../../../electron/shared/canvas/approvedRequest'

export type ResolvedGenerationReferences = {
  /** Live parameter-specific inputs. null reserves a pending edge without reviving stale uploaded values. */
  parameterReferenceUrls?: Record<string, string | null>
  parameterReferenceAssetIds?: Readonly<Record<string, ReferenceAssetId>>
  referenceImages: string[]
  /** 认得档案的节点：画布上连进来的东西。发送拿它和节点上传走卡上同一个落槽函数，不另排顺序。 */
  connections?: ReferenceConnection[]
  /** 连线进来的视频/音频参考（按源节点类型分流，不混进 referenceImages）。喂 omni 的 video_ref/audio_ref
   *  槽——B4 修：此前视频源 URL 漏进 referenceImages 当图片/首帧发，且 video_ref 槽只收 meta 上传。 */
  referenceVideos: string[]
  referenceAudios: string[]
  referenceDurations?: ReadonlyMap<string, MeasuredReference | null>
  referenceAssetDurations?: ReadonlyMap<ReferenceAssetId, { address: string; duration: MeasuredReference }>
  firstFrameUrl?: string
  firstFrameAssetId?: ReferenceAssetId
  firstFrameExtracted?: boolean
  lastFrameUrl?: string
  lastFrameAssetId?: ReferenceAssetId
  styleReferenceImages: string[]
  characterReferenceImages: string[]
  compositionReferenceImages: string[]
  /** 至少有一条 composition_ref 的源是 staging 站位图（image 节点 meta.stagingComposition）。
   *  → 出关键帧时给 prompt 加「构图控制+写实重渲染+禁头顶标签」后缀，避免照搬灰模 3D 外观。 */
  stagingComposition?: boolean
  /** 站位图出片时按出片机位投影出来的角色画面位置（无烧录标签时补足谁在左侧/右侧）。 */
  stagingCharacterPositions?: string[]
  /**
   * T5 尾帧接力：first_frame 边的源是 video 节点时，这里是源视频的 URL——
   * 表示「用源视频的尾帧当本节点首帧」。runController 提交生成前 await 抽帧
   * 把它换成真实图片 URL 填进 firstFrameUrl；resolver 不在此拿视频 URL/封面
   * 冒充首帧（封死 thumbnail 静默回退，audit 2026-06-12 评审必改）。
   */
  relayFromVideoUrl?: string
  relayFromVideoAssetId?: ReferenceAssetId
  /**
   * 这次按哪种方式发（effectiveArchetypeMode 按这张画布上的输入现算一次）。发送链路往下（请求组装、任务种类、@ 投影）
   * 都读这一份，不各自再算。认不出档案的节点没有。
   */
  archetypeMode?: ArchetypeModeResolution
}

/** 通用臂首 / 尾帧格里的那一张：地址（待抽帧时为空）、来自哪条边（× 断它）、源节点（缩略图取它）。 */
export type GenericFrameSource = { url: string; edgeId?: string; sourceNodeId?: string }

export type GenericFrames = {
  first: GenericFrameSource | null
  last: GenericFrameSource | null
  /** 存在单格键上、被明确的首 / 尾帧边盖住、这次不发的图：参考行淡显「未用到」，断开那条边它回到格里。 */
  covered: string[]
  /** 连成首帧的视频（尾帧接力）那条边：它只当首帧来源、从不当参考视频发，参考列表格不显示它。 */
  relayEdgeId?: string
}

/**
 * 通用臂（没档案、不是 ComfyUI：没选模型 / 自定义中转）首 / 尾帧发哪张的**唯一**判据——发送侧（resolveGenerationReferences）
 * 和参考行的首尾帧兜底格（nodeAssetSlotValues、referenceWrites）都问它，显示的 = 发的。
 * 首帧：明确连成首帧的边 → 创作者放在首帧格里的图（meta）→ 待抽帧的视频首帧边（地址空，提交前抽帧）→ 第一张普通参考图兜底
 * （明确连成尾帧的那张不算）。
 * 以前兜底的参考图排在 meta 前面：设好首帧再 @ 一个节点，发出去的首帧就被悄悄换掉（协调 12-15 定，本函数收口）。
 * 尾帧：明确连成尾帧的边 → meta（不变）。
 */
export function pickGenericFrames(input: {
  explicitFirst: GenericFrameSource | null
  explicitLast: GenericFrameSource | null
  storedFirst: GenericFrameSource | null
  storedLast: GenericFrameSource | null
  relay: GenericFrameSource | null
  firstReference: GenericFrameSource | null
}): GenericFrames {
  const coveredBy = (explicit: GenericFrameSource | null, stored: GenericFrameSource | null) =>
    explicit && stored?.url && stored.url !== explicit.url ? [stored.url] : []
  return {
    first: input.explicitFirst ?? input.storedFirst ?? input.relay ?? input.firstReference,
    last: input.explicitLast ?? input.storedLast,
    covered: [...coveredBy(input.explicitFirst, input.storedFirst), ...coveredBy(input.explicitLast, input.storedLast)],
    ...(input.relay?.edgeId ? { relayEdgeId: input.relay.edgeId } : {}),
  }
}

function pushUnique(output: string[], value: unknown) {
  const url = asUrl(value)
  if (url && !output.includes(url)) output.push(url)
}

// Canvas selection/viewport updates frequently re-render every mounted node
// while the immutable nodes/edges arrays stay the same. Keep the graph
// indexes outside the resolver so those renders do not rebuild O(nodes + edges)
// maps for every node.
const nodesByIdCache = new WeakMap<GenerationCanvasNode[], Map<string, GenerationCanvasNode>>()
const sortedEdgesCache = new WeakMap<GenerationCanvasEdge[], GenerationCanvasEdge[]>()
const edgesByTargetCache = new WeakMap<GenerationCanvasEdge[], Map<string, GenerationCanvasEdge[]>>()
const assetKindByUrlCache = new WeakMap<GenerationCanvasNode[], Map<string, 'image' | 'video' | 'audio'>>()

function getNodesById(nodes: GenerationCanvasNode[]): Map<string, GenerationCanvasNode> {
  const cached = nodesByIdCache.get(nodes)
  if (cached) return cached
  const next = new Map(nodes.map((candidate) => [candidate.id, candidate]))
  nodesByIdCache.set(nodes, next)
  return next
}

function getSortedEdges(edges: GenerationCanvasEdge[]): GenerationCanvasEdge[] {
  const cached = sortedEdgesCache.get(edges)
  if (cached) return cached
  const next = sortEdgesByOrder(edges)
  sortedEdgesCache.set(edges, next)
  return next
}

function getEdgesByTarget(edges: GenerationCanvasEdge[]): Map<string, GenerationCanvasEdge[]> {
  const cached = edgesByTargetCache.get(edges)
  if (cached) return cached
  const next = new Map<string, GenerationCanvasEdge[]>()
  for (const edge of getSortedEdges(edges)) {
    const targetEdges = next.get(edge.target)
    if (targetEdges) targetEdges.push(edge)
    else next.set(edge.target, [edge])
  }
  edgesByTargetCache.set(edges, next)
  return next
}

/**
 * URL → 媒体种类（按节点顺序，先到先得）。导出给生成框的依赖面签名用（nodes/composerGraphSnapshot）：
 * 本节点 meta 里的参考 URL 被归成哪一类，正是读这张表——两边必须是同一张表、同一条先到先得规则。
 */
export function getAssetKindByUrl(nodes: GenerationCanvasNode[]): Map<string, 'image' | 'video' | 'audio'> {
  const cached = assetKindByUrlCache.get(nodes)
  if (cached) return cached
  const next = new Map<string, 'image' | 'video' | 'audio'>()
  for (const candidate of nodes) {
    const rType = candidate.result?.type
    const kind: 'image' | 'video' | 'audio' =
      rType === 'video' || (!rType && candidate.kind === 'video')
        ? 'video'
        : rType === 'audio' || (!rType && candidate.kind === 'audio')
          ? 'audio'
          : 'image'
    for (const u of [candidate.result?.url, ...(candidate.history || []).map((h) => h.url)]) {
      const url = asUrl(u)
      if (url && !next.has(url)) next.set(url, kind)
    }
  }
  assetKindByUrlCache.set(nodes, next)
  return next
}

/**
 * 目标当前模式是否把「通用 reference 的视频源」当**首帧接力**消费（而非参考视频）。
 * 与显示侧 assignEdgeToSlot（referencePlacementCore）的视频落槽序 ['video_ref','source_video','first_frame'] 同口径：
 * 有专门视频槽（video_ref/source_video）→ 当参考视频（false）；只有 first_frame 槽 → 走首帧接力（true）。
 * 无档案 → false（不知道 i2v 语义，保持「视频进 referenceVideos」现行为）。
 * 存在意义：封死「显示侧落 first_frame 槽显示待抽帧，发送侧却把视频当参考视频丢掉」的分裂
 * （reference-mode 视频连 first-frame-only i2v，手动连线默认就走这条 → 会永远待抽帧、发不出）。
 */
function targetRelaysVideoToFirstFrame(archetypeMode: ArchetypeModeResolution | undefined): boolean {
  if (!archetypeMode) return false
  const mode = archetypeMode.mode
  const kinds = new Set(mode.slots.map((slot) => slot.kind))
  if (kinds.has('video_ref') || kinds.has('source_video')) return false
  return kinds.has('first_frame')
}

function admittedIncomingEdges(node: GenerationCanvasNode, nodesById: Map<string, GenerationCanvasNode>, incoming: GenerationCanvasEdge[]) {
  return incoming.filter((edge) => {
    const source = nodesById.get(edge.source)
    return !source || isAdmittedEdge(source, node, edge)
  })
}

/** Only occupied slots with an existing, still-unresolved source can be waiting. */
export function waitingForFrameSource(nodeId: string, nodes: GenerationCanvasNode[], edges: GenerationCanvasEdge[]): boolean {
  const incoming = getEdgesByTarget(edges).get(nodeId)
  if (!incoming?.length) return false
  const byId = getNodesById(nodes)
  const target = byId.get(nodeId)
  const missing = (source: string) => byId.has(source) && !findNodeResultUrl(byId, source)
  if (!target || !incoming.some(edge => missing(edge.source))) return false
  const admitted = admittedIncomingEdges(target, byId, incoming)
  const contract = readParameterReferenceContract(target.meta)
  if (contract?.slots.length || (contract && isComfyuiVendorKey(contract.vendorKey))) {
    return resolveIndexedParameterReferenceAssignments(target, contract.slots, byId, admitted)
      .some(({ edge }) => edge && missing(edge.source))
  }
  const slots = resolveReferencePlacement(target, nodes, edges).slots
  return slots.some(slot => slot.fills.some(fill => fill.origin.type === 'edge' && missing(fill.origin.sourceNodeId)))
}

type ResolveContext = { nodes?: GenerationCanvasNode[]; edges?: GenerationCanvasEdge[] }

const assetsByResolution = new WeakMap<Partial<ResolvedGenerationReferences>, ReferenceAssetIndex>()

export function referenceAssetsForRequest(
  node: GenerationCanvasNode,
  references: Partial<ResolvedGenerationReferences>,
  context?: ResolveContext,
): ReferenceAssetIndex {
  return referenceAssetsOfResolution(references)
    ?? canvasReferenceAssets(context?.nodes ?? [node])
}

export function referenceAssetsOfResolution(references: Partial<ResolvedGenerationReferences>): ReferenceAssetIndex | undefined {
  return assetsByResolution.get(references)
}

export function resolveGenerationReferences(node: GenerationCanvasNode, context: ResolveContext = {}): ResolvedGenerationReferences {
  const { references } = resolveReferencesWithFrames(node, context)
  assetsByResolution.set(references, canvasReferenceAssets(context.nodes ?? [node]))
  return references
}

/** 通用臂节点首 / 尾帧格里是谁（与发送同一次推导）；不是通用臂 → null。 */
export function resolveGenericFrames(node: GenerationCanvasNode, context: ResolveContext = {}): GenericFrames | null {
  return resolveReferencesWithFrames(node, context).genericFrames
}

function resolveReferencesWithFrames(
  node: GenerationCanvasNode,
  context: ResolveContext,
): { references: ResolvedGenerationReferences; genericFrames: GenericFrames | null } {
  const nodes = context.nodes || [node]
  const edges = context.edges || []
  const nodesById = getNodesById(nodes)
  const assetIdOf = (sourceId: string | undefined) => {
    const source = sourceId ? nodesById.get(sourceId) : undefined
    return source && nodeReferenceAssetId(source)
  }
  const edgesByTarget = getEdgesByTarget(edges)
  const nodeArchetype = archetypeForNode(node)
  const archetypeMode = nodeArchetype ? effectiveArchetypeMode(nodeArchetype, node, { nodes, edges }) : undefined
  // 旧项目里已经存在的非法旧边（视频 / 声音 → 文本、剪辑 → 图片……）不删用户数据，但执行时一律忽略：
  // 目标这一类不收这种输入，它们不该变成参考素材。判据与新建连线同一份（edgeAdmission.validateEdgeKinds）；出处边（派生输出）不在此列。
  const incomingEdges = admittedIncomingEdges(node, nodesById, edgesByTarget.get(node.id) || [])
  const referenceImages: string[] = []
  const styleReferenceImages: string[] = []
  const characterReferenceImages: string[] = []
  const compositionReferenceImages: string[] = []
  let firstFrameFromEdge = ''
  let lastFrameFromEdge = ''
  let relayFromVideoUrl = ''
  // 首 / 尾帧、待抽帧、每张参考图各来自哪条边（通用臂首尾帧格的 × 断哪条、缩略图取哪个源）。
  let firstFrameEdge: GenerationCanvasEdge | undefined
  let lastFrameEdge: GenerationCanvasEdge | undefined
  let relayEdge: GenerationCanvasEdge | undefined
  const edgeByImageUrl = new Map<string, GenerationCanvasEdge>()
  const measureDurations = archetypeMode?.mode.slots.some(slot => slot.durationLimits)
  const measured = new Map<string, { assetId?: ReferenceAssetId; address: string; duration: MeasuredReference }>()
  const conflictingDurations = new Set<string>()
  const pushFromEdge = (url: string, edge: GenerationCanvasEdge) => {
    if (measureDurations) {
      // 与这条边实际取出的地址核对。历史回退、海报及仅由剪辑计划推算的结果没有当前素材回执。
      const result = nodesById.get(edge.source)?.result
      const seconds = result?.durationSeconds
      const receipt = result?.assetId || result?.assetRefId || result?.taskId || result?.previewState
      const item: MeasuredReference | null = result && receipt && asUrl(result.url) === url
        && (result.type === 'video' || result.type === 'audio') && typeof seconds === 'number' && Number.isFinite(seconds) && seconds > 0
        ? { kind: result.type === 'video' ? 'video_ref' : 'audio_ref', seconds }
        : null
      const assetId = assetIdOf(edge.source)
      const key = assetId ?? url
      if (item && !conflictingDurations.has(key)) {
        const previous = measured.get(key)?.duration
        if (previous && (previous.kind !== item.kind || previous.seconds !== item.seconds)) {
          measured.delete(key)
          conflictingDurations.add(key)
        } else measured.set(key, { assetId, address: url, duration: item })
      }
    }
    if (!edgeByImageUrl.has(url)) edgeByImageUrl.set(url, edge)
    pushUnique(referenceImages, url)
  }
  let stagingComposition = false
  const stagingCharacterPositions: string[] = []
  const parameterContract = readParameterReferenceContract(node.meta)
  const parameterSlots = parameterContract?.slots ?? []
  const usesComfyParameterContract = Boolean(parameterContract && isComfyuiVendorKey(parameterContract.vendorKey))
  const parameterAssignments = resolveIndexedParameterReferenceAssignments(node, parameterSlots, nodesById, incomingEdges)
  const slotByEdgeId = new Map(parameterAssignments.flatMap(({ slot, edge }) => edge ? [[edge.id, slot] as const] : []))
  const parameterReferenceUrls: Record<string, string | null> = Object.fromEntries(parameterAssignments
    .flatMap(({ slot, edge }) => {
      // A keyed edge is authoritative even while pending: null masks the older
      // upload instead of letting a stale per-key value come back. Without an
      // edge, the independently uploaded value is the live value for this key.
      if (edge) return [[slot.key, findNodeResultUrl(nodesById, edge.source) || null]]
      const uploaded = asUrl(node.meta?.[slot.key])
      return uploaded ? [[slot.key, uploaded]] : []
    }))
  const parameterReferenceAssetIds = Object.fromEntries(parameterAssignments.flatMap(({ slot, edge }) => {
    const id = assetIdOf(edge?.source)
    return id && parameterReferenceUrls[slot.key] ? [[slot.key, id] as const] : []
  }))
  const exactReferences = {
    parameterReferenceUrls,
    ...(Object.keys(parameterReferenceAssetIds).length ? { parameterReferenceAssetIds } : {}),
  }
  if (usesComfyParameterContract) {
    return { genericFrames: null, references: {
      ...exactReferences,
      referenceImages: [],
      referenceVideos: [],
      referenceAudios: [],
      styleReferenceImages: [],
      characterReferenceImages: [],
      compositionReferenceImages: [],
    } }
  }
  const parameterOwnedUrls = new Set(parameterAssignments.flatMap(({ slot, edge }) => [
    asUrl(node.meta?.[slot.key]),
    edge ? findNodeResultUrl(nodesById, edge.source) : '',
  ]).filter(Boolean))

  // **按 order 升序**遍历 → referenceImages（喂 buildArchetypeInputParams 的数组槽）顺序稳定，
  // 与显示侧 resolveReferenceSlots 同一口径，保住 character1..N（audit 2026-06-16 §1d「数组参考收口到有序边」）。
  for (const edge of incomingEdges) {
    // A named edge belongs only to its current declaration, never to another model's generic inputs.
    const parameterSlot = slotByEdgeId.get(edge.id)
    if (edge.targetParamKey && !parameterSlot) continue
    if (parameterSlots.length && !parameterSlot) continue
    const mode = parameterSlot?.mediaKind === 'video' ? 'reference'
      : parameterSlot && parameterSlot.group !== 'reference' ? parameterSlot.group : edge.mode
    const sourceUrl = findNodeResultUrl(nodesById, edge.source)
    if (!sourceUrl) continue
    // Imported Comfy media parameters are a keyed transport contract. Their
    // edges have already populated parameterReferenceUrls above and must not
    // also feed generic image/frame fallbacks.
    if (usesComfyParameterContract && parameterSlot) continue
    if (mode === 'first_frame') {
      // 源是视频 → 尾帧接力：标记待抽帧，绝不把视频 URL/封面当首帧塞进去
      // （封死「用封面冒充尾帧」的静默回退，评审必改①）。源是 image → 现行为不变。
      // 媒体类型按 referenceAssetKindForNode（result.type 单源）判，不按 node.kind：导入的视频素材
      // kind='asset'（图/视频同种类），按 kind 会漏判 → 把视频 URL 当首帧发出去。video-gen 节点无 result
      // 时 kind='video' 仍返回 video（exec==='video'），覆盖不丢。
      const ffSource = nodesById.get(edge.source)
      if (ffSource && referenceAssetKindForNode(ffSource) === 'video') {
        if (!relayFromVideoUrl) relayEdge = edge
        relayFromVideoUrl = relayFromVideoUrl || sourceUrl
        continue
      }
      if (!firstFrameFromEdge) firstFrameEdge = edge
      firstFrameFromEdge = firstFrameFromEdge || sourceUrl
      pushFromEdge(sourceUrl, edge)
      continue
    }
    if (mode === 'last_frame') {
      if (!lastFrameFromEdge) lastFrameEdge = edge
      lastFrameFromEdge = lastFrameFromEdge || sourceUrl
      pushFromEdge(sourceUrl, edge)
      continue
    }
    if (mode === 'style_ref') {
      pushUnique(styleReferenceImages, sourceUrl)
      pushFromEdge(sourceUrl, edge)
      continue
    }
    if (mode === 'character_ref') {
      pushUnique(characterReferenceImages, sourceUrl)
      pushFromEdge(sourceUrl, edge)
      continue
    }
    if (mode === 'composition_ref') {
      pushUnique(compositionReferenceImages, sourceUrl)
      pushFromEdge(sourceUrl, edge)
      const sourceMeta = nodesById.get(edge.source)?.meta
      if (sourceMeta?.stagingComposition === true) {
        stagingComposition = true
        const positions = typeof sourceMeta.stagingCharacterPositions === 'string' ? sourceMeta.stagingCharacterPositions.trim() : ''
        if (positions && !stagingCharacterPositions.includes(positions)) stagingCharacterPositions.push(positions)
      }
      continue
    }
    // 通用 reference（含旧快照 mode 缺失）只收**直接连到目标**的源结果。不能再借 collectNodeContext
    // 递归扫祖先：A→B→C 时 C 的参考应是 B，而不是 [A,B]；单图模型若截 max=1 会错误发送 A。
    if (!mode || mode === 'reference') {
      // 视频源 + 目标只有首帧槽（无参考视频槽）→ 首帧接力，与显示侧 resolveReferenceSlots 落 first_frame
      // 槽（pending-extraction）同一口径。否则会「显示待抽帧、发送却把视频当参考视频丢掉」= 永远待抽帧、
      // 发不出（reference-mode 视频连 first-frame-only i2v 的陷阱，手动连线的默认路径就撞这条）。
      const src = nodesById.get(edge.source)
      if (!parameterSlot && src && referenceAssetKindForNode(src) === 'video' && targetRelaysVideoToFirstFrame(archetypeMode)) {
        if (!relayFromVideoUrl) relayEdge = edge
        relayFromVideoUrl = relayFromVideoUrl || sourceUrl
        continue
      }
      pushFromEdge(sourceUrl, edge)
    }
  }

  const meta = node.meta || {}
  // 认得档案的节点：参考只有两个来源——画布边（上面）和节点那一份有序参考列表（referenceList，由
  // 发送时 arrangeReferences 按当前方式落槽，和参考行同一个推导）。旧的「别处抬上来」
  // 的来源（node.references、meta.referenceImages / upstreamResultUrls、firstFrameUrl / first_frame_url / *Ref 这些按槽存的键）
  // 参考行从来不显示，这里也不再抬成首帧 / 参考——URL 型的旧键已在 readReferenceList 里归一进列表，看得见、才发得出。
  // 哪一臂问参考区的唯一主人（与参考行同一个判据；ComfyUI 先判，与 catalogTaskResolve.resolveTaskArchetype 同口径：工作流不吃档案）。
  const arm = nodeReferenceArm(meta).kind
  const ownsUploadsViaList = arm === 'archetype'
  if (!ownsUploadsViaList) {
    ;(node.references || []).forEach((reference) => {
      const directUrl = asUrl(reference)
      pushUnique(referenceImages, directUrl || findNodeResultUrl(nodesById, reference))
    })
    ;[meta.referenceImages, meta.upstreamResultUrls].forEach((value) => {
      if (Array.isArray(value)) value.forEach((item) => pushUnique(referenceImages, item))
      else pushUnique(referenceImages, value)
    })
  }
  // 尾帧接力源（视频文件 URL）不是参考图，从 referenceImages 剔除——否则它既被当
  // 普通图片参考、又会经 referenceImages[0] fallback 冒充首帧（封死第二条泄漏路径）。
  const cleanReferenceImages = referenceImages.filter((url) =>
    url !== relayFromVideoUrl && (!usesComfyParameterContract || !parameterOwnedUrls.has(url)))

  // B4：按源节点资产类型把视频/音频 URL 从 referenceImages 分流出去——否则连线进来的视频参考会被当
  // 图片参考发（甚至经下面 fallback 冒充首帧）。URL→kind 由各节点 result.type / kind 派生（单源）。
  const assetKindByUrl = getAssetKindByUrl(nodes)
  const imageReferenceImages: string[] = []
  const referenceVideos: string[] = []
  const referenceAudios: string[] = []
  for (const url of cleanReferenceImages) {
    const kind = assetKindByUrl.get(url) || 'image'
    if (kind === 'video') referenceVideos.push(url)
    else if (kind === 'audio') referenceAudios.push(url)
    else imageReferenceImages.push(url)
  }

  const genericMetaUrl = (value: unknown) => {
    const url = asUrl(value)
    return usesComfyParameterContract && parameterOwnedUrls.has(url) ? '' : url
  }
  // 存在单格键上的首 / 尾帧：直接存的地址优先，其次是旧的按节点引用存的（缩略图取那个节点）。
  const storedFrame = (urlKeys: readonly string[], refKeys: readonly string[]): GenericFrameSource | null => {
    if (ownsUploadsViaList) return null
    for (const key of urlKeys) {
      const url = genericMetaUrl(meta[key])
      if (url) return { url }
    }
    for (const key of refKeys) {
      const url = resolveReferenceUrl(nodesById, meta[key])
      if (url) return { url, ...(typeof meta[key] === 'string' && nodesById.has(meta[key] as string) ? { sourceNodeId: meta[key] as string } : {}) }
    }
    return null
  }
  const storedFirst = storedFrame(['firstFrameUrl', 'first_frame_url'], ['firstFrameRef', 'firstFrameReference'])
  const storedLast = storedFrame(['lastFrameUrl', 'last_frame_url'], ['lastFrameRef', 'lastFrameReference'])
  const legacyFirst = storedFirst?.url ?? ''
  const legacyLast = storedLast?.url ?? ''
  // relay 时首帧要等抽帧填，绝不 fallback 到通用参考图（否则又冒充）。只从**图片**参考兜底（视频已分流）。
  const edgeFirst = firstFrameFromEdge || (relayFromVideoUrl ? '' : imageReferenceImages[0] || '')
  // 档案节点：首 / 尾帧格子里是谁，直接问参考行用的那一个推导（resolveReferencePlacement：连线按候选槽依次落、
  // 上传图按参考列表依次落）——发送侧和参考行同一个主人，第二条参考连线落尾帧时两边一起落（用户 10-22 拍板 ⑪）。
  // 待抽帧的视频占着首帧格但还没有地址：这里给空，提交时由 relayFrameResolver 把抽出的帧填进来。
  const frames = ownsUploadsViaList
    ? (() => {
      const placement = resolveReferencePlacement(node, nodes, edges)
      const slotOf = (kind: string) => placement.slots.find((slot) => slot.slotKind === kind)
      const fillIn = (kind: string) => slotOf(kind)?.fills.find(fill => fill.url)
      const urlIn = (kind: string) => fillIn(kind)?.url ?? ''
      const sourceIn = (kind: string) => {
        const origin = fillIn(kind)?.origin
        return origin?.type === 'edge' ? origin.sourceNodeId : undefined
      }
      // 两类槽同时存在时，一条线只属于实际落入的格子。保留未落格的超量输入，交由发送口按声明拒发。
      const separateSource = nodeArchetype?.family === 'custom-capability' && slotOf('source_video') && slotOf('video_ref')
      const sourceVideoUrl = separateSource ? urlIn('source_video') : ''
      const inArray = (kind: string, url: string) => slotOf(kind)?.fills.some((fill) => fill.url === url)
      const first = urlIn('first_frame')
      const last = urlIn('last_frame')
      return {
        firstSource: sourceIn('first_frame'), lastSource: sourceIn('last_frame'),
        hasFirst: Boolean(slotOf('first_frame')), hasLast: Boolean(slotOf('last_frame')), first, last,
        images: slotOf('image_ref') && (first || last)
          ? imageReferenceImages.filter((url) => (url !== first && url !== last) || inArray('image_ref', url))
          : imageReferenceImages,
        videos: sourceVideoUrl ? referenceVideos.filter((url) => url !== sourceVideoUrl || inArray('video_ref', url)) : referenceVideos,
      }
    })()
    : null
  const fromEdge = (url: string, edge: GenerationCanvasEdge | undefined): GenericFrameSource | null =>
    edge ? { url, edgeId: edge.id, sourceNodeId: edge.source } : url ? { url } : null
  // 兜底的是「普通参考」第一张：明确连成尾帧的那张不算（只连了尾帧，不该把它也当首帧发）。
  const firstReferenceUrl = imageReferenceImages.find((url) => url !== lastFrameFromEdge) ?? ''
  const genericFrames = arm === 'generic'
    ? pickGenericFrames({
      explicitFirst: firstFrameFromEdge ? fromEdge(firstFrameFromEdge, firstFrameEdge) : null,
      explicitLast: lastFrameFromEdge ? fromEdge(lastFrameFromEdge, lastFrameEdge) : null,
      storedFirst,
      storedLast,
      relay: relayEdge ? { url: '', edgeId: relayEdge.id, sourceNodeId: relayEdge.source } : null,
      firstReference: firstReferenceUrl ? fromEdge(firstReferenceUrl, edgeByImageUrl.get(firstReferenceUrl)) : null,
    })
    : null
  // 三臂各问各的：档案 → 参考行的落格推导；通用 → pickGenericFrames；ComfyUI 没读出声明 → 原样（边优先，再 meta）。
  const firstFrameUrl = (frames?.hasFirst ? frames.first : genericFrames ? genericFrames.first?.url : edgeFirst || legacyFirst) || undefined
  const lastFrameUrl = (frames?.hasLast ? frames.last : genericFrames ? genericFrames.last?.url : lastFrameFromEdge || legacyLast) || undefined

  const firstFrameAssetId = assetIdOf(frames?.firstSource ?? genericFrames?.first?.sourceNodeId ?? firstFrameEdge?.source)
  const lastFrameAssetId = assetIdOf(frames?.lastSource ?? genericFrames?.last?.sourceNodeId ?? lastFrameEdge?.source)
  const relayFromVideoAssetId = assetIdOf(relayEdge?.source)
  const connections = referenceConnections(node, nodes, edges)
  const legacyDurations = new Map([...measured.values()].flatMap(item => item.assetId ? [] : [[item.address, item.duration] as const]))
  const referenceAssetDurations = new Map([...measured.values()].flatMap(item => item.assetId ? [[item.assetId, item] as const] : []))

  return { genericFrames, references: {
    ...(parameterSlots.length ? exactReferences : {}),
    referenceImages: frames?.images ?? imageReferenceImages,
    ...(frames || connections.length ? { connections } : {}),
    referenceVideos: frames?.videos ?? referenceVideos,
    referenceAudios,
    ...(legacyDurations.size ? { referenceDurations: legacyDurations } : {}),
    ...(referenceAssetDurations.size ? { referenceAssetDurations } : {}),
    firstFrameUrl,
    ...(firstFrameUrl && firstFrameAssetId ? { firstFrameAssetId } : {}),
    lastFrameUrl,
    ...(lastFrameUrl && lastFrameAssetId ? { lastFrameAssetId } : {}),
    styleReferenceImages,
    characterReferenceImages,
    compositionReferenceImages,
    ...(stagingComposition ? { stagingComposition } : {}),
    ...(stagingCharacterPositions.length ? { stagingCharacterPositions } : {}),
    ...(relayFromVideoUrl ? { relayFromVideoUrl, ...(relayFromVideoAssetId ? { relayFromVideoAssetId } : {}) } : {}),
    ...(archetypeMode ? { archetypeMode } : {}),
  } }
}

/**
 * 首帧接的是视频、此刻不真抽：给它的最后一帧占个位，请求才是填全的那个形状（出卡前看一眼、键上问价）。
 * 问价一律用默认的那一个占位：价只看有没有这张图，换成哪一镜的都不该算「和他看过的不是同一份」。
 */
export function holdRelayFirstFrame(references: Partial<ResolvedGenerationReferences>, frame = awaitedFrameToken('look')): void {
  if (!references.relayFromVideoUrl || references.firstFrameUrl) return
  references.firstFrameUrl = frame
  delete references.relayFromVideoUrl
  delete references.relayFromVideoAssetId
}
