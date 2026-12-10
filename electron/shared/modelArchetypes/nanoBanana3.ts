import type { ModelParameterControl } from "../videoCapabilities/types";
import type { ModelArchetype } from "./types";

// Nano Banana 3（APIMart 官方页 docs.apimart.ai/en/api-reference/images/gemini-nano-banana-3/generation.md，2026-12-10 核）。
// 两个并列 model id，出图质量同一代，请求字段和计费不同：
//   gemini-nano-banana-3      官方通道。比例字段 size；按 token 结算（预扣按分辨率档，完成后多退少补）。
//   gemini-nano-banana-3-ext  Ext。比例字段是 aspect_ratio，不是 size；按分辨率档逐张计费，n 不发（文档：Omit n, quality, and async）。
// 一个生成节点一次出一张（全站语义），所以 n 不声明；8K 官方要求 n=1，与此一致。
// 参考图上限两边都是 14。官方通道单张 ≤20MB、合计 ≤64MB；Ext 改图单张 ≤10MB。档案只锁张数，字节上限写在 sources.covers。
// 不声明（跟 Nano Banana 2.1 一样只露出比例 + 清晰度）：task/generation_type 的超分与 SVG、mask、layer_decomposition、
// google_search / google_image_search / image_search、thinking_level、background、media_resolution、output_format、nsfw_check。
// 透明底走默认 background=auto，在提示词里要求即可（官方：auto lets the model choose, and you can request transparency in the prompt）。

const opt = (values: string[]): ModelParameterControl["options"] => values.map((value) => ({ value, label: value }));

const RATIOS = ["auto", "1:1", "2:3", "3:2", "3:4", "4:3", "4:5", "5:4", "9:16", "16:9", "21:9", "1:4", "4:1", "1:8", "8:1"];
const RESOLUTIONS = ["1K", "2K", "4K", "8K"];

const SOURCE_URL = "https://docs.apimart.ai/en/api-reference/images/gemini-nano-banana-3/generation.md";

function params(aspectKey: "size" | "aspect_ratio"): ModelParameterControl[] {
  return [
    { key: aspectKey, label: "比例", type: "select", options: opt(RATIOS), defaultValue: "auto" },
    { key: "resolution", label: "清晰度", type: "select", options: opt(RESOLUTIONS), defaultValue: "1K" },
  ];
}

function covers(modelId: string, aspectKey: "size" | "aspect_ratio", billing: string, imageLimit: string): string {
  return (
    `POST /v1/images/generations（扁平 body，文生图与改图同一个 model id，给 image_urls 即进改图）；model \`${modelId}\`；` +
    `${aspectKey} 14 档比例 + auto(默认，1:1|1:4|1:8|2:3|3:2|3:4|4:1|4:3|4:5|5:4|8:1|9:16|16:9|21:9)；` +
    `resolution 1K(默认)|2K|4K|8K（大小写都收；0.5K 会 400；8K 时 n 只能是 1，本档案本来就不发 n）；${billing}；` +
    `${imageLimit}；` +
    "不声明：n / task / generation_type / mask_url / layer_decomposition / google_search / google_image_search / image_search / thinking_level / background / media_resolution / output_format / nsfw_check；" +
    "响应 data[0].task_id 异步轮询。"
  );
}

function nanoBanana3(modelId: string, label: string, aspectKey: "size" | "aspect_ratio", billing: string, imageLimit: string): ModelArchetype {
  const controls = params(aspectKey);
  return {
    id: modelId, family: "nano-banana", label, kind: "image",
    defaultModeId: "t2i", transportTaskKind: "text_to_image",
    identifierPatterns: [modelId],
    sources: [{ url: SOURCE_URL, checkedAt: "2026-12-10", vendorKey: "apimart", covers: covers(modelId, aspectKey, billing, imageLimit) }],
    modes: [
      { id: "t2i", intent: "text", vendorTerm: "文生图", hint: "纯文字生成图像", promptRequired: true, transportTaskKind: "text_to_image", slots: [], params: controls },
      {
        id: "i2i", intent: "edit", vendorTerm: "改图", hint: "给图（最多 14 张）+ 提示词改图", promptRequired: true,
        transportTaskKind: "image_edit",
        slots: [{ kind: "image_ref", label: "输入图", min: 1, max: 14, inputKey: "image_urls" }],
        params: controls,
      },
    ],
  };
}

/** Nano Banana 3 —— 官方通道，比例字段 size，按 token 结算。 */
export const NANO_BANANA_3_ARCHETYPE = nanoBanana3(
  "gemini-nano-banana-3",
  "Nano Banana 3",
  "size",
  "按实际 token 计费（预扣按分辨率档，完成后按 token 多退少补）",
  "image_urls 最多 14 张，单张 ≤20MB、合计 ≤64MB",
);
/** Nano Banana 3 Ext —— 比例字段 aspect_ratio，按分辨率档逐张计费。 */
export const NANO_BANANA_3_EXT_ARCHETYPE = nanoBanana3(
  "gemini-nano-banana-3-ext",
  "Nano Banana 3 Ext",
  "aspect_ratio",
  "按分辨率档逐张计费（1K/2K/4K/8K 四档单价）；文档要求不发 n / quality / async",
  "image_urls 1–14 张，改图单张 ≤10MB（超分另有像素门槛，本档案不声明超分）",
);
