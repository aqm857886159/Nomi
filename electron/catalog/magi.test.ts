import { afterAll, describe, expect, it, vi } from "vitest";
import { driveEngineA, installFetchCapture } from "../parity/generationParityTestUtils";

const rootDir = await vi.hoisted(async () => (await import("../../scripts/_test-temp.mjs")).makeTempDir("nomi-magi-"));
vi.mock("electron", async () => (await import("../parity/parityElectronMock")).electronStub(rootDir));
vi.mock("../capabilityCore/rendererBridge", () => ({ requestRendererDecision: async () => ({ confirmed: true }), requestRenderer: async () => ({}) }));
import { makeApiKeyRecordFromPlain } from "./secrets";
import { readCatalog } from "./catalogStore";
import { buildWorld } from "../../tests/world";
import { renderFinalPriceRequest } from "../ai/onboarding/vendorPriceRequest";
import { quoteFinalRequest } from "../ai/onboarding/vendorPricePreview";
import { getArchetypeById } from "../shared/modelArchetypes/builtInCatalog";
import i18n from "../../src/i18n";
import { sendCostPillText, type PriceTranslate } from "../../src/workbench/generationCanvas/spend/sendCostFormat";
import { priceRequest } from "../../src/workbench/generationCanvas/spend/useNodePricePreview";
import { buildCatalogTaskRequest } from "../../src/workbench/generationCanvas/runner/catalogTaskActions";
import { resolveGenerationReferences } from "../../src/workbench/generationCanvas/runner/generationReferenceResolver";
import type { GenerationCanvasNode } from "../../src/workbench/generationCanvas/model/generationCanvasTypes";

const capture = installFetchCapture();
const now = "2026-12-31T00:00:00Z";
const world = buildWorld({
  rootDir, projects: [],
  encryptedApiKeys: Object.fromEntries(["apimart", "kie"].map(key => [key, makeApiKeyRecordFromPlain(`sk-parity-${key}`, key, true, now, now)])),
});
const restore = world.activate();
afterAll(() => { capture.restore(); restore(); world.cleanup(); });
const catalog = readCatalog();
const prompt = "A paper boat crosses the lake.";
const position = { x: 0, y: 0 };
function asset(id: string, type: "image" | "video" | "audio", durationSeconds?: number): GenerationCanvasNode {
  const ext = { image: "jpg", video: "mp4", audio: "wav" }[type];
  return { id, kind: "asset", title: id, position, meta: {}, result: {
    id, type, assetId: id, createdAt: 1, url: `https://example.com/${id}.${ext}`, durationSeconds,
  } };
}
const a = asset("first", "image");
const b = asset("last", "image");
const clip = asset("camera", "video", 5.4);
const pan = asset("pan", "video", 2.4);
const sound = asset("ambient", "audio", 25);
const urls = (...assets: GenerationCanvasNode[]) => assets.map(n => n.result!.url);

describe.each([
  ["apimart", "magi-2", "magi-2", 0.4],
  ["apimart", "magi-2.5", "magi-2.5", 0.75],
  ["kie", "magi-2/text-to-video", "magi-2-kie", 0.44],
  ["kie", "magi-2-5/text-to-video", "magi-2-5-kie", 0.75],
] as const)("%s %s", (vendorKey, modelKey, id, total) => {
  const kie = vendorKey === "kie";
  const newer = id.includes("5");
  const profile = getArchetypeById(id)!;
  function build(modeId: string, sources: GenerationCanvasNode[], params = {}) {
    const target: GenerationCanvasNode = {
      id: "target", kind: "video", title: "", position, prompt,
      meta: { modelVendor: vendorKey, modelKey, archetype: { id, modeId, modeChosenBy: "human" }, ...params },
    };
    const nodes = [...sources, target];
    const edges = sources.map(({ id: source }, order) => ({
      id: "e" + order, source, target: target.id, order, mode: "reference" as const,
    }));
    const graph = { nodes, edges };
    const references = resolveGenerationReferences(target, graph);
    expect(references.archetypeMode?.mode.id).toBe(modeId);
    const { request } = buildCatalogTaskRequest(target, { references });
    const rendered = renderFinalPriceRequest({ vendorKey, request }, catalog);
    if (!rendered || !("body" in rendered)) throw Error(JSON.stringify({ rendered, request }));
    const preview = priceRequest(target, graph);
    expect(preview).toBeTruthy();
    const price = quoteFinalRequest(preview!, catalog);
    expect(price).toEqual(quoteFinalRequest({ vendorKey, request }, catalog));
    return { body: rendered.body, price, request };
  }
  const common = { prompt, duration: 5, generate_audio: true, ...(kie ? newer ? { enhance_prompt: true, watermark: false } : {} : { nsfw_check: false }) };
  const expected = (mode: string, fields: object) => kie
    ? { model: modelKey.replace("text-to-video", mode + "-to-video"), input: { ...common, ...fields } }
    : { model: modelKey, ...common, ...fields };
  it("omits fixed resolution and exposes the documented ranges", () => {
    for (const mode of profile.modes) {
      expect(mode.params.map(p => p.key)).not.toContain("resolution");
      expect(mode.params.find(p => p.key === "duration")).toMatchObject({ min: 4, max: 30, defaultValue: 5, step: 1 });
      expect(mode.params.find(p => p.key === "seed")?.max).toBe(kie && newer ? 4294967295 : 2147483647);
    }
    expect(profile.modes[2]!.slots.map(s => s.max)).toEqual(newer ? [50, 10, 10] : [10, 5, 5]);
  });
  it("serializes text defaults", () => {
    const { body, price } = build("t2v", []);
    expect(body).toEqual(expected("text", { aspect_ratio: "16:9" }));
    expect(price).toMatchObject({ kind: "estimate", usd: kie && !newer ? 0.44 : 0.4 });
  });
  it("serializes ordered frames without reference routing", () => {
    const { body } = build("i2v", [a, b]);
    expect(body).toEqual(expected("image", kie ? { first_frame_url: a.result!.url, last_frame_url: b.result!.url }
      : newer ? { image_urls: urls(a, b) } : { first_frame_image: a.result!.url, last_frame_image: b.result!.url, aspect_ratio: "auto" }));
  });
  it("keeps an image-only reference distinct from a frame", () => {
    expect(build("ref", [a]).body).toEqual(expected("reference", { aspect_ratio: "16:9",
      ...(kie ? { reference_image_urls: urls(a) } : { omni_reference_task_type: "reference", image_urls: urls(a) }) }));
  });
  it("charges only 2.5 for 5.4 + 2.4 → 5 + 2 seconds and excludes audio", () => {
    const { body, price } = build("ref", [a, clip, pan, sound]);
    expect(body).toEqual(expected("reference", { aspect_ratio: "16:9", ...(kie
      ? { reference_image_urls: urls(a), reference_video_urls: urls(clip, pan), reference_audio_urls: urls(sound) }
      : { omni_reference_task_type: "reference", image_urls: urls(a), video_urls: urls(clip, pan), audio_urls: urls(sound) }) }));
    expect(price).toMatchObject({ kind: "estimate", usd: total });
    const credits = kie ? (newer ? 150 : 88) : (newer ? 7.5 : 4);
    expect(price).toMatchObject({ credits });
    if (price?.kind === "estimate") {
      for (const locale of ["zh-CN", "en"]) {
        const t = i18n.getFixedT(locale) as unknown as PriceTranslate;
        expect(sendCostPillText(price, locale, "credits", t)).toContain(String(credits));
      }
    }
  });
  it("does not quote an unmeasured billable input as free", () => {
    const { price } = build("ref", [asset("unknown", "video")]);
    expect(price?.kind).toBe(newer ? "unknown" : "estimate");
  });
  it("sends the chosen controls and never sends unsupported fields", () => {
    const params = {
      duration: 30, seed: 0, generate_audio: false, resolution: "720p",
      aspect_ratio: kie && newer ? "adaptive" : "21:9",
      ...(kie && newer ? { watermark: true, enhance_prompt: false } : {}),
      ...(!kie ? { nsfw_check: true, ...(!newer ? { enhance_prompt: "false" } : {}) } : {}),
    };
    const { body } = build("t2v", [], params);
    expect(body).toEqual(expected("text", {
      duration: 30, seed: 0, generate_audio: false, aspect_ratio: params.aspect_ratio,
      ...(kie && newer ? { watermark: true, enhance_prompt: false } : {}),
      ...(!kie ? { nsfw_check: true, ...(!newer ? { enhance_prompt: false } : {}) } : {}),
    }));
  });
  it("keeps reference audio independent of output sound and input video billing", () => {
    const { body, price } = build("ref", [sound], { generate_audio: false });
    expect(body).toEqual(expected("reference", { generate_audio: false, aspect_ratio: "16:9",
      ...(kie ? { reference_audio_urls: urls(sound) } : { omni_reference_task_type: "reference", audio_urls: urls(sound) }) }));
    expect(price).toMatchObject({ kind: "estimate", usd: kie && !newer ? 0.44 : 0.4 });
  });
  it("checks exact clip lengths before billing", () => {
    expect(() => build("ref", [asset("short", "video", 1.99)])).toThrow(/2/);
    if (kie || newer) expect(() => build("ref", [asset("long", "video", 28), pan])).toThrow(/30/);
  });
  it("preserves the full reference capacity", () => {
    const images = Array.from({ length: newer ? 50 : 10 }, (_, i) => asset("picture" + i, "image"));
    const videos = Array.from({ length: newer ? 10 : 5 }, (_, i) => asset("clip" + i, "video", 3));
    const audio = Array.from({ length: videos.length }, (_, i) => asset("track" + i, "audio", 3));
    const { body } = build("ref", [...images, ...videos, ...audio]);
    expect(() => build("ref", [...images, a])).toThrow();
    expect(() => build("ref", [...videos, clip])).toThrow();
    expect(() => build("ref", [...audio, sound])).toThrow();
    expect(body).toEqual(expected("reference", {
      aspect_ratio: "16:9", ...(kie ? {
        reference_image_urls: urls(...images), reference_video_urls: urls(...videos), reference_audio_urls: urls(...audio),
      } : {
        omni_reference_task_type: "reference", image_urls: urls(...images), video_urls: urls(...videos), audio_urls: urls(...audio),
      }),
    }));
  });
  it("uses measured playback time even when the serialized URL escapes spaces", () => {
    const { price } = build("ref", [asset("camera one", "video", 5.4), asset("camera two", "video", 2.6)]);
    expect(price).toMatchObject({ kind: "estimate", usd: newer ? 0.8 : total });
  });
  it("does not quote invalid output seconds as a vendor charge", () => {
    const { request } = build("t2v", []);
    for (const duration of [3, 4.5, 31]) {
      const invalid = { ...request, extras: { ...request.extras, duration } };
      expect(quoteFinalRequest({ vendorKey, request: invalid }, catalog)?.kind).toBe("unknown");
    }
  });
  it("applies the prompt limit after projection", () => {
    const { request } = build("t2v", []);
    const max = kie && newer ? 20000 : 15000;
    const render = (length: number) => renderFinalPriceRequest({ vendorKey, request: { ...request, prompt: "a".repeat(length) } }, catalog);
    expect(render(max)).toHaveProperty("body");
    expect(render(max + 1)).toHaveProperty("reason");
  });
  it("matches the quoted body at the runtime HTTP boundary", async () => {
    for (const [mode, assets] of [["t2v", []], ["i2v", [a, b]], ["ref", [a, clip, pan, sound]], ["ref", [sound]]] as const) {
      const { request, body } = build(mode, [...assets]);
      const record = await driveEngineA(capture, { vendorKey, kind: request.kind, prompt, extras: request.extras! });
      expect(record.failure).toBeUndefined();
      expect(record.request).toMatchObject({
        method: "POST", path: kie ? "/api/v1/jobs/createTask" : "/v1/videos/generations",
      });
      expect(record.request?.body).toEqual(body);
    }
  });
});

it("rejects three frames on a direct APIMart 2.5 request and permits the same reference images", () => {
  const modelKey = "magi-2.5";
  const render = (modeId: string) => renderFinalPriceRequest({
    vendorKey: "apimart", request: { kind: "image_to_video", prompt, extras: {
      modelKey, archetype: { id: modelKey, modeId }, image_urls: urls(a, b, asset("third", "image")),
    } },
  }, catalog);
  expect(render("i2v")).toHaveProperty("reason");
  expect(render("ref")).toMatchObject({ body: { omni_reference_task_type: "reference" } });
});
