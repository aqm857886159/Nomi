import { describe, expect, it } from "vitest";
import { buildHttpRequest, buildTemplateContext } from "../ai/requestPipeline";
import { buildVideoModelCandidates, modeTransportFor } from "../shared/videoCapabilities";
import { APIMART_VIDEO_MODELS } from "./apimartVideos";
import { applyParamMap } from "./paramTranslate";
import { modeSlotReach } from "./referenceReachability";
import { applyHeadlessParamDefaults, taskTemplateParams } from "./taskParams";
import { modelReferenceSelection } from "./modelCatalogListing";
import { applyRequestTransformSync } from "../tasks/requestTransforms";
import { resolveModelArchetype } from "../shared/modelArchetypes";
import type { ArchetypeMode } from "../shared/modelArchetypes/types";

const REF = "https://assets.example.com/shared-contract";
/** 这个方式每个必填槽按下限给几件（标准输入键）。 */
function requiredInputs(mode: ArchetypeMode): Record<string, unknown> {
  const inputs: Record<string, unknown> = {};
  const count = (kind: string) => mode.slots.filter((slot) => slot.kind === kind).reduce((sum, slot) => sum + slot.min, 0);
  const list = (kind: string, ext: string) => Array.from({ length: count(kind) }, (_unused, index) => `${REF}/${kind}-${index}.${ext}`);
  if (count("first_frame")) inputs.firstFrameUrl = `${REF}/first.png`;
  if (count("last_frame")) inputs.lastFrameUrl = `${REF}/last.png`;
  if (count("image_ref")) inputs.referenceImages = list("image_ref", "png");
  if (count("video_ref")) inputs.referenceVideoUrls = list("video_ref", "mp4");
  if (count("audio_ref")) inputs.referenceAudioUrls = list("audio_ref", "mp3");
  return inputs;
}

const candidates = buildVideoModelCandidates(APIMART_VIDEO_MODELS.map((model) => ({
  provider: "apimart",
  modelKey: model.modelKey,
  label: model.labelZh,
  archetypeId: model.archetypeId,
})));

describe("APIMart curated video profiles stay aligned across shared planning and transport", () => {
  it("exposes only modes that have an existing transport mapping and can carry every declared reference slot", () => {
    const violations: string[] = [];

    for (const [index, model] of APIMART_VIDEO_MODELS.entries()) {
      const candidate = candidates[index]!;
      for (const mode of candidate.archetype.modes) {
        const taskKind = modeTransportFor(mode, candidate.archetype, "apimart");
        const mapping = model.mappings.find((item) => item.taskKind === taskKind);
        if (!mapping) {
          violations.push(`${model.modelKey}/${mode.id}: missing ${taskKind} mapping`);
          continue;
        }
        const reach = modeSlotReach(mode.slots, mapping.create.body, mode.combineSlotsInto?.key);
        const missing = mode.slots.filter((_slot, slotIndex) => reach[slotIndex] === "none");
        if (missing.length > 0) {
          violations.push(`${model.modelKey}/${mode.id}: unreachable ${missing.map((slot) => slot.kind).join(",")}`);
        }
      }
    }

    expect(violations).toEqual([]);
  });

  it("renders an authenticated real request with a concrete model identity for every curated mode", () => {
    const violations: string[] = [];

    for (const [index, model] of APIMART_VIDEO_MODELS.entries()) {
      const candidate = candidates[index]!;
      for (const mode of candidate.archetype.modes) {
        const taskKind = modeTransportFor(mode, candidate.archetype, "apimart");
        const mapping = model.mappings.find((item) => item.taskKind === taskKind);
        if (!mapping) continue;
        // 每个方式带上它必需的输入（标准输入键，headless 的说法）：缺必需输入的方式在发送前就拒，那不是这里要量的。
        const extras = applyHeadlessParamDefaults(
          { modelKey: model.modelKey, ...requiredInputs(mode) },
          modelReferenceSelection("apimart", { modelKey: model.modelKey, meta: { archetypeId: candidate.archetype.id } }, taskKind, mode.id),
          mapping.create.defaultParams,
          mapping.create.body,
        );
        const request = { kind: taskKind, prompt: "a quiet sunrise", extras };
        const context = buildTemplateContext({
          request,
          params: applyParamMap(mapping.create.paramMap, taskTemplateParams(request)),
          model: { modelKey: model.modelKey },
          modelKey: model.modelKey,
          apiKey: "TEST_SECRET",
        });
        const built = buildHttpRequest({
          baseUrl: "https://api.apimart.ai",
          authType: "bearer",
          apiKey: "TEST_SECRET",
          context,
          operation: mapping.create,
        });
        const body = built.body as Record<string, unknown>;
        if (typeof body.model !== "string" || !body.model.trim()) {
          violations.push(`${model.modelKey}/${mode.id}: empty model identity`);
        }
        if (built.headers.Authorization !== "Bearer TEST_SECRET") {
          violations.push(`${model.modelKey}/${mode.id}: missing bearer auth`);
        }
        if (JSON.stringify(body).includes("TEST_SECRET")) {
          violations.push(`${model.modelKey}/${mode.id}: secret leaked into body`);
        }
      }
    }

    expect(violations).toEqual([]);
  });
});

describe("APIMart generation documents checked 2026-12-25", () => {
  const profile = (key: string) => candidates.find((candidate) => candidate.modelKey === key)!.archetype;
  const controls = (key: string) => profile(key).modes.find((mode) => mode.id === "t2v")!.params;

  it("uses the documented output tiers and audio keys in both Kling request mappings", () => {
    const mode = controls("kling-v3").find((control) => control.key === "mode");
    expect(mode?.defaultValue).toBe("std");
    expect(mode?.options.map(({ value, outputResolution }) => [value, outputResolution])).toEqual([
      ["std", "720p"], ["pro", "1080p"], ["4k", "4K"],
    ]);
    for (const mapping of APIMART_VIDEO_MODELS.find((model) => model.modelKey === "kling-v3")!.mappings) {
      expect(mapping.create.body).toMatchObject({ mode: "{{request.params.mode}}", audio: "{{request.params.audio}}" });
      for (const key of ["resolution", "sound", "enable_audio"]) expect(mapping.create.body).not.toHaveProperty(key);
    }
  });

  it("keeps native output, reference audio and user controls distinct on each channel", () => {
    for (const key of ["wan3.0-video", "kling-v3"]) {
      expect(controls(key)).toContainEqual(expect.objectContaining({ key: "audio", type: "boolean" }));
    }
    for (const key of ["veo3.1-fast-official", "veo3.1-quality-official"]) {
      expect(controls(key)).toContainEqual(expect.objectContaining({ key: "generate_audio", defaultValue: false }));
      expect(controls(key).find((p) => p.key === "duration")?.options.map((o) => o.value)).toEqual([4, 6, 8]);
    }
    expect(profile("veo3.1-fast").fixedOutputByVendor?.apimart).toEqual({ durationSeconds: 8 });
    expect(profile("MiniMax-H3").fixedOutputByVendor?.apimart).toEqual({ audioTrack: true });
    for (const key of ["veo3.1-fast", "MiniMax-H3"]) {
      for (const mode of profile(key).modes) {
        expect(mode.params.map((p) => p.key)).not.toContain("audio");
        expect(mode.params.map((p) => p.key)).not.toContain("generate_audio");
      }
    }
    const ref = profile("MiniMax-H3").modes.find((mode) => mode.id === "ref")!;
    expect(ref.slots.map(({ inputKey, max }) => [inputKey, max])).toEqual([["image_urls", 9], ["video_urls", 3], ["audio_urls", 3]]);
    expect(ref.slots.find((slot) => slot.kind === "audio_ref")?.requiresAnyOf).toEqual(["image_ref", "video_ref"]);
  });

  it("gates veo3.1-lite (and veo3.1-lite-ext) to t2v only, veo3.1-quality to t2v/frame, and omits forbidden wire keys on lite requests", () => {
    const model = { modelKey: "veo3.1-fast", vendorKey: "apimart", meta: { archetypeId: "veo-3.1" } };
    const lite = resolveModelArchetype(model, { variant: { variantId: "lite", modelId: "veo3.1-lite" } })!;
    expect(lite.modes.map((m) => m.id)).toEqual(["t2v"]);
    // 2026-12-25 回归：无显式 variantId 时别名 veo3.1-lite-ext 必须命中 Lite 而非回落 Fast。
    const liteExt = resolveModelArchetype(model, { variant: { variantId: undefined, modelId: "veo3.1-lite-ext" } })!;
    expect(liteExt.modes.map((m) => m.id)).toEqual(["t2v"]);
    // 2026-12-25 核 https://apimart.ai/model/veo-3-1：quality 不支持 reference，仅 t2v / frame。
    const quality = resolveModelArchetype(model, { variant: { variantId: undefined, modelId: "veo3.1-quality" } })!;
    expect(quality.modes.map((m) => m.id)).toEqual(["t2v", "frame"]);
    const qualityExt = resolveModelArchetype(model, { variant: { variantId: undefined, modelId: "veo3.1-quality-ext" } })!;
    expect(qualityExt.modes.map((m) => m.id)).toEqual(["t2v", "frame"]);
    const fast = resolveModelArchetype(model, { variant: { variantId: "fast", modelId: "veo3.1-fast" } })!;
    expect(fast.modes.map((m) => m.id)).toEqual(["t2v", "reference", "frame"]);
    const fastExt = resolveModelArchetype(model, { variant: { variantId: undefined, modelId: "veo3.1-fast-ext" } })!;
    expect(fastExt.modes.map((m) => m.id)).toEqual(["t2v", "reference", "frame"]);

    // 2026-12-25 回归：applyHeadlessParamDefaults 必须拒发 Quality reference 与 Lite 图生请求，不得静默改写。
    const veoMapping = APIMART_VIDEO_MODELS.find((m) => m.modelKey === "veo3.1-fast")!.mappings.find((mp) => mp.taskKind === "image_to_video")!;
    expect(() => applyHeadlessParamDefaults(
      { modelKey: "veo3.1-quality", referenceImages: ["https://example.com/1.png", "https://example.com/2.png", "https://example.com/3.png"] },
      modelReferenceSelection("apimart", { modelKey: "veo3.1-fast", meta: { archetypeId: "veo-3.1" } }, "image_to_video", "reference"),
      veoMapping.create.defaultParams,
      veoMapping.create.body,
    )).toThrow(/not supported by variant/i);
    expect(() => applyHeadlessParamDefaults(
      { modelKey: "veo3.1-lite", referenceImages: ["https://example.com/1.png"] },
      modelReferenceSelection("apimart", { modelKey: "veo3.1-fast", meta: { archetypeId: "veo-3.1" } }, "image_to_video"),
      veoMapping.create.defaultParams,
      veoMapping.create.body,
    )).toThrow(/not supported by variant/i);
    expect(() => applyHeadlessParamDefaults(
      { modelKey: "veo3.1-lite-ext", referenceImages: ["https://example.com/1.png"] },
      modelReferenceSelection("apimart", { modelKey: "veo3.1-fast", meta: { archetypeId: "veo-3.1" } }, "image_to_video"),
      veoMapping.create.defaultParams,
      veoMapping.create.body,
    )).toThrow(/not supported by variant/i);
    // 2026-12-25 回归：无 modeId 但显式带 generation_type="reference"（顶层或 archetypeInput）时，quality / quality-ext 仍须拒发而非静默落成 frame。
    for (const qualityKey of ["veo3.1-quality", "veo3.1-quality-ext"]) {
      for (const extraParams of [
        { generation_type: "reference" },
        { archetypeInput: { generation_type: "reference" } },
      ]) {
        expect(() => applyHeadlessParamDefaults(
          { modelKey: qualityKey, ...extraParams, referenceImages: ["https://example.com/1.png"] },
          modelReferenceSelection("apimart", { modelKey: "veo3.1-fast", meta: { archetypeId: "veo-3.1" } }, "image_to_video"),
          veoMapping.create.defaultParams,
          veoMapping.create.body,
        )).toThrow(/not supported by variant/i);
      }
    }
    // 2026-12-25 回归：modeId 与目录 archetypeId 双缺时，lite / lite-ext 仍须按模型名认出档案并拒发图生请求。
    for (const liteKey of ["veo3.1-lite", "veo3.1-lite-ext"]) {
      expect(() => applyHeadlessParamDefaults(
        { modelKey: liteKey, referenceImages: ["https://example.com/1.png"] },
        modelReferenceSelection("apimart", { modelKey: liteKey, meta: {} }, "image_to_video"),
        veoMapping.create.defaultParams,
        veoMapping.create.body,
      )).toThrow(/not supported by variant/i);
    }

    const transformContext = { baseUrl: "https://api.apimart.ai" };
    const liteBody = applyRequestTransformSync("apimart-veo31-contract", {
      model: "veo3.1-lite", prompt: "hi", generation_type: "frame", image_urls: ["https://example.com/a.png"], official_fallback: true,
    }, transformContext) as Record<string, unknown>;
    expect(liteBody).toEqual({ model: "veo3.1-lite", prompt: "hi" });

    const liteExtBody = applyRequestTransformSync("apimart-veo31-contract", {
      model: "veo3.1-lite-ext", prompt: "hi", generation_type: "reference", image_urls: ["https://example.com/a.png"], official_fallback: false,
    }, transformContext) as Record<string, unknown>;
    expect(liteExtBody).toEqual({ model: "veo3.1-lite-ext", prompt: "hi" });

    const fastBody = applyRequestTransformSync("apimart-veo31-contract", {
      model: "veo3.1-fast", prompt: "hi", generation_type: "frame", image_urls: ["https://example.com/a.png"],
    }, transformContext) as Record<string, unknown>;
    expect(fastBody).toMatchObject({ model: "veo3.1-fast", generation_type: "frame", image_urls: ["https://example.com/a.png"] });
  });
});
