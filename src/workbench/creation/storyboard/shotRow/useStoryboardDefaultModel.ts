import React from 'react'
import type { ModelOption } from '../../../../config/models'
import { findModelOptionByIdentifier } from '../../../../config/modelOptionResolvers'
import { peekVendorPreferenceOrder, useVendorPreferenceOrder } from '../../../common/useVendorPreference'
import { getGenerationModelDefaults, subscribeGenerationModelDefaults, type GenerationModelDefaultMap } from '../../../generationCanvas/model/generationModelDefaults'
import { buildAgentModelEntries, resolveStoryboardImageDefault, resolveStoryboardVideoDefault, type StoryboardDefaultChoice } from '../../../generationCanvas/agent/availableModels'

import { hasReferenceBindings, defaultModelOf, shotDefaultModel, type StoryboardPlanToArgsOptions } from '../../../generationCanvas/agent/storyboardModelDefaults'
import type { PlanShot } from '../../../../../electron/shared/storyboard/storyboardPlan'
import { peekGenerationRecommendations, subscribeCatalogStore } from '../../../../config/modelCatalogCache'
import { buildModelEntryIndex } from '../../../../../electron/shared/canvas/plannedNodeMeta'

type DefaultModelRef = StoryboardDefaultChoice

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

function landingForOptions(image: StoryboardDefaultChoice, video: StoryboardDefaultChoice, options: readonly ModelOption[]): StoryboardPlanToArgsOptions {
  return { ...storyboardDefaultLandingOptions(image, video), ...(peekGenerationRecommendations() ? { modelEntries: buildModelEntryIndex(buildAgentModelEntries(options)) } : {}) }
}

/** 图片镜、视频镜各自的默认模型。行上写什么、报价、落画布，没选模型的镜头都照这一份。 */
export type StoryboardDefaultModels = Partial<Record<'image' | 'video', ModelOption | null>> & { landing?: StoryboardPlanToArgsOptions }

export function defaultChoiceForShot(shot: PlanShot, defaults?: StoryboardDefaultModels): StoryboardDefaultChoice {
  if (defaults?.landing) return shotDefaultModel(shot, defaults.landing)
  const option = defaults?.[shot.shotKind === 'image' ? 'image' : 'video']
  return option ? { modelKey: option.modelKey ?? option.value, modelVendor: option.vendor } : {}
}

/**
 * 一镜不存模型时，落画布会用哪个模型——和落地同一个解析（`resolveStoryboard*Default`：设置里保存的默认优先，
 * 缺席走兜底阶梯），这里只读它的结果给「默认模型」那一行画图标、写说明，不另写一套规则。
 *
 * 一张分镜表几十行同时问：同一份目录、同一份设置里的默认、同一个供应商次序，同一种类只解析一次；
 * 哪一样变了都重新解析——他刚换了默认模型，行上和报价不许停在旧的那个上。
 */
type Resolved = { recommendations: ReturnType<typeof peekGenerationRecommendations>; defaults: GenerationModelDefaultMap; orderedVendorKeys: readonly string[]; promise: Promise<DefaultModelRef> }
const pending = new WeakMap<readonly ModelOption[], Map<'image' | 'video', Resolved>>()

const resolveDefault = (kind: 'image' | 'video'): Promise<DefaultModelRef> =>
  (kind === 'image' ? resolveStoryboardImageDefault() : resolveStoryboardVideoDefault()).catch(() => ({}))

function resolveOnce(kind: 'image' | 'video', modelOptions: readonly ModelOption[], defaults: GenerationModelDefaultMap, orderedVendorKeys: readonly string[], recommendations: ReturnType<typeof peekGenerationRecommendations>): Promise<DefaultModelRef> {
  let byKind = pending.get(modelOptions)
  if (!byKind) { byKind = new Map(); pending.set(modelOptions, byKind) }
  const known = byKind.get(kind)
  if (known?.recommendations === recommendations && known.defaults === defaults && known.orderedVendorKeys === orderedVendorKeys) return known.promise
  const promise = resolveDefault(kind)
  byKind.set(kind, { recommendations, defaults, orderedVendorKeys, promise })
  return promise
}

/** 不在组件里的入口（报价、助手出片、时间线补片）问同一个答案，问的那一刻现解析，和落画布一样。 */
export async function loadStoryboardDefaultModels(imageModelOptions: readonly ModelOption[], videoModelOptions: readonly ModelOption[]): Promise<StoryboardDefaultModels> {
  const [image, video] = await Promise.all([resolveDefault('image'), resolveDefault('video')])
  const option = (options: readonly ModelOption[], choice: StoryboardDefaultChoice) => choice.modelKey
    ? findModelOptionByIdentifier(options, choice.modelKey, choice.modelVendor, peekVendorPreferenceOrder()) : null
  return { image: option(imageModelOptions, image), video: option(videoModelOptions, video), landing: landingForOptions(image, video, [...imageModelOptions, ...videoModelOptions]) }
}

/** 整张表问两种镜头各自的默认模型。 */
export function useStoryboardDefaultModels(imageModelOptions: readonly ModelOption[], videoModelOptions: readonly ModelOption[]): StoryboardDefaultModels {
  const orderedVendorKeys = useVendorPreferenceOrder()
  const image = useStoryboardDefaultModel('image', imageModelOptions, orderedVendorKeys)
  const video = useStoryboardDefaultModel('video', videoModelOptions, orderedVendorKeys)
  const recommendations = React.useSyncExternalStore(subscribeCatalogStore, peekGenerationRecommendations, peekGenerationRecommendations)
  return React.useMemo(() => ({
    image: findModelOptionByIdentifier(imageModelOptions, image.modelKey, image.modelVendor, orderedVendorKeys),
    video: findModelOptionByIdentifier(videoModelOptions, video.modelKey, video.modelVendor, orderedVendorKeys),
    landing: landingForOptions(image, video, [...imageModelOptions, ...videoModelOptions]),
  }), [image, video, imageModelOptions, videoModelOptions, orderedVendorKeys, recommendations])
}

export function useStoryboardDefaultModel(
  kind: 'image' | 'video',
  modelOptions: readonly ModelOption[],
  orderedVendorKeys: readonly string[],
  shot?: PlanShot,
  frame?: { referenceBindings?: Record<string, readonly unknown[]>; params?: Record<string, unknown> },
): StoryboardDefaultChoice {
  const [ref, setRef] = React.useState<DefaultModelRef>({})
  const defaults = React.useSyncExternalStore(subscribeGenerationModelDefaults, getGenerationModelDefaults, getGenerationModelDefaults)
  const recommendations = React.useSyncExternalStore(subscribeCatalogStore, peekGenerationRecommendations, peekGenerationRecommendations)
  const landing = React.useMemo(() => landingForOptions(kind === 'image' ? ref : {}, kind === 'video' ? ref : {}, modelOptions), [kind, ref, modelOptions, recommendations])
  React.useEffect(() => {
    let live = true
    // 解析出来还是同一个模型就留着原来那份：不然清单引用一变就重画、重画又变引用，整张表停不下来。
    void resolveOnce(kind, modelOptions, defaults, orderedVendorKeys, recommendations).then((next) => {
      if (live) setRef((now) => (JSON.stringify(now) === JSON.stringify(next) ? now : next))
    })
    return () => { live = false }
  }, [kind, modelOptions, defaults, orderedVendorKeys, recommendations])
  return React.useMemo(() => {
    if (shot) return shotDefaultModel(shot, landing)
    if (frame) return defaultModelOf(landing, 'image', hasReferenceBindings(frame), frame.params)
    // A live snapshot with no matching task must never retain an earlier automatic suggestion.
    return recommendations ? defaultModelOf(landing, kind) : ref.modelAuto ? {} : ref
  }, [shot, frame, landing, recommendations, kind, ref])
}
