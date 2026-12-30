// apimart 视频目录行 · 可灵（快手）。只放这一家的行配方；进不进目录、排第几只在 apimartVideos.ts 的清单里定。

import {
  ASPECT,
  ASPECT_OPTIONAL,
  OPTIONAL_ASPECT_PARAM_MAP,
  RESOLUTION,
  DURATION,
  MODE,
  AUDIO,
  IMAGE_URLS,
  VIDEO_URLS,
  AUDIO_URLS,
  FIRST_FRAME_IMAGE,
  LAST_FRAME_IMAGE,
  NEGATIVE_PROMPT,
  videoModel,
} from "./apimartVideoBuilders";

// 可灵 3.0 Turbo（2026-07-29）：无画质档（resolution 代替 mode），图生=单张 first_frame_image 字符串、
// 比例随首帧（i2v 不声明 aspect_ratio，无需 drop）。watermark 不发=默认无。
export const KLING_3_0_TURBO = videoModel({
  modelKey: "kling-3.0-turbo", labelZh: "可灵 3.0 Turbo", archetypeId: "kling-3.0-turbo",
  t2vBody: { aspect_ratio: ASPECT, resolution: RESOLUTION, duration: DURATION },
  i2vBody: { resolution: RESOLUTION, duration: DURATION, first_frame_image: FIRST_FRAME_IMAGE },
});
// Kling v3：共享 kie 的 kling-3.0 档案（i2v 结构对齐：image_urls 数组槽）+ apimart vendorParams（图生不声明比例，跟首/尾帧走）。
export const KLING_V3 = videoModel({
  modelKey: "kling-v3", labelZh: "可灵 3.0", archetypeId: "kling-3.0",
  t2vBody: { mode: MODE, duration: DURATION, aspect_ratio: ASPECT, audio: AUDIO, negative_prompt: NEGATIVE_PROMPT },
  i2vBody: { mode: MODE, duration: DURATION, image_urls: IMAGE_URLS, audio: AUDIO, negative_prompt: NEGATIVE_PROMPT },
  i2vDrops: ["aspect_ratio"],
});
// 可灵 4.0 的三种新增方式由 fixedParams 区分。编辑和续写按官方允许的单元素 video_urls 发送。
export const KLING_V4 = videoModel({
  modelKey: "kling-v4", labelZh: "可灵 4.0", archetypeId: "kling-v4",
  t2vBody: { aspect_ratio: ASPECT, resolution: RESOLUTION, duration: DURATION, nsfw_check: "{{request.params.nsfw_check}}" },
  i2vBody: {
    resolution: RESOLUTION, duration: DURATION, first_frame_image: FIRST_FRAME_IMAGE, last_frame_image: LAST_FRAME_IMAGE,
    image_urls: IMAGE_URLS, video_urls: VIDEO_URLS, audio_urls: AUDIO_URLS, aspect_ratio: ASPECT_OPTIONAL,
    omni_reference_task_type: "{{request.params.omni_reference_task_type}}", audio_setting: "{{request.params.audio_setting}}",
    nsfw_check: "{{request.params.nsfw_check}}",
  },
  paramMap: {
    rules: [
      // 只传秒数以省略空值。可灵编辑允许自定时长，不能套用 Omni 编辑一律省略的规则。
      { wire: "duration", fromMany: ["duration"], transform: "omniOutputSeconds" },
      { wire: "aspect_ratio_wire", fromMany: ["aspect_ratio", "omni_reference_task_type"], transform: "kling4InputAspect" },
      { wire: "audio_setting", fromMany: ["audio_setting", "omni_reference_task_type"], transform: "kling4InputAudio" },
    ],
  },
});
// 可灵 4.0 Flash（2026-11-12 整页对齐官方页，能力表 docs/models/capabilities/kling-v4-flash.md）：五种方式（文生 / 图生 / 全能参考 / 编辑 / 续写）。
// 只有 720p（默认，不发清晰度）；比例选「auto」= 不发（omitAuto；图生与续写发比例会 400，由方式的声明保证不带）；
// 参考 / 编辑 / 续写由 mode.fixedParams 注入 omni_reference_task_type，让约束在提交时就校验。
export const KLING_V4_FLASH = videoModel({
  modelKey: "kling-v4-flash", labelZh: "可灵 4.0 Flash", archetypeId: "kling-v4-flash",
  t2vBody: { aspect_ratio: ASPECT_OPTIONAL, duration: DURATION, nsfw_check: "{{request.params.nsfw_check}}" },
  i2vBody: {
    aspect_ratio: ASPECT_OPTIONAL, duration: DURATION, first_frame_image: FIRST_FRAME_IMAGE, image_urls: IMAGE_URLS, video_urls: VIDEO_URLS,
    omni_reference_task_type: "{{request.params.omni_reference_task_type}}", audio_setting: "{{request.params.audio_setting}}", nsfw_check: "{{request.params.nsfw_check}}",
  },
  paramMap: OPTIONAL_ASPECT_PARAM_MAP,
});
// 可灵 4.5 Preview（2026-12-20 整页对齐官方页，能力表 docs/models/capabilities/kling-v4-5-preview.md）：文生 + 图生（首帧，可带尾帧）。
// 比例只文生发（6 档无 auto，图生传了 400）；首帧 / 尾帧用 first_frame_image / last_frame_image（image_urls、image_with_roles 是同一件事，不混发）。
export const KLING_V4_5_PREVIEW = videoModel({
  modelKey: "kling-v4.5-preview", labelZh: "可灵 4.5 Preview", archetypeId: "kling-v4.5-preview",
  t2vBody: { aspect_ratio: ASPECT, resolution: RESOLUTION, duration: DURATION, nsfw_check: "{{request.params.nsfw_check}}" },
  i2vBody: {
    resolution: RESOLUTION, duration: DURATION, first_frame_image: FIRST_FRAME_IMAGE, last_frame_image: LAST_FRAME_IMAGE,
    nsfw_check: "{{request.params.nsfw_check}}",
  },
});
