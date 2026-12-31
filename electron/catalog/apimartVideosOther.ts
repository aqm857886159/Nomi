// apimart 视频目录行 · 其余各家（HappyHorse / HappyWan / Grok / MAGI / PixVerse / Muse / FLUX）。只放这一组的行配方；进不进目录、排第几只在 apimartVideos.ts 的清单里定。

import type { ParamMap } from "./paramTranslate";
import { APIMART_CREATE_TASK_ID_PATH } from "./apimartVendor";
import { SAMPLE_FINAL_MODE_ID } from "../shared/videoCapabilities/sampleMode";
import { FLUX_3_VIDEO_ARCHETYPE } from "../shared/videoCapabilities/museFluxVideo";
import { FLUX_3_VIDEO_SAMPLE_ARCHETYPE } from "../shared/videoCapabilities/flux3VideoSample";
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
  WATERMARK,
  IMAGE_WITH_ROLES,
  CREATE_HEADERS,
  MODE,
  videoModel,
  withMapping,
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
// Grok Imagine 1.5：文生/图生共用标准视频端点。APIMart 图生最多 14 张参考图，比例自动跟随参考图，故不发 size。
export const GROK_IMAGINE_1_5 = videoModel({
  modelKey: "grok-imagine-1.5-video-apimart", labelZh: "Grok Imagine 1.5", archetypeId: "grok-imagine-1.5-video",
  requestTransform: "apimart-canonical-model-id",
  t2vBody: { size: SIZE, quality: QUALITY, duration: DURATION },
  i2vBody: { quality: QUALITY, duration: DURATION, image_urls: IMAGE_URLS },
});
const magi25Fields = {
  aspect_ratio: ASPECT_OPTIONAL, duration: DURATION, generate_audio: GEN_AUDIO,
  seed: SEED, nsfw_check: "{{request.params.nsfw_check}}",
};
export const MAGI_25 = videoModel({
  modelKey: "magi-2.5", labelZh: "MAGI-2.5", archetypeId: "magi-2.5",
  t2vBody: magi25Fields,
  i2vBody: {
    ...magi25Fields, omni_reference_task_type: "{{request.params.omni_reference_task_type}}",
    image_urls: IMAGE_URLS, video_urls: VIDEO_URLS, audio_urls: AUDIO_URLS,
  },
  paramMap: OPTIONAL_ASPECT_PARAM_MAP,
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
// PixVerse V6：单图 image_urls / 首尾帧 first_frame_image + last_frame_image 共用 i2v 映射；
// 多图融合（img_references 1–7 张 + size）独立 modeId: "reference" 映射，结构上保证 image_urls 与 img_references 永不混发。
export const PIXVERSE_V6 = withMapping(
  videoModel({
    modelKey: "pixverse-v6", labelZh: "PixVerse V6", archetypeId: "pixverse-v6",
    t2vBody: { size: SIZE, resolution: RESOLUTION, duration: DURATION, audio: AUDIO },
    i2vBody: { resolution: RESOLUTION, duration: DURATION, audio: AUDIO, image_urls: IMAGE_URLS, first_frame_image: FIRST_FRAME_IMAGE, last_frame_image: LAST_FRAME_IMAGE },
  }),
  {
    id: "seed-apimart-pixverse-v6-reference-image_to_video",
    taskKind: "image_to_video", modeId: "reference", name: "PixVerse V6 · 多图融合",
    create: {
      method: "POST", path: "/v1/videos/generations", headers: CREATE_HEADERS,
      body: {
        model: "{{model.modelKey}}", prompt: "{{request.prompt}}",
        size: SIZE, resolution: RESOLUTION, duration: DURATION, audio: AUDIO,
        img_references: "{{request.params.img_references}}",
      },
      response_mapping: { task_id: APIMART_CREATE_TASK_ID_PATH },
      provider_meta_mapping: { task_id: APIMART_CREATE_TASK_ID_PATH },
    },
  },
);
// PixVerse V6 Max：比例字段 aspect_ratio；图生刚好 1 张。
export const PIXVERSE_V6_MAX = videoModel({
  modelKey: "pixverse-v6-max", labelZh: "PixVerse V6 Max", archetypeId: "pixverse-v6-max",
  t2vBody: { aspect_ratio: ASPECT, resolution: RESOLUTION, duration: DURATION, audio: AUDIO },
  i2vBody: { resolution: RESOLUTION, duration: DURATION, audio: AUDIO, image_urls: IMAGE_URLS },
});
// Muse Video 2.0 accepts the original model id and mapping ids. Auto ratio is represented by omission.
const museBody = {
  aspect_ratio: ASPECT_OPTIONAL, resolution: RESOLUTION, duration: DURATION, generate_audio: GEN_AUDIO,
  negative_prompt: "{{request.params.negative_prompt}}", nsfw_check: "{{request.params.nsfw_check}}",
};
export const MUSE_VIDEO_EXT = videoModel({
  modelKey: "muse-video-ext", labelZh: "Muse Video 2.0", archetypeId: "muse-video-ext",
  t2vBody: museBody,
  i2vBody: {
    ...museBody, generation_type: GENERATION_TYPE, first_frame_image: FIRST_FRAME_IMAGE, last_frame_image: LAST_FRAME_IMAGE,
    image_urls: IMAGE_URLS, video_urls: VIDEO_URLS, audio_urls: AUDIO_URLS,
    document_urls: "{{request.params.document_urls}}", extend_from_task_id: "{{request.params.extend_from_task_id}}",
  },
  paramMap: { rules: [...OPTIONAL_ASPECT_PARAM_MAP.rules, { wire: "extend_from_task_id", from: "source_task_id" }] },
});
// 视频续写走同一个图生传输桶，方式和素材由档案投影。样片只加 draft，成片另用不含 prompt 的映射。
const FLUX_BODY = {
  aspect_ratio: ASPECT, resolution: RESOLUTION, duration: DURATION, audio: AUDIO,
  mode: MODE, safety_tolerance: "{{request.params.safety_tolerance}}", nsfw_check: "{{request.params.nsfw_check}}",
};
const FLUX_MEDIA_BODY = {
  ...FLUX_BODY, image_urls: IMAGE_URLS, video_urls: VIDEO_URLS, video_url: "{{request.params.video_url}}",
};
export const FLUX_3_VIDEO = videoModel({
  modelKey: FLUX_3_VIDEO_ARCHETYPE.id, labelZh: FLUX_3_VIDEO_ARCHETYPE.label, archetypeId: FLUX_3_VIDEO_ARCHETYPE.id,
  requestTransform: "apimart-canonical-model-id",
  t2vBody: FLUX_BODY,
  i2vBody: FLUX_MEDIA_BODY,
});
export const FLUX_3_VIDEO_SAMPLE = withMapping(
  videoModel({
    modelKey: FLUX_3_VIDEO_SAMPLE_ARCHETYPE.id, labelZh: FLUX_3_VIDEO_SAMPLE_ARCHETYPE.label, archetypeId: FLUX_3_VIDEO_SAMPLE_ARCHETYPE.id,
    requestTransform: "apimart-canonical-model-id",
    t2vBody: { ...FLUX_BODY, draft: true },
    i2vBody: { ...FLUX_MEDIA_BODY, draft: true },
  }),
  {
    id: "seed-apimart-flux-3-video-sample-final-text_to_video",
    taskKind: "text_to_video", modeId: SAMPLE_FINAL_MODE_ID, name: "FLUX 3 Video（样片模式） · 出高清",
    create: {
      method: "POST", path: "/v1/videos/generations", headers: CREATE_HEADERS,
      body: { model: "{{model.modelKey}}", draft_from_task_id: "{{request.params.draft_task_id}}", resolution: RESOLUTION },
      response_mapping: { task_id: APIMART_CREATE_TASK_ID_PATH },
      provider_meta_mapping: { task_id: APIMART_CREATE_TASK_ID_PATH },
      request_transform: "apimart-canonical-model-id",
    },
  },
);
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
    aspect_ratio: ASPECT, resolution: RESOLUTION, dynamic_range: "{{request.params.dynamic_range}}", duration: DURATION, audio: AUDIO, watermark: WATERMARK,
    return_last_frame: RETURN_LAST_FRAME, nsfw_check: "{{request.params.nsfw_check}}",
  },
  i2vBody: {
    aspect_ratio: ASPECT, resolution: RESOLUTION, dynamic_range: "{{request.params.dynamic_range}}", duration: DURATION, audio: AUDIO, watermark: WATERMARK,
    return_last_frame: RETURN_LAST_FRAME, nsfw_check: "{{request.params.nsfw_check}}",
    generation_type: GENERATION_TYPE, omni_reference_task_type: "{{request.params.omni_reference_task_type}}",
    image_urls: IMAGE_URLS, image_with_roles: IMAGE_WITH_ROLES, video_urls: VIDEO_URLS, audio_urls: AUDIO_URLS,
  },
});
