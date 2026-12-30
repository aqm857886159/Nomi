// ACP Slice S1: non-blocking MCP generation unified onto D2 Step 3 (PendingSpendConfirm + canvasHandOver).
// Covers:
//   1. usesPendingSpendCard origin predicate boundaries
//   2. MCP vs pi lane parity (identical node/edge landing payload shape, PendingSpendConfirm shape, and decideShotClaim)
//   3. Non-blocking immediate return with operationId (never hangs awaiting user click)
//   4. Delayed confirm (95s+ fake timers) settles cleanly with zero timeout
//   5. Cancel (×) leaves draft untouched with zero spend
//   6. Itemized uncheck only hands over checked shots
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import { createPendingSpendActions } from "./appIntegrationSpendConfirm";
import { createMcpProtocol, type McpTransport } from "./mcpProtocol";
import { createProductionGenerationOperationStore } from "../productionRun/productionGenerationOperationStore";
import { createProductionRunRepository } from "../productionRun/productionRunRepository";
import { projectPendingSpendConfirm } from "../productionRun/productionPendingSpend";
import { buildMaterializeShotsPayload } from "../productionRun/multiShotCanvasLanding";
import { decideShotClaim } from "../shared/decideShotClaim";
import { usesPendingSpendCard } from "../shared/productionGenerationPresentation";
import { unknownSubmissionShotLabels } from "../shared/productionShotPhase";
import { handleReadOperation } from "./generationGateProjections";
import { isOperationTerminal, operationOutcome } from "./mcpOperationResult";
import { dispatchSemanticGeneration } from "./generationDispatcher";
import { issueGenerationPlanningForTest } from "./generationPlanningIssue";
import { createProjectLeaseAuthority } from "./projectLease";
import { createProjectLeaseStore } from "./projectLeaseStore";
import { createProjectSessionAuthority } from "./projectSessionAuthority";
import { GenerationScopeRefusal } from "../shared/agentCapabilities/generationShotScope";
import { buildCreatedDraftReceipt } from "./generationDraftAdmission";
import { desktopT } from "../desktopStrings";
import { ProductionRunNotFoundError } from "../productionRun/productionRunErrors";
import type { DispatchContext } from "./dispatcher";
import type { GenerationPlanningCallDependencies } from "./mcpGenerationTools";
import type { ProjectLeaseV2 } from "./projectLease";
import type { PlanCandidate } from "./executionContract";

const roots: string[] = [];
const NOW = "2026-12-24T00:00:00.000Z";

function tempRoot() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nomi-acp-s1-"));
  roots.push(dir);
  return dir;
}

function shotCandidate(id: string, prompt: string): PlanCandidate {
  return {
    candidateId: id,
    revision: 1,
    moduleId: "generation.single-shot",
    providerId: "fixture-provider",
    modelId: "fixture-model",
    mode: "text-to-image",
    prompt,
    parameters: { aspectRatio: "16:9" },
    references: [],
  };
}

function createHarness(root: string, nowFn: () => string = () => NOW) {
  const repository = createProductionRunRepository({
    projectDirResolver: (projectId) => (projectId === "project-1" ? root : null),
    now: nowFn,
  });
  const owner = {
    createGenerationDraft: repository.createGenerationDraft,
    readFull: (projectId: string, runId: string) => {
      const run = repository.read(projectId, runId);
      if (!run) throw new Error(`Run not found: ${runId}`);
      return run;
    },
    command: (projectId: string, runId: string, command: Parameters<typeof repository.execute>[2]) =>
      repository.execute(projectId, runId, command),
  };
  const operations = createProductionGenerationOperationStore(owner as never);
  const handOver = vi.fn(async (input: { projectId: string; runId: string; shotIds: readonly string[]; by: "gesture" | "policy" }) => {
    const current = owner.readFull(input.projectId, input.runId);
    await owner.command(input.projectId, input.runId, {
      commandId: `generation.handover:${input.runId}:${current.revision}`,
      expectedRevision: current.revision,
      type: "generation.handover",
      payload: { shotIds: [...input.shotIds], by: input.by },
      issuedAt: nowFn(),
    });
  });
  const actions = createPendingSpendActions({
    isProjectOpen: (projectId) => projectId === "project-1",
    runs: {
      read: (projectId, runId) => repository.read(projectId, runId),
      list: (projectId) => repository.list(projectId),
    },
    operations: {
      withdraw: operations.withdraw,
      removeShot: operations.removeShot!,
      restoreShot: operations.restoreShot!,
    },
    handOver,
    now: nowFn,
  });
  return { repository, owner, operations, handOver, actions };
}

async function seedTwoShotDraft(
  harness: ReturnType<typeof createHarness>,
  operationId: string,
  originHost: string,
) {
  const shots = [
    { shotId: "shot-1", role: "anchor" as const, title: "Hero", candidate: shotCandidate("cand-1", "A red lantern") },
    { shotId: "shot-2", role: "shot" as const, title: "Close-up", candidate: shotCandidate("cand-2", "Rain on stone") },
  ];
  await harness.operations.create({
    operationId,
    projectId: "project-1",
    origin: { host: originHost },
    candidate: shots[0]!.candidate,
    shots,
    now: NOW,
  });
  const run = harness.owner.readFull("project-1", operationId);
  await harness.owner.command("project-1", operationId, {
    commandId: `bind:${operationId}`,
    expectedRevision: run.revision,
    type: "plan.bind-shot-nodes",
    payload: {
      bindings: [
        { shotId: "shot-1", nodeId: "node-1" },
        { shotId: "shot-2", nodeId: "node-2" },
      ],
    },
    issuedAt: NOW,
  });
  await harness.operations.present("project-1", operationId, NOW, undefined, undefined, { mode: "request" });
  return harness.owner.readFull("project-1", operationId);
}

afterEach(() => {
  vi.useRealTimers();
  for (const dir of roots.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

describe("ACP S1: non-blocking MCP generation unified onto PendingSpendConfirm", () => {
  it("usesPendingSpendCard accepts agent/MCP/ACP origins and rejects canvas and invalid hosts", () => {
    for (const host of ["nomi", "nomi-acp", "codex", "claude", "claude-desktop", "cursor", "workbuddy", "semantic-mcp", "external"]) {
      expect(usesPendingSpendCard(host), host).toBe(true);
    }
    for (const host of ["canvas", "", " ", "CANVAS", "bad/host", undefined, null]) {
      expect(usesPendingSpendCard(host), String(host)).toBe(false);
    }
  });

  it("parity: MCP (codex) and pi lane (nomi) produce matching node/edge landing payload, spend card shape, and shot claim", async () => {
    const root = tempRoot();
    const harness = createHarness(root);
    const piRun = await seedTwoShotDraft(harness, "op-parity", "nomi");
    const rootMcp = tempRoot();
    const mcpHarness = createHarness(rootMcp);
    const mcpRun = await seedTwoShotDraft(mcpHarness, "op-parity", "codex");

    const piLanding = buildMaterializeShotsPayload(piRun, { projectRoot: root });
    const mcpLanding = buildMaterializeShotsPayload(mcpRun, { projectRoot: rootMcp });
    expect(mcpLanding).toEqual(piLanding);

    const piCard = projectPendingSpendConfirm(piRun)!;
    const mcpCard = projectPendingSpendConfirm(mcpRun)!;
    expect(piCard).toBeDefined();
    expect(mcpCard).toEqual(piCard);

    expect(decideShotClaim(mcpRun, "shot-1", "canvas")).toEqual(decideShotClaim(piRun, "shot-1", "canvas"));
    expect(decideShotClaim(mcpRun, "shot-2", "canvas")).toEqual(decideShotClaim(piRun, "shot-2", "canvas"));
  });

  it("returns immediately with operationId over MCP without waiting for user confirmation", async () => {
    const queue: Array<Record<string, unknown>> = [];
    const waiters: Array<(msg: Record<string, unknown>) => void> = [];
    const transport: McpTransport = {
      send: (msg) => {
        const frame = msg as Record<string, unknown>;
        const waiter = waiters.shift();
        if (waiter) waiter(frame);
        else queue.push(frame);
      },
      invoke: vi.fn(async (method: string) => {
        expect(method).toBe("nomi_present_generation_plan");
        return {
          operationId: "op-fast",
          projectId: "project-1",
          shots: ["shot-1", "shot-2"],
          canvasLanding: {
            state: "placed",
            nodes: [
              { shotId: "shot-1", nodeId: "node-1" },
              { shotId: "shot-2", nodeId: "node-2" },
            ],
            edges: [{ anchorNodeId: "node-1", shotNodeId: "node-2" }],
            shotCount: 2,
          },
          nextAction: "await_user",
        };
      }),
      isAppOpen: () => true,
      getAuthenticatedClient: () => "codex",
      getLocale: () => "en",
    };
    const protocol = createMcpProtocol(transport);
    const next = () => queue.length ? Promise.resolve(queue.shift()!) : new Promise<Record<string, unknown>>((resolve) => waiters.push(resolve));
    const call = async (id: number, method: string, params?: Record<string, unknown>) => {
      protocol.handleIncoming({ jsonrpc: "2.0", id, method, params });
      return next();
    };
    try {
      await call(1, "initialize", { protocolVersion: "2025-11-25", capabilities: { elicitation: {} }, clientInfo: { name: "Codex", version: "1" } });
      const response = await call(2, "tools/call", {
        name: "nomi_operation_gate",
        arguments: { phase: "request", leaseHandle: "lease-1", operationId: "op-fast" },
      });
      expect(response.result).toMatchObject({
        structuredContent: {
          nomiOutcome: {
            operationId: "op-fast",
            projectId: "project-1",
            nextAction: "await_user",
            canvasLanding: { state: "placed", shotCount: 2, edges: [{ anchorNodeId: "node-1", shotNodeId: "node-2" }] },
          },
        },
        content: [{ type: "text", text: expect.stringContaining("op-fast") }],
      });
      expect(queue.some((frame) => frame.method === "elicitation/create")).toBe(false);
    } finally {
      protocol.dispose();
    }
  });

  it("allows delayed confirm after 95 seconds without timing out or expiring the pending spend card", async () => {
    vi.useFakeTimers();
    const baseMs = Date.parse(NOW);
    vi.setSystemTime(baseMs);
    const root = tempRoot();
    const harness = createHarness(root, () => new Date(Date.now()).toISOString());
    const run = await seedTwoShotDraft(harness, "op-delayed", "codex");
    const card = projectPendingSpendConfirm(run)!;
    expect(card).toBeDefined();

    await vi.advanceTimersByTimeAsync(95_000);
    const result = await harness.actions.handOverShots({
      projectId: "project-1",
      operationId: "op-delayed",
      quoteId: card.quoteId,
      presentationId: card.presentationId,
      presentationEpoch: card.presentationEpoch,
      planVersion: card.planVersion,
      handOverRevision: card.handOverRevision,
      shotIds: ["shot-1", "shot-2"],
    });
    expect(result).toEqual({ ok: true, code: "handed_over" });
    expect(harness.handOver).toHaveBeenCalledWith({
      projectId: "project-1",
      runId: "op-delayed",
      shotIds: ["shot-1", "shot-2"],
      by: "gesture",
    });
  });

  it("cancel (×) closes the card, leaves draft nodes untouched, and triggers zero spend", async () => {
    const root = tempRoot();
    const harness = createHarness(root);
    const run = await seedTwoShotDraft(harness, "op-cancel", "codex");
    const card = projectPendingSpendConfirm(run)!;

    const cancelled = await harness.actions.discardPendingSpend({
      projectId: "project-1",
      operationId: "op-cancel",
      quoteId: card.quoteId,
      presentationId: card.presentationId,
      presentationEpoch: card.presentationEpoch,
      planVersion: card.planVersion,
    });
    expect(cancelled).toMatchObject({ ok: true, code: "discarded" });
    expect(harness.handOver).not.toHaveBeenCalled();

    const after = harness.owner.readFull("project-1", "op-cancel");
    expect(after.generationPlan?.state).toBe("draft");
    expect(after.generationPlan?.shots?.map((s) => s.nodeId)).toEqual(["node-1", "node-2"]);
    expect(after.generationPlan?.presentations?.at(-1)?.closed?.by).toBe("user_closed");
    expect(projectPendingSpendConfirm(after)).toBeUndefined();
  });

  it("itemized uncheck only hands over the remaining checked shot", async () => {
    const root = tempRoot();
    const harness = createHarness(root);
    const run = await seedTwoShotDraft(harness, "op-uncheck", "codex");
    const card = projectPendingSpendConfirm(run)!;

    const removed = await harness.actions.removeShot({
      projectId: "project-1",
      operationId: "op-uncheck",
      quoteId: card.quoteId,
      presentationId: card.presentationId,
      presentationEpoch: card.presentationEpoch,
      planVersion: card.planVersion,
      shotId: "shot-2",
    });
    expect(removed).toEqual({ ok: true, code: "shot_removed" });

    const afterRemove = projectPendingSpendConfirm(harness.owner.readFull("project-1", "op-uncheck"))!;
    expect(afterRemove.shots.find((s) => s.shotId === "shot-2")?.offer).toBe("removed");

    const blocked = await harness.actions.handOverShots({
      projectId: "project-1",
      operationId: "op-uncheck",
      quoteId: afterRemove.quoteId,
      presentationId: afterRemove.presentationId,
      presentationEpoch: afterRemove.presentationEpoch,
      planVersion: afterRemove.planVersion,
      handOverRevision: afterRemove.handOverRevision,
      shotIds: ["shot-1", "shot-2"],
    });
    expect(blocked.ok).toBe(false);
    expect(harness.handOver).not.toHaveBeenCalled();

    const allowed = await harness.actions.handOverShots({
      projectId: "project-1",
      operationId: "op-uncheck",
      quoteId: afterRemove.quoteId,
      presentationId: afterRemove.presentationId,
      presentationEpoch: afterRemove.presentationEpoch,
      planVersion: afterRemove.planVersion,
      handOverRevision: afterRemove.handOverRevision,
      shotIds: ["shot-1"],
    });
    expect(allowed).toEqual({ ok: true, code: "handed_over" });
    expect(harness.handOver).toHaveBeenCalledTimes(1);
    expect(harness.handOver).toHaveBeenCalledWith({
      projectId: "project-1",
      runId: "op-uncheck",
      shotIds: ["shot-1"],
      by: "gesture",
    });
  });

  it("handleReadOperation projects all four D2 Step 3 draft presentation lifecycle states and retries", () => {
    const lease = { projectId: "project-1" } as ProjectLeaseV2;
    const baseOp = {
      operationId: "op-read-states",
      projectId: "project-1",
      candidate: shotCandidate("shot-1", "test"),
      state: "draft" as const,
      updatedAt: NOW,
    };
    const deps = (overrides: Partial<GenerationPlanningCallDependencies> = {}) => overrides as GenerationPlanningCallDependencies;

    // 1. Open presentation -> awaiting_user / await_user
    expect(handleReadOperation(deps(), {
      ...baseOp,
      presentations: [{ shotIds: ["shot-1"], openedAt: NOW, fromGate: 0 }],
    }, lease, baseOp.operationId)).toMatchObject({ executionState: "awaiting_user", nextAction: "await_user" });

    // 2. Closed with 0 handOvers -> not_started / present
    expect(handleReadOperation(deps(), {
      ...baseOp,
      presentations: [{ shotIds: ["shot-1"], openedAt: NOW, fromGate: 0, closed: { at: NOW, by: "user_closed" } }],
    }, lease, baseOp.operationId)).toMatchObject({ executionState: "not_started", nextAction: "present" });

    // 3. Closed with unsettled handOver -> submitted / observe
    expect(handleReadOperation(deps(), {
      ...baseOp,
      presentations: [{
        shotIds: ["shot-1"], openedAt: NOW, fromGate: 0, closed: { at: NOW, by: "handed_to_canvas" },
        handOvers: [{ shotId: "shot-1", by: "gesture", at: NOW, canvasRunId: "canvas-1" }],
      }],
    }, lease, baseOp.operationId)).toMatchObject({ executionState: "submitted", nextAction: "observe" });

    // 4a. All settled accepted (no live status port) -> succeeded / view_output
    const settledAccepted = {
      ...baseOp,
      presentations: [{
        shotIds: ["shot-1"], openedAt: NOW, fromGate: 0, closed: { at: NOW, by: "handed_to_canvas" as const },
        handOvers: [
          { shotId: "shot-1", by: "gesture" as const, at: NOW, settled: { at: NOW, outcome: "not_sent" as const } },
          { shotId: "shot-1", by: "gesture" as const, at: NOW, canvasRunId: "canvas-1", settled: { at: NOW, outcome: "accepted" as const } },
        ],
      }],
    };
    expect(handleReadOperation(deps(), settledAccepted, lease, baseOp.operationId)).toMatchObject({ executionState: "succeeded", nextAction: "view_output" });

    // 4b. Live canvasRunStatusOf distinguishes running vs completed vs needs_attention
    expect(handleReadOperation(deps({ canvasRunStatusOf: () => "running" }), settledAccepted, lease, baseOp.operationId))
      .toMatchObject({ executionState: "submitted", nextAction: "observe" });
    expect(handleReadOperation(deps({ canvasRunStatusOf: () => "completed" }), settledAccepted, lease, baseOp.operationId))
      .toMatchObject({ executionState: "succeeded", nextAction: "view_output" });
    expect(handleReadOperation(deps({ canvasRunStatusOf: () => "needs_attention" }), settledAccepted, lease, baseOp.operationId))
      .toMatchObject({ executionState: "needs_attention", nextAction: "review_in_nomi" });

    // 4c. Settled not_sent -> needs_attention / review_in_nomi
    expect(handleReadOperation(deps(), {
      ...baseOp,
      presentations: [{
        shotIds: ["shot-1"], openedAt: NOW, fromGate: 0, closed: { at: NOW, by: "handed_to_canvas" },
        handOvers: [{ shotId: "shot-1", by: "gesture", at: NOW, settled: { at: NOW, outcome: "not_sent" } }],
      }],
    }, lease, baseOp.operationId)).toMatchObject({ executionState: "needs_attention", nextAction: "review_in_nomi" });

    // 5. Unknown handOver outcome surfaces in unknownSubmissionShotLabels and takes priority in handleReadOperation
    const unknownRun: Parameters<typeof unknownSubmissionShotLabels>[0] = {
      jobs: [],
      generationPlan: {
        operationId: "op-unknown",
        state: "draft",
        candidate: shotCandidate("shot-1", "test"),
        updatedAt: NOW,
        presentations: [{
          shotIds: ["shot-1", "shot-2"], openedAt: NOW, fromGate: 0,
          handOvers: [
            { shotId: "shot-1", by: "gesture", at: NOW, settled: { at: NOW, outcome: "unknown" } },
            { shotId: "shot-2", by: "gesture", at: NOW, settled: { at: NOW, outcome: "unknown" } },
            { shotId: "shot-2", by: "gesture", at: NOW, settled: { at: NOW, outcome: "accepted" } },
          ],
        }],
      },
    };
    expect(unknownSubmissionShotLabels(unknownRun)).toEqual(["shot-1"]);
    // 一条说不清，不挡着看见别的条做到哪了。
    expect(handleReadOperation(deps({ unknownShotsOf: () => ["shot-1"] }), settledAccepted, lease, baseOp.operationId))
      .toMatchObject({ unknownShots: ["shot-1"], nextAction: "ask_user_to_check_provider_do_not_generate", batchProgress: { completedShots: [{ shotId: "shot-1" }] } });
  });

  it("reports unsubmittedShots across all presentations without claiming full success", () => {
    const lease = { projectId: "project-1" } as ProjectLeaseV2;
    const makeShot = (shotId: string, opts: { included?: boolean; role?: "anchor" | "shot" } = {}) => ({
      shotId,
      candidate: shotCandidate(shotId, shotId),
      ...opts,
    });
    const baseOp = {
      operationId: "op-partial-handover",
      projectId: "project-1",
      candidate: shotCandidate("shot-1", "test"),
      state: "draft" as const,
      shots: [makeShot("shot-1"), makeShot("shot-2"), makeShot("shot-3")],
      updatedAt: NOW,
    };
    const deps = (statuses: Record<string, string | undefined> = {}) => ({
      canvasRunStatusOf: (_op: unknown, _lease: unknown, runId: string) => statuses[runId],
    }) as GenerationPlanningCallDependencies;
    const accepted = (shotId: string, canvasRunId: string) => ({
      shotId, by: "gesture" as const, at: NOW, canvasRunId, settled: { at: NOW, outcome: "accepted" as const },
    });

    // (a) 3-shot draft: shot-1 completed, shot-2/shot-3 unchecked & card closed
    const partial = handleReadOperation(
      deps({ "c-1": "completed" }),
      {
        ...baseOp,
        presentations: [{
          shotIds: ["shot-1", "shot-2", "shot-3"], openedAt: NOW, fromGate: 0,
          closed: { at: NOW, by: "handed_to_canvas" },
          handOvers: [accepted("shot-1", "c-1")],
        }],
      },
      lease,
      baseOp.operationId,
    ) as Record<string, unknown>;
    expect(partial).toMatchObject({
      executionState: "partial",
      nextAction: "present",
      unsubmittedShots: ["shot-2", "shot-3"],
      notice: "Succeeded: shot-1. Not submitted (still in draft): shot-2, shot-3.",
    });
    expect(isOperationTerminal(partial)).toBe(true);

    // (e) operationOutcome preserves unsubmittedShots, notice, and nextAction without redacting or clobbering
    const projected = operationOutcome("nomi_read", { target: "operation", operationId: baseOp.operationId }, partial, "en");
    expect(projected.outcome).toMatchObject({
      status: "partial",
      nextActions: ["present"],
      unsubmittedShots: ["shot-2", "shot-3"],
      message: "Succeeded: shot-1. Not submitted (still in draft): shot-2, shot-3.",
    });
    expect(projected.text).toContain("partial");
    expect(projected.text).toContain("Succeeded: shot-1. Not submitted (still in draft): shot-2, shot-3.");
    expect(projected.text).toContain("Next · present");
    expect(isOperationTerminal(projected.outcome)).toBe(true);

    // (b) Round 1 hands over shot-1, round 2 hands over shot-2, shot-3 still unsubmitted
    const multiRound = handleReadOperation(
      deps({ "c-1": "completed", "c-2": "completed" }),
      {
        ...baseOp,
        presentations: [
          { shotIds: ["shot-1", "shot-2", "shot-3"], openedAt: NOW, fromGate: 0, closed: { at: NOW, by: "handed_to_canvas" }, handOvers: [accepted("shot-1", "c-1")] },
          { shotIds: ["shot-2", "shot-3"], openedAt: NOW, fromGate: 0, closed: { at: NOW, by: "handed_to_canvas" }, handOvers: [accepted("shot-2", "c-2")] },
        ],
      },
      lease,
      baseOp.operationId,
    ) as Record<string, unknown>;
    expect(multiRound).toMatchObject({
      executionState: "partial",
      nextAction: "present",
      unsubmittedShots: ["shot-3"],
      notice: "Succeeded: shot-1, shot-2. Not submitted (still in draft): shot-3.",
    });

    // Open round 2 still returns awaiting_user / await_user
    expect(handleReadOperation(
      deps({ "c-1": "completed" }),
      {
        ...baseOp,
        presentations: [
          { shotIds: ["shot-1", "shot-2", "shot-3"], openedAt: NOW, fromGate: 0, closed: { at: NOW, by: "handed_to_canvas" }, handOvers: [accepted("shot-1", "c-1")] },
          { shotIds: ["shot-2", "shot-3"], openedAt: NOW, fromGate: 0 },
        ],
      },
      lease,
      baseOp.operationId,
    )).toMatchObject({ executionState: "awaiting_user", nextAction: "await_user" });

    // Round 2 closed with 0 handOvers still preserves round 1 accepted shot-1
    expect(handleReadOperation(
      deps({ "c-1": "completed" }),
      {
        ...baseOp,
        presentations: [
          { shotIds: ["shot-1", "shot-2", "shot-3"], openedAt: NOW, fromGate: 0, closed: { at: NOW, by: "handed_to_canvas" }, handOvers: [accepted("shot-1", "c-1")] },
          { shotIds: ["shot-2", "shot-3"], openedAt: NOW, fromGate: 0, closed: { at: NOW, by: "user_closed" } },
        ],
      },
      lease,
      baseOp.operationId,
    )).toMatchObject({ executionState: "partial", nextAction: "present", unsubmittedShots: ["shot-2", "shot-3"] });

    // (c) All 3 shots accepted & completed across rounds -> succeeded / view_output, no unsubmittedShots
    const allDone = handleReadOperation(
      deps({ "c-1": "completed", "c-2": "completed", "c-3": "completed" }),
      {
        ...baseOp,
        presentations: [
          { shotIds: ["shot-1", "shot-2", "shot-3"], openedAt: NOW, fromGate: 0, closed: { at: NOW, by: "handed_to_canvas" }, handOvers: [accepted("shot-1", "c-1")] },
          { shotIds: ["shot-2", "shot-3"], openedAt: NOW, fromGate: 0, closed: { at: NOW, by: "handed_to_canvas" }, handOvers: [accepted("shot-2", "c-2"), accepted("shot-3", "c-3")] },
        ],
      },
      lease,
      baseOp.operationId,
    ) as Record<string, unknown>;
    expect(allDone).toMatchObject({ executionState: "succeeded", nextAction: "view_output" });
    expect(allDone).not.toHaveProperty("unsubmittedShots");
    expect(allDone).not.toHaveProperty("notice");

    // (d) Excluded shot (included: false) and anchor shots follow included semantics
    const withExcludedAndAnchor = handleReadOperation(
      deps({ "c-1": "completed", "c-3": "completed" }),
      {
        ...baseOp,
        shots: [
          makeShot("anchor-1", { role: "anchor", included: true }),
          makeShot("anchor-off", { role: "anchor", included: false }),
          makeShot("shot-1"),
          makeShot("shot-2", { included: false }),
          makeShot("shot-3"),
        ],
        presentations: [{
          shotIds: ["anchor-1", "shot-1", "shot-3"], openedAt: NOW, fromGate: 0,
          closed: { at: NOW, by: "handed_to_canvas" },
          handOvers: [accepted("shot-1", "c-1"), accepted("shot-3", "c-3")],
        }],
      },
      lease,
      baseOp.operationId,
    ) as Record<string, unknown>;
    expect(withExcludedAndAnchor).toMatchObject({
      executionState: "partial",
      nextAction: "present",
      unsubmittedShots: ["anchor-1"],
    });

    // !allSucceeded + unsubmittedShots surfaces both needs_attention and unsubmittedShots/notice
    const failedPlusUnsubmitted = handleReadOperation(
      deps({ "c-1": "failed" }),
      {
        ...baseOp,
        presentations: [{
          shotIds: ["shot-1", "shot-2", "shot-3"], openedAt: NOW, fromGate: 0,
          closed: { at: NOW, by: "handed_to_canvas" },
          handOvers: [
            accepted("shot-1", "c-1"),
            { shotId: "shot-2", by: "gesture", at: NOW, settled: { at: NOW, outcome: "not_sent" } },
          ],
        }],
      },
      lease,
      baseOp.operationId,
    ) as Record<string, unknown>;
    expect(failedPlusUnsubmitted).toMatchObject({
      executionState: "needs_attention",
      nextAction: "review_in_nomi",
      unsubmittedShots: ["shot-2", "shot-3"],
      notice: "Not submitted (still in draft): shot-2, shot-3.",
    });
  });

  it("handles Mac1 re-entry: open card stays single, in-flight unchanged returns observe, edited content refuses, and duplicate create notifies non-blockingly", async () => {
    const root = tempRoot();
    const repository = createProductionRunRepository({
      projectDirResolver: (projectId) => (projectId === "project-1" ? root : null),
      now: () => NOW,
    });
    const owner = {
      createGenerationDraft: repository.createGenerationDraft,
      readFull: (projectId: string, runId: string) => {
        const run = repository.read(projectId, runId);
        if (!run) throw new ProductionRunNotFoundError();
        return run;
      },
      command: (projectId: string, runId: string, command: Parameters<typeof repository.execute>[2]) =>
        repository.execute(projectId, runId, command),
    };
    const operations = createProductionGenerationOperationStore(owner as never, {
      listRuns: (projectId) => repository.listRuns(projectId),
    });
    const vendorSubmits = vi.fn();
    const handOverToCanvas = {
      handOver: vi.fn(async (input: { projectId: string; runId: string; shotIds: readonly string[]; by: "gesture" | "policy" }) => {
        const current = owner.readFull(input.projectId, input.runId);
        await owner.command(input.projectId, input.runId, {
          commandId: `generation.handover:${input.runId}:${current.revision}`,
          expectedRevision: current.revision,
          type: "generation.handover",
          payload: { shotIds: [...input.shotIds], by: input.by },
          issuedAt: NOW,
        });
        vendorSubmits(input.runId, [...input.shotIds]);
      }),
      outcome: () => ({ accepted: [], pending: [], failed: [] }),
      waitForSettlement: async () => ({ accepted: [], pending: [], failed: [] }),
    };

    const leaseAuthority = createProjectLeaseAuthority({
      macKey: "reentry-key",
      keyId: "reentry-v1",
      store: createProjectLeaseStore({ filePath: path.join(root, "leases.json"), macKey: "reentry-store", keyId: "reentry-store-v1", now: () => NOW }),
      verifyProjectIdentity: async () => ({ projectId: "project-1", immutableProjectUuid: "uuid-1", projectGeneration: 1, canonicalRootDigest: "digest-1" }),
      now: () => NOW,
    });
    const connection = { authenticatedClient: "codex" as const, principal: "mcp:codex" as const, sessionId: "mcp-session:reentry", connectionNonce: "nonce-1" };
    const projectSession = {
      authority: createProjectSessionAuthority({
        leaseAuthority,
        resolveProjectSelection: async () => ({ projectId: "project-1", immutableProjectUuid: "uuid-1", projectGeneration: 1, canonicalRootDigest: "digest-1", manifestDigest: "manifest-1" }),
      }),
      connection,
    };
    const selection = leaseAuthority.issueSelectionHandle({
      projectId: "project-1",
      immutableProjectUuid: "uuid-1",
      projectGeneration: 1,
      canonicalRootDigest: "digest-1",
      manifestDigest: "manifest-1",
      scopeSet: ["generation:create", "generation:plan", "generation:read"],
    }, connection);
    const { token: leaseHandle } = await leaseAuthority.issueLease(selection.token, connection);

    const ctx: DispatchContext = {
      origin: { host: "semantic-mcp" },
      projectSession,
      productionRuns: owner as unknown as DispatchContext["productionRuns"],
      approvalPolicy: () => ({ mode: "request" }),
      handOverToCanvas,
      generationPlanning: issueGenerationPlanningForTest(async ({ capability, params, lease, approvalPolicy }: {
        capability: string;
        params: Record<string, unknown>;
        lease?: ProjectLeaseV2;
        approvalPolicy?: import("../shared/agentCapabilities/capabilityApprovalPolicy").ProjectAgentApprovalPolicy;
      }) => {
        if (capability === "present") {
          const op = await operations.present(lease!.projectId, String(params.operationId), NOW, params.shotIds, undefined, approvalPolicy);
          return { operation: op, operationId: op.operationId, projectId: lease!.projectId, nextAction: "await_user" };
        }
        return undefined;
      }),
    } as unknown as DispatchContext;

    // Case 1: Card open, same operationId re-enters present -> still 1 open card, 0 vendor submits
    const op1 = await operations.create({
      operationId: "op-case-1", projectId: "project-1", candidate: shotCandidate("cand-1", "Sunset harbour"), now: NOW, origin: { host: "semantic-mcp" },
    });
    await dispatchSemanticGeneration("nomi_present_generation_plan", { projectId: "project-1", leaseHandle, operationId: op1.operationId }, ctx);
    await dispatchSemanticGeneration("nomi_present_generation_plan", { projectId: "project-1", leaseHandle, operationId: op1.operationId }, ctx);
    expect(projectPendingSpendConfirm(owner.readFull("project-1", op1.operationId))).toBeDefined();
    expect(vendorSubmits).not.toHaveBeenCalled();

    // Case 2: User clicked Generate (in flight), same operationId re-enters present unchanged -> observe, 0 extra submits
    await handOverToCanvas.handOver({ projectId: "project-1", runId: op1.operationId, shotIds: ["cand-1"], by: "gesture" });
    expect(vendorSubmits).toHaveBeenCalledTimes(1);
    const observed = await dispatchSemanticGeneration("nomi_present_generation_plan", { projectId: "project-1", leaseHandle, operationId: op1.operationId }, ctx);
    expect(observed).toEqual({
      operationId: op1.operationId,
      projectId: "project-1",
      shots: ["cand-1"],
      nextAction: "observe",
    });
    expect(vendorSubmits).toHaveBeenCalledTimes(1);

    // Case 2b: Content edited after handover (same frozen timestamp!) -> MUST NOT return observe (rethrows GenerationScopeRefusal)
    await operations.patch("project-1", op1.operationId, { prompt: "Sunset harbour edited" }, NOW, "cand-1");
    await expect(dispatchSemanticGeneration("nomi_present_generation_plan", { projectId: "project-1", leaseHandle, operationId: op1.operationId }, ctx))
      .rejects.toThrow(GenerationScopeRefusal);

    // Case 2c: Legacy presentation lacking shotRevisions fails closed (rethrows GenerationScopeRefusal)
    const opLegacy = await operations.create({
      operationId: "op-legacy-reentry", projectId: "project-1", candidate: shotCandidate("cand-leg", "No snapshot"), now: NOW, origin: { host: "semantic-mcp" },
    });
    await operations.present("project-1", opLegacy.operationId, NOW, undefined);
    await handOverToCanvas.handOver({ projectId: "project-1", runId: opLegacy.operationId, shotIds: ["cand-leg"], by: "gesture" });
    await expect(dispatchSemanticGeneration("nomi_present_generation_plan", { projectId: "project-1", leaseHandle, operationId: opLegacy.operationId }, {
      ...ctx,
      productionRuns: {
        ...owner,
        readFull: (projectId: string, runId: string) => {
          const run = owner.readFull(projectId, runId);
          if (runId === opLegacy.operationId && run.generationPlan?.presentations?.length) {
            return {
              ...run,
              generationPlan: {
                ...run.generationPlan,
                presentations: run.generationPlan.presentations.map(({ shotRevisions: _, ...rest }) => rest),
              },
            };
          }
          return run;
        },
      } as unknown as DispatchContext["productionRuns"],
    })).rejects.toThrow(GenerationScopeRefusal);

    // Case 3: direct (full_auto) ON -> back-to-back & concurrent retry submit only once per shot
    vendorSubmits.mockClear();
    const directCtx: DispatchContext = { ...ctx, approvalPolicy: () => ({ mode: "direct" }), trustedHosts: () => ["semantic-mcp"] };
    const opAuto = await operations.create({
      operationId: "op-direct-1", projectId: "project-1", candidate: shotCandidate("cand-auto-1", "Snowy temple"), now: NOW,
      origin: { host: "semantic-mcp" }, policySnapshot: { mode: "direct" },
    });
    await dispatchSemanticGeneration("nomi_present_generation_plan", { projectId: "project-1", leaseHandle, operationId: opAuto.operationId }, directCtx);
    const autoReentry = await dispatchSemanticGeneration("nomi_present_generation_plan", { projectId: "project-1", leaseHandle, operationId: opAuto.operationId }, directCtx);
    expect(autoReentry).toMatchObject({ operationId: opAuto.operationId, nextAction: "observe", shots: ["cand-auto-1"] });
    const concurrentRetries = await Promise.all([
      dispatchSemanticGeneration("nomi_present_generation_plan", { projectId: "project-1", leaseHandle, operationId: opAuto.operationId }, directCtx),
      dispatchSemanticGeneration("nomi_present_generation_plan", { projectId: "project-1", leaseHandle, operationId: opAuto.operationId }, directCtx),
    ]);
    for (const res of concurrentRetries) {
      expect(res).toMatchObject({ operationId: opAuto.operationId, nextAction: "observe", shots: ["cand-auto-1"] });
    }
    expect(vendorSubmits).toHaveBeenCalledTimes(1);

    // 外部助手在等落画布的那几秒里走了：一镜都不交，出价退回给人，按取消回（不说「没发送」，也不说「已经开始」）。
    vendorSubmits.mockClear();
    const opGone = await operations.create({
      operationId: "op-direct-gone", projectId: "project-1", candidate: shotCandidate("cand-gone", "Frozen river"), now: NOW,
      origin: { host: "semantic-mcp" }, policySnapshot: { mode: "direct" },
    });
    const caller = new AbortController();
    const returnedToUser = vi.fn();
    await expect(dispatchSemanticGeneration("nomi_present_generation_plan", { projectId: "project-1", leaseHandle, operationId: opGone.operationId }, {
      ...directCtx, signal: caller.signal, markPolicyDecisionFailed: returnedToUser,
      draftLanding: async () => { caller.abort(); return { state: "not_placed", reason: "not_landed" }; },
    } as DispatchContext)).rejects.toMatchObject({ code: "capability_cancelled" });
    expect(returnedToUser).toHaveBeenCalledTimes(1);
    expect(vendorSubmits).not.toHaveBeenCalled();

    // Case 3b: Two separate create calls with identical params while first is generating -> both created, second carries non-blocking notice
    const opAuto2 = await operations.create({
      operationId: "op-direct-2", projectId: "project-1", candidate: shotCandidate("cand-auto-2", "Snowy temple"), now: NOW,
      origin: { host: "semantic-mcp" },
    });
    expect(opAuto2.operationId).not.toBe(opAuto.operationId);
    const duplicateRunId = operations.findGeneratingDuplicate!("project-1", opAuto2);
    expect(duplicateRunId).toBe(opAuto.operationId);
    const receipt = buildCreatedDraftReceipt({ operation: opAuto2, namesReceipt: {}, deviations: [], duplicateRunId });
    expect(receipt.notice).toBe(desktopT("operation.duplicateGenerating", { operationId: opAuto.operationId }));

    // Different content -> no duplicate notice
    const opDiff = await operations.create({
      operationId: "op-diff", projectId: "project-1", candidate: shotCandidate("cand-diff", "Sunny beach"), now: NOW,
      origin: { host: "semantic-mcp" },
    });
    expect(operations.findGeneratingDuplicate!("project-1", opDiff)).toBeUndefined();

    // Cancelled run -> no duplicate notice
    const opCancelled = await operations.create({
      operationId: "op-cancelled", projectId: "project-1", candidate: shotCandidate("cand-c", "Mountain lake"), now: NOW,
      origin: { host: "semantic-mcp" },
    });
    await operations.cancel("project-1", opCancelled.operationId, NOW);
    const opAfterCancel = await operations.create({
      operationId: "op-after-cancel", projectId: "project-1", candidate: shotCandidate("cand-ac", "Mountain lake"), now: NOW,
      origin: { host: "semantic-mcp" },
    });
    expect(operations.findGeneratingDuplicate!("project-1", opAfterCancel)).toBeUndefined();
  });
});
