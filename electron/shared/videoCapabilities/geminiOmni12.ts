import type { ModelParameterControl } from "./types";
import type { ArchetypeMode, ModelArchetype } from "./types";

// Gemini Omni 1.2 Flash（官方通道）与 Gemini Omni 1.2 Flash Ext（APIMart 官方页
// docs.apimart.ai/en/api-reference/videos/gemini-omni-1.2-flash/generation.md 与 …/gemini-omni-1.2-flash-ext/generation.md，2026-12-27 核）。
// 首尾帧用直接字段。普通 Flash 不支持音频输入、系统提示、负向提示或 temperature。
// 视频来源是单段公网直链或自己的已完成任务。只有 Ext 明确允许改片与续写同时使用参考图。

const opt = (values: string[]): ModelParameterControl["options"] => values.map((value) => ({ value, label: value }));

const RESOLUTION: ModelParameterControl = { key: "resolution", label: "清晰度", type: "select", options: opt(["360p", "720p", "1080p", "4k"]), defaultValue: "720p" };
const duration = (max: number): ModelParameterControl => ({ key: "duration", label: "时长(秒)", type: "number", options: [], min: 3, max, step: 1, defaultValue: 10 });
const ASPECT: ModelParameterControl = { key: "aspect_ratio", label: "比例", type: "select", options: opt(["16:9", "9:16"]), defaultValue: "16:9" };

const T2V: ArchetypeMode = {
  id: "t2v", intent: "text", vendorTerm: "文生视频", hint: "纯文字生成 3–15 秒视频", promptRequired: true, transportTaskKind: "text_to_video",
  slots: [], params: [ASPECT, RESOLUTION, duration(15)],
};
const I2V: ArchetypeMode = {
  id: "i2v", intent: "single", vendorTerm: "首帧图生视频", hint: "单张首帧图（提示词必填）", promptRequired: true, transportTaskKind: "image_to_video",
  slots: [{ kind: "first_frame", label: "首帧", min: 1, max: 1, inputKey: "first_frame_image", asArray: false }],
  params: [ASPECT, RESOLUTION, duration(15)],
};
const FIRSTLAST: ArchetypeMode = {
  id: "firstlast", intent: "firstlast", vendorTerm: "首尾帧", hint: "首帧 + 尾帧，最长 10 秒；两张图比例要一致", promptRequired: true, transportTaskKind: "image_to_video",
  slots: [
    { kind: "first_frame", label: "首帧", min: 1, max: 1, inputKey: "first_frame_image", asArray: false },
    { kind: "last_frame", label: "尾帧", min: 1, max: 1, inputKey: "last_frame_image", asArray: false },
  ],
  params: [ASPECT, RESOLUTION, duration(10)],
};
const REFERENCE: ArchetypeMode = {
  id: "reference", intent: "character", vendorTerm: "多图参考", hint: "1–10 张主体 / 风格参考图（提示词必填）", promptRequired: true, transportTaskKind: "image_to_video",
  slots: [{ kind: "image_ref", label: "参考图", min: 1, max: 10, inputKey: "image_urls" }],
  fixedParams: { omni_reference_task_type: "reference" },
  params: [ASPECT, RESOLUTION, duration(15)],
};

const MODERATION: ModelParameterControl = { key: "nsfw_check", label: "提交前内容审核", type: "boolean", options: [], defaultValue: false };
const TASK: ModelParameterControl = { key: "extend_from_task_id", label: "源任务 ID", type: "text", options: [] };
const EXT_PROMPTS: ModelParameterControl[] = [
  { key: "negative_prompt", label: "负向提示词", type: "text", options: [] },
  { key: "system_prompt", label: "系统提示词", type: "text", options: [] },
];

function sourceMode(id: "edit" | "extend", ext: boolean): ArchetypeMode {
  const extend = id === "extend";
  const slots: ArchetypeMode["slots"] = [
    { kind: "video_ref", label: "源视频", min: 1, max: 1, durationLimits: { maxSeconds: 15 }, inputKey: "video_urls", sourceTaskIdParam: TASK.key },
  ];
  if (ext) slots.push({ kind: "image_ref", label: "参考图", min: 0, max: 10, inputKey: "image_urls" });
  return {
    id, intent: "edit", vendorTerm: extend ? "视频续写" : "视频编辑",
    hint: extend ? "选一段 15 秒内的视频或填写源任务 ID，追加 3–10 秒，返回完整视频" : "选一段 15 秒内的视频或填写源任务 ID，保留原时长",
    promptRequired: true, transportTaskKind: "image_to_video", slots,
    fixedParams: { omni_reference_task_type: id },
    params: [...(extend && ext ? [] : [ASPECT]), RESOLUTION, ...(extend ? [duration(10)] : []), TASK],
  };
}

function modes(ext: boolean): ArchetypeMode[] {
  return [T2V, I2V, FIRSTLAST, REFERENCE, sourceMode("edit", ext), sourceMode("extend", ext)].map((mode) => ({
    ...mode,
    params: [...mode.params, ...(ext && mode.id !== "firstlast" ? EXT_PROMPTS : []), MODERATION],
  }));
}

export const GEMINI_OMNI_12_FLASH_ARCHETYPE: ModelArchetype = {
  id: "gemini-omni-1.2-flash", family: "gemini-omni", label: "Gemini Omni 1.2 Flash", kind: "video",
  defaultModeId: "t2v", transportTaskKind: "text_to_video",
  identifierPatterns: ["gemini-omni-1.2-flash"],
  sources: [{
    url: "https://docs.apimart.ai/en/api-reference/videos/gemini-omni-1.2-flash/generation.md", checkedAt: "2026-12-27", vendorKey: "apimart",
    covers:
      "POST /v1/videos/generations，model `gemini-omni-1.2-flash`；duration 整数 3–15(默认 10，首尾帧 / 续写最长 10)；resolution 360p|720p(默认)|1080p|4k；" +
      "aspect_ratio 只有 16:9|9:16(默认 16:9，没有 auto，其它值按 16:9)；首帧 first_frame_image，首尾帧加 last_frame_image(必须有首帧)，多图参考 image_urls 最多 10 张(含首尾帧)；" +
      "多图参考发 reference。edit / extend 使用 video_urls 单段公网直链（≤15 秒）或 extend_from_task_id。编辑沿用原时长，续写只计新增秒数。nsfw_check 默认关闭。",
  }],
  modes: modes(false),
};

export const GEMINI_OMNI_12_FLASH_EXT_ARCHETYPE: ModelArchetype = {
  id: "gemini-omni-1.2-flash-ext", family: "gemini-omni", label: "Gemini Omni 1.2 Flash Ext", kind: "video",
  defaultModeId: "t2v", transportTaskKind: "text_to_video",
  identifierPatterns: ["gemini-omni-1.2-flash-ext"],
  sources: [{
    url: "https://docs.apimart.ai/en/api-reference/videos/gemini-omni-1.2-flash-ext/generation.md", checkedAt: "2026-12-27", vendorKey: "apimart",
    covers:
      "POST /v1/videos/generations，model `gemini-omni-1.2-flash-ext`；duration 整数 3–15(默认 10，首尾帧 3–10)；resolution 360p|720p(默认)|1080p|4k；" +
      "aspect_ratio 只有 16:9|9:16(默认 16:9，没有 auto，其它值 400)；首帧 first_frame_image；首尾帧 first_frame_image + last_frame_image" +
      "(Scenario 3；尾帧必须带首帧，两者都不能与 image_urls 同发；image_with_roles 的 first_frame / last_frame 是等价写法)；" +
      "多图参考 image_urls 1–10 张并发 omni_reference_task_type=reference；" +
      "edit / extend 只取一个源：video_urls 单段公网 MP4/MOV/WebM（≤15 秒、≤64 MB）或同账号同型号的已完成任务 extend_from_task_id。可另带最多 10 图。" +
      "编辑不传时长，续写新增 3–10 秒且沿用原比例。首尾帧禁用 negative_prompt、system_prompt。nsfw_check 默认关闭。",
  }],
  modes: modes(true),
};
