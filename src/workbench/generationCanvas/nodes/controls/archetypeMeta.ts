import { parameterReferenceModelIdentity } from '../../../../../electron/shared/contracts/parameterReferenceContract'
import { ARRAY_SLOT_ROUTE, arrangeReferences, type ReferenceArrangement, type ReferenceConnection } from '../../runner/referencePlacementCore'
import { hasNumericBounds } from '../../../../../electron/shared/videoCapabilities/paramConstraints'
import { resolveParameterBounds, type ReferenceCounts } from '../../../../../electron/shared/videoCapabilities/crossFieldConstraints'
import { parametersAfterModeSwitch } from '../../../../../electron/shared/videoCapabilities/resolveModelParams'
import { ASPECT_EXPLICIT_META_KEY } from '../../../../../electron/shared/canvas/aspectExplicit'
// 内置「模型档案」与生成节点 UI 之间的桥（C2b）。
//
// 职责：把档案的 modes/slots/params（electron/shared/modelArchetypes，供应商无关）映射成节点 UI
// 需要的三样东西 —— ① 模式分段切换的选项、② 当前模式的参考槽（复用现有 ImageUrlSlot 形状）、
// ③ 当前模式的标量参数。
//
// **参考图存储模型（2026-10-22 方向检查重写）**：上传的图片只存**一份有序列表**（referenceList.ts，
// meta.referenceImageUrls），跨模式、跨模型不动；「落哪个槽、在不在用」每次由 placeUploadedImages 推导，
// 参考行（resolveReferencePlacement）和发送（sentReferenceSlots）读同一个落槽结果（arrangeReferences）。
// 视频 / 音频 / 源视频仍按 slot 键存在 flat meta 里。**模式互斥（M2）**：archetypeInput 只含当前模式声明的槽键。
// node.meta.archetype 只记 { id, modeId }（当前模式），不囤参考数据。
//
// C2b 只处理首帧 / 尾帧两类 frame 槽，映射到现有 flat 传输键（firstFrameUrl/lastFrameUrl），
// 传输层零改动。image_ref / video_ref / audio_ref（数组槽）在 C3 接入档案驱动的 input-builder。
import {
  type ArchetypeMode,
  type ArchetypeReferenceSlotKind,
  type ModelArchetype,
  type ModelArchetypeVariant,
  archetypeBaseModelKey,
  archetypeVariantForModelId,
  canonicalArchetypeVariantId,
  rescopeArchetypeVariant,
  resolveArchetypeVariant,
} from '../../../../../electron/shared/modelArchetypes'
import type { ImageUrlSlot } from '../../model/parameterReferenceSlots'
import { translateModelDisplayText } from '../../../../i18n/modelDisplayText'
import { normalizeReferenceListMeta } from './referenceList'
import { readModePreference, withHumanModePreference } from './modePreference'
import { isLayerSplitMode, layerSplitModeOf, modeForInputs, type ModeForInputsResult, type ModeInput } from '../../../../../electron/shared/modelArchetypes/modeForInputs'
import { declaredModeParams, type ModeParamsSelection } from '../../../../../electron/shared/modelArchetypes/modeParams'
import { taskSourceFor, validateModeConstraints } from '../../../../../electron/shared/videoCapabilities/crossFieldConstraints'
import { EDGE_MODE_SLOTS, referenceDemandForRole } from '../../../../../electron/shared/canvas/edgeAdmission'
import { collectModeInputs, resolveCanvasMode } from '../../../../../electron/shared/canvas/canvasModeInputs'
export { collectModeInputs } from '../../../../../electron/shared/canvas/canvasModeInputs'
import type { GenerationCanvasEdge, GenerationCanvasNode } from '../../model/generationCanvasTypes'
export { appendArchetypeArrayValue, archetypeArrayWrite, readArchetypeArray, readArchetypeArrayForWrite } from './archetypeArrayValues'
import {
  modeSlotReach,
  mappedImageOptionFilter,
  wireReferencedParamKeys,
  type SlotReach,
} from '../../../../../electron/catalog/referenceReachability'
export { archetypeModeParams, archetypeModeSourceVideoSlot } from './archetypeModePresentation'
import { lowerGenerationIntent, loweringAsArray, type IntentReference } from '../../../../../electron/shared/generationLowering/lowerGenerationIntent'
import { declarationForMode } from '../../../../../electron/shared/generationLowering/declarationForMode'

export type { ModelArchetype, ArchetypeMode, ModelArchetypeVariant }

// 可达性判据（第三闸与 UI 收窄共用的那把尺子）经**本模块**转出给渲染层的其它文件（channelModeReach）。
// 为什么从这里转、而不是让它各自 import electron/：`src-no-import-electron` 是棘轮门岗，本文件那条越界
// 已登记在 boundaries-baseline 里；新开一个文件直连 electron/ 会被判成**新增**违规（棘轮只减不增，绝不
// 许把新违规追加进基线）。转出一次 = 渲染层对 electron/ 的入口仍只有这一处，基线不涨。
export { mappedImageOptionFilter, modeSlotReach, wireReferencedParamKeys }
export type { SlotReach }

/**
 * 单图 frame 槽 → 现有 flat 传输键映射（首/尾帧，走画布边 + 单缩略图）。url 键即传输读取的键
 * （runtime taskTemplateParams 读 extras.firstFrameUrl/lastFrameUrl）；ref 键记住来源节点 id。
 */
const FRAME_SLOT_FLAT: Partial<
  Record<ArchetypeReferenceSlotKind, { urlKey: string; refKey: string; group: ImageUrlSlot['group'] }>
> = {
  first_frame: { urlKey: 'firstFrameUrl', refKey: 'firstFrameRef', group: 'first_frame' },
  last_frame: { urlKey: 'lastFrameUrl', refKey: 'lastFrameRef', group: 'last_frame' },
}

type ArchetypeNodeMeta = {
  id: string
  /** 当前选中的变体 id（可选；无变体档案 / 旧 meta 未写时为空，由 currentArchetypeVariant 回落默认）。 */
  variantId: string
}

/** 存着的档案 id + 变体。**不读 modeId**：存着的方式只经 modePreference.readModePreference 当偏好读。 */
function readArchetypeNodeMeta(meta: Record<string, unknown> | undefined): ArchetypeNodeMeta | null {
  const value = meta?.archetype
  if (!value || typeof value !== 'object') return null
  const record = value as Record<string, unknown>
  const id = typeof record.id === 'string' ? record.id : ''
  if (!id) return null
  const variantId = typeof record.variantId === 'string' ? record.variantId : ''
  return { id, variantId }
}

/** 节点上存着的 archetype 记录原样（带着走用：切变体、迁移时偏好和来历标记一个字不改）。 */
function storedArchetypeRecord(meta: Record<string, unknown> | undefined): Record<string, unknown> {
  const value = meta?.archetype
  return value && typeof value === 'object' ? value as Record<string, unknown> : {}
}

/** 档案里按 id 取方式；认不出落默认、再落第一个。 */
export function archetypeModeById(archetype: ModelArchetype, modeId: string | null | undefined): ArchetypeMode {
  return archetype.modes.find((m) => m.id === modeId) ?? archetype.modes.find((m) => m.id === archetype.defaultModeId) ?? archetype.modes[0]
}

/** 存着的偏好对应的方式（只给「旧界面当时看得见哪几张」这类问存盘本身的地方用；问这次按什么发一律走 effectiveArchetypeMode）。 */
function storedPreferenceMode(archetype: ModelArchetype, meta: Record<string, unknown> | undefined): ArchetypeMode {
  return archetypeModeById(archetype, readModePreference(archetype, meta)?.modeId)
}

export type ModeGraph = { nodes: readonly GenerationCanvasNode[]; edges: readonly GenerationCanvasEdge[] }
export type ArchetypeModeResolution = ModeForInputsResult

const resolutionCache = new WeakMap<readonly GenerationCanvasEdge[], WeakMap<readonly GenerationCanvasNode[], WeakMap<object, Map<ModelArchetype, ArchetypeModeResolution>>>>()

/**
 * **渲染层问「这次按哪种方式发」的唯一入口**：收一次输入，问唯一 owner modeForInputs。
 * 返回的 mode 同时是底栏方式格显示的、参考行按它摆的、发送 / 生成钮 / 任务种类 / 参数读的（显示的 = 发的）。
 * archetype 传调用方手里那份（按变体特化过的也行，方式 id 不变）。graph 传节点所在的画布（没有画布就传 { nodes: [node], edges: [] }）。
 */
export function effectiveArchetypeMode(
  archetype: ModelArchetype,
  node: Pick<GenerationCanvasNode, 'id' | 'meta' | 'kind'>,
  graph: ModeGraph,
): ArchetypeModeResolution {
  let byNodes = resolutionCache.get(graph.edges)
  if (!byNodes) { byNodes = new WeakMap(); resolutionCache.set(graph.edges, byNodes) }
  let byNode = byNodes.get(graph.nodes)
  if (!byNode) { byNode = new WeakMap(); byNodes.set(graph.nodes, byNode) }
  let byArchetype = byNode.get(node)
  if (!byArchetype) { byArchetype = new Map(); byNode.set(node, byArchetype) }
  const cached = byArchetype.get(archetype)
  if (cached) return cached
  const { resolution: resolved } = resolveCanvasMode(archetype, node, graph)
  byArchetype.set(archetype, resolved)
  return resolved
}

/** 调用方直接递进来的这次参考（没经画布解析时）。 */
type SuppliedReferences = {
  archetypeMode?: ArchetypeModeResolution
  firstFrameUrl?: string | null
  lastFrameUrl?: string | null
  referenceImages?: readonly string[]
  referenceVideos?: readonly string[]
  referenceAudios?: readonly string[]
}

/** 调用方递进来的参考就是这次的输入：首帧 / 尾帧带位置，其余按参考收。 */
function suppliedReferenceInputs(references: SuppliedReferences | undefined): ModeInput[] {
  if (!references) return []
  const inputs: ModeInput[] = []
  if (references.firstFrameUrl) inputs.push({ slots: EDGE_MODE_SLOTS.first_frame, asset: 'image' })
  if (references.lastFrameUrl) inputs.push({ slots: EDGE_MODE_SLOTS.last_frame, asset: 'image' })
  for (const url of references.referenceImages ?? []) if (url) inputs.push({ slots: EDGE_MODE_SLOTS.reference, asset: 'image' })
  for (const url of references.referenceVideos ?? []) if (url) inputs.push(referenceDemandForRole(undefined, 'video'))
  for (const url of references.referenceAudios ?? []) if (url) inputs.push({ slots: EDGE_MODE_SLOTS.reference, asset: 'audio' })
  return inputs
}

/**
 * 发送链路上「这次按哪种方式发」：画布路解析参考时已现算过一次（references.archetypeMode）就用那一份；
 * 没经画布解析（只有这个节点、调用方直接递参考）就按这次真要发的输入现算——递了参考就按递进来的算，
 * 一张都没递才看节点自己的上传。archetype 是发送侧认的那份（同一方式 id）。
 */
export function sendArchetypeMode(
  archetype: ModelArchetype,
  node: Pick<GenerationCanvasNode, 'id' | 'meta' | 'kind'>,
  references?: SuppliedReferences,
): ArchetypeMode {
  const resolved = references?.archetypeMode?.mode
  // 跨档案迁移（同一模型换到另一家的档案）时方式 id 可能不同：按同一种意图对上。
  const matched = archetype.modes.find((mode) => mode.id === resolved?.id)
    ?? (resolved ? archetype.modes.find((mode) => mode.intent === resolved.intent) : undefined)
  if (matched) return matched
  const supplied = suppliedReferenceInputs(references)
  if (!supplied.length) return effectiveArchetypeMode(archetype, node, { nodes: [node as GenerationCanvasNode], edges: [] }).mode
  const meta = (node.meta || {}) as Record<string, unknown>
  const firstFrameEmpty = !references?.firstFrameUrl && collectModeInputs(node, lonelyNodeGraph(node as GenerationCanvasNode)).firstFrameEmpty
  return modeForInputs(archetype, supplied, readModePreference(archetype, meta), { firstFrameEmpty }).mode
}

/** 画布预检只投影当前输入框和已填的槽。任务号能否替代素材、两者是否冲突仍由发送规则判。 */
export function sourceTaskInputsReady(
  mode: ArchetypeMode,
  taskId: unknown,
  filled: ReadonlySet<ArchetypeReferenceSlotKind>,
): boolean {
  const source = taskSourceFor(mode)
  if (!source) return false
  const values = taskId === '' || taskId == null ? {} : { [source.key]: taskId }
  const counts = Object.fromEntries(Array.from(filled, kind => [kind, 1]))
  return !validateModeConstraints(mode, values, counts)
}

/**
 * 再放进一件东西（拖入 / 上传 / 粘贴一张参考）之后按什么方式摆——拖放落哪一格由「放进去之后的输入」现算，
 * 不先把方式写进节点（空视频节点拖一张图进来：放之后按参考摆，有参考格可落）。
 */
export function effectiveArchetypeModeWithUpload(
  archetype: ModelArchetype,
  node: Pick<GenerationCanvasNode, 'id' | 'meta' | 'kind'>,
  graph: ModeGraph,
  asset: 'image' | 'video' | 'audio',
): ArchetypeModeResolution {
  return effectiveArchetypeModeWithInputs(archetype, node, graph, [referenceDemandForRole(undefined, asset)])
}

/** 再放进几件东西（各带想落的槽）之后的方式——落地回写一组参考前先问「放完之后按什么摆」。 */
export function effectiveArchetypeModeWithInputs(
  archetype: ModelArchetype,
  node: Pick<GenerationCanvasNode, 'id' | 'meta' | 'kind'>,
  graph: ModeGraph,
  extra: readonly ModeInput[],
): ArchetypeModeResolution {
  const meta = (node.meta || {}) as Record<string, unknown>
  const collected = collectModeInputs(node, graph)
  return modeForInputs(archetype, [...collected.inputs, ...extra], readModePreference(archetype, meta), { firstFrameEmpty: collected.firstFrameEmpty })
}

/** 只有一个节点、没有画布时的输入（节点自己的上传）。 */
function lonelyNodeGraph(node: GenerationCanvasNode): ModeGraph {
  return { nodes: [node], edges: [] }
}

/** 这个节点存着的 variantId（只认同一档案的）与模型名——问唯一 owner 时的那组输入。 */
function variantInputOf(archetype: ModelArchetype, meta: Record<string, unknown> | undefined): { variantId?: string; modelId?: unknown } {
  const stored = readArchetypeNodeMeta(meta)
  return { ...(stored?.id === archetype.id ? { variantId: stored.variantId } : {}), modelId: parameterReferenceModelIdentity(meta).modelKey }
}

/**
 * 当前激活的变体（对称 effectiveArchetypeMode）。判定只问唯一 owner `resolveArchetypeVariant`：
 * 存着的 variantId → 模型名是某个变体的专属 key → 默认变体 → 第一个。付费卡与宿主派发问的是同一个函数、
 * 同一组输入（2026-09-26：以前宿主自己拿模型名反推，卡上写 Fast、派出去是 standard）。
 * 无 variants 档案 → null（UI 不显示变体段，传输不带变体 model）。
 */
export function currentArchetypeVariant(
  archetype: ModelArchetype,
  meta: Record<string, unknown> | undefined,
): ModelArchetypeVariant | null {
  return resolveArchetypeVariant(archetype, variantInputOf(archetype, meta))
}

export type ArchetypeVariantChoice = { id: string; label: string }

/** 变体分段切换的选项（标签 = 变体自己的名字）。无 variants / 仅 1 个 → 空（UI 不显示该段）。 @internal 只给测试用 */
export function archetypeVariantChoices(archetype: ModelArchetype): ArchetypeVariantChoice[] {
  const variants = archetype.variants
  if (!variants || variants.length <= 1) return []
  return variants.map((v) => ({ id: v.id, label: translateModelDisplayText(v.label) }))
}

/** 当前模式的**单图 frame 槽** → 现有 ImageUrlSlot（首/尾帧，走画布边）。数组槽见 archetypeModeArraySlots。 */
export function archetypeModeSlots(mode: Pick<ArchetypeMode, 'slots'>): ImageUrlSlot[] {
  return mode.slots.flatMap((slot): ImageUrlSlot[] => {
    const flat = FRAME_SLOT_FLAT[slot.kind]
    if (!flat) return []
    return [{ key: flat.urlKey, label: translateModelDisplayText(slot.label), group: flat.group }]
  })
}

export type ArchetypeArraySlot = {
  metaKey: string
  label: string
  min: number
  max?: number
  accept: 'image' | 'video' | 'audio'
  /** 角色图按序标 ①②③ = prompt 的 character1..N（U2）；视频/音频不编号。 */
  numbered: boolean
  /** 组下方一条共享说明（U2：把槽→prompt 词的链接显性化）。 */
  caption?: string
}

/** 当前模式的**数组**参考槽（角色图 / 视频 / 音频）。meta-only。numbered/caption 由 characterIndexed 决定
 *  ——只有「按序对应 character1..N」的角色槽才标 ①②③ + 给说明；普通参考图（如 video-edit）不标。 */
export function archetypeModeArraySlots(mode: Pick<ArchetypeMode, 'slots'>): ArchetypeArraySlot[] {
  return mode.slots.flatMap((slot): ArchetypeArraySlot[] => {
    const route = ARRAY_SLOT_ROUTE[slot.kind]
    if (!route) return []
    const numbered = Boolean(slot.characterIndexed)
    return [
      {
        metaKey: route.metaKey,
        label: translateModelDisplayText(slot.label),
        min: slot.min,
        max: slot.max,
        accept: route.accept,
        numbered,
        // 编号语义靠 tile 上的 ①②③ 徽标自明（样张 v4）；character1..N 是发送前投影，用户永不可见。
        ...(numbered ? { caption: translateModelDisplayText('按放入顺序编号 ①②③') } : {}),
      },
    ]
  })
}

/** 画布边解析出的参考，按资产类型分成三列（generationReferenceResolver 按源节点 result.type 分流）。 */
export type EdgeReferenceLists = {
  referenceImages?: readonly string[]
  referenceVideos?: readonly string[]
  referenceAudios?: readonly string[]
}

/** 画布边解析结果的判定/发送共用视图（= ResolvedGenerationReferences 的子集，避免反向依赖 runner）。 */
export type ResolvedReferenceValues = EdgeReferenceLists & {
  /** 画布上连进来的东西（经画布解析时带着）；发送拿它走和卡上同一个落槽函数。 */
  connections?: readonly ReferenceConnection[]
  firstFrameUrl?: string | null
  lastFrameUrl?: string | null
  relayFromVideoUrl?: string | null
}

/**
 * 发送和判定读的参考：卡上那份落槽结果（arrangeReferences），逐格取地址。**这里不排、不合并、不重新落槽**——
 * 卡上 ①②③ 的顺序就是发出去的顺序。连着还没出图的那一格没有地址；接上一镜的那一格发提交前取到的那一帧。
 */
export function sentReferenceSlots(
  meta: Record<string, unknown> | undefined,
  mode: ArchetypeMode,
  references: ResolvedReferenceValues | undefined,
): Omit<ReferenceArrangement, 'slots'> & { slots: string[][] } {
  const card = arrangeReferences(meta || {}, mode, references?.connections ?? suppliedReferenceConnections(mode, references))
  const relayed = references?.firstFrameUrl?.trim() || ''
  return {
    unused: card.unused,
    parked: card.parked,
    heldCards: card.heldCards,
    slots: card.slots.map((slot) => slot.fills
      .map((fill) => (fill.status === 'pending-extraction' ? relayed : fill.url?.trim() || ''))
      .filter(Boolean)),
  }
}

/** 只数本次提交会发出去的参考。付费前复核、报价与发出都使用相同的槽位。 */
export function sentReferenceCounts(
  meta: Record<string, unknown>, mode: ArchetypeMode, references: ResolvedReferenceValues | undefined,
): ReferenceCounts {
  const counts: ReferenceCounts = {}
  if (mode.params.some(control => control.sharedSlotBudget || control.optionConstraints?.some(rule => 'slotEmpty' in rule.when))) {
    sentReferenceSlots(meta, mode, references).slots.forEach((urls, index) => {
      const { kind } = mode.slots[index]!
      counts[kind] = (counts[kind] ?? 0) + urls.length
    })
  }
  return counts
}

/**
 * 没经画布（调用方直接递地址）时，把递进来的地址说成连接项，落槽仍走同一个函数。这条口子里首 / 尾帧和接上一镜都有自己的字段，
 * 所以参考图 / 视频列表只进收列表的格子，不顶进首帧格。
 */
function suppliedReferenceConnections(mode: ArchetypeMode, references: ResolvedReferenceValues | undefined): ReferenceConnection[] {
  const takes = (...kinds: ArchetypeReferenceSlotKind[]) => mode.slots.some((slot) => kinds.includes(slot.kind))
  const item = (url: string | null | undefined, asset: ReferenceConnection['asset'], edgeMode: ReferenceConnection['edgeMode']): ReferenceConnection[] =>
    url?.trim() ? [{ url: url.trim(), asset, edgeMode, sourceNodeId: '' }] : []
  const first = references?.firstFrameUrl?.trim()
  const last = references?.lastFrameUrl?.trim()
  return [
    ...item(first, 'image', 'first_frame'),
    ...item(last, 'image', 'last_frame'),
    ...item(references?.relayFromVideoUrl, 'video', 'first_frame'),
    ...(takes('image_ref') ? references?.referenceImages ?? [] : []).filter((url) => url !== first && url !== last).flatMap((url) => item(url, 'image', 'reference')),
    ...(takes('video_ref', 'source_video') ? references?.referenceVideos ?? [] : []).flatMap((url) => item(url, 'video', 'reference')),
    ...(references?.referenceAudios ?? []).flatMap((url) => item(url, 'audio', 'reference')),
  ]
}

/**
 * **当前模式的参考槽里是否已经放进了任何东西 —— 判定侧的唯一入口。**读卡上那份：有地址、或接了上一镜等取帧都算；
 * 连着但源还没出图不算。接受任意非空字符串（含 nomi-local://）——这只是「有没有参考」。
 */
export function hasAnyArchetypeReference(
  meta: Record<string, unknown> | undefined,
  mode: ArchetypeMode,
  references?: ResolvedReferenceValues,
): boolean {
  return arrangeReferences(meta || {}, mode, references?.connections ?? suppliedReferenceConnections(mode, references))
    .slots.some((slot) => slot.fills.some((fill) => fill.status === 'pending-extraction' || Boolean(fill.url?.trim())))
}

/** 切模式时跟着写回的 variantId = 此刻显示的那个变体（无 variants → 空串）。 */
function preservedVariantId(meta: Record<string, unknown>, archetype: ModelArchetype): string {
  return currentArchetypeVariant(archetype, meta)?.id ?? ''
}

/**
 * 人手选了一个方式（底栏方式菜单、声音方式栏——只有这 2 扇门调它）：写偏好 + `modeChosenBy: 'human'`。
 * 菜单只让点「放得下全部输入」的方式，所以写进去的偏好当下一定成立；之后输入加多放不下，由画布边界忘掉它
 * （canvasModeChoiceForget），不会「减少就跳回」。
 * 机器（连线、换模型、自动参考、交付…）不再写方式：这次按什么发由 effectiveArchetypeMode 按输入现算。
 * 人手换方式时同步调整数值。仅仅增删输入导致的临时方式仍由实际落槽决定。
 * 旧工程按槽存的参考图，先按**改之前存着的方式**落成规范形（旧界面那时看不见的记进「先放一边」，#1269 条件 4）。
 */
export function resolveHumanModeChoice(
  rawMeta: Record<string, unknown>,
  archetype: ModelArchetype,
  modeId: string,
  previousModeId?: string,
) {
  const meta = normalizeReferenceListMeta(rawMeta, storedPreferenceMode(archetype, rawMeta)) ?? rawMeta
  const variantId = preservedVariantId(meta, archetype)
  const specialized = rescopeArchetypeVariant(archetype, { variantId, modelId: undefined })
  const mode = archetypeModeById(specialized, modeId)
  const recorded = readModePreference(archetype, rawMeta)
  const previous = archetypeModeById(specialized, recorded?.chosenBy === 'human' ? recorded.modeId : previousModeId ?? recorded?.modeId)
  const modeChanged = previous.id !== mode.id
  const defaults = modeChanged ? parametersAfterModeSwitch(previous.params, mode.params, meta, { explicitAspect: meta[ASPECT_EXPLICIT_META_KEY] === true }) : { params: meta, changes: [] }
  const numeric = modeChanged ? resolveParameterBounds(mode.params, defaults.params, undefined, 'numeric') : defaults
  const next = withHumanModePreference(numeric.params, archetype.id, mode.id)
  const selected = variantId ? { ...next, archetype: { ...(next.archetype as object), variantId } } : next
  const changes = [
    ...defaults.changes.map(change => ({ ...change, to: numeric.params[change.key] })),
    ...numeric.changes.filter(change => !defaults.changes.some(reset => reset.key === change.key)),
  ]
  return { meta: selected, changes, modeChanged }
}

export function applyHumanModeChoice(...args: Parameters<typeof resolveHumanModeChoice>): Record<string, unknown> {
  return resolveHumanModeChoice(...args).meta
}

/**
 * 忘掉存着的方式偏好（输入变了、它放不下全部输入时由画布边界 canvasModeChoiceForget 调）：只去掉方式和来历标记，
 * 档案 id、变体、参数一个不动；之后方式按输入的默认现算，输入再减少也不跳回原来那种。
 */
export function forgetModePreference(rawMeta: Record<string, unknown>, archetype: ModelArchetype): Record<string, unknown> {
  const meta = normalizeReferenceListMeta(rawMeta, storedPreferenceMode(archetype, rawMeta)) ?? rawMeta
  const record = storedArchetypeRecord(meta)
  const { modeId: _modeId, modeChosenBy: _chosenBy, ...rest } = record
  return { ...meta, archetype: rest }
}

/**
 * 换模型 / 换供应商时偏好怎么带：不再替节点挑方式（方式在发送时按输入现算）。人手选过的摆法是意图——新档案有同一种
 * 意图的方式就带过去、仍算人手选的；来历不明的不带（新档案按输入现算）。同一档案 → 原样。
 */
export function carryHumanModePreference(
  meta: Record<string, unknown>,
  fromArchetype: ModelArchetype | null,
  toArchetype: ModelArchetype,
): Record<string, unknown> {
  if (!fromArchetype || fromArchetype.id === toArchetype.id) return meta
  const preference = readModePreference(fromArchetype, meta)
  const chosen = preference?.chosenBy === 'human' ? fromArchetype.modes.find((mode) => mode.id === preference.modeId) : undefined
  // 图层分离是人选的任务、不是一种摆法：按「意图」它和普通改图同为 edit，换模型时只能落到新档案的图层分离方式，
  // 绝不落成普通改图（那会把「拆图层」悄悄换成一次付费的普通改图）。新档案没有图层分离 → 不带，按输入现算。
  const carried = !chosen ? undefined
    : isLayerSplitMode(chosen) ? layerSplitModeOf(toArchetype)
    : toArchetype.modes.find((mode) => mode.intent === chosen.intent && !isLayerSplitMode(mode))
  return carried ? withHumanModePreference(meta, toArchetype.id, carried.id) : meta
}

/**
 * 迁移 / 初次落地时重写 archetype 记录（不是方式切换）：按变体特化，
 * 仅在选模型或迁移时夹取越界下拉值。补齐旧节点缺失的档案记录时保留存值，供界面提示和发送前归一化。
 */
function rewriteArchetypeRecord(
  rawMeta: Record<string, unknown>,
  archetype: ModelArchetype,
  modeId: string,
  paramsPolicy: 'preserve' | 'reconcile',
  keep: Record<string, unknown> = {},
): Record<string, unknown> {
  const meta = normalizeReferenceListMeta(rawMeta, storedPreferenceMode(archetype, rawMeta)) ?? rawMeta
  const variantId = preservedVariantId(meta, archetype)
  const specialized = rescopeArchetypeVariant(archetype, { variantId, modelId: undefined })
  const nextMode = specialized.modes.find((m) => m.id === modeId) ?? specialized.modes[0]
  const params = paramsPolicy === 'reconcile' ? resolveParameterBounds(nextMode.params, meta).params : meta
  return { ...params, archetype: { ...keep, id: archetype.id, modeId: nextMode.id, ...(variantId ? { variantId } : {}) } }
}

/**
 * 切到 nextVariantId：改 node.meta.archetype.variantId（不动方式偏好、
 * 不动参考值）+ 夹取被新变体收窄掉的越界参数值（D1）。返回**整份新 meta**。无效 variantId → 回落默认。
 * 无 variants 档案 → no-op（原样返回 meta）。
 */
export function resolveArchetypeVariantSwitch(
  meta: Record<string, unknown>,
  archetype: ModelArchetype,
  nextVariantId: string,
) {
  const variants = archetype.variants
  if (!variants || variants.length === 0) return { meta, changes: [] }
  const stored = readArchetypeNodeMeta(meta)
  const modeId = readModePreference(archetype, meta)?.modeId || archetype.defaultModeId
  // 用户点的那一档；认不出的 id 与不传一样落默认变体（唯一 owner 的规则）。
  const nextVariant = resolveArchetypeVariant(archetype, { variantId: nextVariantId })!
  // 按新变体特化出当前模式的参数声明，数值取最近合法档，语义选项按声明回落（D1：4k→fast 变体不再漏发）。
  const specialized = rescopeArchetypeVariant(archetype, { variantId: nextVariant.id, modelId: undefined })
  const mode =
    specialized.modes.find((m) => m.id === modeId) ??
    specialized.modes.find((m) => m.id === specialized.defaultModeId) ??
    specialized.modes[0]
  const { params, changes } = resolveParameterBounds(mode?.params ?? [], meta)
  return { meta: { ...params, archetype: { ...(stored?.id === archetype.id ? storedArchetypeRecord(meta) : {}), id: archetype.id, modeId: mode?.id ?? modeId, variantId: nextVariant.id } }, changes }
}

export function applyArchetypeVariantSwitch(...args: Parameters<typeof resolveArchetypeVariantSwitch>): Record<string, unknown> {
  return resolveArchetypeVariantSwitch(...args).meta
}

/** 新装的人那一档落到节点上：变体切到便宜的那个，清晰度写成他停着的那一格。没有 `starter`（老用户）原样返回。 */
export function withStarterTier(
  meta: Record<string, unknown>,
  archetype: ModelArchetype,
  starter: Readonly<{ variantId?: string; resolution: string }> | undefined,
): Record<string, unknown> {
  if (!starter) return meta
  return { ...(starter.variantId ? applyArchetypeVariantSwitch(meta, archetype, starter.variantId) : meta), resolution: starter.resolution }
}

/**
 * **迁移层（变体合并最大风险点）**：旧项目 node.meta.modelKey 钉的是具体变体串（如 `doubao-seedance-2.0-fast`），
 * 合并后 picker 只剩基础 modelKey。此函数把旧变体 modelKey 归一成：① modelKey 改写成基础变体的 modelKey
 * （让节点能在 picker 里选中、不变空）、② meta.archetype.variantId 写成对应变体（保住「用户当初要的是 fast」）。
 * 按 variant.identifierPatterns / variant.modelKey 匹配旧 modelKey。
 *
 * 幂等：modelKey 已是某变体的基础 modelKey 且 variantId 已对 → 返回 null（不循环写）。
 * 无 variants 档案 / 认不出旧串 → 返回 null。返回**待 patch 的字段**（含 modelKey + archetype），由调用方合并。
 */
export function normalizeArchetypeVariantMeta(
  meta: Record<string, unknown>,
  archetype: ModelArchetype,
): { modelKey: string; archetype: Record<string, unknown> & { id: string; variantId: string } } | null {
  const variants = archetype.variants
  if (!variants || variants.length === 0) return null
  const currentKey = typeof meta.modelKey === 'string' ? meta.modelKey.trim() : ''
  if (!currentKey) return null

  const norm = (v: string) => v.trim().toLowerCase()
  // picker/catalog 折叠后只列**基础 modelKey**。它可与 UI 默认变体不同（APIMart Seedance 默认 Fast，
  // catalog 仍保留标准行）；归一后必须把 meta.modelKey 设成基础行，
  // 否则变体全串(doubao-seedance-2.0-fast)在 picker(只有基础选项 + findModelOptionByIdentifier 精确匹配)
  // 命中不到 → 选择显示空（这正是「最大风险点」）。变体信息只由 variantId 承载（与 applyArchetypeVariantSwitch
  // 一致：切变体只改 variantId、不动 modelKey）。
  const baseModelKey = archetypeBaseModelKey(archetype)!
  // modelKey 已是基础 → variantId 是权威（缺则 currentArchetypeVariant 回落默认），无需迁移、幂等 no-op。
  // **绝不能用基础串反推变体**——基础串映射到 standard 会把已选的 fast/face 冲掉（唯一 owner 同一条规则）。
  const stored = readArchetypeNodeMeta(meta)
  if (norm(currentKey) === norm(baseModelKey)) {
    const canonicalStoredId = stored?.id === archetype.id ? canonicalArchetypeVariantId(archetype, stored.variantId) : ''
    // 已下线 variantId（face/fast-face）即使 modelKey 已折叠，也要改写成当前有效 id，避免节点默默回默认。
    if (canonicalStoredId && canonicalStoredId !== stored?.variantId) {
      return {
        modelKey: baseModelKey,
        archetype: { ...storedArchetypeRecord(meta), id: archetype.id, variantId: canonicalStoredId },
      }
    }
    return null
  }
  // modelKey 是变体全串（旧项目钉死的具体变体）→ 折叠成基础 modelKey + 从串 derive variantId。
  const matched = archetypeVariantForModelId(archetype, currentKey)
  if (!matched) return null
  const modeId = readModePreference(archetype, meta)?.modeId || archetype.defaultModeId
  return { modelKey: baseModelKey, archetype: { ...(stored?.id === archetype.id ? storedArchetypeRecord(meta) : {}), id: archetype.id, modeId, variantId: matched.id } }
}

/**
 * 初次落地：写入默认模式的 archetype 命名空间。已有模型的旧节点仅补记录，主动选模型仍规整参数。
 * 幂等：已是该档案则返回 null（不循环）。变体档案同时初始化 variantId（由 rewriteArchetypeRecord 写）。
 */
export function ensureArchetypeNodeMeta(
  meta: Record<string, unknown>,
  archetype: ModelArchetype,
  reason: 'hydrate' | 'selection' = 'hydrate',
): Record<string, unknown> | null {
  const stored = readArchetypeNodeMeta(meta)
  if (stored && archetype.legacyIds?.includes(stored.id)) {
    const mode = storedPreferenceMode(archetype, meta)
    const chosenBy = storedArchetypeRecord(meta).modeChosenBy
    return rewriteArchetypeRecord(preserveLegacyPixelRatio(meta, mode), archetype, mode.id, 'reconcile', chosenBy === undefined ? {} : { modeChosenBy: chosenBy })
  }
  // 已是该档案：没人点过档就空着（用到时问 resolveArchetypeVariant），不替他写默认档，否则以后默认档一换，这张卡被钉在旧档上。
  // 只有记着的档名已经改名或下线，才写成现在认的那个。
  if (stored?.id === archetype.id) {
    if (!stored.variantId || !(archetype.variants?.length ?? 0)) return null
    if (canonicalArchetypeVariantId(archetype, stored.variantId) === stored.variantId) return null
    return applyArchetypeVariantSwitch(meta, archetype, currentArchetypeVariant(archetype, meta)?.id ?? '')
  }
  return rewriteArchetypeRecord(meta, archetype, archetype.defaultModeId, stored || reason === 'selection' ? 'reconcile' : 'preserve')
}

/** Split legacy pixel size into the new profile's ratio before its size is clamped.
 * Only declared legacy-profile migrations use this; explicit ratio choices win. */
function preserveLegacyPixelRatio(meta: Record<string, unknown>, mode: ArchetypeMode): Record<string, unknown> {
  const pixels = typeof meta.size === 'string' ? /^(\d+)x(\d+)$/.exec(meta.size) : null
  const size = mode.params.find((param) => param.key === 'size')
  const ratio = mode.params.find((param) => param.key === 'ratio' || param.key === 'aspect_ratio')
  if (!pixels || !size || size.options?.some((option) => option.value === meta.size)
    || !ratio || meta[ratio.key] !== undefined) return meta
  const width = Number(pixels[1]); const height = Number(pixels[2])
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return meta
  const matching = ratio.options?.find((option) => {
    const parts = /^(\d+):(\d+)$/.exec(String(option.value))
    return parts && width * Number(parts[2]) === height * Number(parts[1])
  })
  return matching ? { ...meta, [ratio.key]: matching.value } : meta
}

/** 单图 frame 槽（含 source_video）在 meta 里的存储键。source_video UI 本轮从简（meta 直存）。 */
/**
 * 「这个槽是一格还是一袋」的**唯一判据**（P1）：声明的 `asArray` 优先，缺省按 kind 推——判据住在降级函数旁边
 * （loweringAsArray），发出去的形状与界面上的一格 / 一袋同一个答案。任何「单槽 vs 数组槽」的分叉都必须问这个函数。
 */
export function slotAsArray(slot: { kind: ArchetypeReferenceSlotKind; asArray?: boolean }): boolean {
  return loweringAsArray(slot)
}

/** 单帧槽收哪种媒体（数组槽由 ARRAY_SLOT_ROUTE 给）。首/尾帧收图、源视频收视频。 */
const SINGLE_SLOT_ACCEPT: Partial<Record<ArchetypeReferenceSlotKind, 'image' | 'video' | 'audio'>> = {
  first_frame: 'image',
  last_frame: 'image',
  source_video: 'video',
}

/**
 * 槽接受哪种媒体的**唯一真相源**（声明里没有这个字段，只能由 kind 推——brief §D1 已核实）。
 * 「视频槽拒图片、图片槽拒视频」的判据就是它，不许在各消费端各推一遍。
 */
export function referenceSlotAccept(kind: ArchetypeReferenceSlotKind): 'image' | 'video' | 'audio' {
  return ARRAY_SLOT_ROUTE[kind]?.accept ?? SINGLE_SLOT_ACCEPT[kind] ?? 'image'
}

/** 当前模式所有数组媒体参考的发送顺序 + 类型编号，供 @imageN/@videoN/@audioN 共用。顺序就是卡上那份的顺序。 */
export function orderedSentMediaReferenceUrls(
  meta: Record<string, unknown>,
  mode: ArchetypeMode,
  references?: ResolvedReferenceValues,
): Array<{ url: string; kind: 'image' | 'video' | 'audio'; index: number }> {
  const counts: Record<'image' | 'video' | 'audio', number> = { image: 0, video: 0, audio: 0 }
  return sentReferenceSlots(meta, mode, references).slots.flatMap((urls, slotIndex) => {
    const route = ARRAY_SLOT_ROUTE[mode.slots[slotIndex]!.kind]
    if (!route) return []
    return urls.map((url) => ({ url, kind: route.accept, index: (counts[route.accept] += 1) }))
  })
}

/**
 * **档案驱动的 input 构建（M1 单源 + M2 互斥）**：renderer 据当前模式把参考值打成
 * 最终的**通用 snake input 参数**（key = slot 的 API 名，值 = 标量或数组）。只含当前模式声明的键
 * → 别的模式的残留键根本不进结果（M2，§2 坑2）。供应商 mapping body 直接读 request.params.<key>
 * （kie 文档的尾随空格 quirk 在 kie body 单独照抄，§2 坑1）。返回对象放进 extras.archetypeInput，
 * runtime 原样铺进 params（electron/catalog/archetypeInput）。
 * **不带 model**：发哪个 model 串由主进程 electron/shared/modelArchetypes/wireModelIdentity.resolveWireModel 按连接契约决定
 * （2026-10-16：这里塞的 kie 拆分名盖掉了自建中转的模型名）。节点只存选择（meta.archetype 的 modeId / variantId）。
 */
export function buildArchetypeInputParams(
  meta: Record<string, unknown>,
  mode: ArchetypeMode,
  references?: ResolvedReferenceValues,
): Readonly<Record<string, unknown>> {
  const intent: IntentReference[] = sentReferenceSlots(meta, mode, references).slots.flatMap((urls, slotIndex) => {
    const kind = mode.slots[slotIndex]!.kind
    return (ARRAY_SLOT_ROUTE[kind] ? urls : urls.slice(0, 1)).map((value) => ({ binding: slotIndex, value }))
  })
  // 放进哪个键、单图还是数组、火山 content 项、角色数组合并、模式固定参数：全部由共享解析写入过程按绑定回答（绑定序 = 槽序）。
  // 落槽时已按槽上限收过，降级不会再报超量。renderer 只拿解析产物的独立冻结快照（跨 IPC 本来就只剩普通数据）。
  return lowerGenerationIntent(declarationForMode(mode), { references: intent }).snapshot()
}

/** 投影不写回。提交时调用方必须核对 changes，不能拿问价用的建议值替换创作者的选择。 */
export function projectModeParameters(selection: ModeParamsSelection, params: Record<string, unknown>, counts?: ReferenceCounts) {
  const declared = declaredModeParams(selection)
  const projected = resolveParameterBounds(declared?.controls ?? [], params, counts, 'request')
  // 比例等语义选项会随输入改走对应的表示法（如首帧强制 adaptive）。数值越界不能这样代选。
  const invalid = projected.changes.find(({ key }) => declared?.controls.some(control => control.key === key && hasNumericBounds(control)))
  return { ...projected, invalid }
}
