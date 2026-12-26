import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeAll, describe, expect, it } from "vitest";

import { priceFromSnapshot } from "../ai/onboarding/vendorPricePreview";
import priceSnapshotJson from "../catalog/priceSnapshot.json";
import { parsePriceSnapshot } from "../catalog/priceSnapshotShape";
import { createProductionGenerationOperationStore } from "../productionRun/productionGenerationOperationStore";
import { createProductionRunRepository } from "../productionRun/productionRunRepository";
import { createProductionRunService } from "../productionRun/productionRunService";
import { projectCanvasRead } from "../shared/agentCapabilities/canvasRead";
import { formatCanvasForAgent } from "../shared/agentCapabilities/canvasReadCompact";
import { summarizeDraftedShotsForModel } from "../shared/agentLane/draftCanvasLanding";
import { installModelNameSourceLookup, resolveModelArchetype } from "../shared/modelArchetypes";
import { candidate as mediaCandidate, lease } from "./agentPanelSpendConfirmTestUtils";
import { createPiGenerationTransportAdapterForTest } from "./generationPlanning.testkit";
import { patchStoryboardAuthoring } from "./generationDocumentPlanPatch";
import { noteDroppedPromptContent, type DraftSettingReceipt } from "./generationAuthoredSettings";
import { executeCanvasPlanPatchBatch } from "./generationPlanPatch";
import { setCatalogRowLookup } from "./modelAdmissionSchema";
import { createModuleRegistry } from "./moduleRegistry";

const roots: string[] = [];

beforeAll(() => {
  installModelNameSourceLookup(() => undefined);
  setCatalogRowLookup(() => undefined);
});

afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

function createStore(now = () => "2026-12-26T00:00:00.000Z") {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "nomi-remake-279-"));
  roots.push(root);
  const repository = createProductionRunRepository({ projectDirResolver: () => root, now });
  const service = createProductionRunService({ repository, projectRootResolver: () => root, sleep: async () => {} });
  const operations = createProductionGenerationOperationStore(service, {
    listRuns: (projectId) => repository.listRuns(projectId),
  });
  return { root, repository, service, operations };
}

const h3Candidate = (id: string, prompt: string, parameters: Record<string, unknown> = {}) => ({
  candidateId: id,
  revision: 1,
  moduleId: "generation.video",
  providerId: "metaso",
  modelId: "MiniMax-H3",
  mode: "text_to_video",
  prompt,
  parameters,
  references: [],
});

const patchRegistry = createModuleRegistry([{
  moduleId: "generation.single-shot",
  version: "1.0.0",
  inputKinds: ["text", "image"],
  outputKinds: ["video", "image"],
  modes: ["text_to_video", "image_to_video", "text_to_image"],
  parameterSchema: {
    duration: { type: "number", min: 4, max: 30 },
    resolution: { type: "enum", enum: ["480p", "512p", "768P", "1080p", "2K"] },
    aspect_ratio: { type: "enum", enum: ["16:9", "9:16", "1:1", "adaptive"] },
  },
  assetInputSchema: { references: { kind: "image", max: 9 } },
  providers: [{
    providerId: "metaso",
    models: [{
      modelId: "MiniMax-H3",
      modes: ["text_to_video", "image_to_video"],
      parameterSchema: {
        duration: { type: "number", min: 4, max: 30 },
        resolution: { type: "enum", enum: ["480p", "512p", "768P", "1080p", "2K"] },
        aspect_ratio: { type: "enum", enum: ["16:9", "9:16", "1:1", "adaptive"] },
      },
      capabilities: { submitIdempotency: true, query: true, reconcile: true, cancel: true },
    }],
  }],
}]);

describe("#279 remake canvas truth", () => {
  it("Bug 1a: metaso MiniMax-H3 resolves to minimax-h3-metaso (480p default), not 2K, and quotes 68.2 pts vs 170 pts", () => {
    const metaso = resolveModelArchetype(
      { modelKey: "MiniMax-H3", vendorKey: "metaso" },
      { variant: { variantId: undefined, modelId: "MiniMax-H3" } },
    );
    expect(metaso?.id).toBe("minimax-h3-metaso");
    const metasoResolution = metaso?.modes.find((mode) => mode.id === "t2v")?.params.find((param) => param.key === "resolution");
    expect(metasoResolution?.defaultValue).toBe("480p");

    // APIMart and vendor-less resolution remain unchanged.
    expect(resolveModelArchetype({ modelKey: "MiniMax-H3", vendorKey: "apimart" }, { variant: { variantId: undefined, modelId: "MiniMax-H3" } })?.id)
      .toBe("minimax-h3-apimart");
    expect(resolveModelArchetype({ modelKey: "MiniMax-H3", vendorKey: null }, { variant: { variantId: undefined, modelId: "MiniMax-H3" } })?.id)
      .toBe("minimax-h3-apimart");

    const snapshot = parsePriceSnapshot(priceSnapshotJson).vendors.metaso!;
    const q480 = priceFromSnapshot({
      vendorKey: "metaso", modelId: "MiniMax-H3", kind: "video", resolution: "480p", durationSec: 5, count: 2, referenceCount: 0,
    }, snapshot);
    const q2k = priceFromSnapshot({
      vendorKey: "metaso", modelId: "MiniMax-H3", kind: "video", resolution: "2K", durationSec: 5, count: 2, referenceCount: 0,
    }, snapshot);
    expect(q480).toMatchObject({ kind: "estimate", unit: "credits", credits: 68.2 });
    expect(q2k).toMatchObject({ kind: "estimate", unit: "credits", credits: 170 });

    const summary = summarizeDraftedShotsForModel({
      operation: {
        operationId: "op-a4cb",
        shots: [{ shotId: "shot-1", role: "shot", candidate: h3Candidate("shot-1", "Rainy alley", { aspect_ratio: "9:16", duration: 5 }) }],
      },
    }) ?? "";
    expect(summary).toContain('resolution: "480p"');
    expect(summary).not.toContain('resolution: "2K"');
  });

  it("Bug 1b: two-plan fixture (op-adfc stale unplaced vs op-a4cb canvas plan) keeps old plan readable, rejects present, and resolves canvas card to op-a4cb", async () => {
    const { service, operations } = createStore();
    const shared = h3Candidate("shot-1", "Hero closeup", { aspect_ratio: "9:16", duration: 5, resolution: "480p" });
    const other = h3Candidate("shot-2", "Unrelated street scene", { aspect_ratio: "9:16", duration: 5, resolution: "480p" });

    await operations.create({ operationId: "op-adfc", projectId: lease.projectId, candidate: shared, shots: [{ shotId: "shot-1", candidate: shared }], now: "2026-12-26T00:00:01.000Z" });
    await operations.create({ operationId: "op-a4cb", projectId: lease.projectId, candidate: shared, shots: [{ shotId: "shot-1", candidate: shared }], now: "2026-12-26T00:00:02.000Z" });
    await operations.create({ operationId: "op-other", projectId: lease.projectId, candidate: other, shots: [{ shotId: "shot-2", candidate: other }], now: "2026-12-26T00:00:03.000Z" });

    const canvasRun = service.readFull(lease.projectId, "op-a4cb");
    await service.command(lease.projectId, "op-a4cb", {
      commandId: "bind-a4cb",
      expectedRevision: canvasRun.revision,
      type: "plan.bind-shot-nodes",
      payload: { bindings: [{ shotId: "shot-1", nodeId: "node-a4cb" }] },
      issuedAt: "2026-12-26T00:00:02.500Z",
    });

    // Superseded plan stays readable and reports its active replacement.
    const oldOp = await operations.read(lease.projectId, "op-adfc");
    expect(oldOp?.operationId).toBe("op-adfc");
    expect(oldOp?.supersededBy).toBe("op-a4cb");

    // Presenting the superseded plan is rejected; presenting the canvas plan and unrelated plan succeeds.
    await expect(operations.present(lease.projectId, "op-adfc", "2026-12-26T00:00:04.000Z", undefined))
      .rejects.toThrow(/superseded.*op-a4cb/i);
    await expect(operations.present(lease.projectId, "op-a4cb", "2026-12-26T00:00:04.000Z", undefined))
      .resolves.toMatchObject({ operationId: "op-a4cb" });
    await expect(operations.present(lease.projectId, "op-other", "2026-12-26T00:00:04.000Z", undefined))
      .resolves.toMatchObject({ operationId: "op-other" });

    // Superseded plan is excluded from canvasShots; active unrelated plan stays present with empty nodeIds.
    const allShots = operations.canvasShots?.(lease.projectId, ["node-a4cb"]) ?? [];
    expect(allShots.map((entry) => entry.operationId)).toEqual(["op-a4cb", "op-other"]);
    // Canvas card lookup resolves strictly to the current plan/shot owner bound to node-a4cb.
    const matches = allShots.filter((entry) => entry.nodeIds.includes("node-a4cb"));
    expect(matches.map((entry) => entry.operationId)).toEqual(["op-a4cb"]);
    expect(matches[0]).toMatchObject({ operationId: "op-a4cb", shotId: "shot-1", nodeIds: ["node-a4cb"] });

    // Transport adapter also rejects explicit supersededBy before touching policy/card.
    const adapter = createPiGenerationTransportAdapterForTest(
      { projectId: lease.projectId, immutableProjectUuid: lease.immutableProjectUuid, projectGeneration: lease.projectGeneration },
      {
        planning: async () => ({ operationId: "op-adfc" }),
        leaseFor: () => lease,
        readRun: () => ({
          ...service.readFull(lease.projectId, "op-adfc"),
          generationPlan: { ...service.readFull(lease.projectId, "op-adfc").generationPlan!, supersededBy: "op-a4cb" },
        }),
      },
    );
    const decision = await adapter.tryExecute(
      { toolCallId: "t-1", toolName: "nomi_generation_plan", args: { operation: "present", operationId: "op-adfc" } },
      new AbortController().signal,
    );
    expect(decision).toMatchObject({ ok: false, code: "generation_input_invalid" });
    expect(String(decision && "message" in decision ? decision.message : "")).toMatch(/superseded.*op-a4cb/i);
  });

  it("Bug 3: 12-shot v2 edits preserve untouched dialogue/names/on-screen text and loudly report explicit drops", async () => {
    const promptWithDialogue = "林晓（低声）：别回头。【字幕：三年前】";
    const untouchedReceipt: DraftSettingReceipt = {};
    noteDroppedPromptContent(untouchedReceipt, promptWithDialogue, undefined);
    expect(untouchedReceipt.adjustments).toBeUndefined();

    const droppedReceipt: DraftSettingReceipt = {};
    noteDroppedPromptContent(droppedReceipt, promptWithDialogue, "Wide shot of an empty corridor in rain.");
    expect(droppedReceipt.adjustments?.[0]?.field).toBe("prompt");
    const joined = JSON.stringify(droppedReceipt.adjustments);
    expect(joined).toContain("onScreenText 【字幕：三年前】");
    expect(joined).toContain("dialogue 林晓: 别回头。");
    expect(joined).toContain("name 林晓");

    const docReceipt = await patchStoryboardAuthoring(
      { sourceDocumentId: "doc-1" },
      { shotId: "shot-4", patch: { prompt: "Empty rain corridor" } },
      lease.projectId,
      "design-12",
      () => [],
      undefined,
      async (_op, payload) => {
        const req = payload as { inspectShots?: string[] };
        if (req.inspectShots) {
          return {
            status: "inspected",
            updatedAt: 1,
            rows: [{
              shotId: "shot-4", kind: "shot", role: "shot", title: "雨夜", prompt: promptWithDialogue,
              parameters: {}, references: 0, anchors: 0, index: 4,
            }],
          };
        }
        return { status: "saved", shotId: "shot-4", savedRows: [] };
      },
    );
    expect(JSON.stringify(docReceipt.adjustments)).toContain("【字幕：三年前】");
  });

  it("Bug 4: external 3-image refs never collapse to t2v / 0 refs in draft summary", () => {
    const explicitRefs = summarizeDraftedShotsForModel({
      operation: {
        operationId: "op-ext-1",
        shots: [{
          shotId: "shot-1",
          role: "shot",
          candidate: {
            ...h3Candidate("shot-1", "Three-ref shot"),
            references: [{ kind: "image" }, { kind: "image" }, { kind: "image" }],
          },
        }],
      },
    }) ?? "";
    expect(explicitRefs).toContain("references=3");
    expect(explicitRefs).not.toContain("effectiveMode=t2v");
    expect(explicitRefs).not.toContain("references=0");

    const externalEdges = summarizeDraftedShotsForModel({
      operation: {
        operationId: "op-ext-2",
        shots: [{ shotId: "shot-1", role: "shot", candidate: h3Candidate("shot-1", "Canvas-wired shot", { resolution: "480p" }) }],
      },
      canvasLanding: {
        state: "placed",
        shotCount: 1,
        nodes: [{ shotId: "shot-1", nodeId: "node-s1" }],
        edges: [
          { anchorNodeId: "ext-img-1", shotNodeId: "node-s1" },
          { anchorNodeId: "ext-img-2", shotNodeId: "node-s1" },
          { anchorNodeId: "ext-img-3", shotNodeId: "node-s1" },
        ],
      },
    }) ?? "";
    expect(externalEdges).toContain("references=3");
    expect(externalEdges).not.toContain("effectiveMode=t2v");
    expect(externalEdges).not.toContain("references=0");

    const unresolvedExternal = summarizeDraftedShotsForModel({
      operation: {
        operationId: "op-ext-3",
        shots: [{
          shotId: "shot-1",
          role: "shot",
          storyboard: { anchorIds: ["ext-a1", "ext-a2", "ext-a3"] },
          candidate: { ...h3Candidate("shot-1", "Unresolved external refs"), references: [] },
        }],
      },
    }) ?? "";
    expect(unresolvedExternal).toContain("references=unknown");
    expect(unresolvedExternal).not.toContain("effectiveMode=t2v");
    expect(unresolvedExternal).not.toContain("references=0");
  });

  it("Bug 5: editing shots 3 & 9 on a 3-anchor + 9-shot plan lists shots 3 & 9 with diffs even after JSON round-trip", async () => {
    const anchors = ["a1", "a2", "a3"].map((shotId) => ({
      shotId,
      role: "anchor" as const,
      title: `Anchor ${shotId}`,
      candidate: { ...mediaCandidate("MiniMax-H3", {}, shotId), providerId: "metaso", mode: "text_to_image" },
    }));
    const videoShots = Array.from({ length: 9 }, (_, i) => {
      const shotId = `shot-${i + 1}`;
      return {
        shotId,
        role: "shot" as const,
        title: `Shot ${i + 1}`,
        candidate: {
          ...h3Candidate(shotId, `Line ${i + 1}`, { duration: 5, resolution: "480p", aspect_ratio: "9:16" }),
          moduleId: "generation.single-shot",
        },
      };
    });
    const shots = [...anchors, ...videoShots];
    const current = { operationId: "op-a4cb", candidate: shots[0]!.candidate, shots };

    const result = await executeCanvasPlanPatchBatch({
      current,
      params: {
        patches: [
          { shotId: "shot-3", patch: { prompt: "Updated line 3" } },
          { shotId: "shot-9", patch: { parameters: { duration: 8 } } },
        ],
      },
      projectId: lease.projectId,
      operationId: "op-a4cb",
      now: () => "2026-12-26T00:00:00.000Z",
      registry: patchRegistry,
      resolvePatchReferences: () => [],
      applyPatch: async () => current,
    });

    const roundTripped = JSON.parse(JSON.stringify(result)) as Record<string, unknown>;
    const summary = summarizeDraftedShotsForModel(roundTripped) ?? "";
    expect(summary).toContain("shotId=shot-3");
    expect(summary).toContain("changed=shot-3 [prompt]");
    expect(summary).toContain("shotId=shot-9");
    expect(summary).toContain("duration: 5 -> 8");
    expect(summary).not.toContain("shotId=a1");
    expect(summary).not.toContain("shotId=a2");
    expect(summary).not.toContain("shotId=a3");
  });

  it("canvasRead exposes (operationId, shotId, shotLabel) linkage cleanly", () => {
    const projected = projectCanvasRead({
      nodes: [{
        id: "node-a4cb",
        kind: "video",
        title: "镜头 3",
        prompt: "Hero walks",
        position: { x: 0, y: 0 },
        meta: {
          productionRunId: "op-a4cb",
          productionShotId: "shot-3",
          storyboardDesignId: "sb-1",
          shotId: "shot-3",
          modelVendor: "metaso",
          modelKey: "MiniMax-H3",
        },
      }],
      edges: [],
      storyboards: [{ designId: "sb-1", title: "第一集", shots: [{ shotId: "shot-3", index: 3 }] }],
    });
    expect(projected.nodes[0]).toMatchObject({
      id: "node-a4cb",
      operationId: "op-a4cb",
      shotId: "shot-3",
      shotLabel: "镜 03",
      taskRef: { domain: "generation", jobId: "op-a4cb" },
    });
    const compact = formatCanvasForAgent(projected);
    expect(compact).toContain("operationId: op-a4cb");
    expect(compact).toContain("shotId: shot-3");
    expect(compact).toContain("镜 03");
  });
});
