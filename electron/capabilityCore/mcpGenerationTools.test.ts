import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, onTestFinished, vi } from "vitest";

import { createProjectSessionTestHarness } from "../../src/workbench/project/projectSessionTestHarness";
import { useGenerationCanvasStore as store } from "../../src/workbench/generationCanvas/store/generationCanvasStore";
import { resolveCanvasAssetIdsOp } from "../../src/workbench/timeline/agent/mediaToolCall";

import { createModuleRegistry } from "./moduleRegistry";
import { coldstartEtaForGate } from "./generationGateProjections";
import { createGenerationPlanningHandler, type GenerationOperation } from "./mcpGenerationTools";
import { createInMemoryGenerationOperationStore } from "./mcpGenerationOperationMemoryStore";
import { SEEDANCE_2_5_APIMART_ARCHETYPE } from "../shared/videoCapabilities/seedance25Apimart";
import { MCP_GENERATION_TOOL_CATALOG } from "./mcpGenerationToolCatalog";
import { PROJECT_LEASE_ALGORITHM, PROJECT_LEASE_AUDIENCE, PROJECT_LEASE_VERSION, type ProjectLeaseV2 } from "./projectLease";
import { buildVideoModelCandidates, recommendVideoGeneration } from "../shared/videoCapabilities";
import { createLiveGenerationRuntime } from "./liveGenerationRuntime";
import { applyBuiltinSeeds } from "../catalog/seedBuiltins";
import { prepareProductionGenerationAuthorization } from "../productionRun/prepareProductionGenerationAuthorization";
import { createProductionGenerationOperationStore } from "../productionRun/productionGenerationOperationStore";
import { createProductionRunRepository } from "../productionRun/productionRunRepository";
import { createProductionRunService } from "../productionRun/productionRunService";
import type { CatalogState } from "../catalog/types";
import { encodeMention } from "../shared/storyboard/promptMentions";
import { fixedCatalogCall, withFixedCatalog } from "./generationFixedCatalog.testkit";

const videoModelCandidates = buildVideoModelCandidates([
  { provider: "apimart", modelKey: "doubao-seedance-2.0", label: "Seedance 2.0" },
  { provider: "apimart", modelKey: "doubao-seedance-2.0-fast", label: "Seedance 2.0 Fast" },
  { provider: "apimart", modelKey: "doubao-seedance-2.0-mini", label: "Seedance 2.0 Mini" },
]);

const registry = createModuleRegistry([{
  moduleId: "generation.single-shot",
  version: "1.0.0",
  inputKinds: ["text", "image"],
  outputKinds: ["image"],
  modes: ["text-to-image", "image-to-image"],
  parameterSchema: { aspectRatio: { type: "enum", enum: ["1:1", "16:9"] } },
  assetInputSchema: { references: { kind: "image", max: 4 } },
  providers: [{
    providerId: "fixture-provider",
    models: [{
      modelId: "fixture-model",
      modes: ["text-to-image", "image-to-image"],
      parameterSchema: { seed: { type: "integer" } },
      capabilities: { submitIdempotency: true, query: true, reconcile: true, cancel: true },
    }],
  }],
}]);

const blockedRegistry = createModuleRegistry([{
  moduleId: "generation.single-shot",
  version: "1.0.0",
  inputKinds: ["image"],
  outputKinds: ["image"],
  modes: ["text-to-image"],
  // 这份夹具要测的是「供应商只会提交、不会查询」的恢复能力，不是参数表。它的参数表必须像真目录那样
  // 声明这条 wire 认得的键（候选带 seed 与比例），否则合同编译会先一步以「未声明的参数」拒掉，测的就不是这件事了。
  // 比例那一格 2026-10-05 之前没声明也能过——`aspectRatio` 当时被当成意图键静默吞掉（就是那个陷阱）。
  parameterSchema: { seed: { type: "any" }, aspectRatio: { type: "enum", enum: ["1:1", "16:9"] } },
  assetInputSchema: { references: { kind: "asset" } },
  providers: [{ providerId: "blocked-provider", models: [{ modelId: "blocked-model", modes: ["text-to-image"], parameterSchema: { seed: { type: "any" }, aspectRatio: { type: "enum", enum: ["1:1", "16:9"] } }, capabilities: { submitIdempotency: false, query: false, reconcile: false, cancel: false } }] }],
}]);

const videoRegistry = createModuleRegistry([{
  moduleId: "generation.single-shot",
  version: "1.0.0",
  inputKinds: ["text", "image", "video"],
  outputKinds: ["video"],
  modes: ["text-to-video", "image-to-video"],
  parameterSchema: { duration: { type: "number" } },
  assetInputSchema: { references: { kind: "asset", max: 30 } },
  providers: [{
    providerId: "video-provider",
    models: [{
      modelId: "video-model",
      modes: ["text-to-video", "image-to-video"],
      parameterSchema: { duration: { type: "number" } },
      capabilities: { submitIdempotency: false, query: true, reconcile: true, cancel: false },
    }],
  }],
}]);

// 完整的 ProjectLeaseV2 形状。签名相关字段（keyId/nonce/scopeHash/mac）这些用例用不到
// （handler 只读 projectId 之类），但类型上是必填的——缺了就是夹具在类型上撒谎。
const lease: ProjectLeaseV2 = {
  version: PROJECT_LEASE_VERSION,
  keyId: "key-1",
  algorithm: PROJECT_LEASE_ALGORITHM,
  issuer: "nomi-main",
  nonce: "nonce-1",
  scopeHash: "scope-hash-1",
  mac: "mac-1",
  projectId: "project-1",
  immutableProjectUuid: "project-uuid-1",
  projectGeneration: 1,
  canonicalRootDigest: "root-1",
  manifestDigest: "manifest-1",
  issuedAt: "2026-08-23T00:00:00.000Z",
  expiresAt: "2026-08-23T01:00:00.000Z",
  audience: PROJECT_LEASE_AUDIENCE,
  leasePrincipal: "mcp:codex",
  sessionId: "session-1",
  connectionNonce: "connection-1",
  revocationEpoch: 0,
  scopeSet: ["generation:create", "generation:plan", "generation:preview", "generation:read", "generation:cancel"],
};

function candidate(overrides: Record<string, unknown> = {}) {
  return {
    candidateId: "candidate-1",
    revision: 1,
    moduleId: "generation.single-shot",
    providerId: "fixture-provider",
    modelId: "fixture-model",
    mode: "text-to-image",
    prompt: "A paper boat on a quiet lake",
    parameters: { aspectRatio: "1:1", seed: 7 },
    references: [],
    ...overrides,
  };
}

describe("semantic MCP generation tools", () => {
  it("returns the current catalog context without calling a provider", async () => {
    const handler = createGenerationPlanningHandler(withFixedCatalog({ registry, operations: createInMemoryGenerationOperationStore(), now: () => "2026-08-23T00:00:00.000Z" }));
    await expect(handler({ capability: "context", params: {}, lease })).resolves.toMatchObject({
      projectId: "project-1",
      immutableProjectUuid: "project-uuid-1",
      providerProfiles: [{ providerId: "fixture-provider", modelIds: ["fixture-model"], modes: expect.arrayContaining(["text-to-image", "image-to-image"]) }],
    });
  });

  it("resident agent read (check_job): an unknown-outcome shot is named and nextAction is not observe", async () => {
    const operations = createInMemoryGenerationOperationStore();
    const unknown: string[] = [];
    const handler = createGenerationPlanningHandler(withFixedCatalog({ registry, operations, now: () => "2026-08-23T00:00:00.000Z", unknownShotsOf: () => unknown }));
    const created = await handler({ capability: "create", params: { candidate: candidate() }, lease });
    const operationId = (created as { operation: { operationId: string } }).operation.operationId;

    // 没有未知的镜：照旧。
    expect(await handler({ capability: "read", params: { operationId }, lease })).not.toHaveProperty("unknownShots");

    unknown.push("shot-3");
    const read = await handler({ capability: "read", params: { operationId }, lease }) as { nextAction: string; unknownShots: string[]; notice: string };
    expect(read.nextAction).toBe("ask_user_to_check_provider_do_not_generate");
    expect(read.nextAction).not.toBe("observe");
    expect(read.unknownShots).toEqual(["shot-3"]);
    expect(read.notice).toContain("shot-3: outcome unknown, the provider may have already received it; do not call generate for it again");
    expect(read.notice).toContain("ask the user to check the provider dashboard");
  });

  it("exposes one vocabulary for MCP and GUI adapters", () => {
    expect(MCP_GENERATION_TOOL_CATALOG.map((tool) => tool.name)).toEqual([
      "nomi_operation_plan",
      "nomi_operation_preview",
      "nomi_operation_gate",
      "nomi_operation_execute",
      "nomi_operation_control",
      "nomi_operation_cancel",
    ]);
  });

  it("keeps editing provider-neutral and does not call a provider", async () => {
    const operations = createInMemoryGenerationOperationStore();
    const handler = createGenerationPlanningHandler(withFixedCatalog({ registry, operations, now: () => "2026-08-23T00:00:00.000Z" }));
    const created = await handler({ capability: "create", params: { candidate: candidate() }, lease });
    const operationId = (created as { operation: { operationId: string } }).operation.operationId;

    const edited = await handler({
      capability: "plan",
      params: { operationId, patch: { modelId: "fixture-model", mode: "image-to-image", references: [{ assetId: "asset-1", contentHash: "hash-1", version: 1 }], parameters: { aspectRatio: "16:9", seed: 9 } } },
      lease,
    });
    expect(edited).toMatchObject({ nextAction: "preview", operation: { candidate: { revision: 2, mode: "image-to-image" } } });

    const preview = await handler({ capability: "preview", params: { operationId }, lease });
    expect(preview).toMatchObject({ operationId, candidateRevision: 2, nextAction: "request_gate", contract: { mode: "image-to-image", contractHash: expect.any(String) } });
  });

  it("creates a real draft from a prompt and a stated kind using the configured default model", async () => {
    const operations = createInMemoryGenerationOperationStore();
    const defaultModelForTaskKind = vi.fn((taskKind: "text_to_image" | "image_edit" | "text_to_video" | "image_to_video") => ({
      moduleId: "generation.single-shot",
      providerId: "fixture-provider",
      modelId: "fixture-model",
      mode: taskKind === "image_edit" ? "image-to-image" : "text-to-image",
    }));
    const handler = createGenerationPlanningHandler(withFixedCatalog({ registry, operations, defaultModelForTaskKind, now: () => "2026-08-23T00:00:00.000Z" }));

    const created = await handler({ capability: "create", params: { operationId: "op-natural-cat", prompt: "帮我生成一个小猫头像", taskKind: "text_to_image" }, lease }) as {
      operation: GenerationOperation;
      nextAction: string;
    };

    expect(created.nextAction).toBe("preview");
    expect(created.operation.candidate).toMatchObject({
      candidateId: "cand-op-natural-cat",
      providerId: "fixture-provider",
      modelId: "fixture-model",
      mode: "text-to-image",
      prompt: "帮我生成一个小猫头像",
      revision: 1,
    });
    expect(defaultModelForTaskKind).toHaveBeenCalledWith("text_to_image");
  });

  it("自动选：漏点名仍拒收且不触发生成或授权，点名后只建草稿", async () => {
    const operations = createInMemoryGenerationOperationStore();
    const start = vi.fn();
    const prepareAuthorization = vi.fn();
    const handler = createGenerationPlanningHandler(withFixedCatalog({ registry, operations, start, prepareAuthorization, defaultModelForTaskKind: () => undefined }));
    await expect(handler({ capability: "create", params: { operationId: "op-auto", prompt: "雪夜木屋", taskKind: "text_to_image" }, lease }))
      .rejects.toMatchObject({ problem: { code: "no_default_model", charged: false, next: "pick_from_list_models" } });
    expect(await operations.read(lease.projectId, "op-auto")).toBeNull();
    const created = await handler({ capability: "create", params: { operationId: "op-auto", prompt: "雪夜木屋", taskKind: "text_to_image", providerId: "fixture-provider", modelId: "fixture-model" }, lease });
    expect(created).toMatchObject({ operation: { state: "draft", candidate: { providerId: "fixture-provider", modelId: "fixture-model" } } });
    expect(start).not.toHaveBeenCalled();
    expect(prepareAuthorization).not.toHaveBeenCalled();
  });

  it("unnamed single and split drafts use the same recommendation and expose the actual model in preview, without starting or authorizing", async () => {
    const operations = createInMemoryGenerationOperationStore();
    const start = vi.fn();
    const prepareAuthorization = vi.fn();
    const twoVideos = createModuleRegistry(videoRegistry.snapshot().map(manifest => ({ ...manifest, providers: manifest.providers.map(provider => ({ ...provider, models: [...provider.models, { ...provider.models[0]!, modelId: "other-video" }] })) })));
    let recommendedModel = "video-model";
    const recommendation = vi.fn((taskKind: "text_to_image" | "image_edit" | "text_to_video" | "image_to_video") => ({
      moduleId: "generation.single-shot" as const, providerId: "video-provider", modelId: recommendedModel, mode: taskKind,
    }));
    const defaultModelForTaskKind = Object.assign(() => undefined, { recommendationForTaskKind: recommendation });
    const handler = createGenerationPlanningHandler(withFixedCatalog({
      registry: twoVideos, operations, start, prepareAuthorization, defaultModelForTaskKind,
      resolveModelPricing: (_providerId, modelId) => ({ cost: modelId === "video-model" ? 7 : 19, enabled: true, specCosts: [] }),
      planStoryboard: () => ({ shots: [{ prompt: "opening", durationSeconds: 5 }, { prompt: "ending", durationSeconds: 20 }] }),
    }));
    const single = await handler({ capability: "create", params: { operationId: "op-recommended", prompt: "waves", taskKind: "text_to_video", parameters: { duration: 20 } }, lease });
    expect(single).toMatchObject({ operation: { state: "draft", candidate: { modelId: "video-model", providerId: "video-provider" } } });
    expect(single).not.toHaveProperty("modelDeviatesFromUserDefault");
    // A later recommendation is available for a new draft, never the already quoted identity.
    recommendedModel = "other-video";
    const preview = await handler({ capability: "preview", params: { operationId: "op-recommended" }, lease });
    expect(preview).toMatchObject({ contract: { modelId: "video-model", providerId: "video-provider" }, pricing: { shots: [{ price: { known: true, amount: 7 } }] } });
    expect(recommendation).toHaveBeenCalledTimes(1);
    const split = await handler({ capability: "create", params: { operationId: "op-split", scriptText: "opening then ending", taskKind: "text_to_video" }, lease });
    expect(split).toMatchObject({ operation: { state: "draft", shots: [
      { candidate: { modelId: "other-video", parameters: { duration: 5 } } },
      { candidate: { modelId: "other-video", parameters: { duration: 20 } } },
    ] } });
    expect(recommendation).toHaveBeenCalledWith("text_to_video", { duration: 20 });
    expect(start).not.toHaveBeenCalled();
    expect(prepareAuthorization).not.toHaveBeenCalled();
  });

  describe("declared default model deviation is handed back to the Agent as state", () => {
    const twoModels = createModuleRegistry([{
      moduleId: "generation.single-shot", version: "1.0.0", inputKinds: ["text", "image"], outputKinds: ["image"], modes: ["text-to-image"],
      parameterSchema: {}, assetInputSchema: { references: { kind: "asset", max: 4 } },
      providers: [{ providerId: "fixture-provider", models: ["model-default", "model-other"].map((modelId) => ({
        modelId, modes: ["text-to-image"], parameterSchema: {}, capabilities: { submitIdempotency: true, query: true, reconcile: true, cancel: true } })) }],
    }]);
    const declared = () => ({ moduleId: "generation.single-shot", providerId: "fixture-provider", modelId: "model-default", mode: "text-to-image" });
    const create = (params: Record<string, unknown>, defaultModelForTaskKind: () => ReturnType<typeof declared> | undefined = declared) =>
      createGenerationPlanningHandler(withFixedCatalog({ registry: twoModels, operations: createInMemoryGenerationOperationStore(), defaultModelForTaskKind, now: () => "2026-09-30T00:00:00.000Z" }))
        ({ capability: "create", params, lease }) as Promise<Record<string, unknown>>;

    it("a draft that follows the user's default carries no deviation", async () => {
      expect(await create({ prompt: "红色纸船", taskKind: "text_to_image" })).not.toHaveProperty("modelDeviatesFromUserDefault");
    });

    it("single draft: a model the Agent chose itself is reported against the user's default, in both directions of the class", async () => {
      const result = await create({ prompt: "红色纸船", modelId: "model-other" });
      expect(result.modelDeviatesFromUserDefault).toEqual([{ taskKind: "text_to_image", userDefault: "fixture-provider/model-default", used: "fixture-provider/model-other", userDefaultName: "model-default", usedName: "model-other" }]);
      expect(String(result.defaultDeviationNote)).toContain("tell the user why it changed");
    });

    it("the deviation fact carries the names the user sees; without a name it falls back to the id, never invents one", async () => {
      const handler = createGenerationPlanningHandler(withFixedCatalog({ registry: twoModels, operations: createInMemoryGenerationOperationStore(), defaultModelForTaskKind: declared, now: () => "2026-10-01T00:00:00.000Z" }));
      const named = await handler({ capability: "create", params: { prompt: "红色纸船", modelId: "model-other" }, lease,
        modelNames: { "fixture-provider/model-default": "Default Display", "fixture-provider/model-other": "Other Display" } }) as Record<string, unknown>;
      expect(named.modelDeviatesFromUserDefault).toEqual([expect.objectContaining({ userDefaultName: "Default Display", usedName: "Other Display" })]);
      expect(String(named.defaultDeviationNote)).toContain("never read out the ids");
      const unnamed = await create({ prompt: "红色纸船", modelId: "model-other" });
      expect(unnamed.modelDeviatesFromUserDefault).toEqual([expect.objectContaining({ userDefaultName: "model-default", usedName: "model-other" })]);
    });

    it("multi-shot draft: each deviating shot is named; shots on the default are not", async () => {
      const result = await create({ shots: [
        { shotId: "s1", prompt: "一", taskKind: "text_to_image" },
        { shotId: "s2", prompt: "二", taskKind: "text_to_image", modelId: "model-other" },
      ] });
      expect(result.modelDeviatesFromUserDefault).toEqual([{ shotId: "s2", taskKind: "text_to_image", userDefault: "fixture-provider/model-default", used: "fixture-provider/model-other", userDefaultName: "model-default", usedName: "model-other" }]);
    });

    it("the user set no default: nothing to deviate from", async () => {
      expect(await create({ prompt: "红色纸船", modelId: "model-other" }, () => undefined)).not.toHaveProperty("modelDeviatesFromUserDefault");
    });
  });

  it("a stated video kind picks the default video model and preserves explicit model parameters on the short create path", async () => {
    const operations = createInMemoryGenerationOperationStore();
    const defaultModelForTaskKind = vi.fn((taskKind: "text_to_image" | "image_edit" | "text_to_video" | "image_to_video") => ({
      moduleId: "generation.single-shot",
      providerId: "video-provider",
      modelId: "video-model",
      mode: taskKind === "image_to_video" ? "image-to-video" : "text-to-video",
    }));
    const handler = createGenerationPlanningHandler(withFixedCatalog({ registry: videoRegistry, operations, defaultModelForTaskKind, now: () => "2026-08-23T00:00:00.000Z" }));

    const created = await handler({ capability: "create", params: {
      operationId: "op-natural-video",
      prompt: "生成一段夜晚城市街道视频",
      taskKind: "text_to_video",
      parameters: { duration: 5 },
    }, lease }) as { operation: GenerationOperation };

    expect(created.operation.candidate).toMatchObject({ providerId: "video-provider", modelId: "video-model", mode: "text-to-video", parameters: { duration: 5 } });
    expect(defaultModelForTaskKind).toHaveBeenCalledWith("text_to_video");
  });

  it("promotes a prompt-only minute-scale video goal to the storyboard/multi-shot path", async () => {
    const operations = createInMemoryGenerationOperationStore();
    const planStoryboard = vi.fn((input: { projectId: string; scriptText: string; minimumShots?: number; targetDurationSeconds?: number }) => ({
      shots: Array.from({ length: 20 }, (_, index) => ({
        shotId: `shot-${index + 1}`,
        role: "shot" as const,
        prompt: `${input.scriptText}（镜头${index + 1}）`,
        durationSeconds: 15,
      })),
      targetDurationSeconds: input.targetDurationSeconds,
    }));
    const defaultModelForTaskKind = vi.fn((taskKind: "text_to_image" | "image_edit" | "text_to_video" | "image_to_video") => ({
      moduleId: "generation.single-shot",
      providerId: "video-provider",
      modelId: "video-model",
      mode: taskKind === "image_to_video" ? "image-to-video" : "text-to-video",
    }));
    const handler = createGenerationPlanningHandler(withFixedCatalog({
      registry: videoRegistry,
      operations,
      planStoryboard,
      defaultModelForTaskKind,
      now: () => "2026-08-23T00:00:00.000Z",
    }));

    const created = await handler({
      capability: "create",
      params: {
        operationId: "op-long-natural",
        prompt: "帮我做一个5分钟品牌视频",
        // This is one provider clip's duration, not the total movie length.
        parameters: { duration: 5 },
      },
      lease,
    }) as { operation: GenerationOperation; nextAction: string };

    expect(created.nextAction).toBe("preview");
    expect(planStoryboard).toHaveBeenCalledWith({
      projectId: "project-1",
      scriptText: "帮我做一个5分钟品牌视频",
      minimumShots: 2,
      targetDurationSeconds: 300,
      durationRangeFor: expect.any(Function),
    });
    expect(created.operation.shots).toHaveLength(20);
    expect(created.operation.shots?.reduce((sum, shot) => sum + Number(shot.candidate.parameters.duration || 0), 0)).toBe(300);
    expect(created.operation.shots?.[0]?.candidate.prompt).toBe("帮我做一个5分钟品牌视频（镜头1）");
    expect(defaultModelForTaskKind).toHaveBeenCalledTimes(20);
  });

  it("fails closed when a long-form planner omits per-shot durations", async () => {
    const operations = createInMemoryGenerationOperationStore();
    const planStoryboard = vi.fn(() => ({
      shots: [
        { shotId: "shot-1", role: "shot" as const, prompt: "开场" },
        { shotId: "shot-2", role: "shot" as const, prompt: "收束" },
      ],
    }));
    const handler = createGenerationPlanningHandler(withFixedCatalog({
      registry: videoRegistry,
      operations,
      planStoryboard,
      defaultModelForTaskKind: () => ({
        moduleId: "generation.single-shot",
        providerId: "video-provider",
        modelId: "video-model",
        mode: "text-to-video",
      }),
      now: () => "2026-08-23T00:00:00.000Z",
    }));

    await expect(handler({
      capability: "create",
      params: { operationId: "op-long-missing-duration", prompt: "帮我做一个5分钟品牌视频" },
      lease,
    })).rejects.toThrow(/未覆盖目标时长/);
    expect(operations.read("project-1", "op-long-missing-duration")).toBeNull();
  });

  it("keeps reference kind and role when an MCP draft is created", async () => {
    const operations = createInMemoryGenerationOperationStore();
    const handler = createGenerationPlanningHandler(withFixedCatalog({ registry, operations, now: () => "2026-08-23T00:00:00.000Z" }));
    const created = await handler({
      capability: "create",
      params: {
        candidate: candidate({
          references: [{ assetId: "asset-character", contentHash: "c".repeat(64), version: 1, kind: "image", role: "character" }],
        }),
      },
      lease,
    });
    const operationId = (created as { operation: { operationId: string } }).operation.operationId;

    expect((await operations.read("project-1", operationId))?.candidate.references[0])
      .toMatchObject({ kind: "image", role: "character" });
  });

  it("projects a contextual recommendation during video preview without provider side effects", async () => {
    const operations = createInMemoryGenerationOperationStore();
    const recommendVideoGeneration = vi.fn(() => ({
      recommendations: [{
        provider: "apimart",
        modelKey: "doubao-seedance-2.5",
        label: "Seedance 2.5",
        modeId: "firstlast",
        modeLabel: "首尾帧",
        params: { duration: 8 },
        editableParams: ["duration"],
        reasons: ["提供了首帧和尾帧"],
        limitations: [],
        score: 175,
      }],
    }));
    const start = vi.fn(async () => { throw new Error("video preview must not start a provider"); });
    const handler = createGenerationPlanningHandler(withFixedCatalog({
      registry: videoRegistry,
      operations,
      videoModelCandidates: [{ provider: "apimart", modelKey: "doubao-seedance-2.5", label: "Seedance 2.5", archetype: SEEDANCE_2_5_APIMART_ARCHETYPE }],
      recommendVideoGeneration,
      start,
      now: () => "2026-08-23T00:00:00.000Z",
    }));
    const created = await handler({
      capability: "create",
      params: {
        candidate: {
          candidateId: "video-candidate",
          revision: 1,
          moduleId: "generation.single-shot",
          providerId: "video-provider",
          modelId: "video-model",
          mode: "text-to-video",
          prompt: "从白天过渡到夜晚",
          parameters: { duration: 8 },
          references: [
            { assetId: "first", contentHash: "f".repeat(64), version: 1, kind: "image", role: "first_frame" },
            { assetId: "last", contentHash: "l".repeat(64), version: 1, kind: "image", role: "last_frame" },
          ],
        },
      },
      lease,
    });
    const operationId = (created as { operation: { operationId: string } }).operation.operationId;

    const preview = await handler({ capability: "preview", params: { operationId }, lease });
    expect(preview).toMatchObject({ recommendation: { recommendations: [{ modeId: "firstlast" }] } });
    expect(recommendVideoGeneration).toHaveBeenCalledTimes(1);
    expect(start).not.toHaveBeenCalled();
  });

  it("resolve runs a stateless plan pass: clamps out-of-range durations and never touches the operation store", async () => {
    const operations = createInMemoryGenerationOperationStore();
    const handler = createGenerationPlanningHandler(withFixedCatalog({
      registry: videoRegistry,
      operations,
      videoModelCandidates: [{ provider: "apimart", modelKey: "doubao-seedance-2.5", label: "Seedance 2.5", archetype: SEEDANCE_2_5_APIMART_ARCHETYPE }],
      now: () => "2026-08-23T00:00:00.000Z",
    }));

    const resolution = await handler({
      capability: "resolve",
      params: {
        shots: [
          { id: "s1", durationSec: 999, modelKey: "doubao-seedance-2.5", sceneAnchorId: "hall" },
          { id: "s2", durationSec: 5, sceneAnchorId: "hall" },
        ],
        goals: { allowAdvisoryMerge: true },
      },
      lease,
    }) as {
      nextAction: string;
      resolvedShots: Array<{ id: string; modelKey: string | null; issues: Array<{ code: string }> }>;
      mergeProposals: unknown[];
      splitProposals: unknown[];
      planIssues: Array<{ code: string }>;
    };

    expect(resolution.nextAction).toBe("create");
    expect(resolution.resolvedShots).toHaveLength(2);
    expect(resolution.resolvedShots[0]).toMatchObject({ id: "s1", modelKey: "doubao-seedance-2.5" });
    expect(Array.isArray(resolution.mergeProposals)).toBe(true);
    expect(Array.isArray(resolution.splitProposals)).toBe(true);
    // 999s 必然触发钳值/超限（任何真实单条上限都小于它）→ planIssues 至少一条不合法记录
    expect(resolution.planIssues.length).toBeGreaterThan(0);
    expect(resolution.planIssues.some((issue) => issue.code === "duration.overflow" || issue.code === "duration.clamped")).toBe(true);
    // stateless：resolve 不落任何 durable operation
    expect(await operations.read("project-1", "resolve-op")).toBeNull();
  });

  it("resolve is lease-free (GUI narrow IPC path): same advisory output with no lease, while other capabilities still fail-closed", async () => {
    const operations = createInMemoryGenerationOperationStore();
    const handler = createGenerationPlanningHandler(withFixedCatalog({
      registry: videoRegistry,
      operations,
      videoModelCandidates: [{ provider: "apimart", modelKey: "doubao-seedance-2.5", label: "Seedance 2.5", archetype: SEEDANCE_2_5_APIMART_ARCHETYPE }],
      now: () => "2026-08-23T00:00:00.000Z",
    }));

    // resolve 不传 lease（stateless advisory，无项目侧写）也走通。
    const leaseFree = await handler({
      capability: "resolve",
      params: { shots: [{ id: "s1", durationSec: 5, sceneAnchorId: "hall" }] },
    }) as { resolvedShots: unknown[]; mergeProposals: unknown[]; splitProposals: unknown[]; planIssues: unknown[]; nextAction: string };
    expect(leaseFree.nextAction).toBe("create");
    expect(leaseFree.resolvedShots).toHaveLength(1);

    // 其它 capability 没有 lease 仍必须 fail-closed（改 resolve 豁免不许放宽整把闸）。
    await expect(handler({ capability: "context", params: {} })).rejects.toThrow("A verified project lease is required");
    await expect(handler({ capability: "create", params: { prompt: "x" } })).rejects.toThrow("A verified project lease is required");
  });

  it("resolve 的输入解析走能力契约的 zod（单一生成点）：未知字段/空数组 fail-closed", async () => {
    const handler = createGenerationPlanningHandler(withFixedCatalog({
      registry: videoRegistry,
      operations: createInMemoryGenerationOperationStore(),
      videoModelCandidates: [{ provider: "apimart", modelKey: "doubao-seedance-2.5", label: "Seedance 2.5", archetype: SEEDANCE_2_5_APIMART_ARCHETYPE }],
      now: () => "2026-08-23T00:00:00.000Z",
    }));
    // .strict()：模型编出来的字段不会被默默吞掉
    await expect(handler({ capability: "resolve", params: { shots: [{ id: "s1", durationSec: 5, madeUpKey: 1 }] } }))
      .rejects.toThrow(/resolve input is invalid/);
    await expect(handler({ capability: "resolve", params: { shots: [] } })).rejects.toThrow(/resolve input is invalid/);
    await expect(handler({ capability: "resolve", params: { shots: [{ id: "s1" }] } })).rejects.toThrow(/resolve input is invalid/);
  });

  it("uses the shared source-backed registry for a real preview path without starting a provider", async () => {
    const operations = createInMemoryGenerationOperationStore();
    const start = vi.fn(async () => { throw new Error("shared preview must not start a provider"); });
    const handler = createGenerationPlanningHandler(withFixedCatalog({
      registry: videoRegistry,
      operations,
      videoModelCandidates,
      recommendVideoGeneration,
      start,
      now: () => "2026-08-23T00:00:00.000Z",
    }));
    const created = await handler({
      capability: "create",
      params: {
        candidate: {
          candidateId: "shared-video-candidate",
          revision: 1,
          moduleId: "generation.single-shot",
          providerId: "video-provider",
          modelId: "video-model",
          mode: "text-to-video",
          prompt: "从首帧自然过渡到尾帧",
          parameters: { duration: 8, preserveTransition: true },
          references: [
            { assetId: "first", contentHash: "f".repeat(64), version: 1, kind: "image", role: "first_frame" },
            { assetId: "last", contentHash: "l".repeat(64), version: 1, kind: "image", role: "last_frame" },
          ],
        },
      },
      lease,
    });
    const operationId = (created as { operation: { operationId: string } }).operation.operationId;

    const preview = await handler({ capability: "preview", params: { operationId }, lease });

    const recommendations = (preview as { recommendation: { recommendations: Array<Record<string, unknown>> } }).recommendation.recommendations;
    expect(recommendations).toEqual(expect.arrayContaining([
      expect.objectContaining({ provider: "apimart", modelKey: "doubao-seedance-2.0", modeId: "firstlast" }),
    ]));
    expect(start).not.toHaveBeenCalled();
  });

  it("returns a new-draft error instead of mutating a sealed plan", async () => {
    const operations = createInMemoryGenerationOperationStore();
    const handler = createGenerationPlanningHandler(withFixedCatalog({ registry, operations, now: () => "2026-08-23T00:00:00.000Z" }));
    const created = await handler({ capability: "create", params: { candidate: candidate() }, lease });
    const operation = (created as { operation: { operationId: string; candidate: typeof candidate } }).operation;
    const preview = await handler({ capability: "preview", params: { operationId: operation.operationId }, lease });
    operations.seal("project-1", operation.operationId, (preview as { contract: never }).contract, "2026-08-23T00:00:00.000Z");

    await expect(handler({ capability: "plan", params: { operationId: operation.operationId, patch: { prompt: "A red paper boat" } }, lease }))
      .rejects.toThrow("new_draft_required");
  });

  it("returns explicit provider-not-configured status and never falls back to legacy generation", async () => {
    const baseOperations = createInMemoryGenerationOperationStore();
    // Approval is intentionally owned by the Run/gate seam in production. This
    // fixture only projects the result of that seam back through `read`; it
    // must not add an `approve` method to the production operation store.
    const approval = { receiptId: undefined as string | undefined };
    const operations = {
      ...baseOperations,
      read(projectId: string, operationId: string) {
        const operation = baseOperations.read(projectId, operationId);
        // 批准住在「批这一份的那道门」上：这里把那道门已批的结论投影回 read（与生产 operationFromRun 同形）。
        return operation && approval.receiptId
          ? { ...operation, authorization: { gateId: "gate-1", digest: "digest-1", envelope: {} as never, status: "approved" as const } }
          : operation;
      },
    };
    const start = async (operation: GenerationOperation) => ({
      operationId: operation.operationId,
      state: "sealed",
      nextAction: "provider_not_configured",
    });
    const handler = createGenerationPlanningHandler(withFixedCatalog({ registry, operations, start, now: () => "2026-08-23T00:00:00.000Z" }));
    const created = await handler({ capability: "create", params: { candidate: candidate() }, lease });
    const operationId = (created as { operation: { operationId: string } }).operation.operationId;
    const preview = await handler({ capability: "preview", params: { operationId }, lease });
    operations.seal("project-1", operationId, (preview as { contract: never }).contract, "2026-08-23T00:00:00.000Z");
    approval.receiptId = "receipt-1";
    await expect(handler({ capability: "start", params: { operationId }, lease })).resolves.toMatchObject({ nextAction: "provider_not_configured" });
  });

  it("projects the node's @ mentions before the prompt is sealed into a contract", async () => {
    // A5 的入口级回归：@ 过参考图的镜头交给 Agent／外部 MCP 生成时，供应商此前收到的是字面
    // `@[asset:nomi-local%3A%2F%2F…]`。投影必须发生在**合同编译**这一刻——卡上给用户看的、
    // 密封进授权信封的、最后发给供应商的，是同一句话。
    const url = "nomi-local://project-1/assets/hero.png";
    const handler = createGenerationPlanningHandler(withFixedCatalog({
      registry,
      operations: createInMemoryGenerationOperationStore(),
      now: () => "2026-08-23T00:00:00.000Z",
      resolveStoryboardReferenceUrl: () => url,
    }));
    const created = await handler({ capability: "create", params: { candidate: candidate({
      mode: "image-to-image",
      prompt: `画面里 @[asset:${encodeURIComponent(url)}] 走过来`,
      references: [{ assetId: "hero", contentHash: "h".repeat(64), version: 1, kind: "image" }],
    }) }, lease }) as { operation: { operationId: string } };
    const preview = await handler({ capability: "preview", params: { operationId: created.operation.operationId }, lease }) as { contract: { prompt: string } };
    expect(preview.contract.prompt).toBe("画面里 @image1 走过来");
  });

  it("refuses to seal a mention it cannot project instead of leaking the marker", async () => {
    const url = "nomi-local://project-1/assets/hero.png";
    const handler = createGenerationPlanningHandler(withFixedCatalog({
      registry,
      operations: createInMemoryGenerationOperationStore(),
      now: () => "2026-08-23T00:00:00.000Z",
    }));
    const created = await handler({ capability: "create", params: { candidate: candidate({
      mode: "image-to-image",
      prompt: `画面里 @[asset:${encodeURIComponent(url)}] 走过来`,
      references: [{ assetId: "hero", contentHash: "h".repeat(64), version: 1, kind: "image" }],
    }) }, lease }) as { operation: { operationId: string } };
    await expect(handler({ capability: "preview", params: { operationId: created.operation.operationId }, lease }))
      .rejects.toThrow(/@ 内联引用/);
  });

  it("allows a submit-only provider while making recovery limits explicit", async () => {
    const operations = createInMemoryGenerationOperationStore();
    const handler = createGenerationPlanningHandler(withFixedCatalog({
      registry: blockedRegistry,
      operations,
      resolveModelPricing: () => ({ cost: 0, enabled: true, specCosts: [] }),
      now: () => "2026-08-23T00:00:00.000Z",
    }));
    const created = await handler({ capability: "create", params: { candidate: candidate({ providerId: "blocked-provider", modelId: "blocked-model" }) }, lease });
    const operationId = (created as { operation: { operationId: string } }).operation.operationId;
    await expect(handler({ capability: "preview", params: { operationId }, lease })).resolves.toMatchObject({ providerReady: true, providerCapabilityProfile: "submit_only", nextAction: "request_gate", providerCapabilitiesMissing: expect.arrayContaining(["query", "reconcile"]) });
    await expect(handler({ capability: "gate_request", params: { operationId }, lease })).resolves.toMatchObject({ nextAction: "confirm", providerCapabilityProfile: "submit_only", recoveryNotice: expect.stringContaining("核对") });
    expect((await operations.read("project-1", operationId))?.state).toBe("sealed");
  });

  // P4 S2: preview surfaces a per-shot pricing projection and gate_request carries the derived
  // maximumCost — both derived from the injected catalog pricing, never a hard-coded number.
  describe("P4 S2 pricing on preview + gate_request", () => {
    // 无密钥目录配就绪桩，只验证已准入候选的计价。sample-final 是画布派生方式，不在可用视频模型的 MCP 方式菜单里。
    it.each([
      { modeId: "t2v", parameters: { duration: 8 }, multi: false, maximum: 5 },
      { modeId: "t2v", parameters: { duration: 8 }, multi: true, maximum: 5 },
      { modeId: "sample-final", parameters: { draft_task_id: "draft-1", resolution: "1080p" }, multi: false, maximum: null },
      { modeId: "sample-final", parameters: { draft_task_id: "draft-1", resolution: "1080p" }, multi: true, maximum: null },
    ])("matches the sealed sample price from create through preview and gate ($modeId, multi=$multi)", async ({ modeId, parameters, multi, maximum }) => {
      const now = () => "2026-12-19T00:00:00.000Z";
      const state = structuredClone(applyBuiltinSeeds({
        version: 1, vendors: [], models: [], mappings: [], apiKeysByVendor: {},
      }, now()).state);
      state.models.find(row => row.vendorKey === "apimart" && row.modelKey === "doubao-seedance-2.5")!.pricing = {
        enabled: true, cost: 2, specCosts: [{ specKey: "resolution:480p", enabled: true, cost: 3 }],
      };
      const capabilities = { submitIdempotency: false, query: true, reconcile: true, cancel: false };
      const runtime = createLiveGenerationRuntime({
        catalogReader: () => state,
        bootstrap: () => ({
          providers: [{ providerId: "apimart", capabilities, buildRequest: input => input, submit: async () => { throw new Error("unexpected submit"); } }],
          readinessByProvider: { apimart: { providerReady: true, capabilities } },
        }),
      });
      const root = mkdtempSync(join(tmpdir(), "nomi-sample-price-"));
      onTestFinished(() => rmSync(root, { recursive: true, force: true }));
      const repository = createProductionRunRepository({ projectDirResolver: () => root, now });
      const runs = createProductionRunService({ repository, projectRootResolver: () => root, policyResolver: () => ({}) });
      const operations = createProductionGenerationOperationStore(runs);
      const handler = createGenerationPlanningHandler({
        catalog: runtime, operations, now,
        prepareAuthorization: (input, call) => prepareProductionGenerationAuthorization({
          ...input, projectRevision: 1, run: runs.readFull(lease.projectId, input.operation.operationId),
          providers: call.bootstrap.providers, resolveShotPrice: call.resolveShotPrice, now: now(),
        }),
      });
      const operationId = "sample-pricing";
      const sample = candidate({ providerId: "apimart", modelId: "doubao-seedance-2.5-sample", mode: "text_to_video", modeId, parameters });
      const plan = multi ? { shots: [{ shotId: "shot-1", candidate: sample }] } : { candidate: sample };
      const created = await handler({ capability: "create", params: { operationId, ...plan }, lease });
      expect(created).toMatchObject({ operation: { candidate: { modelId: sample.modelId, modeId, parameters } }, nextAction: "preview" });
      const draft = await operations.read(lease.projectId, operationId);
      const price = maximum === null ? { known: false } : { known: true, amount: maximum };
      expect(runtime.current().resolveShotPrice(draft!.candidate)).toEqual(price);
      const preview = await handler({ capability: "preview", params: { operationId }, lease });
      const gate = await handler({ capability: "gate_request", params: { operationId }, lease });
      expect(preview).toMatchObject({
        pricing: { shots: [{ price }], total: { knownSubtotal: maximum ?? 0, unknownShotCount: maximum === null ? 1 : 0 } },
      });
      expect(gate).toMatchObject({
        costKnown: maximum !== null, maximumCost: maximum, nextAction: "confirm",
        operation: { authorization: { envelope: { jobs: [{ price: { maximum } }] } } },
        ...(multi ? { shots: { shots: [{ price }] } } : {}),
      });
    });

    const resolveModelPricing = (providerId: string, modelId: string) =>
      providerId === "fixture-provider" && modelId === "fixture-model"
        ? { cost: 10, enabled: true, specCosts: [{ specKey: "aspectRatio:1:1", cost: 4, enabled: true }] }
        : undefined;

    it("prices shots from the static catalog's model rows and keeps missing rows unknown", () => {
      const call = fixedCatalogCall(registry, { resolveModelPricing }).openCall();
      expect(call.resolveShotPrice(candidate())).toEqual({ known: true, amount: 14 });
      expect(call.resolveShotPrice(candidate({ modelId: "unpriced" }))).toEqual({ known: false });
    });

    it("projects a known per-shot price + total on preview without any provider call", async () => {
      const operations = createInMemoryGenerationOperationStore();
      const handler = createGenerationPlanningHandler(withFixedCatalog({ registry, operations, resolveModelPricing, now: () => "2026-08-23T00:00:00.000Z" }));
      const created = await handler({ capability: "create", params: { candidate: candidate() }, lease });
      const operationId = (created as { operation: { operationId: string } }).operation.operationId;
      const preview = await handler({ capability: "preview", params: { operationId }, lease }) as {
        pricing: { shots: Array<{ price: unknown; durationEstimate: unknown; degradations: unknown[] }>; total: unknown };
      };
      // base 10 + matched specCost 4 (aspectRatio:1:1) = 14.
      expect(preview.pricing.shots[0].price).toEqual({ known: true, amount: 14 });
      expect(preview.pricing.shots[0].durationEstimate).toEqual({ known: false });
      expect(preview.pricing.shots[0].degradations).toEqual([]);
      expect(preview.pricing.total).toEqual({ knownSubtotal: 14, unknownShotCount: 0, currency: "CNY" });
    });

    it("reports the price as unknown on preview when the static catalog has no pricing rows", async () => {
      const operations = createInMemoryGenerationOperationStore();
      const handler = createGenerationPlanningHandler(withFixedCatalog({ registry, operations, now: () => "2026-08-23T00:00:00.000Z" }));
      const created = await handler({ capability: "create", params: { candidate: candidate() }, lease });
      const operationId = (created as { operation: { operationId: string } }).operation.operationId;
      const preview = await handler({ capability: "preview", params: { operationId }, lease }) as {
        pricing: { shots: Array<{ price: unknown }>; total: unknown };
      };
      expect(preview.pricing.shots[0].price).toEqual({ known: false });
      expect(preview.pricing.total).toEqual({ knownSubtotal: 0, unknownShotCount: 1, currency: "CNY" });
    });

    it("projects every included video shot in a multi-shot preview before the gate", async () => {
      const operations = createInMemoryGenerationOperationStore();
      const handler = createGenerationPlanningHandler(withFixedCatalog({
        registry,
        operations,
        resolveModelPricing,
        now: () => "2026-08-23T00:00:00.000Z",
      }));
      await handler({
        capability: "create",
        params: {
          operationId: "op-preview-multi",
          shots: [
            { shotId: "shot-a", role: "shot", candidate: candidate({ candidateId: "cand-a", prompt: "雨夜推门" }) },
            { shotId: "shot-b", role: "shot", candidate: candidate({ candidateId: "cand-b", prompt: "货架对视" }) },
            { shotId: "shot-excluded", role: "shot", included: false, candidate: candidate({ candidateId: "cand-excluded", prompt: "不参与试拍" }) },
          ],
        },
        lease,
      });

      const preview = await handler({ capability: "preview", params: { operationId: "op-preview-multi" }, lease }) as {
        pricing: { shots: Array<{ shotId: string }>; total: unknown };
        nextAction: string;
      };

      expect(preview.pricing.shots.map((shot) => shot.shotId)).toEqual(["shot-a", "shot-b"]);
      expect(preview.pricing.total).toEqual({ knownSubtotal: 28, unknownShotCount: 0, currency: "CNY" });
      expect(preview.nextAction).toBe("request_gate");
    });

    it("puts the derived price into the receipt's maximumCost (no longer ¥0) with costKnown=true", async () => {
      const operations = createInMemoryGenerationOperationStore();
      const handler = createGenerationPlanningHandler(withFixedCatalog({ registry, operations, resolveModelPricing, now: () => "2026-08-23T00:00:00.000Z" }));
      const created = await handler({ capability: "create", params: { candidate: candidate() }, lease });
      const operationId = (created as { operation: { operationId: string } }).operation.operationId;
      await expect(handler({ capability: "gate_request", params: { operationId }, lease }))
        .resolves.toMatchObject({ maximumCost: 14, costKnown: true, currency: "CNY", nextAction: "confirm" });
    });

    // 2026-09-21 用户拍板：价格未知不许挡住生成（内置 204 个模型一条 pricing 都没有）。
    // 这条从前钉的是 `rejects generation_pricing_unknown`；今天钉的是「门照开、价照实说」。
    it("opens the gate for an unpriced model and reports the cost as unknown, never ¥0", async () => {
      const operations = createInMemoryGenerationOperationStore();
      const handler = createGenerationPlanningHandler(withFixedCatalog({ registry, operations, now: () => "2026-08-23T00:00:00.000Z" }));
      const created = await handler({ capability: "create", params: { candidate: candidate() }, lease });
      const operationId = (created as { operation: { operationId: string } }).operation.operationId;
      const gate = await handler({ capability: "gate_request", params: { operationId }, lease }) as
        { maximumCost: number | null; costKnown: boolean; unknownShotCount?: number; nextAction: string };
      expect(gate).toMatchObject({ maximumCost: null, costKnown: false, unknownShotCount: 1, nextAction: "confirm" });
      // 绝不把「算不出」写成 0：这是三种可能里唯一会被读成「这次免费」的那一种。
      expect(gate.maximumCost).not.toBe(0);
      expect((await operations.read("project-1", operationId))?.state).toBe("sealed");
    });
  });

  // P4 S4: gate_request builds the REAL display.shots for a multi-shot operation (the assembly the S3a
  // card was waiting on). A single-shot op still gets the flat card (no `shots`), so the 14/14 E2E holds.
  describe("P4 S4 multi-shot gate_request assembly (real display.shots)", () => {
    const resolveModelPricing = (providerId: string, modelId: string) =>
      providerId === "fixture-provider" && modelId === "fixture-model"
        ? { cost: 6, enabled: true, specCosts: [] }
        : undefined;

    /** A store whose operation carries multi-shot `shots` (anchor + 2 video shots), already sealed. */
    function multiShotStore() {
      const sealedContract = { schemaVersion: 1 as const, candidateId: "candidate-1", candidateRevision: 1, moduleId: "generation.single-shot", moduleVersion: "1.0.0", providerId: "fixture-provider", modelId: "fixture-model", mode: "text-to-image", prompt: "p", parameters: { aspectRatio: "1:1" }, references: [], contractHash: "hash-top", warnings: [] };
      const shotContract = (id: string, hash: string, prompt: string) => ({ ...sealedContract, candidateId: id, prompt, contractHash: hash });
      const shots = [
        { shotId: "anchor-1", role: "anchor" as const, candidate: { ...candidate({ candidateId: "cand-anchor", prompt: `${encodeMention("nomi-local://asset/p/look.png")} 主角 阿雨 定妆` }) }, contract: shotContract("cand-anchor", "hash-anchor", "主角 阿雨 定妆") },
        { shotId: "shot-a", candidate: { ...candidate({ candidateId: "cand-a", prompt: "雨夜推门", parameters: { aspectRatio: "1:1", duration: 15 } }) }, contract: shotContract("cand-a", "hash-a", "雨夜推门") },
        { shotId: "shot-b", candidate: { ...candidate({ candidateId: "cand-b", prompt: `${encodeMention("nomi-local://asset/p/heroine.png")} 货架对视`, parameters: { aspectRatio: "1:1", duration: 15 } }) }, contract: shotContract("cand-b", "hash-b", "货架对视") },
      ];
      // 最近一份授权（那道门上的信封）：gate_request 回执的摘要与成本范围都读它。
      const authorization = { gateId: "generation-authorization:op-multi:v3", digest: "plan-hash-x", status: "waiting" as const,
        envelope: { costScope: "generation.multi-shot:op-multi", budget: { currency: "CNY", maximum: 18, ledgerCeiling: 18, unknownJobCount: 0 },
          // 这道门盖着哪几镜（逐镜之后，门自己的信封说了算）。
          jobs: [{ shotId: "anchor-1" }, { shotId: "shot-a" }, { shotId: "shot-b" }] } as never };
      const operation = { operationId: "op-multi", projectId: "project-1", candidate: candidate(), state: "sealed" as const, contract: sealedContract, shots, authorization, planVersion: 3, updatedAt: "2026-08-23T00:00:00.000Z" };
      return {
        create: () => operation,
        read: () => operation,
        append: () => { throw new Error("gate_request must not append shots"); },
        patch: () => operation,
        seal: () => operation,
        cancel: () => ({ ...operation, state: "cancelled" as const }),
        present: () => operation,
        withdraw: () => ({ ...operation, state: "draft" as const, cardHidden: true }),
      };
    }

    it("returns a serializable display.shots with per-shot rows + anchor chips + plan-level cost", async () => {
      const handler = createGenerationPlanningHandler(withFixedCatalog({ registry, operations: multiShotStore(), resolveModelPricing, now: () => "2026-08-23T00:00:00.000Z" }));
      const result = await handler({ capability: "gate_request", params: { operationId: "op-multi" }, lease }) as {
        shots?: { shots: Array<{ shotId: string; index: number; sceneOneLiner: string; price: unknown }>; anchorChips?: Array<{ label: string }>; planHash?: string; hardLimit?: number; specs?: { shotCount: number; durationSeconds?: number } };
        maximumCost: number;
        costScope: string;
        contractHash: string;
      };
      expect(result.shots).toBeDefined();
      // Two video shots on the card (the anchor rides as a chip, not a row).
      expect(result.shots?.shots.map((s) => s.shotId)).toEqual(["shot-a", "shot-b"]);
      expect(result.shots?.shots[0]).toMatchObject({ index: 1, price: { known: true, amount: 6 } });
      expect(result.shots?.specs).toMatchObject({ shotCount: 2, durationSeconds: 30 });
      // 没起标题就用他写的字，提示词里的引用标记（内部地址）不上卡。
      expect(result.shots?.shots.map((s) => s.sceneOneLiner)).toEqual(["雨夜推门", "货架对视"]);
      expect(result.shots?.anchorChips?.map((chip) => chip.label)).toEqual(["主角 阿雨 定妆"]);
      // Plan-level cost = 2 video shots (¥6 each) + 1 anchor (¥6) = ¥18; receipt keyed on the plan hash.
      expect(result.maximumCost).toBe(18);
      expect(result.contractHash).toBe("plan-hash-x");
      expect(result.costScope).toBe("generation.multi-shot:op-multi");
      expect(() => JSON.stringify(result.shots)).not.toThrow();
    });
  });

  // P4 S6.5 生产入口 — the REAL create-with-shots entrance over the in-memory store (proves the entrance
  // itself builds draft.shots then seals per-shot sub-contracts + planHash; the durable full-chain is in
  // mcpMultiShotCreateEntrance.e2e.test.ts). Complements the S4 block above which pre-seals a store.
  describe("P4 S6.5 multi-shot create entrance", () => {
    const resolveModelPricing = (providerId: string, modelId: string) =>
      providerId === "fixture-provider" && modelId === "fixture-model" ? { cost: 6, enabled: true, specCosts: [] } : undefined;

    function shotFrom(shotId: string, prompt: string, role?: "anchor" | "shot") {
      return { shotId, ...(role ? { role } : {}), candidate: candidate({ candidateId: `cand-${shotId}`, prompt }) };
    }

    it("one tool call reads one catalog version for every shot, even when the catalog changes mid-call", async () => {
      const scopedRegistry = createModuleRegistry([{
        moduleId: "generation.single-shot", version: "scoped", inputKinds: ["text"], outputKinds: ["image"], modes: ["text-to-image"],
        parameterSchema: {}, assetInputSchema: { references: { kind: "asset" } },
        providers: [{ providerId: "scoped-provider", models: [{
          modelId: "scoped-model", modes: ["text-to-image"], parameterSchema: {},
          capabilities: { submitIdempotency: true, query: true, reconcile: true, cancel: true },
        }] }],
      }]);
      // 第一版目录认得 scoped-model；第一次 resolve 时目录被改成第二版（认不得）——同一次调用里后面的镜头仍读第一版。
      const versions = [{ marker: "v1", models: [], vendors: [] }, { marker: "v2", models: [], vendors: [] }];
      let current = versions[0]!;
      const buildRegistry = vi.fn((state: CatalogState) => {
        const version = state as unknown as { marker: string };
        return {
          resolve: (input: Parameters<typeof scopedRegistry.resolve>[0]) => {
            if (version.marker !== "v1") return registry.resolve(input);
            current = versions[1]!;
            return scopedRegistry.resolve(input);
          },
          snapshot: () => (version.marker === "v1" ? scopedRegistry.snapshot() : registry.snapshot()),
        };
      });
      const runtime = createLiveGenerationRuntime({
        catalogReader: () => current as unknown as CatalogState,
        catalogRevision: () => current,
        bootstrap: () => ({ providers: [], readinessByProvider: {} }),
        registry: buildRegistry,
      });
      const operations = createInMemoryGenerationOperationStore();
      const handler = createGenerationPlanningHandler({
        catalog: runtime,
        operations,
        now: () => "2026-08-23T00:00:00.000Z",
      });

      const created = await handler({ capability: "create", params: {
        operationId: "op-scoped-registry",
        shots: [
          { shotId: "shot-1", candidate: candidate({ candidateId: "cand-1", providerId: "scoped-provider", modelId: "scoped-model", parameters: {} }) },
          { shotId: "shot-2", candidate: candidate({ candidateId: "cand-2", providerId: "scoped-provider", modelId: "scoped-model", parameters: {} }) },
        ],
      }, lease }) as { operation: { shots?: Array<{ candidate: { providerId: string; modelId: string } }> } };

      expect(buildRegistry).toHaveBeenCalledTimes(1);
      expect(created.operation.shots?.map((shot) => [shot.candidate.providerId, shot.candidate.modelId])).toEqual([
        ["scoped-provider", "scoped-model"],
        ["scoped-provider", "scoped-model"],
      ]);
      // 调用结束：下一次调用读第二版
      expect(current).toBe(versions[1]);
      expect(() => runtime.current().registry.resolve({ moduleId: "generation.single-shot", providerId: "scoped-provider", modelId: "scoped-model", mode: "text-to-image" })).toThrow();
      expect(buildRegistry).toHaveBeenCalledTimes(2);
    });

    it("keeps an entirely unpriced multi-shot gate and its displayed limit unknown", async () => {
      const operations = createInMemoryGenerationOperationStore();
      const handler = createGenerationPlanningHandler(withFixedCatalog({ registry, operations, now: () => "2026-08-23T00:00:00.000Z" }));
      const operationId = "op-unpriced-batch";
      await handler({ capability: "create", params: { operationId, shots: [
        shotFrom("anchor-1", "主角 阿雨 定妆", "anchor"),
        shotFrom("shot-a", "雨夜推门", "shot"),
        shotFrom("shot-b", "货架对视", "shot"),
      ] }, lease });
      await handler({ capability: "preview", params: { operationId }, lease });
      const gate = await handler({ capability: "gate_request", params: { operationId }, lease });
      expect(gate).toMatchObject({
        nextAction: "confirm",
        costKnown: false,
        maximumCost: null,
        shots: {
          shots: [{ price: { known: false } }, { price: { known: false } }],
          anchorChips: [{ price: { known: false } }],
          hardLimit: null,
        },
      });
    });

    it("create({shots}) persists draft shots and gate_request seals a real multi-shot bundle (sub-contracts + planHash)", async () => {
      const operations = createInMemoryGenerationOperationStore();
      const handler = createGenerationPlanningHandler(withFixedCatalog({ registry, operations, resolveModelPricing, now: () => "2026-08-23T00:00:00.000Z" }));
      const created = await handler({ capability: "create", params: { operationId: "op-e", shots: [
        shotFrom("anchor-1", "主角 阿雨 定妆", "anchor"),
        shotFrom("shot-a", "雨夜推门", "shot"),
        shotFrom("shot-b", "货架对视", "shot"),
      ] }, lease }) as { operation: { operationId: string; shots?: unknown[] }; nextAction: string };
      expect(created.nextAction).toBe("preview");
      expect(created.operation.shots).toHaveLength(3);

      await handler({ capability: "preview", params: { operationId: "op-e" }, lease });
      const gate = await handler({ capability: "gate_request", params: { operationId: "op-e" }, lease }) as {
        shots?: { shots: Array<{ shotId: string }>; anchorChips?: unknown[] }; maximumCost: number; costScope: string; contractHash: string; nextAction: string;
      };
      expect(gate.nextAction).toBe("confirm");
      // 2 video shots on the card, anchor as a chip; plan-level cost = 3 × ¥6 = ¥18.
      expect(gate.shots?.shots.map((s) => s.shotId)).toEqual(["shot-a", "shot-b"]);
      expect(gate.shots?.anchorChips).toHaveLength(1);
      expect(gate.maximumCost).toBe(18);
      expect(gate.costScope).toBe("generation.multi-shot:op-e");
      // The sealed operation now carries per-shot sub-contracts (candidate.sealedContractHash set).
      const sealed = await operations.read("project-1", "op-e") as { shots?: Array<{ shotId: string; contract?: { contractHash: string }; candidate: { sealedContractHash?: string } }>; planHash?: string };
      expect(sealed.shots).toBeDefined();
      const videoShot = sealed.shots!.find((s) => s.shotId === "shot-a");
      expect(videoShot?.contract?.contractHash).toBeTruthy();
      expect(videoShot?.candidate.sealedContractHash).toBe(videoShot?.contract?.contractHash);
      // 多镜收据键在盖住整批的那个摘要上（没有授权信封时是封印包的 planHash），不是某一镜的合同哈希。
      expect(gate.contractHash).toMatch(/^[0-9a-f]{64}$/);
      expect(sealed.shots!.map((shot) => shot.contract?.contractHash)).not.toContain(gate.contractHash);
    });

    it("an excluded shot carries no sub-contract and drops off the card (试拍/分批)", async () => {
      const operations = createInMemoryGenerationOperationStore();
      const handler = createGenerationPlanningHandler(withFixedCatalog({ registry, operations, resolveModelPricing, now: () => "2026-08-23T00:00:00.000Z" }));
      await handler({ capability: "create", params: { operationId: "op-x", shots: [
        shotFrom("shot-a", "雨夜推门", "shot"),
        { ...shotFrom("shot-b", "货架对视", "shot"), included: false },
      ] }, lease });
      await handler({ capability: "preview", params: { operationId: "op-x" }, lease });
      const gate = await handler({ capability: "gate_request", params: { operationId: "op-x" }, lease }) as { shots?: { shots: Array<{ shotId: string }> }; maximumCost: number };
      expect(gate.shots?.shots.map((s) => s.shotId)).toEqual(["shot-a"]); // only the included shot
      expect(gate.maximumCost).toBe(6); // one included shot's price
      const sealed = await operations.read("project-1", "op-x") as { shots?: Array<{ shotId: string; contract?: unknown }> };
      expect(sealed.shots?.find((s) => s.shotId === "shot-b")?.contract).toBeUndefined();
    });

    it("scriptText uses the persisted task default when the planner omits model fields", async () => {
      const operations = createInMemoryGenerationOperationStore();
      const planStoryboard = vi.fn(() => ({
        shots: [{ shotId: "shot-default", role: "shot" as const, prompt: "按设置的默认模型生成" }],
      }));
      const defaultModelForTaskKind = vi.fn((taskKind: "text_to_video" | "image_to_video" | "text_to_image" | "image_edit") => ({
        moduleId: "generation.single-shot",
        providerId: "video-provider",
        modelId: "video-model",
        mode: taskKind === "image_to_video" ? "image-to-video" : "text-to-video",
      }));
      const handler = createGenerationPlanningHandler(withFixedCatalog({
        registry: videoRegistry,
        operations,
        planStoryboard,
        defaultModelForTaskKind,
        now: () => "2026-08-23T00:00:00.000Z",
      }));
      const created = await handler({ capability: "create", params: { operationId: "op-default", scriptText: "一个短镜头" }, lease }) as {
        operation: { shots: Array<{ candidate: { providerId: string; modelId: string; mode: string } }> };
      };
      expect(defaultModelForTaskKind).toHaveBeenCalledWith("text_to_video");
      expect(created.operation.shots[0]?.candidate).toMatchObject({ providerId: "video-provider", modelId: "video-model", mode: "text-to-video" });
    });

    // 同一类缺陷的另一扇门（2026-10-05）：剧本自动拟镜那条路的兜底 id 曾经同样是「锚和镜混排的位置」。
    it("scriptText 拟出的锚与镜头各自编号：锚 anchor-N，镜头 shot-N 只数镜头", async () => {
      const operations = createInMemoryGenerationOperationStore();
      const image = { moduleId: "generation.single-shot", providerId: "fixture-provider", modelId: "fixture-model", mode: "text-to-image" };
      const planStoryboard = vi.fn(() => ({ shots: [
        { role: "anchor" as const, prompt: "主角 定妆", ...image },
        { role: "shot" as const, prompt: "推门", ...image },
        { role: "shot" as const, prompt: "对视", ...image },
      ] }));
      const handler = createGenerationPlanningHandler(withFixedCatalog({ registry, operations, planStoryboard, now: () => "2026-10-05T00:00:00.000Z" }));
      const created = await handler({ capability: "create", params: { operationId: "op-script", scriptText: "两镜" }, lease }) as {
        operation: { shots: Array<{ shotId: string }> };
      };
      expect(created.operation.shots.map((shot) => shot.shotId)).toEqual(["anchor-1", "shot-1", "shot-2"]);
    });

    it("调用方自带的 id 不许跨号段：锚叫 shot-1 当场拒给模型", async () => {
      const handler = createGenerationPlanningHandler(withFixedCatalog({ registry, operations: createInMemoryGenerationOperationStore(), now: () => "2026-10-05T00:00:00.000Z" }));
      await expect(handler({ capability: "create", params: { shots: [shotFrom("shot-1", "主角 定妆", "anchor"), shotFrom("shot-2", "推门", "shot")] }, lease }))
        .rejects.toThrow(/shot-N ids are shot numbers/);
    });
  });

  // J05 — plan patch model-change 应返回 changeset（modelChanged+previousModel+nextModel），
  // 让调用方知道哪些字段被静默重置。今天返回 {operation, nextAction:"preview"} 无 changeset → 红灯。
  // ── 2026-09-30 付费卡① 第 9 条：一镜是图还是视频、用哪个模型，是同一个值；矛盾的镜头在建的那一刻就造不出来 ──
  // 用户那条路：「做一个封面，3:4」→ 画布上是视频节点、卡标题说视频，卡体却是图片模型，点下去才说「这一步没成」。
  // 测试表第 21 行：构造一个视频镜头配图片模型的草稿 → 宿主当场拒绝，并说清原因；不会出一张自相矛盾的卡。
  describe("第 9 条：矛盾的镜头造不出来（建镜头的每一条路都核同一道）", () => {
    const capabilities = { submitIdempotency: true, query: true, reconcile: true, cancel: true };
    const mixed = createModuleRegistry([{
      moduleId: "generation.single-shot", version: "1.0.0", inputKinds: ["text", "image"], outputKinds: ["image", "video"],
      modes: ["text_to_image", "text-to-image", "image_edit", "text_to_video", "image_to_video"],
      parameterSchema: {}, assetInputSchema: { references: { kind: "asset", max: 4 } },
      providers: [{ providerId: "fixture-provider", models: [
        { modelId: "image-model", modes: ["text_to_image", "image_edit"], parameterSchema: {}, capabilities },
        { modelId: "image-model-hyphen", modes: ["text-to-image"], parameterSchema: {}, capabilities },
        { modelId: "video-model", modes: ["text_to_video", "image_to_video"], parameterSchema: {}, capabilities },
      ] }],
    }]);
    const planning = () => {
      const operations = createInMemoryGenerationOperationStore();
      return { operations, handler: createGenerationPlanningHandler(withFixedCatalog({ registry: mixed, operations, now: () => "2026-10-01T00:00:00.000Z" })) };
    };
    const explicit = (shotId: string, modelId: string, mode: string) => ({
      candidateId: `cand-${shotId}`, revision: 1, moduleId: "generation.single-shot", providerId: "fixture-provider",
      modelId, mode, prompt: "封面，3:4", parameters: {}, references: [],
    });

    it("点名图片模型、不写种类：建的就是图片镜头（提示词里写「镜头」也不改它）", async () => {
      const { handler } = planning();
      const created = await handler({ capability: "create", params: { operationId: "op-cover", prompt: "做一个封面，3:4，要有镜头感", modelId: "image-model" }, lease }) as { operation: GenerationOperation };
      expect(created.operation.candidate).toMatchObject({ modelId: "image-model", mode: "text_to_image" });
    });

    it("单镜：写明要视频、点名的却是图片模型 → 当场拒绝，说清它能做什么；草稿没落盘", async () => {
      const { handler, operations } = planning();
      await expect(handler({ capability: "create", params: { operationId: "op-bad", prompt: "封面", taskKind: "text_to_video", modelId: "image-model" }, lease }))
        .rejects.toThrow(/image-model cannot do text_to_video\. It does: text_to_image, image_edit/);
      expect(await operations.read("project-1", "op-bad")).toBeNull();
    });

    it("单镜整只给候选（外部 MCP 宿主那条路）：视频模式配图片模型 → 同一道拒绝", async () => {
      const { handler, operations } = planning();
      await expect(handler({ capability: "create", params: { operationId: "op-bad-explicit", candidate: explicit("x", "image-model", "text_to_video") }, lease }))
        .rejects.toThrow(/image-model cannot do text_to_video/);
      expect(await operations.read("project-1", "op-bad-explicit")).toBeNull();
    });

    it("多镜：只要有一镜自相矛盾，整份草稿都不落盘（不会出一张有一页说不通的卡）", async () => {
      const { handler, operations } = planning();
      await expect(handler({ capability: "create", params: { operationId: "op-multi-bad", shots: [
        { shotId: "s1", prompt: "第一张", modelId: "image-model" },
        { shotId: "s2", prompt: "第二张", candidate: explicit("s2", "image-model", "text_to_video") },
      ] }, lease })).rejects.toThrow(/image-model cannot do text_to_video/);
      expect(await operations.read("project-1", "op-multi-bad")).toBeNull();
    });

    it("参考卡（anchor）只能是图片", async () => {
      const { handler } = planning();
      await expect(handler({ capability: "create", params: { operationId: "op-anchor", shots: [
        { shotId: "a1", role: "anchor", storyboard: { kind: "character" }, title: "阿雨", prompt: "阿雨的正脸", candidate: explicit("a1", "video-model", "text_to_video") },
        { shotId: "s1", prompt: "第一镜", modelId: "video-model" },
      ] }, lease })).rejects.toThrow(/must be an image/);
    });

    it("改草稿换成视频模型（没另写种类）：这一镜还是图片镜头，视频模型做不了 → 拒绝，草稿不动", async () => {
      const { handler, operations } = planning();
      await handler({ capability: "create", params: { operationId: "op-swap", prompt: "封面", modelId: "image-model" }, lease });
      await expect(handler({ capability: "plan", params: { operationId: "op-swap", patch: { modelId: "video-model" } }, lease }))
        .rejects.toThrow(/video-model cannot do text_to_image/);
      expect((await operations.read("project-1", "op-swap"))?.candidate).toMatchObject({ modelId: "image-model", mode: "text_to_image" });
    });

    it("改草稿换成另一个图片模型：模式按新模型目录里的拼法跟过去（同一种任务）", async () => {
      const { handler } = planning();
      await handler({ capability: "create", params: { operationId: "op-swap-ok", prompt: "封面", modelId: "image-model" }, lease });
      const patched = await handler({ capability: "plan", params: { operationId: "op-swap-ok", patch: { modelId: "image-model-hyphen" } }, lease }) as { operation: GenerationOperation };
      expect(patched.operation.candidate).toMatchObject({ modelId: "image-model-hyphen", mode: "text-to-image" });
    });
  });

  describe("J05 plan patch changeset on model switch", () => {
    it("returns changeset.modelChanged when the model changes", async () => {
      const operations = createInMemoryGenerationOperationStore();
      const registry2 = createModuleRegistry([{
        moduleId: "generation.single-shot",
        version: "1.0.0",
        inputKinds: ["text", "image"],
        outputKinds: ["image"],
        modes: ["text-to-image"],
        parameterSchema: { aspectRatio: { type: "enum", enum: ["1:1", "16:9"] } },
        assetInputSchema: { references: { kind: "image", max: 4 } },
        // 同一家供应商只有一条（目录按 vendorKey 归并，`moduleCatalogBootstrap.manifestFromCatalog`）。
        // 这里原来写成两条同 id 的供应商，model-b 落在第二条里——目录里根本查不到它；换模型时宿主现在会核一遍
        // 「这个模型在目录里真有这个模式」（付费卡① 第 9 条），这份自相矛盾的夹具就当场露馅了。
        providers: [
          {
            providerId: "fixture-provider",
            models: [
              { modelId: "model-a", modes: ["text-to-image"], parameterSchema: { seed: { type: "integer" } }, capabilities: { submitIdempotency: true, query: true, reconcile: true, cancel: true } },
              { modelId: "model-b", modes: ["text-to-image"], parameterSchema: {}, capabilities: { submitIdempotency: true, query: true, reconcile: true, cancel: true } },
            ],
          },
        ],
      }]);
      const handler = createGenerationPlanningHandler(withFixedCatalog({ registry: registry2, operations, now: () => "2026-09-03T00:00:00.000Z" }));
      // Create with model-a (may have variantId later)
      await handler({ capability: "create", params: { operationId: "op-j05", prompt: "test prompt", providerId: "fixture-provider", modelId: "model-a", mode: "text-to-image", moduleId: "generation.single-shot" }, lease });
      // Patch to model-b (different model → should emit changeset)
      const patched = await handler({ capability: "plan", params: { operationId: "op-j05", patch: { providerId: "fixture-provider", modelId: "model-b" } }, lease }) as {
        operation: object;
        nextAction: string;
        changeset?: { modelChanged: boolean; previousModel: string; nextModel: string };
      };
      expect(patched.nextAction).toBe("preview");
      // J05 red light: today this will be undefined; after fix it should be present
      expect(patched.changeset).toBeDefined();
      expect(patched.changeset?.modelChanged).toBe(true);
      expect(patched.changeset?.previousModel).toBe("fixture-provider/model-a");
      expect(patched.changeset?.nextModel).toBe("fixture-provider/model-b");
    });

    it("returns no changeset when only the prompt changes (no model switch)", async () => {
      const operations = createInMemoryGenerationOperationStore();
      const handler = createGenerationPlanningHandler(withFixedCatalog({ registry, operations, now: () => "2026-09-03T00:00:00.000Z" }));
      await handler({ capability: "create", params: { operationId: "op-j05-noop", prompt: "first", providerId: "fixture-provider", modelId: "fixture-model", mode: "text-to-image", moduleId: "generation.single-shot" }, lease });
      const patched = await handler({ capability: "plan", params: { operationId: "op-j05-noop", patch: { prompt: "changed prompt" } }, lease }) as {
        changeset?: unknown;
      };
      expect(patched.changeset).toBeUndefined();
    });
  });

  // J06 — coldstartEtaForGate 应产出区间（waitSeconds/waitSecondsHigh/etaBasis='coldstart'）
  // 而不是硬编码 40 秒或 180 秒点值。
  describe("J06 coldstartEtaForGate — ETA range instead of hardcoded 40/180s", () => {
    it("video kind returns waitSecondsHigh > waitSeconds, both > 0, etaBasis=coldstart", () => {
      const eta = coldstartEtaForGate(["video"], 1);
      expect(eta.etaBasis).toBe("coldstart");
      expect(eta.waitSeconds).toBeGreaterThan(0);
      expect(eta.waitSecondsHigh).toBeGreaterThan(eta.waitSeconds);
      // video must be honest: at least 3 minutes (180s); 40s was the fake value
      expect(eta.waitSeconds).toBeGreaterThan(40);
    });

    it("video kind scales linearly with shotCount", () => {
      const single = coldstartEtaForGate(["video"], 1);
      const four = coldstartEtaForGate(["video"], 4);
      expect(four.waitSeconds).toBe(single.waitSeconds * 4);
      expect(four.waitSecondsHigh).toBe(single.waitSecondsHigh * 4);
    });

    it("uses scheduler concurrency as rounds instead of summing every task", () => {
      const eta = coldstartEtaForGate(["video"], 8, 6);
      expect(eta.waitSeconds).toBe(480);
      expect(eta.waitSecondsHigh).toBe(1200);
      expect(eta.waitSeconds).toBeLessThan(240 * 8);
    });

    it("image kind is faster than video", () => {
      const videoEta = coldstartEtaForGate(["video"], 1);
      const imageEta = coldstartEtaForGate(["image"], 1);
      expect(imageEta.waitSeconds).toBeLessThan(videoEta.waitSeconds);
    });

    it("mixed kinds with video present picks video as primary", () => {
      const eta = coldstartEtaForGate(["image", "video"], 1);
      const videoEta = coldstartEtaForGate(["video"], 1);
      expect(eta.waitSeconds).toBe(videoEta.waitSeconds);
    });

    it("unknown kind falls back gracefully without throwing", () => {
      const eta = coldstartEtaForGate(["hologram"], 2);
      expect(eta.etaBasis).toBe("coldstart");
      expect(eta.waitSeconds).toBeGreaterThan(0);
      expect(eta.waitSecondsHigh).toBeGreaterThan(eta.waitSeconds);
    });
  });
});

// 2026-09-18 单一账本：Agent 改多镜草稿里的一镜走 Run 账本（shots[i].candidate），不碰顶层候选、不碰其它镜。
describe("plan patch addressed to one shot of a multi-shot draft", () => {
  function shotFrom(shotId: string, prompt: string, title?: string) {
    return { shotId, role: "shot" as const, ...(title ? { title } : {}), candidate: candidate({ candidateId: `cand-${shotId}`, prompt }) };
  }

  it("changes only that shot's candidate and reports the changeset against that shot", async () => {
    const operations = createInMemoryGenerationOperationStore();
    const handler = createGenerationPlanningHandler(withFixedCatalog({ registry, operations, now: () => "2026-09-18T00:00:00.000Z" }));
    await handler({ capability: "create", params: { operationId: "op-shot", shots: [shotFrom("shot-1", "一", "开场"), shotFrom("shot-2", "二", "转折"), shotFrom("shot-3", "三")] }, lease });
    const result = await handler({ capability: "plan", params: { operationId: "op-shot", shotId: "shot-2", patch: { prompt: "逆光侧脸" } }, lease }) as { operation: GenerationOperation; changeset?: unknown };
    expect(result.changeset).toBeUndefined();
    expect(result.operation.shots?.map((shot) => shot.candidate.prompt)).toEqual(["一", "逆光侧脸", "三"]);
    expect(result.operation.candidate.prompt).toBe("一");
    // 信封整只搬：模型拟的标题不许死在草稿店的 create 里（它曾是逐字段手写、没列 title）。
    expect(result.operation.shots?.map((shot) => shot.title ?? null)).toEqual(["开场", "转折", null]);
  });

  it("rejects an unknown shotId instead of silently patching the top-level candidate", async () => {
    const operations = createInMemoryGenerationOperationStore();
    const handler = createGenerationPlanningHandler(withFixedCatalog({ registry, operations, now: () => "2026-09-18T00:00:00.000Z" }));
    await handler({ capability: "create", params: { operationId: "op-shot", shots: [shotFrom("shot-1", "一"), shotFrom("shot-2", "二")] }, lease });
    await expect(handler({ capability: "plan", params: { operationId: "op-shot", shotId: "shot-9", patch: { prompt: "x" } }, lease })).rejects.toThrow(/shot-9/);
    const after = await operations.read("project-1", "op-shot");
    expect(after?.shots?.map((shot) => shot.candidate.prompt)).toEqual(["一", "二"]);
  });
});

it('a document-admitted draft saves its author body into that document\'s plan, keeping the draft id as the plan id', async () => {
  const operations=createInMemoryGenerationOperationStore()
  const saved:Array<{op:string;payload:Record<string,unknown>}>=[]
  const requestRenderer=async(op:string,payload:unknown)=>{saved.push({op,payload:payload as Record<string,unknown>});return {status:'saved',designId:(payload as {designId:string}).designId,open:onScreen}}
  let onScreen=false
  const handler=createGenerationPlanningHandler(withFixedCatalog({registry,operations,requestRenderer}))
  const authored={anchorIds:[]}
  const input={candidate:{candidateId:'execution-id',revision:1,moduleId:'generation.single-shot',providerId:'fixture-provider',modelId:'fixture-model',mode:'text-to-image',prompt:'Original',parameters:{},references:[]},storyboard:authored}
  for(const multi of [false,true]){
    saved.length=0
    const result=await handler({capability:'create',lease,origin:{host:'nomi',sourceDocument:{documentId:'doc',revision:1,contentHash:'hash'}},params:{operation:'create',...(multi ? {shots:[{...input,shotId:'execution-id'}]} : input)}}) as {operation:GenerationOperation}
    expect(saved).toHaveLength(1)
    expect(saved[0].op).toBe('storyboard.upsert-design')
    expect(saved[0].payload.designId).toBe(result.operation.operationId)
    expect(saved[0].payload.documentId).toBe('doc')
    const plan=saved[0].payload.plan as {shots:Array<{shotId:string;prompt:string}>}
    expect(plan.shots[0].shotId).toBe('execution-id')
    expect(plan.shots[0].prompt).toBe('Original')
    // The Run keeps no second copy of the author body — the document's plan is the only one.
    expect(result.operation).not.toHaveProperty('editorial')
    expect(result.operation.sourceDocumentId).toBe('doc')
    // 左边开没开着这一份，只照渲染层报的说：没开着就不许说开着。
    expect((result as { storyboardSaved?: unknown }).storyboardSaved).toMatchObject({ designId: result.operation.operationId, opened: false })
    expect(saved[0].payload).not.toHaveProperty('ask')
  }
  // 用户亲手点「拆分镜」：哪句话、点的那一刻文稿的版本，跟着方案一起交给渲染层。
  saved.length=0
  onScreen=true
  const fromButton=await handler({capability:'create',lease,origin:{host:'nomi',sourceDocument:{documentId:'doc',revision:1,contentHash:'hash'}},
    storyboardTarget:{projectId:'project-1',sourceDocumentId:'doc',sourceDocumentRevision:1,sourceDocumentContentHash:'hash',targetKind:'storyboard',requestId:'r',plans:[],openResult:true},
    params:{operation:'create',...input}}) as {storyboardSaved?:{opened:boolean}}
  expect(saved[0].payload.ask).toEqual({ turnId: 'r', askedAt: 1 })
  expect(fromButton.storyboardSaved?.opened).toBe(true)
  // 不是从文稿来的草稿没有方案列表可存，也就没有这条事实。
  const plain=await handler({capability:'create',lease,params:{operation:'create',...input}}) as Record<string,unknown>
  expect(plain).not.toHaveProperty('storyboardSaved')
})

it('refuses a document-admitted draft when the renderer that owns plans is unreachable', async () => {
  const operations=createInMemoryGenerationOperationStore()
  const handler=createGenerationPlanningHandler(withFixedCatalog({registry,operations}))
  await expect(handler({capability:'create',lease,origin:{host:'nomi',sourceDocument:{documentId:'doc',revision:1,contentHash:'hash'}},
    params:{operation:'create',candidate:{candidateId:'c',revision:1,moduleId:'generation.single-shot',providerId:'fixture-provider',modelId:'fixture-model',mode:'text-to-image',prompt:'Original',parameters:{},references:[]}}}))
    .rejects.toThrow('storyboard_renderer_required')
})

describe('canvas version ID resolution before pinAssetReference', () => {
  const imageHash = 'a'.repeat(64)
  const refRegistry = createModuleRegistry([{
    moduleId: 'generation.single-shot',
    version: '1.0.0',
    inputKinds: ['text', 'image'],
    outputKinds: ['image'],
    modes: ['text_to_image', 'image_edit'],
    parameterSchema: {},
    assetInputSchema: { references: { kind: 'image', max: 4 } },
    providers: [{
      providerId: 'fixture-provider',
      models: [{
        modelId: 'fixture-model',
        modes: ['text_to_image', 'image_edit'],
        parameterSchema: {},
        capabilities: { submitIdempotency: true, query: true, reconcile: true, cancel: true },
      }],
    }],
  }])
  const resolveAssetReferenceIdentity = (_projectId: string, assetId: string) =>
    assetId === 'asset-lib-1' ? { contentHash: imageHash, version: 1, kind: 'image' as const } : undefined

  it('pins the sent canvas image version before a same-id library match and never falls back after deletion', async () => {
    const operations = createInMemoryGenerationOperationStore()
    const subject = { targetId: 'second', revision: '41', canvasResult: { resultId: 'r2', versionNo: 2 } }
    const origin = { host: 'nomi', actorId: 'project-agent-host' }
    let available = true
    const requestRenderer = vi.fn(async (op: string, payload: unknown) => {
      expect(op).toBe('canvas.resolve-asset-ids')
      expect(payload).toEqual({ projectId: lease.projectId, ids: [], canvasSubjects: [subject] })
      return { resolved: available ? { second: 'asset-lib-1' } : {}, unhosted: [] }
    })
    const handler = createGenerationPlanningHandler(withFixedCatalog({
      registry: refRegistry, operations, requestRenderer,
      resolveAssetReferenceIdentity: (projectId, id) => id === 'r2'
        ? { contentHash: 'b'.repeat(64), version: 1, kind: 'image' as const }
        : resolveAssetReferenceIdentity(projectId, id),
    }))
    const draft = (assetId: string) => handler({
      capability: 'create', lease, origin, canvasSubjects: [subject],
      params: { shots: [{ prompt: 'brighten', taskKind: 'image_edit', modelId: 'fixture-model',
        providerId: 'fixture-provider', references: [{ assetId }] }] },
    }) as Promise<{ operation: GenerationOperation }>
    for (const key of ['r2', 'second', 'second:r2']) {
      const { operation } = await draft(key)
      expect(operation.shots?.[0]?.candidate.references).toEqual([
        { assetId: 'asset-lib-1', contentHash: imageHash, version: 1, kind: 'image' },
      ])
      expect(operation.state).toBe('draft')
    }
    await expect(draft('second:r3')).rejects.toThrow(/重新选择/)
    available = false
    await expect(draft('r2')).rejects.toThrow(/重新选择/)
    expect(requestRenderer).toHaveBeenCalledTimes(4)
  })

  it('rejects the current image of a different sent version even as a bare result id, without blocking another card', async () => {
    const subject = { targetId: 'second', revision: '41', canvasResult: { resultId: 'second-r2', versionNo: 2 } }
    const requestRenderer = vi.fn(async (_op: string, payload: unknown) => {
      const { ids, includeCanvasSourceIds } = payload as { ids: string[]; includeCanvasSourceIds?: boolean }
      const id = ids[0]!
      const owner = id === 'other-r1' ? 'other' : 'second'
      return { resolved: { [id]: 'asset-lib-1' }, unhosted: [],
        ...(includeCanvasSourceIds && id !== 'unknown-r1' ? { canvasSourceIds: { [id]: owner } } : {}) }
    })
    const handler = createGenerationPlanningHandler(withFixedCatalog({
      registry: refRegistry, operations: createInMemoryGenerationOperationStore(), requestRenderer, resolveAssetReferenceIdentity,
    }))
    const draft = (assetId: string) => handler({
      capability: 'create', lease, origin: { host: 'nomi', actorId: 'project-agent-host' }, canvasSubjects: [subject],
      params: { shots: [{ prompt: 'brighten', taskKind: 'image_edit', modelId: 'fixture-model',
        providerId: 'fixture-provider', references: [{ assetId }] }] },
    }) as Promise<{ operation: GenerationOperation }>
    await expect(draft('second:second-r3')).rejects.toThrow(/重新选择/)
    await expect(draft('second-r3')).rejects.toThrow(/重新选择/)
    await expect(draft('unknown-r1')).rejects.toThrow(/重新选择/)
    for (const id of ['other-r1', 'asset-lib-1']) {
      const { operation } = await draft(id)
      expect(operation.shots?.[0]?.candidate.references).toEqual([
        { assetId: 'asset-lib-1', contentHash: imageHash, version: 1, kind: 'image' },
      ])
    }
    expect(requestRenderer).toHaveBeenCalledTimes(3)
  })

  it('local gesture evidence - feeds the actual sent version through renderer lookup and planning', async () => {
    const session = createProjectSessionTestHarness()
    const previous = store.getState()
    const picture = (id: string, assetId: string, versionNo: number) => ({
      id, assetId, versionNo, createdAt: versionNo, type: 'image' as const,
      url: 'nomi-local://project-1/assets/' + assetId + '.png',
    })
    const other = picture('other-r1', 'asset-other', 1)
    const sent = picture('second-r2', 'asset-sent', 2)
    const main = picture('second-r3', 'asset-main', 3)
    const assets = [sent, main, other].map(({ assetId, url }) => ({
      id: assetId, name: assetId + '.png', userId: 'local', projectId: lease.projectId,
      createdAt: lease.issuedAt, updatedAt: lease.issuedAt, data: { mediaType: 'image', contentType: 'image/png', url },
    }))
    const first = { id: 'first', kind: 'image' as const, title: 'Same', position: { x: 0, y: 0 }, result: other, history: [other] }
    const put = (history: typeof first.history) => store.setState({
      nodes: [first, { ...first, id: 'second', result: main, history }], selectedNodeIds: ['first'],
    })
    const handler = createGenerationPlanningHandler(withFixedCatalog({
      registry: refRegistry, operations: createInMemoryGenerationOperationStore(),
      requestRenderer: async (op: string, payload: unknown) => {
        expect(op).toBe('canvas.resolve-asset-ids')
        return resolveCanvasAssetIdsOp(payload as Record<string, unknown>, { listProjectAssets: async () => assets })
      },
      resolveAssetReferenceIdentity: (_pid, id) => {
        const index = assets.findIndex(asset => asset.id === id)
        return index < 0 ? undefined : { contentHash: String(index + 1).repeat(64), kind: 'image' as const, version: 1 }
      },
    }))
    const draft = (assetId: string) => handler({
      capability: 'create', lease, origin: { host: 'nomi', actorId: 'project-agent-host' },
      canvasSubjects: [{ targetId: 'second', revision: '41', canvasResult: { resultId: sent.id, versionNo: sent.versionNo } }],
      params: { shots: [{ prompt: 'brighten', taskKind: 'image_edit', modelId: 'fixture-model',
        providerId: 'fixture-provider', references: [{ assetId }] }] },
    }) as Promise<{ operation: GenerationOperation }>
    try {
      await session.open(lease.projectId)
      put([main, sent])
      const pinned = (await draft('second')).operation
      expect(pinned.state).toBe('draft')
      expect(pinned.shots?.[0]?.candidate.references).toEqual([
        { assetId: sent.assetId, contentHash: '1'.repeat(64), version: 1, kind: 'image' },
      ])
      await expect(draft(main.id)).rejects.toThrow(/重新选择/)
      expect((await draft(other.id)).operation.shots?.[0]?.candidate.references[0]?.assetId).toBe(other.assetId)
      expect(store.getState().selectedNodeIds).toEqual(['first'])
      expect(store.getState().nodes[1]?.result).toEqual(main)
      put([main]) // The library still contains v2, the addressed card no longer does.
      await expect(draft(sent.id)).rejects.toThrow(/重新选择/)
    } finally {
      store.setState({ nodes: previous.nodes, selectedNodeIds: previous.selectedNodeIds })
      session.dispose()
    }
  })

  it('resolves canvas version IDs on create and skips IPC for library asset IDs', async () => {
    const operations = createInMemoryGenerationOperationStore()
    const requestRenderer = vi.fn(async (op: string, payload: unknown) => {
      expect(op).toBe('canvas.resolve-asset-ids')
      const ids = (payload as { ids: string[] }).ids
      return {
        resolved: Object.fromEntries(ids.filter((id) => id === 'asset-gen-v2-image-1-asset-lib-1').map((id) => [id, 'asset-lib-1'])),
        unhosted: ids.filter((id) => id === 'staging-shot-unhosted-1'),
      }
    })
    const handler = createGenerationPlanningHandler(withFixedCatalog({ registry: refRegistry, operations, requestRenderer, resolveAssetReferenceIdentity }))

    const direct = await handler({
      capability: 'create',
      lease,
      params: {
        shots: [{ prompt: 'with lib ref', taskKind: 'image_edit', modelId: 'fixture-model', providerId: 'fixture-provider', references: [{ assetId: 'asset-lib-1' }] }],
      },
    }) as { operation: GenerationOperation }
    expect(requestRenderer).not.toHaveBeenCalled()
    expect(direct.operation.shots?.[0]?.candidate.references).toEqual([{ assetId: 'asset-lib-1', contentHash: imageHash, version: 1, kind: 'image' }])

    const viaCanvas = await handler({
      capability: 'create',
      lease,
      params: {
        shots: [{ prompt: 'with canvas ref', taskKind: 'image_edit', modelId: 'fixture-model', providerId: 'fixture-provider', references: [{ assetId: 'asset-gen-v2-image-1-asset-lib-1' }] }],
      },
    }) as { operation: GenerationOperation }
    expect(requestRenderer).toHaveBeenCalledTimes(1)
    expect(viaCanvas.operation.shots?.[0]?.candidate.references).toEqual([{ assetId: 'asset-lib-1', contentHash: imageHash, version: 1, kind: 'image' }])

    await expect(handler({
      capability: 'create',
      lease,
      params: {
        shots: [{ prompt: 'with unhosted ref', taskKind: 'image_edit', modelId: 'fixture-model', providerId: 'fixture-provider', references: [{ assetId: 'staging-shot-unhosted-1' }] }],
      },
    })).rejects.toThrow(/版本\/结果 id/)

    await expect(handler({
      capability: 'create',
      lease,
      params: {
        shots: [{ prompt: 'with ghost ref', taskKind: 'image_edit', modelId: 'fixture-model', providerId: 'fixture-provider', references: [{ assetId: 'does-not-exist' }] }],
      },
    })).rejects.toThrow(/does-not-exist/)
  })

  it('resolves canvas version IDs on plan patch and fails closed when the renderer is unavailable', async () => {
    const operations = createInMemoryGenerationOperationStore()
    const requestRenderer = vi.fn(async (op: string, payload: unknown) => {
      if (op === 'canvas.resolve-asset-ids') {
        const ids = (payload as { ids: string[] }).ids
        return {
          resolved: Object.fromEntries(ids.filter((id) => id === 'video-trim-99').map((id) => [id, 'asset-lib-1'])),
          unhosted: [],
        }
      }
      return [{ operationId: 'op-patch', shotId: 'shot-1', nodeIds: [] }]
    })
    const handler = createGenerationPlanningHandler(withFixedCatalog({ registry: refRegistry, operations, requestRenderer, resolveAssetReferenceIdentity }))
    await handler({
      capability: 'create',
      lease,
      params: {
        operationId: 'op-patch',
        shots: [{ shotId: 'shot-1', prompt: 'one', taskKind: 'image_edit', modelId: 'fixture-model', providerId: 'fixture-provider', references: [] }],
      },
    })
    await handler({
      capability: 'plan',
      lease,
      params: {
        operationId: 'op-patch',
        shotId: 'shot-1',
        patch: { references: [{ assetId: 'video-trim-99' }] },
      },
    })
    const after = await operations.read('project-1', 'op-patch')
    expect(after?.shots?.[0]?.candidate.references).toEqual([{ assetId: 'asset-lib-1', contentHash: imageHash, version: 1, kind: 'image' }])

    const offlineHandler = createGenerationPlanningHandler(withFixedCatalog({
      registry: refRegistry,
      operations,
      requestRenderer: async () => { throw new Error('renderer offline') },
      resolveAssetReferenceIdentity,
    }))
    await expect(offlineHandler({
      capability: 'create',
      lease,
      params: {
        shots: [{ prompt: 'offline canvas ref', taskKind: 'image_edit', modelId: 'fixture-model', providerId: 'fixture-provider', references: [{ assetId: 'asset-gen-v2-image-1-asset-lib-1' }] }],
      },
    })).rejects.toThrow(/版本\/结果 id/)
  })
})
