import { describe, expect, it, vi } from "vitest";

import { applyBuiltinSeeds } from "../catalog/seedBuiltins";
import { spendReferenceKey } from "../shared/contracts/pendingSpendConfirm";
import { getArchetypeById } from "../shared/modelArchetypes/builtInCatalog";
import { modeThatFitsInputs } from "../shared/videoCapabilities/crossFieldConstraints";
import { videoArchetypeIdFromMeta } from "../shared/videoCapabilities/registry";
import { createCatalogGenerationProvider } from "./apimartGenerationProvider";
import { assertReferencesReachBody, placeRunReferences } from "./apimartGenerationProjection";
import { providerReferenceValueValidator } from "./generationProviderReferenceValue";

const archetype = getArchetypeById("seedance-2.5-apimart")!;
const firstlast = archetype.modes.find((mode) => mode.id === "firstlast")!;

describe("首尾帧方式收到首帧加一张普通参考图", () => {
  it("发之前就拒，说清第几个放不下、这个方式收什么、换哪个方式发", () => {
    const references = (["first_frame", "reference"] as const).map((role) => ({ assetId: role, contentHash: "0".repeat(64), version: 1, kind: "image" as const, role }));
    const referenceUrls = Object.fromEntries(references.map((ref) => [spendReferenceKey(ref), `https://cdn.example/${ref.role}.png`]));
    expect(() => placeRunReferences(
      { modelId: "doubao-seedance-2.5", mode: "image_to_video", modeId: "firstlast", prompt: "p", parameters: {}, references, referenceUrls } as never,
      { image_with_roles: "{{request.params.image_with_roles}}" }, firstlast, null, providerReferenceValueValidator(), archetype,
    )).toThrow(/首尾帧.*首帧.*尾帧.*第 2 个放不下.*（omni）.*reference/);
  });
});

describe("按提示把首帧改作普通参考，重新批准后两张原图都要送到实际模板", () => {
  const state = applyBuiltinSeeds({ version: 4, vendors: [], models: [], mappings: [], apiKeysByVendor: {} }, "2026-12-31T00:00:00Z").state;
  const urls = ["https://cdn.example/a.png", "https://cdn.example/b.png"];
  const cases = [
    ...["volcengine-seedance-2", "volcengine-seedance-2-5"].flatMap(id =>
      ["first", "firstlast"].map(from => ({ id, from, to: "omni" }))),
    ...["agnes-video-2.5", "agnes-video-2.5-flash"].map(id => ({ id, from: "keyframe", to: "reference" })),
  ];
  function approvedInput(vendorKey: string, modelKey: string, mode: string, modeId: string, sources: string[], first: "first_frame" | "reference" = "reference") {
    const references = sources.map((url, i) => ({
      assetId: `approved-${i}`, contentHash: String(i).repeat(64), version: 1,
      kind: url.endsWith(".mp4") ? "video" as const : "image" as const, role: i ? "reference" as const : first,
    }));
    return {
      moduleId: "generation.single-shot", providerId: vendorKey, modelId: modelKey, mode,
      modeId, prompt: "一个镜头", parameters: {}, references,
      referenceUrls: Object.fromEntries(references.map((ref, i) => [spendReferenceKey(ref), sources[i]!])),
      contractHash: `approved-${modeId}`, idempotencyKey: `one-shot-${modeId}`,
    };
  }

  function approvedRequest(id: string, modeId: string, first: "first_frame" | "reference" = "reference") {
    const { vendorKey, modelKey } = state.models.find(row => videoArchetypeIdFromMeta(row.meta) === id)!;
    return approvedInput(vendorKey, modelKey, "image_to_video", modeId, urls, first);
  }

  function fixture(vendorKey: string) {
    const vendor = state.vendors.find(row => row.key === vendorKey)!;
    const fetchImpl = vi.fn();
    const provider = createCatalogGenerationProvider({
      vendorKey, resolveConnection: () => ({ apiKey: "test-key" }), fetchImpl,
      catalogReader: () => ({ ...state, vendors: [{ ...vendor, enabled: true }] }),
    });
    return { provider, fetchImpl };
  }

  it.each(cases)("$id · $from → $to", ({ id, from, to }) => {
    const original = approvedRequest(id, from, "first_frame");
    const { provider, fetchImpl } = fixture(original.providerId);
    const profile = getArchetypeById(id)!;
    const mode = profile.modes.find(row => row.id === from)!;
    const fit = modeThatFitsInputs(profile, mode, { first_frame: 1, last_frame: 0, image_ref: 1 });
    expect(fit?.id).toBe(to);
    expect(() => provider.buildRequest(original)).toThrow(to);
    const approved = approvedRequest(id, fit!.id);
    expect(() => provider.buildRequest({ ...approved, referenceUrls: original.referenceUrls })).toThrow("Approved reference URL is unavailable");
    const body = provider.buildRequest(approved);
    if (to === "omni") {
      expect(body).toMatchObject({ content: [
        { type: "text" }, ...urls.map(url => ({ type: "image_url", role: "reference_image", image_url: { url } })),
      ] });
    } else {
      expect(body).toMatchObject({ mode: "reference", images: urls });
    }
    expect(body).not.toHaveProperty("image_urls");
    expect(body).not.toHaveProperty("referenceImageUrls");
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  const valid = providerReferenceValueValidator();
  it("HappyHorse 改方式后保留两张原图的顺序，核对嵌套路径，不能拿旁边的地址补", () => {
    const { provider, fetchImpl } = fixture("kie");
    const input = approvedInput("kie", "happyhorse", "text_to_video", "ref", urls);
    expect(provider.buildRequest(input)).toMatchObject({ model: "happyhorse/reference-to-video", input: { reference_image: urls } });
    expect(() => provider.buildRequest({ ...input, referenceUrls: {} })).toThrow("Approved reference URL is unavailable");
    const mode = getArchetypeById("happyhorse")!.modes.find(row => row.id === "ref")!;
    const template = { input: { reference_image: "{{request.params.reference_image}}" } };
    const placed = placeRunReferences(input, template, mode, null, valid);
    for (const images of [[urls[0]], [...urls].reverse(), [...urls, urls[1]]]) {
      const body = { input: { reference_image: images, poster: urls }, reference_image: urls };
      expect(() => assertReferencesReachBody(input, placed.parameters, body, valid, placed.nativeSlots))
        .toThrow("catalog mapping dropped a resolved reference");
    }
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("HappyHorse 编辑同时保留源视频和两张图，源视频不得暗取第一条", () => {
    const { provider, fetchImpl } = fixture("kie");
    const video = "https://cdn.example/source.mp4";
    const edit = (sources: string[]) => approvedInput("kie", "happyhorse", "text_to_video", "edit", sources);
    expect(provider.buildRequest(edit([video, ...urls]))).toMatchObject({
      model: "happyhorse/video-edit", input: { video_url: video, reference_image: urls },
    });
    expect(provider.buildRequest(edit([video]))).toHaveProperty("input.video_url", video);
    expect(() => provider.buildRequest(edit([video, video]))).toThrow("conflicts with approved references");
    expect(() => provider.buildRequest({ ...edit([video]), parameters: { video_url: "https://cdn.example/other.mp4" } }))
      .toThrow("conflicts with canonical parameters");
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it.each([
    ["runway", "gen4.5", "image_to_video", "i2v", "promptImage"],
    ["runway", "gen4_turbo", "image_to_video", "i2v", "promptImage"],
    ["higgsfield", "higgsfield-ai/dop/standard", "image_to_video", "i2v", "image_url"],
    ["higgsfield", "higgsfield-ai/dop/turbo", "image_to_video", "i2v", "image_url"],
    ["agnes", "agnes-video-v2.0", "image_to_video", "i2v", "image"],
    ["kie", "topaz/image-upscale", "image_edit", "upscale", "input.image_url"],
    ["kie", "recraft/crisp-upscale", "image_edit", "upscale", "input.image"],
    ["meshy", "meshy-7", "image_to_3d", "i2m", "image_url"],
  ])("%s · %s 单图位按原角色发批准地址，拒绝两张", (vendor, model, task, mode, path) => {
    const { provider, fetchImpl } = fixture(vendor);
    const single = approvedInput(vendor, model, task, mode, urls.slice(0, 1));
    expect(provider.buildRequest(single)).toHaveProperty(path, urls[0]);
    expect(() => provider.buildRequest(approvedInput(vendor, model, task, mode, urls))).toThrow("conflicts with approved references");
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it.each([
    ["agnes", "agnes-video-v2.0", "image_to_video", "keyframes", "extra_body.image"],
    ["agnes", "agnes-image-2.1-flash", "image_edit", "edit", "extra_body.image"],
    ["modelscope", "Qwen/Qwen-Image-Edit-2511", "image_edit", "edit", "image_url"],
  ])("%s · %s 保留原生列表顺序", (vendor, model, task, mode, path) => {
    const { provider, fetchImpl } = fixture(vendor);
    expect(provider.buildRequest(approvedInput(vendor, model, task, mode, urls))).toHaveProperty(path, urls);
    expect(fetchImpl).not.toHaveBeenCalled();
  });
  it("模板改放其他字段或显式参数互换两张图，都不能冒充批准的参考列表", () => {
    const mode = getArchetypeById("agnes-video-2.5")!.modes.find(row => row.id === "reference")!;
    const input = approvedRequest("agnes-video-2.5", mode.id);
    const template = { images: "{{request.params.images}}" };
    const placed = placeRunReferences(input, template, mode, null, valid);
    expect(() => assertReferencesReachBody(input, placed.parameters, { images: [urls[0]], poster: urls[1] }, valid, placed.nativeSlots))
      .toThrow("catalog mapping dropped a resolved reference");
    expect(() => placeRunReferences({ ...input, parameters: { images: [...urls].reverse() } }, template, mode, null, valid))
      .toThrow("conflicts with canonical parameters");
  });
  it("参考列表里不能混入未批准的首帧", () => {
    const mode = getArchetypeById("volcengine-seedance-2")!.modes.find(row => row.id === "omni")!;
    const template = { content: ["{{request.params.volcengine_image_contents}}"] };
    const request = approvedRequest("volcengine-seedance-2", mode.id);
    const placed = placeRunReferences(request, template, mode, null, valid);
    const content = [
      { type: "image_url", role: "first_frame", image_url: { url: "https://cdn.example/other.png" } },
      ...urls.map(url => ({ type: "image_url", role: "reference_image", image_url: { url } })),
    ];
    expect(() => assertReferencesReachBody(request, placed.parameters, { content }, valid, placed.nativeSlots))
      .toThrow("catalog mapping dropped a resolved reference");
  });
});
