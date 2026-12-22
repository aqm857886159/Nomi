import type { ModelArchetype, ModelParameterControl } from "./types";

// FLUX 3.1 Video · APIMart（docs.apimart.ai/cn/api-reference/videos/flux-3.1-video/generation.md，2026-12-22 取；
// 能力表 docs/models/capabilities/flux-3-1-video.md）。文生 / 首帧 / 参考素材与视频编辑三种用法；首帧与参考素材二选一；
// 参考素材只写了三类合计 1–8 个，分项上限文档没写；声音固定带，没有开关。文档要求省略 last_frame_image / draft / draft_task_id。

const opt = (values: string[]): ModelParameterControl["options"] => values.map((value) => ({ value, label: value }));

const PARAMS: ModelParameterControl[] = [
  { key: "mode", label: "画质模式", type: "select", options: [{ value: "quality", label: "精细" }, { value: "fast", label: "快速" }], defaultValue: "quality" },
  { key: "resolution", label: "清晰度", type: "select", options: opt(["hd", "fhd", "qhd", "uhd"]), defaultValue: "hd" },
  { key: "duration", label: "时长(秒)", type: "number", options: [], min: 5, max: 20, defaultValue: 5 },
  { key: "aspect_ratio", label: "比例", type: "select", options: opt(["auto", "21:9", "2:1", "16:9", "4:3", "1:1", "3:4", "9:16", "9:21"]), defaultValue: "auto" },
  { key: "safety_tolerance", label: "安全容忍度", type: "select", options: [0, 1, 2, 3, 4].map((value) => ({ value, label: String(value) })), defaultValue: 2 },
  { key: "nsfw_check", label: "提交前内容审核", type: "boolean", options: [], defaultValue: false },
];

export const FLUX_31_VIDEO_ARCHETYPE: ModelArchetype = {
  id: "flux-3.1-video",
  family: "flux",
  label: "FLUX 3.1 Video",
  kind: "video",
  defaultModeId: "t2v",
  transportTaskKind: "text_to_video",
  identifierPatterns: ["flux-3.1-video"],
  fixedOutputByVendor: { apimart: { audioTrack: true } },
  sources: [
    {
      url: "https://docs.apimart.ai/cn/api-reference/videos/flux-3.1-video/generation.md", checkedAt: "2026-12-22", vendorKey: "apimart",
      covers:
        "POST /v1/videos/generations，model `flux-3.1-video`；mode quality(默认)|fast；resolution hd(默认)|fhd|qhd|uhd；duration 5–20 整数(默认 5)；" +
        "aspect_ratio auto(默认)|21:9|2:1|16:9|4:3|1:1|3:4|9:16|9:21；first_frame_image 与参考素材二选一；image_urls + video_urls + audio_urls 合计 1–8" +
        "（图 ≤20MB、视频 ≤50MB、音频 ≤20MB，视频与音频只用前 20 秒）；safety_tolerance 0–4(默认 2)；nsfw_check 默认 false；省略 last_frame_image / draft / draft_task_id。",
    },
    { url: "https://apimart.ai/zh/model/flux-3.1-video", checkedAt: "2026-12-22", vendorKey: "apimart", covers: "按 mode × 清晰度的每秒价 × 时长；文生与首帧同价，带任意参考素材走 REF 档。" },
  ],
  modes: [
    { id: "t2v", intent: "text", vendorTerm: "文生视频", hint: "纯文字生成 5–20 秒视频，带声音", promptRequired: true, transportTaskKind: "text_to_video", slots: [], params: PARAMS },
    {
      id: "first", intent: "single", vendorTerm: "首帧", hint: "单张首帧图驱动生成", promptRequired: true, transportTaskKind: "image_to_video",
      slots: [{ kind: "first_frame", label: "首帧", min: 1, max: 1, inputKey: "first_frame_image" }],
      params: PARAMS,
    },
    {
      id: "ref", intent: "character", vendorTerm: "参考 / 编辑", hint: "图、视频、音频合计最多 8 个；要改一段视频就放进参考视频并在提示词里说怎么改", promptRequired: true,
      transportTaskKind: "image_to_video",
      maxTotalReferences: 8,
      slots: [
        { kind: "image_ref", label: "参考图", min: 0, max: 8, characterIndexed: true, inputKey: "image_urls" },
        { kind: "video_ref", label: "参考视频", min: 0, max: 8, inputKey: "video_urls" },
        { kind: "audio_ref", label: "参考音频", min: 0, max: 8, inputKey: "audio_urls" },
      ],
      params: PARAMS,
    },
  ],
};
