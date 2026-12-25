import { describe, expect, it } from "vitest";
import { buildHttpRequest, buildTemplateContext } from "../ai/requestPipeline";
import { getArchetypeById } from "../shared/modelArchetypes/builtInCatalog";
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
    t2v: { model: "kling-v4", fields: ["model", "prompt", "aspect_ratio", "resolution", "duration"], values: { duration: 5 } },
    i2v: { model: "kling-v4", fields: ["model", "prompt", "resolution", "duration", "first_frame_image"] },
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
    // 时长 / 清晰度 / 声音都由供应商固定，只有可选比例。
    t2v: { model: "muse-video-ext", fields: ["model", "prompt"] },
    i2v: { model: "muse-video-ext", fields: ["model", "prompt", "image_urls"] },
  },
  "flux-3-video": {
    t2v: { model: "flux-3-video", fields: ["model", "prompt", "aspect_ratio", "resolution", "duration", "audio"], values: { audio: true } },
    i2v: { model: "flux-3-video", fields: ["model", "prompt", "aspect_ratio", "resolution", "duration", "audio", "image_urls"] }, // 官方：有图时 aspect_ratio 仍可传（auto 跟随首图）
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

describe("Gemini Omni 1.2：多图参考和首尾帧的边界", () => {
  it("多图参考带 omni_reference_task_type=reference；Flash 与 Ext 都有首尾帧；首尾帧最长 10 秒", () => {
    const flash = getArchetypeById("gemini-omni-1.2-flash")!;
    const ext = getArchetypeById("gemini-omni-1.2-flash-ext")!;
    expect(flash.modes.find((mode) => mode.id === "reference")?.fixedParams).toEqual({ omni_reference_task_type: "reference" });
    expect(ext.modes.map((mode) => mode.id)).toEqual(["t2v", "i2v", "firstlast", "reference"]);
    const firstlast = flash.modes.find((mode) => mode.id === "firstlast")!;
    expect(firstlast.params.find((param) => param.key === "duration")?.max).toBe(10);
    expect(flash.modes.find((mode) => mode.id === "i2v")!.params.find((param) => param.key === "duration")?.max).toBe(15);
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
  "grok-imagine-image-2.0": 10, "grok-imagine-2.0-ext": 12,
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
          expect(control?.options.map((option) => option.value)).toEqual(Array.from({ length: max }, (_, i) => i + 1));
          expect(render().n).toBe(1);
          expect(render(2).n).toBe(2);
          expect(render(max).n).toBe(max);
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
