import type { ModelParameterControl } from "./types";
import type { ModelArchetype } from "./types";

// 可灵 4.0 通过同一个 model 和两条既有映射发送。保留原图生首尾帧及未记录方式时的默认顺序。

const opt = (values: string[]): ModelParameterControl["options"] => values.map((value) => ({ value, label: value }));

const RESOLUTION: ModelParameterControl = { key: "resolution", label: "清晰度", type: "select", options: opt(["720p", "1080p"]), defaultValue: "720p" };
const DURATION_RANGE: ModelParameterControl = { key: "duration", label: "时长(秒)", type: "number", options: [], min: 3, max: 30, step: 1 };
const EDIT_DURATION: ModelParameterControl = { ...DURATION_RANGE, omitToFollowSource: true };
const DURATION: ModelParameterControl = { ...DURATION_RANGE, defaultValue: 5 };
const ASPECT: ModelParameterControl = { key: "aspect_ratio", label: "比例", type: "select", options: opt(["16:9", "9:16", "1:1", "21:9"]), defaultValue: "16:9" };
const ASPECT_FOLLOW: ModelParameterControl = { ...ASPECT, options: [...opt(["auto"]), ...ASPECT.options], defaultValue: "auto" };
const EDIT_AUDIO: ModelParameterControl = {
  key: "audio_setting", label: "声音", type: "select", defaultValue: "origin",
  options: [{ value: "auto", label: "生成声音" }, { value: "origin", label: "保留原声" }],
};
const REFERENCE_AUDIO: ModelParameterControl = {
  ...EDIT_AUDIO, defaultValue: "auto",
  optionConstraints: [{ when: { slotEmpty: "video_ref" }, values: ["auto"] }],
};
const NSFW_CHECK: ModelParameterControl = { key: "nsfw_check", label: "提交前内容审核", type: "boolean", options: [], defaultValue: false };

export const KLING_4_ARCHETYPE: ModelArchetype = {
  id: "kling-v4",
  family: "kling",
  label: "可灵 4.0",
  kind: "video",
  defaultModeId: "t2v",
  transportTaskKind: "text_to_video",
  identifierPatterns: ["kling-v4", "kling-4.0"],
  fixedOutputByVendor: { apimart: { audioTrack: true } },
  sources: [{
    url: "https://docs.apimart.ai/en/api-reference/videos/kling-v4/generation.md", checkedAt: "2026-12-27", vendorKey: "apimart",
    covers:
      "POST /v1/videos/generations，kling-v4，720p 或 1080p，立体声。nsfw_check 默认关闭。除图生外提示词必填。" +
      "时长 3–30 整秒，默认 5 秒，编辑省略则跟随源视频。文生默认 16:9，可选 9:16、1:1、21:9。图生首帧定比例，可加尾帧。" +
      "reference 默认自动比例，图 ≤10、视频 ≤5（共 ≤30 秒）、音频 ≤3（各 5–30 秒），合计 ≤15。仅有视频时可选 origin，默认 auto。" +
      "edit 用单段视频（至少 3 秒，截前 30 秒）和最多 10 张图，默认原比例和 origin，可改比例和 auto。extend 用单段视频，可指定目标尾帧，" +
      "只填新增时长，不发比例和声音设置。画布校验已知的连线素材秒数，未测得时由服务端校验。",
  }],
  modes: [
    { id: "t2v", intent: "text", vendorTerm: "文生视频", hint: "纯文字生成 3–30 秒视频", promptRequired: true, transportTaskKind: "text_to_video", slots: [], params: [ASPECT, RESOLUTION, DURATION, NSFW_CHECK] },
    {
      id: "i2v", intent: "firstlast", vendorTerm: "图生视频", hint: "首帧必填，尾帧可选；比例跟随首帧", promptRequired: false,
      transportTaskKind: "image_to_video",
      slots: [
        { kind: "first_frame", label: "首帧", min: 1, max: 1, inputKey: "first_frame_image", asArray: false },
        { kind: "last_frame", label: "尾帧", min: 0, max: 1, inputKey: "last_frame_image", asArray: false },
      ],
      params: [RESOLUTION, DURATION, NSFW_CHECK],
    },
    {
      id: "reference", intent: "character", vendorTerm: "全能参考", hint: "最多 10 张图、5 段视频和 3 段音频，共 15 件。视频合计不超过 30 秒，每段音频 5–30 秒", promptRequired: true,
      transportTaskKind: "image_to_video", maxTotalReferences: 15,
      slots: [
        { kind: "image_ref", label: "参考图", min: 0, max: 10, characterIndexed: true, inputKey: "image_urls" },
        { kind: "video_ref", label: "参考视频", min: 0, max: 5, durationLimits: { maxTotalSeconds: 30 }, inputKey: "video_urls" },
        { kind: "audio_ref", label: "参考音频", min: 0, max: 3, durationLimits: { minSeconds: 5, maxSeconds: 30 }, inputKey: "audio_urls" },
      ],
      fixedParams: { omni_reference_task_type: "reference" },
      params: [ASPECT_FOLLOW, RESOLUTION, DURATION, REFERENCE_AUDIO, NSFW_CHECK],
    },
    {
      id: "edit", intent: "edit", vendorTerm: "视频编辑", hint: "源视频至少 3 秒，超过 30 秒只取前 30 秒，可加 10 张参考图。未填时长时跟随源视频", promptRequired: true,
      transportTaskKind: "image_to_video",
      slots: [
        { kind: "video_ref", label: "源视频", min: 1, max: 1, durationLimits: { minSeconds: 3 }, inputKey: "video_urls" },
        { kind: "image_ref", label: "参考图", min: 0, max: 10, characterIndexed: true, inputKey: "image_urls" },
      ],
      fixedParams: { omni_reference_task_type: "edit" },
      params: [ASPECT_FOLLOW, RESOLUTION, EDIT_DURATION, EDIT_AUDIO, NSFW_CHECK],
    },
    {
      id: "extend", intent: "edit", vendorTerm: "视频续写", hint: "续写 3–30 秒，可指定尾帧。沿用原比例，返回原片和新片段合成的视频", promptRequired: true,
      transportTaskKind: "image_to_video",
      slots: [
        { kind: "video_ref", label: "源视频", min: 1, max: 1, inputKey: "video_urls" },
        { kind: "last_frame", label: "尾帧", min: 0, max: 1, inputKey: "last_frame_image", asArray: false },
      ],
      fixedParams: { omni_reference_task_type: "extend" },
      params: [RESOLUTION, DURATION, NSFW_CHECK],
    },
  ],
};
