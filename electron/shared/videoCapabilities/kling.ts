import type { ModelParameterControl } from "./types";
import type { ModelArchetype } from "./types";

// Kling 3.0（可灵）视频档案（2026-06）。kie 文档：docs.kie.ai/market/kling/kling-3-0。
// 本期从简两模式：文生视频 / 图生视频（首/尾帧走一个有序 image_urls 数组槽，≤2；[0]=首帧 [1]=尾帧）。
// 多镜头 multi_shots / @元素引用 kling_elements 作后续增强（见 docs/plan/2026-06-06-image-archetypes.md §6）。
// 两模式同 model enum `kling-3.0/video`，taskKind 不同（text_to_video / image_to_video）。
// duration 是字符串枚举（kie 文档 "3".."15"），用 select string 选项保证发的是 "5" 而非数字。

const opt = (values: string[]): ModelParameterControl["options"] => values.map((value) => ({ value, label: value }));

const KLING_PARAMS: ModelParameterControl[] = [
  { key: "mode", label: "画质", type: "select", options: opt(["std", "pro", "4K"]), defaultValue: "std" },
  { key: "duration", label: "时长", type: "select", options: opt(["3", "5", "10"]), defaultValue: "5" },
  { key: "aspect_ratio", label: "比例", type: "select", options: opt(["16:9", "9:16", "1:1"]), defaultValue: "16:9" },
  { key: "sound", label: "声效", type: "boolean", options: [], defaultValue: false },
];

// 声音开关存在节点上一律叫 `sound`（kie / fal 的老节点就是这么存的），发送时才换成各家的字段名；
// 改这里的键 = 老节点里开着的声音变成没声、钱照付（klingSoundOldNode.test.ts）。
// kie 专属参数（B 分层）：kie `kling-3.0-omni/{text,image}-to-video` 原生收 resolution(720p/1080p/4k)、
// duration 字符串 "3".."15"、aspect_ratio（仅 t2v；i2v 固定 auto）与 audio（布尔）。
const KLING_DURATION_STRINGS = ["3", "4", "5", "6", "7", "8", "9", "10", "11", "12", "13", "14", "15"];
const KIE_KLING_PARAMS: ModelParameterControl[] = [
  { key: "resolution", label: "清晰度", type: "select", options: [
    { value: "720p", label: "720p", outputResolution: "720p" },
    { value: "1080p", label: "1080p", outputResolution: "1080p" },
    { value: "4k", label: "4K", outputResolution: "4K" },
  ], defaultValue: "720p" },
  { key: "duration", label: "时长", type: "select", options: opt(KLING_DURATION_STRINGS), defaultValue: "5" },
  { key: "aspect_ratio", label: "比例", type: "select", options: opt(["16:9", "9:16", "1:1"]), defaultValue: "16:9" },
  { key: "sound", label: "声效", type: "boolean", options: [], defaultValue: false },
];

// fal 专属参数（B 分层）：fal `fal-ai/kling-video/v3/pro/{text,image}-to-video` 无 mode 字段（端点即 pro），
// 原生收 duration 字符串 "3".."15"、aspect_ratio、generate_audio（默认 false，防误开音频多扣 50% 费用）、shot_type、cfg_scale 与 negative_prompt。
const FAL_KLING_PARAMS: ModelParameterControl[] = [
  { key: "duration", label: "时长", type: "select", options: opt(KLING_DURATION_STRINGS), defaultValue: "5" },
  { key: "aspect_ratio", label: "比例", type: "select", options: opt(["16:9", "9:16", "1:1"]), defaultValue: "16:9" },
  { key: "sound", label: "声效", type: "boolean", options: [], defaultValue: false },
  { key: "shot_type", label: "分镜模式", type: "select", options: [
    { value: "customize", label: "自定义" },
    { value: "intelligent", label: "智能分镜" },
  ], defaultValue: "customize" },
  { key: "cfg_scale", label: "CFG 强度", type: "number", options: [], min: 0, max: 1, step: 0.05, defaultValue: 0.5 },
  { key: "negative_prompt", label: "负向提示", type: "text", options: [], placeholder: "排除的元素…" },
];

// apimart 专属 params（B 分层）：apimart Kling v3 字段名 mode(std/pro/4k, 默认 std) + duration(整数 3-15) +
// aspect_ratio + audio(非 kie 的 sound)。i2v 结构与 kie 对齐（image_urls 数组槽）故共享本档案。
// R5.1 未露出项（见 docs/models/capabilities/kling-v3.md）：watermark、multi_shot/shot_type/multi_prompt、element_list、nsfw_check。
const APIMART_KLING_PARAMS: ModelParameterControl[] = [
  { key: "mode", label: "画质", type: "select", options: [
    { value: "std", label: "std · 720p", outputResolution: "720p" },
    { value: "pro", label: "pro · 1080p", outputResolution: "1080p" },
    { value: "4k", label: "4K", outputResolution: "4K" },
  ], defaultValue: "std" },
  { key: "duration", label: "时长(秒)", type: "number", options: [], min: 3, max: 15, defaultValue: 5 },
  { key: "aspect_ratio", label: "比例", type: "select", options: opt(["16:9", "9:16", "1:1"]), defaultValue: "16:9" },
  { key: "audio", label: "声效", type: "boolean", options: [], defaultValue: false },
  { key: "negative_prompt", label: "负向提示", type: "text", options: [], placeholder: "排除的元素…" },
];

// APIMart 图生方式不给选比例：APIMart 文档「In image-to-video mode, aspect_ratio may be overridden by the actual
// image ratio」，目录一直在图生里丢掉它。控件在、值发不出去 = 选了没用，故 APIMart 的图生参数不声明它
// （以前是 APIMart 目录的 i2vDrops 在发送时丢，2026-11-15 收回档案一处）。共享 params（fal / kie）不动：fal 图生 body 照发
// aspect_ratio，改它会动 fal 的请求体，不在这一刀。
const withoutAspectRatio = (params: ModelParameterControl[]) => params.filter((control) => control.key !== "aspect_ratio");

export const KLING_3_ARCHETYPE: ModelArchetype = {
  id: "kling-3.0",
  family: "kling",
  sources: [
    { url: "https://docs.apimart.ai/en/api-reference/videos/kling-v3/generation.md", checkedAt: "2026-12-25", vendorKey: "apimart",
      covers: "mode default std (720P), pro (1080P), 4k; audio boolean default false. Image-to-video may override aspect_ratio. R5.1 unexposed: watermark, multi_shot/shot_type/multi_prompt, element_list, nsfw_check." },
    { url: "https://api.apimart.ai/api/pricing/model?model=kling-v3", checkedAt: "2026-12-06", vendorKey: "apimart", covers: "Billing tiers pro, pro-sound, sound, 4k and 4k-sound. These are price keys." },
  ],
  label: "可灵 3.0",
  kind: "video",
  defaultModeId: "t2v",
  transportTaskKind: "text_to_video",
  identifierPatterns: ["kling-3.0", "kling-3.0/video", "kling-3", "kling3", "kling-v3"],
  modes: [
    {
      id: "t2v",
      intent: "text",
      vendorTerm: "文生视频",
      hint: "纯文字生成视频",
      promptRequired: true,
      modelEnum: "kling-3.0/video",
      transportTaskKind: "text_to_video",
      slots: [],
      params: KLING_PARAMS,
      vendorParams: { apimart: APIMART_KLING_PARAMS, kie: KIE_KLING_PARAMS, fal: FAL_KLING_PARAMS },
    },
    {
      id: "i2v",
      intent: "single",
      vendorTerm: "图生视频",
      hint: "首/尾帧驱动（按序放：第 1 张=首帧，第 2 张=尾帧）",
      promptRequired: true,
      modelEnum: "kling-3.0/video",
      transportTaskKind: "image_to_video",
      slots: [{ kind: "image_ref", label: "首/尾帧", min: 1, max: 2, inputKey: "image_urls", framesByPosition: true }],
      params: KLING_PARAMS,
      vendorParams: { apimart: withoutAspectRatio(APIMART_KLING_PARAMS), kie: withoutAspectRatio(KIE_KLING_PARAMS), fal: FAL_KLING_PARAMS },
    },
  ],
};
