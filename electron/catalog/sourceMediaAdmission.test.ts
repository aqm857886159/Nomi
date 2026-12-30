import { describe, expect, it } from "vitest";
import { getArchetypeById } from "../shared/modelArchetypes/builtInCatalog";
import { modeForInputs } from "../shared/modelArchetypes/modeForInputs";
import { GENERIC_REFERENCE_KEYS, referenceKeyDeclarationFor } from "../shared/modelArchetypes/referenceKeys";
import { validateModeConstraints } from "../shared/videoCapabilities/crossFieldConstraints";
import { APIMART_IMAGE_MODELS } from "./apimartImages";
import { APIMART_VIDEO_MODELS } from "./apimartVideos";
import { modelReferenceSelection } from "./modelCatalogListing";
import { applyParamMap } from "./paramTranslate";
import { applyHeadlessParamDefaults, taskTemplateParams } from "./taskParams";

const omni = "gemini-omni-1.2-flash-ext";
const muse = "muse-video-ext";
const clip = "https://example.invalid/in.mp4";
const still = "https://example.invalid/ref.png";
const prior = "task_previous";
const source = { extend_from_task_id: prior };

function project(modelKey: string, extras: Record<string, unknown>, modeId?: string) {
  const kind = "image_to_video";
  const row = APIMART_VIDEO_MODELS.find((item) => item.modelKey === modelKey)!;
  const op = row.mappings.find((mapping) => mapping.taskKind === kind && !mapping.modeId)!.create;
  const selected = modelReferenceSelection("apimart", { modelKey, meta: { archetypeId: row.archetypeId } }, kind, modeId);
  const projected = applyHeadlessParamDefaults({ modelKey, ...extras }, selected, op.defaultParams, op.body);
  return applyParamMap(op.paramMap, taskTemplateParams({ kind, extras: projected }), kind);
}

describe("source media and previous results use the same admission decision", () => {
  it.each([
    [omni, "omni_reference_task_type"],
    [muse, "generation_type"],
  ])("%s keeps explicit extension without modeId and rejects conflicting inputs before submission", (key, operation) => {
    const extras = { archetypeInput: { [operation]: "extend", ...source }, duration: 6 };
    expect(project(key, extras)).toMatchObject({ [operation]: "extend", ...source, duration: 6 });
    expect(() => project(key, { ...extras, referenceVideoUrls: [clip] })).toThrow();
    expect(() => project(key, { ...extras, extend_from_task_id: "task_other" })).toThrow();
    expect(() => project(key, { ...extras, [operation]: "edit" })).toThrow();
    expect(project(key, { [operation]: "edit", video_urls: [clip] })).toMatchObject({ [operation]: "edit", video_urls: [clip] });
  });

  it("keeps task selection separate from auto-detection and actual admission", () => {
    const profile = getArchetypeById(omni)!;
    const choice = modeForInputs(profile, [], { modeId: "extend", chosenBy: "human" });
    expect(choice.mode.id).toBe("extend");
    expect(modeForInputs(profile, [], null).mode.id).toBe("t2v");
    expect(validateModeConstraints(choice.mode, {})).toEqual({ kind: "slotMissing", slot: "video_ref" });
    expect(validateModeConstraints(choice.mode, source)).toBeNull();
    expect(validateModeConstraints(choice.mode, source, { route: "seen", counts: {}, unrouted: { video_ref: 1 } })).not.toBeNull();
    expect(() => project(omni, { ...source, last_frame_image: still }, "edit")).toThrow();
    expect(() => project(omni, { ...source, duration: 3.5 }, "extend")).toThrow();
    expect(() => project(omni, { video_urls: ["data:video/mp4;base64,AAAA"] }, "extend")).toThrow();
  });

  it("does not turn a restored list of two Muse references into two starts and two ends", () => {
    const images = [still, "https://example.invalid/restored.png"];
    const input = { archetypeInput: { image_urls: images }, referenceImages: images, referenceImageUrls: [...images] };
    expect(project(muse, input, "auto")).toMatchObject({ image_urls: images });
    // The mirror cannot fill either required frame or conceal two files sent to a single frame.
    expect(() => project(muse, input, "first_last")).toThrow();
    expect(() => project(muse, { ...input, first_frame_image: images }, "auto")).toThrow();
    expect(() => project(muse, { ...input, referenceImages: [still, "https://example.invalid/other.png"] }, "auto")).toThrow();
  });

  it("counts a Muse task once across aliases, and PDFs once outside the media slots", () => {
    const mode = getArchetypeById(muse)!.modes.find((item) => item.id === "extend")!;
    const docs = Array.from({ length: 10 }, (_, index) => `https://example.invalid/${index}.pdf`);
    const input = { ...source, source_task_id: prior, document_urls: docs };
    expect(validateModeConstraints(mode, input, { image_ref: 19 })).toBeNull();
    expect(validateModeConstraints(mode, input, { image_ref: 20 })).toEqual({ kind: "references", max: 30, count: 31 });
    expect(validateModeConstraints(mode, { ...input, source_task_id: "task_other" })).not.toBeNull();
    expect(validateModeConstraints(mode, { ...input, video_urls: [clip] }, {})).not.toBeNull();
    expect(GENERIC_REFERENCE_KEYS.has("document_urls")).toBe(true);
    expect(referenceKeyDeclarationFor("document_urls")).toBeNull();
  });

  it("does not infer a frame job from a declared video operation", () => {
    expect(project("flux-3-video", { mode: "v2v", video_urls: [clip] })).toMatchObject({ mode: "v2v", video_urls: [clip] });
    expect(() => project("flux-3-video", { mode: "v2v", video_urls: [clip], image_urls: [still] })).toThrow();
    expect(project("kling-v4", { omni_reference_task_type: "extend", video_urls: [clip], last_frame_image: still }))
      .toMatchObject({ omni_reference_task_type: "extend", last_frame_image: still });
    expect(() => project("kling-v4", { omni_reference_task_type: "edit", video_urls: [clip], audio_urls: [clip] })).toThrow();
  });

  it("translates a 4K edit but refuses 4K in the split control", () => {
    const row = APIMART_IMAGE_MODELS.find((item) => item.modelKey === "seedream-5-5")!;
    const map = row.mappings.find((item) => item.taskKind === "image_edit")!.create.paramMap;
    expect(applyParamMap(map, { size: "16:9", resolution: "4K" })).toEqual({ size: "3840x2160" });
    expect(() => applyParamMap(map, { layer_decomposition: true, layer_size: "4K" })).toThrow();
  });
});
