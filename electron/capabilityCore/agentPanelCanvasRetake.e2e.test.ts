import { afterEach, describe, expect, it, vi } from "vitest";
import { verbToTransportCall } from "../agentLane/laneVerbTransport";
import { OPERATION_ID, PROJECT_ID, lease, now, registry, resetSpendFixture, shotsDraft, spendWorld } from "./agentPanelSpendConfirmTestUtils";
import { createPiGenerationTransportAdapterForTest } from "./generationPlanning.testkit";
import { withFixedCatalog } from "./generationFixedCatalog.testkit";
import { createGenerationPlanningHandler } from "./mcpGenerationTools";
import { hasAgentStoryboardDesign } from "../../src/workbench/creation/storyboard/agentStoryboardDesign";
import { useGenerationCanvasStore } from "../../src/workbench/generationCanvas/store/generationCanvasStore";
import { listNodeResultVersions, setNodeMainResultPatch } from "../../src/workbench/generationCanvas/model/nodeResultLifecycle";
import { attachShotResult } from "../../src/workbench/capability/multiShotCanvasLanding";

const binding = { projectId: PROJECT_ID, immutableProjectUuid: lease.immutableProjectUuid, projectGeneration: lease.projectGeneration };
vi.mock("../../src/workbench/project/projectCanvasReadSurface", () => ({
  withProjectAction: (fn: (context: unknown) => unknown) => fn({ binding, assertCurrent() {}, signal: new AbortController().signal }),
}));

afterEach(() => {
  useGenerationCanvasStore.setState({ nodes: [], edges: [] });
  resetSpendFixture();
});

const image = (id: string) => ({ id, url: "nomi-local://asset/project-1/" + id + ".png", type: "image" as const, createdAt: 1 });
const revised = "纸船靠岸，暖色逆光";

async function fixture() {
  const world = spendWorld();
  await shotsDraft(world, [{}, {}, {}], false);
  const before = world.renderer.nodeOf("shot-1")!;
  await world.operations.patch(PROJECT_ID, OPERATION_ID, { prompt: revised }, now(), "shot-1");
  await world.canvasLanding.settleCanvasLanding(PROJECT_ID);
  const edited = world.renderer.nodeOf("shot-1")!;
  expect(edited).toMatchObject({ nodeId: before.nodeId, prompt: revised, candidateRevision: before.candidateRevision + 1 });

  // An existing result on a canvas card need not have been paid by this draft's offer ledger.
  // The spend fixture owns transport and the simulated vendor. Mirror its landed nodes for the real renderer lookup.
  useGenerationCanvasStore.setState({ edges: [], nodes: [...world.renderer.nodes.values()].map(node => ({
    id: node.nodeId, title: node.shotId, prompt: node.prompt, kind: node.kind, position: { x: 0, y: 0 },
    meta: { productionRunId: node.runId, productionShotId: node.shotId, productionCandidateRevision: node.candidateRevision },
  })) });
  for (const shotId of ["shot-1", "shot-2"]) {
    const nodeId = world.renderer.nodeOf(shotId)!.nodeId;
    expect(attachShotResult({ nodeId, result: image(shotId + "-old") })).toEqual({ attached: true, nodeId });
  }
  const planning = createGenerationPlanningHandler(withFixedCatalog({
    registry, now, operations: world.operations,
    requestRenderer: async (op, data) => {
      if (op !== "storyboard.has-design") throw new Error(op);
      return hasAgentStoryboardDesign(data as Record<string, unknown>);
    },
  }));
  const adapter = createPiGenerationTransportAdapterForTest(binding, {
    planning, leaseFor: () => lease, draftLanding: world.canvasLanding.draftLandingOutcome, approvalPolicy: () => ({ mode: "request" }),
  });
  const present = (args: unknown) => {
    const translated = verbToTransportCall({ toolName: "generate", toolCallId: "offer", args }, []);
    if (translated?.lane !== "generation") throw new Error("generate not routed");
    return adapter.tryExecute(translated.call, new AbortController().signal);
  };
  return { world, present, edited, current: () => useGenerationCanvasStore.getState().nodes.find(n => n.id === edited.nodeId)! };
}

describe("canvas retake follows the card all the way to consent", () => {
  it("never offers or submits a completed sibling when only the remainder was requested", async () => {
    const { world, present } = await fixture();
    expect(await present({ operationId: OPERATION_ID })).toMatchObject({ ok: true, result: { shots: ["shot-3"] } });
    expect(world.pending()?.shots.map(s => s.shotId)).toEqual(["shot-3"]);
    expect(world.vendor.executes).toHaveLength(0);
    expect(await world.generate()).toMatchObject({ ok: true });
    await world.renderer.drain();
    expect(world.sentShots()).toEqual(["shot-3"]);
  });

  it("quotes and sends the revised card exactly once, and the simulated return appends a switchable version", async () => {
    const { world, present, edited, current } = await fixture();
    expect(await present({ shotIds: [edited.nodeId] })).toMatchObject({ ok: true, result: { shots: ["shot-1"] } });
    const quote = world.pending()!;
    expect(quote.shots.map(s => [s.shotId, s.nodeId])).toEqual([["shot-1", edited.nodeId]]);
    expect(world.vendor.executes).toHaveLength(0);
    expect(await world.generate(undefined, quote)).toMatchObject({ ok: true });
    await world.renderer.drain();
    expect(world.sentShots()).toEqual(["shot-1"]);
    expect(world.renderer.handOverCalls[0]?.shots).toEqual([
      expect.objectContaining({ shotId: "shot-1", nodeId: edited.nodeId, canvasStamp: expect.stringMatching(/^sha256-/) }),
    ]);
    const { request } = world.vendor.executes[0]!;
    expect(request).toMatchObject({ prompt: revised, extras: { nodeId: edited.nodeId, productionShotId: "shot-1" } });
    const nodeId = String(request.extras?.nodeId);
    expect(attachShotResult({ nodeId, result: image("retake") })).toEqual({ attached: true, nodeId });
    expect(listNodeResultVersions(current()).map(v => [v.id, v.versionNo])).toEqual([["retake", 2], ["shot-1-old", 1]]);
    expect(setNodeMainResultPatch(current(), "shot-1-old")?.result?.id).toBe("shot-1-old");
  });

  it("does not reinterpret a retained hand edit as a successful prompt change, even with the new revision", async () => {
    const { world, present, edited, current } = await fixture();
    const prompt = "手写镜头，不要替换";
    world.renderer.editNode(edited.nodeId, { prompt });
    useGenerationCanvasStore.setState(({ nodes }) => ({ nodes: nodes.map(n => n.id === edited.nodeId ? { ...n, prompt } : n) }));
    const before = world.run();
    expect(await present({ shotIds: [edited.nodeId] })).toMatchObject({ ok: false, code: "generation_input_invalid" });
    expect(current().prompt).toBe(prompt);
    expect(world.pending()).toBeUndefined();
    expect(world.run()).toEqual(before);
    expect(world.vendor.executes).toHaveLength(0);
  });
});
