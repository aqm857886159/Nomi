import { imageOutputCount } from "./imageOutputCount";
import type { ModelParameterControl } from "../videoCapabilities/types";
import type { ModelArchetype } from "./types";

// Qwen-Image 2.0（apimart 独占）图像档案。契约见 docs/plan/2026-06-07-apimart-curated-onboarding.md 附录 A。
// 两模式：文生图 / 改图（image_urls）。params 键 = apimart 字段名（size/resolution）→ mapping body 直通。

const opt = (values: string[]): ModelParameterControl["options"] => values.map((value) => ({ value, label: value }));

const PARAMS: ModelParameterControl[] = [
  imageOutputCount(6),
  { key: "size", label: "比例", type: "select", options: opt(["1:1", "4:3", "3:4", "16:9", "9:16", "3:2", "2:3"]), defaultValue: "1:1" },
  { key: "resolution", label: "清晰度", type: "select", options: opt(["1K", "2K"]), defaultValue: "1K" },
  // 负向提示词（用户拍板：可选开关只暴露此高价值项）。≤500 字（vendor 约束，UI 不强校）。
  { key: "negative_prompt", label: "负向提示", type: "text", options: [], placeholder: "排除的元素…" },
];

export const QWEN_IMAGE_ARCHETYPE: ModelArchetype = {
  id: "qwen-image",
  family: "qwen-image",
  label: "Qwen-Image 2.0",
  kind: "image",
  defaultModeId: "t2i",
  transportTaskKind: "text_to_image",
  identifierPatterns: ["qwen-image", "qwen-image-2.0", "qwen-image-2-0", "qwen-image-2.0-pro", "qwen-image-2-0-pro"],
  sources: [{
    url: "https://docs.apimart.ai/en/api-reference/images/qwen-image/generation.md",
    checkedAt: "2026-12-30",
    vendorKey: "apimart",
    covers: "POST /v1/images/generations，model qwen-image-2.0 / qwen-image-2.0-pro；image_urls 数组官方未设固定张数上限，不人为截断。",
  }],
  modes: [
    { id: "t2i", intent: "text", vendorTerm: "文生图", hint: "纯文字生成图像", promptRequired: true, transportTaskKind: "text_to_image", slots: [], params: PARAMS },
    {
      id: "edit", intent: "edit", vendorTerm: "改图", hint: "给图 + 提示词改图", promptRequired: true,
      transportTaskKind: "image_edit",
      slots: [{ kind: "image_ref", label: "输入图", min: 1, inputKey: "image_urls" }],
      params: PARAMS,
    },
  ],
  // 变体：标准 / Pro。modelKey = 实际发请求的 model 字符串（catalog body 用 {{request.params.model}} 读）。
  variants: [
    { id: "standard", label: "标准", modelKey: "qwen-image-2.0", identifierPatterns: ["qwen-image-2-0", "qwen-image"] },
    { id: "pro", label: "Pro", modelKey: "qwen-image-2.0-pro", identifierPatterns: ["qwen-image-2-0-pro"] },
  ],
  defaultVariantId: "standard",
};
