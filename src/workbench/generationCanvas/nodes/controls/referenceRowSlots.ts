import type { GenerationCanvasNode } from '../../model/generationCanvasTypes'
import { buildImageUrlSlots, readParameterReferenceSlots, type ImageUrlSlot } from '../../model/parameterReferenceSlots'
import { genericReferenceLayout, nodeReferenceArm, type NodeReferenceArm } from '../../runner/nodeReferenceLayout'
import {
  archetypeModeArraySlots,
  archetypeModeSlots,
  archetypeModeSourceVideoSlot,
  effectiveArchetypeMode,
  type ArchetypeArraySlot,
  type ArchetypeMode,
  type ModeGraph,
} from './archetypeMeta'
import type { ImageModelCatalogConfig } from '../../../../config/modelCatalogMeta'
import { imageCatalogReferenceSlot, shouldUseVideoFrameSlotFallback } from './parameterControlModel'

export type ReferenceRowSlots = {
  arm: NodeReferenceArm
  /** 参考区按哪个方式摆；只有档案臂有。 */
  mode: ArchetypeMode | null
  /** 通用臂的视频节点多出首帧、尾帧两个兜底格（格里是谁问发送侧同一个判据 resolveGenericFrames）。 */
  frameFallback: boolean
  imageUrlSlots: ImageUrlSlot[]
  arraySlots: ArchetypeArraySlot[]
  sourceVideoSlot: { metaKey: string; label: string } | null
}

/**
 * 生成框参考区有哪些格（参考行、写口、「+」、点选共用这一份）。
 * 按哪一臂、哪个方式摆，问唯一主人 nodeReferenceArm（只看节点 meta，与发送侧同一判据），不按底栏选中的目录项再解析一遍：
 * 目录还没加载完 / 供应商没连上时目录项是空的，按它算会让参考列表既不显示也不算「未用到」。
 * 底栏的方式格、参数、渠道收窄仍按目录项；两边认同一个档案时是同一个方式。
 *  · 档案臂：槽位严格由当前方式声明（首帧 / 首尾帧…，切方式即换整组）；
 *  · 通用臂（没选模型 / 中转）：模型声明的启发式槽 + 视频首尾帧兜底，外加每种素材一个不设上限的列表格；
 *  · 只认声明槽：无能力合同的 ComfyUI 工作流沿用节点上与连线、发送相同的参数声明。
 */
export function resolveReferenceRowSlots(args: {
  node: Pick<GenerationCanvasNode, 'id' | 'meta' | 'kind'>
  graph: ModeGraph
  isVideoLike: boolean
  model: { meta?: unknown; vendor?: string | null } | null
  imageCatalogConfig: ImageModelCatalogConfig | null
  frameLabels: { first: string; last: string }
}): ReferenceRowSlots {
  const { node, graph, model } = args
  const arm = nodeReferenceArm(node.meta || {})
  if (arm.kind === 'declared-only') {
    return {
      arm, mode: null, frameFallback: false, imageUrlSlots: readParameterReferenceSlots(node.meta),
      arraySlots: [], sourceVideoSlot: null,
    }
  }
  const mode = arm.kind === 'archetype' ? effectiveArchetypeMode(arm.archetype, node, graph).mode : null
  const modelImageUrlSlots = [
    ...buildImageUrlSlots(model?.meta, model?.vendor),
    ...imageCatalogReferenceSlot(args.imageCatalogConfig),
  ].filter((slot, index, slots) => slots.findIndex((item) => item.key === slot.key && item.group === slot.group) === index)
  const frameFallback = !mode && shouldUseVideoFrameSlotFallback({ isVideoLike: args.isVideoLike, modelImageUrlSlots, vendor: model?.vendor })
  const imageUrlSlots: ImageUrlSlot[] = mode
    ? archetypeModeSlots(mode)
    : frameFallback
      ? [
          { key: 'firstFrameUrl', label: args.frameLabels.first, group: 'first_frame' },
          { key: 'lastFrameUrl', label: args.frameLabels.last, group: 'last_frame' },
        ]
      : modelImageUrlSlots
  const arraySlots = archetypeModeArraySlots(mode ?? genericReferenceLayout(node.kind))
  return { arm, mode, frameFallback, imageUrlSlots, arraySlots, sourceVideoSlot: mode ? archetypeModeSourceVideoSlot(mode) : null }
}
