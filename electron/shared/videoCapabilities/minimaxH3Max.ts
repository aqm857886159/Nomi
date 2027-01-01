import type { ModelParameterControl, ModelArchetype } from "./types";

const options = (values: string[]): ModelParameterControl["options"] => values.map((value) => ({ value, label: value }));
const RESOLUTION: ModelParameterControl = { key: "resolution", label: "清晰度", type: "select", options: options(["480P", "768P"]), defaultValue: "768P" };
const DURATION: ModelParameterControl = { key: "duration", label: "时长(秒)", type: "number", options: [], min: 5, max: 15, defaultValue: 5 };

// APIMart 通道（官方页 docs.apimart.ai/en/api-reference/videos/minimax-h3/max.md，2026-11-12 核）：支持 1080P
// （「Output resolution: 480P, 768P (default), or 1080P」），文生比例多 21:9（「Text-to-video values: 21:9, 16:9, 4:3, 1:1, 3:4, 9:16」），
// 时长 5–15 同。水印只在 480P / 768P 支持、1080P 必须不发——这里不声明水印控件，所以永远不会带出去。
// APIMart 多模态参考生（image_urls ≤9 / video_urls ≤3 / audio_urls ≤3）音频必须配图或视频；与首尾帧互斥。
// 比例：ref 方式可选，默认 adaptive（跟随素材），也可指定六个比例；adaptive 经 omitAuto 不发。中间帧官方明说不支持；
// 水印官方约束仅支持 480P / 768P（1080P 发水印会报错），当前暂未按分辨率联动露出水印控件（待按 optionConstraints/constraints 收窄补齐）；webhook 是管道。能力表：docs/models/capabilities/minimax-h3-max-apimart.md。
const RESOLUTION_WITH_1080P: ModelParameterControl = { key: "resolution", label: "清晰度", type: "select", options: options(["480P", "768P", "1080P"]), defaultValue: "768P" };
const REFERENCE_ASPECT: ModelParameterControl = { key: "aspect_ratio", label: "比例", type: "select", options: options(["adaptive", "21:9", "16:9", "4:3", "1:1", "3:4", "9:16"]), defaultValue: "adaptive" };
const APIMART_ASPECT: ModelParameterControl = { key: "aspect_ratio", label: "比例", type: "select", options: options(["21:9", "16:9", "4:3", "1:1", "3:4", "9:16"]), defaultValue: "16:9" };
// 官方顶层字段 `nsfw_check boolean (default: false)`：和 Seedance 2.5 同一个开关，默认关（发 false = 官方默认）。
const APIMART_NSFW_CHECK: ModelParameterControl = { key: "nsfw_check", label: "提交前内容审核", type: "boolean", options: [], defaultValue: false };

const FAL_CLIP_LIMITS = { minSeconds: 2, maxSeconds: 15, maxTotalSeconds: 15 };
const FAL_REFERENCE_PARAMS: ModelParameterControl[] = [
  RESOLUTION_WITH_1080P, { ...DURATION, min: 0.92, step: 0.01 }, REFERENCE_ASPECT,
  { key: "seed", label: "随机种子", type: "number", options: [], step: 1, placeholder: "随机" },
  { key: "generate_audio", label: "生成声音", type: "boolean", options: [], defaultValue: true },
  { key: "enable_safety_checker", label: "安全审核", type: "boolean", options: [], defaultValue: true },
  { key: "prompt_expansion_mode", label: "提示词增强", type: "select", options: options(["disabled", "balanced", "quality"]), defaultValue: "balanced" },
];

export const MINIMAX_H3_MAX_ARCHETYPE: ModelArchetype = {
  id: "minimax-h3-max", family: "minimax", label: "MiniMax H3-Max", kind: "video", defaultModeId: "t2v", transportTaskKind: "text_to_video",
  identifierPatterns: ["minimax/h3-max", "MiniMax-H3-Max"],
  sources: [
    {
      url: "https://fal.ai/models/minimax/h3-max/reference-to-video/api", checkedAt: "2027-01-01", vendorKey: "fal",
      covers: "reference-to-video：图片、视频、音频可独立或组合，OpenAPI 上限分别为 9、3、3，合计 12。视频和音频每段 2–15 秒，每类合计最多 15 秒。输出 0.92–15 秒、480P / 768P / 1080P，结果 video.url。",
    },
    {
      url: "https://platform.minimax.io/docs/api-reference/video-generation-v2-create", checkedAt: "2027-01-01", vendorKey: "minimax",
      covers: "MiniMax Open Platform POST /v2/video_generation：fal 提供推理的扩展模型 MiniMax-H3-Max，使用 content[] 文生、首尾帧或多模态参考；480P / 768P / 1080P，5–15 整秒。",
    },
    {
      url: "https://docs.apimart.ai/en/api-reference/videos/minimax-h3/max.md", checkedAt: "2026-11-12", vendorKey: "apimart",
      covers:
        "POST /v1/videos/generations，model `MiniMax-H3-Max`；duration 5–15 整数(默认 5，4 不支持)；resolution 480P|768P(默认)|1080P，2K 返回 400；" +
        "文生 aspect_ratio 21:9|16:9(默认)|4:3|1:1|3:4|9:16；图生比例由输入图决定；首帧 first_frame_image、尾帧 last_frame_image，" +
        "不支持中间帧；水印 1080P 不能发。多模态参考 image_urls ≤9 / video_urls ≤3(每段 2–15 秒、合计 ≤15 秒) / audio_urls ≤3，音频须配图或视频，与首尾帧互斥，比例默认 adaptive；不声明：watermark、webhook。",
    },
  ],
  modes: [
    { id: "t2v", intent: "text", vendorTerm: "文生视频", hint: "极速生成视频", promptRequired: true, slots: [], params: [RESOLUTION, DURATION, { key: "aspect_ratio", label: "比例", type: "select", options: options(["16:9", "9:16", "1:1", "4:3", "3:4"]), defaultValue: "16:9" }], vendorParams: { apimart: [RESOLUTION_WITH_1080P, DURATION, APIMART_ASPECT, APIMART_NSFW_CHECK] } },
    { id: "i2v", intent: "firstlast", vendorTerm: "首尾帧", hint: "首帧必填，尾帧可选", promptRequired: true, transportTaskKind: "image_to_video", slots: [{ kind: "first_frame", label: "首帧", min: 1, max: 1, inputKey: "first_frame_image", asArray: false }, { kind: "last_frame", label: "尾帧", min: 0, max: 1, inputKey: "last_frame_image", asArray: false }], params: [RESOLUTION, DURATION], vendorParams: { apimart: [RESOLUTION_WITH_1080P, DURATION, APIMART_NSFW_CHECK] } },
    {
      id: "ref", intent: "character", vendorTerm: "多模态参考", hint: "参考图 ≤9 + 参考视频 ≤3 + 参考音频 ≤3；音频须配图或视频", promptRequired: true, transportTaskKind: "image_to_video",
      slots: [
        { kind: "image_ref", label: "参考图", min: 0, max: 9, characterIndexed: true, inputKey: "image_urls" },
        { kind: "video_ref", label: "参考视频", min: 0, max: 3, inputKey: "video_urls" },
        // 官方：「Must accompany at least one reference image or video; audio alone is not supported.」
        { kind: "audio_ref", label: "参考音频", min: 0, max: 3, inputKey: "audio_urls", requiresAnyOf: ["image_ref", "video_ref"] },
      ],
      // 时长核验按 inputKey 读取最终落槽的素材；fal 的音频也可单独使用。
      vendorMode: {
        fal: {
          slots: [
            { kind: "image_ref", label: "参考图", min: 0, max: 9, characterIndexed: true, inputKey: "reference_image_urls" },
            { kind: "video_ref", label: "参考视频", min: 0, max: 3, durationLimits: FAL_CLIP_LIMITS, inputKey: "reference_video_urls" },
            { kind: "audio_ref", label: "参考音频", min: 0, max: 3, durationLimits: FAL_CLIP_LIMITS, inputKey: "reference_audio_urls" },
          ],
          minReferences: 1, maxTotalReferences: 12, maxPromptCharacters: 50000, validateParameters: true,
        },
      },
      vendorHints: { fal: "多模态参考；最多 9 图 / 3 视频 / 3 音频" },
      params: [], vendorParams: { apimart: [RESOLUTION_WITH_1080P, DURATION, REFERENCE_ASPECT, APIMART_NSFW_CHECK], fal: FAL_REFERENCE_PARAMS },
    },
  ],
};
