import { issueGenerationPlanningForTest } from "./generationPlanningIssue";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";

import { handleCapabilityApply } from "../../src/workbench/capability/capabilityApplyHandler";
import { createProjectSessionTestHarness } from "../../src/workbench/project/projectSessionTestHarness";
import { useWorkbenchStore } from "../../src/workbench/workbenchStore";
import { createMcpProtocol, type McpTransport } from "./mcpProtocol";
import { dispatch } from "./dispatcher";
import type { McpConnectionContext } from "./mcpConnectionContext";
import { createGenerationPlanningHandler, type GenerationOperation } from "./mcpGenerationTools";
import type { ScriptBatch } from "./mcpGenerationMultiShot";
import { operationOutcome } from "./mcpOperationResult";
import { MAX_SHOTS, planStoryboardFromScript } from "./mcpStoryboardPlanner";
import { createModuleRegistry } from "./moduleRegistry";
import { createCatalogModuleRegistry } from "./moduleCatalogBootstrap";
import { createProjectLeaseAuthority } from "./projectLease";
import { createProjectLeaseStore } from "./projectLeaseStore";
import { createProjectSessionAuthority } from "./projectSessionAuthority";
import { createProductionGenerationOperationStore } from "../productionRun/productionGenerationOperationStore";
import { createProductionRunRepository } from "../productionRun/productionRunRepository";
import { createProductionRunService } from "../productionRun/productionRunService";
import { APIMART_VIDEO_MODELS } from "../catalog/apimartVideos";
import { applyBuiltinSeeds } from "../catalog/seedBuiltins";
import { buildVideoModelCandidates, recommendVideoGeneration, videoArchetypeIdFromMeta } from "../shared/videoCapabilities";
import { withFixedCatalog } from "./generationFixedCatalog.testkit";

const videoModelCandidates = buildVideoModelCandidates([
  { provider: "apimart", modelKey: "doubao-seedance-2.0", label: "Seedance 2.0" },
  { provider: "apimart", modelKey: "doubao-seedance-2.0-fast", label: "Seedance 2.0 Fast" },
  { provider: "apimart", modelKey: "doubao-seedance-2.0-mini", label: "Seedance 2.0 Mini" },
]);

const seededCatalog = applyBuiltinSeeds({ version: 4, vendors: [], models: [], mappings: [], apiKeysByVendor: {} }, "2026-08-23T00:00:00.000Z").state;
const realCatalogModelKeys = new Set(APIMART_VIDEO_MODELS
  .filter((model) => ["doubao-seedance-2.0", "veo3.1-fast", "MiniMax-Hailuo-2.3"].includes(model.modelKey))
  .map((model) => model.modelKey));
const realCatalogModels = seededCatalog.models.filter((model) => model.vendorKey === "apimart" && model.kind === "video" && realCatalogModelKeys.has(model.modelKey));
const realCatalogVideoModelCandidates = buildVideoModelCandidates(realCatalogModels.map((model) => ({
  provider: model.vendorKey,
  modelKey: model.modelKey,
  label: model.labelZh,
  archetypeId: videoArchetypeIdFromMeta(model.meta),
})));

const roots: string[] = [];
const connection: McpConnectionContext = Object.freeze({
  authenticatedClient: "codex",
  principal: "mcp:codex",
  sessionId: "mcp-session:test",
  connectionNonce: "connection-test",
});
const projectIdentity = Object.freeze({
  projectId: "project-1",
  immutableProjectUuid: "project-uuid",
  projectGeneration: 1,
  canonicalRootDigest: "root",
});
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
    models: [{ modelId: "fixture-model", modes: ["text-to-image", "image-to-image"], parameterSchema: { seed: { type: "integer" } }, capabilities: { submitIdempotency: true, query: true, reconcile: true, cancel: true } }],
  }],
}]);

const degradedRegistry = createModuleRegistry([{
  moduleId: "generation.single-shot",
  version: "1.0.0",
  inputKinds: ["text"],
  outputKinds: ["image"],
  modes: ["text-to-image"],
  parameterSchema: { aspectRatio: { type: "enum", enum: ["1:1", "16:9"] } },
  assetInputSchema: {},
  providers: [{
    providerId: "apimart",
    models: [{ modelId: "gpt-image-2", modes: ["text-to-image"], parameterSchema: {}, capabilities: { submitIdempotency: false, query: true, reconcile: true, cancel: false } }],
  }],
}]);

const editableRegistry = createModuleRegistry([{
  moduleId: "generation.single-shot",
  version: "1.0.0",
  inputKinds: ["image", "video"],
  outputKinds: ["image", "video"],
  modes: ["text-to-image", "image-to-image", "text-to-video", "image-to-video"],
  parameterSchema: { aspectRatio: { type: "enum", enum: ["1:1", "16:9"] }, duration: { type: "number" }, seed: { type: "integer" } },
  assetInputSchema: { references: { kind: "asset", max: 4 } },
  providers: [
    { providerId: "provider-image", models: [{ modelId: "model-image-a", modes: ["text-to-image", "image-to-image"], parameterSchema: {}, capabilities: { submitIdempotency: true, query: true, reconcile: true, cancel: true } }] },
    { providerId: "provider-video", models: [{ modelId: "model-video-b", modes: ["text-to-video", "image-to-video"], parameterSchema: {}, capabilities: { submitIdempotency: true, query: true, reconcile: true, cancel: true } }] },
  ],
}]);

const videoEditableRegistry = createModuleRegistry([{
  moduleId: "generation.single-shot",
  version: "1.0.0",
  inputKinds: ["text", "image", "video"],
  outputKinds: ["video"],
  modes: ["text-to-video", "image-to-video", "firstlast"],
  parameterSchema: { duration: { type: "number" }, seed: { type: "integer" } },
  assetInputSchema: { references: { kind: "asset", max: 9 } },
  providers: [{
    providerId: "video-provider",
    models: [{
      modelId: "video-model",
      modes: ["text-to-video", "image-to-video", "firstlast"],
      parameterSchema: { duration: { type: "number" }, seed: { type: "integer" } },
      capabilities: { submitIdempotency: true, query: true, reconcile: true, cancel: true },
    }],
  }],
}]);

const realCatalogVideoRegistry = createCatalogModuleRegistry(seededCatalog, {
  readinessByProvider: {
    apimart: {
      providerReady: true,
      capabilities: { submitIdempotency: true, query: true, reconcile: true, cancel: true },
    },
  },
});

function makeAuthority(root: string) {
  return createProjectLeaseAuthority({
    macKey: "mcp-journey-authority",
    keyId: "mcp-journey-v1",
    store: createProjectLeaseStore({ filePath: path.join(root, "leases.json"), macKey: "mcp-journey-store", keyId: "mcp-journey-store-v1", now: () => "2026-08-23T00:00:00.000Z" }),
    verifyProjectIdentity: async (projectId) => {
      if (projectId !== projectIdentity.projectId) throw new Error("project identity unavailable");
      return projectIdentity;
    },
    now: () => "2026-08-23T00:00:00.000Z",
    randomId: (() => { let n = 0; return () => `lease-${++n}` })(),
  });
}

async function makeLease(
  authority: ReturnType<typeof makeAuthority>,
  scopeSet: string[],
) {
  const selection = authority.issueSelectionHandle({
    ...projectIdentity,
    manifestDigest: "manifest",
    scopeSet,
  }, connection);
  return authority.issueLease(selection.token, connection);
}

function makeProjectSession(
  leaseAuthority: ReturnType<typeof makeAuthority>,
) {
  return {
    authority: createProjectSessionAuthority({
      leaseAuthority,
      resolveProjectSelection: async () => ({ ...projectIdentity, manifestDigest: "manifest" }),
    }),
    connection,
  };
}

function makeCandidate() {
  return {
    candidateId: "candidate-journey",
    revision: 1,
    moduleId: "generation.single-shot",
    providerId: "fixture-provider",
    modelId: "fixture-model",
    mode: "text-to-image",
    prompt: "A quiet paper boat on a lake",
    parameters: { aspectRatio: "1:1", seed: 4 },
    references: [],
  };
}

function makeEditableCandidate() {
  return {
    candidateId: "candidate-editable",
    revision: 1,
    moduleId: "generation.single-shot",
    providerId: "provider-image",
    modelId: "model-image-a",
    mode: "text-to-image",
    prompt: "A quiet paper boat on a lake",
    parameters: { aspectRatio: "1:1", seed: 4 },
    references: [{ assetId: "asset-a", contentHash: "hash-a", version: 1 }],
  };
}

function previewOutcome(frame: Record<string, unknown>) {
  const result = frame.result as { structuredContent?: { nomiOutcome?: Record<string, unknown> } };
  expect(result.structuredContent?.nomiOutcome).toMatchObject({ kind: "generation", nextActions: ["request_gate"] });
  return result.structuredContent!.nomiOutcome!;
}

class McpJourneyHarness {
  readonly invoke = vi.fn<(method: string, params: Record<string, unknown>) => Promise<unknown>>();
  private readonly protocol: ReturnType<typeof createMcpProtocol>;
  private readonly queue: Array<Record<string, unknown>> = [];
  private readonly waiters: Array<(message: Record<string, unknown>) => void> = [];

  constructor(invoke: (method: string, params: Record<string, unknown>) => Promise<unknown>) {
    this.invoke.mockImplementation(invoke);
    const transport: McpTransport = {
      send: (message) => {
        const frame = message as Record<string, unknown>;
        const waiter = this.waiters.shift();
        if (waiter) waiter(frame);
        else this.queue.push(frame);
      },
      invoke: this.invoke,
      isAppOpen: () => false,
    };
    this.protocol = createMcpProtocol(transport);
  }

  async lastPreviewHash() {
    expect(this.invoke.mock.calls.at(-1)?.[0]).toBe("nomi_preview_execution");
    const preview = await this.invoke.mock.results.at(-1)?.value as { contract: { contractHash: string } };
    expect(preview.contract.contractHash).toMatch(/^[a-f0-9]{64}$/);
    return preview.contract.contractHash;
  }

  private next(): Promise<Record<string, unknown>> {
    const queued = this.queue.shift();
    if (queued) return Promise.resolve(queued);
    return new Promise((resolve) => this.waiters.push(resolve));
  }

  async call(id: number, method: string, params?: Record<string, unknown>): Promise<Record<string, unknown>> {
    this.protocol.handleIncoming({ jsonrpc: "2.0", id, method, params });
    const response = await this.next();
    expect(response.id).toBe(id);
    return response;
  }
}

afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

async function scriptPlanning() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "nomi-mcp-script-"));
  roots.push(root);
  const repository = createProductionRunRepository({ projectDirResolver: () => root });
  const service = createProductionRunService({ repository, projectRootResolver: () => root });
  const operations = createProductionGenerationOperationStore(service);
  const authority = makeAuthority(root);
  const lease = await makeLease(authority, ["generation:create"]);
  const defaults = {
    registry: videoEditableRegistry, operations, planStoryboard: planStoryboardFromScript,
    defaultModelForTaskKind: () => ({
      moduleId: "generation.single-shot", providerId: "video-provider", modelId: "video-model", mode: "text-to-video",
    }),
  };
  return { service, operations, authority, lease, defaults };
}

describe("MCP semantic generation planning journey", () => {
  it("advertises the optional script cursor and never routes a continuation as an edit", async () => {
    const harness = new McpJourneyHarness(async () => { throw new Error("invalid request reached dispatch"); });
    await harness.call(1, "initialize", { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "Codex", version: "1" } });
    const listed = await harness.call(2, "tools/list", {});
    const { tools } = listed.result as { tools: { name: string; inputSchema: { required: string[] } }[] };
    const plan = tools.find(tool => tool.name === "nomi_operation_plan")!;
    expect(plan.inputSchema).toMatchObject({ properties: {
      startSegment: { type: "integer", description: expect.stringMatching(/scriptBatch\.nextStartSegment/) },
      targetDurationSeconds: { type: "number" },
    } });
    expect(plan.inputSchema.required).not.toContain("startSegment");
    const invalid = await harness.call(3, "tools/call", {
      name: plan.name, arguments: { leaseHandle: "lease", operationId: "op", scriptText: "甲。乙。", startSegment: 2 },
    });
    expect(invalid.result).toMatchObject({ isError: true });
    expect(harness.invoke).not.toHaveBeenCalled();
  });

  it.each([
    { field: "scriptText", line: "分镜 #", count: MAX_SHOTS, target: undefined },
    { field: "scriptText", line: "镜头 #", count: MAX_SHOTS + 1, target: undefined },
    { field: "scriptText", line: "Scene # shows a sunrise", count: 49, target: undefined },
    { field: "scriptText", line: "第#分镜。", count: 50, target: undefined },
    { field: "scriptText", line: "Scene #", count: 100, target: 1_003 },
    { field: "prompt", line: "分镜 #", count: MAX_SHOTS + 1, target: 251 },
  ])("plans every $field segment once through tools/call ($count segments, $line)", async ({ field, line, count, target }) => {
    const { service, operations, authority, lease, defaults } = await scriptPlanning();
    const handler = createGenerationPlanningHandler(withFixedCatalog(defaults));
    const leaseHandle = lease.token;
    const harness = new McpJourneyHarness((method, params) => dispatch(method, params, {
      runTask: async () => { throw new Error("planning cannot submit a job"); },
      makeGateway: () => { throw new Error("planning cannot call providers"); },
      admitCanvasNodes: null,
      productionRuns: service, origin: { host: "codex" },
      projectSession: makeProjectSession(authority), generationPlanning: issueGenerationPlanningForTest(handler),
    }));
    await harness.call(1, "initialize", { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "Codex", version: "1" } });
    const segments = Array.from({ length: count }, (_, i) => line.replace("#", String(i + 1)));
    const prompts: string[] = [];
    let startSegment: number | undefined;
    let duration = 0;
    for (let offset = 0; offset < count; offset += MAX_SHOTS) {
      const frame = await harness.call(offset + 2, "tools/call", {
        name: "nomi_operation_plan",
        arguments: {
          leaseHandle, [field]: segments.join(line.endsWith("。") ? "" : "\n"),
          ...(target ? { targetDurationSeconds: target } : {}),
          ...(startSegment ? { startSegment } : {}),
        },
      });
      const result = frame.result as {
        isError?: boolean; content: { text: string }[];
        structuredContent: { nomiOutcome: { operationId: string; scriptBatch: { nextStartSegment: number | null } } };
      };
      expect(result.isError, result.content[0].text).not.toBe(true);
      const { operationId, scriptBatch } = result.structuredContent.nomiOutcome;
      const shots = (await operations.read(projectIdentity.projectId, operationId))!.shots!;
      const endSegment = Math.min(offset + MAX_SHOTS, count);
      expect(shots).toHaveLength(endSegment - offset);
      const hasMore = endSegment < count;
      expect(result.structuredContent.nomiOutcome).toMatchObject({ nextActions: [hasMore ? "nomi_operation_plan" : "preview"] });
      expect(scriptBatch).toMatchObject({
        startSegment: prompts.length + 1, endSegment, totalSegments: count, hasMore,
        nextStartSegment: hasMore ? endSegment + 1 : null,
      });
      if (hasMore) expect(result.content[0].text).toContain(`startSegment=${endSegment + 1}`);
      else expect(result.content[0].text).not.toContain("startSegment=");
      startSegment = scriptBatch.nextStartSegment ?? undefined;
      for (const { shotId, candidate } of shots) {
        expect(shotId).toBe(`shot-${prompts.length + 1}`);
        prompts.push(candidate.prompt);
        duration += Number(candidate.parameters.duration ?? 0);
      }
    }
    expect(prompts).toEqual(segments);
    expect(duration).toBe(target ?? 0);
  });

  it("promotes a wrapped duration to a 300-second storyboard", async () => {
    const { lease, defaults } = await scriptPlanning();
    const handler = createGenerationPlanningHandler(withFixedCatalog(defaults));
    const result = await handler({
      capability: "create", lease: lease.lease, params: { taskKind: "text_to_video", prompt: "Make a 5\nminute video" },
    }) as { operation: GenerationOperation; scriptBatch: ScriptBatch };
    expect(result.scriptBatch).toMatchObject({ durationSeconds: 300, hasMore: false });
    expect(result.operation.shots?.reduce((sum, shot) => sum + Number(shot.candidate.parameters.duration), 0)).toBe(300);
  });

  it("covers 390s across 49 MiniMax-Hailuo-2.3 shots with receipts matching each saved batch", async () => {
    const { lease, operations } = await scriptPlanning();
    const handler = createGenerationPlanningHandler(withFixedCatalog({
      registry: realCatalogVideoRegistry, videoModelCandidates: realCatalogVideoModelCandidates,
      operations, planStoryboard: planStoryboardFromScript,
    }));
    const scriptText = Array.from({ length: 49 }, (_, i) => `Scene ${i + 1}`).join("\n");
    const clips: number[] = [];
    const receipts: number[] = [];
    const saved: number[] = [];
    for (const startSegment of [1, 49]) {
      const { operation, scriptBatch } = await handler({
        capability: "create", lease: lease.lease,
        params: { scriptText, startSegment, targetDurationSeconds: 390, providerId: "apimart", modelId: "MiniMax-Hailuo-2.3" },
      }) as { operation: GenerationOperation; scriptBatch: ScriptBatch };
      expect(scriptBatch.nextStartSegment).toBe(startSegment === 1 ? 49 : null);
      const shots = (await operations.read(projectIdentity.projectId, operation.operationId))!.shots!;
      const seconds = shots.map(shot => Number(shot.candidate.parameters.duration));
      clips.push(...seconds);
      receipts.push(scriptBatch.durationSeconds!);
      saved.push(seconds.reduce((sum, n) => sum + n, 0));
    }
    expect(receipts).toEqual(saved);
    expect(clips).toHaveLength(49);
    expect(clips.filter(n => n === 10)).toHaveLength(24);
    expect(clips.filter(n => n === 6)).toHaveLength(25);
    expect(saved[0] + saved[1]).toBe(390);
  });

  it("uses the saved model and its resolution limit before choosing how many shots to plan", async () => {
    const { lease, operations } = await scriptPlanning();
    const handler = createGenerationPlanningHandler(withFixedCatalog({
      registry: realCatalogVideoRegistry, videoModelCandidates: realCatalogVideoModelCandidates,
      operations, planStoryboard: planStoryboardFromScript,
      defaultModelForTaskKind: () => ({
        moduleId: "generation.single-shot", providerId: "apimart", modelId: "MiniMax-Hailuo-2.3", mode: "text_to_video",
      }),
    }));
    const result = await handler({
      capability: "create", lease: lease.lease,
      params: { scriptText: "Sunrise", targetDurationSeconds: 30, parameters: { resolution: "1080p" } },
    }) as { operation: GenerationOperation; scriptBatch: ScriptBatch };
    expect(result.operation.shots?.map(shot => shot.candidate.parameters.duration)).toEqual([6, 6, 6, 6, 6]);
    expect(result.scriptBatch.durationSeconds).toBe(30);
  });

  it("checks coverage after normalization and receipts count only admitted, included shots", async () => {
    const { lease, operations } = await scriptPlanning();
    const handler = createGenerationPlanningHandler(withFixedCatalog({
      registry: realCatalogVideoRegistry, videoModelCandidates: realCatalogVideoModelCandidates, operations,
      planStoryboard: ({ targetDurationSeconds }) => ({
        shots: [{ prompt: "Opening", durationSeconds: targetDurationSeconds }, { prompt: "Unused", durationSeconds: 10, included: false }],
        scriptBatch: { startSegment: 1, endSegment: 1, totalSegments: 1, durationSeconds: targetDurationSeconds, hasMore: false, nextStartSegment: null },
      }),
    }));
    const plan = (targetDurationSeconds: number) => handler({
      capability: "create", lease: lease.lease,
      params: { scriptText: "Sunrise", targetDurationSeconds, providerId: "apimart", modelId: "MiniMax-Hailuo-2.3" },
    });
    await expect(plan(9)).resolves.toMatchObject({ scriptBatch: { durationSeconds: 10 } });
    await expect(plan(7)).rejects.toThrow(/未覆盖目标时长/);
  });

  it.each([
    { count: 100, starts: [1, 49, 97], target: undefined },
    { count: 49, starts: [1, 49], target: 390 },
  ])("previews the renderer's complete $count-segment document plan after continuation", async ({ count, starts, target }) => {
    const { lease, defaults } = await scriptPlanning();
    const session = createProjectSessionTestHarness();
    const store = useWorkbenchStore.getState();
    onTestFinished(() => { useWorkbenchStore.setState(store); session.dispose(); });
    await session.open(projectIdentity.projectId);
    store.hydrateWorkbenchDocuments([{ id: "doc", version: 1, title: "Doc", updatedAt: 1, contentJson: { type: "doc", content: [] } }], "doc");
    store.hydrateStoryboardDesigns({});
    const handler = createGenerationPlanningHandler(withFixedCatalog({
      ...defaults,
      ...(target ? { registry: realCatalogVideoRegistry, videoModelCandidates: realCatalogVideoModelCandidates } : {}),
      requestRenderer: handleCapabilityApply,
    }));
    const segments = Array.from({ length: count }, (_, i) => `Scene ${i + 1}`);
    const ids = new Set<string>();
    for (const [i, startSegment] of starts.entries()) {
      const result = await handler({
        capability: "create", lease: lease.lease, params: {
          scriptText: segments.join("\n"), startSegment,
          ...(target ? { targetDurationSeconds: target, providerId: "apimart", modelId: "MiniMax-Hailuo-2.3" } : {}),
        },
        origin: { host: "codex", sourceDocument: { documentId: "doc", revision: 1, contentHash: "hash" } },
        storyboardTarget: { projectId: projectIdentity.projectId, requestId: "request", targetKind: "storyboard",
          sourceDocumentId: "doc", sourceDocumentRevision: 1, sourceDocumentContentHash: "hash", plans: [] },
      }) as { operation: GenerationOperation; scriptBatch: ScriptBatch; nextAction: string };
      ids.add(result.operation.operationId);
      const next = starts[i + 1] ?? null;
      expect(result.nextAction).toBe(next ? "nomi_operation_plan" : "preview");
      expect(result.scriptBatch).toMatchObject({ startSegment, hasMore: !!next, nextStartSegment: next });
      expect(result.operation.shots?.map(shot => shot.candidate.prompt)).toEqual(segments.slice(0, next ? next - 1 : count));
      if (target) {
        expect(result.scriptBatch.durationSeconds).toBe(i === 0 ? 384 : 6);
        const receipt = operationOutcome("nomi_operation_plan", {}, result, "en");
        expect.soft(receipt.outcome).toMatchObject({ mode: "text_to_video", variant: "standard" });
      }
    }
    expect(ids.size).toBe(1);
    const [operationId] = ids;
    const designs = useWorkbenchStore.getState().storyboardDesignsByDocumentId.doc;
    expect(designs).toHaveLength(1);
    expect(designs[0].plan.shots).toHaveLength(count);
    const preview = () => handler({ capability: "preview", lease: lease.lease, params: { operationId } }) as
      Promise<{ operation: GenerationOperation; nextAction: string; durationSeconds?: number }>;
    const result = await preview();
    expect(result.nextAction).toBe("present");
    const shots = result.operation.shots!;
    const receipt = operationOutcome("nomi_operation_preview", { operationId }, result, "en");
    if (target) {
      expect(shots.reduce((sum, shot) => sum + Number(shot.candidate.parameters.duration), 0)).toBe(390);
      expect(result.durationSeconds).toBe(390);
      expect(receipt.text).toContain("390s");
      expect(receipt.outcome).toMatchObject({ mode: "text_to_video", variant: "standard" });
    }
    expect(receipt.outcome).toMatchObject({
      operation: { shots: expect.arrayContaining([expect.objectContaining({ shotId: target ? "shot-49" : "shot-100" })]) },
    });
    expect(shots.map(shot => shot.shotId)).toEqual(segments.map((_, i) => `shot-${i + 1}`));
    expect(shots.map(shot => shot.candidate.prompt)).toEqual(segments);

    const plan = designs[0].plan;
    store.setStoryboardPlan({ ...plan, shots: plan.shots.slice(1) }, "doc", operationId);
    const edited = (await preview()).operation;
    expect(edited.shots?.[0].shotId).toBe("shot-2");
    expect(edited.candidate.prompt).toBe("Scene 2");
    expect(edited.shots).toHaveLength(count - 1);
    store.deleteStoryboardDesign(operationId, "doc");
    await expect(preview()).rejects.toThrow("storyboard_design_missing");
  });

  it.each([
    "开场镜头，联系手机 13812345678，邮箱 creator@example.com，参考图 https://example.com/ref.png?key=abc123def456，气氛关键词 token: 夜景，慢推。",
    "Opening shot, phone 13812345678, email creator@example.com, reference https://example.com/ref.png?key=abc123def456, mood token: night, slow push.",
  ])("tools/call create → read → edit → preview → cancel preserves the prompt (%s)", async (prompt) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "nomi-mcp-generation-journey-"));
    roots.push(root);
    const repository = createProductionRunRepository({ projectDirResolver: () => root, now: () => "2026-08-23T00:00:00.000Z" });
    const service = createProductionRunService({ repository, projectRootResolver: () => root, sleep: async () => {} });
    const operations = createProductionGenerationOperationStore(service);
    const handler = createGenerationPlanningHandler(withFixedCatalog({ registry, operations, now: () => "2026-08-23T00:00:00.000Z" }));
    const authority = makeAuthority(root);
    const lease = (await makeLease(authority, ["context:read", "generation:create", "generation:plan", "generation:preview", "generation:read", "generation:control"])).token;
    const runTask = vi.fn(async () => { throw new Error("semantic planning must not call runTask"); });
    const context = {
      runTask,
      makeGateway: () => { throw new Error("semantic planning must not create a gateway"); },
      admitCanvasNodes: null,
      productionRuns: service,
      origin: { host: "codex" as const },
      projectSession: makeProjectSession(authority),
      generationPlanning: issueGenerationPlanningForTest(handler),
    };
    const harness = new McpJourneyHarness((method, params) => dispatch(method, params, context));

    await harness.call(1, "initialize", { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "Codex", version: "1" } });
    const created = await harness.call(2, "tools/call", { name: "nomi_operation_plan", arguments: { leaseHandle: lease, candidate: { ...makeCandidate(), prompt } } });
    expect(created.result).toBeTruthy();
    const operationId = [...(await repository.list("project-1"))][0]?.runId;
    expect(operationId).toMatch(/^op-/);

    const read = await harness.call(20, "tools/call", { name: "nomi_read", arguments: { target: "operation", leaseHandle: lease, operationId } });
    const candidate = (read.result as { structuredContent: { nomiOutcome: { operation: { candidate: ReturnType<typeof makeCandidate> } } } }).structuredContent.nomiOutcome.operation.candidate;
    expect(candidate.prompt).toBe(prompt);
    const edited = candidate.prompt.replace(/开场镜头|Opening shot/, "Final shot");
    await harness.call(3, "tools/call", { name: "nomi_operation_plan", arguments: { leaseHandle: lease, operationId, patch: { prompt: edited, mode: "image-to-image", references: [{ assetId: "asset-1", contentHash: "hash-1", version: 1 }], parameters: { aspectRatio: "16:9", seed: 9 } } } });
    const preview = await harness.call(4, "tools/call", { name: "nomi_operation_preview", arguments: { leaseHandle: lease, operationId } });
    expect(preview.result).toBeTruthy();
    expect(repository.read("project-1", operationId!)!.generationPlan).toMatchObject({ state: "draft", candidate: { revision: 2, mode: "image-to-image", prompt: edited } });
    expect(runTask).not.toHaveBeenCalled();
    // 面收敛：nomi_operation_preview 工具在 catalog 层路由到原内部 method 字面量 nomi_preview_execution（handler 不变）。
    expect(harness.invoke).toHaveBeenCalledWith("nomi_preview_execution", expect.objectContaining({ operationId }), expect.anything());

    const address = { leaseHandle: lease, operationId };
    const rejected = await harness.call(5, "tools/call", { name: "nomi_operation_control", arguments: { ...address, action: "cancel" } });
    expect(rejected.result).toMatchObject({ isError: true });
    expect(repository.read("project-1", operationId!)!.generationPlan?.state).toBe("draft");
    await harness.call(6, "tools/call", { name: "nomi_operation_cancel", arguments: address });
    expect(repository.read("project-1", operationId!)!.generationPlan?.state).toBe("cancelled");
    expect(runTask).not.toHaveBeenCalled();
  });

  it("keeps real-page freedom across provider/model/mode/parameter/reference edits", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "nomi-mcp-generation-edit-matrix-"));
    roots.push(root);
    const repository = createProductionRunRepository({ projectDirResolver: () => root, now: () => "2026-08-23T00:00:00.000Z" });
    const service = createProductionRunService({ repository, projectRootResolver: () => root, sleep: async () => {} });
    const operations = createProductionGenerationOperationStore(service);
    const handler = createGenerationPlanningHandler(withFixedCatalog({ registry: editableRegistry, operations, now: () => "2026-08-23T00:00:00.000Z" }));
    const authority = makeAuthority(root);
    const lease = (await makeLease(authority, ["context:read", "generation:create", "generation:plan", "generation:preview", "generation:read"])).token;
    const context = {
      runTask: vi.fn(async () => { throw new Error("editable semantic journey must not call runTask"); }),
      makeGateway: () => { throw new Error("editable semantic journey must not create a gateway"); },
      admitCanvasNodes: null,
      productionRuns: service,
      origin: { host: "codex" as const },
      projectSession: makeProjectSession(authority),
      generationPlanning: issueGenerationPlanningForTest(handler),
    };
    const harness = new McpJourneyHarness((method, params) => dispatch(method, params, context));
    await harness.call(11, "initialize", { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "Codex", version: "1" } });
    const created = await harness.call(12, "tools/call", { name: "nomi_operation_plan", arguments: { leaseHandle: lease, candidate: makeEditableCandidate() } });
    expect(created.result).toBeTruthy();
    const operationId = [...(await repository.list("project-1"))][0]?.runId;
    expect(operationId).toMatch(/^op-/);

    const edits = [
      { providerId: "provider-image", modelId: "model-image-a", mode: "image-to-image", parameters: { aspectRatio: "16:9", seed: 8 }, references: [{ assetId: "asset-b", contentHash: "hash-b", version: 2 }, { assetId: "asset-a", contentHash: "hash-a", version: 1 }] },
      { providerId: "provider-video", modelId: "model-video-b", mode: "image-to-video", parameters: { duration: 5 }, references: [{ assetId: "asset-c", contentHash: "hash-c", version: 1 }] },
    ];
    for (const [index, patch] of edits.entries()) {
      const { providerId, modelId, ...fields } = patch;
      await harness.call(13 + index * 2, "tools/call", { name: "nomi_operation_plan", arguments: { leaseHandle: lease, operationId, patch: { ...fields, model: `${modelId}@${providerId}` } } });
      const preview = await harness.call(14 + index * 2, "tools/call", { name: "nomi_operation_preview", arguments: { leaseHandle: lease, operationId } });
      expect(preview.result).toBeTruthy();
      expect(repository.read("project-1", operationId!)!.generationPlan).toMatchObject({ state: "draft", candidate: patch });
      const previewPayload = previewOutcome(preview);
      expect(previewPayload.contract).toMatchObject({ providerId: patch.providerId, mode: patch.mode, contractHash: expect.any(String) });
    }
    expect(repository.read("project-1", operationId!)!.generationPlan?.candidate.revision).toBe(3);
    expect(context.runTask).not.toHaveBeenCalled();
  });

  it("recomputes shared recommendations when a user replaces references and edits a model parameter", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "nomi-mcp-generation-video-edit-"));
    roots.push(root);
    const repository = createProductionRunRepository({ projectDirResolver: () => root, now: () => "2026-08-23T00:00:00.000Z" });
    const service = createProductionRunService({ repository, projectRootResolver: () => root, sleep: async () => {} });
    const operations = createProductionGenerationOperationStore(service);
    const runTask = vi.fn(async () => { throw new Error("video planning must not call runTask"); });
    const handler = createGenerationPlanningHandler(withFixedCatalog({
      registry: videoEditableRegistry,
      operations,
      videoModelCandidates,
      recommendVideoGeneration,
      now: () => "2026-08-23T00:00:00.000Z",
    }));
    const authority = makeAuthority(root);
    const lease = (await makeLease(authority, ["context:read", "generation:create", "generation:plan", "generation:preview", "generation:read"])).token;
    const context = {
      runTask,
      makeGateway: () => { throw new Error("video planning must not create a gateway"); },
      admitCanvasNodes: null,
      productionRuns: service,
      origin: { host: "codex" as const },
      projectSession: makeProjectSession(authority),
      generationPlanning: issueGenerationPlanningForTest(handler),
    };
    const harness = new McpJourneyHarness((method, params) => dispatch(method, params, context));
    await harness.call(21, "initialize", { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "Codex", version: "1" } });
    const created = await harness.call(22, "tools/call", {
      name: "nomi_operation_plan",
      arguments: {
        leaseHandle: lease,
        candidate: {
          candidateId: "video-editable",
          revision: 1,
          moduleId: "generation.single-shot",
          providerId: "video-provider",
          modelId: "video-model",
          mode: "image-to-video",
          prompt: "角色走向镜头",
          parameters: { duration: 5 },
          references: [{ assetId: "character", contentHash: "c".repeat(64), version: 1, kind: "image", role: "character" }],
        },
      },
    });
    const operationId = [...(await repository.list("project-1"))][0]?.runId;
    expect(created.result).toBeTruthy();
    expect(operationId).toMatch(/^op-/);

    const firstPreview = await harness.call(23, "tools/call", { name: "nomi_operation_preview", arguments: { leaseHandle: lease, operationId } });
    const firstHash = await harness.lastPreviewHash();
    const firstPayload = previewOutcome(firstPreview) as { recommendation: { recommendations: Array<{ modeId: string }> }; contract: { contractHash: string } };
    expect(firstPayload.recommendation.recommendations[0]?.modeId).toBe("omni");

    // 调用方传了这个模型不接受的参数（`trajectory`）：不再整单拒绝，而是丢掉该未知键并在回执 `clearedParameters` 中明示。
    const named = await harness.call(24, "tools/call", {
      name: "nomi_operation_plan",
      arguments: {
        leaseHandle: lease,
        operationId,
        patch: {
          mode: "firstlast",
          parameters: { duration: 8, trajectory: "orbit" },
          references: [
            { assetId: "first", contentHash: "f".repeat(64), version: 1, kind: "image", role: "first_frame" },
            { assetId: "last", contentHash: "l".repeat(64), version: 1, kind: "image", role: "last_frame" },
          ],
        },
      },
    });
    const namedResult = named.result as { isError?: boolean; structuredContent?: { nomiOutcome?: Record<string, unknown> } };
    expect(namedResult.isError).not.toBe(true);
    expect(namedResult.structuredContent?.nomiOutcome).toMatchObject({ clearedParameters: ["trajectory"] });
    expect(runTask).not.toHaveBeenCalled();

    // 不接受的参数不能落盘：被清掉的键不会出现在草稿里，其余合法修改正常保存。
    const stored = repository.read("project-1", operationId!)!.generationPlan;
    expect(stored).toMatchObject({ state: "draft", candidate: { revision: 2, mode: "firstlast", parameters: { duration: 8 } } });
    expect((stored as { candidate?: { parameters?: Record<string, unknown> } }).candidate?.parameters).not.toHaveProperty("trajectory");

    // 后续再次 patch 同一条路照常放行，revision 接着递增。
    const fixed = await harness.call(26, "tools/call", {
      name: "nomi_operation_plan",
      arguments: {
        leaseHandle: lease,
        operationId,
        patch: {
          mode: "firstlast",
          parameters: { duration: 8 },
          references: [
            { assetId: "first", contentHash: "f".repeat(64), version: 1, kind: "image", role: "first_frame" },
            { assetId: "last", contentHash: "l".repeat(64), version: 1, kind: "image", role: "last_frame" },
          ],
        },
      },
    });
    expect(JSON.stringify(fixed)).not.toContain("unknown_parameter");
    const secondPreview = await harness.call(27, "tools/call", { name: "nomi_operation_preview", arguments: { leaseHandle: lease, operationId } });
    const secondPayload = previewOutcome(secondPreview) as { recommendation: { recommendations: Array<{ modeId: string }> }; contract: { contractHash: string } };
    expect(secondPayload.recommendation.recommendations[0]?.modeId).toBe("firstlast");
    expect(firstPayload.contract.contractHash).toBe(firstHash);
    expect(secondPayload.contract.contractHash).toBe(await harness.lastPreviewHash());
    expect(await harness.lastPreviewHash()).not.toBe(firstHash);
    expect(repository.read("project-1", operationId!)!.generationPlan).toMatchObject({ state: "draft", candidate: { revision: 3, mode: "firstlast" } });
  });

  it("walks the real GUI catalog profiles through model, mode, reference and parameter switches", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "nomi-mcp-generation-real-catalog-"));
    roots.push(root);
    const repository = createProductionRunRepository({ projectDirResolver: () => root, now: () => "2026-08-23T00:00:00.000Z" });
    const service = createProductionRunService({ repository, projectRootResolver: () => root, sleep: async () => {} });
    const operations = createProductionGenerationOperationStore(service);
    const runTask = vi.fn(async () => { throw new Error("real catalog planning must not call runTask"); });
    const handler = createGenerationPlanningHandler(withFixedCatalog({
      registry: realCatalogVideoRegistry,
      operations,
      videoModelCandidates: realCatalogVideoModelCandidates,
      recommendVideoGeneration,
      now: () => "2026-08-23T00:00:00.000Z",
    }));
    const authority = makeAuthority(root);
    const lease = (await makeLease(authority, ["context:read", "generation:create", "generation:plan", "generation:preview", "generation:read"])).token;
    const verifiedLease = await authority.verifyLease(lease, { connection });
    const context = {
      runTask,
      makeGateway: () => { throw new Error("real catalog planning must not create a gateway"); },
      admitCanvasNodes: null,
      productionRuns: service,
      origin: { host: "codex" as const },
      projectSession: makeProjectSession(authority),
      generationPlanning: issueGenerationPlanningForTest(handler),
    };
    const harness = new McpJourneyHarness((method, params) => dispatch(method, params, context));
    await harness.call(31, "initialize", { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "Codex", version: "1" } });
    const contextResponse = await harness.call(315, "tools/call", { name: "nomi_read", arguments: { target: "generation_context", leaseHandle: lease } });
    const contextPayload = JSON.parse((contextResponse.result as { content: Array<{ text: string }> }).content[0]!.text) as {
      videoModels?: Array<{
        modelId: string;
        archetypeId: string;
        modes: Array<{ id: string; parameters: Array<{ key: string; options?: Array<{ value: unknown }> }> }>;
        variants: Array<{ id: string; modelKey: string; modes: Array<{ id: string; parameters: Array<{ key: string; options?: Array<{ value: unknown }> }> }> }>;
      }>;
    };
    const seedanceContext = contextPayload.videoModels?.find((model) => model.modelId === "doubao-seedance-2.0");
    expect(seedanceContext).toMatchObject({ modelId: "doubao-seedance-2.0", archetypeId: "seedance-2-apimart" });
    expect(seedanceContext?.variants.map((variant) => variant.id)).toEqual(expect.arrayContaining(["standard", "fast", "mini"]));
    const resolutionOptions = (modes: Array<{ id: string; parameters: Array<{ key: string; options?: Array<{ value: unknown }> }> }>) => modes.find((mode) => mode.id === "omni")?.parameters.find((parameter) => parameter.key === "resolution")?.options?.map((option) => option.value);
    // 顶层模式 = 不传 variantId 时真正会跑的那个变体（默认 Fast）的参数面。2026-09-26 之前这里是 standard 的
    // （目录基础行被反推成 standard），而卡上显示 Fast——模型读到的参数表与实际派发的不是同一档。
    expect(resolutionOptions(seedanceContext?.modes ?? [])).toEqual(["480p", "720p"]);
    expect(resolutionOptions(seedanceContext?.variants.find((variant) => variant.id === "standard")?.modes ?? [])).toEqual(["480p", "720p", "1080p", "4k"]);
    expect(resolutionOptions(seedanceContext?.variants.find((variant) => variant.id === "fast")?.modes ?? [])).toEqual(["480p", "720p"]);
    const created = await harness.call(32, "tools/call", {
      name: "nomi_operation_plan",
      arguments: {
        leaseHandle: lease,
        candidate: {
          candidateId: "real-catalog-video",
          revision: 1,
          moduleId: "generation.single-shot",
          providerId: "apimart",
          modelId: "doubao-seedance-2.0",
          variantId: "standard",
          mode: "image_to_video",
          prompt: "角色走向镜头",
          parameters: { duration: 5, resolution: "720p" },
          references: [{ assetId: "character", contentHash: "c".repeat(64), version: 1, kind: "image", role: "character" }],
        },
      },
    });
    const operationId = [...(await repository.list("project-1"))][0]?.runId;
    expect(created.result).toBeTruthy();
    expect(operationId).toMatch(/^op-/);

    const preview = async (id: number) => {
      const response = await harness.call(id, "tools/call", { name: "nomi_operation_preview", arguments: { leaseHandle: lease, operationId } });
      return previewOutcome(response) as {
        recommendation?: { recommendations?: Array<{ modelKey: string; variantId?: string; modeId: string; params: Record<string, unknown> }> };
        contract: { providerId: string; modelId: string; variantId?: string; mode: string; contractHash: string };
      };
    };
    const seedance = await preview(33);
    const seedanceHash = await harness.lastPreviewHash();
    expect(seedance.contract).toMatchObject({ providerId: "apimart", modelId: "doubao-seedance-2.0", variantId: "standard", mode: "image_to_video" });
    expect(seedance.recommendation?.recommendations).toEqual(expect.arrayContaining([
      expect.objectContaining({ modelKey: "doubao-seedance-2.0", variantId: "standard", modeId: "omni" }),
    ]));
    expect(seedance.recommendation?.recommendations?.every((item) => item.modelKey === "doubao-seedance-2.0" && item.variantId === "standard")).toBe(true);

    await harness.call(335, "tools/call", {
      name: "nomi_operation_plan",
      arguments: { leaseHandle: lease, operationId, patch: { variantId: "fast-face", parameters: { duration: 6, resolution: "720p" } } },
    });
    const seedanceFast = await preview(336);
    expect(seedanceFast.contract).toMatchObject({ modelId: "doubao-seedance-2.0", variantId: "fast" });
    expect(seedanceFast.recommendation?.recommendations?.every((item) => item.modelKey === "doubao-seedance-2.0" && item.variantId === "fast")).toBe(true);

    await harness.call(3365, "tools/call", {
      name: "nomi_operation_plan",
      arguments: { leaseHandle: lease, operationId, patch: { model: "doubao-seedance-2.0", parameters: { duration: 7, resolution: "720p" } } },
    });
    const sameModelFast = await preview(3366);
    expect(sameModelFast.contract).toMatchObject({ modelId: "doubao-seedance-2.0", variantId: "fast" });

    await expect(handler({ capability: "plan", params: { operationId, patch: { variantId: "ghost" } }, lease: verifiedLease }))
      .rejects.toThrow("变体 ghost 不属于");
    // `fast` 变体不支持 1080p：不再在 plan 时整单拒绝，而是自动落到该变体可用的 720p 并在回执 `adjustments` 中明示。
    await expect(handler({
      capability: "plan",
      params: { operationId, patch: { variantId: "fast", parameters: { duration: 6, resolution: "1080p" } } },
      lease: verifiedLease,
    })).resolves.toMatchObject({
      adjustments: [expect.objectContaining({ field: "resolution", requested: "1080p", applied: "720p" })],
    });

    await harness.call(338, "tools/call", {
      name: "nomi_operation_plan",
      arguments: { leaseHandle: lease, operationId, patch: { variantId: "mini", parameters: { duration: 6, resolution: "720p" } } },
    });
    const seedanceMini = await preview(339);
    expect(seedanceMini.contract).toMatchObject({ modelId: "doubao-seedance-2.0", variantId: "mini" });
    expect(seedanceMini.recommendation?.recommendations?.every((item) => item.modelKey === "doubao-seedance-2.0" && item.variantId === "mini")).toBe(true);

    await harness.call(34, "tools/call", {
      name: "nomi_operation_plan",
      arguments: {
        leaseHandle: lease,
        operationId,
        patch: {
          model: "veo3.1-fast",
          mode: "image_to_video",
          parameters: { resolution: "720p" },
          references: [{ assetId: "style", contentHash: "s".repeat(64), version: 1, kind: "image", role: "reference" }],
        },
      },
    });
    const veo = await preview(35);
    expect(veo.recommendation?.recommendations?.every((item) => item.modelKey === "veo3.1-fast" && item.variantId === "fast")).toBe(true);
    expect(veo.recommendation?.recommendations).toEqual(expect.arrayContaining([
      expect.objectContaining({ modelKey: "veo3.1-fast", variantId: "fast", modeId: "reference" }),
    ]));
    expect(veo.contract).toMatchObject({ providerId: "apimart", modelId: "veo3.1-fast", variantId: "fast", mode: "image_to_video" });
    expect(veo.contract.contractHash).toBe(await harness.lastPreviewHash());
    expect(await harness.lastPreviewHash()).not.toBe(seedanceHash);

    await harness.call(36, "tools/call", {
      name: "nomi_operation_plan",
      arguments: {
        leaseHandle: lease,
        operationId,
        patch: {
          model: "MiniMax-Hailuo-2.3",
          variantId: "standard",
          mode: "image_to_video",
          parameters: { duration: 6, resolution: "768p" },
          references: [{ assetId: "first", contentHash: "f".repeat(64), version: 1, kind: "image", role: "first_frame" }],
        },
      },
    });
    const hailuo = await preview(37);
    expect(hailuo.recommendation?.recommendations?.every((item) => item.modelKey === "MiniMax-Hailuo-2.3" && item.variantId === "standard")).toBe(true);
    expect(hailuo.recommendation?.recommendations).toEqual(expect.arrayContaining([
      expect.objectContaining({ modelKey: "MiniMax-Hailuo-2.3", variantId: "standard", modeId: "i2v" }),
    ]));
    expect(hailuo.recommendation?.recommendations?.[0]?.params).not.toHaveProperty("aspect_ratio");
    expect(hailuo.contract).toMatchObject({ providerId: "apimart", modelId: "MiniMax-Hailuo-2.3", variantId: "standard", mode: "image_to_video" });
    const hailuoContext = contextPayload.videoModels?.find((model) => model.modelId === "MiniMax-Hailuo-2.3");
    const hailuoDuration = hailuoContext?.modes.find((mode) => mode.id === "i2v")?.parameters.find((parameter) => parameter.key === "duration");
    expect(hailuoDuration?.options?.map((option) => option.value)).toEqual([6, 10]);
    expect(context.runTask).not.toHaveBeenCalled();
  });

  it("allows gate request for an observe-only provider and explains recovery limits", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "nomi-mcp-generation-degraded-"));
    roots.push(root);
    const repository = createProductionRunRepository({ projectDirResolver: () => root, now: () => "2026-08-23T00:00:00.000Z" });
    const service = createProductionRunService({ repository, projectRootResolver: () => root, sleep: async () => {} });
    const operations = createProductionGenerationOperationStore(service);
    const handler = createGenerationPlanningHandler(withFixedCatalog({
      registry: degradedRegistry,
      operations,
      // Recovery capability is the subject of this test; a zero-cost catalog
      // row is still a known price and therefore may pass the paid gate.
      resolveModelPricing: () => ({ cost: 0, enabled: true, specCosts: [] }),
      now: () => "2026-08-23T00:00:00.000Z",
    }));
    const authority = makeAuthority(root);
    const lease = (await makeLease(authority, ["generation:create", "generation:preview", "generation:gate"])).lease;
    const candidate = {
      candidateId: "candidate-degraded",
      revision: 1,
      moduleId: "generation.single-shot",
      providerId: "apimart",
      modelId: "gpt-image-2",
      mode: "text-to-image",
      prompt: "A red paper crane",
      // canonical 键是档案声明的 `aspect_ratio`（gptImage2.ts）。2026-09-22 起 image 档案也真被
      // 准入层校验，驼峰写法会被当场拒——这条测试的主题是 recovery capability，不是参数，故用真键。
      parameters: { aspect_ratio: "1:1" },
      references: [],
    };
    const created = await handler({ capability: "create", params: { candidate }, lease });
    const operationId = (created as { operation: { operationId: string } }).operation.operationId;
    const preview = await handler({ capability: "preview", params: { operationId }, lease }) as Record<string, unknown>;
    expect(preview.providerReady).toBe(true);
    expect(preview.providerCapabilityProfile).toBe("observe_only");
    expect(preview.recoveryNotice).toContain("核对");
    await expect(handler({ capability: "gate_request", params: { operationId }, lease })).resolves.toMatchObject({ nextAction: "confirm" });
  });
});
