import type { ModelParameterControl } from "./types";
import type { ModelArchetype } from "./types";

// Grok Imagine Video 1.5 官方通道（APIMart 官方页 docs.apimart.ai/en/api-reference/videos/grok-imagine/official.md，2026-12-30 复核）。
// model `grok-imagine-video-1.5`，与 `grok-imagine-1.5-video-ext`（grok-imagine-1.5-video 档案）是不同的 model id，两者都可选。
// 官方通道：duration 1–15 整数(默认 8)，resolution 480p(默认)|720p|1080p，比例 7 档；image_urls 全部必须是公网 HTTPS URL。
// 官方明确未设参考图张数上限（does not define a fixed reference-image count limit），不人为写死 max: 1（R5.1）；
// 图生模式不发比例（官方只说比例是「generation 字段」，没说跟随图片，保守不发）。
// video 编辑：官方只支持基础款 grok-imagine-video，1.5 不支持，标文档不支持。nsfw_check 当前未暴露，不是完成标准（R5.1）。

const opt = (values: string[]): ModelParameterControl["options"] => values.map((value) => ({ value, label: value }));

const RESOLUTION: ModelParameterControl = { key: "resolution", label: "清晰度", type: "select", options: opt(["480p", "720p", "1080p"]), defaultValue: "480p" };
const DURATION: ModelParameterControl = { key: "duration", label: "时长(秒)", type: "number", options: [], min: 1, max: 15, defaultValue: 8 };
const ASPECT: ModelParameterControl = { key: "aspect_ratio", label: "比例", type: "select", options: [{ value: "auto", label: "自动" }, ...opt(["16:9", "9:16", "1:1", "4:3", "3:4", "3:2", "2:3"])], defaultValue: "auto" };

export const GROK_IMAGINE_VIDEO_15_OFFICIAL_ARCHETYPE: ModelArchetype = {
  id: "grok-imagine-video-1.5-official",
  family: "grok-imagine",
  label: "Grok Imagine Video 1.5 官方",
  kind: "video",
  defaultModeId: "t2v",
  transportTaskKind: "text_to_video",
  identifierPatterns: ["grok-imagine-video-1.5"],
  sources: [{
    url: "https://docs.apimart.ai/en/api-reference/videos/grok-imagine/official.md", checkedAt: "2026-12-30", vendorKey: "apimart",
    covers:
      "POST /v1/videos/generations，model `grok-imagine-video-1.5`；duration 1–15 整数(默认 8)；resolution 480p(默认)|720p|1080p；" +
      "aspect_ratio 1:1|16:9|9:16|4:3|3:4|3:2|2:3（不发则由模型定）；image_urls 公网 HTTPS URL 数组（官方不设固定张数上限，空数组不发）；" +
      "视频编辑只支持基础款 grok-imagine-video，不在本档案。",
  }],
  modes: [
    { id: "t2v", intent: "text", vendorTerm: "文生视频", hint: "纯文字生成 1–15 秒视频", promptRequired: true, transportTaskKind: "text_to_video", slots: [], params: [ASPECT, RESOLUTION, DURATION] },
    {
      id: "i2v", intent: "single", vendorTerm: "图生视频", hint: "公网参考图驱动视频", promptRequired: true,
      transportTaskKind: "image_to_video",
      slots: [{ kind: "image_ref", label: "参考图", min: 1, inputKey: "image_urls" }],
      params: [RESOLUTION, DURATION],
    },
  ],
};
