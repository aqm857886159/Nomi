import { expect, it } from "vitest";
import { validateModeConstraints } from "../videoCapabilities/crossFieldConstraints";
import { resolveModelParams } from "../videoCapabilities/resolveModelParams";
import { ELEVEN_SFX_V2_ARCHETYPE } from "./elevenAudio";
import { resolveModelArchetype, EVERY_VARIANT } from "./entry";
import { modeTakesAllInputs, type ModeInput } from "./modeForInputs";
import { NANO_BANANA_21_ARCHETYPE, NANO_BANANA_21_EXT_ARCHETYPE } from "./nanoBanana21";
import type { ArchetypeMode } from "./types";

function accepted(mode: ArchetypeMode, key: string, value: number) {
  const result = resolveModelParams({ controls: mode.params, intent: {}, previousParams: { [key]: value },
    policy: { author: "Agent", invalid: "静默丢换默认" } });
  return result.params[key] === value;
}

it("direct ElevenLabs SFX defaults to 5s and accepts up to 30s", () => {
  const mode = ELEVEN_SFX_V2_ARCHETYPE.modes[0];
  expect(mode.params.find(p => p.key === "duration_seconds")?.defaultValue).toBe(5);
  expect(accepted(mode, "duration_seconds", 30)).toBe(true);
  expect(accepted(mode, "duration_seconds", 31)).toBe(false);
});

const images = (count: number): ModeInput[] => Array.from({ length: count }, () => ({ asset: "image", slots: ["image_ref"] }));

it("Nano Banana 2.1 edits require an image but accept 15", () => {
  for (const model of [NANO_BANANA_21_ARCHETYPE, NANO_BANANA_21_EXT_ARCHETYPE]) {
    const edit = model.modes.find(m => m.id === "i2i")!;
    expect(modeTakesAllInputs(edit, [])).toBe(false);
    expect(modeTakesAllInputs(edit, images(15))).toBe(true);
  }
});

it.each(["gemini_image3_pro", "gemini_image3.1_flash"])("Runway %s accepts only 1 or 4 outputs", modelKey => {
  const model = resolveModelArchetype({ vendorKey: "runway", modelKey }, { variant: EVERY_VARIANT })!;
  for (const mode of model.modes) {
    expect([1, 4, 2, 10].map(n => accepted(mode, "output_count", n))).toEqual([true, true, false, false]);
  }
});

it.each(["fast", "standard", "vip", "fast_vip", "mini", "v2_5"])("Dreamina multimodal limits follow %s", variantId => {
  const model = resolveModelArchetype({ vendorKey: "dreamina", modelKey: "dreamina-seedance-2.0" },
    { variant: { variantId, modelId: undefined } })!;
  const mode = model.modes.find(m => m.id === "multimodal")!;
  const newer = variantId === "v2_5";
  expect(modeTakesAllInputs(mode, images(10))).toBe(newer);
  expect(mode.slots.map(s => s.max)).toEqual(newer ? [30, 10, 10] : [9, 3, 3]);
  expect(validateModeConstraints(mode, {}, { audio_ref: 1 }) === null).toBe(newer);
  expect(validateModeConstraints(mode, {}, { image_ref: 9, video_ref: 3 })).toBeNull();
  expect(validateModeConstraints(mode, {}, { image_ref: 9, video_ref: 3, audio_ref: 1 })).toEqual(newer ? null : { kind: "references", max: 12 });
  expect(mode.maxTotalReferences).toBe(newer ? 50 : 12);
});
