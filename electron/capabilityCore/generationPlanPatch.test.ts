// 候选补丁的并入规则（`resolvePlanPatch`）：只换了生成方式（档案模式 id）时，种类跟着这个生成方式走。
// 付费卡上切「文生图 / 图生图」、画布连来参考图时卡自己切过去，发给宿主的都只有 modeId；
// 种类不跟，派发就按旧种类挑供应商的 mapping（2026-10-02 pb02：文生图那一份不收参考图，点下去在出站前被拒）。
import { describe, expect, it, vi } from "vitest";

import type { PlanCandidate } from "./executionContract";
import { stamp } from "../shared/agentCapabilities/seenWrite";
import { WRITTEN_DRAFT_FIELDS, writtenDraftFields, type CheckedCanvasEdit } from "../shared/agentLane/draftCanvasLanding";
import { executeCanvasPlanPatchBatch, newDraftReceipt, resolvePlanPatch } from "./generationPlanPatch";
import { createModuleRegistry } from "./moduleRegistry";

const capabilities = { submitIdempotency: true, query: true, reconcile: true, cancel: true };
// 目录里的拼法故意用连字符：写回的必须是目录自己的那一种。
const registry = createModuleRegistry([{
  moduleId: "generation.single-shot",
  version: "test",
  inputKinds: ["text", "image"],
  outputKinds: ["image"],
  modes: ["text-to-image", "image-edit"],
  parameterSchema: {},
  assetInputSchema: { references: { kind: "asset", max: 8 } },
  providers: [{
    providerId: "apimart",
    models: [
      { modelId: "gpt-image-2", modes: ["text-to-image", "image-edit"], parameterSchema: {}, capabilities },
      // 同一个档案（按身份认出 GPT Image 2），目录里却只声明了文生图。
      { modelId: "gpt-image-2-text-to-image", modes: ["text-to-image"], parameterSchema: {}, capabilities },
    ],
  }],
}]);

const IMG_REF: PlanCandidate["references"] = [
  { assetId: "asset-img-1", contentHash: "a".repeat(64), version: 1, kind: "image" },
];

function base(overrides: Partial<PlanCandidate> = {}): PlanCandidate {
  return {
    candidateId: "cand-1", revision: 1, moduleId: "generation.single-shot", providerId: "apimart", modelId: "gpt-image-2",
    mode: "text-to-image", prompt: "同一个人站在黄昏的海边，逆光", parameters: {}, references: [], ...overrides,
  };
}

describe("resolvePlanPatch · 种类跟着生成方式走", () => {
  it("只换成图生图（modeId i2i，带参考图）：种类跟成目录里这个模型的「改图」拼法", () => {
    const { normalizedPatch, changeset } = resolvePlanPatch({ baseCandidate: base({ references: IMG_REF }), userPatch: { modeId: "i2i" }, registry });
    expect(normalizedPatch).toMatchObject({ modeId: "i2i", mode: "image-edit" });
    expect(changeset).toMatchObject({ modeChanged: true, modelChanged: false });
  });

  it("显式切到图生图（modeId i2i）却没有参考图：当场按 mode_input_missing 拒收", () => {
    expect(() => resolvePlanPatch({ baseCandidate: base(), userPatch: { modeId: "i2i" }, registry }))
      .toThrow(/mode_input_missing/);
  });

  it("切回文生图（modeId t2i）：种类跟回文生图", () => {
    const { normalizedPatch } = resolvePlanPatch({ baseCandidate: base({ mode: "image-edit", modeId: "i2i" }), userPatch: { modeId: "t2i" }, registry });
    expect(normalizedPatch).toMatchObject({ modeId: "t2i", mode: "text-to-image" });
  });

  it("显式切到文生图（modeId t2i）却仍带着参考图：当场拒收并提示换方式或清空参考", () => {
    expect(() => resolvePlanPatch({ baseCandidate: base({ mode: "image-edit", modeId: "i2i", references: IMG_REF }), userPatch: { modeId: "t2i" }, registry }))
      .toThrow(/Mode "t2i" on apimart\/gpt-image-2 takes no references.*Use modeId "i2i" instead/i);
  });

  it("modeId 没变（同一个生成方式再发一次，带参考图）：种类不动、不算换了方式", () => {
    const { normalizedPatch, changeset } = resolvePlanPatch({ baseCandidate: base({ mode: "image-edit", modeId: "i2i", references: IMG_REF }), userPatch: { modeId: "i2i", prompt: "换一句" }, registry });
    expect(normalizedPatch).not.toHaveProperty("mode");
    expect(changeset).toBeUndefined();
  });

  it("这个模型在目录里做不了那一种：当场拒，说清它能做什么（和建镜头同一道账）", () => {
    expect(() => resolvePlanPatch({ baseCandidate: base({ modelId: "gpt-image-2-text-to-image" }), userPatch: { modeId: "i2i" }, registry }))
      .toThrow(/text-to-image/);
  });

  it("档案里没有这个生成方式：种类不猜、原样留着", () => {
    const { normalizedPatch } = resolvePlanPatch({ baseCandidate: base(), userPatch: { modeId: "no-such-mode" }, registry });
    expect(normalizedPatch).not.toHaveProperty("mode");
  });

  it("明写了种类就按明写的（不拿 modeId 覆盖调用方这一次点名的）", () => {
    const { normalizedPatch } = resolvePlanPatch({ baseCandidate: base({ references: IMG_REF }), userPatch: { modeId: "i2i", mode: "image-edit" }, registry });
    expect(normalizedPatch).toMatchObject({ mode: "image-edit", modeId: "i2i" });
  });
});

describe("resolvePlanPatch · 宿主替新装的人挑的那一镜（modelAuto）", () => {
  const videoModes = ["text-to-video", "image-to-video"];
  const videos = createModuleRegistry([{
    moduleId: "generation.single-shot", version: "test", inputKinds: ["text", "image"], outputKinds: ["video"], modes: videoModes, parameterSchema: {},
    assetInputSchema: { references: { kind: "asset", max: 8 } },
    providers: [{ providerId: "apimart", models: ["doubao-seedance-2.0", "doubao-seedance-2.5", "kling-v3"].map((modelId) => ({ modelId, modes: videoModes, parameterSchema: {}, capabilities })) }],
  }]);
  const short = { providerId: "apimart", modelId: "doubao-seedance-2.0", variantId: "mini" };
  const long = { providerId: "apimart", modelId: "doubao-seedance-2.5" };
  const defaultModelForTaskKind = () => ({ moduleId: "generation.single-shot", ...short, mode: "text_to_video", starter: { resolution: "480p" as const, short, long } });
  const picked = (overrides: Partial<PlanCandidate> = {}): PlanCandidate => ({
    candidateId: "cand-v", revision: 1, moduleId: "generation.single-shot", ...short, mode: "text-to-video", prompt: "雨夜街口",
    parameters: { duration: 5, resolution: "720p" }, references: [], modelAuto: true, ...overrides,
  });
  const patch = (baseCandidate: PlanCandidate, userPatch: Parameters<typeof resolvePlanPatch>[0]["userPatch"]) =>
    resolvePlanPatch({ baseCandidate, userPatch, registry: videos, defaultModelForTaskKind }).normalizedPatch;

  it("5 秒改 20 秒：换成出得了长镜头的那个，他停着的 720p 不动，戳也还在", () => {
    const next = patch(picked(), { parameters: { duration: 20 } });
    expect(next).toMatchObject({ modelId: "doubao-seedance-2.5", parameters: { duration: 20, resolution: "720p" } });
    expect(next).not.toHaveProperty("modelAuto");
  });

  it("the same draft recommendation supplies a long model when the newcomer pair has no long option", () => {
    const defaultFor = Object.assign(() => ({ ...defaultModelForTaskKind(), starter: { ...defaultModelForTaskKind().starter, long: null } }), {
      recommendationForTaskKind: () => ({ moduleId: "generation.single-shot" as const, providerId: "apimart", modelId: "doubao-seedance-2.5", mode: "text_to_video" as const }),
    });
    const next = resolvePlanPatch({ baseCandidate: picked(), userPatch: { parameters: { duration: 20 } }, registry: videos, defaultModelForTaskKind: defaultFor }).normalizedPatch;
    expect(next).toMatchObject({ modelId: "doubao-seedance-2.5", parameters: { duration: 20 } });
    // 推荐补上的仍是宿主挑的，记号留着：直接生成档还要问他一次。
    expect(next).not.toHaveProperty("modelAuto");
  });

  it("a sealed candidate never invokes the recommendation policy for a proposed longer take", () => {
    const recommendationForTaskKind = vi.fn(() => undefined);
    const defaultFor = Object.assign(() => defaultModelForTaskKind(), { recommendationForTaskKind });
    expect(() => resolvePlanPatch({ baseCandidate: picked({ sealedContractHash: "sealed-a" }), userPatch: { parameters: { duration: 20 } }, registry: videos, defaultModelForTaskKind: defaultFor })).toThrow(/new_draft_required/);
    expect(recommendationForTaskKind).not.toHaveBeenCalled();
  });

  it("没跨过 15 秒、或只改提示词：不重挑", () => {
    expect(patch(picked(), { parameters: { duration: 12 } })).not.toHaveProperty("modelId");
    expect(patch(picked(), { prompt: "换一句" })).not.toHaveProperty("modelId");
  });

  it("这个戳是宿主自己记的：给助手核对的格子里没有它", () => {
    const written = newDraftReceipt("op", [{ shotId: "s", candidate: picked() }] as never)[WRITTEN_DRAFT_FIELDS];
    expect(written.map((cell) => cell.field)).toContain("model");
    expect(written.map((cell) => cell.field)).not.toContain("modelAuto");
  });

  it("点名了型号：是他自己选的了，戳去掉", () => {
    expect(patch(picked(), { modelId: "kling-v3" })).toMatchObject({ modelId: "kling-v3", modelAuto: null });
  });

  it("没有戳的镜头（老项目、点过名的）：怎么改都不多出这一样，也不替他换型号", () => {
    const { modelAuto: _none, ...old } = picked();
    for (const change of [{ prompt: "换一句" }, { parameters: { duration: 12 } }]) {
      const next = patch(old, change);
      expect(next).not.toHaveProperty("modelAuto");
      expect(next).not.toHaveProperty("modelId");
    }
  });
});

it("E135-host 换方式交接控件的旧值，不把隐式参数认领为助手写入", async () => {
  const candidate = base({ modeId: "t2i", references: IMG_REF });
  const current = { operationId: "op", candidate };
  const model = { modelId: candidate.modelId, providerId: candidate.providerId, modeId: candidate.modeId };
  const live = { prompt: candidate.prompt, title: "分镜", model, modelStamp: stamp(model), "parameters.size": "1024x1024" };
  let checked: CheckedCanvasEdit | undefined;
  const result = await executeCanvasPlanPatchBatch({
    current, projectId: "p", operationId: "op", params: { patch: { modeId: "i2i" } }, registry,
    now: () => "2026-12-25T00:00:00Z", resolvePatchReferences: () => IMG_REF,
    addresses: [{ operationId: "op", shotId: candidate.candidateId, nodeIds: ["n"], prior: 1, live }],
    applyPatch: (patch, _now, _shot, _envelope, verify) => {
      checked = verify?.(current);
      return { ...current, candidate: { ...candidate, ...patch, revision: 2 } };
    },
  });
  expect(checked).toMatchObject({ nodeId: "n", fields: { model: stamp(model), "parameters.size": stamp(live["parameters.size"]) } });
  const fields = writtenDraftFields(result).map(cell => cell.field);
  expect(fields).toContain("model");
  expect(fields).not.toContain("parameters.size");
});
