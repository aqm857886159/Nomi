import type { ReferenceCounts } from '../videoCapabilities/crossFieldConstraints'
import { SLOT_ACCEPTS } from '../modelArchetypes/anchorPolicy'
import { slotCapacity } from '../modelArchetypes/modeForInputs'
import type { ArchetypeMode, ArchetypeReferenceSlotKind } from '../modelArchetypes/types'
import type { PlanReferenceBinding, PlanShot } from './storyboardPlan'
import type { ShotFrame } from './shotFrames'
import { resolveShotFramesForModel, type ResolvedShotFrameDisplay } from './shotFrameResolver'

/**
 * **一镜这次带哪几张图、各进哪一格**：全仓唯一的一次计算。
 *
 * 行上写「发 / 这次不发 / 用不上」、判缺不缺必填、报价和落画布拼请求，都读这一份；在别处再算一遍，
 * 就会出现行上写发 1 张、扣了钱、请求里一张都没有。
 *
 * 规矩：画面先占位（它就是这一镜要拍的样子），参考图再填剩下的；每格上限、图片总数、参考总数都照选出来的那个方式。
 * 放不下的不丢，列在 `unused` 里由行上点名。
 */
export type ShotInputPlacement = {
  /** 落槽后实际发送的数量。同一张参考只占一个名额，计数与放置共用一次计算。 */
  counts: ReferenceCounts
  display: ResolvedShotFrameDisplay
  /** 这次会发的画面、它落的格和镜内序号（从 1 起），按画面顺序。 */
  pictures: ReadonlyArray<{ frame: ShotFrame; slot: ArchetypeReferenceSlotKind; position: number }>
  /** 这次会发的参考，按行上的格分。 */
  references: Record<string, PlanReferenceBinding[]>
  /** 行上摆着、这次发不出去的参考。 */
  unused: ReadonlyArray<{ slotKey: string; binding: PlanReferenceBinding }>
}

function pictureSlots(display: ResolvedShotFrameDisplay): ShotInputPlacement['pictures'] {
  return display.items.filter((item) => item.included).map(({ frame, badge, position }) => ({
    frame,
    position,
    // 认不出的模型收得下两张以上时，中间那几张没有首尾身份，按参考图走。
    slot: badge === 'last' && display.capability.lastFrameAlone !== 'no' ? 'last_frame'
      : badge === 'first' && display.capability.hasNamedEndpointSlots ? 'first_frame' : 'image_ref',
  }))
}

export function placeShotInputs(
  shot: Pick<PlanShot, 'shotKind' | 'frames' | 'endpointChoice' | 'modelKey' | 'modelVendor' | 'modeId' | 'variantId' | 'referenceBindings'>,
  mode: ArchetypeMode | null | undefined,
): ShotInputPlacement {
  const display = resolveShotFramesForModel(shot, { mode })
  const pictures = pictureSlots(display)
  const references: Record<string, PlanReferenceBinding[]> = {}
  const unused: Array<{ slotKey: string; binding: PlanReferenceBinding }> = []

  const countBySlot = new Map<string, number>()
  const take = (slot: string) => countBySlot.set(slot, (countBySlot.get(slot) ?? 0) + 1)
  // 同一张图请求里只带一次，不重复占名额。
  const sentImages = new Set<string>()
  for (const { frame, slot } of pictures) {
    take(slot)
    if (frame.source.kind !== 'generate') sentImages.add(frame.source.binding.url.trim())
  }
  const capacityOf = (slotKey: string): number => mode
    ? mode.slots.filter((slot) => slot.kind === slotKey).reduce((sum, slot) => sum + slotCapacity(slot), 0)
    : slotKey === 'first_frame' || slotKey === 'last_frame' ? 1 : Infinity
  let imagesLeft = (mode?.attachmentLimits?.maxImages ?? Infinity) - pictures.length
  let totalLeft = (mode?.maxTotalReferences ?? Infinity) - pictures.length

  // 第二张图会当尾帧的方式（有尾帧格或按位置读图）里，参考卡的图不补那个位子：片子会收在定妆图上。
  // 图按格的声明顺序填：尾帧格排在参考图格前面，第二张就进尾帧（参考图格排前面的不会）。
  const secondSlot = mode?.slots.find((slot) => slot.kind === 'last_frame' || slot.kind === 'image_ref')
  const secondIsTail = Boolean(secondSlot && (secondSlot.kind === 'last_frame' || secondSlot.framesByPosition))
    && !pictures.some(({ slot }) => slot === 'last_frame') && !shot.referenceBindings?.last_frame?.length
  let imagesTaken = pictures.length
  for (const [slotKey, list] of Object.entries(shot.referenceBindings ?? {})) {
    const kept: PlanReferenceBinding[] = []
    const capacity = capacityOf(slotKey)
    const isImage = SLOT_ACCEPTS[slotKey as ArchetypeReferenceSlotKind]?.[0] === 'image'
    // 普通图片排在参考卡前面，让它拿靠前的画面位。
    const offered = Array.isArray(list) ? [...list] : []
    if (secondIsTail) offered.sort((a, b) => Number(Boolean(a?.anchorId)) - Number(Boolean(b?.anchorId)))
    for (const binding of offered) {
      const url = binding?.url?.trim()
      if (!url) continue
      if (isImage && capacity > 0 && sentImages.has(url)) { kept.push(binding); continue }
      const wouldBeTail = secondIsTail && isImage && imagesTaken === 1 && Boolean(binding.anchorId) && slotKey !== 'first_frame' && slotKey !== 'last_frame'
      if (wouldBeTail || (countBySlot.get(slotKey) ?? 0) >= capacity || totalLeft <= 0 || (isImage && imagesLeft <= 0)) { unused.push({ slotKey, binding }); continue }
      kept.push(binding)
      take(slotKey)
      totalLeft -= 1
      if (isImage) { imagesLeft -= 1; imagesTaken += 1; sentImages.add(url) }
    }
    references[slotKey] = kept
  }
  return { display, pictures, references, unused, counts: Object.fromEntries(countBySlot) }
}

/** 这个方式的一格这次放了几件（画面 + 参考）。 */
export function placedInSlot(placement: ShotInputPlacement, slotKey: string): number {
  return placement.pictures.filter(({ slot }) => slot === slotKey).length + (placement.references[slotKey]?.length ?? 0)
}
