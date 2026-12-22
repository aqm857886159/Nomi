import type { ModelArchetype, ModelParameterControl } from "./types";
import { SEEDANCE_2_5_APIMART_ARCHETYPE } from "./seedance25Apimart";

/**
 * Seedance 2.6 · APIMart（docs.apimart.ai/en/api-reference/videos/seedance-2-6/generation.md，2026-12-20 核；
 * 能力表 docs/models/capabilities/seedance-2-6.md）。请求形状和 2.5 同一套（文生 / 首帧 / 首尾帧 / 全能参考 / 编辑 / 续写，
 * 同样的参考上限、size 约束、image_with_roles、素材库与 2.5 共用），所以方式与参考从 2.5 档案推出，只写差别：
 * - 清晰度 720p(默认) / 1080p / 4k，480p 返回 400；
 * - 多一个 `web_search` 布尔（默认 false，联网搜索；`tools: [{type:"web_search"}]` 是同一件事的另一种写法，不发）；
 * - 不支持样片（draft / draft_task_id 返回 400），所以没有 sampleMode、没有样片行。
 * 线上名 `seedance-2-6`（`doubao-seedance-2-6` 也收，带点的 `seedance-2.6` 不支持），目录键直接用线上名，不做名字转换。
 */
const RESOLUTION: ModelParameterControl = {
  key: "resolution", label: "清晰度", type: "select",
  options: ["720p", "1080p", "4k"].map((value) => ({ value, label: value })), defaultValue: "720p",
};
const WEB_SEARCH: ModelParameterControl = { key: "web_search", label: "联网搜索", type: "boolean", options: [], defaultValue: false };

const toV26Params = (params: readonly ModelParameterControl[]): ModelParameterControl[] =>
  [...params.map((param) => (param.key === "resolution" ? RESOLUTION : param)), WEB_SEARCH];

export const SEEDANCE_2_6_APIMART_ARCHETYPE: ModelArchetype = {
  id: "seedance-2-6-apimart",
  family: "seedance",
  label: "Seedance 2.6",
  kind: "video",
  sources: [
    {
      url: "https://docs.apimart.ai/en/api-reference/videos/seedance-2-6/generation.md",
      checkedAt: "2026-12-20",
      vendorKey: "apimart",
      covers:
        "model `seedance-2-6`；resolution 720p(默认)|1080p|4k（480p / 2k / 2160p 400）；size 16:9|4:3|1:1|3:4|9:16|21:9|adaptive(默认)，" +
        "首帧 / 首尾帧 / 编辑 / 续写只能 adaptive；duration 4–30 或 -1（默认 5，编辑只收 -1 或不发）；generate_audio 默认 true；watermark / " +
        "return_last_frame / nsfw_check / web_search 默认 false；seed；output_format mp4|mov；omni_reference_task_type auto|reference|edit|extend；" +
        "image_urls + image_with_roles 合计 ≤30，video_urls ≤10，audio_urls ≤10（可只给音频）；首尾帧不能和视频 / 音频同发；draft / draft_task_id 400。",
    },
    {
      url: "https://api.apimart.ai/api/pricing/model?model=seedance-2-6", checkedAt: "2026-12-20", vendorKey: "apimart",
      covers: "按秒价 720P / 1080P / 4K 及各自 -input 档；billing_tiers 为 token 单价（成功后按 completion_tokens 结算）。",
    },
  ],
  defaultModeId: SEEDANCE_2_5_APIMART_ARCHETYPE.defaultModeId,
  transportTaskKind: SEEDANCE_2_5_APIMART_ARCHETYPE.transportTaskKind,
  identifierPatterns: ["seedance-2-6", "doubao-seedance-2-6"],
  modes: SEEDANCE_2_5_APIMART_ARCHETYPE.modes.map((mode) => ({ ...mode, params: toV26Params(mode.params) })),
};
