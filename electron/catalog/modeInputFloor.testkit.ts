import type { ArchetypeMode, ArchetypeReferenceSlotKind } from "../shared/modelArchetypes/types";

export const routeAssetUrl = (kind: string, i: number) => `https://assets.example.com/routes/${kind}-${i}.${kind === "video" ? "mp4" : kind === "audio" ? "mp3" : "png"}`;

/** 标准输入键。先满足各槽下限，再补足跨槽下限（例如 Muse 的任一份参考）。 */
export function inputsAtFloor(mode: ArchetypeMode): Record<string, unknown> {
  const minTotal = Math.max(mode.attachmentLimits?.minCount ?? 0, mode.requireReference ? 1 : 0);
  let missing = Math.max(0, minTotal - mode.slots.reduce((sum, slot) => sum + slot.min, 0));
  const counts = new Map<ArchetypeReferenceSlotKind, number>();
  for (const slot of mode.slots) {
    const extra = Math.min(missing, (slot.max ?? Infinity) - slot.min);
    counts.set(slot.kind, (counts.get(slot.kind) ?? 0) + slot.min + extra);
    missing -= extra;
  }
  const need = (kind: ArchetypeReferenceSlotKind) => counts.get(kind) ?? 0;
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
