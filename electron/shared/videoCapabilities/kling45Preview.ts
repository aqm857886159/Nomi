import type { ModelParameterControl } from "./types";
import type { ModelArchetype } from "./types";

// 可灵 4.5 Preview（APIMart 官方页 docs.apimart.ai/en/api-reference/videos/kling-v4.5-preview/generation.md，2026-12-20 核；
// 能力表 docs/models/capabilities/kling-v4-5-preview.md）。预览版，能调用就接，模型名带 Preview，不另做徽章。
// 和 kling-v4 的差别：3–45 秒、480p / 1080p（默认 1080p）、文生比例 6 档、两种方式提示词都必填、可开提交前内容审核；
// 只有文生 / 图生（首帧，可带尾帧）两种方式，参考生 / 编辑 / 续写 / 中间帧都返回 400（要这些用 kling-v4）。
// 声音和画面一起出、不能关（传 audio:false 返回 400），所以没有声音开关，按 apimart 声明固定带音轨。
// 不露出：image_urls / image_with_roles / seconds（与首帧、尾帧槽和 duration 同一件事）；mode / negative_prompt / watermark /
// audio_setting / multi_shot / camera_control / element_list 等（传了 400，模型无效）。

const opt = (values: string[]): ModelParameterControl["options"] => values.map((value) => ({ value, label: value }));

const RESOLUTION: ModelParameterControl = { key: "resolution", label: "清晰度", type: "select", options: opt(["480p", "1080p"]), defaultValue: "1080p" };
const DURATION: ModelParameterControl = { key: "duration", label: "时长(秒)", type: "number", options: [], min: 3, max: 45, defaultValue: 5 };
const ASPECT: ModelParameterControl = {
  key: "aspect_ratio", label: "比例", type: "select", options: opt(["21:9", "16:9", "4:3", "1:1", "3:4", "9:16"]), defaultValue: "16:9",
};
// 官方 `nsfw_check boolean (default: false)`：命中返回 400、不建任务不扣费。默认关（发 false = 官方默认）。
const NSFW_CHECK: ModelParameterControl = { key: "nsfw_check", label: "提交前内容审核", type: "boolean", options: [], defaultValue: false };

export const KLING_45_PREVIEW_ARCHETYPE: ModelArchetype = {
  id: "kling-v4.5-preview",
  family: "kling",
  label: "可灵 4.5 Preview",
  kind: "video",
  defaultModeId: "t2v",
  transportTaskKind: "text_to_video",
  identifierPatterns: ["kling-v4.5-preview"],
  fixedOutputByVendor: { apimart: { audioTrack: true } },
  sources: [
    {
      url: "https://docs.apimart.ai/en/api-reference/videos/kling-v4.5-preview/generation.md", checkedAt: "2026-12-20", vendorKey: "apimart",
      covers:
        "POST /v1/videos/generations，model `kling-v4.5-preview`；prompt 文生图生都必填；duration 3–45 整数(默认 5，seconds 是别名)；" +
        "resolution 480p|1080p(默认)，其余值 400；aspect_ratio 21:9|16:9(默认)|4:3|1:1|3:4|9:16，仅文生，图生传了 400；" +
        "图生首帧 first_frame_image、尾帧 last_frame_image（要先有首帧；image_urls / image_with_roles 是同一件事的另两种写法）；" +
        "nsfw_check 默认 false；声音始终和画面一起出（audio:false 400）；mode / negative_prompt / watermark:true / audio_setting / " +
        "multi_shot / camera_control / element_list / video_urls / audio_urls / keyframe 均 400。",
    },
    {
      url: "https://apimart.ai/zh/model/kling-v4-5-preview", checkedAt: "2026-12-20", vendorKey: "apimart",
      covers: "按 480P / 1080P 两档秒价收费，文生图生同价；音轨不另加价；提交预扣、失败全额退回。",
    },
  ],
  modes: [
    {
      id: "t2v", intent: "text", vendorTerm: "文生视频", hint: "纯文字生成 3–45 秒视频，带声音", promptRequired: true,
      transportTaskKind: "text_to_video", slots: [], params: [ASPECT, RESOLUTION, DURATION, NSFW_CHECK],
    },
    {
      id: "i2v", intent: "firstlast", vendorTerm: "图生视频", hint: "首帧必填，尾帧可选；比例跟随首帧", promptRequired: true,
      transportTaskKind: "image_to_video",
      slots: [
        { kind: "first_frame", label: "首帧", min: 1, max: 1, inputKey: "first_frame_image", asArray: false },
        { kind: "last_frame", label: "尾帧", min: 0, max: 1, inputKey: "last_frame_image", asArray: false },
      ],
      params: [RESOLUTION, DURATION, NSFW_CHECK],
    },
  ],
};
