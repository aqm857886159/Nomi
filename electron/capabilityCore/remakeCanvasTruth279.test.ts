import { beforeAll, describe, expect, it } from "vitest";

import { priceFromSnapshot } from "../ai/onboarding/vendorPricePreview";
import priceSnapshotJson from "../catalog/priceSnapshot.json";
import { parsePriceSnapshot } from "../catalog/priceSnapshotShape";
import { projectCanvasRead } from "../shared/agentCapabilities/canvasRead";
import { formatCanvasForAgent } from "../shared/agentCapabilities/canvasReadCompact";
import { summarizeDraftedShotsForModel } from "../shared/agentLane/draftCanvasLanding";
import { resolveModelArchetype } from "../shared/modelArchetypes";
import { installModelNameSourceLookup } from "../shared/modelArchetypes/modelNameSource";
import { candidate as mediaCandidate, lease } from "./agentPanelSpendConfirmTestUtils";
import { executeCanvasPlanPatchBatch } from "./generationPlanPatch";
import { setCatalogRowLookup } from "./modelAdmissionSchema";
import { createModuleRegistry } from "./moduleRegistry";

beforeAll(() => {
  installModelNameSourceLookup(() => undefined);
  setCatalogRowLookup(() => undefined);
});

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
