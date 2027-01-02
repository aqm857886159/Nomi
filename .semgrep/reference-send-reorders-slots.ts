// 规则 reference-send-reorders-slots 的测试夹具

declare function uploadPlacementForMode(meta: unknown, mode: unknown, edgeRefs: unknown): { bySlot: string[][] }
declare function sentValueForSingleSlot(kind: string, edgeRefs: unknown): string
declare function sentReferenceSlots(meta: unknown, mode: unknown, edgeRefs: unknown): { slots: string[][] }

export function badSendReorder(meta: unknown, mode: unknown, edgeReferences: { referenceImages: string[] }) {
  // ruleid: reference-send-reorders-slots
  const placement = uploadPlacementForMode(meta, mode, edgeReferences)
  const uploads = placement.bySlot[0] ?? []
  // ruleid: reference-send-reorders-slots
  const sourceVideoUrl = sentValueForSingleSlot('source_video', edgeReferences)
  // ruleid: reference-send-reorders-slots
  const merged = [...edgeReferences.referenceImages, ...uploads]
  return { sourceVideoUrl, merged }
}

export function goodSingleOrder(meta: unknown, mode: unknown, edgeReferences: { referenceImages: string[] }) {
  // ok: reference-send-reorders-slots
  const card = sentReferenceSlots(meta, mode, edgeReferences)
  return card.slots
}
