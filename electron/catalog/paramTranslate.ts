// 参数翻译层（铁律：模型身份决定参数，与接入渠道无关）。
//
// 背景见 docs/plan/2026-06-24-model-param-consistency-invariant.md。档案声明**中性 canonical
// 参数**（面向用户，全站一致，如图像「比例 aspect_ratio + 清晰度 resolution(1K/2K/4K)」）；
// 各供应商线缆字段名不同（apimart 叫 size、OpenAI 兼容站要像素 3840x2160）是纯实现细节。
// 这层把 canonical 翻译成某 codec 的 wire 字段——**改名 / 值转换 / 显式丢弃**三种。
//
// 硬约束：codec 的 HttpOperation 会被 seed 进 model-catalog.json（持久化），故 ParamMap **必须
// 可序列化**——规则是纯数据，值转换用字符串 id 引用下方 PARAM_TRANSFORMS code 注册表，绝不放函数。
//
// 不变量（paramConsistency.test.ts）靠 consumedCanonicalKeys + bodyReferencedParamKeys 机器校验
// 「档案每个 canonical 参数都被 codec 覆盖或显式 drop」，把从前全人肉的对齐变成 CI 看门狗。
import { desktopT } from "../desktopStrings";
import {
  SEED_AUDIO_DUBBING_LANGUAGES,
  SEED_AUDIO_ENHANCEMENTS,
  SEED_AUDIO_OUTPUT_FORMATS,
} from "../shared/audioCapabilities/seedAudio15WireFacts";
import { isJsonRecord, type JsonRecord } from "../jsonUtils";
import { tagNomiError } from "../shared/nomiErrorCodes";
import { builtinVendorKeyOfKey } from "../shared/builtinVendorIdentity";
import { SEEDREAM_55_4K_SIZES, SEEDREAM_55_MODEL, SEEDREAM_55_TIERS } from "../shared/imageCapabilities/seedream55WireFacts";
import { admitNumber } from "../shared/videoCapabilities/paramValue";

/** 一条翻译规则：产出一个 wire 字段。三种形态（可序列化）。 */
export type ParamMapRule =
  | { wire: string; from: string } // 改名：wire <- canonical[from]
  | { wire: string; fromMany: string[]; transform: string } // 值转换：wire <- T(canonical[fromMany...])
  | { wire: string; const: string }; // 常量：wire <- 固定值

/** 一个 codec op 的参数翻译表。`drops` = 该站显式不支持的 canonical 键（静默丢弃，不报错、不算错位）。 */
export type ParamMap = {
  drops?: string[];
  rules: ParamMapRule[];
};

// ── 命名值转换注册表（code 侧；op 用字符串 id 引用，保持 op 可序列化）──────────────

function roundTo16(n: number): number {
  return Math.max(16, Math.round(n / 16) * 16);
}

// OpenAI gpt-image-2 像素约束（web + 官方核实 2026-06）：长边 ≤ 3840、两边为 16 倍数、
// 长短比 ≤ 3:1、像素总数 655360 ~ 8294400。1:1 不能真 4K（会超像素预算 → 自动降）。
const OPENAI_MAX_PIXELS = 8294400;
const OPENAI_MIN_PIXELS = 655360;
const OPENAI_MAX_LONG_SHORT_RATIO = 3;
const TIER_LONG_EDGE: Record<string, number> = { "1k": 1024, "2k": 2048, "4k": 3840 };

// 存量视频映射也用同名转换，但不受图片尺寸域限制。
function usesImageSizeLimits(taskKind?: string): boolean {
  return taskKind === undefined || taskKind === "text_to_image" || taskKind === "image_edit";
}

function openAiSizeRatio(value: string | undefined) {
  const ratio = (value || "").trim().toLowerCase();
  if (!ratio || ratio === "auto") return undefined;
  const m = ratio.match(/^(\d+)\s*[:x]\s*(\d+)$/);
  if (!m) return undefined;
  const a = Number(m[1]);
  const b = Number(m[2]);
  if (!a || !b) return undefined;
  const ratioMinOverMax = Math.min(a, b) / Math.max(a, b);
  // `!(x >= 1/3)` 连 NaN（两边都大到溢出成 Infinity）也算超界：能解析成比例、却换算不出支持的尺寸，同样不能悄悄省略。
  return { ratio, a, b, ratioMinOverMax, outside: !(ratioMinOverMax >= 1 / OPENAI_MAX_LONG_SHORT_RATIO) };
}

/**
 * 中性 (比例, 清晰度档位) → OpenAI 兼容像素 size。比例 auto/空 → undefined（省略 size，由站默认）。
 * 按档位取长边；量化后同时约束像素面积上下限与 3:1 比例（1K 宽图需要稍微放大）。
 *
 * 生图任务里用户**明确选了**、却超过 3:1 的比例不能省略 size：省略后服务商按默认尺寸出图，选的画幅被悄悄换成别的。
 * 这里在构造请求时就抛带机器码 aspect-ratio-unsupported 的错（JSON / multipart / 进程路由 / 音频四个入口都汇到
 * profileHttpRequest.templateContext → applyParamMap，所以没有哪条路在发出之前漏过它），渲染层按码给「没发出去、换个比例」的中英词条。
 */
export function ratioResToOpenAiSize(values: Array<string | undefined>, taskKind?: string): string | undefined {
  const shape = openAiSizeRatio(values[0]);
  if (!shape) return undefined;
  const { ratio, a, b, ratioMinOverMax } = shape;
  const res = (values[1] || "").trim().toLowerCase();
  const imageTask = usesImageSizeLimits(taskKind);
  if (imageTask && shape.outside) {
    const shown = ratio.length > 40 ? `${ratio.slice(0, 39)}…` : ratio;
    throw new Error(tagNomiError("aspect-ratio-unsupported", desktopT("imageSize.aspectRatioUnsupported", { ratio: shown })));
  }
  if (!Number.isFinite(ratioMinOverMax)) return undefined;
  // Rounding the short edge down must not turn a legal 3:1 selection into >3:1.
  const shortEdgeFor = (edge: number) => imageTask
    ? Math.max(roundTo16(edge * ratioMinOverMax), Math.ceil(edge / 48) * 16)
    : roundTo16(edge * ratioMinOverMax);
  let longEdge = TIER_LONG_EDGE[res] ?? TIER_LONG_EDGE["1k"];
  let shortEdge = imageTask ? shortEdgeFor(longEdge) : roundTo16(Math.round(longEdge * ratioMinOverMax));
  while (imageTask && longEdge * shortEdge < OPENAI_MIN_PIXELS) {
    longEdge += 16;
    shortEdge = shortEdgeFor(longEdge);
  }
  // 像素预算夹取：超了就等比缩长边再算，最多几轮收敛。
  let guard = 0;
  while (longEdge * shortEdge > OPENAI_MAX_PIXELS && guard < 12) {
    longEdge = roundTo16(longEdge * 0.92);
    shortEdge = shortEdgeFor(longEdge);
    guard += 1;
  }
  return a >= b ? `${longEdge}x${shortEdge}` : `${shortEdge}x${longEdge}`;
}

/**
 * 中性 (比例, 清晰度档位) → fal `openai/gpt-image-2` 的 `image_size`（`"auto"` 或 `{ width, height }` 对象）。
 * 官方文档（https://fal.ai/models/openai/gpt-image-2/api）：`image_size` 接受 preset 枚举、`"auto"` 或
 * `{ width, height }` 自定义对象（dims 为 16 倍数、max edge 3840、aspect ≤ 3:1、总像素 655,360–8,294,400），
 * 但不接受 `"1024x1024"` WxH 字符串（BUG-1 422 `model_attributes_type`）。
 * 复用 `ratioResToOpenAiSize` 计算满足上述全部像素/比例约束的尺寸，再解析成 `{ width, height }` 对象——
 * 同时保留全部 15 档具体比例与 1K/2K/4K 清晰度档位，避免旧枚举折算丢弃 resolution 并把 1:1@4K 降成 512×512。
 * ⚠️ **fal 专用**：OpenAI/new-api 的 `size` 字段要的是 WxH 串（用 ratioResToOpenAiSize），别混用。
 */
export function ratioResToFalImageSize(values: Array<string | undefined>, taskKind?: string): JsonRecord | string | undefined {
  const ratio = (values[0] || "").trim().toLowerCase();
  if (!ratio) return undefined;
  if (ratio === "auto") return "auto";
  const wxh = ratioResToOpenAiSize(values, taskKind);
  if (!wxh) return undefined;
  const [w, h] = wxh.split("x").map(Number);
  return w && h ? { width: w, height: h } : undefined;
}

// Fal `bytedance/seedream/v5/pro` image_size：支持 `auto_1K`/`auto_1.5K`/`auto_2K` 枚举与 `{ width, height }` 自定义对象，
// 像素面积约束 [921,600, 4,624,220]，两边对齐 16px。
const FAL_SEEDREAM5_MIN_PIXELS = 921_600;
const FAL_SEEDREAM5_MAX_PIXELS = 4_624_220;
const FAL_SEEDREAM5_TIER_PIXELS: Record<string, number> = {
  "1k": 1024 * 1024,
  "1.5k": 1536 * 1536,
  "2k": 2048 * 2048,
};
const FAL_SEEDREAM5_AUTO_ENUM: Record<string, string> = {
  "1k": "auto_1K",
  "1.5k": "auto_1.5K",
  "2k": "auto_2K",
};

/** 中性 (比例, 清晰度 1K/1.5K/2K) → fal `bytedance/seedream/v5/pro` 的 `image_size`。 */
export function ratioResToFalSeedreamImageSize(values: Array<string | undefined>): JsonRecord | string | undefined {
  const ratio = (values[0] || "").trim().toLowerCase();
  const res = (values[1] || "").trim().toLowerCase();
  if (!ratio || ratio === "auto") return FAL_SEEDREAM5_AUTO_ENUM[res] ?? "auto_2K";
  const ab = parseAspect(ratio);
  if (!ab) return undefined;
  const [a, b] = ab;
  const targetPixels = FAL_SEEDREAM5_TIER_PIXELS[res] ?? FAL_SEEDREAM5_TIER_PIXELS["2k"];
  let width = roundTo16(Math.sqrt(targetPixels * (a / b)));
  let height = roundTo16(Math.sqrt(targetPixels * (b / a)));
  let guard = 0;
  while (width * height < FAL_SEEDREAM5_MIN_PIXELS && guard < 16) {
    width = roundTo16(width * 1.08);
    height = roundTo16(height * 1.08);
    guard += 1;
  }
  guard = 0;
  while (width * height > FAL_SEEDREAM5_MAX_PIXELS && guard < 16) {
    width = roundTo16(width * 0.94);
    height = roundTo16(height * 0.94);
    guard += 1;
  }
  return { width, height };
}

/** 存量节点兼容：将 Seedance 共享默认 `"adaptive"` 归一为 fal 官方枚举 `"auto"`，避免历史节点发 422。 */
export function adaptiveToAuto(values: Array<string | undefined>): string | undefined {
  const value = (values[0] ?? "").trim();
  if (!value) return undefined;
  return value.toLowerCase() === "adaptive" ? "auto" : value;
}

/** 小写归一（某站字段值要小写，如 apimart 历史用 1k/2k/4k；中性 canonical 用 1K/2K/4K）。 */
export function toLowerCase(values: Array<string | undefined>): string | undefined {
  const v = (values[0] || "").trim();
  return v ? v.toLowerCase() : undefined;
}

// ── AGNES 视频派生（D1：用户选 比例+清晰度+时长，wire 要 width/height/num_frames/frame_rate）──
// AGNES 清晰度档位 480p/720p/1080p = **短边**像素（与标准 1080p=1920×1080 一致：1080 是 16:9 的短边）。
// 长边 = 短边 × 长短比，对齐 8 倍数（AGNES 视频维度按 8 对齐；num_frames 另走 8n+1）。
const AGNES_TIER_SHORT_EDGE: Record<string, number> = { "480p": 480, "720p": 720, "1080p": 1080 };

function roundTo8(n: number): number {
  return Math.max(8, Math.round(n / 8) * 8);
}

/** 解析 "a:b" 比例 → [a,b]；非法 → null。 */
function parseAspect(raw: string | undefined): [number, number] | null {
  const m = (raw || "").trim().toLowerCase().match(/^(\d+)\s*[:x]\s*(\d+)$/);
  if (!m) return null;
  const a = Number(m[1]);
  const b = Number(m[2]);
  return a && b ? [a, b] : null;
}

/** (比例, 清晰度档位) → [width, height] 像素（短边=档位，长边按比例，8 倍数对齐）。 */
function agnesVideoDims(aspect: string | undefined, res: string | undefined): [number, number] | null {
  const ab = parseAspect(aspect);
  if (!ab) return null;
  const [a, b] = ab;
  const shortEdge = AGNES_TIER_SHORT_EDGE[(res || "").trim().toLowerCase()] ?? AGNES_TIER_SHORT_EDGE["720p"];
  const longEdge = roundTo8(shortEdge * (Math.max(a, b) / Math.min(a, b)));
  const short = roundTo8(shortEdge);
  // a>=b → 横向/方形：width 是长边；a<b → 纵向：height 是长边。
  return a >= b ? [longEdge, short] : [short, longEdge];
}

// ⚠️ 返回**数字**(非字符串)：AGNES 是 Go 后端,width/height/num_frames 是严格 int——发字符串
// "1280" 会 400(cannot unmarshal string into int,2026-06-30 live 实测)。整 token 模板
// `"{{request.params.num_frames}}"` 保留原值类型 → 存数字即发整数。
export function agnesVideoWidth(values: Array<string | undefined>): number | undefined {
  const dims = agnesVideoDims(values[0], values[1]);
  return dims ? dims[0] : undefined;
}

export function agnesVideoHeight(values: Array<string | undefined>): number | undefined {
  const dims = agnesVideoDims(values[0], values[1]);
  return dims ? dims[1] : undefined;
}

/** 时长(秒) + 帧率 → 最近的 8n+1。越界拒绝，不能把18秒悄悄改成7秒。 */
export function agnesVideoNumFrames(values: Array<string | undefined>): number | undefined {
  const seconds = Number((values[0] || "").trim());
  if (!Number.isFinite(seconds) || seconds <= 0) return undefined;
  const fps = values[1] === undefined ? 24 : Number(values[1]);
  if (!Number.isFinite(fps) || fps < 1 || fps > 60) return undefined;
  const target = seconds * fps;
  if (target < 1 || target > 441) {
    throw new Error("Agnes Video V2.0: duration × frame_rate must be between 1 and 441; reduce duration or frame_rate.");
  }
  const n = Math.max(0, Math.round((target - 1) / 8));
  return 8 * n + 1;
}

/** Case-sensitive resolution enums such as 720P and 4K. Missing aliases do not replace UI values. */
export function toUpperCase(values: Array<string | undefined>): string | undefined {
  const value = values[0]?.trim();
  return value ? value.toUpperCase() : undefined;
}

/** Strict providers that declare a numeric-looking enum as a JSON string (KIE Gemini duration). */
export function toString(values: Array<string | undefined>): string | undefined {
  const value = values[0];
  return value === undefined ? undefined : String(value);
}

/** Canonical sound type is a readable one-shot/loop enum; KIE's wire field is boolean. */
export function soundTypeToLoop(values: Array<string | undefined>): boolean | undefined {
  const value = values[0]?.trim().toLowerCase();
  if (!value) return undefined;
  if (value === "loop") return true;
  if (value === "one-shot") return false;
  return undefined;
}

/** Canonical duration is shown in seconds; Eleven Music accepts integer milliseconds. */
export function secondsToMilliseconds(values: Array<string | undefined>): number | undefined {
  const seconds = Number(values[0]);
  if (!Number.isFinite(seconds) || seconds <= 0) return undefined;
  return Math.round(seconds * 1000);
}

/** 选了「自动」（或空）= 这个字段不发，由供应商按素材 / 自身默认决定；其余原样。供官方明说「不要发 auto」的比例用。 */
function omitAuto(values: Array<string | undefined>): string | undefined {
  const value = (values[0] ?? "").trim();
  return value === "" || value.toLowerCase() === "auto" ? undefined : value;
}

/** 固定参数是字符串（`"true"`）：严格布尔的 wire 字段经它写成真布尔；认不出 → 不发。 */
function toBoolean(values: Array<string | undefined>): boolean | undefined {
  const value = (values[0] ?? "").trim().toLowerCase();
  if (value === "true") return true;
  if (value === "false") return false;
  return undefined;
}

/** Tri-state control (`auto` / `true` / `false`): omit wire field on `auto` or blank, otherwise emit boolean. */
function toOptionalBoolean(values: Array<string | undefined>): boolean | undefined {
  const value = (values[0] ?? "").trim().toLowerCase();
  if (!value || value === "auto") return undefined;
  if (value === "true") return true;
  if (value === "false") return false;
  return undefined;
}

/** Combine dependent boolean switches (`google_search || google_image_search`) into one boolean wire value. */
function anyTrue(values: Array<string | undefined>): boolean | undefined {
  const parsed = values.map((v) => toBoolean([v])).filter((v): v is boolean => v !== undefined);
  if (parsed.length === 0) return undefined;
  return parsed.some(Boolean);
}

function invalidParameter(parameter: string): never {
  throw new Error(desktopT("modelConstraints.parameterCombination", { parameter }));
}

function validLayerSize(tier: string): boolean {
  return tier === "auto" || SEEDREAM_55_TIERS.includes(tier);
}

function seedream55Size([size, resolution, split, layerSize]: Array<string | undefined>): string | undefined {
  if (toBoolean([split])) {
    const tier = layerSize?.trim() || "auto";
    if (!validLayerSize(tier)) invalidParameter("layer_size");
    return tier;
  }
  if (toUpperCase([size]) === "4K") invalidParameter("size");
  if (toUpperCase([resolution]) !== "4K") return size;
  // 不猜未知比例，也不把查表失败变成省略两个字段、按默认档收费。
  return SEEDREAM_55_4K_SIZES.get(size?.trim() ?? "") ?? invalidParameter("size");
}

function seedream55Resolution([resolution, split]: Array<string | undefined>): string | undefined {
  return toBoolean([split]) || toUpperCase([resolution]) === "4K" ? undefined : resolution;
}

function isSeedream55(vendorKey: string, model: unknown): boolean {
  return model === SEEDREAM_55_MODEL && builtinVendorKeyOfKey(vendorKey) === "apimart";
}

// 只筛出可能需要提前渲染的无变换操作。真正的取值优先级和合规判定仍在公共渲染路径。
export function needsImageSizePreflight(vendorKey: string, model: string, extras?: JsonRecord): boolean {
  if (!isSeedream55(vendorKey, model)) return false;
  return [extras, extras?.archetypeInput].some((params) => isJsonRecord(params)
    && [params.size, params.resolution].some((value) => toUpperCase([asStringOrUndefined(value)]) === "4K"));
}

// 旧连接可持有独立模板，未必随内置映射一起升级。只拒绝非法成品，不改写用户的映射。
export function assertTranslatedImageSize(vendorKey: string, body: unknown, selected: JsonRecord): void {
  if (!isJsonRecord(body) || !isSeedream55(vendorKey, body.model)) return;
  const split = toBoolean([asStringOrUndefined(body.layer_decomposition)]);
  for (const key of ["size", "resolution"]) {
    const value = asStringOrUndefined(body[key])?.trim();
    if (value?.toUpperCase() === "4K" || (split && value && !validLayerSize(value))) invalidParameter(key);
  }
  // 模板可能同时丢掉像素转换和档位，或把档位写死。按翻译前的有效选择核对，不能只查字面量。
  const resolution = asStringOrUndefined(selected.resolution);
  if (toUpperCase([resolution]) !== "4K" || (split && toBoolean([asStringOrUndefined(selected.layer_decomposition)]))) return;
  if (split || body.size !== seedream55Size([asStringOrUndefined(selected.size), resolution])) invalidParameter("size");
  if ("resolution" in body) invalidParameter("resolution");
}

/**
 * 图层分离选项 `{ max_images, text_recognition }`（Seedream 5.5，docs.apimart.ai seedream-5-5/generation.md 2026-11-26 核）：
 * 层数 2–100 的整数（含底图，是上限），识别文字布尔。层数读不出 → 整个对象不发（上游按默认 30 拆）。
 */
function layerDecompositionOptions(values: Array<string | undefined>): JsonRecord | undefined {
  const count = Number(values[0]);
  if (!Number.isFinite(count)) return undefined;
  const maxImages = Math.min(100, Math.max(2, Math.round(count)));
  const recognize = toBoolean([values[1]]);
  return { max_images: maxImages, ...(recognize === undefined ? {} : { text_recognition: recognize }) };
}

function seedAudioInteger(raw: string | undefined, min: number, max: number, fallback: number): number {
  if (raw === undefined || raw.trim() === "") return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < min || value > max) throw new Error(desktopT("seedAudio.badNumber", { min, max }));
  return value;
}

function seedAudioConfig(values: Array<string | undefined>): JsonRecord {
  return {
    speech_rate: seedAudioInteger(values[0], -50, 100, 0),
    loudness_rate: seedAudioInteger(values[1], -50, 100, 0),
    pitch_rate: seedAudioInteger(values[2], -12, 12, 0),
  };
}

const SEED_AUDIO_GENERATE_INCLUDE = ["video_url", "subtitles.srt", "subtitles.jsonl"] as const;
const SEED_AUDIO_DUBBING_INCLUDE = [...SEED_AUDIO_GENERATE_INCLUDE, "subtitles_source.srt", "subtitles_source.jsonl"] as const;

function seedAudioInclude(values: Array<string | undefined>): readonly string[] | undefined {
  const tokens = values.length > SEED_AUDIO_GENERATE_INCLUDE.length ? SEED_AUDIO_DUBBING_INCLUDE : SEED_AUDIO_GENERATE_INCLUDE;
  const include = tokens.filter((_, index) => values[index] === "true");
  return include.length ? include : undefined;
}

function seedAudioPresetVoice(values: Array<string | undefined>): string | undefined {
  const voice = (values[0] ?? "").trim();
  if (!voice) return undefined;
  if (voice.startsWith("speaker://") || voice.startsWith("file://voice-")) return voice;
  throw new Error(desktopT("seedAudio.presetVoice"));
}

function seedAudioOutputFormat(values: Array<string | undefined>): string {
  const format = (values[0] ?? "").trim() || "mp3";
  if (!SEED_AUDIO_OUTPUT_FORMATS.includes(format as typeof SEED_AUDIO_OUTPUT_FORMATS[number])) throw new Error(desktopT("seedAudio.badFormat"));
  return format;
}

function seedAudioGlossary(raw: string | undefined): JsonRecord[] | undefined {
  const lines = (raw ?? "").split("\n").map((line) => line.trim()).filter(Boolean);
  if (!lines.length) return undefined;
  if (lines.length > 20) throw new Error(desktopT("seedAudio.glossaryLimit"));
  return lines.map((line) => {
    const splitAt = line.indexOf("=");
    const source = splitAt < 0 ? "" : line.slice(0, splitAt).trim();
    const target = splitAt < 0 ? "" : line.slice(splitAt + 1).trim();
    if (!source || !target) throw new Error(desktopT("seedAudio.glossaryRow"));
    return { source, target };
  });
}

function seedAudioDubbingConfig(values: Array<string | undefined>): JsonRecord {
  const language = (values[0] ?? "").trim() || "zh";
  if (!SEED_AUDIO_DUBBING_LANGUAGES.includes(language as typeof SEED_AUDIO_DUBBING_LANGUAGES[number])) throw new Error(desktopT("seedAudio.badLanguage"));
  const enhancement = (values[1] ?? "").trim() || "off";
  if (!SEED_AUDIO_ENHANCEMENTS.includes(enhancement as typeof SEED_AUDIO_ENHANCEMENTS[number])) throw new Error(desktopT("seedAudio.badEnhancement"));
  const glossaries = seedAudioGlossary(values[2]);
  const subtitle = (values[3] ?? "").trim();
  if (glossaries && subtitle) throw new Error(desktopT("seedAudio.glossaryBoth"));
  return {
    target_language: language,
    dialogue_enhancement: enhancement,
    ...(glossaries ? { glossaries } : {}),
    ...(subtitle ? { custom_subtitle: subtitle } : {}),
  };
}

/** 命名转换注册表。新增一种转换在此登记，op 用其 id 引用。值转换可返回 string / number / boolean，或一个对象
 *  （number 用于严格类型的 wire 字段,如 AGNES Go 后端的 int width/height/num_frames；对象给成组的选项，如图层分离选项）。 */
export const PARAM_TRANSFORMS: Record<string, (values: Array<string | undefined>, taskKind?: string) => string | number | boolean | JsonRecord | readonly string[] | undefined> = {
  ratioResToOpenAiSize,
  ratioResToFalImageSize,
  ratioResToFalSeedreamImageSize,
  adaptiveToAuto,
  toLowerCase,
  toUpperCase,
  toString,
  omitAuto,
  omitFalse: (values) => toBoolean(values) || undefined,
  omitWithCompanion: ([value, companion]) => companion?.trim() ? undefined : value,
  trimOptionalText: ([value]) => value?.trim() || undefined,
  omniOutputSeconds: ([value, task]) => task === "edit" || !value?.trim() ? undefined : admitNumber(value) ?? invalidParameter("duration"),
  // 可灵 4.0 共用图生映射。图生与续写即使带着旧参数也不发比例或声音设置。
  kling4InputAspect: ([ratio, kind]) => kind === "reference" || kind === "edit" ? omitAuto([ratio]) : undefined,
  // 参考默认生成新声，省略 auto 也兼容无视频输入。编辑默认保留原声，选 auto 要明确发出。
  kling4InputAudio: ([audio, kind]) => kind === "edit" ? audio : kind === "reference" ? omitAuto([audio]) : undefined,
  agnesVideoWidth,
  agnesVideoHeight,
  agnesVideoNumFrames,
  soundTypeToLoop,
  secondsToMilliseconds,
  toBoolean,
  toOptionalBoolean,
  anyTrue,
  seedream55Size,
  seedream55Resolution,
  layerDecompositionOptions,
  seedAudioConfig,
  seedAudioInclude,
  seedAudioPresetVoice,
  seedAudioOutputFormat,
  seedAudioDubbingConfig,
};

// ── 应用翻译：渲染 body 前把 canonical 参数翻译成 wire 字段注入 params ───────────────

function asStringOrUndefined(value: unknown): string | undefined {
  if (typeof value === "string") return value;
  if (typeof value === "number") return String(value);
  if (typeof value === "boolean") return String(value);
  return undefined;
}

/** 只收窄当前映射必拒的输入。比例是尺寸转换的第一个实参，不一定叫 aspect_ratio。 */
export function mappedImageOptionFilter(map: ParamMap | undefined, taskKind: string) {
  if (!usesImageSizeLimits(taskKind) || !Array.isArray(map?.rules)) return undefined;
  const keys = new Set<string>();
  for (const rule of map.rules) {
    if (!("fromMany" in rule) || !rule.fromMany[0]) continue;
    const transform = PARAM_TRANSFORMS[rule.transform];
    if (transform === ratioResToOpenAiSize || transform === ratioResToFalImageSize) keys.add(rule.fromMany[0]);
  }
  if (!keys.size) return undefined;
  return (key: string, value: unknown): boolean => !keys.has(key) || !openAiSizeRatio(asStringOrUndefined(value))?.outside;
}

/**
 * 把 paramMap 套到 canonical params 上，返回**注入 wire 键后的新 params**（原 canonical 键保留——
 * body 只读它引用的键，无害）。无 paramMap → 原样返回。transform id 不在注册表 → 跳过该规则（不崩）。
 */
export function applyParamMap(paramMap: ParamMap | undefined, params: JsonRecord, taskKind?: string): JsonRecord {
  if (!paramMap || !Array.isArray(paramMap.rules) || paramMap.rules.length === 0) return params;
  const out: JsonRecord = { ...params };
  for (const rule of paramMap.rules) {
    if ("const" in rule) {
      out[rule.wire] = rule.const;
      continue;
    }
    if ("from" in rule) {
      const v = params[rule.from];
      if (v !== undefined && v !== null && v !== "") out[rule.wire] = v;
      continue;
    }
    // fromMany + transform
    const fn = PARAM_TRANSFORMS[rule.transform];
    if (!fn) continue;
    const inputs = rule.fromMany.map((k) => asStringOrUndefined(params[k]));
    const result = fn(inputs, taskKind);
    if (result !== undefined && result !== null && result !== "") out[rule.wire] = result;
    else if (rule.fromMany.includes(rule.wire)) delete out[rule.wire];
  }
  return out;
}

// ── 不变量支撑：抽取「codec 消费了哪些 canonical 键」与「body 直接引用了哪些 params 键」──────

/** paramMap 通过翻译消费掉的 canonical 键（from / fromMany 并集）。 */
export function consumedCanonicalKeys(paramMap: ParamMap | undefined): string[] {
  if (!paramMap || !Array.isArray(paramMap.rules)) return [];
  const keys = new Set<string>();
  for (const rule of paramMap.rules) {
    if ("from" in rule) keys.add(rule.from);
    else if ("fromMany" in rule) rule.fromMany.forEach((k) => keys.add(k));
  }
  return [...keys];
}

const PARAM_TOKEN = /\{\{\s*request\.params\.([a-zA-Z0-9_]+)(?:\.[0-9]+)?\s*\}\}/g;

/**
 * 这条 create op **整体**引用了哪些 canonical 参数键——HTTP body 与进程型 transport 的 CLI args 一起算。
 *
 * 为什么不能只扫 body：即梦（dreamina）这类走 `create.process.args` 的渠道根本没有 body，参数是
 * `--model_version={{request.params.model}}` 这样经 argv 发出去的。只扫 body 会把它们误判成「这个键
 * 发不出去」——实测就险些据此把即梦活着的变体选择器藏掉（它 6 个变体全靠 params.model 生效）。
 *
 * 单一真相源：参数一致性不变量（paramConsistency.test）与变体轴收窄都读它，不各写一份扫描。
 */
export function wireReferencedParamKeys(create: {
  body?: unknown;
  process?: { args?: string[] };
} | null | undefined): string[] {
  if (!create) return [];
  return [...new Set([
    ...bodyReferencedParamKeys(create.body),
    ...bodyReferencedParamKeys(create.process?.args),
  ])];
}

/** Both request.params.X and request.params.X.0 read the canonical parameter X. */
export function bodyReferencedParamKeys(body: unknown): string[] {
  const keys = new Set<string>();
  const walk = (node: unknown): void => {
    if (typeof node === "string") {
      for (const match of node.matchAll(PARAM_TOKEN)) keys.add(match[1]);
      return;
    }
    if (Array.isArray(node)) {
      node.forEach(walk);
      return;
    }
    if (isJsonRecord(node)) {
      Object.values(node).forEach(walk);
    }
  };
  walk(body);
  return [...keys];
}
