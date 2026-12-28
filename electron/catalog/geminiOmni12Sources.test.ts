import { describe, expect, it } from "vitest";
import { buildHttpRequest, buildTemplateContext } from "../ai/requestPipeline";
import { classifyPriceKey } from "../ai/onboarding/vendorPriceRequest";
import { getArchetypeById } from "../shared/modelArchetypes/builtInCatalog";
import { modeForInputs } from "../shared/modelArchetypes/modeForInputs";
import { effectiveModeParams } from "../shared/modelArchetypes/modeParams";
import { validateModeConstraints } from "../shared/videoCapabilities/crossFieldConstraints";
import { modeTransportFor } from "../shared/videoCapabilities/modeTransport";
import { APIMART_VIDEO_MODELS } from "./apimartVideos";
import { localAssetUrl } from "../assets/assetPaths";
import { isJsonRecord } from "../jsonUtils";
import { resolveAssetIngestionForKind } from "./assetIngestionRegistry";
import { assertLocalAssetTransportReady, localizeAssetsForVendor, type IngestionResolver } from "./assetLocalization";
import { imageEditGuardRefusal } from "./taskParamsGuard";
import { modelReferenceSelection } from "./modelCatalogListing";
import { applyParamMap } from "./paramTranslate";
import { applyHeadlessParamDefaults, taskTemplateParams } from "./taskParams";

const flash = "gemini-omni-1.2-flash";
const ext = "gemini-omni-1.2-flash-ext";
const video = "https://media.example.invalid/source.mp4";
const stills = Array.from({ length: 10 }, (_, i) => `https://media.example.invalid/ref-${i}.png`);
const source = { extend_from_task_id: "task_fixture" };
const prompts = { negative_prompt: "blur", system_prompt: "monochrome" };

// No HTTP or credentials. Use the catalog's mode owner, reference projection and actual template.
function prepare(modelKey: string, modeId: string, input: Record<string, unknown>) {
  const archetype = getArchetypeById(modelKey)!;
  const mode = archetype.modes.find((item) => item.id === modeId);
  if (!mode) throw new Error(`Missing ${modelKey}/${modeId}`);
  const kind = modeTransportFor(mode, archetype, "apimart");
  const model = APIMART_VIDEO_MODELS.find((item) => item.modelKey === modelKey)!;
  const operation = model.mappings.find((item) => item.taskKind === kind)!.create;
  const selected = modelReferenceSelection("apimart", { modelKey, meta: { archetypeId: modelKey } }, kind, modeId);
  const extras = applyHeadlessParamDefaults({ modelKey, ...input }, selected, operation.defaultParams, operation.body);
  return { modelKey, kind, operation, selected, extras };
}

function render(modelKey: string, modeId: string, input: Record<string, unknown>) {
  return renderPrepared(prepare(modelKey, modeId, input));
}

function renderPrepared({ modelKey, kind, operation, extras }: ReturnType<typeof prepare>) {
  const request = { kind, prompt: "Continue the shot", extras };
  const params = applyParamMap(operation.paramMap, taskTemplateParams(request), kind);
  const context = buildTemplateContext({ request, params, model: { modelKey }, modelKey, apiKey: "fixture" });
  return buildHttpRequest({ baseUrl: "https://example.invalid", authType: "bearer", apiKey: "fixture", context, operation }).body as Record<string, unknown>;
}

describe.each([flash, ext])("%s source video contract", (modelKey) => {
  const archetype = getArchetypeById(modelKey)!;

  it.each(["edit", "extend"])("keeps an explicit %s choice available with a task ID and no video edge", (modeId) => {
    // Picking the mode does not supply a video. A source ID comes from its parameter control.
    const preference = { modeId, chosenBy: "human" } as const;
    const choice = modeForInputs(archetype, [], preference);
    expect(choice.mode.id).toBe(modeId);
    expect(choice).toMatchObject({ status: "needsInput", taken: 0 });
    expect(validateModeConstraints(choice.mode, {})).toEqual({ kind: "slotMissing", slot: "video_ref" });
    expect(modeForInputs(archetype, [], null).mode.id).toBe("t2v");
    expect(validateModeConstraints(choice.mode, source)).toBeNull();
    const { params } = effectiveModeParams({ archetype, modeId: choice.mode.id, stored: source });
    expect(params).toMatchObject(source);
    expect(validateModeConstraints(choice.mode, params)).toBeNull();
    expect(modeForInputs(archetype, [{ asset: "video", slots: ["video_ref"] }], preference))
      .toMatchObject({ mode: { id: modeId }, status: "ok", taken: 1 });
    expect(validateModeConstraints(choice.mode, { video_urls: [video] })).toBeNull();
    expect(validateModeConstraints(choice.mode, { ...source, video_urls: [video] })).not.toBeNull();
    expect(validateModeConstraints(choice.mode, { extend_from_task_id: "  " })).not.toBeNull();
    expect(validateModeConstraints(choice.mode, { video_urls: [video, video] })).not.toBeNull();
    expect(validateModeConstraints(choice.mode, { video_urls: ["data:video/mp4;base64,AA=="] })).not.toBeNull();
  });

  it.each(["edit", "extend"])("localizes project media before rendering %s, without admitting inline data", async (modeId) => {
    const clip = localAssetUrl("project-omni", "assets/take 1.mp4");
    const still = localAssetUrl("project-omni", "assets/ref.png");
    const input = {
      referenceVideoUrls: [clip],
      ...(modelKey === ext ? { referenceImages: [still] } : {}),
      archetypeInput: { video_urls: [clip], ...(modelKey === ext ? { image_urls: [still] } : {}) },
    };
    const prepared = prepare(modelKey, modeId, input);
    const { extras, kind, operation, selected } = prepared;
    expect(imageEditGuardRefusal(kind, { extras }, true, modelKey, operation.body, undefined, selected)).toBeNull();
    const resolve: IngestionResolver = (media) => {
      const vendorKey = media === "video" ? "kie" : "apimart";
      const ingestion = resolveAssetIngestionForKind({ key: vendorKey }, media);
      return ingestion ? [{ vendorKey, ingestion, uploadApiKey: "fixture" }] : [];
    };
    const read = (url: string) => url === clip
      ? { bytes: Buffer.from("000000106674797069736f6d000000006d646174", "hex"), fileName: "clip.mp4", contentType: "video/mp4" }
      : url === still
        ? { bytes: Buffer.from("89504e470d0a1a0a0000000d49484452", "hex"), fileName: "ref.png", contentType: "image/png" }
        : null;
    expect(() => assertLocalAssetTransportReady(extras, resolve, () => null)).toThrow();
    expect(() => assertLocalAssetTransportReady(extras, () => [], read)).toThrow();
    assertLocalAssetTransportReady(extras, resolve, read);
    const localized = await localizeAssetsForVendor(extras, resolve, read,
      async () => { throw new Error("unexpected JSON upload"); },
      async (_url, _headers, _bytes, fileName) => fileName === "clip.mp4"
        ? { data: { downloadUrl: video } } : { url: stills[0] });
    expect(localized.uploaded).toBe(modelKey === ext ? 2 : 1);
    if (!isJsonRecord(localized.value)) throw new Error("missing localized extras");
    const body = renderPrepared({ ...prepared, extras: localized.value });
    expect(body).toMatchObject({ video_urls: [video], omni_reference_task_type: modeId });
    if (modelKey === ext) expect(body.image_urls).toEqual([stills[0]]);
    expect(JSON.stringify(body)).not.toContain("nomi-local:");
    expect(() => prepare(modelKey, modeId, { ...source, ...input })).toThrow();
    for (const url of ["file:///clip.mp4", "blob:temporary", "data:video/mp4;base64,AA==", "nomi-local://runtime/demo/clip.mp4", "nomi-local://asset/no-file"]) {
      expect(() => prepare(modelKey, modeId, { video_urls: [url] })).toThrow();
    }
  });

  it("submits edits without inherited length, using exactly one source", () => {
    const body = render(modelKey, "edit", { referenceVideoUrls: [video], duration: 13, seconds: 13, nsfw_check: true });
    expect(body).toMatchObject({ model: modelKey, video_urls: [video], omni_reference_task_type: "edit", nsfw_check: true });
    for (const key of ["duration", "seconds", "extend_from_task_id", "generation_type"]) expect(body).not.toHaveProperty(key);
    expect(render(modelKey, "edit", source)).toMatchObject({ ...source, omni_reference_task_type: "edit" });
    expect(() => render(modelKey, "edit", { ...source, referenceVideoUrls: [video] })).toThrow();
    expect(() => render(modelKey, "edit", {})).toThrow();
  });

  it("sends an explicit extension with only the additional seconds", () => {
    const body = render(modelKey, "extend", { ...source, duration: 3, resolution: "4k", aspect_ratio: "9:16" });
    expect(body).toMatchObject({ ...source, omni_reference_task_type: "extend", duration: 3, resolution: "4k" });
    expect(body).not.toHaveProperty("video_urls");
    if (modelKey === ext) expect(body).not.toHaveProperty("aspect_ratio");
    expect(render(modelKey, "extend", { referenceVideoUrls: [video] })).toMatchObject({ duration: 10, video_urls: [video] });
    for (const duration of [2, 3.5, 11]) expect(() => render(modelKey, "extend", { ...source, duration })).toThrow();
  });

  it("keeps existing frame projects free of forbidden fields", () => {
    const mode = archetype.modes.find((item) => item.id === "firstlast")!;
    expect(mode.params.map((item) => item.key)).not.toContain("system_prompt");
    expect(mode.params.map((item) => item.key)).not.toContain("negative_prompt");
    const body = render(modelKey, "firstlast", { firstFrameUrl: stills[0], lastFrameUrl: stills[1], ...prompts, ...source });
    expect(body).toMatchObject({ first_frame_image: stills[0], last_frame_image: stills[1], duration: 10 });
    for (const key of ["system_prompt", "negative_prompt", "extend_from_task_id", "video_urls"]) expect(body).not.toHaveProperty(key);
    const text = render(modelKey, "t2v", { ...prompts, nsfw_check: true });
    expect(text.nsfw_check).toBe(true);
    if (modelKey === ext) expect(text).toMatchObject(prompts);
    else for (const key of Object.keys(prompts)) expect(text).not.toHaveProperty(key);
  });
});

it.each(["edit", "extend"])("Ext %s keeps ten ordered references with either source", (modeId) => {
  const archetype = getArchetypeById(ext)!;
  const mode = archetype.modes.find((item) => item.id === modeId)!;
  expect(mode.slots.find((slot) => slot.kind === "image_ref")).toMatchObject({ min: 0, max: 10 });
  for (const origin of [source, { referenceVideoUrls: [video] }]) {
    const body = render(ext, modeId, { ...origin, referenceImages: stills, ...prompts });
    expect(body).toMatchObject({ ...prompts, image_urls: stills, omni_reference_task_type: modeId });
    expect(body).not.toHaveProperty("first_frame_image");
  }
  expect(validateModeConstraints(mode, source, { image_ref: 11 })).not.toBeNull();
  const { params } = effectiveModeParams({ archetype, modeId: "firstlast", stored: { ...prompts, ...source } });
  for (const key of [...Object.keys(prompts), "extend_from_task_id"]) expect(params).not.toHaveProperty(key);
});

it("classifies the Ext source and prompt without treating an extra moderation charge as free", () => {
  expect(classifyPriceKey(ext, "extend_from_task_id")).toBe("query");
  expect(classifyPriceKey(ext, "system_prompt")).toBe("ignored");
  expect(classifyPriceKey(ext, "nsfw_check")).toBe("unquotable");
});
