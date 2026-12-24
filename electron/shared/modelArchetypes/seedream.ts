import { imageOutputCount } from "../imageCapabilities/imageOutputCount";
import type { ModelParameterControl } from "../videoCapabilities/types";
import type { ModelArchetype } from "./types";
import { enumOptions } from "./enumLabels";

// Seedream（字节）图像档案（2026-06-30 照 docs.kie.ai/market/seedream/* 真实文档对账）。
// 两模式同代 4.5：文生图 seedream/4.5-text-to-image（无参考槽）/ 改图 seedream/4.5-edit（输入图数组 ≤14）。
// 文档实证（2026-06-30）：4.5-edit input = {prompt(≤3000), image_urls(≤14), aspect_ratio(8档,默认1:1), quality(basic/high,默认basic)}
//   —— 与文生图标量同形（aspect_ratio+quality），故 edit 复用 T2I_PARAMS。旧版 bytedance/seedream-v4-edit
//   （image_size/image_resolution/max_images）已弃用：t2i 是 4.5、edit 却落 v4.0 名实不符，本次升齐到 4.5-edit。
// 改图输入图槽 inputKey 覆盖成模型契约名 `image_urls`（非 GPT 的 input_urls / Seedance 的 reference_image_urls）。

const opt = (values: string[]): ModelParameterControl["options"] => values.map((value) => ({ value, label: value }));

const T2I_PARAMS: ModelParameterControl[] = [
  { key: "aspect_ratio", label: "比例", type: "select", options: opt(["1:1", "4:3", "3:4", "16:9", "9:16", "2:3", "3:2", "21:9"]), defaultValue: "1:1" },
  { key: "quality", label: "质量", type: "select", options: enumOptions(["basic", "high"]), defaultValue: "basic" },
];

// 4.5-edit 标量与文生图同形（aspect_ratio + quality），直接复用 T2I_PARAMS。
const EDIT_PARAMS: ModelParameterControl[] = T2I_PARAMS;

// apimart 专属 params（B 档案分层）：apimart Seedream 用扁平 size/resolution（与 kie 的 aspect_ratio/quality、
// image_size/image_resolution 字段名+取值都不同）。文生图/改图只差比例里的 auto（见下）。
const APIMART_RATIOS = ["1:1", "4:3", "3:4", "16:9", "9:16", "3:2", "2:3", "21:9", "9:21"];
const APIMART_RESOLUTION: ModelParameterControl = { key: "resolution", label: "清晰度", type: "select", options: opt(["2K", "4K"]), defaultValue: "2K" };
// size「auto」只在改图有意义：官方原话「auto - Auto-match reference image aspect ratio (requires image_urls)」——
// 文生图没有参考图，选了 auto 上游无从匹配，故文生图的比例不列 auto（2026-11-15）。
const APIMART_T2I_PARAMS: ModelParameterControl[] = [
  { key: "size", label: "比例", type: "select", options: opt(APIMART_RATIOS), defaultValue: "1:1" },
  APIMART_RESOLUTION,
  imageOutputCount(15),
];
const APIMART_EDIT_PARAMS: ModelParameterControl[] = [
  { key: "size", label: "比例", type: "select", options: opt([...APIMART_RATIOS, "auto"]), defaultValue: "1:1" },
  APIMART_RESOLUTION,
  { ...imageOutputCount(15), sharedSlotBudget: { slot: "image_ref", max: 15 } },
];

export const SEEDREAM_ARCHETYPE: ModelArchetype = {
  id: "seedream",
  family: "seedream",
  label: "Seedream 4.5",
  kind: "image",
  defaultModeId: "t2i",
  transportTaskKind: "text_to_image",
  // ⚠️ 2026-08-26 修：此前这里混进了 "seedream/5-lite-text-to-image"（5.0 代的 id 挂在 4.5 档案上）。
  // 后果不是报错而是**参数域用错**——5.0 lite 的 quality 有 ultra 档、4.5 没有，认到这里就永远发不出 ultra；
  // 且 5.0 的改图是独立 model id，4.5 档案的 modelEnum 会把它发成 seedream/4.5-edit（跑的是上一代模型）。
  // 5.0 lite / pro 现有自己的档案（kieSeedream5.ts），本档案只留 4.x 代的 id。
  identifierPatterns: ["seedream", "seedream/4.5-text-to-image", "seedream/4.5-edit", "bytedance/seedream-v4-edit", "bytedance/seedream-v4-text-to-image", "seedream-4-5", "seedream-v4", "doubao-seedream-4.5"],
  modes: [
    {
      id: "t2i",
      intent: "text",
      vendorTerm: "文生图",
      hint: "纯文字生成图像",
      promptRequired: true,
      modelEnum: "seedream/4.5-text-to-image",
      transportTaskKind: "text_to_image",
      slots: [],
      params: T2I_PARAMS,
      vendorParams: { apimart: APIMART_T2I_PARAMS },
    },
    {
      id: "edit",
      intent: "edit",
      vendorTerm: "改图",
      hint: "给图（最多 14 张）+ 提示词改图，强身份一致性",
      promptRequired: true,
      modelEnum: "seedream/4.5-edit",
      transportTaskKind: "image_edit",
      slots: [{ kind: "image_ref", label: "输入图", min: 1, max: 14, inputKey: "image_urls" }],
      params: EDIT_PARAMS,
      vendorParams: { apimart: APIMART_EDIT_PARAMS },
    },
  ],
};
