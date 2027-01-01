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
export const SEED_AUDIO_GENERATE_MAX_AUDIOS = 6;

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

/** A voice the docs let you name instead of uploading a sample: a listed speaker, or one cloned from a file. */
export const isSeedAudioVoice = (value: unknown): value is string => typeof value === "string" && /^(?:speaker:\/\/|file:\/\/voice-)/.test(value);

/** One chosen voice and no other reference: the only shape whose length can be told from the line itself. */
export function seedAudioSpeaksOneVoice(body: Record<string, unknown>): boolean {
  const voices = Array.isArray(body.audio_urls) ? body.audio_urls : [];
  return body.task_type === "generate" && mediaCount(body.image_urls) === 0 && mediaCount(body.video_urls) === 0
    && voices.length === 1 && isSeedAudioVoice(voices[0]);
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
    {
      key: "preset_voice", label: "音色", type: "text", options: [],
      presets: Object.values(BUILTIN_VOICE_SUCCESSORS).map((voice) => ({ value: voice.presetVoice, label: voice.zh })),
      placeholder: "speaker:// 或 file://voice-…",
    },
    formatParam,
    { key: "speech_rate", label: "语速", type: "number", options: [], min: -50, max: 100, step: 1, defaultValue: 0 },
    { key: "loudness_rate", label: "响度", type: "number", options: [], min: -50, max: 100, step: 1, defaultValue: 0 },
    { key: "pitch_rate", label: "音高", type: "number", options: [], min: -12, max: 12, step: 1, defaultValue: 0 },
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

// ── 指定一个嗓子念一句台词 ──
// 旧的自带配音把提示词整段念出来；Seed Audio 1.5 的提示词是一份说明，台词要放进引号、嗓子用 `@音频1` 指（写法照上面 Generation 页的示例）。
// 创作者只写台词，卡上存的也只有台词；这句说明在发请求那一刻拼（`apimart-seed-audio-voice-line`），面板里照实显示的也是同一个函数。

export type SeedAudioVoice = Readonly<{ presetVoice: string; zh: string; en: string }>;

/**
 * 旧自带配音（gpt-4o-mini-tts）的音色 → Seed Audio 1.5 里最像的一个。第一行是旧卡的默认音色。
 * 这六个也是声音卡「音色」里能直接点的六个；名字只写在这里。
 * 名单：https://www.volcengine.com/docs/6561/1257544（名字、场景、语言；没有语气说明，2026-12-27 核过）。
 *   echo    男·沉稳   → 名字就写着沉稳
 *   fable   英伦·叙事 → 名单标「英式英语、有声阅读」的男声
 *   onyx    男·浑厚   → 解说用的低音男声
 *   nova    女·活力   → 没有写「活力」的女声，开朗是最近的
 *   shimmer 女·轻柔   → 名字就写着温柔
 *   alloy   中性      → 没有像的：名单里没有中性声。它是旧卡的默认音色，留空会让同一部片子里每句换一个嗓子，
 *                       所以固定用火山官方示例里的通用女声。
 */
export const BUILTIN_VOICE_SUCCESSORS: Readonly<Record<string, SeedAudioVoice>> = {
  alloy: { presetVoice: "speaker://zh_female_vv_uranus_bigtts", zh: "Vivi", en: "Vivi" },
  echo: { presetVoice: "speaker://zh_male_gaolengchenwen_uranus_bigtts", zh: "高冷沉稳", en: "Calm male" },
  fable: { presetVoice: "speaker://en_male_knightley_uranus_bigtts", zh: "Knightley", en: "Knightley" },
  onyx: { presetVoice: "speaker://zh_male_cixingjieshuonan_uranus_bigtts", zh: "磁性解说男声", en: "Deep male narrator" },
  nova: { presetVoice: "speaker://zh_female_kailangjiejie_uranus_bigtts", zh: "开朗姐姐", en: "Cheerful female" },
  shimmer: { presetVoice: "speaker://zh_female_wenroushunv_uranus_bigtts", zh: "温柔淑女", en: "Gentle female" },
};

/** 旧自带配音那一行停用后还要用到的两样：卡上叫什么、音色换成谁。下架表那一行直接引这里。 */
export const BUILTIN_VOICE_RETIREMENT = { label: "声音", voiceSuccessors: BUILTIN_VOICE_SUCCESSORS } as const;

/** 旧卡上存的音色换成谁；没存（用的就是旧默认）或认不出，都按表里第一行。 */
export function voiceSuccessorFor(voices: Readonly<Record<string, SeedAudioVoice>>, storedVoice: unknown): SeedAudioVoice {
  const key = typeof storedVoice === "string" ? storedVoice.trim() : "";
  return voices[key] ?? Object.values(voices)[0]!;
}

/** 旧语速是倍数（0.25–4，1 为原速），新的是 -50…100（-50 约半速、100 约两倍速）；超出的贴到边上。 */
function speechRateFromSpeed(storedSpeed: unknown): number {
  const speed = typeof storedSpeed === "number" ? storedSpeed : typeof storedSpeed === "string" ? Number(storedSpeed) : NaN;
  if (!Number.isFinite(speed) || speed <= 0) return 0;
  return Math.round(Math.min(100, Math.max(-50, (speed - 1) * 100)));
}

const CJK = /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/;

/**
 * 发出去的那一句：「用这个嗓子念这句台词」。只给一个嗓子、没有别的参考的请求用（调用方判）。
 * 说明用哪种语言写跟着台词走；空台词不写；台词里自己写了 @ 就是创作者在写说明，原样发。
 * 英文那句照官方示例一字不差（不带音色名字）：带名字的写法被内容审核误拒过。外层用弯引号，台词里的引号不动。
 */
export function spokenLinePrompt(line: string, presetVoice: unknown): string {
  const spoken = line.trim();
  if (!spoken || spoken.includes("@") || !isSeedAudioVoice(presetVoice)) return line;
  const voice = Object.values(BUILTIN_VOICE_SUCCESSORS).find((item) => item.presetVoice === presetVoice);
  return CJK.test(spoken)
    ? `用 @音频1${voice ? `（${voice.zh}）` : ""}的音色朗读：“${spoken}”`
    : `Use the voice in @音频1 to say “${spoken}”`;
}

/** 台词里自己标了时间（官方写法 `[2.7s:5.7s]`）：念多久由它说了算，不按字数猜。 */
const TIMED = /\[\s*\d+(?:\.\d+)?\s*s\s*:/i;
const countOf = (text: string, pattern: RegExp): number => text.match(pattern)?.length ?? 0;

/**
 * 一个嗓子念完这句台词大约几秒（整数）：约价按它算。发送键先折成秒数再问价，真发的那份请求从台词里折，都是这一个函数。
 * 中文（日文、韩文同）和数字四个一秒，别的文字两个半词一秒（特别长的词按六个字母一个词），停顿另加；按语速折完再抬两成——
 * 宁可略高，不低于真扣的。估不了 → null：没有台词、台词里标了时间、或者长到官方的六分钟上限（那就按上限报）。
 */
export function spokenLineSeconds(prompt: string, speechRate: unknown): number | null {
  const line = prompt.trim();
  if (!line || TIMED.test(line)) return null;
  const characters = countOf(line, new RegExp(CJK, "g")) + countOf(line, /\d/g);
  const words = (line.replace(new RegExp(CJK, "g"), " ").match(/[\p{L}\p{M}]+(?:['’][\p{L}]+)*/gu) ?? [])
    .reduce((sum, word) => sum + Math.max(1, word.length / 6), 0);
  const pauses = countOf(line, /[，、；：,;:]/g) * 0.15 + countOf(line, /[。！？!?…\n]|\.(?!\d)/g) * 0.3;
  const rate = Number(speechRate);
  const pace = 1 + (Number.isFinite(rate) ? Math.min(100, Math.max(-50, rate)) : 0) / 100;
  const seconds = Math.ceil(Math.max(2, ((characters / 4 + words / 2.5 + pauses) / pace) * 1.2));
  return seconds < SEED_AUDIO_15_GENERATE_CAP_SEC ? seconds : null;
}

/** 旧配音卡换到 Seed Audio 1.5：音色、语速带过去，旧的两个参数摘掉。台词不动。 */
export function carryVoiceSettings(voices: Readonly<Record<string, SeedAudioVoice>>, meta: Readonly<Record<string, unknown>>): Record<string, unknown> {
  const { voice, speed, ...rest } = meta;
  return { ...rest, preset_voice: voiceSuccessorFor(voices, voice).presetVoice, speech_rate: speechRateFromSpeed(speed) };
}
