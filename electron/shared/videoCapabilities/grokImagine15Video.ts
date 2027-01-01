import type { ModelParameterControl } from "./types";
import type { ModelArchetype } from "./types";

// Grok Imagine 1.5（APIMart / Runway）视频档案。支持文生视频 / 图生视频；
// APIMart image_urls 支持 1–14 张参考图。Runway 的图生端点只用一张首帧；
// 比例会自动跟随参考图，因此图生模式不展示也不发送 size。

const opt = (values: string[]): ModelParameterControl["options"] => values.map((value) => ({ value, label: value }));

const COMMON_PARAMS: ModelParameterControl[] = [
  { key: "quality", label: "清晰度", type: "select", options: opt(["480p", "720p"]), defaultValue: "480p" },
  { key: "duration", label: "时长(秒)", type: "number", options: [], min: 6, max: 30, defaultValue: 6 },
];

const T2V_PARAMS: ModelParameterControl[] = [
  { key: "size", label: "比例", type: "select", options: opt(["16:9", "9:16", "1:1", "3:2", "2:3"]), defaultValue: "16:9" },
  ...COMMON_PARAMS,
];

// Runway 文生和图生都收 1–15 秒。沿用原默认时长与已开放的两档清晰度。
const RUNWAY_PARAMS: ModelParameterControl[] = [
  { key: "resolution", label: "清晰度", type: "select", options: opt(["480p", "720p"]), defaultValue: "480p" },
  { key: "duration", label: "时长(秒)", type: "number", options: [], min: 1, max: 15, defaultValue: 6 },
];

export const GROK_IMAGINE_1_5_VIDEO_ARCHETYPE: ModelArchetype = {
  // Runway 的 grok_imagine_1_5 行原挂平台档案 runway-video（已删）；存量节点靠 legacyIds 迁到这里。
  legacyIds: ["runway-video"],
  id: "grok-imagine-1.5-video",
  family: "grok-imagine",
  label: "Grok Imagine 1.5",
  kind: "video",
  defaultModeId: "t2v",
  transportTaskKind: "text_to_video",
  identifierPatterns: [
    "grok-imagine-1.5-video-apimart",
    "grok-imagine-1.5-video-ext",
    "grok-imagine-1.5-video",
    "grok-imagine-1.5",
    // Runway 判别串。
    "grok_imagine_1_5",
  ],
  sources: [{
    url: "https://docs.apimart.ai/en/api-reference/videos/grok-imagine/generation.md",
    checkedAt: "2026-12-30",
    vendorKey: "apimart",
    covers: "POST /v1/videos/generations，image_urls 支持 1~14 张公网参考图（Maximum 14 images），经 vendorMax.apimart=14 按官方上限放行。",
  }, {
    url: "https://docs.dev.runwayml.com/changelog/",
    checkedAt: "2027-01-01",
    vendorKey: "runway",
    covers: "2026-08-07 Grok Imagine Video 1.5，时长 1–15 秒。image_to_video 的 promptImage 仅收一张首帧，多图 references 属于 text_to_video。",
  }],
  modes: [
    {
      id: "t2v",
      intent: "text",
      vendorTerm: "文生视频",
      hint: "纯文字生成 6–30 秒视频",
      vendorHints: { runway: "纯文字生成 1–15 秒视频" },
      promptRequired: true,
      transportTaskKind: "text_to_video",
      slots: [],
      vendorMode: { runway: { validateParameters: true } },
      params: T2V_PARAMS,
      vendorParams: { runway: RUNWAY_PARAMS },
    },
    {
      id: "i2v",
      intent: "single",
      vendorTerm: "图生视频",
      hint: "参考图驱动视频；比例自动跟随图片",
      vendorHints: { runway: "用一张图片作首帧，视频比例跟随首帧" },
      promptRequired: true,
      transportTaskKind: "image_to_video",
      slots: [{ kind: "image_ref", label: "参考图", min: 1, max: 7, vendorMax: { apimart: 14 }, inputKey: "image_urls" }],
      vendorMode: {
        runway: {
          slots: [{ kind: "image_ref", label: "首帧", min: 1, max: 1, inputKey: "image_url", asArray: false }],
          maxTotalReferences: 1, validateParameters: true,
        },
      },
      params: COMMON_PARAMS,
      vendorParams: { runway: RUNWAY_PARAMS },
    },
  ],
};
