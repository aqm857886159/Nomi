import type { ModelParameterControl } from "../videoCapabilities/types";

/**
 * APIMart Seed Audio 1.5 wire facts. Checked 2026-12-14.
 * Generation: https://docs.apimart.ai/en/api-reference/audios/seed-audio-1-5/generation
 * Voices: https://docs.apimart.ai/en/api-reference/audios/seed-audio-1-5/voices
 * Public rates: https://api.apimart.ai/api/pricing/model?model=seed-audio-1.5
 * The six-minute generation cap is on the product page, not in the API reference:
 * https://apimart.ai/zh/model/seed-audio-1-5
 * Both pages say the maximum task charge is reserved at submission and settled by the actual audio duration (checked 2026-12-27).
 *
 * `sample_rate` is named by the API page and has no published enum here, so no control sends one.
 * Glossary rows are capped at the published 20 pairs. Per-pair length is not on that page.
 */

export const SEED_AUDIO_15_MODEL = "seed-audio-1.5";
export const SEED_AUDIO_15_GENERATE_CAP_SEC = 360;

export const SEED_AUDIO_OUTPUT_FORMATS = ["mp3", "wav", "pcm", "ogg_opus"] as const;
const SEED_AUDIO_ENHANCEMENT_LEVELS = ["low", "medium", "high"] as const;
export const SEED_AUDIO_ENHANCEMENTS = ["off", ...SEED_AUDIO_ENHANCEMENT_LEVELS] as const;
export const SEED_AUDIO_DUBBING_LANGUAGES = [
  "zh", "en", "ja", "ko", "th", "vi", "id", "ms", "fil", "hi", "ar", "tr", "ru", "de", "fr", "it",
  "es-ES", "es-MX", "pt-BR", "pt-PT", "nl", "pl", "sv", "no", "da", "fi", "cs", "hu", "ro", "el",
] as const;

const LANGUAGE_LABEL: Record<(typeof SEED_AUDIO_DUBBING_LANGUAGES)[number], string> = {
  zh: "中文", en: "英语", ja: "日语", ko: "韩语", th: "泰语", vi: "越南语", id: "印尼语", ms: "马来语",
  fil: "菲律宾语", hi: "印地语", ar: "阿拉伯语", tr: "土耳其语", ru: "俄语", de: "德语", fr: "法语",
  it: "意大利语", "es-ES": "西班牙语（西班牙）", "es-MX": "西班牙语（墨西哥）",
  "pt-BR": "葡萄牙语（巴西）", "pt-PT": "葡萄牙语（葡萄牙）", nl: "荷兰语", pl: "波兰语", sv: "瑞典语",
  no: "挪威语", da: "丹麦语", fi: "芬兰语", cs: "捷克语", hu: "匈牙利语", ro: "罗马尼亚语", el: "希腊语",
};

const ENHANCEMENT_LABEL: Record<(typeof SEED_AUDIO_ENHANCEMENTS)[number], string> = {
  off: "关闭", low: "低", medium: "中", high: "高",
};

const opts = (values: readonly string[]) => values.map((value) => ({ value, label: value }));

export type SeedAudioBillingTier = "text" | "reference" | "reference-video" | "separate" | "dubbing";

function mediaCount(value: unknown): number {
  if (!Array.isArray(value)) return 0;
  return value.filter((item) => typeof item === "string" ? item.trim() !== "" : item != null).length;
}

/** Public price-index keys. A generate image shares `reference`; the index has no image key. */
export function seedAudioBillingTier(body: Record<string, unknown>): SeedAudioBillingTier | null {
  const task = body.task_type;
  if (task === "separate") return "separate";
  if (task === "dubbing") return "dubbing";
  if (task !== "generate") return null;
  if (mediaCount(body.video_urls) > 0) return "reference-video";
  if (mediaCount(body.audio_urls) > 0 || mediaCount(body.image_urls) > 0) return "reference";
  return "text";
}

/** Separation and dubbing do not publish a duration cap, so they are not reserved. */
export function seedAudioReserveSeconds(tier: SeedAudioBillingTier | null): number | null {
  return tier === "text" || tier === "reference" || tier === "reference-video" ? SEED_AUDIO_15_GENERATE_CAP_SEC : null;
}

/** One chosen voice and no other reference: the only shape whose length can be told from the line itself. */
export function seedAudioSpeaksOneVoice(body: Record<string, unknown>): boolean {
  const voices = Array.isArray(body.audio_urls) ? body.audio_urls : [];
  return body.task_type === "generate" && mediaCount(body.image_urls) === 0 && mediaCount(body.video_urls) === 0
    && voices.length === 1 && typeof voices[0] === "string" && /^(?:speaker:\/\/|file:\/\/voice-)/.test(voices[0]);
}

const formatParam: ModelParameterControl = {
  key: "output_format",
  label: "输出格式",
  type: "select",
  options: opts(SEED_AUDIO_OUTPUT_FORMATS),
  defaultValue: "mp3",
};

const watermarkParam: ModelParameterControl = {
  key: "watermark",
  label: "水印",
  type: "boolean",
  options: [{ value: false, label: "关闭" }, { value: true, label: "开启" }],
  defaultValue: false,
};

function includeFlag(key: string, label: string, slotEmpty?: "video_ref"): ModelParameterControl {
  return {
    key,
    label,
    type: "boolean",
    options: [{ value: false, label: "关闭" }, { value: true, label: "开启" }],
    defaultValue: false,
    ...(slotEmpty ? { optionConstraints: [{ when: { slotEmpty }, values: [false] }] } : {}),
  };
}

export function seedAudioGenerateParams(): ModelParameterControl[] {
  return [
    { key: "preset_voice", label: "预设音色", type: "text", options: [], placeholder: "speaker:// 或 file://voice-…" },
    formatParam,
    { key: "speech_rate", label: "语速变化", type: "number", options: [], min: -50, max: 100, step: 1, defaultValue: 0 },
    { key: "loudness_rate", label: "响度变化", type: "number", options: [], min: -50, max: 100, step: 1, defaultValue: 0 },
    { key: "pitch_rate", label: "音高变化", type: "number", options: [], min: -12, max: 12, step: 1, defaultValue: 0 },
    includeFlag("include_video", "返回成片视频", "video_ref"),
    includeFlag("include_srt", "返回字幕 SRT"),
    includeFlag("include_jsonl", "返回字幕 JSONL"),
    watermarkParam,
  ];
}

export function seedAudioSeparateParams(): ModelParameterControl[] {
  return [formatParam, watermarkParam];
}

export function seedAudioDubbingParams(): ModelParameterControl[] {
  return [
    formatParam,
    {
      key: "target_language",
      label: "目标语言",
      type: "select",
      options: SEED_AUDIO_DUBBING_LANGUAGES.map((code) => ({ value: code, label: LANGUAGE_LABEL[code] })),
      defaultValue: "zh",
    },
    {
      key: "dialogue_enhancement",
      label: "对白增强",
      type: "select",
      options: SEED_AUDIO_ENHANCEMENTS.map((value) => ({ value, label: ENHANCEMENT_LABEL[value] })),
      defaultValue: "off",
    },
    { key: "glossary", label: "术语表", type: "text", options: [], placeholder: "每行一条，源=译" },
    { key: "custom_subtitle", label: "自定义字幕地址", type: "text", options: [], placeholder: "SRT 地址" },
    includeFlag("include_video", "返回成片视频"),
    includeFlag("include_srt", "返回字幕 SRT"),
    includeFlag("include_jsonl", "返回字幕 JSONL"),
    includeFlag("include_source_srt", "返回源字幕 SRT"),
    includeFlag("include_source_jsonl", "返回源字幕 JSONL"),
    watermarkParam,
  ];
}
