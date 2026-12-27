// 起草那一刻就判参数：草稿在变成付费卡之前，必须过和确认时**同一个** `compileParameters`。
//
// 2026-10-18 真付费走查：Agent 起草的 `seed: null` 进了草稿、出了付费卡，用户点「生成」才被合同编译口拒掉。
// 起草和确认判的不是同一时刻的同一份参数——前面放行、后面才拒，错在最贵的地方才显形。
// 这里钉三件事：①坏参数在起草就被拒，且不产生草稿（= 不产生付费卡）；②拒绝是现有的结构化 ParameterRejection，
// 模型当场能改对；③每个能产生待付费草稿的入口都过这一处（Agent 的 add_shots 三支 + 对外 MCP 的 create / plan）。
import { describe, expect, it, vi } from "vitest";

import { createModuleRegistry } from "./moduleRegistry";
import { createGenerationPlanningHandler } from "./mcpGenerationTools";
import { createInMemoryGenerationOperationStore } from "./mcpGenerationOperationMemoryStore";
import { createPiGenerationTransportAdapterForTest as createPiGenerationTransportAdapter } from "./generationPlanning.testkit";
import { ContractCompilationError } from "./executionContract";
import type { ArchetypeMode } from "../shared/videoCapabilities/types";
import { videoAspectSeedPatch } from "../../src/workbench/generationCanvas/nodes/videoAspectSeed";
import { ASPECT_EXPLICIT_META_KEY } from "../../src/workbench/generationCanvas/nodes/aspectExplicit";
import { normalizeAuthoredCandidate, videoRecommendationInput } from "./mcpGenerationVideoResolve";
import { buildVideoModelCandidates, recommendVideoGeneration } from "../shared/videoCapabilities";
import { PROJECT_LEASE_ALGORITHM, PROJECT_LEASE_AUDIENCE, PROJECT_LEASE_VERSION, type ProjectLeaseV2 } from "./projectLease";
import { verbToTransportCall } from "../agentLane/laneVerbTransport";
import { summarizeDraftedShotsForModel } from "../shared/agentLane/draftCanvasLanding";
import { laneFailureFromDecision } from "../shared/agentLane/laneFailureFromDecision";
import { renderLaneToolFailure } from "../shared/agentLane/laneToolContract";
import type { ProjectBinding } from "../shared/projectBinding";
import { withFixedCatalog } from "./generationFixedCatalog.testkit";

const videoModelCandidates = buildVideoModelCandidates([
  { provider: "apimart", modelKey: "magi-2", label: "MAGI-2" },
  { provider: "apimart", modelKey: "doubao-seedance-2.0", label: "Seedance 2.0" },
  { provider: "runway", modelKey: "gen4_turbo", label: "Runway Gen-4 Turbo" },
]);

const anyParam = { type: "any" } as const;
const registry = createModuleRegistry([{
  moduleId: "generation.single-shot", version: "1.0.0",
  inputKinds: ["text", "image", "video", "audio"], outputKinds: ["video", "image"],
  modes: ["text_to_video", "image_to_video", "text_to_image", "image_edit"],
  parameterSchema: { duration: { type: "number" }, size: anyParam, resolution: anyParam, generate_audio: anyParam, seed: anyParam },
  assetInputSchema: { references: { kind: "asset", max: 30 } },
  providers: [
    {
      providerId: "apimart",
      models: [
        { modelId: "magi-2", modes: ["image_to_video"], parameterSchema: {},
          capabilities: { submitIdempotency: true, query: true, reconcile: true, cancel: true } },
        {
          modelId: "doubao-seedance-2.0",
          modes: ["text_to_video", "image_to_video"],
          parameterSchema: { duration: { type: "number" }, size: anyParam, resolution: anyParam, generate_audio: anyParam, seed: anyParam },
          capabilities: { submitIdempotency: true, query: true, reconcile: true, cancel: true },
        },
        {
          modelId: "gpt-image-2",
          modes: ["text_to_image", "image_edit"],
          parameterSchema: { size: anyParam, quality: anyParam },
          capabilities: { submitIdempotency: true, query: true, reconcile: true, cancel: true },
        },
      ],
    },
    {
      providerId: "runway",
      models: [
        {
          modelId: "gen4_turbo",
          modes: ["image_to_video"],
          parameterSchema: { duration: { type: "number" }, ratio: anyParam },
          capabilities: { submitIdempotency: true, query: true, reconcile: true, cancel: true },
        },
      ],
    },
  ],
}]);

const binding: ProjectBinding = { projectId: "project-1", immutableProjectUuid: "11111111-1111-4111-8111-111111111111", projectGeneration: 1 };
const lease = {
  version: PROJECT_LEASE_VERSION, keyId: "k", algorithm: PROJECT_LEASE_ALGORITHM, issuer: "nomi-main",
  nonce: "n", scopeHash: "s", mac: "m", ...binding,
  canonicalRootDigest: "r", manifestDigest: "mf",
  issuedAt: "2026-10-18T00:00:00.000Z", expiresAt: "2099-10-18T00:00:00.000Z",
  audience: PROJECT_LEASE_AUDIENCE, leasePrincipal: "mcp:codex", sessionId: "s1", connectionNonce: "c1",
  revocationEpoch: 0, scopeSet: ["generation:create", "generation:plan", "generation:preview", "generation:read", "generation:cancel"],
} as ProjectLeaseV2;

/** deepseek-v4-pro 在 2026-10-18 真走查里写的那一份（逐键）。 */
const WRITTEN_BY_BRAIN = { resolution: "480p", size: "16:9", generate_audio: false, seed: null };

/** 这条消息带上来的可用模型清单（`add_shots` 的完整名字在 lane 这一侧按它查）。 */
const LANE_MODELS = [
  { vendor: "apimart", modelId: "magi-2", modelAlias: null },
  { vendor: "apimart", modelId: "doubao-seedance-2.0", modelAlias: null },
  { vendor: "apimart", modelId: "gpt-image-2", modelAlias: null },
  { vendor: "runway", modelId: "gen4_turbo", modelAlias: null, kind: "video" },
];

function videoDraft(parameters: Record<string, unknown>, ...titles: string[]) {
  const options = Object.entries(parameters).filter(([, value]) => value != null).map(([name, value]) => ({ name, value: String(value) }));
  return { media: "video", model: "doubao-seedance-2.0@apimart", options,
    shots: (titles.length ? titles : ["纸船"]).map(title => ({ title, prompt: "一只纸船在雨后的水洼里慢慢漂，清晨的光" })) };
}

function harness(images: Record<string, { width: number; height: number }> = {}) {
  const operations = createInMemoryGenerationOperationStore();
  const create = vi.spyOn(operations, "create");
  const handler = createGenerationPlanningHandler(withFixedCatalog({
    registry, operations, videoModelCandidates, now: () => "2026-10-18T00:00:00.000Z",
    resolveAssetReferenceIdentity: (_projectId: string, assetId: string) => ({
      ...images[assetId],
      contentHash: assetId.padEnd(64, "0").slice(0, 64),
      version: 1,
      kind: assetId.startsWith("audio-") ? "audio" as const : "image" as const,
    }),
  } as never));
  const adapter = createPiGenerationTransportAdapter(binding, { planning: handler as never, leaseFor: () => lease });
  const draftShots = async (args: Record<string, unknown>) => {
    const translated = verbToTransportCall({ toolCallId: "call-1", toolName: "anchors" in args ? "add_anchors" : "add_shots", args }, LANE_MODELS)!;
    return adapter.tryExecute(translated.call, new AbortController().signal);
  };
  const direct = (capability: string, params: Record<string, unknown>) => handler({
    capability, params, lease, origin: { host: "codex" },
  } as never);
  return { operations, create, draftShots, direct };
}

describe("起草就判参数：坏参数不产生草稿（Agent 的 add_shots）", () => {
  it("单镜：seed 写成 \"abc\" → 工具结果是参数拒绝，点名 parameters.seed，不产生草稿", async () => {
    const { create, draftShots } = harness();
    const decision = await draftShots(videoDraft({ ...WRITTEN_BY_BRAIN, seed: "abc" }));
    expect(decision).toMatchObject({ ok: false });
    expect(JSON.stringify(decision)).toContain("parameters.seed");
    expect(create).not.toHaveBeenCalled();
  });

  it("多镜：共享设置 seed 写成 \"4s\" → 整份被拒，第一镜也不留草稿", async () => {
    const { create, draftShots } = harness();
    const decision = await draftShots(videoDraft({ resolution: "480p", seed: "4s" }, "镜1", "镜2"));
    expect(decision).toMatchObject({ ok: false });
    expect(JSON.stringify(decision)).toContain("parameters.seed");
    expect(create).not.toHaveBeenCalled();
  });

  it("值门：seed 写成规范数字串 \"4\" 与 4 是同一个值 → 过，草稿建出来了", async () => {
    // 2026-11-17 参数值内部类型：外来值先过值门（paramValue.ts），"4" 对要数字的字段就是 4；"4s"、"05" 门不认，照旧拒（上一条）。
    const { create, draftShots } = harness();
    const decision = await draftShots(videoDraft({ resolution: "480p", seed: "4" }, "镜1", "镜2"));
    expect(decision).toMatchObject({ ok: true });
    expect(create).toHaveBeenCalledTimes(1);
  });

  it("多镜：布尔设置按文字传递，在落盘前还原为 false", async () => {
    const { create, draftShots } = harness();
    expect(await draftShots(videoDraft({ generate_audio: "false" }, "镜1", "镜2"))).toMatchObject({ ok: true });
    expect(create.mock.calls[0]![0].shots!.map(item => item.candidate.parameters.generate_audio)).toEqual([false, false]);
  });

  it("阳性对照：把可选的空 seed 留空 → 过，且草稿建出来了", async () => {
    const { create, draftShots } = harness();
    const decision = await draftShots(videoDraft(WRITTEN_BY_BRAIN));
    expect(decision).toMatchObject({ ok: true });
    expect(create).toHaveBeenCalledTimes(1);
  });

  it("阳性对照：多镜里不填可选设置也过", async () => {
    const { create, draftShots } = harness();
    const decision = await draftShots(videoDraft(WRITTEN_BY_BRAIN, "镜1", "镜2"));
    expect(decision).toMatchObject({ ok: true });
    expect(create).toHaveBeenCalledTimes(1);
  });

  it("起草放行的，确认时（preview / gate_request 的合同编译）也放行：合同里没有 seed", async () => {
    const { direct, draftShots, operations } = harness();
    const decision = await draftShots(videoDraft(WRITTEN_BY_BRAIN)) as { ok: true; result?: unknown };
    const operationId = /"operationId":"([^"]+)"/.exec(JSON.stringify(decision))?.[1];
    expect(operationId).toBeTruthy();
    expect(await operations.read("project-1", operationId!)).toBeTruthy();
    const preview = await direct("preview", { operationId }) as { contract: { parameters: Record<string, unknown>; warnings: string[] } };
    expect(preview.contract.parameters).not.toHaveProperty("seed");
    expect(preview.contract.parameters).toMatchObject({ resolution: "480p", generate_audio: false });
    expect(preview.contract.warnings.join("|")).not.toContain("seed");
  });
});

describe("起草就判参数：对外 MCP 的各个入口", () => {
  it("create（一句话单镜，nomi_operation_create）：坏参数同样当场拒", async () => {
    const { create, direct } = harness();
    await expect(direct("create", {
      prompt: "一只纸船", taskKind: "text_to_video", providerId: "apimart", modelId: "doubao-seedance-2.0",
      parameters: { seed: "abc" },
    })).rejects.toBeInstanceOf(ContractCompilationError);
    expect(create).not.toHaveBeenCalled();
  });

  it("create（多镜 shots）：坏参数同样当场拒", async () => {
    const { create, direct } = harness();
    const args = { shots: ["镜1", "镜2"].map((title, i) => ({ title, prompt: "纸船", taskKind: "text_to_video",
      modelId: "doubao-seedance-2.0", providerId: "apimart", parameters: i ? {} : { seed: "abc" } })) };
    await expect(direct("create", args)).rejects.toBeInstanceOf(ContractCompilationError);
    expect(create).not.toHaveBeenCalled();
  });

  it("create：null 的可选参数放行", async () => {
    const { create, direct } = harness();
    await direct("create", {
      prompt: "一只纸船", taskKind: "text_to_video", providerId: "apimart", modelId: "doubao-seedance-2.0",
      parameters: WRITTEN_BY_BRAIN,
    });
    expect(create).toHaveBeenCalledTimes(1);
  });

  it("plan（改草稿，nomi_operation_plan / nomi_submit_generation_plan）：坏参数当场拒，草稿原样不动", async () => {
    const { direct, draftShots, operations } = harness();
    const decision = await draftShots(videoDraft({ resolution: "480p" }));
    const operationId = /"operationId":"([^"]+)"/.exec(JSON.stringify(decision))![1]!;
    const before = await operations.read("project-1", operationId);
    await expect(direct("plan", { operationId, patch: { parameters: { seed: "abc" } } })).rejects.toBeInstanceOf(ContractCompilationError);
    expect(await operations.read("project-1", operationId)).toEqual(before);
  });
});

describe("起草就判显式吃图方式的必填参考槽（铁律 ⑩：说的 = 摆的）", () => {
  it("P21 正例 1：显式 modeId=firstlast 且无 references → 当场拒收（mode_input_missing，点名首帧与 look_at_media，0 草稿落地）", async () => {
    const { create, draftShots } = harness();
    const decision = await draftShots({ media: "video", model: "doubao-seedance-2.0@apimart", modeId: "firstlast",
      shots: [{ title: "便利店到小林", prompt: "镜头从深夜便利店亮灯的玻璃门缓缓推近，过渡到小林站在柜台前抬头微笑的特写", durationSec: 5 }] });
    expect(decision).toMatchObject({ ok: false, admission: "mode_input_missing" });
    if (!decision || decision.ok) throw new Error("Expected draft rejection");
    const text = renderLaneToolFailure(laneFailureFromDecision({
      toolName: "add_shots", code: decision.code, message: decision.message,
      admission: decision.admission, issues: decision.issues, problem: decision.problem,
      fallbackCode: "capability_execution_failed", nextAction: "",
    }));
    expect(text).toContain("first_frame");
    expect(text.match(/look_at_media/g)).toHaveLength(1);
    expect(text).toMatch(/Next: Call look_at_media.*shots\[\]\.references/);
    expect(create).not.toHaveBeenCalled();
  });

  it("正例 1b：显式 modeId=firstlast 却只给了音频素材（类型不匹配首帧槽）→ 当场拒收 mode_input_missing", async () => {
    const { create, draftShots } = harness();
    const decision = await draftShots({ media: "video", model: "doubao-seedance-2.0@apimart", modeId: "firstlast",
      shots: [{ prompt: "推进镜头", references: ["audio-bgm-1"] }] });
    expect(decision).toMatchObject({ ok: false, admission: "mode_input_missing" });
    expect(create).not.toHaveBeenCalled();
  });

  it("正例 1c：非视频图像模型显式 modeId=i2i 且无 references → 同样走 validateModeConstraints 当场拒收", async () => {
    const { create, draftShots } = harness();
    const decision = await draftShots({ media: "image", model: "gpt-image-2@apimart", modeId: "i2i",
      shots: [{ prompt: "把背景换成雪景" }] });
    expect(decision).toMatchObject({ ok: false, admission: "mode_input_missing" });
    expect(create).not.toHaveBeenCalled();
  });

  it("P21 正例 2：显式 modeId=firstlast 且传 2 张图片 references → 放行并建草稿", async () => {
    const { create, draftShots } = harness();
    const decision = await draftShots({ media: "video", model: "doubao-seedance-2.0@apimart", modeId: "firstlast",
      shots: [{ title: "便利店到小林", prompt: "镜头从便利店推近到小林", durationSec: 5, references: ["asset-store", "asset-xiaolin"] }] });
    expect(decision).toMatchObject({ ok: true });
    expect(create).toHaveBeenCalledTimes(1);
  });

  it("场景 5 & 场景 6：改已有 firstlast 草稿只改时长放行；把 references 清空成 [] 当场拒收且原草稿不动", async () => {
    const { direct, draftShots, operations } = harness();
    const decision = await draftShots({ media: "video", model: "doubao-seedance-2.0@apimart", modeId: "firstlast",
      shots: [{ prompt: "镜头从便利店推近到小林", durationSec: 5, references: ["asset-store", "asset-xiaolin"] }] });
    expect(decision).toMatchObject({ ok: true });
    const operationId = /"operationId":"([^"]+)"/.exec(JSON.stringify(decision))![1]!;
    // 场景 5：只改时长，保留原参考 → 放行
    await expect(direct("plan", { operationId, patch: { parameters: { duration: 8 } } })).resolves.toBeTruthy();
    const beforeEmpty = await operations.read("project-1", operationId);
    // 场景 6：清空参考但仍留 modeId=firstlast → 当场拒收，草稿不动
    await expect(direct("plan", { operationId, patch: { references: [] } })).rejects.toMatchObject({ code: "mode_input_missing" });
    expect(await operations.read("project-1", operationId)).toEqual(beforeEmpty);
  });

  it("反例 A：普通文生视频草稿（不传 modeId、不传 references）→ 100% 放行并落成 t2v", async () => {
    const { create, draftShots } = harness();
    const decision = await draftShots({ media: "video", model: "doubao-seedance-2.0@apimart",
      shots: [{ prompt: "海边日落慢镜头", durationSec: 5 }] });
    expect(decision).toMatchObject({ ok: true });
    if (!decision || !decision.ok) throw new Error("Expected draft success");
    expect(decision.result).toMatchObject({ operation: { candidate: { modeId: "t2v" } } });
    expect(create).toHaveBeenCalledTimes(1);
  });

  it("不同草稿的角色卡不能假装已连，回执点名镜头并告诉助手要带回哪份草稿", async () => {
    const { create, draftShots } = harness();
    expect(await draftShots({ model: "gpt-image-2@apimart",
      anchors: [{ title: "小林", kind: "character", prompt: "黑发白衬衫" }] })).toMatchObject({ ok: true });
    const reply = await draftShots({ media: "video", model: "doubao-seedance-2.0@apimart",
      shots: [{ prompt: "小林推门", anchorIds: ["anchor-1"] }] });
    expect(reply).toMatchObject({ ok: true });
    if (!reply || !reply.ok) throw new Error("Expected draft success");
    expect(create).toHaveBeenCalledTimes(2);
    expect(reply.result).toMatchObject({ adjustments: [
      { shotId: "shot-1", field: "anchorIds", requested: ["anchor-1"], applied: [] },
    ] });
    const summary = summarizeDraftedShotsForModel(reply.result);
    expect(summary).toMatch(/shot-1 anchorIds .*anchor-1.* -> \[\].*same draft/i);
    expect(summary).toContain("Tell the user");
  });

  it("先写卡再引用：视觉卡满足吃图要求，纯文字卡不能占用图片槽", async () => {
    for (const carrier of ["visual", "text"]) {
      const { create, draftShots } = harness();
      const anchors = await draftShots({ model: "gpt-image-2@apimart",
        anchors: [{ title: "小林", kind: "character", carrier, prompt: "穿着便利店围裙的年轻女孩小林" }] });
      expect(anchors).toMatchObject({ ok: true });
      const operationId = create.mock.calls[0]![0].operationId;
      const reply = await draftShots({ media: "video", operationId, model: "doubao-seedance-2.0@apimart", modeId: "firstlast",
        shots: [{ title: "镜1", prompt: "小林抬头微笑", durationSec: 5, anchorIds: ["anchor-1"] }] });
      expect(reply).toMatchObject(carrier === "visual" ? { ok: true } : { ok: false, admission: "mode_input_missing" });
      expect(create).toHaveBeenCalledTimes(1);
    }
  });

  it("场景 4：纯图生视频模型（无 t2v）、未显式写 modeId、0 参考 → 放行空占位卡（由回执首行标缺口）", async () => {
    const { create, draftShots } = harness();
    const decision = await draftShots({ media: "video", model: "gen4_turbo@runway",
      shots: [{ prompt: "先占个位，图待会儿我自己拖" }] });
    expect(decision).toMatchObject({ ok: true });
    expect(create).toHaveBeenCalledTimes(1);
  });

  it("显式 modeId=t2v 且带 references → 当场拒收（点名 t2v 并提示改用吃图方式或删参考），0 草稿落地", async () => {
    const { create, draftShots } = harness();
    const decision = await draftShots({ media: "video", model: "doubao-seedance-2.0@apimart", modeId: "t2v",
      shots: [{ prompt: "推进镜头", references: ["asset-store"] }] });
    expect(decision).toMatchObject({ ok: false });
    if (!decision || decision.ok) throw new Error("Expected draft rejection");
    expect(decision.message).toContain('Mode "t2v"');
    expect(decision.message).toMatch(/Use modeId "[^"]+" instead|Use one of:|Drop the references/);
    expect(create).not.toHaveBeenCalled();
  });

  it("显式 modeId=t2v 引用锚点：视觉锚点当场拒收，纯文字锚点仍放行", async () => {
    for (const carrier of ["visual", "text"]) {
      const { create, draftShots } = harness();
      const anchors = await draftShots({ model: "gpt-image-2@apimart",
        anchors: [{ title: "小林", kind: "character", carrier, prompt: "穿着便利店围裙的年轻女孩小林" }] });
      expect(anchors).toMatchObject({ ok: true });
      const operationId = create.mock.calls[0]![0].operationId;
      const reply = await draftShots({ media: "video", operationId, model: "doubao-seedance-2.0@apimart", modeId: "t2v",
        shots: [{ title: "镜1", prompt: "小林抬头微笑", durationSec: 5, anchorIds: ["anchor-1"] }] });
      if (carrier === "visual") {
        expect(reply).toMatchObject({ ok: false });
        if (!reply || reply.ok) throw new Error("Expected draft rejection");
        expect(reply.message).toContain('Mode "t2v"');
        expect(reply.message).toContain("visual anchor(s)");
      } else {
        expect(reply).toMatchObject({ ok: true });
      }
      expect(create).toHaveBeenCalledTimes(1);
    }
  });

  it("已有带参考图的草稿切到 modeId=t2v → 当场拒收且原草稿不动", async () => {
    const { direct, draftShots, operations } = harness();
    const decision = await draftShots({ media: "video", model: "doubao-seedance-2.0@apimart", modeId: "firstlast",
      shots: [{ prompt: "镜头从便利店推近到小林", durationSec: 5, references: ["asset-store", "asset-xiaolin"] }] });
    expect(decision).toMatchObject({ ok: true });
    const operationId = /"operationId":"([^"]+)"/.exec(JSON.stringify(decision))![1]!;
    const before = await operations.read("project-1", operationId);
    await expect(direct("plan", { operationId, patch: { modeId: "t2v" } }))
      .rejects.toThrow(/Mode "t2v" .*takes no references/i);
    expect(await operations.read("project-1", operationId)).toEqual(before);
  });

  it("显式 modeId=t2v 且 references=[] → 仍放行", async () => {
    const { create, draftShots } = harness();
    const decision = await draftShots({ media: "video", model: "doubao-seedance-2.0@apimart", modeId: "t2v",
      shots: [{ prompt: "海边日落慢镜头", durationSec: 5, references: [] }] });
    expect(decision).toMatchObject({ ok: true });
    expect(create).toHaveBeenCalledTimes(1);
  });
});

describe("I2V aspect parity across MCP, Agent and canvas", () => {
  const first = { assetId: "still", role: "first_frame" };
  const shot = { prompt: "A boat drifts", taskKind: "image_to_video", modeId: "i2v", references: [first] };
  const external = { ...shot, providerId: "apimart", modelId: "magi-2" };

  function canvasPatch(mode: ArchetypeMode, width: number, height: number, meta: Record<string, unknown>) {
    const controls = mode.params.map(control => ({ ...control, binding: "parameter" as const }));
    return videoAspectSeedPatch({
      nodeId: "shot", controls, mode, meta, respectExplicit: true,
      edges: [{ id: "edge", source: "source", target: "shot", mode: "first_frame" }],
      nodes: [{ id: "source", title: "Still", kind: "image", categoryId: "shots", position: { x: 0, y: 0 },
        meta: { imageWidth: width, imageHeight: height, ...(width ? { aspect_ratio: "21:9" } : {}) },
        result: { id: "image", type: "image", url: "nomi-local://still.png", createdAt: 1 } }],
    });
  }

  it.each([
    [1920, 1080, undefined, "16:9", "magi-2"],
    [1080, 1920, undefined, "9:16", "magi-2"],
    [1024, 1024, undefined, "1:1", "magi-2"],
    [1200, 900, undefined, "4:3", "magi-2"],
    [900, 1200, undefined, "3:4", "magi-2"],
    [800, 1200, undefined, "9:16", "magi-2"],
    [1200, 800, undefined, "auto", "magi-2"],
    [0, 0, undefined, "auto", "magi-2"],
    [1024, 1024, "auto", "auto", "magi-2"],
    [1080, 1920, "16:9", "16:9", "magi-2"],
    [1080, 1920, undefined, "720:1280", "gen4_turbo"],
    [1024, 1024, undefined, "960:960", "gen4_turbo"],
    [0, 0, undefined, "1280:720", "gen4_turbo"],
    [1200, 800, undefined, "adaptive", "doubao-seedance-2.0"],
    [1080, 1920, undefined, "9:16", "doubao-seedance-2.0"],
  ] as const)("uses the same option for %d × %d with override %s (%s)", async (width, height, override, expected, modelId) => {
    const model = videoModelCandidates.find(item => item.modelKey === modelId)!;
    const mode = model.archetype.modes.find(item => item.id === (modelId === "doubao-seedance-2.0" ? "firstlast" : "i2v"))!;
    const images = { still: { width, height } };
    const key = modelId === "doubao-seedance-2.0" ? "size" : "aspect_ratio";
    const meta: Record<string, unknown> = override ? { [key]: override, [ASPECT_EXPLICIT_META_KEY]: true } : {};
    const canvas = canvasPatch(mode, width, height, meta);
    const ratio = { ...meta, ...canvas }[key];
    expect(ratio).toBe(expected);
    const mcp = harness(images);
    await mcp.direct("create", { ...shot, modeId: mode.id, providerId: model.provider, modelId, parameters: override ? { aspectRatio: override } : {} });
    const draft = mcp.create.mock.calls[0]![0];
    const agent = harness(images);
    const result = await agent.draftShots({ media: "video", model: `${modelId}@${model.provider}`, modeId: mode.id,
      shots: [{ prompt: shot.prompt, references: [first.assetId] }], ...(override ? { aspectRatio: override } : {}) });
    expect(result).toMatchObject({ ok: true });
    const preview = await mcp.direct("preview", { operationId: draft.operationId }) as { contract: { parameters: unknown } };
    for (const params of [draft.candidate.parameters, agent.create.mock.calls[0]![0].candidate.parameters, preview.contract.parameters]) {
      expect(params).toEqual({ [key]: ratio });
    }
    expect(draft.candidate.references[0]).not.toHaveProperty("width");
  });

  it("leaves both surfaces unset when the selected I2V mode follows the image without a control", () => {
    const providerId = "runninghub";
    const modelId = "kling-v3.0-pro";
    const candidates = buildVideoModelCandidates([{ provider: providerId, modelKey: modelId, label: "Kling" }]);
    const mode = candidates[0]!.archetype.modes.find(item => item.id === "image")!;
    const asset = { kind: "image" as const, contentHash: "still", version: 1, width: 900, height: 1600 };
    const { candidate } = normalizeAuthoredCandidate({
      candidateId: "draft", revision: 1, moduleId: "generation.single-shot", providerId, modelId, mode: "image_to_video",
      modeId: mode.id, prompt: shot.prompt, parameters: {},
      references: [{ assetId: first.assetId, role: "first_frame", kind: asset.kind, version: asset.version, contentHash: asset.contentHash }],
    }, registry, candidates, undefined, { resolveAsset: () => asset });
    const canvas = canvasPatch(mode, asset.width, asset.height, {});
    expect(canvas).toEqual({});
    expect(candidate.parameters).toEqual(canvas);
  });

  it("does not confuse a resolution size with the ratio or assume the vendor key is aspect_ratio", async () => {
    const { create, direct } = harness({ still: { width: 720, height: 1280 } });
    await direct("create", external);
    const draft = create.mock.calls[0]![0].candidate;
    const input = videoRecommendationInput({ ...draft, parameters: { size: "720p", ratio: draft.parameters.aspect_ratio } })!;
    expect(input.goals?.aspectRatio).toBe("9:16");
    const candidates = buildVideoModelCandidates([{ provider: "runninghub", modelKey: "rhart-video-v3.1-pro-official", label: "Veo" }]);
    expect(recommendVideoGeneration(input, candidates).recommendations[0]?.params.aspectRatio).toBe("9:16");
  });

  it("applies the selected mode to every shot and keeps the first frame ahead of the last", async () => {
    const { create, draftShots } = harness({ still: { width: 800, height: 1200 }, end: { width: 1600, height: 900 } });
    expect(await draftShots({ media: "video", model: "magi-2@apimart", modeId: shot.modeId, shots: [
      { prompt: shot.prompt, title: "Mixed", references: ["still", "end"] },
      { prompt: shot.prompt, title: "Landscape", references: ["end"] },
    ] })).toMatchObject({ ok: true });
    expect(create.mock.calls[0]![0].shots?.map(item => item.candidate.parameters.aspect_ratio)).toEqual(["auto", "16:9"]);
  });

  it("replaces a derived square on a new frame but preserves an identical explicit square", async () => {
    for (const explicit of ["never", "create", "patch"]) {
      const { direct, create, operations } = harness({ still: { width: 900, height: 900 }, next: { width: 900, height: 1600 } });
      await direct("create", { ...external, parameters: explicit === "create" ? { aspect_ratio: "1:1" } : {} });
      const { operationId, candidate } = create.mock.calls[0]![0];
      expect(candidate.parameters).toEqual({ aspect_ratio: "1:1" });
      if (explicit === "patch") await direct("plan", { operationId, patch: { parameters: { aspectRatio: "1:1" } } });
      await direct("plan", { operationId, patch: { references: [{ ...first, assetId: "next" }] } });
      expect((await operations.read(binding.projectId, operationId))?.candidate.parameters)
        .toEqual({ aspect_ratio: explicit === "never" ? "9:16" : "1:1" });
    }
  });
});
