import type { ArchetypeReferenceSlot, ArchetypeReferenceSlotKind } from './types'
import { loweringAsArray } from '../generationLowering/slotInputKeys'

import type { AnchorConsumption } from '../videoCapabilities/types'
export type { AnchorConsumption } from '../videoCapabilities/types'
export type ReferenceAssetKind = 'image' | 'video' | 'audio'

/** Shared by edge admission and storyboard policy; never inferred from model names. */
export const SLOT_ACCEPTS: Record<ArchetypeReferenceSlotKind, readonly ReferenceAssetKind[]> = {
  first_frame: ['image', 'video'],
  last_frame: ['image'],
  image_ref: ['image'],
  video_ref: ['video'],
  source_video: ['video'],
  audio_ref: ['audio'],
}

/**
 * 认不出档案的节点（没选模型、有模型没档案的中转）每种素材一个不设上限的列表格；这一类节点收哪几种由渲染层按内置档案现算。
 * 标签和档案槽一样是档案键，显示时过 translateModelDisplayText（词典里本来就有这三个）。
 */
export const GENERIC_REFERENCE_SLOTS: ReadonlyArray<{ asset: ReferenceAssetKind; slot: ArchetypeReferenceSlot }> = [
  { asset: 'image', slot: { kind: 'image_ref', label: '参考图', min: 0 } },
  { asset: 'video', slot: { kind: 'video_ref', label: '参考视频', min: 0 } },
  { asset: 'audio', slot: { kind: 'audio_ref', label: '参考音频', min: 0 } },
]

type ModeSlots = { slots: readonly { kind: ArchetypeReferenceSlotKind; characterIndexed?: boolean; roleName?: string }[] }

/** Derived capability, never authored in profiles. Generic image slots also accept character sheets. */
export function anchorsConsumedBy(mode: ModeSlots): AnchorConsumption[] {
  const consumed = new Set<AnchorConsumption>()
  for (const slot of mode.slots) {
    if (!SLOT_ACCEPTS[slot.kind].includes('image')) continue
    if (slot.kind === 'image_ref') consumed.add(slot.characterIndexed ? 'character' : 'scene')
    else consumed.add('firstFrame')
  }
  return consumed.size ? [...consumed] : ['none']
}

type FrameSlot = Pick<ArchetypeReferenceSlot, 'kind' | 'max' | 'framesByPosition'>
/** 真参考图格：多出来的图在这里不当首尾帧用（按位置读图的格和单图位不算）。 */
export const isReferenceImageSlot = (slot: FrameSlot): boolean => slot.kind === 'image_ref' && !slot.framesByPosition && slot.max !== 1
/** 收图、却只有画面格的方式（首帧 / 首尾帧 / 按位置读图 / 单图位）：放进去的图就是片子的画面。 */
export const takesFramesOnly = (slots: readonly FrameSlot[]): boolean =>
  slots.some((slot) => SLOT_ACCEPTS[slot.kind].includes('image')) && !slots.some(isReferenceImageSlot)

/** 自接方式逐个计容量。首尾帧各一张算两张，不跨方式相加；数组槽未填上限时沿用原有可多选语义，显式标量槽无上限时仍按 1 张计。 */
export function acceptsMultipleDeclaredImages(slots: readonly Pick<ArchetypeReferenceSlot, 'kind' | 'max' | 'asArray'>[]): boolean {
  return slots.reduce((count, slot) => SLOT_ACCEPTS[slot.kind][0] === 'image' ? count + (slot.max ?? (loweringAsArray(slot) ? Infinity : 1)) : count, 0) > 1
}
