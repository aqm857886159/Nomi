// 「Agent 说的比例」落到所选模式的真实键（`docs/plan/2026-10-05-agent-aspect-ratio-semantic.md`）。
//
// 用的是**真档案**（`MODEL_ARCHETYPES`），不是手写的参数表：这一族缺陷的根就在「各家键名不一样」，
// 夹具自己编一个键名就测不到它。四种键名各一家：Z-Image `size`、Nano Banana 2 kie `aspect_ratio` /
// apimart `size`、Agnes 2.1 `ratio`（旁边还有一个叫 `size` 的清晰度控件）、RunningHub 可灵 `aspectRatio`。
import { describe, expect, it } from "vitest";

import { ContractCompilationError, compileExecutionContract, type PlanCandidate } from "./executionContract";
import { normalizeAuthoredCandidate } from "./mcpGenerationVideoResolve";
import { createModuleRegistry } from "./moduleRegistry";
import { resolvePlanPatch } from "./generationPlanPatch";

const capabilities = { submitIdempotency: true, query: true, reconcile: true, cancel: true };
const registry = createModuleRegistry([{
  moduleId: "generation.single-shot",
  version: "1.0.0",
  inputKinds: ["text", "image"],
  outputKinds: ["image", "video"],
  modes: ["text_to_image", "image_edit", "text_to_video", "image_to_video"],
  parameterSchema: {},
  assetInputSchema: { references: { kind: "image", max: 14 } },
  providers: [
    { providerId: "apimart", models: [
      { modelId: "z-image-turbo", modes: ["text_to_image"], parameterSchema: {}, capabilities },
      { modelId: "gemini-3.1-flash-image-preview", modes: ["text_to_image"], parameterSchema: {}, capabilities },
    ] },
    { providerId: "kie", models: [{ modelId: "nano-banana-2", modes: ["text_to_image"], parameterSchema: {}, capabilities }] },
    { providerId: "agnes", models: [
      { modelId: "agnes-image-2.1-flash", modes: ["text_to_image"], parameterSchema: {}, capabilities },
    ] },
    { providerId: "modelscope", models: [
      { modelId: "Tongyi-MAI/Z-Image-Turbo", modes: ["text_to_image"], parameterSchema: {}, capabilities },
    ] },
    { providerId: "runninghub", models: [
      { modelId: "kling-v3.0-pro", modes: ["text_to_video", "image_to_video"], parameterSchema: {}, capabilities },
      { modelId: "seedance-2.0-global", modes: ["text_to_video"], parameterSchema: {}, capabilities },
    ] },
    { providerId: "runway", models: [
      { modelId: "wan/3-0-video", modes: ["text_to_video"], parameterSchema: {}, capabilities },
      { modelId: "veo3.1_fast", modes: ["text_to_video"], parameterSchema: {}, capabilities },
      { modelId: "seedance2_fast", modes: ["text_to_video"], parameterSchema: {}, capabilities },
      { modelId: "gen4_image", modes: ["text_to_image"], parameterSchema: {}, capabilities },
      { modelId: "gemini_image3_pro", modes: ["text_to_image"], parameterSchema: {}, capabilities },
      { modelId: "gpt_image_2", modes: ["text_to_image"], parameterSchema: {}, capabilities },
      { modelId: "seedream5_lite", modes: ["text_to_image"], parameterSchema: {}, capabilities },
    ] },
    // 没有档案、参数表只在目录里的那种模型（自接 / 中转站）：翻译读的是 registry 那一份。
    { providerId: "relay", models: [
      { modelId: "custom-image", modes: ["text_to_image"], parameterSchema: { aspect_ratio: { type: "enum", enum: ["16:9", "1:1"] }, seed: { type: "number" } }, capabilities },
      // 像素档、目录里没声明默认值：同一个比例两档分辨率，判不出要哪一档。
      { modelId: "pixel-image", modes: ["text_to_image"], parameterSchema: { aspect_ratio: { type: "enum", enum: ["1280:720", "1920:1080", "1024:1024"] } }, capabilities },
    ] },
  ],
}]);

const candidate = (providerId: string, modelId: string, mode: string, parameters: Record<string, unknown>): PlanCandidate => ({
  candidateId: "cand-1", revision: 1, moduleId: "generation.single-shot",
  providerId, modelId, mode, prompt: "海边日出", parameters, references: [],
});

const translate = (providerId: string, modelId: string, mode: string, parameters: Record<string, unknown>) =>
  normalizeAuthoredCandidate(candidate(providerId, modelId, mode, parameters), registry, undefined).candidate.parameters;

function rejection(run: () => unknown): ContractCompilationError {
  try { run(); } catch (error) {
    expect(error).toBeInstanceOf(ContractCompilationError);
    return error as ContractCompilationError;
  }
  throw new Error("expected a refusal");
}

describe("语义比例 → 所选模式的真实键", () => {
  it("Z-Image（apimart）落 size：用户说 16:9，候选里就是 size=16:9，不再是出厂 1:1", () => {
    expect(translate("apimart", "z-image-turbo", "text_to_image", { aspectRatio: "16:9" })).toEqual({ size: "16:9" });
  });

  it("Nano Banana 2 落它自己那家的键：kie 叫 aspect_ratio，apimart 叫 size（同一档案、按供应商分层）", () => {
    expect(translate("kie", "nano-banana-2", "text_to_image", { aspectRatio: "1:1" })).toEqual({ aspect_ratio: "1:1" });
    expect(translate("apimart", "gemini-3.1-flash-image-preview", "text_to_image", { aspectRatio: "1:1" })).toEqual({ size: "1:1" });
  });

  it("Agnes 2.1 落 ratio——判据看选项不看键名：旁边那个叫 size 的是清晰度，原样不动", () => {
    expect(translate("agnes", "agnes-image-2.1-flash", "text_to_image", { aspectRatio: "16:9", size: "2K" }))
      .toEqual({ ratio: "16:9", size: "2K" });
  });

  it("真实键本来就叫 aspectRatio 的（RunningHub 可灵）：照样过选项校验，落同名键", () => {
    // 时长在门里是数字 5（声明门把可灵的 "5" 档规整成 5）；发出去时出口按声明编回 "5"（paramValue.ts encodeParamsForWire）。
    expect(translate("runninghub", "kling-v3.0-pro", "text_to_video", { aspectRatio: "9:16", duration: "5" }))
      .toEqual({ aspectRatio: "9:16", duration: 5 });
    expect(translate("runninghub", "kling-v3.0-pro", "text_to_video", { aspectRatio: "4:3" })).toEqual({ aspectRatio: "16:9" });
  });

  it("没有档案的模型读 registry 的参数表", () => {
    expect(translate("relay", "custom-image", "text_to_image", { aspectRatio: "16:9", seed: 3 })).toEqual({ aspect_ratio: "16:9", seed: 3 });
  });

  it("写法宽容：全角冒号、带空格、具名桶都认，落的是选项自己的值", () => {
    expect(translate("apimart", "z-image-turbo", "text_to_image", { aspectRatio: "16：9" })).toEqual({ size: "16:9" });
    expect(translate("apimart", "z-image-turbo", "text_to_image", { aspectRatio: " 9 : 16 " })).toEqual({ size: "9:16" });
    expect(translate("apimart", "z-image-turbo", "text_to_image", { aspectRatio: "landscape_16_9" })).toEqual({ size: "16:9" });
  });

  it("auto 照实送该控件自己的自动档（auto / adaptive）", () => {
    expect(translate("kie", "nano-banana-2", "text_to_image", { aspectRatio: "auto" })).toEqual({ aspect_ratio: "auto" });
    expect(translate("runninghub", "seedance-2.0-global", "text_to_video", { aspectRatio: "auto" })).toEqual({ ratio: "adaptive" });
  });

  it("没写比例时，已支持的其他设置不变", () => {
    const input = candidate("relay", "custom-image", "text_to_image", { seed: 32 });
    expect(normalizeAuthoredCandidate(input, registry, undefined)).toEqual({ candidate: input, adjustments: [], clearedParameters: [] });
  });
});

describe("翻不了就当场拒，带合法值，绝不回落默认", () => {
  it("Z-Image 要 21:9，改成最近的横幅档并明确告知", () => {
    const result = normalizeAuthoredCandidate(candidate("apimart", "z-image-turbo", "text_to_image", { aspectRatio: "21:9" }), registry, undefined);
    expect(result.candidate.parameters).toEqual({ size: "16:9" });
    expect(result.adjustments).toMatchObject([{ field: "aspectRatio", requested: "21:9", applied: "16:9" }]);
  });

  it("没有自动档的模型要 auto 也拒（Z-Image）", () => {
    expect(rejection(() => translate("apimart", "z-image-turbo", "text_to_image", { aspectRatio: "auto" })).code).toBe("parameter_not_in_enum");
  });

  it("不是比例的写法（「竖屏」）拒，并列出合法值", () => {
    const error = rejection(() => translate("apimart", "z-image-turbo", "text_to_image", { aspectRatio: "竖屏" }));
    expect(error.rejection?.allowedValues).toContain("9:16");
  });

  it("像素档取最近的横幅，跟随首帧的模式不设比例并告知", () => {
    expect(translate("modelscope", "Tongyi-MAI/Z-Image-Turbo", "text_to_image", { aspectRatio: "16:9" })).toEqual({ size: "1280x720" });
    const close = normalizeAuthoredCandidate(candidate("modelscope", "Tongyi-MAI/Z-Image-Turbo", "text_to_image", { aspectRatio: "21:9" }), registry, undefined);
    expect(close.adjustments).toMatchObject([{ requested: "21:9", applied: close.candidate.parameters.size }]);
    const frame = normalizeAuthoredCandidate(candidate("runninghub", "kling-v3.0-pro", "image_to_video", { aspectRatio: "16:9" }), registry, undefined);
    expect(frame.clearedParameters).toEqual(["aspectRatio"]);
    expect(frame.candidate.parameters).not.toHaveProperty("aspectRatio");
  });


  it("同一件事写两处且不一样：aspectRatio 与 parameters 里的真实键 → 拒；一样 → 放行", () => {
    expect(() => translate("apimart", "z-image-turbo", "text_to_image", { aspectRatio: "16:9", size: "1:1" })).toThrow(/two different ratios/);
    expect(translate("apimart", "z-image-turbo", "text_to_image", { aspectRatio: "16:9", size: "16:9" })).toEqual({ size: "16:9" });
  });

  it("类型不对拒", () => {
    expect(rejection(() => translate("apimart", "z-image-turbo", "text_to_image", { aspectRatio: 1.78 })).code).toBe("parameter_type_mismatch");
  });

  it("陷阱拆掉了：漏翻到编译口的 aspectRatio 是未知参数（以前是意图键，continue 掉、不上线缆、不报错）", () => {
    const error = rejection(() => compileExecutionContract(
      candidate("relay", "custom-image", "text_to_image", { aspectRatio: "16:9" }), registry,
    ));
    expect(error.code).toBe("unknown_parameter");
    expect(error.rejection?.closestKey).toBe("aspect_ratio");
  });
});

describe("像素档（Runway 那一层：选项是 1280:720 这种像素串）——比例相等就对上，同比例多档按同一档挑", () => {
  it("视频、精确比例、两档同比例（Veo 3.1）：取和默认 1280:720 同档的；9:16 同理", () => {
    expect(translate("runway", "veo3.1_fast", "text_to_video", { aspectRatio: "16:9" })).toEqual({ aspect_ratio: "1280:720" });
    expect(translate("runway", "veo3.1_fast", "text_to_video", { aspectRatio: "9:16" })).toEqual({ aspect_ratio: "720:1280" });
  });

  it("这一镜写着的那一档优先于默认：已经是 1920:1080 再说 16:9，留在 1080 档（不算两处冲突）", () => {
    expect(translate("runway", "veo3.1_fast", "text_to_video", { aspectRatio: "16:9", aspect_ratio: "1920:1080" })).toEqual({ aspect_ratio: "1920:1080" });
  });

  it("等面积分档（Seedance 2）：1:1 落 960:960、21:9 落 1470:630（都和 1280:720 同档）", () => {
    expect(translate("runway", "seedance2_fast", "text_to_video", { aspectRatio: "1:1" })).toEqual({ aspect_ratio: "960:960" });
    expect(translate("runway", "seedance2_fast", "text_to_video", { aspectRatio: "21:9" })).toEqual({ aspect_ratio: "1470:630" });
  });

  it("按短边分档、带「自动 + 分辨率档」（Wan 3.0）：16:9 → 1280:720，1:1 → 720:720，auto → auto_720p", () => {
    expect(translate("runway", "wan/3-0-video", "text_to_video", { aspectRatio: "16:9" })).toEqual({ aspect_ratio: "1280:720" });
    expect(translate("runway", "wan/3-0-video", "text_to_video", { aspectRatio: "1:1" })).toEqual({ aspect_ratio: "720:720" });
    expect(translate("runway", "wan/3-0-video", "text_to_video", { aspectRatio: "auto" })).toEqual({ aspect_ratio: "auto_720p" });
  });

  it("图片、同档里有精确与近似两项（gen4）：取比例最贴的 1280:720；1:1 就是默认那一档 1024:1024", () => {
    expect(translate("runway", "gen4_image", "text_to_image", { aspectRatio: "16:9" })).toEqual({ aspect_ratio: "1280:720" });
    expect(translate("runway", "gen4_image", "text_to_image", { aspectRatio: "1:1" })).toEqual({ aspect_ratio: "1024:1024" });
  });

  it("供应商只有取整的横幅时报告实际值", () => {
    const result = normalizeAuthoredCandidate(candidate("runway", "gemini_image3_pro", "text_to_image", { aspectRatio: "16:9" }), registry, undefined);
    // 2752/1536 与 16/9 相差约 0.014，1344/768 相差约 0.028。
    expect(result.candidate.parameters).toMatchObject({ aspect_ratio: "2752:1536" });
    expect(result.adjustments).toMatchObject([{ requested: "16:9", applied: "2752:1536" }]);
  });

  it("大图只在几何完全一致的档里选择，不把2848:1600当成16:9", () => {
    expect(translate("runway", "gpt_image_2", "text_to_image", { aspectRatio: "16:9" })).toEqual({ aspect_ratio: "2560:1440" });
    expect(translate("runway", "seedream5_lite", "text_to_image", { aspectRatio: "16:9" })).toEqual({ aspect_ratio: "4096:2304" });
  });

  it("同一比例无参照、无默认，取像素更少的一档", () => {
    expect(translate("relay", "pixel-image", "text_to_image", { aspectRatio: "16:9" })).toEqual({ aspect_ratio: "1280:720" });
    // 只有一档同比例时不需要参照：1:1 就是 1024:1024。
    expect(translate("relay", "pixel-image", "text_to_image", { aspectRatio: "1:1" })).toEqual({ aspect_ratio: "1024:1024" });
  });

  it("像素档里没有这个比例照样拒（Veo 3.1 没有 1:1）", () => {
    expect(rejection(() => translate("runway", "veo3.1_fast", "text_to_video", { aspectRatio: "1:1" })).code).toBe("parameter_not_in_enum");
  });
});

describe("改草稿那一扇门：落盘的是翻译之后的参数", () => {
  it("改比例 → normalizedPatch.parameters 是真实键（只落 userPatch 原样，下一次读盘会把 aspectRatio 当残留清掉）", () => {
    const base = candidate("apimart", "z-image-turbo", "text_to_image", { size: "1:1" });
    const { normalizedPatch } = resolvePlanPatch({ baseCandidate: base, userPatch: { parameters: { aspectRatio: "9:16" } }, registry });
    expect(normalizedPatch.parameters).toEqual({ size: "9:16" });
  });

  it("改草稿时也落实际档位并交代换值", () => {
    const base = candidate("apimart", "z-image-turbo", "text_to_image", {});
    expect(resolvePlanPatch({ baseCandidate: base, userPatch: { parameters: { aspectRatio: "21:9" } }, registry }))
      .toMatchObject({ normalizedPatch: { parameters: { size: "16:9" } }, adjustments: [{ requested: "21:9", applied: "16:9" }] });
  });
});

// 历史报告十二条 Seedream 比例拒收的边界形状；不是完整 Agent 回合重跑。
describe("Seedream 历史比例拒收重放", () => {
  it.each([
    ["P03[5]", "doubao-seedream-5-0-260128", "9:16"],
    ["P04[2]", "doubao-seedream-4-5-251128", "1:1"],
    ["P15[3]", "doubao-seedream-4-5-251128", "9:16"],
    ["P16[4]", "doubao-seedream-5-0-pro-260628", "16:9"],
    ["P18[4]", "doubao-seedream-4-0-250828", "9:16"],
    ["P23[7]", "doubao-seedream-4-5-251128", "16:9"],
    ["P24[4]", "doubao-seedream-4-5-251128", "16:9"],
    ["P25[3]", "doubao-seedream-5-0-260128", "16:9"],
    ["P26[3]", "doubao-seedream-5-0-pro-260628", "16:9"],
    ["P29[5]", "doubao-seedream-4-5-251128", "16:9"],
    ["P31[4]", "doubao-seedream-4-5-251128", "16:9"],
    ["P24[5]", "doubao-seedream-4-5-251128", "16:9"],
  ])("%s %s %s 落到合法像素档", (_id, modelId, ratio) => {
    const params = translate("volcengine", modelId!, "text_to_image", { aspectRatio: ratio });
    expect(params.size).toMatch(/^\d+x\d+$/);
    expect(params).not.toHaveProperty("aspectRatio");
  });
  it.each(["2560x1440", "2560×1440", "2560*1440"])("%s 在火山保留精确档，在 APIMart 落比例", value => {
    expect(translate("volcengine", "doubao-seedream-4-5-251128", "text_to_image", { aspectRatio: value })).toEqual({ size: "2560x1440" });
    expect(translate("apimart", "doubao-seedream-4.5", "text_to_image", { aspectRatio: value })).toEqual({ size: "16:9" });
  });
  it.each(["abcx", "0x720", "2560x"])("%s 宿主照旧拒收", value => {
    expect(() => translate("volcengine", "doubao-seedream-4-5-251128", "text_to_image", { aspectRatio: value })).toThrow();
  });
});

describe("起草设置同一处交代", () => {
  const normalize = (parameters: Record<string, unknown>) =>
    normalizeAuthoredCandidate(candidate("relay", "custom-image", "text_to_image", parameters), registry, undefined);
  it("同向最近一档和没有的设置都由返回值交代，不等回调", () => {
    const result = normalize({ aspectRatio: "21:9", duration: 4, seed: 5, mist: "on" });
    expect(result.candidate.parameters).toEqual({ aspect_ratio: "16:9", seed: 5 });
    expect(result.adjustments).toMatchObject([{ field: "aspectRatio", requested: "21:9", applied: "16:9" }]);
    expect(result.clearedParameters).toEqual(["durationSec", "mist"]);
  });
  it("竖幅不可被换成横幅或正方形，两个时长也不能互相盖住", () => {
    expect(() => normalize({ aspectRatio: "9:16" })).toThrow(/9:16/);
    expect(() => normalize({ duration: 4, durationSeconds: 6 })).toThrow(/duration/);
  });
  it("同方向也不能接受两处不同的意图，包括取整后会落到同一档的情况", () => {
    expect(() => normalize({ aspectRatio: "21:9", aspect_ratio: "16:9" })).toThrow(/two different ratios/);
  });
});
