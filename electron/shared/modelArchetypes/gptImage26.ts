import { imageOutputCount } from "./imageOutputCount";
import type { ModelParameterControl } from "../videoCapabilities/types";
import type { ModelArchetype } from "./types";
import { enumOptions } from "./enumLabels";

// GPT Image 2.6（APIMart 官方页 docs.apimart.ai/en/api-reference/images/gpt-image-2.6/generation.md，2026-12-10 核）。
// 只有 APIMart 提供：Flare（快，官方推荐默认）/ Sunburst（细节与多轮编辑一致性）两个并列产品，参数逐字相同。
// 本轮补齐：complexity（规划复杂度 low/medium/high）、n（1–4 张）、output_format（png/jpeg/webp，transparent 联动限制为 png/webp）、
// moderation（low/auto）、nsfw_check（默认关）、「改一块」走 markup_url（和 mask_url 互斥，mask_url 只留给无界面调用）。
// 未交付（能力矩阵记录具体约束）：output_format gif/svg（资产暂存与解码尚未支持 SVG/GIF 动图）、output_compression（数值控件缺少按 output_format 隐藏/禁用联动）、safety_identifier（终端用户标识隐私脱敏与透传契约待补）。
// 与 2.5 的区别：2.5 仍在售，是上一代；这里是新增一代，不替换。quality 默认取 medium，避免 auto 按 max 档预扣。

const opt = (values: string[]): ModelParameterControl["options"] => values.map((value) => ({ value, label: value }));

/** 官方 15 档比例 + auto（另支持 16 的倍数精确像素，不在档案里暴露）。 */
const SIZES = ["auto", "1:1", "3:2", "2:3", "4:3", "3:4", "5:4", "4:5", "16:9", "9:16", "2:1", "1:2", "21:9", "9:21", "3:1", "1:3"];

const BACKGROUNDS: ModelParameterControl["options"] = [
  { value: "auto", label: "auto" },
  { value: "transparent", label: "透明底" },
  { value: "opaque", label: "不透明" },
];

const COMPLEXITIES: ModelParameterControl["options"] = [
  { value: "low", label: "低" },
  { value: "medium", label: "中" },
  { value: "high", label: "高" },
];

const MODERATIONS: ModelParameterControl["options"] = [
  { value: "low", label: "宽松" },
  { value: "auto", label: "自动" },
];

const PARAMS: ModelParameterControl[] = [
  { key: "size", label: "比例", type: "select", options: opt(SIZES), defaultValue: "auto" },
  { key: "resolution", label: "清晰度", type: "select", options: opt(["1K", "2K", "4K"]), defaultValue: "1K" },
  { key: "quality", label: "质量", type: "select", options: enumOptions(["low", "medium", "high", "xhigh", "max"]), defaultValue: "medium" },
  { key: "background", label: "背景", type: "select", options: BACKGROUNDS, defaultValue: "auto" },
  { key: "complexity", label: "规划复杂度", type: "select", options: COMPLEXITIES, defaultValue: "high" },
  imageOutputCount(4),
  {
    key: "output_format",
    label: "格式",
    type: "select",
    options: opt(["png", "jpeg", "webp"]),
    defaultValue: "png",
    optionConstraints: [{ when: { key: "background", value: "transparent" }, values: ["png", "webp"] }],
  },
  { key: "moderation", label: "内容审核", type: "select", options: MODERATIONS, defaultValue: "low" },
  { key: "nsfw_check", label: "提交前内容审核", type: "boolean", options: [], defaultValue: false },
];

const SOURCE_COVERS =
  "POST /v1/images/generations（扁平 body，文生图与改图同一个 model id，给 image_urls 即进改图模式）；" +
  "model 二选一 `gpt-image-2.6-flare` / `gpt-image-2.6-sunburst`；size 15 档比例 + auto(默认)；" +
  "resolution 小写 1k(默认)|2k|4k；quality low|medium|high|xhigh|max|auto(默认，按 max 档预扣款)；" +
  "complexity low|medium|high(默认，不单独收费)；n 1–4(默认 1)；output_format png(默认)|jpeg|webp（transparent 仅许 png/webp）；" +
  "background transparent|opaque|auto；moderation low(默认)|auto；nsfw_check 默认 false；" +
  "image_urls 最多 16 张，markup_url 透明底标注图圈出要改处（与第一张同尺寸、各 ≤16,777,216 像素），与 mask_url 互斥；响应 data[0].task_id 异步轮询；" +
  "未交付：output_format gif|svg / output_compression / safety_identifier。";

function modes(): ModelArchetype["modes"] {
  return [
    {
      id: "t2i", intent: "text", vendorTerm: "文生图", hint: "纯文字生成图像", promptRequired: true,
      transportTaskKind: "text_to_image", slots: [], params: PARAMS,
    },
    {
      id: "i2i", intent: "edit", vendorTerm: "改图", hint: "给图（最多 16 张）+ 提示词改图", promptRequired: true,
      transportTaskKind: "image_edit",
      slots: [{ kind: "image_ref", label: "输入图", min: 1, max: 16, inputKey: "input_urls" }],
      params: PARAMS,
    },
  ];
}

function gptImage26(tier: "flare" | "sunburst", label: string): ModelArchetype {
  return {
    id: `gpt-image-2.6-${tier}`, family: "gpt-image", label, kind: "image",
    defaultModeId: "t2i", transportTaskKind: "text_to_image",
    identifierPatterns: [`gpt-image-2.6-${tier}`],
    headlessReferenceKeys: ["mask_url"],
    regionEdit: { key: "markup_url", paint: "outline", maxSourcePixels: 16_777_216 },
    sources: [{ url: "https://docs.apimart.ai/en/api-reference/images/gpt-image-2.6/generation.md", checkedAt: "2026-12-10", vendorKey: "apimart", covers: SOURCE_COVERS }],
    modes: modes(),
  };
}

/** GPT Image 2.6 Flare —— 更快，官方推荐默认。 */
export const GPT_IMAGE_26_FLARE_ARCHETYPE = gptImage26("flare", "GPT Image 2.6 Flare");
/** GPT Image 2.6 Sunburst —— 细节与多轮编辑一致性优先（medium / high 质量档）。 */
export const GPT_IMAGE_26_SUNBURST_ARCHETYPE = gptImage26("sunburst", "GPT Image 2.6 Sunburst");
