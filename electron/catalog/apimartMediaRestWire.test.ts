import { describe, expect, it } from "vitest";
import { buildHttpRequest, buildTemplateContext } from "../ai/requestPipeline";
import { getArchetypeById } from "../shared/modelArchetypes/builtInCatalog";
import { validateModeConstraints } from "../shared/videoCapabilities/crossFieldConstraints";
import { APIMART_IMAGE_MODELS } from "./apimartImages";
import { APIMART_VIDEO_MODELS } from "./apimartVideos";
import { applyParamMap } from "./paramTranslate";
import { applyHeadlessParamDefaults, taskTemplateParams } from "./taskParams";
import { modelReferenceSelection } from "./modelCatalogListing";
import { applyRequestTransformSync } from "../tasks/requestTransforms";

// 本批新增的 APIMart 图片 / 视频型号：每个模式按「默认参数 + 参考图」真实造一遍请求，
// 请求体的字段集合必须等于独立抄自官方页的允许集合（多发一个官方不认的字段、少发一个必填字段都红）。
// 期望表是手抄的官方字段名，不从声明里推——声明改错时这里会红。

const REF = "https://example.invalid/ref.png";
const REF2 = "https://example.invalid/ref2.png";

type Expected = { fields: string[]; model: string; values?: Record<string, unknown> };

// 上限（官方页写明的参考图张数）：档案声明的槽上限不许超过它。
const REF_LIMITS: Record<string, number> = {
  // GPT Image 2.6：image_urls 最多 16 张（官方页 gpt-image-2.6/generation，llms-full.txt 6338 行附近）。
  "gpt-image-2.6-flare": 16,
  "gpt-image-2.6-sunburst": 16,
  // Nano Banana 3 / Ext：image_urls 最多 14 张（官方页 gemini-nano-banana-3/generation）。
  "gemini-nano-banana-3": 14,
  "gemini-nano-banana-3-ext": 14,
};

const IMAGE_CASES: Record<string, { t2i: Expected; i2i: Expected }> = {
  // ── 分支 2 改过档位（legacy → 可选）且带请求体声明的上一代：字段集合也钉住 ──
  "doubao-seedream-4.5": {
    t2i: { model: "doubao-seedream-4.5", fields: ["n", "model", "prompt", "size", "resolution"] },
    i2i: { model: "doubao-seedream-4.5", fields: ["n", "model", "prompt", "size", "resolution", "image_urls"] },
  },
  "qwen-image-2.0": {
    t2i: { model: "qwen-image-2.0", fields: ["n", "model", "prompt", "size", "resolution"] },
    i2i: { model: "qwen-image-2.0", fields: ["n", "model", "prompt", "size", "resolution", "image_urls"] },
  },
  // GPT Image 2.6 两档（2026-12-10 R5.1 对齐）：补齐 complexity / n / output_format(png) / moderation(low) / nsfw_check(false)。
  // 质量默认 medium 而不是官方默认的 auto（auto 按最高档预扣款）；清晰度发小写 1k；改图参考图落在官方的 image_urls。
  "gpt-image-2.6-flare": {
    t2i: {
      model: "gpt-image-2.6-flare",
      fields: ["model", "prompt", "size", "resolution", "quality", "background", "complexity", "n", "output_format", "moderation", "nsfw_check"],
      values: { resolution: "1k", quality: "medium", complexity: "high", n: 1, output_format: "png", moderation: "low", nsfw_check: false },
    },
    // 改图比例默认「自动」= 不带 size（官方：「omitting this field for still-image editing selects dimensions from the first input image's aspect ratio」）。
    i2i: {
      model: "gpt-image-2.6-flare",
      fields: ["model", "prompt", "resolution", "quality", "background", "complexity", "n", "output_format", "moderation", "nsfw_check", "image_urls"],
    },
  },
  "gpt-image-2.6-sunburst": {
    t2i: {
      model: "gpt-image-2.6-sunburst",
      fields: ["model", "prompt", "size", "resolution", "quality", "background", "complexity", "n", "output_format", "moderation", "nsfw_check"],
      values: { resolution: "1k", quality: "medium", complexity: "high", n: 1, output_format: "png", moderation: "low", nsfw_check: false },
    },
    // 改图比例默认「自动」= 不带 size（官方：「omitting this field for still-image editing selects dimensions from the first input image's aspect ratio」）。
    i2i: {
      model: "gpt-image-2.6-sunburst",
      fields: ["model", "prompt", "resolution", "quality", "background", "complexity", "n", "output_format", "moderation", "nsfw_check", "image_urls"],
    },
  },
  "gemini-nano-banana-2.1": {
    t2i: { model: "gemini-nano-banana-2.1", fields: ["n", "model", "prompt", "size", "resolution"], values: { resolution: "1K" } },
    i2i: { model: "gemini-nano-banana-2.1", fields: ["n", "model", "prompt", "size", "resolution", "image_urls"] },
  },
  "gemini-nano-banana-2.1-ext": {
    t2i: { model: "gemini-nano-banana-2.1-ext", fields: ["model", "prompt", "size", "resolution"], values: { resolution: "1K" } },
    i2i: { model: "gemini-nano-banana-2.1-ext", fields: ["model", "prompt", "size", "resolution", "image_urls"] },
  },
  // Nano Banana 3 官方通道：size + resolution + n + background + output_format + thinking_level + 搜索 + nsfw_check（改图加 media_resolution）。Ext 用 aspect_ratio 与 image_search（无 n）。
  "gemini-nano-banana-3": {
    t2i: {
      model: "gemini-nano-banana-3",
      fields: ["model", "prompt", "size", "resolution", "n", "background", "output_format", "thinking_level", "google_search", "google_image_search", "nsfw_check"],
      values: { resolution: "1K", n: 1, background: "auto", output_format: "png", thinking_level: "medium", google_search: false, google_image_search: false, nsfw_check: false },
    },
    i2i: {
      model: "gemini-nano-banana-3",
      fields: ["model", "prompt", "size", "resolution", "n", "background", "output_format", "thinking_level", "media_resolution", "google_search", "google_image_search", "nsfw_check", "image_urls"],
      values: { media_resolution: "high" },
    },
  },
  "gemini-nano-banana-3-ext": {
    t2i: {
      model: "gemini-nano-banana-3-ext",
      fields: ["model", "prompt", "aspect_ratio", "resolution", "background", "output_format", "thinking_level", "google_search", "image_search", "nsfw_check"],
      values: { resolution: "1K", aspect_ratio: "auto", background: "auto", output_format: "png", thinking_level: "medium", google_search: false, image_search: false, nsfw_check: false },
    },
    i2i: {
      model: "gemini-nano-banana-3-ext",
      fields: ["model", "prompt", "aspect_ratio", "resolution", "background", "output_format", "thinking_level", "media_resolution", "google_search", "image_search", "nsfw_check", "image_urls"],
      values: { media_resolution: "high" },
    },
  },
  "gemini-3.1-flash-lite-image": {
    t2i: { model: "gemini-3.1-flash-lite-image", fields: ["n", "model", "prompt", "size"] },
    i2i: { model: "gemini-3.1-flash-lite-image", fields: ["n", "model", "prompt", "size", "image_urls"] },
  },
  "gemini-3.1-flash-lite-image-ext": {
    t2i: { model: "gemini-3.1-flash-lite-image-ext", fields: ["n", "model", "prompt", "size"] },
    i2i: { model: "gemini-3.1-flash-lite-image-ext", fields: ["n", "model", "prompt", "size", "image_urls"] },
  },
  "flux-3-image": {
    t2i: { model: "flux-3-image", fields: ["model", "prompt", "aspect_ratio", "resolution", "grounding"] },
    i2i: { model: "flux-3-image", fields: ["model", "prompt", "aspect_ratio", "resolution", "grounding", "image_urls"] },
  },
  "flux-3-image-klein": {
    t2i: { model: "flux-3-image-klein", fields: ["model", "prompt", "aspect_ratio", "resolution", "output_format", "steps"] }, // seed 留空即用官方默认；steps 默认 16 照发
    i2i: { model: "flux-3-image-klein", fields: ["model", "prompt", "aspect_ratio", "resolution", "output_format", "steps", "image_urls"] },
  },
  "grok-imagine-image-2.0": {
    t2i: { model: "grok-imagine-image-2.0", fields: ["n", "model", "prompt", "aspect_ratio", "resolution", "quality"], values: { quality: "medium" } },
    // 官方：带 image_urls 时不能发 quality。
    i2i: { model: "grok-imagine-image-2.0", fields: ["n", "model", "prompt", "aspect_ratio", "resolution", "image_urls"] },
  },
  "hy-image-v3.5-preview": {
    t2i: { model: "hy-image-v3.5-preview", fields: ["model", "prompt", "size", "resolution"] },
    i2i: { model: "hy-image-v3.5-preview", fields: ["model", "prompt", "size", "resolution", "image_urls"] },
  },
  "muse-image-ext": {
    // 官方：比例不要发 auto；没有默认比例就不发；也没有 resolution。
    t2i: { model: "muse-image-ext", fields: ["model", "prompt"] },
    i2i: { model: "muse-image-ext", fields: ["model", "prompt", "image_urls"] },
  },
  "wan2.7-image": {
    t2i: { model: "wan2.7-image", fields: ["n", "model", "prompt", "size", "resolution"], values: { resolution: "2K" } },
    // 改图的比例跟随最后一张输入图，不发 size。
    i2i: { model: "wan2.7-image", fields: ["n", "model", "prompt", "resolution", "image_urls"] },
  },
  "wan2.7-image-pro": {
    t2i: { model: "wan2.7-image-pro", fields: ["n", "model", "prompt", "size", "resolution"], values: { resolution: "2K" } },
    i2i: { model: "wan2.7-image-pro", fields: ["n", "model", "prompt", "resolution", "image_urls"] },
  },
};

const VIDEO_CASES: Record<string, { t2v?: Expected; i2v: Expected }> = {
  // ── 分支 2 改过档位（legacy → 可选）且带请求体声明的上一代 ──
  "doubao-seedance-2.0": {
    t2v: { model: "doubao-seedance-2.0", fields: ["model", "prompt", "duration", "size", "resolution", "generate_audio"] },
    i2v: { model: "doubao-seedance-2.0", fields: ["model", "prompt", "duration", "size", "resolution", "generate_audio", "image_urls"] },
  },
  "wan2.7": {
    t2v: { model: "wan2.7", fields: ["model", "prompt", "size", "resolution", "duration"] },
    i2v: { model: "wan2.7", fields: ["model", "prompt", "resolution", "duration", "image_urls"] },
  },
  "Omni-Flash-Ext": {
    t2v: { model: "Omni-Flash-Ext", fields: ["model", "prompt", "size", "resolution", "duration"] },
    i2v: { model: "Omni-Flash-Ext", fields: ["model", "prompt", "size", "resolution", "duration", "image_urls", "generation_type"] },
  },
  "kling-v4": {
    t2v: { model: "kling-v4", fields: ["model", "prompt", "aspect_ratio", "resolution", "duration", "nsfw_check"], values: { duration: 5, nsfw_check: false } },
    i2v: { model: "kling-v4", fields: ["model", "prompt", "resolution", "duration", "first_frame_image", "nsfw_check"], values: { nsfw_check: false } },
  },
  // 可灵 4.5 Preview（videos/kling-v4.5-preview/generation，2026-12-20）：比例「text-to-video only」，图生不发；默认 1080p、5 秒、16:9；nsfw_check 默认 false。
  "kling-v4.5-preview": {
    t2v: { model: "kling-v4.5-preview", fields: ["model", "prompt", "aspect_ratio", "resolution", "duration", "nsfw_check"], values: { duration: 5, resolution: "1080p", aspect_ratio: "16:9", nsfw_check: false } },
    i2v: { model: "kling-v4.5-preview", fields: ["model", "prompt", "resolution", "duration", "nsfw_check", "first_frame_image"], values: { duration: 5, resolution: "1080p", nsfw_check: false } },
  },
  // MAGI-2：不发 resolution（只有 1080p）；enhance_prompt 默认省略（auto）以防强制路由 SandBase；nsfw_check 默认 false；文生默认 16:9；图生默认 auto；声音默认开。
  "magi-2": {
    t2v: { model: "magi-2", fields: ["model", "prompt", "aspect_ratio", "duration", "generate_audio", "nsfw_check"], values: { duration: 5, aspect_ratio: "16:9", generate_audio: true, nsfw_check: false } },
    i2v: { model: "magi-2", fields: ["model", "prompt", "aspect_ratio", "duration", "generate_audio", "nsfw_check", "first_frame_image"], values: { duration: 5, aspect_ratio: "auto", generate_audio: true, nsfw_check: false } },
  },
  "grok-imagine-video-1.5": {
    // 比例不设默认，不发。
    t2v: { model: "grok-imagine-video-1.5", fields: ["model", "prompt", "resolution", "duration"], values: { resolution: "480p", duration: 8 } },
    i2v: { model: "grok-imagine-video-1.5", fields: ["model", "prompt", "resolution", "duration", "image_urls"] },
  },
  "pixverse-v6": {
    t2v: { model: "pixverse-v6", fields: ["model", "prompt", "size", "resolution", "duration", "audio"], values: { audio: false, resolution: "540p" } },
    i2v: { model: "pixverse-v6", fields: ["model", "prompt", "resolution", "duration", "audio", "image_urls"] },
  },
  "pixverse-v6-max": {
    t2v: { model: "pixverse-v6-max", fields: ["model", "prompt", "aspect_ratio", "resolution", "duration", "audio"], values: { audio: false, resolution: "540p" } },
    i2v: { model: "pixverse-v6-max", fields: ["model", "prompt", "resolution", "duration", "audio", "image_urls"] },
  },
  "muse-video-ext": {
    t2v: {
      model: "muse-video-ext", fields: ["model", "prompt", "duration", "resolution", "generate_audio", "nsfw_check"],
      values: { duration: 10, resolution: "720p", generate_audio: true, nsfw_check: false },
    },
    i2v: {
      model: "muse-video-ext", fields: ["model", "prompt", "duration", "resolution", "generate_audio", "nsfw_check", "image_urls"],
      values: { duration: 10, resolution: "720p", generate_audio: true, nsfw_check: false },
    },
  },
  "flux-3-video": {
    t2v: { model: "flux-3-video", fields: ["model", "prompt", "mode", "aspect_ratio", "resolution", "duration", "audio", "safety_tolerance", "nsfw_check"],
      values: { mode: "t2v", duration: 5, resolution: "hd", audio: true, safety_tolerance: 2, nsfw_check: false } },
    i2v: { model: "flux-3-video", fields: ["model", "prompt", "mode", "aspect_ratio", "resolution", "duration", "audio", "safety_tolerance", "nsfw_check", "image_urls"],
      values: { mode: "i2v", aspect_ratio: "auto", safety_tolerance: 2, nsfw_check: false } },
  },
  "wan3.0-video-prime": {
    // Prime 与 Wan 3.0 同一份官方合同，只是 model id 与单价不同。
    t2v: { model: "wan3.0-video-prime", fields: ["model", "prompt", "size", "resolution", "duration", "audio", "watermark"] },
    i2v: { model: "wan3.0-video-prime", fields: ["model", "prompt", "resolution", "duration", "audio", "watermark", "generation_type", "image_urls"] },
  },
  // HappyWan：文生发 aspect_ratio=adaptive、清晰度 1080P、return_last_frame=false、nsfw_check=false。无方式的图生喂一张 image_urls 时走首帧（generation_type=frame），不发比例；不发 seed。
  "happywan": {
    t2v: { model: "happywan", fields: ["model", "prompt", "aspect_ratio", "resolution", "duration", "audio", "watermark", "return_last_frame", "nsfw_check"], values: { aspect_ratio: "adaptive", resolution: "1080P", duration: 5, audio: true, watermark: false, return_last_frame: false, nsfw_check: false } },
    i2v: { model: "happywan", fields: ["model", "prompt", "resolution", "duration", "audio", "watermark", "return_last_frame", "nsfw_check", "generation_type", "image_urls"], values: { generation_type: "frame", resolution: "1080P", return_last_frame: false, nsfw_check: false } },
  },
  "happywan-prime": {
    t2v: { model: "happywan-prime", fields: ["model", "prompt", "aspect_ratio", "resolution", "dynamic_range", "duration", "audio", "watermark", "return_last_frame", "nsfw_check"], values: { aspect_ratio: "adaptive", resolution: "1080P", dynamic_range: "sdr", duration: 5, audio: true, watermark: false, return_last_frame: false, nsfw_check: false } },
    i2v: { model: "happywan-prime", fields: ["model", "prompt", "resolution", "dynamic_range", "duration", "audio", "watermark", "return_last_frame", "nsfw_check", "generation_type", "image_urls"], values: { generation_type: "frame", resolution: "1080P", dynamic_range: "sdr", return_last_frame: false, nsfw_check: false } },
  },
  "veo3.1-fast-official": {
    t2v: { model: "veo3.1-fast-official", fields: ["model", "prompt", "aspect_ratio", "resolution", "duration", "generate_audio"], values: { duration: 8, generate_audio: false, resolution: "720p" } },
    i2v: { model: "veo3.1-fast-official", fields: ["model", "prompt", "aspect_ratio", "resolution", "duration", "generate_audio", "first_frame_image"] },
  },
  "veo3.1-quality-official": {
    t2v: { model: "veo3.1-quality-official", fields: ["model", "prompt", "aspect_ratio", "resolution", "duration", "generate_audio"], values: { duration: 8, generate_audio: false, resolution: "720p" } },
    i2v: { model: "veo3.1-quality-official", fields: ["model", "prompt", "aspect_ratio", "resolution", "duration", "generate_audio", "first_frame_image"] },
  },
  "viduq3-pro": {
    t2v: { model: "viduq3-pro", fields: ["model", "prompt", "aspect_ratio", "resolution", "duration", "audio"] },
    // 有图时官方禁止同时发 aspect_ratio。
    i2v: { model: "viduq3-pro", fields: ["model", "prompt", "resolution", "duration", "audio", "image_urls"] },
  },
  "viduq3-turbo": {
    t2v: { model: "viduq3-turbo", fields: ["model", "prompt", "aspect_ratio", "resolution", "duration", "audio"] },
    i2v: { model: "viduq3-turbo", fields: ["model", "prompt", "resolution", "duration", "audio", "image_urls"] },
  },
  "gemini-omni-1.2-flash": {
    t2v: { model: "gemini-omni-1.2-flash", fields: ["model", "prompt", "aspect_ratio", "resolution", "duration"], values: { duration: 10, resolution: "720p" } },
    // 首帧图生：只发首帧字段（官方：首尾帧才加 last_frame_image；image_urls 是多图参考）。
    // 比例官方只有 16:9 | 9:16、默认 16:9，没有 auto：图生也照发 aspect_ratio=16:9。
    i2v: { model: "gemini-omni-1.2-flash", fields: ["model", "prompt", "aspect_ratio", "resolution", "duration", "first_frame_image"], values: { aspect_ratio: "16:9" } },
  },
  "gemini-omni-1.2-flash-ext": {
    t2v: { model: "gemini-omni-1.2-flash-ext", fields: ["model", "prompt", "aspect_ratio", "resolution", "duration"], values: { duration: 10, resolution: "720p" } },
    i2v: { model: "gemini-omni-1.2-flash-ext", fields: ["model", "prompt", "aspect_ratio", "resolution", "duration", "first_frame_image"], values: { aspect_ratio: "16:9" } },
  },
  "viduq4-preview": {
    i2v: { model: "viduq4-preview", fields: ["model", "prompt", "resolution", "duration", "audio", "first_frame_image"] },
  },
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- create 是目录 mapping 的原样 JSON，字段形状由生产函数消费
function buildBody(model: { modelKey: string; archetypeId?: string; mappings: Array<{ taskKind: string; modeId?: string; create: any }> }, taskKind: string, referenceExtras: Record<string, unknown>, modeId?: string, applyTransform = false) {
  const mapping = (modeId ? model.mappings.find((item) => item.taskKind === taskKind && item.modeId === modeId) : undefined)
    ?? model.mappings.find((item) => item.taskKind === taskKind && !item.modeId);
  if (!mapping) throw new Error(`${model.modelKey}: no ${taskKind}${modeId ? `/${modeId}` : ""} mapping`);
  const selection = modelReferenceSelection("apimart", { modelKey: model.modelKey, meta: { archetypeId: model.archetypeId } }, taskKind as never, modeId);
  const extras = applyHeadlessParamDefaults(
    // 参考随请求一起交给发送前的主人（两个发送口都是这样）：方式缺必需输入在这里拒，数的是这一次真带的参考。
    { modelKey: model.modelKey, ...referenceExtras },
    selection,
    mapping.create.defaultParams,
    mapping.create.body,
  ) ?? {};
  const request = { kind: taskKind, prompt: "a quiet sunrise", extras };
  const context = buildTemplateContext({
    request: request as never,
    params: applyParamMap(mapping.create.paramMap, taskTemplateParams(request as never)),
    model: { modelKey: model.modelKey },
    modelKey: model.modelKey,
    apiKey: "TEST_SECRET",
  });
  const built = buildHttpRequest({ baseUrl: "https://api.apimart.ai", authType: "bearer", apiKey: "TEST_SECRET", context, operation: mapping.create });
  const body = applyTransform && mapping.create.request_transform
    ? applyRequestTransformSync(mapping.create.request_transform, built.body, {
        baseUrl: "https://api.apimart.ai",
        request,
      })
    : built.body;
  return { body: body as Record<string, unknown>, url: built.url };
}

function check(label: string, actual: { body: Record<string, unknown>; url: string }, expected: Expected) {
  expect(actual.url, `${label} url`).toMatch(/^https:\/\/api\.apimart\.ai\/v1\/(images|videos)\/generations$/);
  expect(actual.body.model, `${label} model`).toBe(expected.model);
  expect(Object.keys(actual.body).sort(), `${label} body fields: ${JSON.stringify(actual.body)}`).toEqual([...expected.fields].sort());
  for (const [key, value] of Object.entries(expected.values ?? {})) expect(actual.body[key], `${label} ${key}`).toBe(value);
  // 付费档位绝不默认成 auto：auto 会按最高档预扣。
  for (const key of ["resolution", "quality", "duration"]) {
    if (key in actual.body) expect(String(actual.body[key]).toLowerCase(), `${label} ${key} must not default to auto`).not.toBe("auto");
  }
}

describe("APIMart 图片型号（GPT Image 2.6 + 上一代改档 + 剩余新型号）：每个模式的真实请求体字段集合等于官方允许集合", () => {
  for (const [modelKey, modes] of Object.entries(IMAGE_CASES)) {
    const model = APIMART_IMAGE_MODELS.find((item) => item.modelKey === modelKey);
    it(`${modelKey} 文生图 / 改图`, () => {
      expect(model, `${modelKey} must be declared`).toBeTruthy();
      check(`${modelKey}/t2i`, buildBody(model!, "text_to_image", {}), modes.t2i);
      // 参考图按档案槽自己的键名喂进去（2.5 / 2.6 的槽叫 input_urls，由目录 body 转接成官方的 image_urls）：
      // 槽 → 官方字段这一段才是真走过的，body 里把 image_urls 写错（比如 image_url）会少一个字段当场红。
      const slot = getArchetypeById(model!.archetypeId ?? "")!.modes.find((mode) => mode.transportTaskKind === "image_edit")!.slots?.find((item) => item.kind === "image_ref");
      const images = buildBody(model!, "image_edit", { [slot?.inputKey ?? "image_urls"]: [REF, REF2] });
      check(`${modelKey}/i2i`, images, modes.i2i);
      expect(images.body.image_urls, `${modelKey} image_urls is an array`).toEqual([REF, REF2]);
      const limit = REF_LIMITS[modelKey];
      if (limit !== undefined) expect(slot?.max, `${modelKey} 参考图槽上限 = 官方上限`).toBe(limit);
    });
  }
});

describe("APIMart 视频型号（上一代改档 + 剩余新型号）：每个模式的真实请求体字段集合等于官方允许集合", () => {
  for (const [modelKey, modes] of Object.entries(VIDEO_CASES)) {
    const model = APIMART_VIDEO_MODELS.find((item) => item.modelKey === modelKey);
    it(`${modelKey} 文生视频 / 图生视频`, () => {
      expect(model, `${modelKey} must be declared`).toBeTruthy();
      const archetype = getArchetypeById(model!.archetypeId ?? "");
      expect(archetype, `${modelKey} archetype`).toBeTruthy();
      if (modes.t2v) check(`${modelKey}/t2v`, buildBody(model!, "text_to_video", {}), modes.t2v);
      else expect(model!.mappings.some((item) => item.taskKind === "text_to_video"), `${modelKey} must not declare text-to-video`).toBe(false);
      const firstFrame = modes.i2v.fields.includes("first_frame_image");
      const refs = firstFrame ? { first_frame_image: REF } : { image_urls: [REF] };
      const built = buildBody(model!, "image_to_video", refs);
      check(`${modelKey}/i2v`, built, modes.i2v);
      if (!firstFrame) expect(Array.isArray(built.body.image_urls), `${modelKey} image_urls is an array`).toBe(true);
    });
  }
});

describe("Muse Video 2.0 — existing model binding, new media contract", () => {
  const model = APIMART_VIDEO_MODELS.find((item) => item.modelKey === "muse-video-ext")!;
  const render = (modeId: string | undefined, extras: Record<string, unknown>) =>
    buildBody(model, "image_to_video", extras, modeId).body;
  const clip = "https://example.invalid/source.mp4";
  const sound = "https://example.invalid/source.mp3";
  const pdf = "https://example.invalid/source.pdf";
  const refs = (count: number, url: string) => Array.from({ length: count }, (_, i) => url + "?n=" + i);

  it("keeps the stored mode, sends typed options and never substitutes a fixed value for auto", () => {
    const image_urls = refs(9, REF);
    expect(render("i2v", { image_urls })).toMatchObject({
      model: "muse-video-ext", generation_type: "i2v", duration: 10, resolution: "720p", generate_audio: true, image_urls,
    });
    for (const duration of [4, 30, "auto"]) {
      const body = buildBody(model, "text_to_video", {
        duration, aspect_ratio: "21:9", resolution: "auto", generate_audio: false, negative_prompt: "blur", nsfw_check: true,
      }, "t2v").body;
      expect(body).toMatchObject({ duration, aspect_ratio: "21:9", resolution: "auto", generate_audio: false, negative_prompt: "blur", nsfw_check: true });
    }
    for (const duration of [3, 30.5, 31, -1]) expect(() => render("i2v", { image_urls, duration })).toThrow();
  });

  it("places named frames and counts both in the 20-image limit", () => {
    const frames = { first_frame_image: REF, last_frame_image: REF2, image_urls: refs(18, REF) };
    expect(render("first_last", frames)).toMatchObject({ generation_type: "first_last", ...frames });
    expect(() => render("first_last", { ...frames, image_urls: refs(19, REF) })).toThrow();
    expect(() => render("auto", { ...frames, image_urls: refs(19, REF) })).toThrow();
    expect(() => render("auto", { last_frame_image: REF2 })).toThrow();
    expect(render("frame", { first_frame_image: REF })).toMatchObject({ generation_type: "frame", first_frame_image: REF });
    expect(render("frames", { image_urls: [REF, REF2] })).toMatchObject({ generation_type: "frames", image_urls: [REF, REF2] });
  });

  it("keeps edit, extension and video transfer separate, accepts exactly one source channel", () => {
    for (const generation_type of ["v2v", "edit", "extend"]) {
      const input = { video_urls: [clip], duration: "auto", generate_audio: false };
      expect(render(generation_type, input)).toMatchObject({ generation_type, ...input });
      const body = render(generation_type, { source_task_id: "task_previous", duration: "auto" });
      expect(body).toMatchObject({ generation_type, extend_from_task_id: "task_previous", duration: "auto" });
      expect(body).not.toHaveProperty("source_task_id");
      expect(body).not.toHaveProperty("video_urls");
      expect(() => render(generation_type, {})).toThrow();
      expect(() => render(generation_type, { ...input, extend_from_task_id: "task_previous" })).toThrow();
    }
    expect(render(undefined, { generation_type: "extend", extend_from_task_id: "task_previous" }))
      .toMatchObject({ generation_type: "extend", extend_from_task_id: "task_previous" });
    expect(() => render("extend", { source_task_id: "task_a", extend_from_task_id: "task_b" })).toThrow();
    expect(() => render("extend", { extend_from_task_id: "not_a_task" })).toThrow();
    expect(() => render("reference", { extend_from_task_id: "task_previous" })).toThrow();
  });

  it("keeps audio and PDF references without fabricating an image and rejects excess media before building HTTP", () => {
    const document_urls = refs(10, pdf);
    expect(render("reference", { document_urls })).toMatchObject({ generation_type: "reference", document_urls });
    expect(render("reference", { audio_urls: [sound] })).toMatchObject({ generation_type: "reference", audio_urls: [sound] });
    const full = { image_urls: refs(20, REF), video_urls: refs(5, clip), audio_urls: refs(5, sound) };
    expect(render("reference", full)).toMatchObject({ generation_type: "reference", ...full });
    expect(() => render("reference", { ...full, document_urls: [pdf] })).toThrow();
    expect(() => render("extend", { image_urls: refs(20, REF), document_urls, source_task_id: "task_previous" })).toThrow();
    for (const invalid of [
      {}, { image_urls: refs(21, REF) }, { video_urls: refs(6, clip) }, { audio_urls: refs(6, sound) },
      { document_urls: refs(11, pdf) }, { document_urls: ["/local/file.pdf"] }, { document_urls: ["data:text/plain;base64,AAAA"] },
    ]) expect(() => render("reference", invalid)).toThrow();
    expect(() => render("reference", {})).toThrow("还差一份参考：放一张图、一段视频或一段声音。");
  });

  it("checks encoded bytes without creating large fixtures and keeps attachment payloads out of refusals", () => {
    const mode = getArchetypeById("muse-video-ext")!.modes.find((candidate) => candidate.id === "reference")!;
    const limits = mode.attachmentLimits!;
    expect(limits.maxBytes).toBe(200 * 1024 * 1024);
    const tiny = { ...mode, attachmentLimits: { ...limits, maxBytes: 4 } };
    const image_urls = ["data:image/png;base64,AAAA"];
    expect(validateModeConstraints(tiny, { image_urls, document_urls: ["data:application/pdf;base64,AA=="] })).toBeNull();
    expect(validateModeConstraints(tiny, { image_urls, document_urls: ["data:application/pdf;base64,AAA="] }))
      .toEqual({ kind: "parameter", key: "image_urls" });
  });
});

describe("APIMart 可灵 4.0 的参考、编辑和续写", () => {
  const model = APIMART_VIDEO_MODELS.find((item) => item.modelKey === "kling-v4")!;
  const clip = "https://example.invalid/src.mp4";
  const send = (modeId: string, extras: Record<string, unknown>) => buildBody(model, "image_to_video", {
    archetype: { id: "kling-v4", modeId }, ...extras,
  }, modeId, true).body;

  it("参考按实际发出的三类素材合计，15 件可发，16 件即使各类没超也拒绝", () => {
    const image_urls = Array.from({ length: 10 }, (_, i) => `https://example.invalid/${i}.png`);
    const video_urls = [clip, "https://example.invalid/b.mp4"];
    const audio_urls = Array.from({ length: 3 }, (_, i) => `https://example.invalid/${i}.mp3`);
    const refs = { image_urls, video_urls, audio_urls };
    expect(send("reference", { ...refs, nsfw_check: true, audio_setting: "origin", aspect_ratio: "21:9" })).toEqual({
      ...refs, model: "kling-v4", prompt: "a quiet sunrise", omni_reference_task_type: "reference",
      nsfw_check: true, audio_setting: "origin", aspect_ratio: "21:9", duration: 5, resolution: "720p",
    });
    const excess = { ...refs, video_urls: [...video_urls, "https://example.invalid/c.mp4"] };
    const mode = getArchetypeById("kling-v4")!.modes.find((item) => item.id === "reference")!;
    expect(validateModeConstraints(mode, excess)).toEqual({ kind: "references", max: 15 });
    expect(() => send("reference", excess)).toThrow();
    expect(() => send("reference", { audio_urls: [...audio_urls, "https://example.invalid/d.mp3"] })).toThrow();
  });

  it("只有图片也显式选参考，默认比例和声音不发，无参考视频不能保留原声", () => {
    const image = { image_urls: [REF] };
    const body = send("reference", { ...image, audio_setting: "auto" });
    expect(body).toMatchObject({ ...image, omni_reference_task_type: "reference", nsfw_check: false });
    expect(body).not.toHaveProperty("audio_setting");
    expect(body).not.toHaveProperty("aspect_ratio");
    expect(() => send("reference", { ...image, audio_setting: "origin" })).toThrow();
  });

  it("没有方式记录也按编辑标记跟随源片时长，显式秒数照发", () => {
    const edit = { omni_reference_task_type: "edit", video_urls: [clip] };
    const wire = (params: Record<string, unknown>) => buildBody(model, "image_to_video", params, undefined, true).body;
    const body = wire(edit);
    expect(body).toMatchObject({ ...edit, audio_setting: "origin" });
    expect(body).not.toHaveProperty("duration");
    expect(wire({ ...edit, duration: 6 })).toHaveProperty("duration", 6);
    expect(wire({ ...edit, omni_reference_task_type: "extend" })).toHaveProperty("duration", 5);
    expect(() => wire({ ...edit, video_urls: [] })).toThrow();
  });

  it("编辑恰收一段源视频，省时长和比例跟随原片，主动选 auto 必须生成新声", () => {
    const src = { video_urls: [clip], image_urls: [REF] };
    const body = send("edit", src);
    expect(body).toMatchObject({ ...src, omni_reference_task_type: "edit", audio_setting: "origin" });
    expect(body).not.toHaveProperty("aspect_ratio");
    expect(body).not.toHaveProperty("duration");
    expect(send("edit", { ...src, audio_setting: "auto", aspect_ratio: "9:16", duration: 6 }))
      .toMatchObject({ audio_setting: "auto", aspect_ratio: "9:16", duration: 6 });
    expect(() => send("edit", { image_urls: [REF] })).toThrow();
    expect(() => send("edit", { video_urls: [clip, "https://example.invalid/b.mp4"] })).toThrow();
  });

  it("续写可指定目标尾帧，不能把编辑的声音和比例带进来", () => {
    const mode = getArchetypeById("kling-v4")!.modes.find((item) => item.id === "extend")!;
    expect(mode.params.map((control) => control.key)).toEqual(["resolution", "duration", "nsfw_check"]);
    expect(send("extend", {
      video_urls: [clip], last_frame_image: REF, duration: 8, aspect_ratio: "1:1", audio_setting: "auto",
      archetypeInput: { aspect_ratio: "9:16", audio_setting: "origin", omni_reference_task_type: "edit" },
    })).toEqual({
      model: "kling-v4", prompt: "a quiet sunrise", omni_reference_task_type: "extend", video_urls: [clip],
      last_frame_image: REF, duration: 8, resolution: "720p", nsfw_check: false,
    });
    expect(() => send("extend", { last_frame_image: REF })).toThrow();
  });
});

// 2026-11-15：GPT Image 2.5 / 2.6 改图，比例「自动」= 请求里不带 size（官方：改图不传 size 就按第一张输入图的比例出）；
// 选了具体比例照发。四个型号逐个走真实的发送前主人 + 目录模板。
describe("GPT Image 2.5 / 2.6（APIMart）改图：比例「自动」不发 size，具体比例照发", () => {
  for (const modelKey of ["gpt-image-2.5-flare", "gpt-image-2.5-sunburst", "gpt-image-2.6-flare", "gpt-image-2.6-sunburst"]) {
    it(modelKey, () => {
      const model = APIMART_IMAGE_MODELS.find((item) => item.modelKey === modelKey)!;
      const slot = getArchetypeById(model.archetypeId ?? "")!.modes.find((mode) => mode.transportTaskKind === "image_edit")!.slots?.find((item) => item.kind === "image_ref");
      const refs = { [slot?.inputKey ?? "image_urls"]: [REF] };
      expect(buildBody(model, "image_edit", { ...refs, size: "auto" }).body).not.toHaveProperty("size");
      expect(buildBody(model, "image_edit", { ...refs, size: "16:9" }).body.size).toBe("16:9");
      // 文生图不受影响：auto 照旧发（文生没有输入图可跟）。
      expect(buildBody(model, "text_to_image", { size: "auto" }).body.size).toBe("auto");
    });
  }
});

describe("Gemini Omni 1.2：多图参考、首尾帧、改片和续写的边界", () => {
  it.each(["gemini-omni-1.2-flash", "gemini-omni-1.2-flash-ext"])("%s 六种方式的顺序、操作和时长", (modelKey) => {
    const { modes } = getArchetypeById(modelKey)!;
    expect(modes.map((mode) => mode.id)).toEqual(["t2v", "i2v", "firstlast", "reference", "edit", "extend"]);
    for (const id of ["reference", "edit", "extend"]) {
      expect(modes.find((mode) => mode.id === id)?.fixedParams).toEqual({ omni_reference_task_type: id });
    }
    for (const mode of modes) {
      const durations = mode.params.filter((param) => param.key === "duration");
      if (mode.id === "edit") {
        expect(durations).toHaveLength(0);
      } else {
        const max = mode.id === "firstlast" || mode.id === "extend" ? 10 : 15;
        expect(durations).toHaveLength(1);
        expect(durations[0]).toMatchObject({ min: 3, max, step: 1, defaultValue: 10 });
      }
    }
  });
});

describe("R5.1 2026-12-10 APIMart 新型号全能力与跨字段护栏", () => {
  const imageModel = (modelKey: string) => APIMART_IMAGE_MODELS.find((item) => item.modelKey === modelKey)!;
  const videoModel = (modelKey: string) => APIMART_VIDEO_MODELS.find((item) => item.modelKey === modelKey)!;

  it("Nano Banana 3：upscale 模式不带 size/background/搜索/media_resolution/n；mask_url 触发清理互斥字段；google_image_search 自动点亮 google_search；8K/搜索限 n=1", () => {
    const nb3 = imageModel("gemini-nano-banana-3");
    const upscale = buildBody(nb3, "image_edit", { image_urls: [REF, REF2], resolution: "4K" }, "upscale").body;
    expect(upscale).toEqual({ model: "gemini-nano-banana-3", task: "upscale", resolution: "4K", output_format: "png", nsfw_check: false, image_urls: [REF, REF2] });
    expect(upscale).not.toHaveProperty("prompt");

    const imageSearch = buildBody(nb3, "text_to_image", { google_search: false, google_image_search: true }).body;
    expect(imageSearch.google_search).toBe(true);
    expect(imageSearch.google_image_search).toBe(true);

    expect(buildBody(nb3, "text_to_image", { resolution: "2K", n: 2 }).body.n).toBe(2);
    expect(() => buildBody(nb3, "text_to_image", { resolution: "8K", n: 2 })).toThrow();
    expect(() => buildBody(nb3, "text_to_image", { google_search: true, n: 2 })).toThrow();

    const masked = buildBody(nb3, "image_edit", { image_urls: [REF], mask_url: REF2 }, undefined, true).body;
    expect(masked.mask_url).toBe(REF2);
    for (const omitted of ["task", "size", "resolution", "background", "google_search", "google_image_search"]) {
      expect(masked).not.toHaveProperty(omitted);
    }
  });

  it("Nano Banana 3 Ext：upscale 走 generation_type=upscale 且彻底省略 prompt；media_resolution 只在改图发送", () => {
    const ext = imageModel("gemini-nano-banana-3-ext");
    const upscale = buildBody(ext, "image_edit", { image_urls: [REF], resolution: "8K" }, "upscale").body;
    expect(upscale).toEqual({ model: "gemini-nano-banana-3-ext", generation_type: "upscale", resolution: "8K", output_format: "png", nsfw_check: false, image_urls: [REF] });
    expect(upscale).not.toHaveProperty("prompt");
    expect(buildBody(ext, "text_to_image", {}).body).not.toHaveProperty("media_resolution");
    expect(buildBody(ext, "image_edit", { image_urls: [REF], media_resolution: "ultra_high" }).body.media_resolution).toBe("ultra_high");
  });

  it("MAGI-2：全能参考发 omni_reference_task_type=reference 与三槽；enhance_prompt 默认省略不强切 SandBase、显式设 true/false 发真布尔；带 seed", () => {
    const magi = videoModel("magi-2");
    expect(buildBody(magi, "text_to_video", {}).body).not.toHaveProperty("enhance_prompt");
    expect(buildBody(magi, "text_to_video", { enhance_prompt: "true", seed: 42 }).body).toMatchObject({ enhance_prompt: true, seed: 42 });
    const refBody = buildBody(magi, "image_to_video", {
      archetype: { id: "magi-2", modeId: "ref" },
      image_urls: [REF],
      video_urls: ["https://example.invalid/clip.mp4"],
      audio_urls: ["https://example.invalid/aud.mp3"],
      aspect_ratio: "21:9",
    }, "ref").body;
    expect(refBody).toMatchObject({
      omni_reference_task_type: "reference",
      image_urls: [REF],
      video_urls: ["https://example.invalid/clip.mp4"],
      audio_urls: ["https://example.invalid/aud.mp3"],
      aspect_ratio: "21:9",
    });
  });

  it("HappyWan / Prime：视频编辑固定 adaptive 且剥离 duration；视频续写固定 adaptive 且不传 audio_urls；不发被禁的 seed", () => {
    for (const modelKey of ["happywan", "happywan-prime"] as const) {
      const hw = videoModel(modelKey);
      const editBody = buildBody(hw, "image_to_video", {
        archetype: { id: modelKey, modeId: "edit" },
        video_urls: ["https://example.invalid/src.mp4"],
        duration: 12,
        return_last_frame: true,
        nsfw_check: true,
      }, "edit").body;
      expect(editBody).toMatchObject({
        omni_reference_task_type: "edit",
        aspect_ratio: "adaptive",
        video_urls: ["https://example.invalid/src.mp4"],
        return_last_frame: true,
        nsfw_check: true,
      });
      expect(editBody).not.toHaveProperty("duration");
      expect(editBody).not.toHaveProperty("seed");

      const extendBody = buildBody(hw, "image_to_video", {
        archetype: { id: modelKey, modeId: "extend" },
        video_urls: ["https://example.invalid/src.mp4"],
        duration: 10,
      }, "extend").body;
      expect(extendBody).toMatchObject({
        omni_reference_task_type: "extend",
        aspect_ratio: "adaptive",
        video_urls: ["https://example.invalid/src.mp4"],
        duration: 10,
      });
      expect(extendBody).not.toHaveProperty("audio_urls");
    }
  });

  it("GPT Image 2.6：transparent 下禁发 jpeg；mask_url 与 markup_url 同时传入在发送前拦截", () => {
    for (const modelKey of ["gpt-image-2.6-flare", "gpt-image-2.6-sunburst"] as const) {
      const m = imageModel(modelKey);
      expect(buildBody(m, "text_to_image", { n: 3, complexity: "low", output_format: "webp", background: "transparent", moderation: "auto" }).body)
        .toMatchObject({ n: 3, complexity: "low", output_format: "webp", background: "transparent", moderation: "auto" });
      expect(() => buildBody(m, "text_to_image", { background: "transparent", output_format: "jpeg" })).toThrow();
      expect(() => buildBody(m, "image_edit", { input_urls: [REF], mask_url: REF, markup_url: REF2 }, undefined, true)).toThrow();
    }
  });
});

const multiImageLimits: Record<string, number | Record<string, number>> = {
  "doubao-seedream-4.5": { t2i: 15, edit: 14 },
  "gpt-image-2.5-flare": 4, "gpt-image-2.5-sunburst": 4,
  "gpt-image-2.6-flare": 4, "gpt-image-2.6-sunburst": 4,
  "gemini-nano-banana-2.1": 4, "gemini-nano-banana-3": { t2i: 4, i2i: 4 },
  "gemini-3.1-flash-lite-image": 4, "gemini-3.1-flash-lite-image-ext": 4,
  "grok-imagine-image-2.0": 10, "grok-imagine-2.0-ext": { t2i: 12 },
  "wan2.7-image": 4, "wan2.7-image-pro": 4, "qwen-image-2.0": 6, "qwen-image-3.0": 6,
};

describe("APIMart image count on the wire", () => {
  for (const model of APIMART_IMAGE_MODELS) {
    for (const mapping of model.mappings) {
      const mode = getArchetypeById(model.archetypeId)!.modes.find((candidate) =>
        mapping.modeId ? candidate.id === mapping.modeId : candidate.transportTaskKind === mapping.taskKind)!;
      const ref = mode.slots[0]?.inputKey;
      const extras = ref ? { [ref]: [REF] } : {};
      const render = (n?: number) => buildBody(model, mapping.taskKind,
        { ...extras, ...(n === undefined ? {} : { n }) }, mapping.modeId, true).body;
      const limits = multiImageLimits[model.modelKey];
      const max = typeof limits === "number" ? limits : limits?.[mode.id];
      const control = (mode.vendorParams?.apimart ?? mode.params).find((param) => param.key === "n");
      if (max) {
        it(`${mapping.id} exposes the supported range and sends numeric counts`, () => {
          expect(control?.defaultValue).toBe(1);
          expect(control).toMatchObject({ type: "number", min: 1, max, step: 1, options: [] });
          for (let count = 1; count <= max; count++) expect(render(count).n).toBe(count);
          expect(render().n).toBe(1);
          expect(() => render(1.5)).toThrow();
          expect(() => render(max + 1)).toThrow();
        });
      } else {
        it(`${mapping.id} keeps original single-output bytes`, () => {
          expect(control).toBeUndefined();
          const bytes = JSON.stringify(render());
          expect(JSON.stringify(render(4))).toBe(bytes);
          expect(bytes).toMatchSnapshot();
        });
      }
    }
  }
});

it("uses the remaining Seedream edit budget for outputs after references are placed", () => {
  const model = APIMART_IMAGE_MODELS.find((item) => item.modelKey === "doubao-seedream-4.5")!;
  const image_urls = Array.from({ length: 13 }, (_, index) => `https://example.invalid/${index}.png`);
  expect(buildBody(model, "image_edit", { image_urls, n: 2 }).body.n).toBe(2);
  expect(() => buildBody(model, "image_edit", { image_urls, n: 3 })).toThrow();
});

it("validates the count in the final edit parameters before a paid request", () => {
  const model = APIMART_IMAGE_MODELS.find((item) => item.modelKey === "qwen-image-3.0")!;
  const edit = (n: unknown) => buildBody(model, "image_edit", { n: 1, archetypeInput: { image_urls: [REF], n } }).body;
  expect(edit("4").n).toBe(4);
  for (const invalid of [7, 0, 1.5, null]) expect(() => edit(invalid)).toThrow();
});

describe("FLUX 3 Video · APIMart generation.md 2026-12-27", () => {
  const key = "flux-3-video";
  const sample = "flux-3-video-sample";
  const clip = "https://example.invalid/source.mp4";
  const row = (id: string) => APIMART_VIDEO_MODELS.find((item) => item.modelKey === id)!;

  it("按输入指定模式，保留重复关键帧的顺序，续拍只发一段视频且保留 0 和 false", () => {
    const frames = [REF2, REF, REF2];
    const image = buildBody(row(key), "image_to_video", {
      image_urls: frames, duration: 20, safety_tolerance: 4, mode: "v2v",
    }, "i2v", true).body;
    expect(image).toMatchObject({ mode: "i2v", image_urls: frames, duration: 20, safety_tolerance: 4 });
    const video = buildBody(row(key), "image_to_video", {
      referenceVideoUrls: [clip], resolution: "fhd", duration: 8, audio: false, safety_tolerance: 0, nsfw_check: true,
    }, "v2v", true).body;
    expect(video).toEqual({
      model: key, mode: "v2v", prompt: "a quiet sunrise", video_urls: [clip], aspect_ratio: "auto",
      resolution: "fhd", duration: 8, audio: false, safety_tolerance: 0, nsfw_check: true,
    });
    const single = buildBody(row(key), "image_to_video", { video_url: clip, resolution: "1080p" }, "v2v", true).body;
    expect(single).toMatchObject({ mode: "v2v", video_urls: [clip], resolution: "fhd" });
    expect(single).not.toHaveProperty("video_url");
    expect(() => buildBody(row(key), "image_to_video", { video_urls: [clip], safety_tolerance: 5 }, "v2v", true)).toThrow();
  });

  it("样片封存后按原目录键复核，普通行不能借样片标记或外部参数混过", () => {
    const recheck = (body: unknown, sealedCatalogModelKey: string) =>
      applyRequestTransformSync("apimart-canonical-model-id", body, {
        baseUrl: "", sealedCatalogModelKey, request: { extras: { modelKey: sample } },
      });
    const draft = buildBody(row(sample), "text_to_video", {}, "t2v", true).body;
    expect(recheck(draft, sample)).toEqual(draft);
    expect(() => recheck(draft, key)).toThrow();
    expect(() => recheck({ ...draft, resolution: "fhd" }, sample)).toThrow();
    const final = buildBody(row(sample), "text_to_video", {
      archetype: { id: sample, modeId: "sample-final" }, draft_task_id: "task_fixture", resolution: "fhd",
    }, "sample-final", true).body;
    expect(recheck(final, sample)).toEqual(final);
    expect(() => recheck(final, key)).toThrow();
    expect(() => recheck({ ...final, prompt: "unexpected" }, sample)).toThrow();
  });

  it("样片继承三个入口、只出 hd，转正片只交样片号和目标清晰度", () => {
    const profile = getArchetypeById(sample);
    expect(profile?.sampleOf?.parentId).toBe(key);
    expect(profile?.sampleOf?.spec.finalResolutions).toEqual(["fhd", "hd"]);
    for (const [mode, inputs] of [
      ["t2v", {}], ["i2v", { image_urls: [REF] }], ["v2v", { video_urls: [clip] }],
    ] as const) {
      const controls = profile!.modes.find((item) => item.id === mode)!.params;
      expect(controls.find((item) => item.key === "resolution")?.options.map((item) => item.value)).toEqual(["hd"]);
      const draft = buildBody(row(sample), mode === "t2v" ? "text_to_video" : "image_to_video", inputs, mode, true).body;
      expect(draft).toMatchObject({ model: key, mode, resolution: "hd", draft: true, ...inputs });
    }
    for (const resolution of ["hd", "fhd"]) {
      const final = buildBody(row(sample), "text_to_video", {
        archetype: { id: sample, modeId: "sample-final" }, draft_task_id: "task_fixture",
        resolution, duration: 17, audio: false, nsfw_check: true, safety_tolerance: 0,
      }, "sample-final", true).body;
      expect(final).toEqual({ model: key, draft_from_task_id: "task_fixture", resolution });
    }
    expect(() => buildBody(row(sample), "text_to_video", { resolution: "fhd" }, "t2v", true)).toThrow();
    expect(() => buildBody(row(sample), "text_to_video", { draft_task_id: "task_fixture" }, "t2v", true)).toThrow();
  });
});
