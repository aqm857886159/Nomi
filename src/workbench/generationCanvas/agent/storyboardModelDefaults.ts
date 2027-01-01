import { SLOT_ACCEPTS } from '../../../../electron/shared/modelArchetypes/anchorPolicy'
import type { ArchetypeReferenceSlotKind } from '../../../../electron/shared/modelArchetypes/types'
import { storyboardDefaultForTask, storyboardReferenceDefault, type AgentModelEntry, type StoryboardDefaultChoice } from './availableModels'
import { peekGenerationRecommendations } from '../../../config/modelCatalogCache'
import type { StarterVideoResolution } from '../../../../electron/shared/contracts/generationModelDefaultsContract'
import { LEGACY_OMITTED_SHOT_KIND, type PlanShot } from '../../../../electron/shared/storyboard/storyboardPlan'

export type StoryboardPlanToArgsOptions = {
  /** 定妆卡/场景卡默认图片模型（偏好 GPT Image 2，通用解析）；调用方传入，不在此硬编码目录。 */
  defaultImageModelKey?: string
  /** 默认图片模型的供应商 key（与 key 成对，构成身份唯一键）。 */
  defaultImageModelVendor?: string
  /** 定妆卡（纯文生）默认模式 id；调用方传入。 */
  defaultImageModeId?: string
  /** （图片）图生图模式 id：保留给定妆卡变体等场景；调用方传入。 */
  defaultImageRefModeId?: string
  defaultImageVariantId?: string
  defaultImageAuto?: true
  /** 镜头默认视频模型（用户没在编辑器为该镜选模型时兜底，通用解析偏好 Seedance）；调用方传入。 */
  defaultVideoModelKey?: string
  /** 默认视频模型的供应商 key（与 key 成对，构成身份唯一键）。 */
  defaultVideoModelVendor?: string
  /** 镜头默认视频模式 id（优先带 image_ref/first_frame 槽的 i2v，定妆卡参考才喂得进）；调用方传入。 */
  defaultVideoModeId?: string
  defaultVideoVariantId?: string
  defaultVideoStarterResolution?: StarterVideoResolution
  defaultVideoAuto?: true
  /** 模型清单：有的模型只有目录行上才记着是哪个档案，光凭名字认不出收几张图。 */
  modelEntries?: ReadonlyMap<string, AgentModelEntry>
  /** Stable id used to make a production materialization retry converge on existing nodes. */
  materializationOperationId?: string
  /** Creation resource provenance used to trace canvas nodes back to their source. */
  creationDocumentId?: string
  storyboardDesignId?: string
}

/** 两种镜头各自的默认，排成落画布、报价、核对设置共用的那一份。 */
export function storyboardDefaultLandingOptions(image: StoryboardDefaultChoice, video: StoryboardDefaultChoice): StoryboardPlanToArgsOptions {
  return {
    defaultImageModelKey: image.modelKey, defaultImageModelVendor: image.modelVendor,
    defaultImageModeId: image.modeId, defaultImageRefModeId: image.refModeId,
    defaultImageVariantId: image.variantId, defaultImageAuto: image.modelAuto,
    defaultVideoModelKey: video.modelKey, defaultVideoModelVendor: video.modelVendor,
    defaultVideoModeId: video.modeId, defaultVideoVariantId: video.variantId,
    defaultVideoAuto: video.modelAuto, defaultVideoStarterResolution: video.starterResolution,
  }
}

/** Match each new row's actual task and duration with the same host recommendation. */
export function defaultModelOf(options: StoryboardPlanToArgsOptions, kind: 'image' | 'video', wantsReference = false, parameters: Record<string, unknown> = {}, hasFrames = false): StoryboardDefaultChoice {
  const recommendations = peekGenerationRecommendations()
  if (options.modelEntries && recommendations) {
    const task = kind === 'image' ? (wantsReference ? 'image_edit' : 'text_to_image') : (wantsReference ? 'image_to_video' : 'text_to_video')
    const entries = [...new Set(options.modelEntries.values())]
    // 排着首尾帧的镜头不退到纯文字：那张画面是他安排的接法，丢了要他自己换型号。
    return wantsReference && !hasFrames
      ? storyboardReferenceDefault(entries, kind, parameters, recommendations)
      : storyboardDefaultForTask(entries, task, parameters, recommendations)
  }
  if (!recommendations && (kind === 'image' ? options.defaultImageAuto : options.defaultVideoAuto)) return {}
  return kind === 'image'
    ? { modelKey: options.defaultImageModelKey, modelVendor: options.defaultImageModelVendor, modeId: wantsReference ? options.defaultImageRefModeId ?? options.defaultImageModeId : options.defaultImageModeId, variantId: options.defaultImageVariantId, modelAuto: options.defaultImageAuto }
    : { modelKey: options.defaultVideoModelKey, modelVendor: options.defaultVideoModelVendor, modeId: options.defaultVideoModeId, variantId: options.defaultVideoVariantId, modelAuto: options.defaultVideoAuto, starterResolution: options.defaultVideoStarterResolution }
}

export function hasReferenceBindings(row: { referenceBindings?: Record<string, readonly unknown[]> }): boolean {
  return Object.entries(row.referenceBindings ?? {}).some(([slot, bindings]) => bindings.length > 0 && SLOT_ACCEPTS[slot as ArchetypeReferenceSlotKind]?.includes('image'))
}

export function shotDefaultModel(shot: PlanShot, options: StoryboardPlanToArgsOptions): StoryboardDefaultChoice {
  const kind = (shot.shotKind ?? LEGACY_OMITTED_SHOT_KIND) === 'image' ? 'image' : 'video'
  const fallback = defaultModelOf(options, kind, hasReferenceBindings(shot) || Boolean(shot.frames?.length), { duration: shot.durationSec }, Boolean(shot.frames?.length))
  // A host recommendation supplies an address and tier. Its suggested mode is not a
  // user-selected mode: the actual shot pictures and reference slots determine that.
  if (options.modelEntries && peekGenerationRecommendations()) {
    const { modeId: _suggestedMode, ...model } = fallback
    return model
  }
  return fallback
}

