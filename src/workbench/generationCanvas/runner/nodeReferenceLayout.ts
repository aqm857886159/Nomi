// 生成节点「参考区按哪一臂摆」的唯一主人。参考行显示、「+」、拖进生成框、画布点选、@、放上画布、连线放不放得下，
// 都先问这里，再去 resolveReferencePlacement 落格——不再各自解析一遍档案（以前三处各认各的：nodeAssetDrop 只认
// modelVendor / vendor，参考行认底栏选中的目录项，落格认节点 meta，同一个节点三处可能认出三种结果）。
//
// 三臂按「这一次真发什么」分（显示的 = 发的，发送侧 buildReferenceExtras 是对照）：
// - archetype：认得档案 → 档案当前方式的槽（effectiveArchetypeMode 现算）。节点上那份参考列表按方式落格，
//   放不下的「未用到」淡显；旧的按槽存的键（firstFrameUrl…）在这一臂才是「旧键」，读时折进列表、写时删掉。
// - generic：还没选模型 / 自定义中转 / 素材列表卡 → 每种可接收的媒体一个通用列表格，不设上限。
//   发送侧无档案分支把 referenceImageUrls / referenceVideoUrls / referenceAudioUrls 原样发出去，所以这里也原样全显示；
//   首尾帧兜底格、单张参考格的键（firstFrameUrl / lastFrameUrl / referenceImageUrl）在这一臂是现役存储，各留在自己的格上。
// - declared-only：没有有效能力合同的 ComfyUI 工作流 → 只认工作流声明的参数槽，
//   参考列表一格不落、全淡显，行尾写「这个工作流用不上」。
import type { ArchetypeMode, ModelArchetype } from '../../../../electron/shared/modelArchetypes'
import { archetypeForMeta, genericAcceptedReferenceAssets } from '../../../../electron/shared/canvas/edgeAdmission'
import { GENERIC_REFERENCE_SLOTS } from '../../../../electron/shared/modelArchetypes/anchorPolicy'
import { isComfyuiDeclaredOnlyMeta } from '../model/comfyuiVendor'

export type NodeReferenceArm =
  | { kind: 'archetype'; archetype: ModelArchetype }
  | { kind: 'generic' }
  | { kind: 'declared-only' }

/**
 * 参考区的摆法：只有槽和总数上限。故意不是完整的 ArchetypeMode——通用臂的摆法不是档案方式，类型上递不进发送侧
 * （buildArchetypeInputParams / uploadPlacementForMode 要的是 ArchetypeMode）。
 */
export type ReferenceLayout = Pick<ArchetypeMode, 'slots' | 'maxTotalReferences'>

/** 与发送侧共用工作流归属判据，有效的自定义能力合同和内置档案走同一条路径。 */
export function nodeReferenceArm(meta: unknown): NodeReferenceArm {
  if (isComfyuiDeclaredOnlyMeta(meta)) return { kind: 'declared-only' }
  const archetype = archetypeForMeta(meta)
  return archetype ? { kind: 'archetype', archetype } : { kind: 'generic' }
}

/** 旧的按槽存的键（firstFrameUrl…）算不算「旧键」：只有档案那一臂算（发送侧也只在档案分支归一，catalogTaskActions）。 */
export function referenceListFoldsLegacyKeys(meta: unknown): boolean {
  return nodeReferenceArm(meta).kind === 'archetype'
}

const genericLayoutCache = new Map<string, ReferenceLayout>()

/** 按节点种类缓存，剪辑、导演台都没有执行种类，接收的媒体却不同。 */
export function genericReferenceLayout(nodeKind: string): ReferenceLayout {
  const cached = genericLayoutCache.get(nodeKind)
  if (cached) return cached
  const accepted = genericAcceptedReferenceAssets(nodeKind)
  const layout: ReferenceLayout = { slots: GENERIC_REFERENCE_SLOTS.filter(({ asset }) => accepted.includes(asset)).map(({ slot }) => slot) }
  genericLayoutCache.set(nodeKind, layout)
  return layout
}

/** 只认声明槽那一臂：参考列表一格不落。 */
export const DECLARED_ONLY_LAYOUT: ReferenceLayout = Object.freeze({ slots: [] })
