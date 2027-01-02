// apimart 视频模型的 curated 传输配方（11 个高频视频模型，单源）。契约见
// docs/plan/2026-06-07-apimart-curated-onboarding.md 附录 A（R5 抓 + Sora 2 已真 mp4 验证）；
// VEO 3.1 的别名/范围归一参考 R6 对标（Infinite-Canvas 的 apimart_veo31_* helper）。
// 2026-07-29 增补（各自照 docs.apimart.ai 当日文档对账）：Vidu Q3（参考生，无 t2v）、可灵 3.0 Turbo、
// HappyHorse 1.1（单 model 字段自动路由）、Wan 2.7 升级角色参考（wan2.7-r2v，per-mode modelEnum 通道）。
//
// apimart 视频创建是扁平 body：POST /v1/videos/generations { model, prompt, <按模型不同的字段> }
//   → { code:200, data:[{ status:"submitted", task_id }] }。轮询/结果与图片同构（已验证视频结果
//   在 data.result.videos[0].url[0]，url 是嵌套数组）→ 共用 apimartVendor 的 APIMART_VIDEO_QUERY_OP。
//
// 字段名分歧（这正是每条 mapping 各自翻译的原因）：
//   比例：aspect_ratio(veo/kling) · size(seedance/wan) · 无(hailuo)
//   清晰度：resolution(多数) · mode(kling)
//   图生视频：image_urls 数组(多数) · first_frame_image 字符串(hailuo)
//   音频：audio(kling) · generate_audio(seedance)

import type { ApimartVideoModel } from "./apimartVideoBuilders";
import { APIMART_STATUS_MAPPING, APIMART_VIDEO_QUERY_OP } from "./apimartVendor";
import "./apimartMinimaxH3";
import "./apimartModelIds";
import {
  SEEDANCE_2_0,
  SEEDANCE_2_5,
  SEEDANCE_2_5_SAMPLE,
  SEEDANCE_2_6,
} from "./apimartVideosSeedance";
import {
  KLING_3_0_TURBO,
  KLING_V3,
  KLING_V4,
  KLING_V4_FLASH,
  KLING_V4_5_PREVIEW,
} from "./apimartVideosKling";
import {
  MINIMAX_H3,
  HAILUO_2_3,
  MINIMAX_H3_MAX,
  MINIMAX_H3_REGENERATION,
} from "./apimartVideosMinimax";
import {
  VEO_3_1,
  OMNI_FLASH_EXT,
  VEO_3_1_FAST_OFFICIAL,
  VEO_3_1_QUALITY_OFFICIAL,
  GEMINI_OMNI_1_2_FLASH,
  GEMINI_OMNI_1_2_FLASH_EXT,
} from "./apimartVideosGoogle";
import {
  WAN_2_7,
  WAN_3_0,
  WAN_3_0_PRIME,
} from "./apimartVideosWan";
import {
  VIDU_Q3,
  VIDU_Q3_PRO,
  VIDU_Q3_TURBO,
  VIDU_Q4_PREVIEW,
} from "./apimartVideosVidu";
import {
  HAPPYHORSE_1_1,
  GROK_IMAGINE_1_5,
  MAGI_25,
  MAGI_2,
  GROK_IMAGINE_VIDEO_1_5_OFFICIAL,
  PIXVERSE_V6,
  PIXVERSE_V6_MAX,
  MUSE_VIDEO_EXT,
  FLUX_3_VIDEO,
  FLUX_3_VIDEO_SAMPLE,
  HAPPYWAN,
  HAPPYWAN_PRIME,
} from "./apimartVideosOther";

export type { ApimartVideoModel } from "./apimartVideoBuilders";

/** apimart 视频模型（单源）。顺序即目录顺序；每行的请求配方在对应家族文件（apimartVideos<家族>.ts）里。 */
export const APIMART_VIDEO_MODELS: ApimartVideoModel[] = [
  VIDU_Q3,
  KLING_3_0_TURBO,
  HAPPYHORSE_1_1,
  GROK_IMAGINE_1_5,
  // Sora 2 已退役（2026-09-28，OpenAI 于 2026-09-24 关停 Sora 2 与 Videos API）：这里删掉的同时，
  // seedBuiltins 的退役清单把老装机里已落盘的那一行摘掉——两处必须同删，否则启动时插回来来回抖。
  VEO_3_1,
  KLING_V3,
  SEEDANCE_2_0,
  SEEDANCE_2_5,
  SEEDANCE_2_5_SAMPLE,
  SEEDANCE_2_6,
  MINIMAX_H3,
  WAN_2_7,
  WAN_3_0,
  HAILUO_2_3,
  OMNI_FLASH_EXT,
  // ── 2026-11-07 最新代补齐（各自照 docs.apimart.ai 当日官方页对账）──
  KLING_V4,
  MAGI_25,
  MAGI_2,
  KLING_V4_FLASH,
  KLING_V4_5_PREVIEW,
  MINIMAX_H3_MAX,
  GROK_IMAGINE_VIDEO_1_5_OFFICIAL,
  PIXVERSE_V6,
  PIXVERSE_V6_MAX,
  MUSE_VIDEO_EXT,
  FLUX_3_VIDEO,
  FLUX_3_VIDEO_SAMPLE,
  WAN_3_0_PRIME,
  HAPPYWAN,
  HAPPYWAN_PRIME,
  VEO_3_1_FAST_OFFICIAL,
  VEO_3_1_QUALITY_OFFICIAL,
  VIDU_Q3_PRO,
  VIDU_Q3_TURBO,
  VIDU_Q4_PREVIEW,
  GEMINI_OMNI_1_2_FLASH,
  GEMINI_OMNI_1_2_FLASH_EXT,
  MINIMAX_H3_REGENERATION,
];

export const APIMART_VIDEO_QUERY = APIMART_VIDEO_QUERY_OP;
export const APIMART_VIDEO_STATUS = APIMART_STATUS_MAPPING;
