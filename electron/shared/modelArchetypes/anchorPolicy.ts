import type { ArchetypeReferenceSlot, ArchetypeReferenceSlotKind } from './types'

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
