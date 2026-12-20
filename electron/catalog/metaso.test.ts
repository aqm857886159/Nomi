import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { applyRequestTransformSync, validateRequestTransformSync } from "../tasks/requestTransforms";
import { METASO_VIDEO_MAPPING_IDS, METASO_VIDEO_MODELS } from "./metasoVideos";
import { bindIdempotencyKey, deriveWireIdempotencyKey } from "../shared/generationIdempotencyKey";
import { builtinVendorSeed } from "./builtinVendorSeeds";
import { parseMetasoErrorEnvelope } from "./metasoAccounting";
import { applyBuiltinSeeds } from "./seedBuiltins";
import { METASO_VENDOR_SEED, fetchMetasoAvailableModels, metasoGet } from "./metasoVendor";
import { credentialProbePlan } from "./credentialProbePolicy";
import { priceFromSnapshot, quoteFinalRequest } from "../ai/onboarding/vendorPricePreview";
import { parsePriceSnapshot } from "./priceSnapshotShape";
import priceSnapshotJson from "./priceSnapshot.json";

const video = "metaso-minimax-h3-content";
const context = { baseUrl: "" };
const sample = { prompt: "清晨茶园，镜头缓慢向前", duration: 4, resolution: "480p", ratio: "16:9" };
function transform(name: string, input: unknown) {
  validateRequestTransformSync(name, input, context);
  const result = applyRequestTransformSync(name, input, context);
  validateRequestTransformSync(name, result, context);
  expect(applyRequestTransformSync(name, result, context)).toStrictEqual(result);
  return result;
}

describe("Metaso H3", () => {
  it("registers synchronous validation and produces the approved video request", () => {
    expect(transform(video, sample)).toStrictEqual({
      model: "MiniMax-H3", content: [{ type: "text", text: sample.prompt }], ratio: "16:9", duration: 4,
      resolution: "480p", fast_mode: false, context_ir_enabled: false, generate_audio: true, generate_tail_frame: false, aigc_watermark: false,
    });
    expect(builtinVendorSeed("metaso")?.credentialProbe).toMatchObject({ cost: "free", successPath: "balance" });
  });
});

const refine = "metaso-h3-context-ir-content";
const regenerate = "metaso-h3-regeneration-body";
const image = "metaso-h3-image-body";
const refs = (n: number) => Array.from({ length: n }, (_, i) => `https://example.invalid/${i}`);
const frames = { first_frame_url: "mm_file://first", last_frame_url: "mm_file://last" };
const base = { type: "video_url", role: "base_video", video_url: { url: "mm_file://base" } };
const promptPart = { type: "text", text: "茶园" };

function rejects(name: string, body: unknown) {
  expect(() => validateRequestTransformSync(name, body, context)).toThrow();
  expect(() => applyRequestTransformSync(name, body, context)).toThrow();
}

it.each([
  ["context_ir_enabled", "context_ir_enabled"],
  ["generate_audio", "generate_audio"],
  ["fast_mode", "fast_mode"],
  ["generate_tail_frame", "generate_tail_frame"],
  ["return_last_frame", "generate_tail_frame"],
  ["aigc_watermark", "aigc_watermark"],
  ["watermark", "aigc_watermark"],
] as const)(
  "admits only JSON booleans for %s", (inputKey, wireKey) => {
    for (const value of ["false", "true", 0, 1, null]) rejects(video, { ...sample, [inputKey]: value });
    for (const value of [true, false]) expect(transform(video, { ...sample, [inputKey]: value })).toMatchObject({ [wireKey]: value });
  },
);

it("checks case, integer duration, ratios and callback exclusion on both passes", () => {
  for (const resolution of ["480p", "512p", "768P", "1080p", "2K"]) {
    const duration = resolution === "2K" ? 15 : 30;
    expect(transform(video, { ...sample, resolution, duration })).toMatchObject({ resolution, duration });
    rejects(video, { ...sample, resolution, duration: duration + 1 });
  }
  for (const bad of [{ resolution: "768p" }, { resolution: "2k" }, { ratio: "adaptive" }, { ratio: "3:2" },
    { duration: 3 }, { duration: 4.1 }, { duration: "4" }, { prompt: "" }, { content: [] }, { content: null },
    { content: [promptPart, base] }, { content: [promptPart, { ...base, role: "first_frame" }] }]) rejects(video, { ...sample, ...bad });
  for (const [name, valid] of [[video, sample], [refine, { prompt: "x", duration: 4 }],
    [regenerate, { source_task_id: "id" }], [image, { prompt: "x" }]] as const) {
    rejects(name, { ...valid, callback_url: "https://example.invalid" });
  }
});

it("counts frames, mixed references and supplied durations without mutating inputs", () => {
  const mixed = Object.freeze({ ...sample, ratio: undefined, ...frames, reference_image_urls: refs(7) });
  expect(transform(video, mixed)).toMatchObject({ ratio: "adaptive", content: [
    { type: "text", text: sample.prompt },
    { type: "image_url", image_url: { url: frames.first_frame_url }, role: "first_frame" },
    { type: "image_url", image_url: { url: frames.last_frame_url }, role: "last_frame" },
    ...refs(7).map(url => ({ type: "image_url", image_url: { url }, role: "reference_image" })),
  ] });
  const multimodal = { ...sample, reference_image_urls: refs(9), reference_video_urls: refs(3), reference_audio_urls: refs(3),
    reference_video_durations: [5, 5, 5], reference_audio_durations: [7, 6, 2] };
  expect(transform(video, multimodal)).toHaveProperty("content.length", 16);
  for (const bad of [{ ...mixed, reference_image_urls: refs(8) }, { ...frames, reference_audio_urls: refs(1) },
    { ...frames, reference_video_urls: refs(1) }, { last_frame_url: "mm_file://last" }, { reference_image_urls: refs(10) },
    { reference_audio_urls: refs(1) }, { reference_video_urls: refs(4) },
    { reference_image_urls: refs(1), reference_audio_urls: refs(4) }, { ...multimodal, reference_video_durations: [9, 5, 2] },
    { ...multimodal, reference_audio_durations: [6, 5, 5] }]) rejects(video, { ...sample, ...bad });
});

it("isolates prompt enhancement and validates prebuilt text and media", () => {
  const input = { content: [promptPart], duration: 30, ratio: "16:9" };
  expect(transform(refine, input)).toEqual({ model: "MiniMax-H3", ...input });
  for (const extra of [{ resolution: "2K" }, { duration: 31 }, { duration: 3 }, { ratio: "adaptive" }, { fast_mode: false }, { fast_mode: true }]) {
    rejects(refine, { ...input, ...extra });
  }
});

it("requires exactly one source and validates 768P metadata before regeneration", () => {
  const task = { source_task_id: "a" };
  const file = { content: [promptPart, base] };
  const metadata = { hasAudio: true, width: 768, height: 1344, fps: 24, frameCount: 362, durationSeconds: 15 };
  expect(transform(regenerate, { ...file, source_video_metadata: metadata }))
    .toEqual({ model: "MiniMax-H3", resolution: "2K", ...file, aigc_watermark: false });
  for (const bad of [{}, { ...task, ...file }, { ...task, base_video_url: "a" }, { ...task, fast_mode: false }, { ...task, fast_mode: true },
    { ...task, aigc_watermark: 1 }, { ...task, watermark: 1 }, { ...task, resolution: "768P" }, { source_task_id: " " },
    ...[[promptPart], [base], [base, promptPart], [promptPart, base, base]].map(content => ({ content }))]) rejects(regenerate, bad);
  for (const invalid of [{ hasAudio: false }, { fps: 25 }, { width: 767 }, { height: 1333 }, { width: 1024 },
    { height: 736 }, { frameCount: 106 }, { frameCount: 108 }, { frameCount: 363 }, { durationSeconds: 15.1 }]) {
    rejects(regenerate, { ...file, source_video_metadata: { ...metadata, ...invalid } });
  }
});

it("encodes flat image references, accepts all presets and omits PNG compression", () => {
  const input = { prompt: " 茶园 ", images: refs(3), output_format: "png", output_compression: "ignored" };
  expect(transform(image, input)).toEqual({ model: "MiniMax-H3-Image", prompt: "茶园", images: refs(3).map(image_url => ({ image_url })),
    output_format: "png", size: "2560x1440", enhance_prompt: true });
  for (const size of ["1024x640", "5000x4000", "3000x1000", "1000x3000"]) {
    expect(transform(image, { ...input, custom_size: size, resolution: "4K" })).toMatchObject({ size });
  }
  expect(applyRequestTransformSync(image, { prompt: "茶园" }, {
    baseUrl: "",
    request: { kind: "text_to_image", prompt: "茶园", extras: { custom_size: "900x900" } },
  })).toMatchObject({ size: "900x900" });
  for (const aspect_ratio of ["1:1", "16:9", "9:16", "4:3", "3:4", "3:2", "2:3", "21:9", "3:1", "1:3"]) {
    for (const resolution of ["1K", "2K", "4K"]) expect(transform(image, { ...input, aspect_ratio, resolution })).toHaveProperty("size");
  }
  expect(transform(image, { ...input, aspect_ratio: "16:9", resolution: "4K" })).toMatchObject({ size: "5472x3072" });
  for (const output_format of ["jpeg", "jpg", "webp"]) {
    for (const output_compression of [0, 100]) expect(transform(image, { prompt: "茶".repeat(2000), output_format, output_compression }))
      .toMatchObject({ output_format, output_compression });
  }
  for (const extra of [{ prompt: " " }, { prompt: "x".repeat(2001) }, { images: refs(4) }, { images: [{ image_url: { url: "x" } }] },
    { images: [], mode: "edit" }, { enhance_prompt: "true" }, { output_format: "gif" }, { output_compression: "95" },
    { output_compression: 101 }, { output_compression: -1 }, { output_compression: 1.1 },
    ...["0x1024", "1024x639", "5001x4000", "3001x1000", "999x3000", "3:2", "1.2x4096"].map(size => ({ size }))]) {
    rejects(image, { prompt: "x", ...extra });
  }
});

const seededCatalog = applyBuiltinSeeds({ version: 3, vendors: [], models: [], mappings: [], apiKeysByVendor: {} }, "seed").state;
const metasoSnapshot = parsePriceSnapshot(priceSnapshotJson).vendors.metaso!;

function quoteVideo(extras: Record<string, unknown>, kind: "text_to_video" | "image_to_video" = "text_to_video") {
  return quoteFinalRequest({ vendorKey: "metaso", request: { kind, prompt: "", extras } }, seededCatalog);
}

it.each([
  [15, 5, false, 153], [15, 6, false, 157.37], [15, 5, true, 161.74], [15, 6, true, 166.11],
  [16, 5, false, 326.4], [16, 6, false, 330.77], [16, 5, true, 335.14], [16, 6, true, 339.51],
] as const)("quotes %is with %i images and enhancement %s via single pricing owner", (duration, inputImageCount, contextIrEnabled, credits) => {
  const result = quoteVideo({
    modelKey: "MiniMax-H3",
    modeId: "ref",
    resolution: "768P",
    duration,
    archetypeInput: { reference_image_urls: refs(inputImageCount) },
    context_ir_enabled: contextIrEnabled,
  }, "image_to_video");
  expect(result).toMatchObject({
    kind: "estimate",
    origin: "snapshot",
    unit: "credits",
    asOf: "2026-12-15",
    vendorName: "秘塔 AI",
  });
  if (result?.kind === "estimate") {
    expect(result.usd).toBeUndefined();
    expect(result.credits).toBeCloseTo(credits, 2);
    expect(result.durationMultiplier).toEqual(duration > 15 ? { afterSeconds: 15, multiplier: 2 } : undefined);
  }
});

it("quotes all Metaso rates, unknown reasons, strict empty-prompt counterexamples, and parses the error envelope", () => {
  const q480 = quoteVideo({ modelKey: "MiniMax-H3", resolution: "480p", duration: 4, generate_audio: false });
  expect(q480).toMatchObject({ kind: "estimate", unit: "credits", asOf: "2026-12-15", vendorName: "秘塔 AI" });
  if (q480?.kind === "estimate") {
    expect(q480.usd).toBeUndefined();
    expect(q480.credits).toBeCloseTo(27.28, 2);
  }

  const q2k15 = quoteVideo({ modelKey: "MiniMax-H3", resolution: "2K", duration: 15 });
  expect(q2k15).toMatchObject({ kind: "estimate", unit: "credits", credits: 255, asOf: "2026-12-15", vendorName: "秘塔 AI" });

  expect(quoteVideo({ modelKey: "MiniMax-H3", resolution: "2K", duration: 16 }))
    .toMatchObject({ kind: "unknown", asOf: "2026-12-15", vendorName: "秘塔 AI" });
  expect(priceFromSnapshot({
    vendorKey: "metaso", modelId: "MiniMax-H3", kind: "video", resolution: "2K", durationSec: 16, count: 1, referenceCount: 0,
  }, metasoSnapshot, "秘塔 AI")).toEqual({
    kind: "unknown", reason: "not-listed", asOf: "2026-12-15", vendorName: "秘塔 AI",
  });

  expect(quoteVideo({ modelKey: "MiniMax-H3", resolution: "480p", duration: 4, fast_mode: true }))
    .toMatchObject({ kind: "rough", basis: "flag-assumed", sourceReason: "not-listed", unit: "credits", credits: 27.28, asOf: "2026-12-15", vendorName: "秘塔 AI" });
  expect(quoteVideo({ modelKey: "MiniMax-H3", modeId: "ref", resolution: "480p", duration: 4, archetypeInput: { reference_video_urls: ["https://example.invalid/ref.mp4"] } }, "image_to_video"))
    .toMatchObject({ kind: "rough", basis: "input-media-assumed", sourceReason: "input-media", credits: 27.28, asOf: "2026-12-15", vendorName: "秘塔 AI" });
  expect(quoteVideo({ modelKey: "MiniMax-H3-Regeneration", source_task_id: "job-1" }))
    .toEqual({
      kind: "rough", mediaKind: "video", origin: "snapshot", basis: "auto-param-default", sourceReason: "auto-param",
      unit: "credits", credits: 34, asOf: "2026-12-20", source: "https://metaso.cn/api/h3/prices", vendorName: "秘塔 AI",
    });

  for (const imageRequest of [
    { kind: "text_to_image" as const, prompt: "", extras: { modelKey: "MiniMax-H3-Image", aspect_ratio: "16:9", resolution: "2K" } },
    { kind: "image_edit" as const, prompt: "", extras: { modelKey: "MiniMax-H3-Image", images: refs(2), aspect_ratio: "16:9", resolution: "2K" } },
  ]) {
    const imgQuote = quoteFinalRequest({ vendorKey: "metaso", request: imageRequest }, seededCatalog);
    expect(imgQuote).toMatchObject({ kind: "estimate", unit: "credits", asOf: "2026-12-15", vendorName: "秘塔 AI" });
    if (imgQuote?.kind === "estimate") {
      expect(imgQuote.usd).toBeUndefined();
      expect(imgQuote.credits).toBeCloseTo(4.37, 2);
    }
  }

  for (const [modelId, asOf] of [["happywan", "2026-12-16"], ["seedance-2.5", "2026-12-16"], ["MiniMax-H3-Regeneration", "2026-12-20"]]) {
    expect(priceFromSnapshot({ vendorKey: "metaso", modelId, kind: "video", resolution: "768P", durationSec: 5, count: 1, referenceCount: 0 }, metasoSnapshot, "秘塔 AI"))
      .toEqual({ kind: "unknown", reason: "not-listed", asOf, vendorName: "秘塔 AI" });
  }

  // 反例：即使带 preview 的 context.request.prompt === ""，validateRequestTransformSync 也必须严格拒绝空 prompt
  const previewContext = { baseUrl: "", request: { kind: "text_to_video" as const, prompt: "", extras: { ...sample } } };
  expect(() => validateRequestTransformSync(video, { ...sample, prompt: "" }, previewContext)).toThrow();
  expect(() => validateRequestTransformSync(image, { prompt: "" }, previewContext)).toThrow();
  expect(() => applyRequestTransformSync(video, { ...sample, content: [] }, previewContext)).toThrow();
  expect(() => applyRequestTransformSync(video, { ...sample, prompt: "" }, context)).toThrow();

  const error = { error: { type: "rate_limit_error", code: "limit", http_code: "429", message: "later" }, request_id: "trace" };
  expect(parseMetasoErrorEnvelope(error)).toEqual(error);
  const withoutCode = { request_id: "trace", error: { type: "server_error", message: "later", http_code: "503" } };
  expect(parseMetasoErrorEnvelope(withoutCode)).toEqual(withoutCode);
  expect(parseMetasoErrorEnvelope({})).toBeNull();
});

it("upgrades an existing catalog without changing APIMart or duplicating a mapping", () => {
  const seeded = applyBuiltinSeeds({ version: 3, vendors: [], models: [], mappings: [], apiKeysByVendor: {} }, "old").state;
  const key = METASO_VENDOR_SEED.key;
  seeded.vendors = seeded.vendors.filter(v => v.key !== key);
  seeded.models = seeded.models.filter(m => m.vendorKey !== key);
  seeded.mappings = seeded.mappings.filter(m => m.vendorKey !== key);
  const original = structuredClone(seeded);
  const upgraded = applyBuiltinSeeds(seeded, "now").state;
  expect(upgraded.vendors.slice(0, -1)).toStrictEqual(original.vendors);
  expect(upgraded.models.slice(0, -9)).toStrictEqual(original.models);
  expect(upgraded.mappings.slice(0, -17)).toStrictEqual(original.mappings);
  expect(applyBuiltinSeeds(upgraded, "later").changed).toBe(false);
  const originalVideo = upgraded.mappings.find(row => row.vendorKey === key && row.taskKind === "text_to_video")!;
  const tampered = structuredClone(upgraded);
  const videoRow = tampered.mappings.find(row => row.id === originalVideo.id)!;
  videoRow.abandon = { via: "poll-to-completion" };
  delete videoRow.delivery;
  videoRow.enabled = false;
  const repaired = applyBuiltinSeeds(tampered, "repair").state;
  expect(repaired.mappings.find(row => row.id === originalVideo.id))
    .toMatchObject({ delivery: "asynchronous", abandon: originalVideo.abandon, enabled: false });
  expect(credentialProbePlan(key)).toMatchObject({ kind: "seed-probe", cost: "free",
    probe: { request: { method: "GET", path: "/api/minimax/v2/credits/balance" }, successPath: "balance" } });
});

it("gates credentialed metasoGet requests through outbound origin guard and rejects non-official origins", async () => {
  let called = 0;
  const fetchImpl: typeof fetch = async () => {
    called += 1;
    return Response.json({ object: "list", data: [{ id: "MiniMax-H3", owned_by: "minimax" }] });
  };
  await expect(metasoGet({ apiKey: "metaso-loopback-test-key", fetchImpl }, "https://evil.example.invalid/api/minimax/v1/models"))
    .rejects.toThrow("Invalid API endpoint");
  await expect(metasoGet({
    apiKey: "metaso-loopback-test-key",
    fetchImpl,
    vendor: {
      key: "metaso",
      baseUrlHint: "https://evil.example.invalid",
      credentialBinding: { origin: METASO_VENDOR_SEED.baseUrl, confirmedAt: "2026-12-15T00:00:00.000Z" },
    },
  }, "/api/minimax/v1/models")).rejects.toThrow(/outbound-blocked-credential-origin/);
  expect(await fetchMetasoAvailableModels({
    apiKey: "metaso-loopback-test-key",
    fetchImpl,
    vendor: { key: "metaso", baseUrlHint: "https://evil.example.invalid" },
  })).toEqual({ status: "fetch-failed" });
  expect(called).toBe(0);
  expect(await fetchMetasoAvailableModels({ apiKey: "metaso-loopback-test-key", fetchImpl })).toEqual({
    status: "ok",
    models: [{ id: "MiniMax-H3", owned_by: "minimax" }],
  });
  expect(called).toBe(1);
});

it("keeps marketing/content/prices/metaso.json synchronized with priceSnapshot.json", () => {
  const site = JSON.parse(readFileSync(new URL("../../marketing/content/prices/metaso.json", import.meta.url), "utf8"));
  expect(site.checkedAt).toBe(metasoSnapshot.asOf);
  expect(site.unit).toBe(metasoSnapshot.unit);
  const h3 = metasoSnapshot.models["MiniMax-H3"];
  expect(h3.billing).toBe("per-unit");
  if (h3.billing !== "per-unit") throw new Error("Expected per-unit billing for MiniMax-H3");
  expect(site.models["minimax-h3"].longThresholdSeconds).toBe(h3.durationMultiplier?.afterSeconds);
  expect(site.models["minimax-h3"].longMultiplier).toBe(h3.durationMultiplier?.multiplier);
  const rows = site.models["minimax-h3"].rows as Array<{ id: string; resolution?: string; unit: string; credits: number; maxSeconds?: number }>;
  for (const [tier, rate] of Object.entries(h3.unitRates)) {
    const row = rows.find(item => item.unit === "second" && item.resolution?.toLowerCase() === tier);
    expect(row?.credits).toBe(rate);
    expect(row?.maxSeconds).toBe(h3.maxDurationByTier?.[tier]);
  }
  expect(rows.find(item => item.id === "minimax-h3-metaso-ref-image")?.credits).toBe(h3.inputImagePricing?.ratePerExtra);
  expect(rows.find(item => item.id === "minimax-h3-metaso-context-ir")?.credits).toBe(h3.flagSurcharges?.context_ir_enabled);
});

const newVideo = "metaso-video-content";
const generationCases = [
  ["happywan", ["480p", "720p", "1080p"], 2, 45, 50, 10, true],
  ["seedance-2.0-mini", ["480p", "720p"], 4, 15, 9, 3, false],
  ["seedance-2.0-fast", ["480p", "720p"], 4, 15, 9, 3, false],
  ["seedance-2.0", ["480p", "720p", "1080p", "4k"], 4, 15, 9, 3, false],
  ["seedance-2.5", ["480p", "720p", "1080p"], 4, 30, 30, 10, true],
] as const;

it.each(generationCases)("validates %s limits and keeps local estimates aligned with published tiers", (model, tiers, min, max, images, clips, audioOnly) => {
  const body = { ...sample, model };
  const site = JSON.parse(readFileSync(new URL("../../marketing/content/prices/metaso.json", import.meta.url), "utf8"));
  const entry = site.models[model.replace(".", "-")];
  expect(entry).toMatchObject({ minSeconds: min, maxSeconds: max, checkedAt: "2026-12-16" });
  expect(entry.longMultiplier).toBeUndefined();
  expect(entry.rows.map((row: { resolution: string }) => row.resolution)).toEqual(tiers);
  for (const { resolution, credits } of entry.rows) {
    for (const duration of [min, max]) {
      expect(transform(newVideo, { ...body, resolution, duration })).toMatchObject({ model, resolution, duration });
      const price = quoteVideo({ modelKey: model, resolution, duration });
      expect(price).toMatchObject({ kind: "estimate", unit: "credits", asOf: entry.checkedAt, source: entry.estimateUrl });
      if (price?.kind === "estimate") {
        expect(price.credits).toBeCloseTo(credits * duration, 2);
        expect(price.durationMultiplier).toBeUndefined();
      }
    }
  }
  for (const bad of [
    ...[min - 1, max + 1, 4.2, -1, "5"].map(duration => ({ duration })),
    ...["480P", "720P", "1080p", "4K", "4k"].filter(t => !tiers.some(v => v === t)).map(resolution => ({ resolution })),
    { ratio: "3:2" }, { callback_url: "x" }, { fast_mode: false }, { context_ir_enabled: false },
    { source_task_id: "x" }, { content: [promptPart, base] }, { generate_tail_frame: 1 }, { prompt: "" },
    { reference_image_urls: refs(images + 1) }, { reference_video_urls: refs(clips + 1) },
    { reference_image_urls: refs(1), reference_audio_urls: refs(clips + 1) },
    { reference_video_urls: refs(2), reference_video_durations: [max, 2] },
    { reference_image_urls: refs(1), reference_audio_urls: refs(2), reference_audio_durations: [2, max] },
    { first_frame_url: refs(2) }, { ...frames, last_frame_url: refs(2) },
  ]) rejects(newVideo, { ...body, ...bad });
  expect(transform(newVideo, { ...body, ...frames, return_last_frame: true })).toMatchObject({ ratio: "16:9", generate_tail_frame: true });
  for (const role of ["image", "video", "audio"]) {
    for (const frame of [frames, { first_frame_url: frames.first_frame_url }, { last_frame_url: frames.last_frame_url }]) {
      rejects(newVideo, { ...body, ...frame, [`reference_${role}_urls`]: refs(1) });
    }
  }
  const seconds = [...Array(clips - 1).fill(2), max - 2 * (clips - 1)];
  expect(transform(newVideo, {
    ...body, ratio: "adaptive", reference_image_urls: refs(images), reference_video_urls: refs(clips),
    reference_audio_urls: refs(clips), reference_video_durations: seconds, reference_audio_durations: seconds,
  })).toHaveProperty("content.length", images + clips * 2 + 1);
  const audio = { ...body, reference_audio_urls: refs(1) };
  if (audioOnly) expect(transform(newVideo, audio)).toHaveProperty("content.1.role", "reference_audio");
  else rejects(newVideo, audio);
  if (model !== "happywan") {
    for (const bad of [{ last_frame_url: frames.last_frame_url }, { ratio: "adaptive" }, { aigc_watermark: true }, { model_parameters: {} }]) {
      rejects(newVideo, { ...body, ...bad });
    }
    expect(transform(newVideo, { ...body, aigc_watermark: false })).toEqual({
      model, duration: 4, ratio: "16:9", resolution: "480p", generate_tail_frame: false, content: [{ type: "text", text: body.prompt }],
    });
  }
  const preview = { ...context, request: { kind: "text_to_video" as const, prompt: "", extras: { modelKey: model } } };
  expect(() => validateRequestTransformSync(newVideo, { ...body, prompt: "" }, preview)).toThrow();
  expect(applyRequestTransformSync(newVideo, { ...body, prompt: "" }, preview)).toHaveProperty("content.0.text", "…");
  for (const extras of [{ callback_url: "x" }, { fast_mode: true }, { reference_video_durations: [max + 1] }]) {
    expect(() => validateRequestTransformSync(newVideo, body, { ...context, request: { ...preview.request, extras } })).toThrow();
  }
});

it("matches the certification manifest and derives bounded wire keys for every video mapping", () => {
  const mappings = METASO_VIDEO_MODELS.flatMap(row => row.mappings);
  expect(mappings.map(row => row.id)).toEqual(METASO_VIDEO_MAPPING_IDS);
  for (const { id, create } of mappings) {
    expect(create.idempotency?.header).toBe("Idempotency-Key");
    const key = deriveWireIdempotencyKey(bindIdempotencyKey(id.repeat(10)));
    expect(key.length).toBeGreaterThan(0);
    expect(key.length).toBeLessThanOrEqual(128);
  }
});

it("supports a standalone HappyWan last frame and normalizes its nested parameters", () => {
  const body = { model: "happywan", duration: 5, prompt: "test" };
  expect(transform(newVideo, body)).toEqual({
    model: body.model, content: [{ type: "text", text: body.prompt }], duration: 5, ratio: "adaptive", resolution: "720p",
    generate_tail_frame: false, aigc_watermark: false, model_parameters: { generate_audio: true, output_format: "mp4" },
  });
  for (const seed of [0, 2147483647]) {
    const controls = { generate_audio: false, seed, output_format: "mp4" };
    const input = { ...body, last_frame_url: frames.last_frame_url, ratio: "4:3", watermark: true };
    const result = transform(newVideo, { ...input, ...controls });
    expect(result).toEqual(transform(newVideo, { ...input, model_parameters: controls }));
    expect(result).toMatchObject({ ratio: "4:3", aigc_watermark: true, model_parameters: controls });
    expect(result).toHaveProperty("content.1.role", "last_frame");
  }
  for (const model_parameters of [null, { output_format: "mov" }, { generate_audio: 1 }, { seed: -1 }, { seed: 1.1 },
    { seed: 2147483648 }, { seed: "0" }, { callback_url: "x" }, { unknown: true }]) rejects(newVideo, { ...body, model_parameters });
  expect(transform(newVideo, {
    ...body, generate_audio: undefined, output_format: undefined,
    model_parameters: { generate_audio: undefined, seed: 42 },
  })).toMatchObject({ model_parameters: { generate_audio: true, output_format: "mp4", seed: 42 } });
  rejects(newVideo, { ...body, content: [promptPart, promptPart] });
  rejects(newVideo, { ...body, reference_audio_urls: refs(1), reference_audio_durations: [1] });
});
