import { HAPPY_WAN_MAX_SEED, H3_RATIOS, METASO_SOURCE, METASO_VIDEOS, options, type MetasoVideo } from "../catalog/metasoH3";
import { first, last, toggle, watermark } from "./minimaxH3Metaso";
import type { ArchetypeMode, ModelArchetype, ModelParameterControl } from "./types";

function videoProfile(spec: MetasoVideo): ModelArchetype {
  const { id, label, modelKey, min, max, images, videos, audios } = spec;
  const happyWan = modelKey === "happywan";
  const common: ModelParameterControl[] = [
    { key: "resolution", label: "清晰度", type: "select", options: options(spec.resolutions), defaultValue: "720p" },
    { key: "duration", label: "时长(秒)", type: "number", options: [], min, max, step: 1, defaultValue: 5 },
    toggle("return_last_frame"),
  ];
  if (happyWan) common.push(watermark);
  common.push(
    toggle("generate_audio"),
    happyWan
      ? { key: "seed", label: "种子", type: "number", options: [], min: 0, max: HAPPY_WAN_MAX_SEED, step: 1, placeholder: "随机" }
      : { key: "seed", label: "种子", type: "number", options: [], step: 1, placeholder: "随机" },
  );
  function controls(adaptive: boolean): ModelParameterControl[] {
    return [{ key: "aspect_ratio", label: "比例", type: "select", options: options(adaptive ? ["adaptive", ...H3_RATIOS] : H3_RATIOS),
      defaultValue: adaptive ? "adaptive" : "16:9" }, ...common];
  }
  const media = { promptRequired: true, transportTaskKind: "image_to_video", params: controls(true) } as const;
  const end = { ...last, min: 1 };
  const modes: ArchetypeMode[] = [
    { id: "t2v", intent: "text", vendorTerm: "文生视频", hint: "纯文字生成视频", promptRequired: true, slots: [], params: controls(happyWan) },
    { ...media, id: "first", intent: "single", vendorTerm: "首帧", hint: "首帧图驱动", slots: [first] },
    { ...media, id: "firstlast", intent: "firstlast", vendorTerm: "首尾帧", hint: "指定首帧和尾帧", slots: [first, end] },
  ];
  if (spec.singleLast) modes.push({ ...media, id: "last", intent: "single", vendorTerm: "尾帧", hint: "仅指定结束画面", slots: [end] });
  modes.push({
    ...media, id: "ref", intent: "character", vendorTerm: "多模态参考",
    hint: spec.audioOnly ? "可单独使用音频，也可搭配图或视频" : "参考图或视频，可加音频",
    maxTotalReferences: images + videos + audios,
    slots: [
      { kind: "image_ref", label: "参考图", min: 0, max: images, inputKey: "reference_image_urls", characterIndexed: true },
      { kind: "video_ref", label: "参考视频", min: 0, max: videos, inputKey: "reference_video_urls" },
      { kind: "audio_ref", label: "参考音频", min: 0, max: audios, inputKey: "reference_audio_urls",
        requiresAnyOf: spec.audioOnly ? undefined : ["image_ref", "video_ref"] },
    ],
  });
  return {
    id, label, family: happyWan ? "happywan" : "seedance", kind: "video", modes, defaultModeId: "t2v", transportTaskKind: "text_to_video",
    identifierPatterns: [id], familyIdentifierPatterns: [modelKey],
    sources: [{ ...METASO_SOURCE, vendorKey: "metaso", covers: `${label} video generation, frame and reference inputs, audio, seed and tail frame output` }],
  };
}

export const METASO_VIDEO_PROFILES = METASO_VIDEOS.map(videoProfile);
