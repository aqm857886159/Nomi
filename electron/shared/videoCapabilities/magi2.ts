import type { ModelParameterControl } from "./types";
import type { ModelArchetype } from "./types";

// MAGI-2（Sand AI；APIMart 官方页 docs.apimart.ai/en/api-reference/videos/magi-2/generation.md，2026-12-10 核）。
// 单 model id `magi-2`。POST /v1/videos/generations，data[0].task_id 异步轮询。
// 三种方式：文生视频 / 图生视频（首帧必填，尾帧可选）/ 全能参考（图 ≤10、视频 ≤5、音频 ≤5，omni_reference_task_type=reference）。
// 清晰度只有 1080p（别的值 400，省略也是 1080p），所以不声明、不发。
// 计费：三种方式同一个按秒单价，时长默认 5 秒；比例、参考素材、generate_audio 都不改单价
// （公开价目 billing_type=per_second，没有分辨率分档）。
// enhance_prompt：官方明说只有 SandBase 通道支持且显式传 true/false 会路由至 SandBase，故默认「auto（省略不发）」守住默认通道，人手挑 true/false 再发真布尔。
// 不发：seconds（duration 的别名）、audio（generate_audio 的别名）；文档明确 400 不支持：edit/extend、watermark: true、negative_prompt、resolution≠1080p、video_url 单数、keyframe 中间帧。

const opt = (values: string[]): ModelParameterControl["options"] => values.map((value) => ({ value, label: value }));

const DURATION: ModelParameterControl = { key: "duration", label: "时长(秒)", type: "number", options: [], min: 4, max: 30, defaultValue: 5 };
const AUDIO: ModelParameterControl = { key: "generate_audio", label: "生成声音", type: "boolean", options: [], defaultValue: true };
const ENHANCE_PROMPT: ModelParameterControl = {
  key: "enhance_prompt",
  label: "提示词增强",
  type: "select",
  options: [
    { value: "auto", label: "默认" },
    { value: "true", label: "开启" },
    { value: "false", label: "关闭" },
  ],
  defaultValue: "auto",
};
const SEED: ModelParameterControl = { key: "seed", label: "种子", type: "number", options: [], min: 0, max: 2147483647, step: 1, placeholder: "随机" };
const NSFW_CHECK: ModelParameterControl = { key: "nsfw_check", label: "提交前内容审核", type: "boolean", options: [], defaultValue: false };

const T2V_ASPECT: ModelParameterControl = {
  key: "aspect_ratio", label: "比例", type: "select",
  options: opt(["16:9", "9:16", "1:1", "4:3", "3:4", "21:9"]),
  defaultValue: "16:9",
};
// 图生不收 21:9；省略或 auto 跟随首帧。这里把 auto 做成可选项并照发（官方两种都认）。
const I2V_ASPECT: ModelParameterControl = {
  key: "aspect_ratio", label: "比例", type: "select",
  options: opt(["auto", "16:9", "9:16", "1:1", "4:3", "3:4"]),
  defaultValue: "auto",
};

export const MAGI_2_ARCHETYPE: ModelArchetype = {
  id: "magi-2",
  family: "magi",
  label: "MAGI-2",
  kind: "video",
  defaultModeId: "t2v",
  transportTaskKind: "text_to_video",
  identifierPatterns: ["magi-2"],
  sources: [{
    url: "https://docs.apimart.ai/en/api-reference/videos/magi-2/generation.md",
    checkedAt: "2026-12-10",
    vendorKey: "apimart",
    covers:
      "POST /v1/videos/generations，model `magi-2`；三种方式（均要求 prompt ≤15000 字符）：文生 / 图生 / 全能参考（omni_reference_task_type=reference，image_urls ≤10、video_urls ≤5、audio_urls ≤5）；" +
      "duration 4–30 整数(默认 5)，seconds 是别名不发；resolution 只有 1080p，省略即 1080p，不声明；" +
      "文生与参考 aspect_ratio 16:9(默认)|9:16|1:1|4:3|3:4|21:9；图生首帧 first_frame_image、可选尾帧 last_frame_image，比例 auto(默认，跟随首帧)|16:9|9:16|1:1|4:3|3:4（不收 21:9）；" +
      "generate_audio 默认 true（audio 是别名，不发）；enhance_prompt 默认省略(auto)不强切 SandBase、显式 true/false 发布尔；seed 0–2147483647；nsfw_check 默认 false；" +
      "三种方式同一个按秒单价，比例和声音不改价；文档不支持 edit/extend。",
  }],
  modes: [
    {
      id: "t2v", intent: "text", vendorTerm: "文生视频", hint: "纯文字生成 4–30 秒、1080p 视频",
      promptRequired: true, transportTaskKind: "text_to_video", slots: [],
      params: [T2V_ASPECT, DURATION, AUDIO, ENHANCE_PROMPT, SEED, NSFW_CHECK],
    },
    {
      id: "i2v", intent: "firstlast", vendorTerm: "图生视频", hint: "首帧必填，尾帧可选；比例默认跟随首帧",
      promptRequired: true, transportTaskKind: "image_to_video",
      slots: [
        { kind: "first_frame", label: "首帧", min: 1, max: 1, inputKey: "first_frame_image", asArray: false },
        { kind: "last_frame", label: "尾帧", min: 0, max: 1, inputKey: "last_frame_image", asArray: false },
      ],
      params: [I2V_ASPECT, DURATION, AUDIO, ENHANCE_PROMPT, SEED, NSFW_CHECK],
    },
    {
      id: "ref",
      intent: "character",
      vendorTerm: "全能参考",
      hint: "参考图（最多 10 张）+ 参考视频（最多 5 段）+ 参考音频（最多 5 段）；提示词必填",
      promptRequired: true,
      transportTaskKind: "image_to_video",
      fixedParams: { omni_reference_task_type: "reference" },
      slots: [
        { kind: "image_ref", label: "参考图", min: 0, max: 10, characterIndexed: true, inputKey: "image_urls" },
        { kind: "video_ref", label: "参考视频", min: 0, max: 5, inputKey: "video_urls" },
        { kind: "audio_ref", label: "参考音频", min: 0, max: 5, inputKey: "audio_urls" },
      ],
      params: [T2V_ASPECT, DURATION, AUDIO, ENHANCE_PROMPT, SEED, NSFW_CHECK],
    },
  ],
};
