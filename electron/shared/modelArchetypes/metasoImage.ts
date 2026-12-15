import { IMAGE_FORMATS, IMAGE_SIZES, IMAGE_TIERS, METASO_SOURCE, options } from "../catalog/metasoH3";
import type { ModelArchetype, ModelParameterControl } from "../videoCapabilities/types";

const params: ModelParameterControl[] = [
  { key: "aspect_ratio", label: "比例", type: "select", options: options(Object.keys(IMAGE_SIZES)) },
  { key: "resolution", label: "清晰度", type: "select", options: options(IMAGE_TIERS) },
  { key: "size", label: "自定义尺寸", type: "text", options: [], placeholder: "2560x1440" },
  { key: "output_format", label: "输出格式", type: "select", options: options(IMAGE_FORMATS), defaultValue: "jpeg" },
  { key: "output_compression", label: "输出压缩质量", type: "number", options: [], min: 0, max: 100, step: 1, defaultValue: 95 },
  { key: "enhance_prompt", label: "提示词增强", type: "boolean", options: [], defaultValue: true },
];

export const METASO_IMAGE_ARCHETYPE: ModelArchetype = {
  id: "minimax-h3-image-metaso", family: "minimax", label: "MiniMax H3 Image", kind: "image",
  identifierPatterns: ["MiniMax-H3-Image", "minimax-h3-image"],
  sources: [{ ...METASO_SOURCE, vendorKey: "metaso", covers: "H3-Image sizes, output encoding and up to three reference images" }],
  defaultModeId: "t2i", transportTaskKind: "text_to_image",
  modes: [
    { id: "t2i", intent: "text", vendorTerm: "文生图", hint: "纯文字生成图像", promptRequired: true, slots: [], params },
    { id: "edit", intent: "edit", vendorTerm: "改图", hint: "按顺序参考 1–3 张图", promptRequired: true, transportTaskKind: "image_edit",
      slots: [{ kind: "image_ref", label: "参考图", min: 1, max: 3, inputKey: "images", asArray: true }], params },
  ],
};
