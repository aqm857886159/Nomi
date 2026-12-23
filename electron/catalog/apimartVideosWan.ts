// apimart 视频目录行 · Wan（通义万相）。只放这一家的行配方；进不进目录、排第几只在 apimartVideos.ts 的清单里定。

import {
  VARIANT_MODEL_REF,
  SIZE,
  RESOLUTION,
  DURATION,
  AUDIO,
  IMAGE_URLS,
  VIDEO_URLS,
  AUDIO_URLS,
  SEED,
  NEGATIVE_PROMPT,
  GENERATION_TYPE,
  WATERMARK,
  IMAGE_WITH_ROLES,
  videoModel,
} from "./apimartVideoBuilders";

// Wan 2.7（2026-07-29 升级角色参考）：三模式经 per-mode modelEnum 发不同 model（t2v/i2v=wan2.7、
// 角色参考=wan2.7-r2v）→ body model 改取 {{request.params.model}}。i2v/ref 共用一条 i2v mapping：
// i2v 走 image_urls（首/尾帧）；ref 走 image_with_roles（combineSlotsInto 产 [{url,role:'reference_image'}]）
// + video_urls；互斥由 M2 模式投影保证。size 从 i2v 模式移除（官方忽略 → 不声明不发，替代旧 drops 明示）。
export const WAN_2_7 = videoModel({
  modelKey: "wan2.7", labelZh: "Wan 2.7", archetypeId: "wan-2.7", modelRef: VARIANT_MODEL_REF,
  t2vBody: { size: SIZE, resolution: RESOLUTION, duration: DURATION, negative_prompt: NEGATIVE_PROMPT },
  i2vBody: { size: SIZE, resolution: RESOLUTION, duration: DURATION, image_urls: IMAGE_URLS, image_with_roles: IMAGE_WITH_ROLES, video_urls: VIDEO_URLS, negative_prompt: NEGATIVE_PROMPT, seed: SEED },
});
// Wan 3.0（2026-08-27 接入，逐项对账 docs.apimart.ai/cn/api-reference/videos/wan3.0-video/generation）。
// 单 model id（无变体 → 默认 {{model.modelKey}}）；四模式（文生/首帧/首尾帧/全能参考）共用一条 i2v mapping。
// **generation_type 是这里的关键**：image_urls 在「首尾帧族」和「参考族」之间被官方重载，
// 只有它能告诉上游这批素材属于哪族 → 由档案 mode.fixedParams 钉死（frame / reference），不靠上游猜。
// 首/尾帧走 image_with_roles（combineSlotsInto 产 [{url,role:'first_frame'|'last_frame'}]），
// 参考族走裸 image_urls + video_urls + audio_urls；互斥由 M2 模式投影保证。
// 比例字段是 size（同 Wan 2.7，不是 aspect_ratio）；首尾帧模式档案已把 size 收窄为 adaptive → 值照发。
export const WAN_3_0 = videoModel({
  modelKey: "wan3.0-video", labelZh: "Wan 3.0", archetypeId: "wan-3.0-apimart",
  t2vBody: { size: SIZE, resolution: RESOLUTION, duration: DURATION, audio: AUDIO, watermark: WATERMARK, seed: SEED },
  i2vBody: { size: SIZE, resolution: RESOLUTION, duration: DURATION, audio: AUDIO, watermark: WATERMARK, seed: SEED, generation_type: GENERATION_TYPE, image_urls: IMAGE_URLS, image_with_roles: IMAGE_WITH_ROLES, video_urls: VIDEO_URLS, audio_urls: AUDIO_URLS },
});
// Wan 3.0 Prime：官方写明与 wan3.0-video 参数逐字相同 → body 形状直接共用同一份。
export const WAN_3_0_PRIME = videoModel({
  modelKey: "wan3.0-video-prime", labelZh: "Wan 3.0 Prime", archetypeId: "wan-3.0-prime-apimart",
  t2vBody: { size: SIZE, resolution: RESOLUTION, duration: DURATION, audio: AUDIO, watermark: WATERMARK, seed: SEED },
  i2vBody: { size: SIZE, resolution: RESOLUTION, duration: DURATION, audio: AUDIO, watermark: WATERMARK, seed: SEED, generation_type: GENERATION_TYPE, image_urls: IMAGE_URLS, image_with_roles: IMAGE_WITH_ROLES, video_urls: VIDEO_URLS, audio_urls: AUDIO_URLS },
});
