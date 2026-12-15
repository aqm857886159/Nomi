import { H3_RATIOS, H3_RESOLUTIONS, H3_SWITCHES, METASO_SOURCE, options } from "../metasoH3";
import type { ArchetypeReferenceSlot, ModelArchetype, ModelParameterControl } from "./types";

const labels = {
  fast_mode: "优先通道", context_ir_enabled: "提示词增强", generate_audio: "生成声音",
  generate_tail_frame: "提取尾帧", aigc_watermark: "添加水印",
};
function toggle(key: keyof typeof H3_SWITCHES): ModelParameterControl {
  return { key, label: labels[key], type: "boolean", options: [], defaultValue: H3_SWITCHES[key] };
}
export const watermark = toggle("aigc_watermark");
const common: ModelParameterControl[] = [
  { key: "resolution", label: "清晰度", type: "select", options: options(H3_RESOLUTIONS), defaultValue: "480p" },
  { key: "duration", label: "时长(秒)", type: "number", options: Array.from({ length: 27 }, (_, i) => ({ value: i + 4, label: String(i + 4) })), min: 4, max: 30, step: 1, defaultValue: 4,
    optionConstraints: [{ when: { key: "resolution", value: "2K" }, values: Array.from({ length: 12 }, (_, i) => i + 4) }] },
  toggle("fast_mode"), toggle("context_ir_enabled"), toggle("generate_audio"), toggle("generate_tail_frame"), watermark,
];
function controls(withMedia: boolean): ModelParameterControl[] {
  return [{ key: "aspect_ratio", label: "比例", type: "select", options: options(withMedia ? ["adaptive", ...H3_RATIOS] : H3_RATIOS),
    defaultValue: withMedia ? "adaptive" : "16:9" }, ...common];
}

export const first: ArchetypeReferenceSlot = { kind: "first_frame", label: "首帧", min: 1, max: 1, inputKey: "first_frame_url", asArray: false };
export const last: ArchetypeReferenceSlot = { kind: "last_frame", label: "尾帧", min: 0, max: 1, inputKey: "last_frame_url", asArray: false };
const images: ArchetypeReferenceSlot = { kind: "image_ref", label: "参考图", min: 0, max: 9, inputKey: "reference_image_urls", characterIndexed: true };
export const references: ArchetypeReferenceSlot[] = [
  images,
  { kind: "video_ref", label: "参考视频", min: 0, max: 3, inputKey: "reference_video_urls" },
  { kind: "audio_ref", label: "参考音频", min: 0, max: 3, inputKey: "reference_audio_urls", requiresAnyOf: ["image_ref", "video_ref"] },
];
const media = { promptRequired: true, transportTaskKind: "image_to_video", params: controls(true) } as const;

export const MINIMAX_H3_METASO_ARCHETYPE: ModelArchetype = {
  id: "minimax-h3-metaso", family: "minimax", label: "MiniMax H3", kind: "video",
  identifierPatterns: ["minimax-h3-metaso"], familyIdentifierPatterns: ["MiniMax-H3"],
  sources: [{ ...METASO_SOURCE, vendorKey: "metaso", covers: "H3 video generation, mixed frames and image references, audio and tail frame outputs" }],
  defaultModeId: "t2v", transportTaskKind: "text_to_video",
  modes: [
    { id: "t2v", intent: "text", vendorTerm: "文生视频", hint: "纯文字生成视频", promptRequired: true, slots: [], params: controls(false) },
    { ...media, id: "first", intent: "single", vendorTerm: "首帧", hint: "首帧图驱动", slots: [first] },
    { ...media, id: "firstlast", intent: "firstlast", vendorTerm: "首尾帧", hint: "指定首帧和尾帧", slots: [first, { ...last, min: 1 }] },
    { ...media, id: "ref", intent: "character", vendorTerm: "多模态参考", hint: "参考图或视频，可加音频", slots: references, maxTotalReferences: 12 },
    { ...media, id: "firstlast_ref", intent: "firstlast", vendorTerm: "首尾帧和参考图", hint: "首帧和参考图，可加尾帧，共最多 9 张",
      slots: [first, last, { ...images, min: 1, max: 8 }], maxTotalReferences: 9 },
  ],
};
