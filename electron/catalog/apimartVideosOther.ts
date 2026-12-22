// apimart 视频目录行 · 其余各家（HappyHorse / HappyWan / Grok / MAGI / PixVerse / Muse / FLUX）。只放这一组的行配方；进不进目录、排第几只在 apimartVideos.ts 的清单里定。

import type { ParamMap } from "./paramTranslate";
import {
  ASPECT,
  ASPECT_OPTIONAL,
  OPTIONAL_ASPECT_PARAM_MAP,
  SIZE,
  RESOLUTION,
  QUALITY,
  DURATION,
  AUDIO,
  GEN_AUDIO,
  IMAGE_URLS,
  VIDEO_URLS,
  AUDIO_URLS,
  FIRST_FRAME_IMAGE,
  LAST_FRAME_IMAGE,
  SEED,
  RETURN_LAST_FRAME,
  GENERATION_TYPE,
  MODE,
  WATERMARK,
  IMAGE_WITH_ROLES,
  videoModel,
} from "./apimartVideoBuilders";

const MAGI_2_PARAM_MAP: ParamMap = {
  rules: [{ wire: "enhance_prompt_wire", fromMany: ["enhance_prompt"], transform: "toOptionalBoolean" }],
};

// HappyHorse 1.1（2026-07-29）：单 model id，上游按字段自动路由（first_frame_image=图生 /
// image_urls 1-9=角色参考）。i2v/ref 共用一条 i2v mapping：互斥由 M2 模式投影保证（非当前模式键不进 body）；
// size 仅 t2v/ref 模式声明（图生被官方忽略→不声明不发，同 body 键自动丢）。
export const HAPPYHORSE_1_1 = videoModel({
  modelKey: "happyhorse-1.1", labelZh: "HappyHorse 1.1", archetypeId: "happyhorse-1.1",
  t2vBody: { resolution: RESOLUTION, size: SIZE, duration: DURATION, seed: SEED },
  i2vBody: { resolution: RESOLUTION, size: SIZE, duration: DURATION, seed: SEED, first_frame_image: FIRST_FRAME_IMAGE, image_urls: IMAGE_URLS },
});
// Grok Imagine 1.5：文生/图生共用标准视频端点。图生最多 7 图，比例自动跟随参考图，故不发 size。
export const GROK_IMAGINE_1_5 = videoModel({
  modelKey: "grok-imagine-1.5-video-apimart", labelZh: "Grok Imagine 1.5", archetypeId: "grok-imagine-1.5-video",
  requestTransform: "apimart-canonical-model-id",
  t2vBody: { size: SIZE, quality: QUALITY, duration: DURATION },
  i2vBody: { quality: QUALITY, duration: DURATION, image_urls: IMAGE_URLS },
});
// MAGI-2（2026-12-10 照 docs.apimart.ai videos/magi-2/generation.md 对齐 R5.1）：文生 + 首尾帧 + 全能参考。
// 清晰度只有 1080p，不发；enhance_prompt 默认省略（auto）以防意外强切 SandBase；已接 seed / nsfw_check。
export const MAGI_2 = videoModel({
  modelKey: "magi-2", labelZh: "MAGI-2", archetypeId: "magi-2",
  t2vBody: {
    aspect_ratio: ASPECT, duration: DURATION, generate_audio: GEN_AUDIO,
    enhance_prompt: "{{request.params.enhance_prompt_wire}}", seed: SEED, nsfw_check: "{{request.params.nsfw_check}}",
  },
  i2vBody: {
    aspect_ratio: ASPECT, duration: DURATION, generate_audio: GEN_AUDIO,
    enhance_prompt: "{{request.params.enhance_prompt_wire}}", seed: SEED, nsfw_check: "{{request.params.nsfw_check}}",
    omni_reference_task_type: "{{request.params.omni_reference_task_type}}",
    first_frame_image: FIRST_FRAME_IMAGE, last_frame_image: LAST_FRAME_IMAGE,
    image_urls: IMAGE_URLS, video_urls: VIDEO_URLS, audio_urls: AUDIO_URLS,
  },
  paramMap: MAGI_2_PARAM_MAP,
});
// Grok Imagine Video 1.5 官方通道：字段名 resolution / aspect_ratio（Ext 那条叫 quality / size），图生只发 image_urls。
export const GROK_IMAGINE_VIDEO_1_5_OFFICIAL = videoModel({
  modelKey: "grok-imagine-video-1.5", labelZh: "Grok Imagine Video 1.5 官方", archetypeId: "grok-imagine-video-1.5-official",
  t2vBody: { aspect_ratio: ASPECT_OPTIONAL, resolution: RESOLUTION, duration: DURATION },
  i2vBody: { resolution: RESOLUTION, duration: DURATION, image_urls: IMAGE_URLS },
  paramMap: OPTIONAL_ASPECT_PARAM_MAP,
});
// PixVerse V6：比例字段 size；单图 image_urls，首尾帧 first_frame_image + last_frame_image（互斥由模式投影保证）。
export const PIXVERSE_V6 = videoModel({
  modelKey: "pixverse-v6", labelZh: "PixVerse V6", archetypeId: "pixverse-v6",
  t2vBody: { size: SIZE, resolution: RESOLUTION, duration: DURATION, audio: AUDIO },
  i2vBody: { resolution: RESOLUTION, duration: DURATION, audio: AUDIO, image_urls: IMAGE_URLS, first_frame_image: FIRST_FRAME_IMAGE, last_frame_image: LAST_FRAME_IMAGE },
});
// PixVerse V6 Max：比例字段 aspect_ratio；图生刚好 1 张。
export const PIXVERSE_V6_MAX = videoModel({
  modelKey: "pixverse-v6-max", labelZh: "PixVerse V6 Max", archetypeId: "pixverse-v6-max",
  t2vBody: { aspect_ratio: ASPECT, resolution: RESOLUTION, duration: DURATION, audio: AUDIO },
  i2vBody: { resolution: RESOLUTION, duration: DURATION, audio: AUDIO, image_urls: IMAGE_URLS },
});
// Muse Video Ext：时长 / 清晰度 / 声音官方都固定，比例没选就不发。
export const MUSE_VIDEO_EXT = videoModel({
  modelKey: "muse-video-ext", labelZh: "Muse Video", archetypeId: "muse-video-ext",
  t2vBody: { aspect_ratio: ASPECT_OPTIONAL },
  i2vBody: { aspect_ratio: ASPECT_OPTIONAL, image_urls: IMAGE_URLS },
  paramMap: OPTIONAL_ASPECT_PARAM_MAP,
});
// FLUX 3 Video：resolution 取 hd / fhd；图生关键帧 1–10 张。
export const FLUX_3_VIDEO = videoModel({
  modelKey: "flux-3-video", labelZh: "FLUX 3 Video", archetypeId: "flux-3-video",
  t2vBody: { aspect_ratio: ASPECT, resolution: RESOLUTION, duration: DURATION, audio: AUDIO },
  i2vBody: { aspect_ratio: ASPECT, resolution: RESOLUTION, duration: DURATION, audio: AUDIO, image_urls: IMAGE_URLS },
});
// FLUX 3.1 Video（2026-12-22 照 docs.apimart.ai flux-3.1-video/generation.md，能力表 docs/models/capabilities/flux-3-1-video.md）。
// 首帧与参考素材互斥由模式投影保证；没有声音开关（固定带声音）。
const FLUX_31_OUTPUT = {
  mode: MODE, resolution: RESOLUTION, duration: DURATION, aspect_ratio: ASPECT,
  safety_tolerance: "{{request.params.safety_tolerance}}", nsfw_check: "{{request.params.nsfw_check}}",
};
export const FLUX_3_1_VIDEO = videoModel({
  modelKey: "flux-3.1-video", labelZh: "FLUX 3.1 Video", archetypeId: "flux-3.1-video",
  t2vBody: FLUX_31_OUTPUT,
  i2vBody: { ...FLUX_31_OUTPUT, first_frame_image: FIRST_FRAME_IMAGE, image_urls: IMAGE_URLS, video_urls: VIDEO_URLS, audio_urls: AUDIO_URLS },
});
// HappyWan / Prime（2026-12-10 照 docs.apimart.ai videos/happywan/generation.md 对齐 R5.1）：两档参数相同。
// 补齐 视频编辑 / 视频续写 / return_last_frame / nsfw_check；seed 由官方明确拒绝（仅省略或 -1），绝不发。
export const HAPPYWAN = videoModel({
  modelKey: "happywan", labelZh: "HappyWan", archetypeId: "happywan",
  t2vBody: {
    aspect_ratio: ASPECT, resolution: RESOLUTION, duration: DURATION, audio: AUDIO, watermark: WATERMARK,
    return_last_frame: RETURN_LAST_FRAME, nsfw_check: "{{request.params.nsfw_check}}",
  },
  i2vBody: {
    aspect_ratio: ASPECT, resolution: RESOLUTION, duration: DURATION, audio: AUDIO, watermark: WATERMARK,
    return_last_frame: RETURN_LAST_FRAME, nsfw_check: "{{request.params.nsfw_check}}",
    generation_type: GENERATION_TYPE, omni_reference_task_type: "{{request.params.omni_reference_task_type}}",
    image_urls: IMAGE_URLS, image_with_roles: IMAGE_WITH_ROLES, video_urls: VIDEO_URLS, audio_urls: AUDIO_URLS,
  },
});
export const HAPPYWAN_PRIME = videoModel({
  modelKey: "happywan-prime", labelZh: "HappyWan Prime", archetypeId: "happywan-prime",
  t2vBody: {
    aspect_ratio: ASPECT, resolution: RESOLUTION, duration: DURATION, audio: AUDIO, watermark: WATERMARK,
    return_last_frame: RETURN_LAST_FRAME, nsfw_check: "{{request.params.nsfw_check}}",
  },
  i2vBody: {
    aspect_ratio: ASPECT, resolution: RESOLUTION, duration: DURATION, audio: AUDIO, watermark: WATERMARK,
    return_last_frame: RETURN_LAST_FRAME, nsfw_check: "{{request.params.nsfw_check}}",
    generation_type: GENERATION_TYPE, omni_reference_task_type: "{{request.params.omni_reference_task_type}}",
    image_urls: IMAGE_URLS, image_with_roles: IMAGE_WITH_ROLES, video_urls: VIDEO_URLS, audio_urls: AUDIO_URLS,
  },
});
