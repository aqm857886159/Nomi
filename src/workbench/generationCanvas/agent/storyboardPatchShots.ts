import { validateAnchorModelFit, type AnchorModelFitIssue } from './storyboardAnchorPolicy'
import { LEGACY_OMITTED_SHOT_KIND } from '../../../../electron/shared/storyboard/storyboardPlan'
import { changedShotIndexesSchema, type CanvasWriteInput } from '../../../../electron/shared/agentCapabilities/canvasWrite'
import { withOwnAspect } from '../../../../electron/shared/storyboard/storyboardShotScope'
import { stableShotId, type PlanShot, type StoryboardPlan } from './storyboardPlan'
import { shotKindPatch, shotPositionOf, updateShotAt, type PlanShotPatch } from './storyboardPlanEdits'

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

function patchShot(shot: PlanShot, patch: StoryboardPatchShotsInput['patch']): PlanShotPatch {
  const { shotKind } = patch
  const changingKind = shotKind !== undefined && shotKind !== (shot.shotKind ?? LEGACY_OMITTED_SHOT_KIND)
  const next: PlanShotPatch = changingKind ? shotKindPatch(shot, shotKind) : {}
  if (patch.promptAppend !== undefined && !shot.prompt.endsWith(patch.promptAppend)) {
    next.prompt = `${shot.prompt}${shot.prompt ? '，' : ''}${patch.promptAppend}`
    next.promptSegments = undefined
  }
  if (patch.prompt !== undefined) {
    next.prompt = patch.prompt
    next.promptSegments = undefined
  }
  if (patch.durationSec !== undefined) next.durationSec = patch.durationSec
  if (patch.aspectRatio !== undefined) {
    next.params = withOwnAspect({ ...shot, ...next }, patch.aspectRatio).params
  }
  // The capability schema already requires modelKey and modelVendor together; the pair is written as one
  // value here too (PlanShotPatch forbids a lone half). A model identity change cannot reuse a mode chosen
  // for the previous model; params stay because aspectRatio may arrive in the same patch.
  // The variant belongs to the model: naming the same model again keeps the row's variant, a new one starts at its default.
  if (patch.modelKey !== undefined) {
    const sameModel = patch.modelKey === shot.modelKey && patch.modelVendor === shot.modelVendor
    return { ...next, modelKey: patch.modelKey, modelVendor: patch.modelVendor, modeId: undefined, variantId: sameModel ? shot.variantId : undefined }
  }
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
