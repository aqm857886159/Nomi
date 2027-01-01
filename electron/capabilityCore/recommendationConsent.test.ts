import fs from "node:fs";
import { afterEach, describe, expect, it } from "vitest";

import { admitPlanCandidate, type PlanCandidate } from "./executionContract";
import { createModuleRegistry } from "./moduleRegistry";
import { CANVAS_TEST_PROJECT as PROJECT, canvasTestRequest, setupCanvasShots } from "./canvasShotTestUtils";
import { canvasRunIdFor } from "../productionRun/canvasShotRunIndex";
import { GENERATION_METHODS } from "../shared/agentCapabilities/generation";
import { callTool, candidate as agentCandidate, resetSpendFixture, spendWorld } from "./agentPanelSpendConfirmTestUtils";

const roots: string[] = [];
afterEach(() => {
  resetSpendFixture();
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

const registry = createModuleRegistry([{
  moduleId: "generation.single-shot", version: "1.0.0", inputKinds: ["text"], outputKinds: ["image"], modes: ["text_to_image"],
  parameterSchema: {}, assetInputSchema: {},
  providers: [{ providerId: "acme", models: ["recommendation-a", "recommendation-b"].map(modelId => ({
    modelId, modes: ["text_to_image"], parameterSchema: {}, capabilities: { submitIdempotency: true, query: true, reconcile: true, cancel: true },
  })) }],
}]);

/** Two individually executable recommendations for the same shot. Neither their admission nor a new recommendation is a user click. */
function recommendedRequest(modelId: string, nodeId: string) {
  const candidate: PlanCandidate = {
    candidateId: nodeId, revision: 1, moduleId: "generation.single-shot", providerId: "acme",
    modelId, mode: "text_to_image", prompt: "a paper boat", parameters: {}, references: [],
  };
  expect(admitPlanCandidate(candidate, registry).module.modelId).toBe(modelId);
  return canvasTestRequest(nodeId, candidate.prompt, { modelKey: modelId });
}

function setup() {
  const prices: Record<string, number> = { "recommendation-a": 7, "recommendation-b": 19 };
  const h = setupCanvasShots({ quote: ({ modelKey }) => ({ known: true, amount: prices[modelKey]! }) });
  roots.push(h.root);
  const approve = (request: ReturnType<typeof recommendedRequest>, nodeId: string, runRecordId: string) =>
    h.consent([{ nodeId, runRecordId, approved: { requests: [request], awaits: [] } }]);
  const authorized = (runRecordId: string) => h.repository.read(PROJECT, canvasRunIdFor(runRecordId))?.budget.authorized;
  return { ...h, prices, approve, authorized };
}

describe("recommended model identity and price require the actual canvas consent", () => {
  it("a new recommendation does not send; changing A to B on its old consent is refused; a new B consent sends B at its own price", async () => {
    const h = setup();
    const nodeId = "node-recommendation";
    const a = recommendedRequest("recommendation-a", nodeId);
    const b = recommendedRequest("recommendation-b", nodeId);

    await expect(h.take(nodeId, "unapproved")).rejects.toMatchObject({ code: "canvas_consent_predates_upgrade" });
    expect(h.vendor.executes).toEqual([]);
    h.approve(a, nodeId, "approved-a");
    await expect(h.runs.submit({ projectId: PROJECT, nodeId, runRecordId: "approved-a", vendor: "acme", request: b, gesture: h.gesture, senderId: h.senderId }))
      .rejects.toMatchObject({ code: "generation_input_changed" });
    expect(h.vendor.executes).toEqual([]);
    expect(h.repository.readApprovals(PROJECT, canvasRunIdFor("approved-a"))).toEqual([]);

    h.approve(b, nodeId, "approved-b");
    await expect(h.take(nodeId, "approved-b")).resolves.toMatchObject({ status: "succeeded" });
    expect(h.vendor.executes.map(call => call.request)).toEqual([b]);
    expect(h.authorized("approved-b")).toBe(19);
    expect(h.repository.readApprovals(PROJECT, canvasRunIdFor("approved-b"))).toHaveLength(1);
  });

  it("an unchanged locked A request keeps its identity even when B has become an available recommendation", async () => {
    const h = setup();
    const nodeId = "node-recommendation";
    const a = recommendedRequest("recommendation-a", nodeId);
    h.approve(a, nodeId, "approved-a");
    recommendedRequest("recommendation-b", nodeId);
    await expect(h.take(nodeId, "approved-a")).resolves.toMatchObject({ status: "succeeded" });
    expect(h.vendor.executes.map(call => call.request)).toEqual([a]);
    expect(h.authorized("approved-a")).toBe(7);
  });

  it("A's own price changing invalidates its previous consent; confirming again binds the new price", async () => {
    const h = setup();
    const nodeId = "node-recommendation";
    const a = recommendedRequest("recommendation-a", nodeId);
    h.approve(a, nodeId, "old-price");
    h.prices["recommendation-a"] = 19;
    await expect(h.take(nodeId, "old-price")).rejects.toMatchObject({ code: "generation_input_changed", reason: "generation_requote_required" });
    expect(h.vendor.executes).toEqual([]);
    expect(h.repository.readApprovals(PROJECT, canvasRunIdFor("old-price"))).toEqual([]);
    h.approve(a, nodeId, "new-price");
    await expect(h.take(nodeId, "new-price")).resolves.toMatchObject({ status: "succeeded" });
    expect(h.vendor.executes.map(call => call.request)).toEqual([a]);
    expect(h.authorized("new-price")).toBe(19);
  });
});


describe("resident assistant request-mode recommendations", () => {
  it("consecutive create and patch tool calls do not authorize generation; the refreshed B card needs a human decision", async () => {
    const world = spendWorld({ registry });
    const transport = world.transport("request");
    const created = await callTool(transport, GENERATION_METHODS.plan, {
      operation: "create", taskKind: "text_to_image", candidate: agentCandidate("recommendation-a", {}),
    }) as { ok?: boolean; result?: { operation?: { operationId?: string }; drafted?: { operation?: { operationId?: string } } } };
    expect(created.ok).toBe(true);
    const operationId = created.result?.drafted?.operation?.operationId ?? created.result?.operation?.operationId;
    expect(operationId).toBeTruthy();
    const a = world.pending()!;
    expect(a.shots[0]!.draftedModel.modelId).toBe("recommendation-a");
    expect(world.vendor.executes).toEqual([]);

    const patched = await callTool(transport, GENERATION_METHODS.plan, {
      operation: "patch", operationId, patch: { modelId: "recommendation-b" },
    });
    expect(patched).toMatchObject({ ok: true });
    await world.canvasLanding.settleCanvasLanding(PROJECT);
    expect(world.pending()?.shots[0]?.draftedModel.modelId).toBe("recommendation-b");
    expect(world.vendor.executes).toEqual([]);
    expect(await world.generate(undefined, a)).toMatchObject({ ok: false, message: "generation_quote_changed" });
    await world.renderer.drain();
    expect(world.vendor.executes).toEqual([]);
    await world.generate(undefined, world.pending());
    await world.renderer.drain();
    expect(world.vendor.executes.map(call => call.request.extras?.modelKey)).toEqual(["recommendation-b"]);
  });
});
