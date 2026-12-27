// 起草时给一镜写了首帧提示词：画布草稿里真多一张图，人和产品照那一镜，出好了接回那一镜。
// 走助手起草 / 改稿的真入口（add_anchors / add_shots / update_shots → 规划处理器），看落进草稿里的是什么。
import { describe, expect, it } from "vitest";
import { createModuleRegistry } from "./moduleRegistry";
import { createGenerationPlanningHandler } from "./mcpGenerationTools";
import { createInMemoryGenerationOperationStore } from "./mcpGenerationOperationMemoryStore";
import { createPiGenerationTransportAdapterForTest } from "./generationPlanning.testkit";
import { withFixedCatalog } from "./generationFixedCatalog.testkit";
import { buildVideoModelCandidates } from "../shared/videoCapabilities";
import { verbToTransportCall } from "../agentLane/laneVerbTransport";
import { summarizeDraftedShotsForModel } from "../shared/agentLane/draftCanvasLanding";
import { PROJECT_LEASE_ALGORITHM, PROJECT_LEASE_AUDIENCE, PROJECT_LEASE_VERSION, type ProjectLeaseV2 } from "./projectLease";

const VIDEO = "doubao-seedance-2.0", IMAGE = "gpt-image-2";
const any = { type: "any" } as const;
const capabilities = { submitIdempotency: true, query: true, reconcile: true, cancel: true };
const registry = createModuleRegistry([{
  moduleId: "generation.single-shot", version: "1.0.0", inputKinds: ["text", "image", "video", "audio"], outputKinds: ["video", "image"],
  modes: ["text_to_video", "image_to_video", "text_to_image", "image_edit"],
  parameterSchema: { duration: { type: "number" }, size: any, resolution: any }, assetInputSchema: { references: { kind: "asset", max: 30 } },
  providers: [{ providerId: "apimart", models: [
    { modelId: VIDEO, modes: ["text_to_video", "image_to_video"], parameterSchema: { duration: { type: "number" }, size: any, resolution: any }, capabilities },
    { modelId: IMAGE, modes: ["text_to_image", "image_edit"], parameterSchema: { size: any, resolution: any }, capabilities },
  ] }],
}]);
const binding = { projectId: "project-1", immutableProjectUuid: "11111111-1111-4111-8111-111111111111", projectGeneration: 1 };
const lease = {
  version: PROJECT_LEASE_VERSION, keyId: "k", algorithm: PROJECT_LEASE_ALGORITHM, issuer: "nomi-main", nonce: "n", scopeHash: "s", mac: "m", ...binding,
  canonicalRootDigest: "r", manifestDigest: "mf", issuedAt: "2026-10-18T00:00:00.000Z", expiresAt: "2099-10-18T00:00:00.000Z",
  audience: PROJECT_LEASE_AUDIENCE, leasePrincipal: "mcp:codex", sessionId: "s1", connectionNonce: "c1", revocationEpoch: 0,
  scopeSet: ["generation:create", "generation:plan", "generation:preview", "generation:read", "generation:cancel"],
} as ProjectLeaseV2;

async function draft() {
  const operations = createInMemoryGenerationOperationStore();
  const handler = createGenerationPlanningHandler(withFixedCatalog({
    registry, operations, now: () => "2026-10-18T00:00:00.000Z",
    videoModelCandidates: buildVideoModelCandidates([{ provider: "apimart", modelKey: VIDEO, label: "Seedance 2.0" }]),
    defaultModelForTaskKind: (kind: string) => ({ moduleId: "generation.single-shot", providerId: "apimart", modelId: kind.includes("video") ? VIDEO : IMAGE, mode: kind }),
    resolveAssetReferenceIdentity: (_project: string, assetId: string) => ({ contentHash: assetId.padEnd(64, "0").slice(0, 64), version: 1, kind: assetId.startsWith("clip") ? "video" : "image" }),
  } as never));
  const adapter = createPiGenerationTransportAdapterForTest(binding, { planning: handler as never, leaseFor: () => lease });
  const models = [{ vendor: "apimart", modelId: VIDEO, modelAlias: null }, { vendor: "apimart", modelId: IMAGE, modelAlias: null }];
  const call = async (toolName: string, args: Record<string, unknown>) => {
    const reply = await adapter.tryExecute(verbToTransportCall({ toolCallId: "call", toolName, args }, models)!.call, new AbortController().signal);
    if (!reply?.ok) throw new Error(reply ? reply.message : "no reply");
    return reply.result;
  };
  const anchors = await call("add_anchors", { anchors: [{ title: "老叮", kind: "character", prompt: "圆脸老头" }] });
  const operationId = /"operationId":"([^"]+)"/.exec(JSON.stringify(anchors))![1]!;
  const shots = async () => (await operations.read(binding.projectId, operationId))!.shots!;
  return { call, operationId, shots };
}
const named = (rows: Awaited<ReturnType<Awaited<ReturnType<typeof draft>>["shots"]>>, id: string) => rows.find((row) => row.shotId === id)!;

const TWO = { media: "video", aspectRatio: "9:16", shots: [
  { title: "老叮登场", prompt: "老叮破开泡沫跳出来", durationSec: 5, anchorIds: ["anchor-1"], references: ["tube", "clip-1"], firstFramePrompt: "竖幅特写，老叮从泡沫里探出头" },
  { title: "挤出膏体", prompt: "手挤出一条膏体", durationSec: 5, references: ["tube"] },
] };

describe("一镜的静帧进画布草稿", () => {
  it("写了首帧提示词就多一张图：照那一镜的人和产品图，接回那一镜；没写的一张不多，镜号不动", async () => {
    const { call, operationId, shots } = await draft();
    const reply = await call("add_shots", { operationId, ...TWO });
    const rows = await shots();
    expect(rows.map((row) => row.shotId)).toEqual(["anchor-1", "shot-1", "shot-2", "shot-1-frame"]);
    const still = named(rows, "shot-1-frame");
    expect(still).toMatchObject({ role: "anchor", anchorKind: "frame", anchorIds: ["anchor-1"], candidate: { modelId: IMAGE, mode: "image_edit", prompt: "竖幅特写，老叮从泡沫里探出头" } });
    expect(still.candidate.references.map((reference) => reference.assetId)).toEqual(["tube"]);
    expect(Object.values(still.candidate.parameters)).toContain("9:16");
    expect(named(rows, "shot-1")).toMatchObject({ anchorIds: ["shot-1-frame", "anchor-1"] });
    expect(named(rows, "shot-1")).not.toHaveProperty("keyframe");
    expect(named(rows, "shot-2")).not.toHaveProperty("anchorIds");
    expect(summarizeDraftedShotsForModel(reply)).toMatch(/- Still .*shotId=shot-1-frame/);
  });

  it("改首帧提示词改的是那张图；原来没有的补一张；换了产品图，静帧跟着换", async () => {
    const { call, operationId, shots } = await draft();
    await call("add_shots", { operationId, ...TWO });
    await call("update_shots", { operationId, items: [
      { shotId: "shot-1", firstFramePrompt: "竖幅，老叮已经站上洗手台", references: ["tube-2"] },
      { shotId: "shot-2", firstFramePrompt: "竖幅俯拍，手捏着管子" },
    ] });
    const rows = await shots();
    expect(rows.map((row) => row.shotId)).toEqual(["anchor-1", "shot-1", "shot-2", "shot-1-frame", "shot-2-frame"]);
    expect(named(rows, "shot-1-frame").candidate).toMatchObject({ prompt: "竖幅，老叮已经站上洗手台", references: [{ assetId: "tube-2" }] });
    expect(named(rows, "shot-1")).toMatchObject({ anchorIds: ["shot-1-frame", "anchor-1"], candidate: { prompt: "老叮破开泡沫跳出来", references: [{ assetId: "tube-2" }] } });
    expect(named(rows, "shot-2")).toMatchObject({ anchorIds: ["shot-2-frame"] });
    expect(named(rows, "shot-2-frame")).toMatchObject({ role: "anchor", anchorKind: "frame", candidate: { prompt: "竖幅俯拍，手捏着管子", references: [{ assetId: "tube" }] } });
  });
});
