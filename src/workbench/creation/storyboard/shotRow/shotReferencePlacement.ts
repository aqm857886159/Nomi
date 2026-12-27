import type { ArchetypeMode, ArchetypeReferenceSlot, ModelArchetype } from '../../../../../electron/shared/modelArchetypes/types'
import type { PlanShot } from '../../../generationCanvas/agent/storyboardPlan'
import { slotAsArray } from '../../../generationCanvas/nodes/controls/archetypeMeta'
import { droppedMentionUrls, mentionUrlsInOrder } from '../../../assets/promptMentions'
import { imageReferenceMode } from '../exec/storyboardAutoReference'
import { appendBinding, bindingsOf, boundUrls, dropBindingsForUrls, slotForReference, type ShotReferencePick } from './shotReferenceSlots'

/**
 * 往一行里放一张参考图：参考条的「+」、提示词里 @、粘贴、撤销回来，问的都是这里。
 * 放哪一格、要不要换方式、放不下是因为什么，只在这里判断一次。
 */

/** 放图要看这一行的三样。`canSwitchMode` = 还没出过结果、也不在出：换了方式就和手上的结果对不上了。 */
export type ReferenceRow = { mode: ArchetypeMode | null; archetype: ModelArchetype | null; canSwitchMode: boolean }

/** 放一张参考碰得到的两样，镜头行和参考卡都有。 */
export type ReferenceOwner = Pick<PlanShot, 'referenceBindings' | 'modeId'>

/** 没放进去，和为什么。 */
export type RefusedReference = Pick<ShotReferencePick, 'url' | 'name'> & (
  | { status: 'no-slot' }
  | { status: 'wrong-kind'; slot: ArchetypeReferenceSlot }
  | { status: 'full'; slot: ArchetypeReferenceSlot; max: number }
)

type Placement = { status: 'placed'; patch: ReferenceOwner } | RefusedReference

/** 图放进哪种方式：现在的方式收参考就是它；收不了（文生图、文生视频）又还能换 → 同一个模型里能收参考图的那个。 */
export function modeTakingReferences({ mode, archetype, canSwitchMode }: ReferenceRow): ArchetypeMode | null {
  if (!mode || mode.slots.length > 0) return mode
  return canSwitchMode ? imageReferenceMode(archetype) : null
}

/** 换方式和放参考是**一个**补丁。单张的格子已经有图时，`replaceSingle` 决定换掉它还是算满了。 */
export function placeReference(row: ReferenceRow, latest: ReferenceOwner, { kind, ...binding }: ShotReferencePick, replaceSingle: boolean): Placement {
  const mode = modeTakingReferences(row)
  const [first] = mode?.slots ?? []
  const why = { url: binding.url, ...(binding.name ? { name: binding.name } : {}) }
  if (!mode || !first) return { ...why, status: 'no-slot' }
  const slot = slotForReference(mode, latest.referenceBindings, kind)
  if (!slot) return { ...why, status: 'wrong-kind', slot: first }
  if (!replaceSingle && !slotAsArray(slot) && bindingsOf(latest.referenceBindings, slot.kind).length > 0) return { ...why, status: 'full', slot, max: 1 }
  const result = appendBinding(latest.referenceBindings, slot, binding, kind)
  if (result.status === 'full') return { ...why, status: 'full', slot, max: result.max }
  if (result.status === 'wrong-kind') return { ...why, status: 'wrong-kind', slot }
  return {
    status: 'placed',
    patch: { ...(mode === row.mode ? {} : { modeId: mode.id }), ...(result.status === 'added' ? { referenceBindings: result.next } : {}) },
  }
}

/**
 * 字变了，参考列跟着变。打 @、粘贴、撤销回来、删掉，都是这一条路：
 * - 少一枚 → 那张图从参考列拿走；没被 @ 过、只摆在参考列里的不受影响；
 * - 多一枚 → 放进参考列（`placeReference`，和「+」同一个判断）；单张的格子已经有图时不换掉它；
 * - 放不下的列在 `refused`，编辑器当场把它从字里去掉（`PromptEditor` 的 `refusedMentions`）；
 * - 两版都有的不碰：老项目里字里有、参考列里没有的那枚，改别的字不会动它。
 */
export function followMentions(
  row: ReferenceRow,
  latest: Pick<PlanShot, 'prompt'> & ReferenceOwner,
  nextPrompt: string,
  referenceByUrl: (url: string) => ShotReferencePick,
): { patch: ReferenceOwner; refused: RefusedReference[] } {
  const kept = dropBindingsForUrls(latest.referenceBindings, droppedMentionUrls(latest.prompt, nextPrompt))
  let patch: ReferenceOwner = kept === latest.referenceBindings ? {} : { referenceBindings: kept }
  const refused: RefusedReference[] = []
  const before = new Set(mentionUrlsInOrder(latest.prompt))
  for (const url of mentionUrlsInOrder(nextPrompt)) {
    const { referenceBindings } = { ...latest, ...patch }
    // 未知档案只允许引用已经存在的绑定，不能凭候选新建槽位。明确的模式仍只认生效槽。
    const alreadySent = !row.mode && !row.archetype
      ? boundUrls(referenceBindings).has(url)
      : row.mode?.slots.some((slot) => bindingsOf(referenceBindings, slot.kind).some((binding) => binding.url === url))
    if (before.has(url) || alreadySent) continue
    const placement = placeReference(row, { referenceBindings }, referenceByUrl(url), false)
    if (placement.status === 'placed') patch = { ...patch, ...placement.patch }
    else refused.push(placement)
  }
  return { patch, refused }
}
