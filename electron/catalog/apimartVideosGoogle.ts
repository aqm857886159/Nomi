// apimart 视频目录行 · Google（Veo / Gemini Omni）。只放这一家的行配方；进不进目录、排第几只在 apimartVideos.ts 的清单里定。

import {
  VARIANT_MODEL_REF,
  ASPECT,
  SIZE,
  RESOLUTION,
  DURATION,
  GEN_AUDIO,
  IMAGE_URLS,
  VIDEO_URLS,
  NEGATIVE_PROMPT,
  FIRST_FRAME_IMAGE,
  LAST_FRAME_IMAGE,
  GENERATION_TYPE,
  videoModel,
} from "./apimartVideoBuilders";

// Veo 3.1：变体（fast/quality/lite）→ {{request.params.model}}。i2v 含 generation_type（reference 参考图 /
// frame 首尾帧，由 mode.fixedParams 注入）；duration 固定 8 不发（走 API 默认）。图模式同样发比例（官方页示例即图生 + aspect_ratio）。
// 2026-12-25 核 generation.md：veo3.1-lite 仅文生并由 apimart-veo31-contract 省略 generation_type / image_urls / official_fallback；
// 露出 enable_gif（与 1080p/4k 互斥）与 nsfw_check（默认 false）。
export const VEO_3_1 = videoModel({
  modelKey: "veo3.1-fast", labelZh: "Veo 3.1", archetypeId: "veo-3.1", modelRef: VARIANT_MODEL_REF,
  requestTransform: "apimart-veo31-contract",
  t2vBody: { aspect_ratio: ASPECT, resolution: RESOLUTION, enable_gif: "{{request.params.enable_gif}}", nsfw_check: "{{request.params.nsfw_check}}" },
  i2vBody: { aspect_ratio: ASPECT, resolution: RESOLUTION, image_urls: IMAGE_URLS, generation_type: GENERATION_TYPE, enable_gif: "{{request.params.enable_gif}}", nsfw_check: "{{request.params.nsfw_check}}" },
});
// Omni-Flash-Ext：Omni 类，比例字段用 size（与 aspect_ratio 同义）；参考图融合 image_urls（1 或 3 张）+
// generation_type:reference（mode.fixedParams 注入，否则 3 图被拒）。
export const OMNI_FLASH_EXT = videoModel({
  modelKey: "Omni-Flash-Ext", labelZh: "Omni-Flash-Ext", archetypeId: "omni-flash-ext",
  requestTransform: "apimart-omni-flash-ext-contract",
  t2vBody: { size: SIZE, resolution: RESOLUTION, duration: DURATION },
  i2vBody: { size: SIZE, resolution: RESOLUTION, duration: DURATION, image_urls: IMAGE_URLS, generation_type: GENERATION_TYPE },
});
// Veo 3.1 官方通道（按秒计费）：首帧 first_frame_image 必填、尾帧可选；generate_audio 默认关。
export const VEO_3_1_FAST_OFFICIAL = videoModel({
  modelKey: "veo3.1-fast-official", labelZh: "Veo 3.1 Fast 官方", archetypeId: "veo3.1-fast-official",
  t2vBody: { aspect_ratio: ASPECT, resolution: RESOLUTION, duration: DURATION, generate_audio: GEN_AUDIO },
  i2vBody: { aspect_ratio: ASPECT, resolution: RESOLUTION, duration: DURATION, generate_audio: GEN_AUDIO, first_frame_image: FIRST_FRAME_IMAGE, last_frame_image: LAST_FRAME_IMAGE },
});
export const VEO_3_1_QUALITY_OFFICIAL = videoModel({
  modelKey: "veo3.1-quality-official", labelZh: "Veo 3.1 Quality 官方", archetypeId: "veo3.1-quality-official",
  t2vBody: { aspect_ratio: ASPECT, resolution: RESOLUTION, duration: DURATION, generate_audio: GEN_AUDIO },
  i2vBody: { aspect_ratio: ASPECT, resolution: RESOLUTION, duration: DURATION, generate_audio: GEN_AUDIO, first_frame_image: FIRST_FRAME_IMAGE, last_frame_image: LAST_FRAME_IMAGE },
});
// Omni 1.2 的模式和默认值由 geminiOmni12 声明。单任务单来源，不同时发送别名。
function geminiOmni12(modelKey: string, labelZh: string, ext: boolean) {
  const fields = {
    aspect_ratio: ASPECT, resolution: RESOLUTION, duration: DURATION, nsfw_check: "{{request.params.nsfw_check}}",
    ...(ext ? { negative_prompt: NEGATIVE_PROMPT, system_prompt: "{{request.params.system_prompt}}" } : {}),
  };
  return videoModel({
    modelKey, labelZh, archetypeId: modelKey,
    t2vBody: fields,
    i2vBody: {
      ...fields, first_frame_image: FIRST_FRAME_IMAGE, last_frame_image: LAST_FRAME_IMAGE, image_urls: IMAGE_URLS,
      video_urls: VIDEO_URLS, extend_from_task_id: "{{request.params.extend_from_task_id}}",
      omni_reference_task_type: "{{request.params.omni_reference_task_type}}",
    },
    // 已有工程还可能从 durationSeconds、request.negativePrompt 等独立入口补回被方式剥掉的字段。
    paramMap: { rules: [
      { wire: "nsfw_check", fromMany: ["nsfw_check"], transform: "omitFalse" },
      { wire: "duration", fromMany: ["duration", "omni_reference_task_type"], transform: "omniOutputSeconds" },
      { wire: "extend_from_task_id", fromMany: ["extend_from_task_id"], transform: "trimOptionalText" },
      ...(ext ? ["negative_prompt", "system_prompt"].map((wire) => ({
        wire, fromMany: [wire, "last_frame_image"], transform: "omitWithCompanion",
      })) : []),
    ] },
  });
}

export const GEMINI_OMNI_1_2_FLASH = geminiOmni12("gemini-omni-1.2-flash", "Gemini Omni 1.2 Flash", false);
export const GEMINI_OMNI_1_2_FLASH_EXT = geminiOmni12("gemini-omni-1.2-flash-ext", "Gemini Omni 1.2 Flash Ext", true);
