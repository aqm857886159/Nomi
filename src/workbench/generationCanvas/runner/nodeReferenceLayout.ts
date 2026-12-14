// 生成节点「参考区按哪一臂摆」的唯一主人。参考行显示、「+」、拖进生成框、画布点选、@、放上画布、连线放不放得下，
// 都先问这里，再去 resolveReferencePlacement 落格——不再各自解析一遍档案（以前三处各认各的：nodeAssetDrop 只认
// modelVendor / vendor，参考行认底栏选中的目录项，落格认节点 meta，同一个节点三处可能认出三种结果）。
//
// 三臂按「这一次真发什么」分（显示的 = 发的，发送侧 buildReferenceExtras 是对照）：
// - archetype：认得档案 → 档案当前方式的槽（effectiveArchetypeMode 现算）。节点上那份参考列表按方式落格，
//   放不下的「未用到」淡显；旧的按槽存的键（firstFrameUrl…）在这一臂才是「旧键」，读时折进列表、写时删掉。
// - generic：没有档案、也不是 ComfyUI（还没选模型 / 自定义中转）→ 每种媒体一个通用列表格，不设上限，列表全算在用。
//   发送侧无档案分支把 referenceImageUrls / referenceVideoUrls / referenceAudioUrls 原样发出去，所以这里也原样全显示；
//   首尾帧兜底格、单张参考格的键（firstFrameUrl / lastFrameUrl / referenceImageUrl）在这一臂是现役存储，各留在自己的格上。
// - declared-only：ComfyUI 工作流（判据与首尾帧兜底排除同一个 isComfyuiVendorKey）→ 只认工作流声明的参数槽，
//   参考列表一格不落、全淡显，行尾写「这个工作流用不上」。
import type { ArchetypeMode, ArchetypeReferenceSlot, ModelArchetype } from '../../../../electron/shared/modelArchetypes'
import { everyBuiltInArchetype } from '../../../../electron/shared/modelArchetypes'
import { archetypeForMeta } from '../../../../electron/shared/canvas/edgeAdmission'
import { NODE_EXECUTION_KIND_BY_NODE_KIND } from '../../../../electron/shared/canvas/nodeExecutionKinds'
import { parameterReferenceModelIdentity } from '../../../../electron/shared/contracts/parameterReferenceContract'
import { SLOT_ACCEPTS, type ReferenceAssetKind } from '../../../../electron/shared/modelArchetypes/anchorPolicy'
import { isComfyuiVendorKey } from '../model/comfyuiVendor'

export type NodeReferenceArm =
  | { kind: 'archetype'; archetype: ModelArchetype }
  | { kind: 'generic' }
  | { kind: 'declared-only' }

/**
 * 参考区的摆法：只有槽和总数上限。故意不是完整的 ArchetypeMode——通用臂的摆法不是档案方式，类型上递不进发送侧
 * （buildArchetypeInputParams / uploadPlacementForMode 要的是 ArchetypeMode）。
 */
export type ReferenceLayout = Pick<ArchetypeMode, 'slots' | 'maxTotalReferences'>

function metaRecord(meta: unknown): Record<string, unknown> {
  return meta && typeof meta === 'object' && !Array.isArray(meta) ? meta as Record<string, unknown> : {}
}

/**
 * 这个节点的参考区归哪一臂（只看 meta：模型身份、档案）。判据顺序与发送侧同一个（generationReferenceResolver 问的就是它）：
 * ComfyUI 先判——工作流不吃档案（catalogTaskResolve.resolveTaskArchetype 同口径）；再看认不认得档案；都不是 = 通用。
 */
export function nodeReferenceArm(meta: unknown): NodeReferenceArm {
  if (isComfyuiVendorKey(parameterReferenceModelIdentity(metaRecord(meta)).vendorKey)) return { kind: 'declared-only' }
  const archetype = archetypeForMeta(meta)
  return archetype ? { kind: 'archetype', archetype } : { kind: 'generic' }
}

/** 旧的按槽存的键（firstFrameUrl…）算不算「旧键」：只有档案那一臂算（发送侧也只在档案分支归一，catalogTaskActions）。 */
export function referenceListFoldsLegacyKeys(meta: unknown): boolean {
  return nodeReferenceArm(meta).kind === 'archetype'
}

/** 这一类节点有没有任一内置档案在任一方式里收这种素材（还没选模型时「这一类收什么」的判据；新建节点接进来也问它）。 */
export function anyArchetypeOfKindAccepts(kind: string | undefined, asset: ReferenceAssetKind): boolean {
  return everyBuiltInArchetype().some((archetype) =>
    archetype.kind === kind && archetype.modes.some((mode) => mode.slots.some((slot) => SLOT_ACCEPTS[slot.kind].includes(asset))),
  )
}

const GENERIC_SLOTS: ReadonlyArray<{ asset: ReferenceAssetKind; slot: ArchetypeReferenceSlot }> = [
  { asset: 'image', slot: { kind: 'image_ref', label: '参考图', min: 0 } },
  { asset: 'video', slot: { kind: 'video_ref', label: '参考视频', min: 0 } },
  { asset: 'audio', slot: { kind: 'audio_ref', label: '参考音频', min: 0 } },
]

const genericLayoutCache = new Map<string, ReferenceLayout>()

/**
 * 通用臂的摆法：这一类节点的内置档案收哪几种素材（与新建节点接进来同一个判据），每种一个不设上限的列表格。
 * 不手写名单：内置档案加了收音频的视频模型，没选模型的视频节点也就收音频。不生成东西的节点种类 → 零格。
 */
export function genericReferenceLayout(nodeKind: string): ReferenceLayout {
  const executionKind = NODE_EXECUTION_KIND_BY_NODE_KIND[nodeKind]
  const cacheKey = executionKind ?? ''
  const cached = genericLayoutCache.get(cacheKey)
  if (cached) return cached
  const layout: ReferenceLayout = { slots: GENERIC_SLOTS.filter(({ asset }) => anyArchetypeOfKindAccepts(executionKind, asset)).map(({ slot }) => slot) }
  genericLayoutCache.set(cacheKey, layout)
  return layout
}

/** 只认声明槽那一臂：参考列表一格不落。 */
export const DECLARED_ONLY_LAYOUT: ReferenceLayout = Object.freeze({ slots: [] })
