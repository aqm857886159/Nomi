import type { ModelParameterControl } from "./types";
import type { ModelArchetype } from "./types";

// MAGI-2（Sand AI；APIMart 官方页 docs.apimart.ai/en/api-reference/videos/magi-2/generation.md，2026-12-10 核）。
// 单 model id `magi-2`。POST /v1/videos/generations，data[0].task_id 异步轮询。
// 只接文生视频 / 图生视频（首帧必填，尾帧可选），跟可灵 4.0 同一层基础模式。
// 清晰度只有 1080p（别的值 400，省略也是 1080p），所以不声明、不发。
// 计费：三种方式同一个按秒单价，时长默认 5 秒；比例、参考素材、generate_audio 都不改单价
// （公开价目 billing_type=per_second，没有分辨率分档）。
// 不声明：参考生（video_urls / audio_urls / image_with_roles / omni_reference_task_type=reference）、
// seconds（duration 的别名）、audio（generate_audio 的别名）、enhance_prompt（显式开关会改走 SandBase）、seed、nsfw_check。

const opt = (values: string[]): ModelParameterControl["options"] => values.map((value) => ({ value, label: value }));

const DURATION: ModelParameterControl = { key: "duration", label: "时长(秒)", type: "number", options: [], min: 4, max: 30, defaultValue: 5 };
const AUDIO: ModelParameterControl = { key: "generate_audio", label: "生成声音", type: "boolean", options: [], defaultValue: true };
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
      "POST /v1/videos/generations，model `magi-2`；duration 4–30 整数(默认 5)，seconds 是别名不发；resolution 只有 1080p，省略即 1080p，不声明；" +
      "文生 aspect_ratio 16:9(默认)|9:16|1:1|4:3|3:4|21:9；图生首帧 first_frame_image、可选尾帧 last_frame_image，比例 auto(默认，跟随首帧)|16:9|9:16|1:1|4:3|3:4（不收 21:9）；" +
      "generate_audio 默认 true（audio 是别名，不发）。三种方式同一个按秒单价，比例和声音不改价。" +
      "不声明：omni_reference_task_type / image_urls 当参考 / video_urls / audio_urls / image_with_roles / enhance_prompt / seed / nsfw_check。",
  }],
  modes: [
    {
      id: "t2v", intent: "text", vendorTerm: "文生视频", hint: "纯文字生成 4–30 秒、1080p 视频",
      promptRequired: true, transportTaskKind: "text_to_video", slots: [],
      params: [T2V_ASPECT, DURATION, AUDIO],
    },
    {
      id: "i2v", intent: "firstlast", vendorTerm: "图生视频", hint: "首帧必填，尾帧可选；比例默认跟随首帧",
      promptRequired: true, transportTaskKind: "image_to_video",
      slots: [
        { kind: "first_frame", label: "首帧", min: 1, max: 1, inputKey: "first_frame_image", asArray: false },
        { kind: "last_frame", label: "尾帧", min: 0, max: 1, inputKey: "last_frame_image", asArray: false },
      ],
      params: [I2V_ASPECT, DURATION, AUDIO],
    },
  ],
};
