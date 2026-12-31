import { expect, it } from "vitest";
import { addShotsSchema } from "./verbs/writeVerbs";
import { SEEDANCE_2_5_APIMART_ARCHETYPE } from "../videoCapabilities/seedance25Apimart";
import { modeTakesAllInputs, type ModeInput } from "../modelArchetypes/modeForInputs";

it("admits 30 images and one video but enforces the selected image slot", () => {
  const mode = SEEDANCE_2_5_APIMART_ARCHETYPE.modes.find(item => item.id === "omni")!;
  const image: ModeInput = { asset: "image", slots: ["image_ref"] };
  const inputs: ModeInput[] = [...Array(30).fill(image), { asset: "video", slots: ["video_ref"] }];
  const references = inputs.map((input, index) => input.asset + index);
  expect(addShotsSchema.safeParse({ media: "video", shots: [{ prompt: "sunrise", references }] }).success).toBe(true);
  expect(modeTakesAllInputs(mode, inputs)).toBe(true);
  expect(modeTakesAllInputs(mode, [...inputs, image])).toBe(false);
});
