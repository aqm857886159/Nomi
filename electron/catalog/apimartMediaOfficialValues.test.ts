import { describe, expect, it } from "vitest";
import { rescopeArchetypeVariant } from "../shared/modelArchetypes";
import { specializeArchetypeForVendor } from "../shared/modelArchetypes/entry";
import { MODEL_ARCHETYPES, getArchetypeById } from "../shared/modelArchetypes/builtInCatalog";
import { APIMART_IMAGE_MODELS } from "./apimartImages";
import { APIMART_VIDEO_MODELS } from "./apimartVideos";

// 防线：每个 APIMart 图片 / 视频型号的参数面板，默认值必须在声明的选项里，选项必须是官方取值的子集。
// 官方取值是手抄的（不从档案里推）：出处是 APIMart 官方文档页（2026-11-07 取），
// 原文快照见仓库外归档的官方文档镜像同名页面（GPT Image 2.6 在 6285-6340 行附近）。
// 档案把官方取值抄错一档（比如质量默认值写成官方没有的 ultra）、或多声明一档官方不认的值，这里当场红。
// 写法是「类」级：下面循环所有已声明的 APIMart 型号，不为任何一个型号写特例；表里缺这个型号的官方取值，也红。

type Official = Record<string, readonly (string | number)[] | { min: number; max: number }>;

const RATIOS_7 = ["1:1", "16:9", "9:16", "4:3", "3:4", "3:2", "2:3"];
// docs.apimart.ai/en/api-reference/videos/flux-3-video/generation.md，2026-12-27。
const FLUX_VIDEO: Official = {
  aspect_ratio: ["21:9", "2:1", "16:9", "4:3", "1:1", "3:4", "9:16", "auto"],
  resolution: ["hd", "fhd", "720p", "1080p"],
  duration: { min: 5, max: 20 },
  safety_tolerance: [0, 1, 2, 3, 4],
};
// Flux 3 图片：aspect_ratio 与 size 兼容字段取值相同（官方页 flux-3-image / flux-3-image-klein）。
const FLUX3_RATIOS = ["21:9", "2:1", "16:9", "3:2", "7:5", "4:3", "5:4", "1:1", "4:5", "3:4", "5:7", "2:3", "9:16", "1:2", "9:21", "auto"];
const FLUX3_RES = ["768sq", "1k", "1.5k", "2k", "4k"];
// GPT Image 2.6：size 15 档比例 + auto（官方页 gpt-image-2.6/generation）。
const GPT_IMAGE_RATIOS = ["auto", "1:1", "3:2", "2:3", "4:3", "3:4", "5:4", "4:5", "16:9", "9:16", "2:1", "1:2", "21:9", "9:21", "3:1", "1:3"];
const GPT26: Official = {
  size: GPT_IMAGE_RATIOS,
  resolution: ["1k", "2k", "4k"],
  quality: ["low", "medium", "high", "xhigh", "max", "auto"],
  background: ["transparent", "opaque", "auto"],
  complexity: ["low", "medium", "high"],
  n: [1, 2, 3, 4],
  output_format: ["png", "jpeg", "webp", "gif", "svg"],
  moderation: ["low", "auto"],
};
// Nano Banana 2.1：官方 14 档比例（官方页 gemini-nano-banana-2.1，auto 或不传由模型决定）。
const NB21: Official = {
  size: ["auto", "1:4", "4:1", "1:8", "8:1", "1:1", "2:3", "3:2", "3:4", "4:3", "4:5", "5:4", "9:16", "16:9", "21:9"],
  resolution: ["1k", "2k", "4k"],
};
// Nano Banana 3（官方页 gemini-nano-banana-3/generation，2026-12-10）：14 档比例 + auto；清晰度多一档 8K。
// 官方通道控件键是 size（含 n 1–4）；Ext 控件键是 aspect_ratio（无 n）。
const NB3_RATIOS = ["auto", "1:1", "1:4", "1:8", "2:3", "3:2", "3:4", "4:1", "4:3", "4:5", "5:4", "8:1", "9:16", "16:9", "21:9"];
const NB3_RES = ["1k", "2k", "4k", "8k"];
const NB3_SHARED: Official = {
  resolution: NB3_RES,
  background: ["auto", "transparent", "opaque"],
  output_format: ["png", "jpeg"],
  thinking_level: ["minimal", "medium", "high"],
  media_resolution: ["low", "medium", "high", "ultra_high"],
};
// Nano Banana Lite：10 档比例；只出 1K，传别的档会被静默降到 1K——所以档案有意不声明清晰度控件
// （官方页 gemini-3.1-flash/generation-lite）。期望表里不写 resolution：档案一旦长出这个控件，下面的检查就会红。
const NBL: Official = {
  n: [1, 2, 3, 4],
  size: ["auto", "1:1", "3:2", "2:3", "4:3", "3:4", "16:9", "9:16", "5:4", "4:5", "21:9"],
};
// 视频里「自动」比例经 omitAuto 不发出，不算官方取值之外。
const VIDEO_RATIOS_AUTO = [...RATIOS_7, "auto"];
// wan3.0-video/generation.md specifies the same parameters for the base and Prime channels.
const WAN_30: Official = {
  size: ["adaptive", "16:9", "4:3", "1:1", "3:4", "9:16"],
  resolution: ["480p", "720p", "1080p"],
  duration: { min: 2, max: 30 },
};
const VEO_OFFICIAL: Official = { aspect_ratio: ["16:9", "9:16"], resolution: ["720p", "1080p", "4k"], duration: [4, 6, 8] };
const VIDU_Q3_PRO: Official = {
  aspect_ratio: ["16:9", "9:16", "4:3", "3:4", "1:1"],
  resolution: ["540p", "720p", "1080p"],
  duration: { min: 1, max: 16 },
};
// Omni 1.2（两页都是）：aspect_ratio 只有 16:9 / 9:16、默认 16:9，没有 auto（Flash 页「Other values are treated as 16:9」，Ext 页「other values return a 400 error」）。
const OMNI12: Official = { aspect_ratio: ["16:9", "9:16"], resolution: ["360p", "720p", "1080p", "4k"], duration: { min: 3, max: 15 } };

/** archetypeId → 官方取值（控件 key → 取值集合或数值范围；布尔开关不在表里）。 */
export const OFFICIAL_VALUES: Record<string, Official> = {
  // ── 图片 ──
  // gpt-image-2/generation: 15 ratios + auto, 1k / 2k / 4k; the shared control presents uppercase tiers.
  "gpt-image-2": { aspect_ratio: GPT_IMAGE_RATIOS, resolution: ["1K", "2K", "4K"] },
  "gpt-image-2.6-flare": GPT26,
  "gpt-image-2.6-sunburst": GPT26,
  "gemini-nano-banana-2.1": { ...NB21, n: [1, 2, 3, 4] },
  "gemini-nano-banana-2.1-ext": NB21,
  "gemini-nano-banana-3": { size: NB3_RATIOS, n: [1, 2, 3, 4], ...NB3_SHARED },
  "gemini-nano-banana-3-ext": { aspect_ratio: NB3_RATIOS, ...NB3_SHARED },
  "gemini-3.1-flash-lite-image": NBL,
  "gemini-3.1-flash-lite-image-ext": NBL,
  "flux-3-image": { aspect_ratio: FLUX3_RATIOS, resolution: FLUX3_RES },
  "flux-3-image-klein": { aspect_ratio: FLUX3_RATIOS, resolution: FLUX3_RES, steps: { min: 1, max: 16 }, seed: { min: 0, max: 4294967295 }, output_format: ["jpeg", "png", "jpg"] },
  // Grok Imagine 图片 2.0 官方通道：aspect_ratio 13 档 + auto，resolution 1k / 2k，quality low / medium（带图不发）。
  "grok-imagine-image-2.0-official": {
    n: { min: 1, max: 10 },
    aspect_ratio: ["1:1", "3:4", "4:3", "9:16", "16:9", "2:3", "3:2", "9:19.5", "19.5:9", "9:20", "20:9", "1:2", "2:1", "auto"],
    resolution: ["1k", "2k"],
    quality: ["low", "medium"],
  },
  "hy-image-v3.5-preview": {
    size: ["auto", "1:1", "2:3", "3:2", "3:4", "4:3", "4:5", "5:4", "9:16", "16:9", "21:9"],
    resolution: ["1k", "2k", "4k"],
  },
  // Muse：七档比例；官方明说不要发 auto（档案里的「自动」经 omitAuto 整键不发）。
  "muse-image-ext": { aspect_ratio: VIDEO_RATIOS_AUTO },
  // 万相图像 2.7：size 是比例，resolution 1K / 2K（Pro 文生另有 4K）。
  "wan2.7-image": { n: [1, 2, 3, 4], size: RATIOS_7, resolution: ["1k", "2k"] },
  "wan2.7-image-pro": { n: [1, 2, 3, 4], size: RATIOS_7, resolution: ["1k", "2k", "4k"] },
  // 2026-11-12 整页对账：Seedream 5.0 Pro / 5.5 的 size 是比例（含 2:1 / 1:2），比例直传配 1K / 1.5K / 2K，
  // output_format 与 background（透明必须 png），官方页 images/seedream-5-0-pro/generation、images/seedream-5-5/generation。
  "seedream-5-pro": {
    size: ["auto", "1:1", "4:3", "3:4", "16:9", "9:16", "3:2", "2:3", "21:9", "2:1", "1:2"],
    resolution: ["1k", "1.5k", "2k"],
    output_format: ["jpeg", "png"],
    background: ["opaque", "transparent"],
  },
  "seedream-5-5": {
    size: ["1:1", "4:3", "3:4", "16:9", "9:16", "3:2", "2:3", "21:9", "2:1", "1:2"],
    // 2026-12-27 同页「4K output」：面板有 4K，仅翻译为精确像素，禁止按档名发。
    resolution: ["1k", "1.5k", "2k", "4k"],
    background: ["auto", "transparent", "opaque"],
    output_format: ["png", "jpeg"],
    // 2026-11-26 图层分离（同页 layer_decomposition 段）：max_images 2–100（默认 30，含底图，是上限）；
    // 分层时 size 只收档位「accepts only 1K / 1.5K / 2K / auto」（档案存在 layer_size，线缆写成 size）。
    layer_count: { min: 2, max: 100 },
    layer_size: ["auto", "1k", "1.5k", "2k"],
  },
  // Qwen-Image 2.0（images/qwen-image/generation.md，2026-12-30）：n 1–6，size 7 档比例，resolution 1K/2K。
  "qwen-image": { n: { min: 1, max: 6 }, size: ["1:1", "4:3", "3:4", "16:9", "9:16", "3:2", "2:3"], resolution: ["1K", "2K"] },
  // Grok Imagine 2.0 Ext（images/grok-imagine-2.0-ext/generation.md，2026-12-30）：文生图 n 1–12，size 7 档比例，参考图改图仅 size 且单次出 1 张。
  "grok-imagine-image-2": { n: { min: 1, max: 12 }, size: ["1:1", "2:3", "3:2", "3:4", "4:3", "16:9", "9:16"] },
  // ── 视频 ──
  // Grok Imagine 1.5（videos/grok-imagine/generation.md，2026-12-30）：size 5 档，quality 480p/720p，duration 6–30。
  "grok-imagine-1.5-video": { size: ["16:9", "9:16", "1:1", "3:2", "2:3"], quality: ["480p", "720p"], duration: { min: 6, max: 30 } },
  "kling-v4": { aspect_ratio: ["16:9", "9:16", "1:1", "21:9", "auto"], resolution: ["720p", "1080p"], duration: { min: 3, max: 30 }, audio_setting: ["auto", "origin"] },
  // MAGI-2（videos/magi-2/generation，2026-12-10）：文生/参考六档、图生五档加 auto（不收 21:9）；时长 4–30；enhance_prompt auto(省略)|true|false；seed 0..2147483647。
  "magi-2": { aspect_ratio: ["16:9", "9:16", "1:1", "4:3", "3:4", "21:9", "auto"], duration: { min: 4, max: 30 }, enhance_prompt: ["auto", "true", "false"], seed: { min: 0, max: 2147483647 } },
  // HappyWan / Prime（videos/happywan/generation，2026-12-10）：两档同一组取值。比例含 adaptive 与 21:9；清晰度大写 P；时长 2–45。
  "happywan": { aspect_ratio: ["adaptive", "21:9", "16:9", "4:3", "1:1", "3:4", "9:16"], resolution: ["480p", "720p", "1080p"], duration: { min: 2, max: 45 } },
  "happywan-prime": { aspect_ratio: ["adaptive", "21:9", "16:9", "4:3", "1:1", "3:4", "9:16"], resolution: ["480p", "720p", "1080p", "4k"], dynamic_range: ["sdr", "hdr"], duration: { min: 2, max: 45 } },
  // 可灵 4.0 Flash（videos/kling-v4-flash/generation）：时长 3–20；只有 720p 所以不声明清晰度；auto 比例仅参考 / 编辑方式有（经 omitAuto 不发）。
  "kling-v4-flash": { aspect_ratio: ["16:9", "9:16", "1:1", "21:9", "auto"], duration: { min: 3, max: 20 }, audio_setting: ["auto", "origin"] },
  // 可灵 4.5 Preview（videos/kling-v4.5-preview/generation，2026-12-20）：比例只文生、6 档无 auto；「480p / 1080p」，720p 等返回 400；时长 3–45。
  "kling-v4.5-preview": { aspect_ratio: ["21:9", "16:9", "4:3", "1:1", "3:4", "9:16"], resolution: ["480p", "1080p"], duration: { min: 3, max: 45 } },
  // MiniMax H3-Max（videos/minimax-h3/max）：480P / 768P / 1080P、5–15 秒；文生六档比例，参考方式多一个 adaptive。
  "minimax-h3-max": { resolution: ["480p", "768p", "1080p"], duration: { min: 5, max: 15 }, aspect_ratio: ["21:9", "16:9", "4:3", "1:1", "3:4", "9:16", "adaptive"] },
  // Seedance 2.5（videos/seedance-2-5/generation）：「480p/720p/1080p/4k」，输出容器 mp4 / mov。
  "seedance-2.5-apimart": { size: ["16:9", "4:3", "1:1", "3:4", "9:16", "21:9", "adaptive"], resolution: ["480p", "720p", "1080p", "4k"], duration: { min: 4, max: 30 }, output_format: ["mp4", "mov"] },
  // Seedance 2.6（videos/seedance-2-6/generation，2026-12-20）：「720p (default), 1080p, 4k」，480p / 2k / 2160p 返回 400；时长 4–30；输出容器 mp4 / mov。
  "seedance-2-6-apimart": { size: ["16:9", "4:3", "1:1", "3:4", "9:16", "21:9", "adaptive"], resolution: ["720p", "1080p", "4k"], duration: { min: 4, max: 30 }, output_format: ["mp4", "mov"] },
  // Seedance 2.5 样片（同一页 Draft mode）：「resolution must be 480p, also used when omitted; any other resolution, including 4k, returns HTTP 400」。
  "seedance-2.5-apimart-sample": { size: ["16:9", "4:3", "1:1", "3:4", "9:16", "21:9", "adaptive"], resolution: ["480p"], duration: { min: 4, max: 30 }, output_format: ["mp4", "mov"] },
  "grok-imagine-video-1.5-official": { aspect_ratio: VIDEO_RATIOS_AUTO, resolution: ["480p", "720p", "1080p"], duration: { min: 1, max: 15 } },
  "pixverse-v6": {
    size: ["16:9", "4:3", "1:1", "3:4", "9:16", "2:3", "3:2", "21:9"],
    resolution: ["360p", "540p", "720p", "1080p"],
    duration: { min: 1, max: 15 },
  },
  "pixverse-v6-max": {
    aspect_ratio: ["16:9", "9:16", "4:3", "3:4", "1:1", "2:3", "3:2", "21:9"],
    resolution: ["360p", "540p", "720p", "1080p"],
    duration: { min: 1, max: 15 },
  },
  // Muse Video 2.0 Ext. A fixed duration is a whole number, auto is a separate string.
  "muse-video-ext": {
    aspect_ratio: [...VIDEO_RATIOS_AUTO, "21:9"],
    resolution: ["720p", "auto"],
    duration: ["auto", 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30],
  },
  "flux-3-video": FLUX_VIDEO,
  "flux-3-video-sample": { ...FLUX_VIDEO, resolution: ["hd"] },
  "wan-3.0-apimart": WAN_30,
  "wan-3.0-prime-apimart": WAN_30,
  "minimax-h3-apimart": {
    aspect_ratio: ["adaptive", "21:9", "16:9", "4:3", "1:1", "3:4", "9:16"],
    resolution: ["768P", "2K"], duration: { min: 4, max: 15 },
  },
  // 2026-11-15 再核：videos/veo3/generation「16:9 / 9:16」（不分方式，图模式同样声明并发出）「720p (Default) / 1080p / 4k」，时长固定 8 不声明。
  "veo-3.1": { aspect_ratio: ["16:9", "9:16"], resolution: ["720p", "1080p", "4k"] },
  // videos/kling-v3/generation：mode std / pro / 4k，duration「Range: 3-15」，aspect_ratio 16:9 / 9:16 / 1:1。
  "kling-3.0": { mode: ["std", "pro", "4k"], duration: { min: 3, max: 15 }, aspect_ratio: ["16:9", "9:16", "1:1"] },
  // videos/seedance-2-0/generation：比例 7 档含 adaptive；1080p / 4k「only supported by seedance-2.0」（Fast / Mini 档案收窄）；「Supported range: 4 to 15 seconds」。
  "seedance-2-apimart": {
    size: ["16:9", "9:16", "1:1", "4:3", "3:4", "21:9", "adaptive"],
    resolution: ["480p", "720p", "1080p", "4k"],
    duration: { min: 4, max: 15 },
  },
  "veo3.1-fast-official": VEO_OFFICIAL,
  "veo3.1-quality-official": VEO_OFFICIAL,
  "viduq3-pro": VIDU_Q3_PRO,
  "viduq3-turbo": VIDU_Q3_PRO,
  "viduq4-preview": {
    aspect_ratio: ["16:9", "9:16", "4:3", "3:4", "1:1"],
    resolution: ["540p", "720p", "1080p", "2k", "4k"],
    duration: { min: 3, max: 16 },
  },
  "gemini-omni-1.2-flash": OMNI12,
  "gemini-omni-1.2-flash-ext": OMNI12,
};

const declared = [...APIMART_IMAGE_MODELS, ...APIMART_VIDEO_MODELS];

/** Controls inherited from input media are absent in those modes. */
function officialForMode(id: string, variant: string | undefined, mode: string): Official {
  const values = { ...OFFICIAL_VALUES[id] };
  if (id === "pixverse-v6" && mode === "firstlast") values.duration = [5, 8];
  if (id.startsWith("gemini-omni-1.2-")) {
    if (mode === "firstlast" || mode === "extend") values.duration = { min: 3, max: 10 };
    if (mode === "edit") delete values.duration;
    if (mode === "extend" && id.endsWith("-ext")) delete values.aspect_ratio;
  }
  if (id === "seedance-2-apimart" && variant !== "standard") values.resolution = ["480p", "720p"];
  if (id.startsWith("gemini-nano-banana-3")) {
    if (mode === "upscale") return { resolution: values.resolution, output_format: values.output_format };
    if (mode === "t2i") delete values.media_resolution;
  }
  if (id.startsWith("seedream-5")) {
    if (mode === "layers") return id === "seedream-5-pro" ? {} : { layer_count: values.layer_count, layer_size: values.layer_size };
    delete values.layer_count;
    delete values.layer_size;
    if (id === "seedream-5-pro" && mode === "t2i") delete values.background;
  }
  if (mode === "i2i") {
    if (id.startsWith("wan2.7-image")) delete values.size;
    if (id === "grok-imagine-image-2") delete values.n;
    if (id === "grok-imagine-image-2.0-official") delete values.quality;
  }
  if (id.startsWith("happywan") || (id.startsWith("seedance-2") && id !== "seedance-2-apimart")) {
    if (mode === "edit") delete values.duration;
    if (!["t2v", "ref", "omni"].includes(mode)) {
      delete values.size;
      delete values.aspect_ratio;
    }
  }
  if (id === "kling-v4" || id === "kling-v4-flash") {
    if (mode === "extend") delete values.aspect_ratio;
    if (id === "kling-v4-flash" && mode === "edit") delete values.duration;
    if (!["ref", "reference"].includes(mode) && !(id === "kling-v4" && mode === "edit")) delete values.audio_setting;
  }
  if (mode === "i2v" && ["grok-imagine-1.5-video", "pixverse-v6"].includes(id)) delete values.size;
  if (id === "pixverse-v6" && mode === "firstlast") delete values.size;
  if (id.startsWith("wan-3.0") && ["first", "firstlast"].includes(mode)) delete values.size;
  if (id === "minimax-h3-apimart" && ["first", "firstlast"].includes(mode)) delete values.aspect_ratio;
  if (mode === "i2v" && /^(kling-|viduq|minimax-h3-max|grok-imagine-video|pixverse-v6-max)/.test(id)) delete values.aspect_ratio;
  return values;
}

function apimartModes(archetypeId: string) {
  const base = getArchetypeById(archetypeId);
  if (!base) throw new Error(`archetype ${archetypeId} missing`);
  const variants = base.variants?.length ? base.variants.map(variant => variant.id) : [undefined];
  return variants.flatMap(variantId => {
    const archetype = variantId ? rescopeArchetypeVariant(base, { variantId, modelId: undefined }) : base;
    return specializeArchetypeForVendor(archetype, "apimart").modes.map(mode => ({
      where: `${archetypeId}${variantId ? `@${variantId}` : ""}/${mode.id}`,
      variantId, mode: mode.id, controls: mode.params ?? [],
    }));
  });
}

const norm = (value: unknown) => String(value).trim().toLowerCase();

describe("APIMart 图片 / 视频型号：控件默认值在选项里，选项在官方取值内", () => {
  const archetypeIds = [...new Set(declared.map((model) => model.archetypeId).filter((id): id is string => Boolean(id)))];

  it("类级：每个已声明型号的每个选项控件，默认值都在声明的选项里（没有悬空默认）", () => {
    for (const id of archetypeIds) {
      for (const { where, controls } of apimartModes(id)) for (const control of controls) {
        if (control.defaultValue === undefined || control.options.length === 0) continue;
        const values = control.options.map((option) => norm(option.value));
        expect(values, `${where} 默认值 ${String(control.defaultValue)} 不在选项里`).toContain(norm(control.defaultValue));
      }
    }
  });

  for (const archetypeId of Object.keys(OFFICIAL_VALUES)) {
    it(`${archetypeId}：选项与默认值是手抄官方取值的子集`, () => {
      expect(archetypeIds, `${archetypeId} 必须是已声明的 APIMart 档案`).toContain(archetypeId);
      const modes = apimartModes(archetypeId);
      expect(modes.length).toBeGreaterThan(0);
      if (archetypeId === "pixverse-v6" || archetypeId.startsWith("gemini-omni-1.2-")) {
        expect(modes.map(row => row.mode)).toContain("firstlast");
      }
      for (const { where: scope, variantId, mode, controls } of modes) {
        const official = officialForMode(archetypeId, variantId, mode);
        if (mode === "firstlast" && (archetypeId === "pixverse-v6" || archetypeId.startsWith("gemini-omni-1.2-"))) {
          const duration = controls.find(control => control.key === "duration");
          if (archetypeId === "pixverse-v6") expect(duration?.options.map(option => Number(option.value)).sort()).toEqual([5, 8]);
          else expect(duration).toMatchObject({ min: 3, max: 10 });
        }
        const seenKeys = new Set<string>();
        for (const control of controls) {
          const where = `${scope}/${control.key}`;
          if (control.type === "boolean" || control.type === "text" || control.type === "image-url") continue;
          // 没有选项、也没有数值范围的自由输入（种子之类）没有「取值范围」可越界。
          if (control.options.length === 0 && typeof control.min !== "number" && typeof control.max !== "number") continue;
          const allowed = official[control.key];
          expect(allowed, `${where}：期望表里没有这个控件的官方取值，请照官方页补（并写出处）`).toBeTruthy();
          seenKeys.add(control.key);
          const inRange = (value: unknown): boolean => {
            if (Array.isArray(allowed)) return (allowed as readonly (string | number)[]).map(norm).includes(norm(value));
            const range = allowed as { min: number; max: number };
            return Number(value) >= range.min && Number(value) <= range.max;
          };
          for (const option of control.options) expect(inRange(option.value), `${where} 选项 ${String(option.value)} 不在官方取值里`).toBe(true);
          if (control.defaultValue !== undefined) expect(inRange(control.defaultValue), `${where} 默认值 ${String(control.defaultValue)} 不在官方取值里`).toBe(true);
          if (control.options.length === 0 && typeof control.min === "number" && typeof control.max === "number" && !Array.isArray(allowed)) {
            const range = allowed as { min: number; max: number };
            expect(control.min, `${where} 下限`).toBeGreaterThanOrEqual(range.min);
            expect(control.max, `${where} 上限`).toBeLessThanOrEqual(range.max);
          }
        }
        // 期望表里写了的控件，档案里必须真有（防止表里留着过期条目、或档案把这个控件删了没人发现）。
        for (const key of Object.keys(official)) expect(seenKeys.has(key), `${scope} 期望表里的 ${key} 在档案里找不到`).toBe(true);
      }
    });
  }

  it("类级：2026-11-07 新核过官方页的 APIMart 档案，都必须在期望表里（新增型号漏登官方取值就红）", () => {
    const fresh = MODEL_ARCHETYPES.filter((archetype) =>
      archetypeIds.includes(archetype.id) && (archetype.sources ?? []).some((source) => source.vendorKey === "apimart" && source.checkedAt >= "2026-11-07"));
    const missing = fresh.map((archetype) => archetype.id).filter((id) => !(id in OFFICIAL_VALUES));
    expect(missing, `这些档案核过官方页但期望表没有它们的官方取值：${missing.join(", ")}`).toEqual([]);
  });
});
