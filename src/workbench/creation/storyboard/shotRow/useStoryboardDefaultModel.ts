import React from 'react'
import type { ModelOption } from '../../../../config/models'
import { findModelOptionByIdentifier } from '../../../../config/modelOptionResolvers'
import { peekVendorPreferenceOrder, useVendorPreferenceOrder } from '../../../common/useVendorPreference'
import { getGenerationModelDefaults, subscribeGenerationModelDefaults, type GenerationModelDefaultMap } from '../../../generationCanvas/model/generationModelDefaults'
import { resolveStoryboardImageDefault, resolveStoryboardVideoDefault } from '../../../generationCanvas/agent/availableModels'

type DefaultModelRef = { modelKey?: string; modelVendor?: string }

/** 图片镜、视频镜各自的默认模型。行上写什么、报价、落画布，没选模型的镜头都照这一份。 */
export type StoryboardDefaultModels = Partial<Record<'image' | 'video', ModelOption | null>>

/**
 * 一镜不存模型时，落画布会用哪个模型——和落地同一个解析（`resolveStoryboard*Default`：设置里保存的默认优先，
 * 缺席走兜底阶梯），这里只读它的结果给「默认模型」那一行画图标、写说明，不另写一套规则。
 *
 * 一张分镜表几十行同时问：同一份目录、同一份设置里的默认、同一个供应商次序，同一种类只解析一次；
 * 哪一样变了都重新解析——他刚换了默认模型，行上和报价不许停在旧的那个上。
 */
type Resolved = { defaults: GenerationModelDefaultMap; orderedVendorKeys: readonly string[]; promise: Promise<DefaultModelRef> }
const pending = new WeakMap<readonly ModelOption[], Map<'image' | 'video', Resolved>>()

const resolveDefault = (kind: 'image' | 'video'): Promise<DefaultModelRef> =>
  (kind === 'image' ? resolveStoryboardImageDefault() : resolveStoryboardVideoDefault()).catch(() => ({}))

function resolveOnce(kind: 'image' | 'video', modelOptions: readonly ModelOption[], defaults: GenerationModelDefaultMap, orderedVendorKeys: readonly string[]): Promise<DefaultModelRef> {
  let byKind = pending.get(modelOptions)
  if (!byKind) { byKind = new Map(); pending.set(modelOptions, byKind) }
  const known = byKind.get(kind)
  if (known?.defaults === defaults && known.orderedVendorKeys === orderedVendorKeys) return known.promise
  const promise = resolveDefault(kind)
  byKind.set(kind, { defaults, orderedVendorKeys, promise })
  return promise
}

/** 不在组件里的入口（报价、助手出片、时间线补片）问同一个答案，问的那一刻现解析，和落画布一样。 */
export async function loadStoryboardDefaultModels(imageModelOptions: readonly ModelOption[], videoModelOptions: readonly ModelOption[]): Promise<StoryboardDefaultModels> {
  const load = async (kind: 'image' | 'video', options: readonly ModelOption[]) => {
    const ref = await resolveDefault(kind)
    return ref.modelKey ? findModelOptionByIdentifier(options, ref.modelKey, ref.modelVendor, peekVendorPreferenceOrder()) : null
  }
  const [image, video] = await Promise.all([load('image', imageModelOptions), load('video', videoModelOptions)])
  return { image, video }
}

/** 整张表问两种镜头各自的默认模型。 */
export function useStoryboardDefaultModels(imageModelOptions: readonly ModelOption[], videoModelOptions: readonly ModelOption[]): StoryboardDefaultModels {
  const orderedVendorKeys = useVendorPreferenceOrder()
  const image = useStoryboardDefaultModel('image', imageModelOptions, orderedVendorKeys)
  const video = useStoryboardDefaultModel('video', videoModelOptions, orderedVendorKeys)
  return React.useMemo(() => ({ image, video }), [image, video])
}

export function useStoryboardDefaultModel(
  kind: 'image' | 'video',
  modelOptions: readonly ModelOption[],
  orderedVendorKeys: readonly string[],
): ModelOption | null {
  const [ref, setRef] = React.useState<DefaultModelRef>({})
  const defaults = React.useSyncExternalStore(subscribeGenerationModelDefaults, getGenerationModelDefaults, getGenerationModelDefaults)
  React.useEffect(() => {
    let live = true
    // 解析出来还是同一个模型就留着原来那份：不然清单引用一变就重画、重画又变引用，整张表停不下来。
    void resolveOnce(kind, modelOptions, defaults, orderedVendorKeys).then((next) => {
      if (live) setRef((now) => (now.modelKey === next.modelKey && now.modelVendor === next.modelVendor ? now : next))
    })
    return () => { live = false }
  }, [kind, modelOptions, defaults, orderedVendorKeys])
  return ref.modelKey ? findModelOptionByIdentifier(modelOptions, ref.modelKey, ref.modelVendor, orderedVendorKeys) : null
}
