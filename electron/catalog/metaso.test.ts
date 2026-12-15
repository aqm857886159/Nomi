import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { applyRequestTransformSync, validateRequestTransformSync } from "../tasks/requestTransforms";
import { builtinVendorSeed } from "./builtinVendorSeeds";
import { parseMetasoErrorEnvelope } from "./metasoAccounting";
import { METASO_PRICING, estimateMetasoLocalCredits } from "./metasoPricingData";
import { applyBuiltinSeeds } from "./seedBuiltins";
import { METASO_VENDOR_SEED, fetchMetasoAvailableModels, metasoGet } from "./metasoVendor";
import { credentialProbePlan } from "./credentialProbePolicy";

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

it.each([
  [15, 5, false, 153], [15, 6, false, 157.37], [15, 5, true, 161.74], [15, 6, true, 166.11],
  [16, 5, false, 326.4], [16, 6, false, 335.14], [16, 5, true, 335.14], [16, 6, true, 343.88],
] as const)("prices %is with %i images and enhancement %s", (duration, inputImageCount, contextIrEnabled, credits) => {
  const result = estimateMetasoLocalCredits({ model: "MiniMax-H3", resolution: "768P", duration, inputImageCount, contextIrEnabled });
  expect(result).toMatchObject({ credits, unit: "credits", snapshotDate: "2026-12-15", doubleDurationApplied: duration > 15 });
  expect(result?.tip?.zh).toBe(duration > 15 ? "超过 15 秒整条按双倍计" : undefined);
});

it("keeps unknown rates unknown and parses the error envelope", () => {
  const videoInput = { model: "MiniMax-H3", resolution: "480p", duration: 4 };
  expect(estimateMetasoLocalCredits({ ...videoInput, generate_audio: false })?.credits).toBe(27.28);
  expect(estimateMetasoLocalCredits({ ...videoInput, refVideoSeconds: 2 })?.credits).toBe(40.92);
  expect(estimateMetasoLocalCredits({ ...videoInput, fast_mode: true })).toBeNull();
  for (const model of ["happywan", "seedance-2.5", "MiniMax-H3-Regeneration"]) expect(estimateMetasoLocalCredits({ model })).toBeNull();
  expect(estimateMetasoLocalCredits({ model: "MiniMax-H3-Regeneration", outputVideoSeconds: 5, inputVideoSeconds: 4, inputImageCount: 6 })?.credits).toBe(65.57);
  expect(estimateMetasoLocalCredits({ model: "MiniMax-H3-Context-IR" })?.credits).toBe(8.74);
  expect(estimateMetasoLocalCredits({ model: "MiniMax-H3-Image" })?.credits).toBe(4.37);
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
  expect(upgraded.models.slice(0, -4)).toStrictEqual(original.models);
  expect(upgraded.mappings.slice(0, -7)).toStrictEqual(original.mappings);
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

it("keeps marketing/content/prices/metaso.json synchronized with METASO_PRICING", () => {
  const site = JSON.parse(readFileSync(new URL("../../marketing/content/prices/metaso.json", import.meta.url), "utf8"));
  expect(site.checkedAt).toBe(METASO_PRICING.snapshotDate);
  expect(site.unit).toBe(METASO_PRICING.unit);
  expect(site.longThresholdSeconds).toBe(METASO_PRICING.longThreshold);
  const rows = site.models["minimax-h3"].rows as Array<{ id: string; resolution?: string; unit: string; credits: number; maxSeconds?: number }>;
  for (const [res, hundredths] of Object.entries(METASO_PRICING.generation)) {
    const row = rows.find(item => item.unit === "second" && item.resolution === res);
    expect(row?.credits).toBe(hundredths / 100);
    expect(row?.maxSeconds).toBe(res === "2K" ? 15 : 30);
  }
  expect(rows.find(item => item.id === "minimax-h3-metaso-ref-image")?.credits).toBe(METASO_PRICING.image / 100);
  expect(rows.find(item => item.id === "minimax-h3-metaso-context-ir")?.credits).toBe(METASO_PRICING.contextIr / 100);
  expect(rows.find(item => item.id === "minimax-h3-metaso-regeneration")?.credits).toBe(METASO_PRICING.regeneration / 100);
});
