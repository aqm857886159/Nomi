import type { ModelParameterControl } from "./types";
import type { ModelArchetype } from "./types";

// HappyWan（APIMart，2026-12-10 核 docs.apimart.ai/en/api-reference/videos/happywan/generation.md）。
// 两个 model id 能力与请求字段相同，只是单价不同：happywan（Standard）、happywan-prime（Prime，更快）。
// 形状沿用 Wan 3.0（APIMart）：文生 / 首帧 / 首尾帧 / 全能参考。首尾帧走 image_with_roles，
// generation_type 按模式钉死（frame 或 reference），不让上游把一张图猜成另一族。
// 和 Wan 3.0 的差别以官方页为准：比例字段是 aspect_ratio（size 只是别名，不双发）；
// 比例多一档 21:9；时长 2–45；参考图最多 50、参考视频/音频最多 10。
// 纯图参考必须同时带 generation_type=reference 和 omni_reference_task_type=reference，否则提交 400。
// 文生和首尾帧不发 omni_reference_task_type（官方只接受省略或 auto）。
// 不接：视频编辑 / 续写（要 duration=-1、比例只能 adaptive、以及视频槽）、return_last_frame、nsfw_check、seed（官方：省略或 -1）。

const opt = (values: string[]): ModelParameterControl["options"] => values.map((value) => ({ value, label: value }));

const ASPECT: ModelParameterControl = {
  key: "aspect_ratio",
  label: "比例",
  type: "select",
  options: opt(["adaptive", "21:9", "16:9", "4:3", "1:1", "3:4", "9:16"]),
  defaultValue: "adaptive",
};
const RESOLUTION: ModelParameterControl = {
  key: "resolution",
  label: "清晰度",
  type: "select",
  options: opt(["480P", "720P", "1080P"]),
  defaultValue: "1080P",
};
const DURATION: ModelParameterControl = { key: "duration", label: "时长(秒)", type: "number", options: [], min: 2, max: 45, defaultValue: 5 };
const AUDIO: ModelParameterControl = { key: "audio", label: "生成音频", type: "boolean", options: [], defaultValue: true };
const WATERMARK: ModelParameterControl = { key: "watermark", label: "水印", type: "boolean", options: [], defaultValue: false };

const BASE_PARAMS: ModelParameterControl[] = [ASPECT, RESOLUTION, DURATION, AUDIO, WATERMARK];
// 首/尾帧的比例跟随输入帧：不声明比例，也不发（省略即官方默认 adaptive）。
const FRAME_PARAMS: ModelParameterControl[] = BASE_PARAMS.filter((param) => param.key !== "aspect_ratio");

const SOURCE_URL = "https://docs.apimart.ai/en/api-reference/videos/happywan/generation.md";

function happyWan(modelId: "happywan" | "happywan-prime", label: string): ModelArchetype {
  return {
    id: modelId,
    family: "happywan",
    label,
    kind: "video",
    defaultModeId: "t2v",
    transportTaskKind: "text_to_video",
    identifierPatterns: [modelId],
    sources: [{
      url: SOURCE_URL,
      checkedAt: "2026-12-10",
      vendorKey: "apimart",
      covers:
        `POST /v1/videos/generations 扁平 body，model \`${modelId}\`（与另一档参数相同）；` +
        "文生省略 omni_reference_task_type；首/尾帧 generation_type=frame，image_with_roles 的 role 为 first_frame|last_frame；" +
        "全能参考 generation_type=reference 且 omni_reference_task_type=reference，image_urls 最多 50、video_urls 最多 10、audio_urls 最多 10；" +
        "aspect_ratio adaptive(默认)|21:9|16:9|4:3|1:1|3:4|9:16（size 是别名，不双发）；" +
        "resolution 480P|720P|1080P 默认 1080P；duration 整数 2–45 默认 5（-1 只给编辑，本档案不接编辑）；" +
        "audio 默认 true，关声音不改单价；watermark 默认 false；" +
        "按秒计费，单价随型号和清晰度变，输入视频时长另计，图片和音频不计；" +
        "不声明：edit/extend、return_last_frame、nsfw_check、seed；响应 data[0].task_id。",
    }],
    modes: [
      {
        id: "t2v",
        intent: "text",
        vendorTerm: "文生视频",
        hint: "纯文字生成视频，最长 45 秒",
        promptRequired: true,
        transportTaskKind: "text_to_video",
        slots: [],
        params: BASE_PARAMS,
      },
      {
        id: "first",
        intent: "single",
        vendorTerm: "首帧",
        hint: "单张首帧；比例跟随画面，不另选",
        promptRequired: false,
        transportTaskKind: "image_to_video",
        slots: [{ kind: "first_frame", label: "首帧", min: 1, max: 1 }],
        combineSlotsInto: { key: "image_with_roles" },
        fixedParams: { generation_type: "frame" },
        params: FRAME_PARAMS,
      },
      {
        id: "firstlast",
        intent: "firstlast",
        vendorTerm: "首尾帧",
        hint: "首帧必填，尾帧可选；比例跟随画面",
        promptRequired: false,
        transportTaskKind: "image_to_video",
        slots: [
          { kind: "first_frame", label: "首帧", min: 1, max: 1 },
          { kind: "last_frame", label: "尾帧", min: 0, max: 1 },
        ],
        combineSlotsInto: { key: "image_with_roles" },
        fixedParams: { generation_type: "frame" },
        params: FRAME_PARAMS,
      },
      {
        id: "ref",
        intent: "character",
        vendorTerm: "全能参考",
        hint: "图 / 视频 / 音频参考；最多 50 张图、10 段视频、10 段音频",
        promptRequired: false,
        transportTaskKind: "image_to_video",
        fixedParams: { generation_type: "reference", omni_reference_task_type: "reference" },
        slots: [
          { kind: "image_ref", label: "参考图", min: 0, max: 50, characterIndexed: true, inputKey: "image_urls" },
          { kind: "video_ref", label: "参考视频", min: 0, max: 10, inputKey: "video_urls" },
          { kind: "audio_ref", label: "参考音频", min: 0, max: 10, inputKey: "audio_urls" },
        ],
        params: BASE_PARAMS,
      },
    ],
  };
}

export const HAPPYWAN_ARCHETYPE = happyWan("happywan", "HappyWan");
export const HAPPYWAN_PRIME_ARCHETYPE = happyWan("happywan-prime", "HappyWan Prime");
