// 方案落笔时的一道：一行刚放上第一张画面，存着的方式收不了它，就放开回自动（怎么判在 `releaseModeForPicture`）。
// 能放画面的地方很多：加号、恢复草稿、整片「先出首帧」、助手，以后还会有。各处自己清，漏一处，那一处放的图就发不出去；
// 所以只在写进方案的这一处清。撤销、重做、读盘不走这里，原样回去。
import type { ModelArchetype } from '../../../../electron/shared/modelArchetypes/types'
import { hasPictures, releaseModeForPicture } from '../../../../electron/shared/storyboard/shotFrameResolver'
import { stableShotId } from '../../../../electron/shared/storyboard/storyboardSubjectIdentity'
import { peekCatalogModelOptions } from '../../../config/modelCatalogCache'
import { findModelOptionByIdentifier } from '../../../config/modelOptionResolvers'
import { peekVendorPreferenceOrder } from '../../common/useVendorPreference'
import { resolveArchetypeForOption } from '../nodes/nodeModelArchetype'
import type { PlanShot, StoryboardPlan } from './storyboardPlan'

/** 这一行会发给哪个模型：他自己接的也认得。没记模型的跟默认，默认是谁这里不等着算，给出他能选的全部。目录还没读好、没有这个模型 → 不给。 */
function archetypesFor(shot: PlanShot): readonly ModelArchetype[] | undefined {
  const options = peekCatalogModelOptions('video', 'any-published') ?? []
  const picked = shot.modelKey ? [findModelOptionByIdentifier(options, shot.modelKey, shot.modelVendor, peekVendorPreferenceOrder())] : options
  const found = picked.flatMap((option) => (option && resolveArchetypeForOption(option, { variantId: shot.variantId, modelId: option.modelKey || option.value })) || [])
  return found.length ? found : undefined
}

/** 只看原来就在、这一下才有了画面的行；新添的、复制来的行照它带来的样子。一行都没放开就原样交回。 */
export function releaseModesForFirstPictures<P extends StoryboardPlan>(before: StoryboardPlan, after: P): P {
  if (after === before || after.shots === before.shots) return after
  const earlier = new Map(before.shots.map((shot) => [stableShotId(shot), shot]))
  const shots = after.shots.map((shot) => {
    const was = earlier.get(stableShotId(shot))
    return shot.modeId && was && !hasPictures(was) && hasPictures(shot) ? releaseModeForPicture(shot, archetypesFor(shot)) : shot
  })
  return shots.some((shot, index) => shot !== after.shots[index]) ? { ...after, shots } : after
}
