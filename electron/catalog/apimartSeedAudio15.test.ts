import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { priceQueryFromRequest } from "../ai/onboarding/vendorPriceRequest";
import { quoteFinalRequest } from "../ai/onboarding/vendorPricePreview";
import { PARAM_TRANSFORMS } from "./paramTranslate";
import priceSnapshot from "./priceSnapshot.json";
import { applyBuiltinSeeds } from "./seedBuiltins";
import { buildProfileHttpRequest } from "./profileHttpRequest";
import { modelReferenceSelection } from "./modelCatalogListing";
import { applyHeadlessParamDefaults } from "./taskParams";
import { selectTaskMapping } from "./types";
import { SEED_AUDIO_15_ARCHETYPE } from "../shared/modelArchetypes/seedAudio15";
import { validateModeConstraints } from "../shared/videoCapabilities/crossFieldConstraints";
import type { TaskRequest } from "../taskTypes";

const pricing = JSON.parse(readFileSync(new URL("../../tests/fixtures/apimart/seed-audio-1-5-pricing.json", import.meta.url), "utf8"));
const snapshotAsOf = priceSnapshot.vendors.apimart.asOf;

function seeded() {
  return applyBuiltinSeeds({ version: 4, vendors: [], models: [], mappings: [], apiKeysByVendor: {} }, "2026-12-14T00:00:00.000Z").state;
}

function request(modeId: string, input: Record<string, unknown> = {}, prompt = "雨打窗"): { vendorKey: string; request: TaskRequest } {
  return {
    vendorKey: "apimart",
    request: {
      kind: "text_to_audio",
      prompt,
      extras: {
        modelKey: "seed-audio-1.5",
        archetype: { id: "seed-audio-1.5", modeId },
        archetypeInput: input,
      },
    },
  };
}

function rendered(modeId: string, input: Record<string, unknown> = {}, prompt = "雨打窗") {
  const catalog = seeded();
  const payload = request(modeId, input, prompt);
  const outcome = priceQueryFromRequest(payload, catalog);
  const query = outcome && "query" in outcome ? outcome.query : null;
  const vendor = catalog.vendors.find((row) => row.key === "apimart")!;
  const model = catalog.models.find((row) => row.vendorKey === "apimart" && row.modelKey === "seed-audio-1.5")!;
  const mapping = selectTaskMapping(catalog.mappings, "apimart", "text_to_audio", "seed-audio-1.5", modeId)!;
  const extras = applyHeadlessParamDefaults(payload.request.extras, modelReferenceSelection("apimart", model, "text_to_audio", modeId), mapping.create?.defaultParams, mapping.create?.body);
  const built = buildProfileHttpRequest({
    vendor, model, apiKey: "sk-test", operation: mapping.create!,
    request: { ...payload.request, extras },
  });
  return { query, outcome, quote: quoteFinalRequest(payload, catalog), body: built.body as Record<string, unknown> };
}

describe("APIMart Seed Audio 1.5", () => {
  it("quotes a text generation at the published six-minute cap and omits empty reference lists", () => {
    const text = rendered("generate");
    expect(text.query).toMatchObject({ kind: "audio", modelId: "seed-audio-1.5", audioTier: "text", durationSec: 360 });
    expect(text.body.task_type).toBe("generate");
    expect(text.body.prompt).toBe("雨打窗");
    expect(text.body.output_format).toBe("mp3");
    expect(text.body.audio_config).toEqual({ speech_rate: 0, loudness_rate: 0, pitch_rate: 0 });
    expect(text.body.audio_urls).toBeUndefined();
    expect(text.body.image_urls).toBeUndefined();
    expect(text.body.prompt).not.toBeUndefined();
    expect(text.quote).toMatchObject({ kind: "upper-bound", origin: "snapshot", asOf: snapshotAsOf });
    expect(text.quote && "usd" in text.quote && text.quote.usd).toBeCloseTo(0.9);
    expect(text.quote && "credits" in text.quote && text.quote.credits).toBeCloseTo(9);
  });

  it("prices reference video from the paid tier, not the list price", () => {
    const video = rendered("generate", { video_urls: ["https://example.com/clip.mp4"] });
    expect(video.query).toMatchObject({ audioTier: "reference-video", durationSec: 360 });
    expect(video.body.video_urls).toEqual(["https://example.com/clip.mp4"]);
    expect(video.quote).toMatchObject({ kind: "upper-bound", origin: "snapshot", asOf: snapshotAsOf });
    expect(video.quote && "usd" in video.quote && video.quote.usd).toBeCloseTo(5.4);
    expect(video.quote && "credits" in video.quote && video.quote.credits).toBeCloseTo(54);
    expect(pricing.data.price_per_minute).toBe(0.1875);
  });

  it("does not invent a reserve for separation or dubbing", () => {
    const separate = rendered("separate", { audio_urls: ["https://example.com/mix.wav"] }, "speech and music");
    expect(separate.query).toBeNull();
    expect(separate.quote).toMatchObject({ kind: "unknown", reason: "not-listed", asOf: snapshotAsOf });
    expect(separate.body.task_type).toBe("separate");
    expect(separate.body.audio_urls).toEqual(["https://example.com/mix.wav"]);
    expect(separate.body.audio_config).toBeUndefined();
    const dubbed = rendered("dubbing", { video_urls: ["https://example.com/talk.mp4"] }, "");
    expect(dubbed.query).toBeNull();
    expect(dubbed.quote).toMatchObject({ kind: "unknown", reason: "not-listed", asOf: snapshotAsOf });
    expect(dubbed.body.prompt).toBeUndefined();
    expect(dubbed.body.dubbing_config).toMatchObject({ target_language: "zh", dialogue_enhancement: "off" });
  });

  it("keeps audio and video when a headless request also carries an image", () => {
    const mixed = rendered("generate", {
      audio_urls: ["https://example.com/a.wav"],
      image_urls: ["https://example.com/still.png"],
      video_urls: ["https://example.com/clip.mp4"],
    });
    expect(mixed.body.audio_urls).toEqual(["https://example.com/a.wav"]);
    expect(mixed.body.video_urls).toEqual(["https://example.com/clip.mp4"]);
    expect(mixed.body.image_urls).toBeUndefined();
  });

  it("refuses a voice id that is not a reference and an image mixed with audio", () => {
    expect(() => PARAM_TRANSFORMS.seedAudioPresetVoice(["Maya"])).toThrow(/speaker:\/\//);
    expect(PARAM_TRANSFORMS.seedAudioPresetVoice(["speaker://demo"])).toBe("speaker://demo");
    const generate = SEED_AUDIO_15_ARCHETYPE.modes.find((mode) => mode.id === "generate")!;
    expect(validateModeConstraints(generate, {}, { audio_ref: 1, image_ref: 1 })).toMatchObject({ kind: "excluded" });
  });
});
