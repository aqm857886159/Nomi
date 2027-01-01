import { peekVendorPreferenceOrder } from '../../common/useVendorPreference'
import type { VendorMappingsReader } from '../../generationCanvas/nodes/controls/useChannelCreateBody'
import type { ModelOption } from '../../../config/models'
import { findModelOptionByIdentifier } from '../../../config/modelOptionResolvers'
import type { StoryboardPlan } from '../../generationCanvas/agent/storyboardPlan'
import { effectiveShotAspect, planDefaultAspect, resolveShotParams, setPlanDefaultAspect, shotAspectOverride } from '../../generationCanvas/agent/storyboardShotScope'
import type { StoryboardRowRuntime } from './exec/storyboardRowStatus'
import { effectiveStoryboardModelOption, shotModelChoice } from './shotRow/shotRowModel'
import { defaultChoiceForShot, type StoryboardDefaultModels } from './shotRow/useStoryboardDefaultModel'
import { composerEntryIndex, storyboardComposerControls, storyboardComposerMeta } from './shotRow/storyboardComposerModel'
import { localizeAutoOption } from '../../generationCanvas/nodes/parameterOptionPresentation'
import { isParameterControl } from '../../generationCanvas/nodes/controls/parameterControlModel'
import { aspectRatioControlsOf, isAutoOptionValue, offeredAspectRatios, placeAspectRatio, shapeControlKey } from '../../../../electron/shared/aspectRatioValue'

/**
 * 整片画幅的候选 = 参与的模型都做得了的画幅。哪个控件是画幅、它做得了什么只问 `aspectRatioValue`（各家把它叫
 * `aspect_ratio` / `aspectRatio` / `ratio` / `size`，这里不认名字）；按比例比而不是按原值比，写像素的和写比例的才对得上。
 * 没有画幅可选的模型跳过；一个有画幅的都没有 → null。
 */
export function projectAspectOptions(
  plan: StoryboardPlan, imageModelOptions: readonly ModelOption[], videoModelOptions: readonly ModelOption[],
  readMappings?: VendorMappingsReader,
): readonly string[] | null {
  const models = plan.shots.flatMap((shot) => {
    const kind = shot.shotKind === 'image' ? 'image' : 'video'
    const option = findModelOptionByIdentifier(kind === 'image' ? imageModelOptions : videoModelOptions, shot.modelKey, shot.modelVendor)
    const meta = storyboardComposerMeta({ ...shot, params: { ...resolveShotParams(plan, shot), ...(effectiveShotAspect(plan, shot) ? { aspect_ratio: effectiveShotAspect(plan, shot) } : {}) } }, composerEntryIndex(option))
    const controls = aspectRatioControlsOf(storyboardComposerControls(option, meta, kind, readMappings).filter(isParameterControl))
    return shapeControlKey(controls) ? [controls] : []
  })
  if (!models.length) return null
  // 已经存着的整片画幅也是一个候选：老项目存的像素写法（`1280:720`）大家都做得了时照样能选，不因为换了说法变灰。
  const current = planDefaultAspect(plan)
  const candidates = [...new Set([...models.flatMap(offeredAspectRatios), ...(current ? [current] : [])])]
  const usable = candidates.filter((value) => models.every((controls) => placeAspectRatio({ aspect_ratio: value }, controls).outcome === 'placed'))
  // `auto` 和 `adaptive` 是同一档的两家写法（落地时互相认得），只列一个；存着的是哪个就列哪个。
  const auto = usable.includes(current) && isAutoOptionValue(current) ? current : usable.find(isAutoOptionValue)
  return usable.filter((value) => !isAutoOptionValue(value) || value === auto)
}

/**
 * 「按模型默认」括号里那一截：选了它之后，没有自己画幅的镜头发出去是几比几（说法同下面那串候选；自动档回 `auto`）。
 * 都一样才回；说不准就 null——各镜不一样、模型没有画幅可选或没有默认、还不知道用哪个模型、
 * 或视频镜头会带图（画幅跟着图走，见 `videoAspectSeedPatch`）。每一镜用哪个模型、哪个方式，照行上那一份。
 */
export function modelDefaultAspect(
  plan: StoryboardPlan, rows: readonly StoryboardRowRuntime[], imageModelOptions: readonly ModelOption[], videoModelOptions: readonly ModelOption[],
  defaultModels?: StoryboardDefaultModels, readMappings?: VendorMappingsReader,
): string | null {
  const next = setPlanDefaultAspect(plan, '')
  const said = next.shots.flatMap((shot, index) => {
    if (shotAspectOverride(shot) !== null) return []
    const { mode, exec } = rows[index]!
    const kind = shot.shotKind === 'image' ? 'image' : 'video'
    const choice = shotModelChoice(shot, exec.node, defaultChoiceForShot(shot, defaultModels))
    const option = effectiveStoryboardModelOption(kind === 'image' ? imageModelOptions : videoModelOptions, choice, peekVendorPreferenceOrder())
    const takesPictures = shot.anchorIds.length || shot.frames?.length || mode?.slots.some((slot) => slot.kind !== 'audio_ref')
    if (!option || !mode || (kind === 'video' && takesPictures)) return [null]
    const meta = storyboardComposerMeta({ ...shot, ...choice, modelKey: option.modelKey || option.value, modelVendor: option.vendor, modeId: mode.id, params: resolveShotParams(next, shot) }, composerEntryIndex(option))
    const controls = aspectRatioControlsOf(storyboardComposerControls(option, meta, kind, readMappings).filter(isParameterControl))
    const key = shapeControlKey(controls)
    const value = key ? meta[key] : undefined
    if (!key || value === undefined) return [null]
    if (isAutoOptionValue(value)) return ['auto']
    return [offeredAspectRatios(controls).find((name) => placeAspectRatio({ aspect_ratio: name }, controls).parameters[key] === value) ?? null]
  })
  return said.length && said.every((value) => value === said[0]) ? said[0]! : null
}

/** 同一份下拉值供整片画幅和持久化属性门使用；空串明确表示按模型默认。 */
export function storyboardBulkAspectOptions(derived: readonly string[] | null, current: string, autoLabel: string): Array<{ value: string; label: string; disabled?: boolean }> {
  // 存的值原样留着，只换给人看的字：自动那一档和底栏、面板同一个说法。
  const label = (value: string): string => localizeAutoOption(value, value, autoLabel).text
  return [
    { value: '', label: '' },
    ...[...new Set(derived ?? [])].filter(Boolean).map(value => ({ value, label: label(value) })),
    // 旧值照常显示，不因切换连接重写项目。已知不在交集里的值不能再选。
    ...(current && !derived?.includes(current) ? [{ value: current, label: label(current), disabled: derived !== null }] : []),
  ]
}
