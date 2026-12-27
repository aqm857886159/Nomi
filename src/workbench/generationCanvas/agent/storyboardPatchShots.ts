import { validateAnchorModelFit, type AnchorModelFitIssue } from './storyboardAnchorPolicy'
import { LEGACY_OMITTED_SHOT_KIND } from '../../../../electron/shared/storyboard/storyboardPlan'
import { changedShotIndexesSchema, type CanvasWriteInput } from '../../../../electron/shared/agentCapabilities/canvasWrite'
import { stableShotId, type PlanShot, type StoryboardPlan } from './storyboardPlan'
import { planModelSelection, shotKindPatch, shotPositionOf, updateShotAt, type PlanShotPatch } from './storyboardPlanEdits'
import { clearedWith } from '../../../../electron/shared/storyboard/shotFields'
import { foldRatioIntoSlot } from '../../../../electron/shared/storyboard/storyboardShotScope'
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
function patchShot(shot: PlanShot, patch: StoryboardPatchShotsInput['patch']): PlanShotPatch {
  const { promptAppend, params, aspectRatio, shotKind, modelKey, modelVendor, variantId, ...named } = patch
  const kindChanged = shotKind !== undefined && shotKind !== (shot.shotKind ?? LEGACY_OMITTED_SHOT_KIND)
  // 同一个模型再点一遍不算换：这一镜的方式、档位、参数都留着。
  const newModel = modelKey !== undefined && !(modelKey === shot.modelKey && modelVendor === shot.modelVendor)
  const next: PlanShotPatch = {
    ...(kindChanged ? shotKindPatch(shot, shotKind) : {}),
    ...(newModel ? planModelSelection(modelKey, modelVendor, variantId) : variantId === undefined ? {} : { variantId }),
    ...named,
  }
  if (promptAppend !== undefined && !shot.prompt.endsWith(promptAppend)) next.prompt = `${shot.prompt}${shot.prompt ? '，' : ''}${promptAppend}`
  if (next.prompt !== undefined) Object.assign(next, clearedWith('prompt'))
  if (params === undefined && aspectRatio === undefined) return next
  // 秒数住 `durationSec`、比例住比例槽：写在参数里的也收进各自那一个家，不留第二份。
  const settings: Record<string, unknown> = { ...params, ...(aspectRatio === undefined ? {} : { [ASPECT_RATIO_SEMANTIC_KEY]: aspectRatio }) }
  const seconds = paramSeconds(settings)
  if (seconds) {
    if (named.durationSec === undefined) next.durationSec = seconds
    for (const key of SECONDS_KEYS) delete settings[key]
  }
  const model = { ...shot, ...next }
  next.params = foldRatioIntoSlot(mergeNamedParameters(kindChanged || newModel ? {} : shot.params ?? {}, settings), model)
  return next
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
    const patch = patchShot(nextPlan.shots[position], input.patch)
    nextPlan = updateShotAt(nextPlan, position, patch)
    for (const field of Object.keys(input.patch)) changedFields.add(field === 'promptAppend' ? 'prompt' : field)
  }
  return {
    nextPlan,
    anchorIssues: validateAnchorModelFit(nextPlan),
    changedShotIndexes: positions.map((position) => position + 1).sort((a, b) => a - b),
    changedFields: [...changedFields],
  }
}
