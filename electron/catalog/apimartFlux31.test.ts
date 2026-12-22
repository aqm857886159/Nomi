import { describe, expect, it } from "vitest";
import { buildHttpRequest, buildTemplateContext } from "../ai/requestPipeline";
import { quoteFinalRequest } from "../ai/onboarding/vendorPricePreview";
import { renderFinalPriceRequest } from "../ai/onboarding/vendorPriceRequest";
import { createGenerationNode } from "../../src/workbench/generationCanvas/model/graphOps";
import type { GenerationCanvasEdge, GenerationCanvasNode } from "../../src/workbench/generationCanvas/model/generationCanvasTypes";
import { priceRequest } from "../../src/workbench/generationCanvas/spend/useNodePricePreview";
import { buildModelControls, defaultPatchForControls, parameterControlChangePatch } from "../../src/workbench/generationCanvas/nodes/controls/parameterControlModel";
import { getArchetypeById } from "../shared/modelArchetypes/builtInCatalog";
import { APIMART_IMAGE_MODELS } from "./apimartImages";
import { APIMART_VIDEO_MODELS } from "./apimartVideos";
import { modelReferenceSelection } from "./modelCatalogListing";
import { imageEditGuardError } from "./taskParamsGuard";
import { applyParamMap } from "./paramTranslate";
import { applyBuiltinSeeds } from "./seedBuiltins";
import { applyHeadlessParamDefaults, taskTemplateParams } from "./taskParams";

// FLUX 3.1 图像 / 视频（APIMart）：每个方式真实发出去的整份请求体、参考素材发到上限、28 个价目档位。
// 期望值手抄自官方文档与型号页（2026-12-22），不从声明里推。

const url = (name: string) => `https://example.invalid/${name}`;
const images = (n: number) => Array.from({ length: n }, (_, i) => url(`ref-${i + 1}.png`));

/** 走发送前主人 + 目录模板造出这一次真发的请求体（和另外两条真实发送口同一串函数）。 */
function send(modelKey: string, taskKind: string, input: Record<string, unknown> = {}): Record<string, unknown> {
  const model = [...APIMART_IMAGE_MODELS, ...APIMART_VIDEO_MODELS].find((item) => item.modelKey === modelKey)!;
  expect(model, `${modelKey} 不在目录里`).toBeTruthy();
  const mapping = model.mappings.find((item) => item.taskKind === taskKind)!;
  const selection = modelReferenceSelection("apimart", { modelKey, meta: { archetypeId: model.archetypeId } }, taskKind as never, undefined);
  const extras = applyHeadlessParamDefaults({ modelKey, ...input }, selection, mapping.create.defaultParams, mapping.create.body) ?? {};
  const request = { kind: taskKind, prompt: "a fox", extras };
  const context = buildTemplateContext({
    request: request as never, params: applyParamMap(mapping.create.paramMap, taskTemplateParams(request as never)),
    model: { modelKey }, modelKey, apiKey: "TEST_SECRET",
  });
  return buildHttpRequest({ baseUrl: "https://api.apimart.ai", authType: "bearer", apiKey: "TEST_SECRET", context, operation: mapping.create })
    .body as Record<string, unknown>;
}

const IMAGE_DEFAULTS = {
  model: "flux-3.1-image", prompt: "a fox", mode: "quality", resolution: "1MP", aspect_ratio: "auto",
  grounding: "off", output_format: "jpeg", safety_tolerance: 2, nsfw_check: false,
};
const VIDEO_DEFAULTS = {
  model: "flux-3.1-video", prompt: "a fox", mode: "quality", resolution: "hd", duration: 5, aspect_ratio: "auto",
  safety_tolerance: 2, nsfw_check: false,
};

describe("FLUX 3.1：型号在菜单目录里", () => {
  it("图像与视频两个型号都有档案和方式", () => {
    expect(APIMART_IMAGE_MODELS.map((model) => model.modelKey)).toContain("flux-3.1-image");
    expect(APIMART_VIDEO_MODELS.map((model) => model.modelKey)).toContain("flux-3.1-video");
    expect(getArchetypeById("flux-3.1-image")?.modes.map((mode) => mode.id)).toEqual(["t2i", "i2i"]);
    expect(getArchetypeById("flux-3.1-video")?.modes.map((mode) => mode.id)).toEqual(["t2v", "first", "ref"]);
  });
});

describe("FLUX 3.1：每个方式发出去的整份请求体", () => {
  it("图像文生", () => {
    expect(send("flux-3.1-image", "text_to_image")).toEqual(IMAGE_DEFAULTS);
  });
  it("图像改图：参考图发到官方上限 10 张", () => {
    expect(send("flux-3.1-image", "image_edit", { image_urls: images(10) })).toEqual({ ...IMAGE_DEFAULTS, image_urls: images(10) });
  });
  it("图像蒙版改图：9 张参考图 + 蒙版，比例跟随首图", () => {
    const input = { image_urls: images(9), mask_url: url("mask.png"), aspect_ratio: "match_first_image" };
    expect(send("flux-3.1-image", "image_edit", input)).toEqual({ ...IMAGE_DEFAULTS, ...input });
  });
  it("自定义宽高：宽高一起发，清晰度和比例不发；只填一个则照发让供应商拒收", () => {
    const { resolution: _resolution, aspect_ratio: _ratio, ...rest } = IMAGE_DEFAULTS;
    expect(send("flux-3.1-image", "text_to_image", { custom_width: "2048", custom_height: 1536 })).toEqual({ ...rest, width: 2048, height: 1536 });
    expect(send("flux-3.1-image", "text_to_image", { custom_width: 2048 })).toEqual({ ...IMAGE_DEFAULTS, width: 2048 });
  });
  it("视频文生", () => {
    expect(send("flux-3.1-video", "text_to_video")).toEqual(VIDEO_DEFAULTS);
  });
  it("视频首帧", () => {
    expect(send("flux-3.1-video", "image_to_video", { first_frame_image: url("first.png") }))
      .toEqual({ ...VIDEO_DEFAULTS, first_frame_image: url("first.png") });
  });
  it("视频参考 / 编辑：图、视频、音频混合发到合计上限 8 个", () => {
    const refs = { image_urls: images(4), video_urls: [url("a.mp4"), url("b.mp4")], audio_urls: [url("a.wav"), url("b.wav")] };
    expect(send("flux-3.1-video", "image_to_video", refs)).toEqual({ ...VIDEO_DEFAULTS, ...refs });
  });
});

// 型号页价目（美元）：图像按张；视频每秒单价 [无参考, 带参考]。
const IMAGE_PRICES = { fast: [0.015, 0.024, 0.04, 0.066, 0.089, 0.11], quality: [0.03, 0.042, 0.06, 0.13, 0.203, 0.28] } as const;
const IMAGE_TIERS = ["1MP", "2MP", "4MP", "8MP", "12MP", "16MP"];
const VIDEO_PRICES = {
  fast: { hd: [0.1, 0.11], fhd: [0.2, 0.21], qhd: [0.26, 0.28], uhd: [0.39, 0.42] },
  quality: { hd: [0.12, 0.13], fhd: [0.22, 0.23], qhd: [0.28, 0.3], uhd: [0.41, 0.44] },
} as const;

describe("FLUX 3.1：发送前约价", () => {
  const catalog = applyBuiltinSeeds({ version: 3, vendors: [], models: [], mappings: [], apiKeysByVendor: {} }, "2026-12-22T00:00:00Z").state;
  const quote = (modelKey: string, kind: string, modeId: string, archetypeInput: Record<string, unknown>) => quoteFinalRequest({
    vendorKey: "apimart",
    request: { kind: kind as never, prompt: "a fox", extras: { modelKey, archetype: { id: modelKey, modeId }, archetypeInput, ...archetypeInput } },
  }, catalog);
  const estimate = (usd: number) => ({ kind: "estimate", origin: "snapshot", unit: "usd", usd: expect.closeTo(usd, 9) });

  it.each(["fast", "quality"] as const)("图像 %s：六个像素档，文生与带参考图同价", (mode) => {
    IMAGE_TIERS.forEach((resolution, i) => {
      expect(quote("flux-3.1-image", "text_to_image", "t2i", { mode, resolution }), resolution).toMatchObject(estimate(IMAGE_PRICES[mode][i]!));
      expect(quote("flux-3.1-image", "image_edit", "i2i", { mode, resolution, image_urls: images(10) }), resolution).toMatchObject(estimate(IMAGE_PRICES[mode][i]!));
    });
  });
  it.each([
    [1000, 1500, "1MP"], [1001, 1500, "2MP"], [2000, 1500, "2MP"], [3000, 2000, "4MP"], [4000, 2500, "8MP"], [4000, 3500, "12MP"], [4096, 4096, "16MP"],
  ] as const)("图像自定义 %i × %i 按总像素归到 %s 档（等于分界按低档）", (width, height, tier) => {
    expect(quote("flux-3.1-image", "text_to_image", "t2i", { custom_width: width, custom_height: height }))
      .toMatchObject(estimate(IMAGE_PRICES.quality[IMAGE_TIERS.indexOf(tier)]!));
  });
  it.each(["fast", "quality"] as const)("视频 %s：四个清晰度 × 有无参考，每秒价 × 时长", (mode) => {
    for (const [resolution, [plain, ref]] of Object.entries(VIDEO_PRICES[mode])) {
      const base = { mode, resolution, duration: 10 };
      expect(quote("flux-3.1-video", "text_to_video", "t2v", base), resolution).toMatchObject(estimate(plain * 10));
      expect(quote("flux-3.1-video", "image_to_video", "first", { ...base, first_frame_image: url("first.png") }), resolution).toMatchObject(estimate(plain * 10));
      for (const media of [{ image_urls: images(1) }, { video_urls: [url("a.mp4")] }, { audio_urls: [url("a.wav")] }]) {
        expect(quote("flux-3.1-video", "image_to_video", "ref", { ...base, ...media }), resolution).toMatchObject(estimate(ref * 10));
      }
    }
  });
  it("打开提交前内容审核时不给假约价", () => {
    expect(quote("flux-3.1-video", "text_to_video", "t2v", { nsfw_check: true, resolution: "hd", duration: 5 })).toMatchObject({ kind: "unknown" });
  });
});

describe("FLUX 3.1：从画布节点走到约价和发出的请求体", () => {
  const catalog = applyBuiltinSeeds({ version: 3, vendors: [], models: [], mappings: [], apiKeysByVendor: {} }, "2026-12-22T00:00:00Z").state;
  const asset = (name: string) => `nomi-local://asset/p/${name}`;
  type Ref = { kind: "image" | "video" | "audio"; mode: GenerationCanvasEdge["mode"] };
  function fromNode(kind: "image" | "video", modeId: string, input: Record<string, unknown>, refs: Ref[] = []) {
    const modelKey = `flux-3.1-${kind}`;
    const base = createGenerationNode({ id: "n", kind, prompt: "a fox" });
    const node: GenerationCanvasNode = { ...base, meta: { modelKey, modelVendor: "apimart", vendor: "apimart", archetype: { id: modelKey, modeId }, ...input, archetypeInput: input } };
    const sources = refs.map((ref, i) => ({ id: `s${i}`, kind: ref.kind, title: `s${i}`, position: { x: 0, y: 0 }, meta: {},
      result: { type: ref.kind, url: asset(`s${i}`) } }) as never as GenerationCanvasNode);
    const edges: GenerationCanvasEdge[] = refs.map((ref, i) => ({ id: `e${i}`, source: `s${i}`, target: "n", mode: ref.mode, order: i }));
    const payload = priceRequest(node, { nodes: [...sources, node], edges })!;
    const final = renderFinalPriceRequest(payload, catalog) as { body: Record<string, unknown> };
    const create = APIMART_VIDEO_MODELS.concat(APIMART_IMAGE_MODELS as never).find((item) => item.modelKey === modelKey)!
      .mappings.find((item) => item.taskKind === payload.request.kind)!.create;
    const guard = imageEditGuardError(payload.request.kind, payload.request, true, modelKey, create.body);
    return { body: final.body, quote: quoteFinalRequest(payload, catalog), guard };
  }
  const exact = (usd: number) => ({ kind: "estimate", origin: "snapshot", unit: "usd", usd: expect.closeTo(usd, 9) });

  /** 参数面板这一层：档案声明 → 控件 → 默认补丁 / 点选补丁（用户真正走的那条）。 */
  const panel = (modelKey: string, kind: "image" | "video", modeId: string) => {
    const mode = getArchetypeById(modelKey)!.modes.find((item) => item.id === modeId)!;
    const controls = buildModelControls({ parameters: mode.params }, kind === "image", kind === "video");
    const click = (key: string, raw: string) => {
      const found = controls.find((control) => control.key === key)!;
      expect(found.binding, key).toBe("parameter");
      return parameterControlChangePatch(found as never, raw);
    };
    return { defaults: defaultPatchForControls(controls), click };
  };

  it.each([["image", "t2i"], ["video", "t2v"]] as const)("参数面板 %s：默认值不种自定义宽高，点安全容忍度发数字", (kind, modeId) => {
    const { defaults, click } = panel(`flux-3.1-${kind}`, kind, modeId);
    expect(defaults).not.toHaveProperty("custom_width");
    expect(defaults).not.toHaveProperty("custom_height");
    const got = fromNode(kind, modeId, { ...defaults, ...click("safety_tolerance", "3") });
    expect(got.body.safety_tolerance).toBe(3);
    expect(got.body).not.toHaveProperty("width");
    expect(got.body.resolution).toBe(kind === "image" ? "1MP" : "hd");
    expect(got.quote).toMatchObject(exact(kind === "image" ? 0.03 : 0.6));
  });
  it("图像文生：自由输入框里的字符串宽高按数字发出，按总像素约价", () => {
    const got = fromNode("image", "t2i", { custom_width: "2048", custom_height: "1536" });
    expect(got.body).toMatchObject({ model: "flux-3.1-image", width: 2048, height: 1536 });
    expect(got.body).not.toHaveProperty("resolution");
    expect(got.quote).toMatchObject(exact(0.06));
  });
  it.each(["match_first_image", "16:9"])("图像改图：连线参考图 + 比例 %s", (aspect_ratio) => {
    const got = fromNode("image", "i2i", { aspect_ratio, resolution: "2MP" }, [{ kind: "image", mode: "reference" }]);
    expect(got.body).toMatchObject({ aspect_ratio, resolution: "2MP", image_urls: [asset("s0")] });
    expect(got.quote).toMatchObject(exact(0.042));
  });
  it("视频文生", () => {
    const got = fromNode("video", "t2v", { resolution: "fhd", duration: 10 });
    expect(got.body).toMatchObject({ model: "flux-3.1-video", resolution: "fhd", duration: 10 });
    expect(got.quote).toMatchObject(exact(2.2));
  });
  it("视频首帧：连线首帧按无参考档", () => {
    const got = fromNode("video", "first", { resolution: "fhd", duration: 5 }, [{ kind: "image", mode: "first_frame" }]);
    expect(got.body).toMatchObject({ first_frame_image: asset("s0") });
    expect(got.body).not.toHaveProperty("image_urls");
    expect(got.quote).toMatchObject(exact(1.1));
  });
  it.each([["image", "image_urls"], ["video", "video_urls"], ["audio", "audio_urls"]] as const)("视频参考：连一个%s参考走 REF 档", (kind, key) => {
    const got = fromNode("video", "ref", { resolution: "fhd", duration: 5 }, [{ kind, mode: "reference" }]);
    expect(got.body[key]).toEqual([asset("s0")]);
    // 只给视频或音频参考也得过发送前的缺图闸（官方：改视频只给 video_urls）。
    expect(got.guard).toBeNull();
    expect(got.quote).toMatchObject(exact(1.15));
  });
});
