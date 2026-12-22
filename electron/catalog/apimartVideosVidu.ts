// apimart 视频目录行 · Vidu。只放这一家的行配方；进不进目录、排第几只在 apimartVideos.ts 的清单里定。

import {
  VARIANT_MODEL_REF,
  ASPECT,
  RESOLUTION,
  DURATION,
  AUDIO,
  IMAGE_URLS,
  FIRST_FRAME_IMAGE,
  SEED,
  IMAGE_WITH_ROLES,
  videoModel,
} from "./apimartVideoBuilders";

// Vidu Q3（2026-07-29）：参考生视频，1-7 张参考图必填、无纯文生 → 只种 i2v mapping。
// 变体（标准 viduq3 / Mix viduq3-mix）→ body model 取 {{request.params.model}}。
export const VIDU_Q3 = videoModel({
  modelKey: "viduq3", labelZh: "Vidu Q3", archetypeId: "vidu-q3", modelRef: VARIANT_MODEL_REF,
  i2vBody: { duration: DURATION, resolution: RESOLUTION, aspect_ratio: ASPECT, image_urls: IMAGE_URLS, seed: SEED },
});
// Vidu Q3 Pro / Turbo：1 张图生、2 张首尾帧，有图时不发比例（官方禁止同时发）。
export const VIDU_Q3_PRO = videoModel({
  modelKey: "viduq3-pro", labelZh: "Vidu Q3 Pro", archetypeId: "viduq3-pro",
  t2vBody: { aspect_ratio: ASPECT, resolution: RESOLUTION, duration: DURATION, audio: AUDIO },
  i2vBody: { resolution: RESOLUTION, duration: DURATION, audio: AUDIO, image_urls: IMAGE_URLS },
});
export const VIDU_Q3_TURBO = videoModel({
  modelKey: "viduq3-turbo", labelZh: "Vidu Q3 Turbo", archetypeId: "viduq3-turbo",
  t2vBody: { aspect_ratio: ASPECT, resolution: RESOLUTION, duration: DURATION, audio: AUDIO },
  i2vBody: { resolution: RESOLUTION, duration: DURATION, audio: AUDIO, image_urls: IMAGE_URLS },
});
// Vidu Q4 预览版：没有文生；图生走 first_frame_image，参考生走 image_with_roles（[{url, role:'reference_image'}]，
// 模式的 combineSlotsInto 组装）+ aspect_ratio。官方：只给 1 张、不带角色时按图生视频走，所以参考生不能发扁平的 image_urls；
// 两个模式共用一条 mapping，互斥由模式投影保证。image_urls 只留给没有模式的 headless 调用（官方：1 张 = 图生，2–15 张 = 参考生）。
export const VIDU_Q4_PREVIEW = videoModel({
  modelKey: "viduq4-preview", labelZh: "Vidu Q4 预览版", archetypeId: "viduq4-preview",
  i2vBody: { aspect_ratio: ASPECT, resolution: RESOLUTION, duration: DURATION, audio: AUDIO, first_frame_image: FIRST_FRAME_IMAGE, image_urls: IMAGE_URLS, image_with_roles: IMAGE_WITH_ROLES },
});
