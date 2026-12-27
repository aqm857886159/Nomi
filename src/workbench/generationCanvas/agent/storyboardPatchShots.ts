import { validateAnchorModelFit, type AnchorModelFitIssue } from './storyboardAnchorPolicy'
import { LEGACY_OMITTED_SHOT_KIND } from '../../../../electron/shared/storyboard/storyboardPlan'
import { changedShotIndexesSchema, type CanvasWriteInput } from '../../../../electron/shared/agentCapabilities/canvasWrite'
import { stableShotId, type StoryboardPlan } from './storyboardPlan'
import { planModelSelection, shotKindPatch, shotPositionOf, updateShotAt, type PlanShotPatch } from './storyboardPlanEdits'
import { clearedWith } from '../../../../electron/shared/storyboard/shotFields'
import { foldRatioIntoSlot, setShotAspectOverride, withOwnAspect } from '../../../../electron/shared/storyboard/storyboardShotScope'
import { mergeNamedParameters } from '../../../../electron/shared/generationParameterPatch'
import { ASPECT_RATIO_SEMANTIC_KEY } from '../../../../electron/shared/aspectRatioValue'
import { SECONDS_KEYS, paramSeconds } from '../../../../electron/shared/videoCapabilities/paramValue'

export type StoryboardPatchShotsInput = Extract<CanvasWriteInput, { operation: 'patch_shots' }>

export type StoryboardPatchShotsPreview<P extends StoryboardPlan = StoryboardPlan> = Readonly<{
  nextPlan: P
  changedShotIndexes: number[]
  changedFields: string[]
  anchorIssues: AnchorModelFitIssue[]
}>

export class StoryboardPatchShotsError extends Error {
  readonly code: 'capability_input_invalid' | 'capability_target_stale'

  constructor(code: 'capability_input_invalid' | 'capability_target_stale', message: string) {
    super(message)
    this.name = 'StoryboardPatchShotsError'
    this.code = code
  }
}

function selectedPositions(plan: StoryboardPlan, input: StoryboardPatchShotsInput): number[] {
  const positions = input.select.kind === 'all'
    ? plan.shots.map((_shot, position) => position)
    : [...new Set(input.select.indexes)].map((index) => index - 1)
  if (positions.length === 0) {
    throw new StoryboardPatchShotsError(
      'capability_target_stale',
      '当前分镜方案没有可修改的镜头。请先生成至少一个镜头。',
    )
  }
  const outOfRange = positions.filter((position) => position < 0 || position >= plan.shots.length)
  if (outOfRange.length) {
    throw new StoryboardPatchShotsError(
      'capability_target_stale',
      `镜号 ${outOfRange.map((position) => position + 1).join('、')} 超出范围：当前方案共 ${plan.shots.length} 镜（镜号 1-${plan.shots.length}）。`,
    )
  }
  return positions
}

/** 改一镜 = 只动这次点名的格子。能点名哪几格是 `SHOT_FIELDS` 的「改镜」那一列，多一列不用回来改这里。 */
function patchShotAt<P extends StoryboardPlan>(plan: P, position: number, patch: StoryboardPatchShotsInput['patch']): P {
  const shot = plan.shots[position]!
  const { promptAppend, params, aspectRatio, shotKind, modelKey, modelVendor, variantId, ...named } = patch
  const kindChanged = shotKind !== undefined && shotKind !== (shot.shotKind ?? LEGACY_OMITTED_SHOT_KIND)
  // 同一个模型再点一遍不算换：这一镜的方式、档位都留着。
  const newModel = modelKey !== undefined && !(modelKey === shot.modelKey && modelVendor === shot.modelVendor)
  // 他没提的参数，换了模型也留着（和起草那条路 `patchStoryboardSubject` 一样）：清掉的话 720p 会悄悄变成新模型默认的 1080p。
  // 换了种类才清：图片和视频的参数不是同一套。
  const kept = kindChanged ? {} : foldRatioIntoSlot(shot.params ?? {}, shot)
  const next: PlanShotPatch = {
    ...(kindChanged ? shotKindPatch(shot, shotKind) : {}),
    ...(newModel ? { ...planModelSelection(modelKey, modelVendor, variantId), ...(Object.keys(kept).length ? { params: kept } : {}) }
      : variantId === undefined ? {} : { variantId }),
    ...named,
  }
  if (promptAppend !== undefined && !shot.prompt.endsWith(promptAppend)) next.prompt = `${shot.prompt}${shot.prompt ? '，' : ''}${promptAppend}`
  if (next.prompt !== undefined) Object.assign(next, clearedWith('prompt'))
  if (params === undefined && aspectRatio === undefined) return updateShotAt(plan, position, next)
  // 秒数住 `durationSec`、比例住比例槽：写在参数里的也收进各自那一个家，不留第二份。
  const settings: Record<string, unknown> = { ...params, ...(aspectRatio === undefined ? {} : { [ASPECT_RATIO_SEMANTIC_KEY]: aspectRatio }) }
  const seconds = paramSeconds(settings)
  if (seconds) {
    if (named.durationSec === undefined) next.durationSec = seconds
    for (const key of SECONDS_KEYS) delete settings[key]
  }
  const model = { ...shot, ...next }
  // 这一镜原来的比例先收进槽，点名的才盖得住它（老方案写在模型自己的尺寸键上）。
  const { aspect_ratio: aspect, ...others } = foldRatioIntoSlot(settings, model)
  const merged = mergeNamedParameters(kept, others)
  next.params = typeof aspect === 'string' ? withOwnAspect({ ...model, params: merged }, aspect).params : merged
  const patched = updateShotAt(plan, position, next)
  // 写 null = 收回，跟回整片。`updateShotAt` 会替这一镜留住它自己的画幅，所以收回得明说。
  return aspect === null ? setShotAspectOverride(patched, position, null) : patched
}

/**
 * Pure preview/apply calculation shared by the real renderer path and its tests.
 *
 * `numbered` = 「第几镜」说的是哪一份：查目录的那一会儿他插了一镜、移了一镜，镜号就换了主人。
 * 按那一份把镜号认成稳定编号，再到 `plan` 里找同一镜；找不到就说它不在了，不改到别的镜上。
 */
export function previewStoryboardPatchShots<P extends StoryboardPlan>(
  plan: P,
  input: StoryboardPatchShotsInput,
  numbered: StoryboardPlan = plan,
): StoryboardPatchShotsPreview<P> {
  const selected = selectedPositions(numbered, input)
  if (!changedShotIndexesSchema.safeParse(selected.map((position) => position + 1)).success) {
    throw new StoryboardPatchShotsError('capability_input_invalid', '镜号必须是从 1 开始的整数。')
  }
  const positions = selected.map((position) => {
    const now = shotPositionOf(plan, stableShotId(numbered.shots[position]!))
    if (now < 0) throw new StoryboardPatchShotsError('capability_target_stale', `第 ${position + 1} 镜已经被删掉了，没有改动。请先重新读一遍方案。`)
    return now
  })
  let nextPlan = plan
  const changedFields = new Set<string>()
  for (const position of positions) {
    nextPlan = patchShotAt(nextPlan, position, input.patch)
    for (const field of Object.keys(input.patch)) changedFields.add(field === 'promptAppend' ? 'prompt' : field)
  }
  return {
    nextPlan,
    anchorIssues: validateAnchorModelFit(nextPlan),
    changedShotIndexes: positions.map((position) => position + 1).sort((a, b) => a - b),
    changedFields: [...changedFields],
  }
}
