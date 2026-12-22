import type { ModelParameterControl } from "../videoCapabilities/types";
import type { ModelArchetype } from "./types";

// FLUX 3.1 图像 · APIMart（docs.apimart.ai/cn/api-reference/images/flux-3.1-image/generation.md，2026-12-22 取；
// 能力表 docs/models/capabilities/flux-3-1-image.md）。和 FLUX 3 不是同一套请求：多了 mode（quality / fast）、
// 像素档 1MP–16MP、自定义宽高、蒙版、定位框；grounding 从布尔变成字符串 off / auto / force。
// 文档要求省略 seed / negative_prompt；n 只能 1，不声明。`size` 是 aspect_ratio / width+height 的别名，不发。
// 自定义宽高的控件键是 custom_width / custom_height：`width` / `height` 在请求里是画布自己的保留字段，撞名会被盖掉。
// mask_url 生成框没有蒙版控件，只给无界面调用方（headlessReferenceKeys，同 GPT Image 2 的先例）。
// bounding_boxes（对象数组）需要画框控件，未露（能力表记「现在做不到」）。

const opt = (values: string[]): ModelParameterControl["options"] =>
  values.map((value) => ({ value, label: value === "match_first_image" ? "跟随首图" : value }));

const RATIOS = ["21:9", "2:1", "16:9", "3:2", "7:5", "4:3", "5:4", "1:1", "4:5", "3:4", "5:7", "2:3", "9:16", "1:2", "9:21"];
const CUSTOM_SIZE_NOTE = "宽和高要一起填；填了就按这个像素出图，清晰度和比例不再发送";

function params(ratios: string[]): ModelParameterControl[] {
  return [
    { key: "mode", label: "画质模式", type: "select", options: [{ value: "quality", label: "精细" }, { value: "fast", label: "快速" }], defaultValue: "quality" },
    { key: "resolution", label: "清晰度", type: "select", options: opt(["1MP", "2MP", "4MP", "8MP", "12MP", "16MP"]), defaultValue: "1MP" },
    { key: "aspect_ratio", label: "比例", type: "select", options: opt(ratios), defaultValue: "auto" },
    { key: "custom_width", label: "自定义宽(px)", type: "number", options: [], min: 177, note: CUSTOM_SIZE_NOTE },
    { key: "custom_height", label: "自定义高(px)", type: "number", options: [], min: 177, note: CUSTOM_SIZE_NOTE },
    { key: "grounding", label: "联网参考", type: "select", options: [{ value: "off", label: "关闭" }, { value: "auto", label: "自动" }, { value: "force", label: "强制" }], defaultValue: "off" },
    { key: "output_format", label: "格式", type: "select", options: opt(["jpeg", "png"]), defaultValue: "jpeg" },
    { key: "safety_tolerance", label: "安全容忍度", type: "select", options: [0, 1, 2, 3, 4].map((value) => ({ value, label: String(value) })), defaultValue: 2 },
    { key: "nsfw_check", label: "提交前内容审核", type: "boolean", options: [], defaultValue: false },
  ];
}

export const FLUX_31_IMAGE_ARCHETYPE: ModelArchetype = {
  id: "flux-3.1-image",
  family: "flux",
  label: "FLUX 3.1",
  kind: "image",
  defaultModeId: "t2i",
  transportTaskKind: "text_to_image",
  identifierPatterns: ["flux-3.1-image"],
  headlessReferenceKeys: ["mask_url"],
  sources: [
    {
      url: "https://docs.apimart.ai/cn/api-reference/images/flux-3.1-image/generation.md", checkedAt: "2026-12-22", vendorKey: "apimart",
      covers:
        "POST /v1/images/generations，model `flux-3.1-image`；mode quality(默认)|fast；resolution 1MP(默认)|2MP|4MP|8MP|12MP|16MP；" +
        "aspect_ratio auto(默认)|match_first_image|15 档比例；width+height 同传且省略 resolution / aspect_ratio（总像素 250,000–16,822,272、短边 ≥177、长短边 ≤8:1）；" +
        "image_urls ≤10（带蒙版 1–9），单张 ≤20MB；mask_url；bounding_boxes 1–32；grounding off(默认)|auto|force；output_format jpeg(默认)|png；" +
        "safety_tolerance 0–4(默认 2)；nsfw_check 默认 false；n 只能 1；省略 seed / negative_prompt。",
    },
    { url: "https://apimart.ai/zh/model/flux-3.1-image", checkedAt: "2026-12-22", vendorKey: "apimart", covers: "按张计价（mode × 像素档）；自定义宽高按总像素归档；参考图、蒙版、定位框、联网参考不额外收费。" },
  ],
  modes: [
    { id: "t2i", intent: "text", vendorTerm: "文生图", hint: "纯文字生成图像", promptRequired: true, transportTaskKind: "text_to_image", slots: [], params: params(["auto", ...RATIOS]) },
    {
      id: "i2i", intent: "edit", vendorTerm: "改图", hint: "给图（最多 10 张）+ 提示词改图", promptRequired: true,
      transportTaskKind: "image_edit",
      slots: [{ kind: "image_ref", label: "输入图", min: 1, max: 10, inputKey: "image_urls" }],
      params: params(["auto", "match_first_image", ...RATIOS]),
    },
  ],
};
