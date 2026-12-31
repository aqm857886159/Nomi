// 「这一次生成带哪些参考」在**一个节点上**长什么样——宿主候选落到画布节点时用的那一张对照表。
//
// 参考在两处出现：宿主候选里钉住的那几条（`candidate.references`）、画布节点（连线 + 节点自己参考槽里的值）。
// 两处说的必须是同一件事，所以「一条参考 ↔ 节点上的哪一格」只在这里写一次：
//   · `nodeOwnReferenceInputs`：节点自己参考槽里此刻摆着的值（不含连线）→ 一组参考；
//   · `planReferenceProjection`：宿主候选 → 画布节点要补的东西（画布上已有的图补一条真边，其余补进参考槽）。
// 槽位解析一律走 `resolveReferenceSlots`（显示 / 生成 / 校验共用的那一个），不另写第二份。
// （付费卡以前也在这里摆它自己那张框的参考槽；D2 之后卡不再有参数框，只读节点本身。）
import { inputPlacementKinds, slotCapacity } from '../../../../electron/shared/modelArchetypes/modeForInputs'
import type { GenerationReference } from '../../../../electron/shared/agentCapabilities/generationPlanSchemas'
import type { GenerationCanvasEdge, GenerationCanvasEdgeMode, GenerationCanvasNode } from './generationCanvasTypes'
import { resolveReferencePlacement, resolveReferenceSlots } from '../runner/referenceSlots'
import { firstFrameLeftEmpty, isImageUploadSlot, withReferenceList } from '../nodes/controls/referenceList'
import { effectiveArchetypeModeWithInputs, referenceSlotAccept, type ArchetypeMode } from '../nodes/controls/archetypeMeta'
import { referenceSlotStorage } from '../runner/referencePlacementCore'
import { readParameterReferenceSlots, parameterReferenceMetaPatch, resolveParameterReferenceAssignments } from './parameterReferenceSlots'
import { resultUrl } from '../runner/referenceUrl'
import { archetypeForNode, edgeModeForReferenceRole, referenceDemandForRole } from '../agent/referenceEdgeCapability'

type ReferenceRole = NonNullable<GenerationReference['role']>
type ReferenceInputKind = 'image' | 'video' | 'audio'
/** 一条摆在节点上的参考（没有钉住身份的那一种：只有地址、媒体种类、用途）。 */
export type NodeReferenceInput = Readonly<{ url: string; kind: ReferenceInputKind; role: ReferenceRole }>
/** 宿主候选里的一条参考换成的地址形状（用途可缺：缺了按通用参考）。 */
export type CandidateReferenceInput = Readonly<{ url: string; kind: ReferenceInputKind; role?: ReferenceRole }>

/** 槽位 → 用途。首 / 尾帧照名，音频槽是 audio，编号的角色槽是 character，其余是通用参考。 */
function referenceRoleOfSlot(kind: string, numbered: boolean): ReferenceRole {
  return kind === 'first_frame' || kind === 'last_frame' ? kind
    : kind === 'audio_ref' ? 'audio' : numbered ? 'character' : 'reference'
}

/**
 * 一组参考 → 摆进节点的参考槽（按 layout 这个摆法；先清空这些槽，再按序摆）。
 * 摆不下的图留在节点那份参考列表的末尾：参考行照样看得见它、淡显「不会发」，不悄悄少一张。
 * 配槽顺序与 `modeForInputs.fitInputs` 共用同一份 `EDGE_MODE_SLOTS` 偏好表，按槽剩余容量落格：
 * 先落显式角色（如 `first_frame` / `last_frame`），再把无角色图片依次落入 `first_frame` / `last_frame` / `image_ref` 等空闲槽。
 * 和 `resolveReferenceSlots` 互为逆向：摆完再解析，读回来的就是这一组。
 */
function placeReferenceInputs(node: GenerationCanvasNode, inputs: readonly CandidateReferenceInput[], layout?: ArchetypeMode): GenerationCanvasNode {
  const meta: Record<string, unknown> = { ...node.meta }
  const placement = resolveReferencePlacement(node, [], [], layout ? { layout } : {})
  const slots = placement.slots
  const parameters = readParameterReferenceSlots(meta)
  // 图片（首帧 / 尾帧 / 参考图）住节点那一份有序参考列表（referenceList）：按槽的声明顺序排好，
  // placeUploadedImages 会按同一顺序落回这些槽；当前方式本来就用不上的那些（未用到）接在后面，不丢。
  const imagesBySlot: string[][] = slots.map(() => [])
  const filledCount: number[] = slots.map(() => 0)
  const hasRoom = (index: number): boolean => filledCount[index]! < slotCapacity({ kind: slots[index]!.slotKind, max: slots[index]!.max })
  const leftOut: string[] = []
  for (const slot of slots) {
    if (isImageUploadSlot(slot.slotKind)) continue
    const storage = referenceSlotStorage({ kind: slot.slotKind })
    if (storage) meta[storage.metaKey] = storage.isArray ? [] : null
  }
  for (const parameter of parameters) Object.assign(meta, parameterReferenceMetaPatch(parameter, parameters, null))
  const ordered = inputs
    .filter((input) => Boolean(input.url))
    .map((input, index) => ({
      input,
      index,
      role: input.role ?? 'reference',
      demand: referenceDemandForRole(input.role, input.kind),
    }))
    .sort((a, b) => a.demand.slots.length - b.demand.slots.length || a.index - b.index)
  for (const { input, role, demand } of ordered) {
    const kind = input.kind
    let slotIndex = -1
    for (const targetKind of inputPlacementKinds(demand, layout)) {
      const exactRole = slots.findIndex((slot, idx) =>
        slot.slotKind === targetKind
          && slot.accept.includes(kind)
          && hasRoom(idx)
          && referenceRoleOfSlot(slot.slotKind, slot.numbered) === role,
      )
      if (exactRole >= 0) { slotIndex = exactRole; break }
      const compatible = slots.findIndex((slot, idx) =>
        slot.slotKind === targetKind
          && slot.accept.includes(kind)
          && hasRoom(idx),
      )
      if (compatible >= 0) { slotIndex = compatible; break }
    }
    const slot = slotIndex >= 0 ? slots[slotIndex] : undefined
    if (slot && isImageUploadSlot(slot.slotKind)) {
      imagesBySlot[slotIndex]!.push(input.url)
      filledCount[slotIndex]! += 1
      continue
    }
    const storage = slot && referenceSlotStorage({ kind: slot.slotKind })
    if (storage) {
      if (storage.isArray) meta[storage.metaKey] = [...(Array.isArray(meta[storage.metaKey]) ? meta[storage.metaKey] as string[] : []), input.url]
      else meta[storage.metaKey] = input.url
      filledCount[slotIndex]! += 1
    } else {
      const parameter = parameters.find(slot => (slot.mediaKind ?? 'image') === kind && slot.group === (role === 'first_frame' || role === 'last_frame' ? role : 'reference') && !meta[slot.key])
      if (parameter) Object.assign(meta, parameterReferenceMetaPatch(parameter, parameters, input.url))
      else if (kind === 'image' && layout) leftOut.push(input.url)
    }
  }
  if (!leftOut.length && !slots.some((slot) => isImageUploadSlot(slot.slotKind))) return { ...node, meta }
  const placed = imagesBySlot.flat()
  const kinds = slots.map((slot) => slot.slotKind)
  const firstIndex = kinds.indexOf('first_frame')
  const lastIndex = kinds.indexOf('last_frame')
  const firstFrameEmpty = firstIndex >= 0 && lastIndex >= 0 && imagesBySlot[firstIndex]!.length === 0 && imagesBySlot[lastIndex]!.length > 0
  const notSent = [...placement.unused, ...leftOut].filter((url) => !placed.includes(url))
  return { ...node, meta: withReferenceList(meta, [...placed, ...notSent], { firstFrameEmpty }) }
}

/** 节点自己参考槽里此刻摆着的值（当前生成方式的槽 + 参数图槽），不含连线带来的。 */
export function nodeOwnReferenceInputs(node: GenerationCanvasNode): NodeReferenceInput[] {
  const inputs: NodeReferenceInput[] = []
  for (const slot of resolveReferenceSlots(node, [], [])) {
    for (const fill of slot.fills) {
      if (fill.origin.type === 'upload' && fill.url) inputs.push({ url: fill.url, kind: referenceSlotAccept(slot.slotKind), role: referenceRoleOfSlot(slot.slotKind, slot.numbered) })
    }
  }
  for (const parameter of readParameterReferenceSlots(node.meta)) {
    const url = node.meta?.[parameter.key]
    if (typeof url === 'string' && url) inputs.push({ url, kind: parameter.mediaKind ?? 'image', role: parameter.group })
  }
  return inputs
}

/** 连到 `target` 的线此刻带来的参考（按 `target` 当前生成方式落槽）。源还没出图的不收：此刻发不出去，也不说会发。 */
function edgeReferenceInputs(
  target: GenerationCanvasNode,
  nodes: readonly GenerationCanvasNode[],
  edges: readonly GenerationCanvasEdge[],
): NodeReferenceInput[] {
  const inputs: NodeReferenceInput[] = []
  for (const slot of resolveReferenceSlots(target, nodes as GenerationCanvasNode[], edges as GenerationCanvasEdge[])) {
    for (const fill of slot.fills) {
      if (fill.origin.type !== 'edge' || !fill.url) continue
      inputs.push({ url: fill.url, kind: referenceSlotAccept(slot.slotKind), role: referenceRoleOfSlot(slot.slotKind, slot.numbered) })
    }
  }
  return inputs
}

export type CarriedReference = Readonly<{
  url: string | null
  kind: ReferenceInputKind
  /** 连着画布上哪张卡；直接放进自己格子里的没有。 */
  sourceNodeId?: string
}>

/**
 * 这一镜照此刻的样子发出去会带哪几件参考（连着的、放在自己格子里的都算；连着但还没出图的 url 是 null）。
 * 空 = 一件都不带。放不进当前生成方式的不算——它不会发。
 */
export function carriedReferences(
  target: GenerationCanvasNode,
  nodes: readonly GenerationCanvasNode[],
  edges: readonly GenerationCanvasEdge[],
): CarriedReference[] {
  return [
    ...resolveReferenceSlots(target, nodes as GenerationCanvasNode[], edges as GenerationCanvasEdge[])
      .flatMap((slot) => slot.fills.map((fill) => ({
        url: fill.url, kind: referenceSlotAccept(slot.slotKind), ...(fill.origin.type === 'edge' ? { sourceNodeId: fill.origin.sourceNodeId } : {}),
      }))),
    ...resolveParameterReferenceAssignments(target, nodes, edges).flatMap(({ slot, edge }) => {
      const url = edge ? resultUrl(nodes.find((node) => node.id === edge.source)?.result) || null : target.meta?.[slot.key]
      return edge || (typeof url === 'string' && url)
        ? [{ url: typeof url === 'string' ? url : null, kind: slot.mediaKind ?? 'image' as const, ...(edge ? { sourceNodeId: edge.source } : {}) }]
        : []
    }),
  ]
}

/** 一批镜里别的都带着参考、只有它们一件没带的那几个：发之前要看得见，不然那一镜是盲拍。整批都没带就不算（本来就是纯文字拍）。 */
export function shotsLeftWithoutReferences(carried: ReadonlyMap<string, readonly CarriedReference[]>): ReadonlySet<string> {
  const bare = [...carried].flatMap(([id, references]) => references.length ? [] : [id])
  return new Set(bare.length < carried.size ? bare : [])
}

/** 节点此刻在用的所有参考地址（连线 + 自己槽里的值）。 */
export function nodeReferenceUrls(target: GenerationCanvasNode, nodes: readonly GenerationCanvasNode[], edges: readonly GenerationCanvasEdge[]): Set<string> {
  return new Set([...edgeReferenceInputs(target, nodes, edges), ...nodeOwnReferenceInputs(target)].map((input) => input.url))
}

export type ReferenceProjection = Readonly<{
  /** 节点参考槽的新值（只有要补进槽里的才有）。 */
  meta?: Record<string, unknown>
  /** 要补的真边：参考就是画布上某个节点出的图，就连那个节点，不把它的地址抄进槽里（抄进去就是一条「本该是边」的孤儿）。 */
  connect: readonly Readonly<{ sourceNodeId: string; mode: GenerationCanvasEdgeMode }>[]
}>

/**
 * 宿主候选里的参考 → 画布占位节点要补什么（落地回写：卡上带参考生成之后，画布节点的参考槽里看得见它们）。
 *
 * **只补不删**：节点上已经有的（连线或槽里的值，按地址认）原样留着；候选里没有、节点上有的也留着——
 * 卡上拿掉画布上那张只改卡、不动画布（付费卡第 8 行），这里不替用户删画布上的东西。
 * 补进槽里之前先问「补完之后按什么摆」（`effectiveArchetypeModeWithInputs`，和发送时现算方式同一个 owner），按那个摆法落格：
 * 节点此刻是文字生成（文生图）时，补进去的参考不会因为没有格子被悄悄丢掉；不往节点里写方式。
 */
/**
 * 节点既有上传（给回写重排用）：普通参考图列表跨模式中性，不把旧模式的 `first_frame` / `last_frame`
 * 瞬态槽角色写死到上传图上（仅显式勾选 `firstFrameEmpty` 时保留 `last_frame` 意图），避免首尾帧切多图融合时丢图。
 */
function ownUploadsForProjection(node: GenerationCanvasNode): CandidateReferenceInput[] {
  const keepEmptyFirst = firstFrameLeftEmpty(node.meta)
  const inputs: CandidateReferenceInput[] = []
  for (const slot of resolveReferenceSlots(node, [], [])) {
    for (const fill of slot.fills) {
      if (fill.origin.type !== 'upload' || !fill.url) continue
      const role = isImageUploadSlot(slot.slotKind) && (slot.slotKind === 'first_frame' || slot.slotKind === 'last_frame')
        ? (keepEmptyFirst && slot.slotKind === 'last_frame' ? 'last_frame' : undefined)
        : referenceRoleOfSlot(slot.slotKind, slot.numbered)
      inputs.push({ url: fill.url, kind: referenceSlotAccept(slot.slotKind), ...(role ? { role } : {}) })
    }
  }
  for (const parameter of readParameterReferenceSlots(node.meta)) {
    const url = node.meta?.[parameter.key]
    if (typeof url === 'string' && url) inputs.push({ url, kind: parameter.mediaKind ?? 'image', role: parameter.group })
  }
  return inputs
}

export function planReferenceProjection(
  target: GenerationCanvasNode,
  references: readonly CandidateReferenceInput[],
  nodes: readonly GenerationCanvasNode[],
  edges: readonly GenerationCanvasEdge[],
): ReferenceProjection {
  const present = nodeReferenceUrls(target, nodes, edges)
  const uploads: CandidateReferenceInput[] = []
  const connect: Array<{ sourceNodeId: string; mode: GenerationCanvasEdgeMode }> = []
  for (const reference of references) {
    if (!reference.url || present.has(reference.url)) continue
    present.add(reference.url)
    const source = nodes.find((node) => node.id !== target.id && resultUrl(node.result) === reference.url)
    if (source) connect.push({ sourceNodeId: source.id, mode: edgeModeForReferenceRole(reference.role) })
    else uploads.push(reference)
  }
  if (!uploads.length) return { connect }
  const own = ownUploadsForProjection(target)
  const archetype = archetypeForNode(target)
  // 节点自己的上传已在 target 里算过一次，这里只加新补的那几件。
  const layout = archetype
    ? effectiveArchetypeModeWithInputs(archetype, target, { nodes, edges }, uploads.map((input) => referenceDemandForRole(input.role, input.kind))).mode
    : undefined
  const placed = placeReferenceInputs(target, [...own, ...uploads], layout)
  return { meta: placed.meta ?? {}, connect }
}
