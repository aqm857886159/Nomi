import { expect, it } from "vitest";
import { EVERY_VARIANT, resolveModelArchetype } from "../shared/modelArchetypes";
import { effectiveModeParams } from "../shared/modelArchetypes/modeParams";
import { applyBuiltinSeeds } from "./seedBuiltins";
import { applyHeadlessParamDefaults } from "./taskParams";
import { buildProfileHttpRequest } from "./profileHttpRequest";

const modelKey = "fal-ai/nano-banana-2";
const { state } = applyBuiltinSeeds({ version: 4, vendors: [], models: [], mappings: [], apiKeysByVendor: {} }, "2026-12-31T00:00:00Z");
const model = state.models.find((row) => row.vendorKey === "fal" && row.modelKey === modelKey)!;
const vendor = state.vendors.find((row) => row.key === "fal")!;

it.each(["t2i", "edit"])("fal Nano Banana 2 %s 全部控件可发送，老 jpg 归一", (modeId) => {
  const archetype = resolveModelArchetype({ vendorKey: "fal", modelKey, meta: { archetypeId: "nano-banana-2" } }, { variant: EVERY_VARIANT })!;
  const controls = archetype.modes.find((mode) => mode.id === modeId)!.params;
  const values = (key: string) => controls.find((control) => control.key === key)?.options.map((option) => option.value);
  expect(values("resolution")).toEqual(["0.5K", "1K", "2K", "4K"]);
  expect(values("output_format")).toEqual(["jpeg", "png", "webp"]);
  expect(controls.find((c) => c.key === "num_images")).toMatchObject({ min: 1, max: 4, defaultValue: 1 });
  const stored = { resolution: "0.5K", output_format: "jpg", seed: 0, num_images: 4 };
  expect(effectiveModeParams({ archetype, modeId, stored }).params).toMatchObject({ ...stored, output_format: "jpeg" });
  const mapping = state.mappings.find((row) => row.vendorKey === "fal" && row.modelKey === modelKey && row.modeId === modeId)!;
  const selection = { vendorKey: "fal", modelKey, modelMeta: model.meta, archetypeId: archetype.id, taskKind: mapping.taskKind, operation: mapping.create };
  const references = modeId === "edit" ? { image_urls: ["https://example.test/input.png"] } : {};
  for (const legacy of [stored, { ...stored, output_format: "png", archetypeInput: { output_format: "jpg" } }]) {
    const extras = applyHeadlessParamDefaults({ ...legacy, ...references }, selection, mapping.create.defaultParams, mapping.create.body);
    const request = { kind: mapping.taskKind, prompt: "A lantern", extras };
    const built = buildProfileHttpRequest({ vendor, model, apiKey: "fixture", request, operation: mapping.create });
    expect(built.body).toMatchObject({ ...stored, ...references, output_format: "jpeg" });
  }
});

it.each([
  ["kie", "nano-banana-2", ["aspect_ratio", "resolution", "output_format"]],
  ["apimart", "gemini-3.1-flash-image-preview-official", ["size", "resolution"]],
] as const)("%s 保留原参数与格式", (vendorKey, key, keys) => {
  const archetype = resolveModelArchetype({ vendorKey, modelKey: key, meta: { archetypeId: "nano-banana-2" } }, { variant: EVERY_VARIANT })!;
  for (const mode of archetype.modes) {
    expect(mode.params.map((control) => control.key)).toEqual(keys);
    expect(mode.params.find((control) => control.key === "resolution")?.options.map((option) => option.value)).toEqual(["1K", "2K", "4K"]);
    if (vendorKey === "kie") {
      expect(effectiveModeParams({ archetype, modeId: mode.id, stored: { output_format: "jpg" } }).params.output_format).toBe("jpg");
    }
  }
});
