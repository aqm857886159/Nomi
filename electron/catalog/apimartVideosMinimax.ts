// apimart 视频目录行 · MiniMax（H3 / Hailuo）。只放这一家的行配方；进不进目录、排第几只在 apimartVideos.ts 的清单里定。

import type { HttpOperation } from "./types";
import type { ApimartVideoModel } from "./apimartVideoBuilders";
import { APIMART_CREATE_TASK_ID_PATH } from "./apimartVendor";
import {
  CREATE_HEADERS,
  VARIANT_MODEL_REF,
  ASPECT,
  RESOLUTION,
  DURATION,
  IMAGE_URLS,
  VIDEO_URLS,
  AUDIO_URLS,
  FIRST_FRAME_IMAGE,
  LAST_FRAME_IMAGE,
  videoModel,
} from "./apimartVideoBuilders";

const H3_REGENERATION_CREATE_OP: HttpOperation = {
  method: "POST",
  path: "/v1/videos/generations",
  headers: CREATE_HEADERS,
  body: { model: "{{model.modelKey}}", source_task_id: "{{request.params.source_task_id}}" },
  response_mapping: { task_id: APIMART_CREATE_TASK_ID_PATH },
  provider_meta_mapping: { task_id: APIMART_CREATE_TASK_ID_PATH },
};

export const MINIMAX_H3 = videoModel({
  modelKey: "MiniMax-H3", labelZh: "MiniMax H3", archetypeId: "minimax-h3-apimart",
  requestTransform: "apimart-minimax-h3",
  // webhook 是管道（能力表「不露出 · 管道」）：档案不声明、body 不引用；老节点存着的或调用方带来的照旧收下不发，不整单拒。
  paramMap: { drops: ["webhook"], rules: [] },
  t2vBody: { duration: DURATION, resolution: RESOLUTION, aspect_ratio: ASPECT, watermark: "{{request.params.watermark}}" },
  i2vBody: { duration: DURATION, resolution: RESOLUTION, aspect_ratio: ASPECT, watermark: "{{request.params.watermark}}", first_frame_image: "{{request.params.first_frame_image}}", last_frame_image: "{{request.params.last_frame_image}}", image_urls: IMAGE_URLS, video_urls: VIDEO_URLS, audio_urls: AUDIO_URLS },
});
// Hailuo 2.3：无 aspect_ratio；图生视频用 first_frame_image（字符串，非数组）。变体（标准 / Fast）→ {{request.params.model}}。
export const HAILUO_2_3 = videoModel({
  modelKey: "MiniMax-Hailuo-2.3", labelZh: "Hailuo 2.3", archetypeId: "hailuo-2.3", modelRef: VARIANT_MODEL_REF,
  t2vBody: { resolution: RESOLUTION, duration: DURATION },
  i2vBody: { resolution: RESOLUTION, duration: DURATION, first_frame_image: FIRST_FRAME_IMAGE },
});
// MiniMax H3-Max（2026-11-12 照官方页 videos/minimax-h3/max 整页对账，含多模态参考方式 ref）：与 fal 共用 minimax-h3-max 档案（槽键就是标准帧键
// first_frame_image / last_frame_image，fal 那边的 mapping 把它们写进自己的 image_url / end_image_url）；清晰度 480P / 768P / 1080P，水印不声明（1080P 必须不发）。
export const MINIMAX_H3_MAX = videoModel({
  modelKey: "MiniMax-H3-Max", labelZh: "MiniMax H3-Max", archetypeId: "minimax-h3-max",
  t2vBody: { resolution: RESOLUTION, duration: DURATION, aspect_ratio: ASPECT, nsfw_check: "{{request.params.nsfw_check}}" },
  i2vBody: {
    aspect_ratio: ASPECT, resolution: RESOLUTION, duration: DURATION, first_frame_image: FIRST_FRAME_IMAGE, last_frame_image: LAST_FRAME_IMAGE,
    image_urls: IMAGE_URLS, video_urls: VIDEO_URLS, audio_urls: AUDIO_URLS, nsfw_check: "{{request.params.nsfw_check}}",
  },
});
export const MINIMAX_H3_REGENERATION: ApimartVideoModel = {
  modelKey: "MiniMax-H3-Regeneration",
  labelZh: "MiniMax H3 再生成",
  archetypeId: "minimax-h3-regeneration",
  mappings: [{ id: "seed-apimart-minimax-h3-regeneration-text_to_video", taskKind: "text_to_video", name: "MiniMax H3 · 再生成（768P → 2K）", create: H3_REGENERATION_CREATE_OP }],
};
