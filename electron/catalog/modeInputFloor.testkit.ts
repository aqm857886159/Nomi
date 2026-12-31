import type { ArchetypeMode, ArchetypeReferenceSlotKind } from "../shared/modelArchetypes/types";

export const routeAssetUrl = (kind: string, i: number) => `https://assets.example.com/routes/${kind}-${i}.${kind === "video" ? "mp4" : kind === "audio" ? "mp3" : "png"}`;

/** 每种槽至少放几件：先满足各槽下限，再补足这个方式的参考下限（例如 Muse、MAGI 的任一份参考）。 */
export function countsAtFloor(mode: ArchetypeMode): Partial<Record<ArchetypeReferenceSlotKind, number>> {
  let missing = Math.max(0, (mode.minReferences ?? 0) - mode.slots.reduce((sum, slot) => sum + slot.min, 0));
  const counts: Partial<Record<ArchetypeReferenceSlotKind, number>> = {};
  for (const slot of mode.slots) {
    const extra = Math.min(missing, (slot.max ?? Infinity) - slot.min);
    missing -= extra;
    if (slot.min + extra > 0) counts[slot.kind] = (counts[slot.kind] ?? 0) + slot.min + extra;
  }
  return counts;
}

/** 同一份下限，写成标准输入键。 */
export function inputsAtFloor(mode: ArchetypeMode): Record<string, unknown> {
  const counts = countsAtFloor(mode);
  const need = (kind: ArchetypeReferenceSlotKind) => counts[kind] ?? 0;
  const list = (kind: string, n: number) => Array.from({ length: n }, (_, i) => routeAssetUrl(kind, i + 1));
  const images = need("image_ref");
  const videos = need("video_ref") + need("source_video");
  const audios = need("audio_ref");
  return {
    ...(need("first_frame") ? { firstFrameUrl: routeAssetUrl("first", 1) } : {}),
    ...(need("last_frame") ? { lastFrameUrl: routeAssetUrl("last", 1) } : {}),
    ...(images ? { referenceImages: list("image", images) } : {}),
    ...(videos ? { referenceVideoUrls: list("video", videos) } : {}),
    ...(audios ? { referenceAudioUrls: list("audio", audios) } : {}),
  };
}
