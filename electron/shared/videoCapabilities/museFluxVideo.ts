import type { ArchetypeMode, ArchetypeReferenceSlot, ModelArchetype, ModelParameterControl } from "./types";

const opt = (values: string[]): ModelParameterControl["options"] => values.map((value) => ({ value, label: value }));

// Muse Video 2.0 Ext. Keep the published legacy key so existing bindings, task history and the price row stay intact.
const MUSE_PARAMS: ModelParameterControl[] = [
  { key: "aspect_ratio", label: "比例", type: "select", options: [{ value: "auto", label: "自动" }, ...opt(["16:9", "9:16", "1:1", "4:3", "3:4", "3:2", "2:3", "21:9"])], defaultValue: "auto" },
  { key: "duration", label: "时长(秒)", type: "select", options: [
    { value: "auto", label: "自动" },
    ...Array.from({ length: 27 }, (_, index) => ({ value: index + 4, label: String(index + 4) })),
  ], defaultValue: 10 },
  { key: "resolution", label: "清晰度", type: "select", options: opt(["720p", "auto"]), defaultValue: "720p" },
  { key: "generate_audio", label: "生成声音", type: "boolean", options: [], defaultValue: true },
  { key: "negative_prompt", label: "负向提示", type: "text", options: [] },
  { key: "nsfw_check", label: "提交前内容审核", type: "boolean", options: [], defaultValue: false },
];
const MIB = 1024 * 1024;
const MUSE_IMAGES: ArchetypeReferenceSlot = { kind: "image_ref", inputKey: "image_urls", label: "参考图", min: 0, max: 20 };
const MUSE_AUDIOS: ArchetypeReferenceSlot = { kind: "audio_ref", inputKey: "audio_urls", label: "参考音频", min: 0, max: 5 };
const MUSE_VIDEOS: ArchetypeReferenceSlot = { kind: "video_ref", inputKey: "video_urls", label: "参考视频", min: 0, max: 5 };
const MUSE_HEAD: ArchetypeReferenceSlot = { kind: "first_frame", inputKey: "first_frame_image", label: "首帧", min: 1, max: 1 };
const MUSE_TAIL: ArchetypeReferenceSlot = { kind: "last_frame", inputKey: "last_frame_image", label: "尾帧", min: 1, max: 1 };

function museMode(
  id: string, intent: ArchetypeMode["intent"], vendorTerm: string, hint: string, slots: ArchetypeReferenceSlot[],
): ArchetypeMode {
  const fromVideo = id === "v2v" || id === "edit" || id === "extend";
  return {
    id, intent, vendorTerm, hint, slots, params: MUSE_PARAMS, promptRequired: true,
    transportTaskKind: id === "t2v" ? "text_to_video" : "image_to_video",
    ...(id === "auto" || id === "t2v" ? {} : { fixedParams: { generation_type: id } }),
    ...(id === "t2v" ? {} : { maxTotalReferences: 30 }),
    // Only explicit auto accepts a prompt alone. An unrecorded image task still needs a reference.
    ...(id === "reference" ? { minReferences: 1 } : id === "auto" ? { minReferences: 0 } : {}),
    attachmentLimits: {
      maxBytes: 200 * MIB, maxImages: 20,
      files: [
        { slot: MUSE_IMAGES.kind, key: MUSE_IMAGES.inputKey!, maxBytes: 200 * MIB },
        { slot: MUSE_HEAD.kind, key: MUSE_HEAD.inputKey!, maxBytes: 200 * MIB },
        { slot: MUSE_TAIL.kind, key: MUSE_TAIL.inputKey!, maxBytes: 200 * MIB },
        { slot: MUSE_VIDEOS.kind, key: MUSE_VIDEOS.inputKey!, maxBytes: 40 * MIB },
        { slot: MUSE_AUDIOS.kind, key: MUSE_AUDIOS.inputKey!, maxBytes: 32 * MIB },
      ],
      documents: { key: "document_urls", max: id === "t2v" ? 0 : 10, maxBytes: 32 * MIB },
      sourceTask: { key: "extend_from_task_id", alias: "source_task_id", prefix: "task_", slot: "video_ref", enabled: fromVideo || id === "auto" },
    },
  };
}

export const MUSE_VIDEO_EXT_ARCHETYPE: ModelArchetype = {
  id: "muse-video-ext",
  family: "runway-muse",
  label: "Muse Video 2.0",
  kind: "video",
  defaultModeId: "t2v",
  transportTaskKind: "text_to_video",
  identifierPatterns: ["muse-video-ext", "muse-video-2-ext"],
  sources: [{
    url: "https://docs.apimart.ai/en/api-reference/videos/muse-video-ext/generation.md", checkedAt: "2026-12-27", vendorKey: "apimart",
    covers: "POST /v1/videos/generations, muse-video-2-ext or muse-video-ext. Nonempty prompt, optional negative_prompt and nsfw_check (false). " +
      "duration 4–30 or auto (default 10), resolution 720p or auto, aspect_ratio auto or eight ratios including 21:9, generate_audio defaults true. " +
      "30 files / 200 MiB total. Images including first and last 20 × 200 MiB, video 5 × 40 MiB and 120 seconds each, audio 5 × 32 MiB, PDF 10 × 32 MiB. " +
      "For v2v, edit and extend, a completed same-account task can replace the source video. An extension returns only the new clip. " +
      "One MP4. Poll data[0].task_id for data.result.videos[0].url[0] and seconds. Billing not specified.",
  }],
  modes: [
    museMode("t2v", "text", "文生视频", "按提示词生成视频，可选自动时长", []),
    // Unrecorded legacy image requests omit generation_type and retain the provider's automatic selection.
    museMode("auto", "character", "自动", "根据输入素材选择生成方式", [
      MUSE_IMAGES, MUSE_VIDEOS, MUSE_AUDIOS, { ...MUSE_HEAD, min: 0 }, { ...MUSE_TAIL, min: 0, requiresAnyOf: ["first_frame"] },
    ]),
    museMode("i2v", "single", "图生视频", "使用 1–20 张图片，可加参考音频", [{ ...MUSE_IMAGES, min: 1 }, MUSE_AUDIOS]),
    museMode("frame", "single", "首帧", "用一张图片作为开场", [MUSE_HEAD, MUSE_AUDIOS]),
    museMode("first_last", "firstlast", "首尾帧", "首帧和尾帧各一张，可另加 18 张参考图", [MUSE_HEAD, MUSE_TAIL, { ...MUSE_IMAGES, max: 18 }, MUSE_AUDIOS]),
    museMode("frames", "single", "首帧 / 首尾帧", "一张图作首帧，多张图的前两张作首尾帧", [{ ...MUSE_IMAGES, min: 1, framesByPosition: true }, MUSE_AUDIOS]),
    museMode("reference", "character", "全能参考", "至少一份参考，可只用音频", [MUSE_IMAGES, MUSE_VIDEOS, MUSE_AUDIOS]),
    ...([
      ["v2v", "视频转视频", "用原视频生成新视频"],
      ["edit", "视频编辑", "用提示词说明要改动的内容"],
      ["extend", "视频续写", "时长只算新增片段，结果不含原视频"],
    ] as const).map(([id, label, hint]) => museMode(id, "edit", label, hint, [
      { ...MUSE_VIDEOS, label: "源视频", min: 1, sourceTaskIdParam: "museSourceTaskId" }, MUSE_IMAGES, MUSE_AUDIOS,
    ])),
  ],
};

// ── FLUX 3 Video ───────────────────────────────────────────────────────────────
// duration 5–20 整数（默认 5；官方不支持 "auto"）；resolution hd(默认，也收 720p)|fhd(也收 1080p)；
// aspect_ratio 21:9|2:1|16:9|4:3|1:1|3:4|9:16|auto(默认)；audio 布尔(默认 true；关掉也不打折)。
// 图生 image_urls 1–10 张关键帧（顺序有首 / 尾 / 关键帧语义）。
// 续拍只消费一段 MP4。统一发 video_urls，video_url 是同一输入的单值别名。
// 官方 mode 优先于参考推断，随实际方式写入；不再给节点加一份能与所选方式冲突的下拉。
const FLUX_PARAMS: ModelParameterControl[] = [
  { key: "aspect_ratio", label: "比例", type: "select", options: opt(["auto", "21:9", "2:1", "16:9", "4:3", "1:1", "3:4", "9:16"]), defaultValue: "auto" },
  { key: "resolution", label: "清晰度", type: "select", options: opt(["hd", "fhd"]), defaultValue: "hd" },
  { key: "duration", label: "时长(秒)", type: "number", options: [], min: 5, max: 20, step: 1, defaultValue: 5 },
  { key: "audio", label: "生成声音", type: "boolean", options: [], defaultValue: true },
  { key: "safety_tolerance", label: "安全容忍度", type: "select", defaultValue: 2,
    options: [0, 1, 2, 3, 4].map((value) => ({ value, label: String(value) })) },
  { key: "nsfw_check", label: "提交前内容审核", type: "boolean", options: [], defaultValue: false },
];

export const FLUX_3_VIDEO_ARCHETYPE: ModelArchetype = {
  id: "flux-3-video",
  family: "flux",
  label: "FLUX 3 Video",
  kind: "video",
  defaultModeId: "t2v",
  transportTaskKind: "text_to_video",
  identifierPatterns: ["flux-3-video"],
  sampleMode: { draftResolution: "hd", finalResolutions: ["fhd", "hd"] },
  sources: [{
    url: "https://docs.apimart.ai/en/api-reference/videos/flux-3-video/generation.md", checkedAt: "2026-12-27", vendorKey: "apimart",
    covers:
      "POST /v1/videos/generations，model flux-3-video；mode t2v/i2v/v2v；prompt 必填，转正片除外。" +
      "duration 整数 5–20 默认 5；resolution hd(默认)|fhd；aspect_ratio 21:9|2:1|16:9|4:3|1:1|3:4|9:16|auto(默认)；audio 默认 true，静音不降价。" +
      "image_urls 1–10 张有序关键帧，首尾之间等距；video_urls 仅首个 MP4（别名 video_url），续拍单价不同，按请求秒数预扣，按实际秒数结算。" +
      "safety_tolerance 整数 0–4 默认 2；nsfw_check 默认 false。draft:true 仅 hd；draft_from_task_id 用本人成功样片，仅可改清晰度，禁传 prompt，按正片全价另计。" +
      "响应 data[0].task_id；异步结果 result.videos[0].url，最终费用 cost。",
  }],
  modes: [
    {
      id: "t2v", intent: "text", vendorTerm: "文生视频", hint: "纯文字生成 5–20 秒视频", promptRequired: true,
      transportTaskKind: "text_to_video", fixedParams: { mode: "t2v" }, slots: [], params: FLUX_PARAMS,
    },
    {
      id: "i2v", intent: "single", vendorTerm: "图生视频", hint: "1–10 张关键帧图，按顺序", promptRequired: true,
      transportTaskKind: "image_to_video", fixedParams: { mode: "i2v" },
      slots: [{ kind: "image_ref", label: "关键帧", min: 1, max: 10, inputKey: "image_urls" }],
      params: FLUX_PARAMS,
    },
    {
      id: "v2v", intent: "edit", vendorTerm: "视频续写", hint: "接着一段 MP4 续拍 5–20 秒，按续拍单价计算", promptRequired: true,
      transportTaskKind: "image_to_video", fixedParams: { mode: "v2v" },
      slots: [{ kind: "video_ref", label: "源视频", min: 1, max: 1, asArray: true, inputKey: "video_urls" }],
      params: FLUX_PARAMS,
    },
  ],
};
