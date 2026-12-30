import { imageOutputCount } from "./imageOutputCount";
import type { ModelParameterControl } from "../videoCapabilities/types";
import type { ModelArchetype } from "./types";

// Nano Banana 3（APIMart 官方页 docs.apimart.ai/en/api-reference/images/gemini-nano-banana-3/generation.md，2026-12-10 核）。
// 两个并列 model id，出图质量同一代，请求字段和计费不同：
//   gemini-nano-banana-3      官方通道。比例字段 size；n 1–4（8K / upscale / 搜索须 1）；支持 mask_url；搜图参数 google_image_search（须配 google_search=true）；按 token 结算。
//   gemini-nano-banana-3-ext  Ext。比例字段 aspect_ratio；逐张计费（n 恒 1，文档不支持 mask_url / layer_decomposition）；搜图参数 image_search（同时开搜图+网页搜索）；upscale 走 generation_type=upscale 且禁发 prompt。
// 两边均支持批量放大（upscale：1–14 张，resolution 2K|4K|8K，默认 2K），且 Ext `media_resolution` 仅在改图（i2i）生效、文生与放大禁发。
// 当前未交付：layer_decomposition（官方通道只返回平铺图片数组、缺层序与坐标元数据且要求必填提示词，与 Nomi layers[]/无提示词白板落盘契约不兼容）与 SVG 分层出图（资产暂存与解码尚未支持 SVG 矢量）。

const opt = (values: string[]): ModelParameterControl["options"] => values.map((value) => ({ value, label: value }));

const RATIOS = ["auto", "1:1", "2:3", "3:2", "3:4", "4:3", "4:5", "5:4", "9:16", "16:9", "21:9", "1:4", "4:1", "1:8", "8:1"];
const RESOLUTIONS = ["1K", "2K", "4K", "8K"];
const UPSCALE_RESOLUTIONS = ["2K", "4K", "8K"];

const BACKGROUNDS: ModelParameterControl["options"] = [
  { value: "auto", label: "auto" },
  { value: "transparent", label: "透明底" },
  { value: "opaque", label: "不透明" },
];
const THINKING_LEVELS: ModelParameterControl["options"] = [
  { value: "minimal", label: "最简" },
  { value: "medium", label: "适中" },
  { value: "high", label: "高" },
];
const MEDIA_RESOLUTIONS: ModelParameterControl["options"] = [
  { value: "low", label: "低" },
  { value: "medium", label: "中" },
  { value: "high", label: "高" },
  { value: "ultra_high", label: "超高" },
];

const SOURCE_URL = "https://docs.apimart.ai/en/api-reference/images/gemini-nano-banana-3/generation.md";

const OUTPUT_FORMAT: ModelParameterControl = {
  key: "output_format",
  label: "格式",
  type: "select",
  options: opt(["png", "jpeg"]),
  defaultValue: "png",
  optionConstraints: [{ when: { key: "background", value: "transparent" }, values: ["png"] }],
};

const UPSCALE_OUTPUT_FORMAT: ModelParameterControl = {
  key: "output_format",
  label: "格式",
  type: "select",
  options: opt(["png", "jpeg"]),
  defaultValue: "png",
};

const NSFW_CHECK: ModelParameterControl = { key: "nsfw_check", label: "提交前内容审核", type: "boolean", options: [], defaultValue: false };
const THINKING_LEVEL: ModelParameterControl = { key: "thinking_level", label: "思考深度", type: "select", options: THINKING_LEVELS, defaultValue: "medium" };
const MEDIA_RESOLUTION: ModelParameterControl = { key: "media_resolution", label: "参考图精度", type: "select", options: MEDIA_RESOLUTIONS, defaultValue: "high" };
const GOOGLE_SEARCH: ModelParameterControl = { key: "google_search", label: "联网检索", type: "boolean", options: [], defaultValue: false };

function params(aspectKey: "size" | "aspect_ratio", isOfficial: boolean, includeMediaResolution: boolean): ModelParameterControl[] {
  const aspect: ModelParameterControl = { key: aspectKey, label: "比例", type: "select", options: opt(RATIOS), defaultValue: "auto" };
  const resolution: ModelParameterControl = { key: "resolution", label: "清晰度", type: "select", options: opt(RESOLUTIONS), defaultValue: "1K" };
  const background: ModelParameterControl = { key: "background", label: "背景", type: "select", options: BACKGROUNDS, defaultValue: "auto" };
  const imageSearch: ModelParameterControl = isOfficial
    ? { key: "google_image_search", label: "图像检索", type: "boolean", options: [], defaultValue: false }
    : { key: "image_search", label: "图像检索", type: "boolean", options: [], defaultValue: false };
  const nControl: ModelParameterControl | null = isOfficial
    ? {
        ...imageOutputCount(4),
        optionConstraints: [
          { when: { key: "resolution", value: "8K" }, values: [1] },
          { when: { key: "google_search", value: true }, values: [1] },
          { when: { key: "google_image_search", value: true }, values: [1] },
        ],
      }
    : null;
  return [
    aspect,
    resolution,
    ...(nControl ? [nControl] : []),
    background,
    OUTPUT_FORMAT,
    THINKING_LEVEL,
    ...(includeMediaResolution ? [MEDIA_RESOLUTION] : []),
    GOOGLE_SEARCH,
    imageSearch,
    NSFW_CHECK,
  ];
}

const UPSCALE_PARAMS: ModelParameterControl[] = [
  { key: "resolution", label: "清晰度", type: "select", options: opt(UPSCALE_RESOLUTIONS), defaultValue: "2K" },
  UPSCALE_OUTPUT_FORMAT,
  NSFW_CHECK,
];

function covers(modelId: string, aspectKey: "size" | "aspect_ratio", isOfficial: boolean, billing: string, imageLimit: string): string {
  return (
    `POST /v1/images/generations（扁平 body，文生/改图/放大同一个 model id）；model \`${modelId}\`；` +
    `${aspectKey} 14 档比例 + auto(默认，1:1|1:4|1:8|2:3|3:2|3:4|4:1|4:3|4:5|5:4|8:1|9:16|16:9|21:9)；` +
    `resolution 1K(默认)|2K|4K|8K（放大仅收 2K(默认)|4K|8K）；background auto(默认)|transparent|opaque；output_format png|jpeg（transparent 必选 png）；` +
    `thinking_level minimal|medium(默认)|high；media_resolution(改图) low|medium|high(默认)|ultra_high；` +
    `${isOfficial ? "n 1–4（8K/搜索/放大限 1）；mask_url 白处改、黑处留（第一张 250,000–4,194,304 像素、不透明，输出保持原尺寸）；google_search + google_image_search；" : "google_search + image_search；upscale 走 generation_type=upscale 且省略 prompt；"}` +
    `nsfw_check 默认 false；${billing}；${imageLimit}；` +
    `未交付：${isOfficial ? "layer_decomposition / " : ""}svg；响应 data[0].task_id 异步轮询。`
  );
}

function nanoBanana3(
  modelId: string,
  label: string,
  aspectKey: "size" | "aspect_ratio",
  isOfficial: boolean,
  billing: string,
  imageLimit: string,
  aliases: string[] = [],
): ModelArchetype {
  return {
    id: modelId,
    family: "nano-banana",
    label,
    kind: "image",
    defaultModeId: "t2i",
    transportTaskKind: "text_to_image",
    identifierPatterns: [modelId, ...aliases],
    sources: [{ url: SOURCE_URL, checkedAt: "2026-12-10", vendorKey: "apimart", covers: covers(modelId, aspectKey, isOfficial, billing, imageLimit) }],
    ...(isOfficial ? { regionEdit: { key: "mask_url" as const, paint: "white" as const, minSourcePixels: 250_000, maxSourcePixels: 4_194_304, keepsSourceSize: true as const } } : {}),
    modes: [
      {
        id: "t2i",
        intent: "text",
        vendorTerm: "文生图",
        hint: "纯文字生成图像",
        promptRequired: true,
        transportTaskKind: "text_to_image",
        slots: [],
        params: params(aspectKey, isOfficial, false),
      },
      {
        id: "i2i",
        intent: "edit",
        vendorTerm: "改图",
        hint: "给图（最多 14 张）+ 提示词改图",
        promptRequired: true,
        transportTaskKind: "image_edit",
        slots: [{ kind: "image_ref", label: "输入图", min: 1, max: 14, inputKey: "image_urls" }],
        params: params(aspectKey, isOfficial, true),
      },
      {
        id: "upscale",
        intent: "edit",
        vendorTerm: "图片放大",
        hint: "将 1–14 张图批量放大到 2K / 4K / 8K",
        promptRequired: false,
        transportTaskKind: "image_edit",
        slots: [{ kind: "image_ref", label: "输入图", min: 1, max: 14, inputKey: "image_urls" }],
        fixedParams: isOfficial ? { task: "upscale" } : { generation_type: "upscale" },
        params: UPSCALE_PARAMS,
      },
    ],
  };
}

/** Nano Banana 3 —— 官方通道，比例字段 size，按 token 计费，支持 n / mask_url / 放大。 */
export const NANO_BANANA_3_ARCHETYPE = nanoBanana3(
  "gemini-nano-banana-3",
  "Nano Banana 3",
  "size",
  true,
  "按 token 计费（预扣按清晰度档×n，结算按实际 token）",
  "image_urls 最多 14 张（单张 ≤20MB、合计 ≤64MB）",
);
/** Nano Banana 3 Ext —— 比例字段 aspect_ratio，按清晰度逐张计费（n 恒 1），支持批量放大（禁发 prompt）。 */
export const NANO_BANANA_3_EXT_ARCHETYPE = nanoBanana3(
  "gemini-nano-banana-3-ext",
  "Nano Banana 3 Ext",
  "aspect_ratio",
  false,
  "按分辨率档逐张计费（Ext 不传 n）",
  "image_urls 最多 14 张（改图单张 ≤10MB）",
  ["nano-banana-3-ext"],
);
