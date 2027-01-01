import { describe, expect, it } from "vitest";

import { bodyReferencedParamKeys } from "./paramTranslate";
import { headlessReferenceOverlay } from "./taskParams";
import { buildReferenceKeyCensus } from "../../scripts/reference-key-census";
import { applyBuiltinSeeds } from "./seedBuiltins";
import { modelModeBodies, modelReferenceSelection } from "./modelCatalogListing";
import { bodyReferenceSupport } from "./referenceReachability";
import type { Model } from "./types";
import { referenceKeyCapacityDeclarationFor, referenceKeyDeclarationFor } from "../shared/modelArchetypes/referenceKeys";
import { desktopT } from "../desktopStrings";

const NOW = "2026-10-25T00:00:00.000Z";
const IMAGE = "https://ref.test/image.png";
const VIDEO = "https://ref.test/video.mp4";
const AUDIO = "https://ref.test/audio.mp3";

function seededMapping(id: string) {
  const { state } = applyBuiltinSeeds({ version: 4, vendors: [], models: [], mappings: [], apiKeysByVendor: {} }, NOW);
  const mapping = state.mappings.find((candidate) => candidate.id === id);
  if (!mapping) throw new Error(`missing seeded mapping: ${id}`);
  return mapping;
}

function seededContext(mapping: ReturnType<typeof seededMapping>, models?: Model[]) {
  models ??= applyBuiltinSeeds({ version: 4, vendors: [], models: [], mappings: [], apiKeysByVendor: {} }, NOW).state.models;
  const model = models.find((candidate) => candidate.modelKey === mapping.modelKey && candidate.vendorKey === mapping.vendorKey);
  return modelReferenceSelection(mapping.vendorKey, model ?? { modelKey: mapping.modelKey ?? "" }, mapping.taskKind, mapping.modeId);
}

describe("reference-key projection census — declared reference behavior", () => {
  it("has no false positives in real seeded creation bodies", () => {
    const census = buildReferenceKeyCensus();
    const sample = census.rows.filter((row) => row.modelKey === "flux-3-video-sample");
    expect(sample.map(({ id, keys }) => ({ id, keys: keys.map(({ key }) => key).sort() }))).toEqual([
      { id: "seed-apimart-flux-3-video-sample-image_to_video", keys: ["image_urls", "video_url", "video_urls"] },
    ]);
    const grokEdit = census.rows.find((row) => row.id === "seed-apimart-grok-imagine-image-2-image_edit");
    expect(grokEdit?.keys).toEqual([
      expect.objectContaining({
        key: "reference_image_urls",
        capacitySource: "模型声明",
        capacity: { family: "image", multiImage: true, max: 5, source: "model-declaration" },
      }),
    ]);
    const pixverseRef = census.rows.find((row) => row.id === "seed-apimart-pixverse-v6-reference-image_to_video");
    expect(pixverseRef?.keys).toEqual([
      expect.objectContaining({
        key: "img_references",
        capacitySource: "模型声明",
        capacity: { family: "image", multiImage: true, max: 7, source: "model-declaration" },
      }),
    ]);
    expect(census.summary.falsePositiveRows).toBe(0);
    expect(census.summary.falsePositiveKeys).toBe(0);
    expect(census.summary.falsePositiveKeyNames).toEqual([]);
  });

  it("directory capacity follows each model declaration when one exists", () => {
    const { state } = applyBuiltinSeeds({ version: 4, vendors: [], models: [], mappings: [], apiKeysByVendor: {} }, NOW);
    const census = buildReferenceKeyCensus();
    for (const row of census.rows) {
      const mapping = state.mappings.find((candidate) => candidate.id === row.id)!;
      const context = seededContext(mapping, state.models);
      const declared = row.keys.filter((entry) => entry.capacitySource === "模型声明");
      const declaredImages = declared.filter((entry) => entry.capacity?.family === "image");
      const imageCapacity = declaredImages.length > 0 ? declaredImages : row.keys.filter((entry) => entry.capacity?.family === "image");
      const support = bodyReferenceSupport(mapping.create?.body, context);
      expect(support.multiImage, row.id).toBe(imageCapacity.some((entry) => entry.capacity?.multiImage));
      for (const entry of declared) {
        expect(entry.capacity?.source, `${row.id}/${entry.key}`).toBe("model-declaration");
      }
    }
  });

  it("Runway 的首尾帧数组兼容键不会把帧模式报成多图参考模式", () => {
    const frames = seededMapping("seed-runway-seedance2-frames");
    const references = seededMapping("seed-runway-seedance2-refs");
    const context = seededContext(frames);
    const [frameMode, referenceMode] = modelModeBodies([frames, references], frames.vendorKey, frames.modelKey!, context.modelAlias, context.modelMeta);
    expect(bodyReferencedParamKeys(frames.create.body)).toContain("image_urls");
    expect(frameMode?.selection?.modeId).toBe("firstlast");
    expect(referenceMode?.selection?.modeId).toBe("omni");
    expect(bodyReferenceSupport(frameMode?.body, frameMode?.selection)).toMatchObject({ image: true, multiImage: false });
    expect(bodyReferenceSupport(referenceMode?.body, referenceMode?.selection)).toMatchObject({ image: true, multiImage: true });
  });

  it("image-only headless input does not land in a quantity field", () => {
    const mapping = seededMapping("seed-fal-openai-gpt-image-2-t2i");
    const overlay = headlessReferenceOverlay({ referenceImages: [IMAGE] }, mapping.create.body);
    expect(bodyReferencedParamKeys(mapping.create.body)).toContain("num_images");
    expect(overlay).not.toHaveProperty("num_images");
    expect(overlay).toEqual({});
  });

  it("image-only headless input lands in a declared image slot", () => {
    const mapping = seededMapping("seed-kie-seedance2-image_to_video");
    const overlay = headlessReferenceOverlay({ referenceImages: [IMAGE] }, mapping.create.body);
    expect(overlay).toEqual({ reference_image_urls: [IMAGE] });
  });

  it.each([
    ["seed-rh-seedance-global-i2v", "generateAudio"],
    ["seed-kie-happyhorse-text_to_video", "audio_setting"],
    ["seed-apimart-kling-3.0-image_to_video", "audio"],
  ])("audio-only headless input does not land in the %s non-reference field", (mappingId, key) => {
    const mapping = seededMapping(mappingId);
    const overlay = headlessReferenceOverlay({ referenceAudioUrls: [AUDIO] }, mapping.create.body);
    expect(bodyReferencedParamKeys(mapping.create.body)).toContain(key);
    expect(overlay).not.toHaveProperty(key);
    expect(overlay).toEqual({});
  });

  it("removing the declared video input from a real body does not project into a numeric control", () => {
    const mapping = seededMapping("seed-agnes-video-2.5-text_to_video");
    const bodyWithoutDeclaredVideoInput = { ...(mapping.create.body as Record<string, unknown>) };
    delete bodyWithoutDeclaredVideoInput.videos;
    const overlay = headlessReferenceOverlay({ referenceVideoUrls: [VIDEO] }, bodyWithoutDeclaredVideoInput);
    expect(overlay).not.toHaveProperty("video_start_seconds");
    expect(overlay).toEqual({});
  });

  it("keeps an existing boolean value while projecting audio into its declared slot", () => {
    const mapping = seededMapping("seed-apimart-seedance-2-apimart-image_to_video");
    const overlay = headlessReferenceOverlay({ referenceAudioUrls: [AUDIO], audio: false }, mapping.create.body);
    expect(overlay).toEqual({ audio_urls: [AUDIO] });
  });

  it.each([
    ["seed-volcengine-seedance-2-image_to_video", "volcengine-seedance-2", 9],
    ["seed-volcengine-seedance-2-5-image_to_video", "volcengine-seedance-2-5", 30],
  ] as const)("model declaration keeps Volcengine omni image capacity at %d", (mappingId, archetypeId, max) => {
    const mapping = seededMapping(mappingId);
    const context = { ...seededContext(mapping), archetypeId, taskKind: mapping.taskKind };
    const support = bodyReferenceSupport(mapping.create.body, context);
    expect(support).toMatchObject({ image: true, multiImage: true });
    expect(referenceKeyCapacityDeclarationFor("volcengine_image_contents", context)).toMatchObject({
      source: "model-declaration",
      family: "image",
      max,
    });
  });

  it.each([
    ["seed-rh-seedream45-i2i", "rh-seedream-4.5"],
    ["seed-rh-nano-edit", "rh-nano-banana"],
    ["seed-rh-gpt2-i2i", "rh-gpt-image-2"],
  ] as const)("model declaration keeps RunningHub image capacity single for %s", (mappingId, archetypeId) => {
    const mapping = seededMapping(mappingId);
    const context = { ...seededContext(mapping), archetypeId, taskKind: mapping.taskKind };
    expect(referenceKeyDeclarationFor("imageUrls")?.multiImage).toBe(true);
    expect(bodyReferenceSupport(mapping.create.body, context)).toMatchObject({ image: true, multiImage: false });
    expect(referenceKeyCapacityDeclarationFor("imageUrls", context)).toMatchObject({ source: "model-declaration", max: 1, multiImage: false });
    expect(() => headlessReferenceOverlay({ referenceImages: [IMAGE, `${IMAGE}-2`] }, mapping.create.body, context))
      .toThrow(desktopT("modelConstraints.imageReferenceCapacity", { max: 1 }));
  });
});
