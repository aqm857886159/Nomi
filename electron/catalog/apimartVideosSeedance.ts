// apimart 视频目录行 · Seedance（字节）。只放这一家的行配方；进不进目录、排第几只在 apimartVideos.ts 的清单里定。

import type { HttpOperation } from "./types";
import { APIMART_CREATE_TASK_ID_PATH } from "./apimartVendor";
import {
  CREATE_HEADERS,
  VARIANT_MODEL_REF,
  SIZE,
  RESOLUTION,
  DURATION,
  GEN_AUDIO,
  IMAGE_URLS,
  VIDEO_URLS,
  AUDIO_URLS,
  SEED,
  RETURN_LAST_FRAME,
  WATERMARK,
  IMAGE_WITH_ROLES,
  videoModel,
  withMapping,
} from "./apimartVideoBuilders";
import { SAMPLE_FINAL_MODE_ID } from "../shared/videoCapabilities/sampleMode";

// Seedance 三变体共享的 body 形状（单源 P1，见下方 Seedance 2.0 行的注释）。
const SEEDANCE_T2V_BODY = { size: SIZE, resolution: RESOLUTION, duration: DURATION, seed: SEED, generate_audio: GEN_AUDIO };
const SEEDANCE_I2V_BODY = { size: SIZE, resolution: RESOLUTION, duration: DURATION, image_urls: IMAGE_URLS, video_urls: VIDEO_URLS, audio_urls: AUDIO_URLS, image_with_roles: IMAGE_WITH_ROLES, seed: SEED, generate_audio: GEN_AUDIO };

// Seedance 2.5 两条映射的 body（普通行和样片行共用这一份，P1 单源）：
// watermark / output_format 是 2.5 页新列的字段；omni_reference_task_type 由视频编辑 / 续写方式的 fixedParams 注入（其余方式不带，保持 auto）。
const SEEDANCE_2_5_EXTRA_BODY = { return_last_frame: RETURN_LAST_FRAME, watermark: WATERMARK, output_format: "{{request.params.output_format}}", nsfw_check: "{{request.params.nsfw_check}}" };
const SEEDANCE_2_5_T2V_BODY = { ...SEEDANCE_T2V_BODY, ...SEEDANCE_2_5_EXTRA_BODY };
const SEEDANCE_2_5_I2V_BODY = { ...SEEDANCE_I2V_BODY, ...SEEDANCE_2_5_EXTRA_BODY, omni_reference_task_type: "{{request.params.omni_reference_task_type}}" };
// Seedance 2.6（docs.apimart.ai/en/api-reference/videos/seedance-2-6/generation.md，2026-12-20 取）：键和 2.5 相同，多一个 web_search 布尔。
// 另起常量，不往 2.5 共用的那份里加键（2.5 发了 web_search 是没核过的键）。
const SEEDANCE_2_6_EXTRA_BODY = { ...SEEDANCE_2_5_EXTRA_BODY, web_search: "{{request.params.web_search}}" };
const SEEDANCE_2_6_T2V_BODY = { ...SEEDANCE_T2V_BODY, ...SEEDANCE_2_6_EXTRA_BODY };
const SEEDANCE_2_6_I2V_BODY = { ...SEEDANCE_I2V_BODY, ...SEEDANCE_2_6_EXTRA_BODY, omni_reference_task_type: "{{request.params.omni_reference_task_type}}" };

// Seedance 2.5 样片转成片（docs.apimart.ai/en/api-reference/videos/seedance-2-5/generation，2026-11-26 取）：
// 「draft_task_id: Generate a 1080p final video from a completed draft」，继承字段「do not resend」「even identical values return 400」
// → body 只有 model / draft_task_id / resolution，不经 videoCreateOp（那里固定塞 prompt），照 H3 再生成的写法。
const SEEDANCE_2_5_SAMPLE_FINAL_CREATE_OP: HttpOperation = {
  method: "POST",
  path: "/v1/videos/generations",
  headers: CREATE_HEADERS,
  body: { model: "{{model.modelKey}}", draft_task_id: "{{request.params.draft_task_id}}", resolution: RESOLUTION },
  response_mapping: { task_id: APIMART_CREATE_TASK_ID_PATH },
  provider_meta_mapping: { task_id: APIMART_CREATE_TASK_ID_PATH },
  request_transform: "apimart-canonical-model-id",
};

// Seedance 2.0：catalog 始终只有 **1 个**基础行；档案提供 Seedance 2.0 / Fast / Mini 三种模式。
// 3 变体由档案 variants 声明（seedanceApimart.ts），用户经 VariantBar 切换；body 的 model 字段取
// {{request.params.model}}（= 档案当前变体的 modelKey，如 doubao-seedance-2.0-fast），同 happyhorse 通道。
// body 形状一致（SEEDANCE_*_BODY 单源 P1）：i2vBody 一条覆盖 图生/全能参考/首尾帧 三模式——
// image_urls + video_urls/audio_urls + image_with_roles(与 image_urls 互斥) + seed；空键由模板自动丢（M2）。
export const SEEDANCE_2_0 = videoModel({ modelKey: "doubao-seedance-2.0", labelZh: "Seedance 2.0", archetypeId: "seedance-2-apimart", modelRef: VARIANT_MODEL_REF, requestTransform: "apimart-canonical-model-id", t2vBody: SEEDANCE_T2V_BODY, i2vBody: SEEDANCE_I2V_BODY });
// Seedance 2.5（2026-08-12 接入，逐项对账 docs.apimart.ai/cn/api-reference/videos/doubao-seedance-2-5）。
// 与 2.0 的通道差异：无变体（官方 model 固定 doubao-seedance-2.5，故用默认 {{model.modelKey}}）、
// 多一个 return_last_frame（2.5 独有，返回尾帧图）。参考通道键名与 2.0 相同（image_urls /
// video_urls / audio_urls / image_with_roles），故沿用同款 body 形状 + 该字段。
// size 在首尾帧模式由档案 fixedParams 钉成 adaptive（官方硬约束），不在这里 drop —— 值照发即可。
export const SEEDANCE_2_5 = videoModel({
  modelKey: "doubao-seedance-2.5", labelZh: "Seedance 2.5", archetypeId: "seedance-2.5-apimart",
  requestTransform: "apimart-canonical-model-id",
  t2vBody: SEEDANCE_2_5_T2V_BODY,
  i2vBody: SEEDANCE_2_5_I2V_BODY,
});
// Seedance 2.5（样片模式，2026-11-26）：目录里独立一行，紧跟 2.5（档案由 2.5 推出，见 seedance25ApimartSample.ts）。
// 出样片 = 2.5 的同一份 body 加 `draft: true`（文档「Set to true to generate a 480p draft」，清晰度已由档案收窄成 480p）；
// 出高清是第三条映射，只服务档案的出高清方式（modeId），body 只带样片号和目标清晰度。
export const SEEDANCE_2_5_SAMPLE = withMapping(
  videoModel({
    modelKey: "doubao-seedance-2.5-sample", labelZh: "Seedance 2.5（样片模式）", archetypeId: "seedance-2.5-apimart-sample",
    requestTransform: "apimart-canonical-model-id",
    t2vBody: { ...SEEDANCE_2_5_T2V_BODY, draft: true },
    i2vBody: { ...SEEDANCE_2_5_I2V_BODY, draft: true },
  }),
  { id: "seed-apimart-seedance-2.5-apimart-sample-final-text_to_video", taskKind: "text_to_video", modeId: SAMPLE_FINAL_MODE_ID, name: "Seedance 2.5（样片模式） · 出高清", create: SEEDANCE_2_5_SAMPLE_FINAL_CREATE_OP },
);
// Seedance 2.6（2026-12-20 整页对齐官方页，能力表 docs/models/capabilities/seedance-2-6.md）：方式与参考同 2.5；
// 目录键 = 线上名 seedance-2-6（文档：带点的 seedance-2.6 不支持），不经名字转换；没有样片行（文档：draft 400）。
export const SEEDANCE_2_6 = videoModel({
  modelKey: "seedance-2-6", labelZh: "Seedance 2.6", archetypeId: "seedance-2-6-apimart",
  t2vBody: SEEDANCE_2_6_T2V_BODY,
  i2vBody: SEEDANCE_2_6_I2V_BODY,
});
