import { describe, expect, it } from "vitest";

import { anchorCheckpointGateId, buildAnchorCheckpointGate, currentAnchorCheckpointGate, gateDecisionLapsed, isAnchorCheckpointGate } from "./anchorCheckpoint";
import { productionGenerationJobId } from "./productionGenerationAuthorization";
import { applyProductionCommand } from "./productionRunReducer";
import type { ProductionJob, ProductionRun } from "./productionRunTypes";

const NOW = "2026-08-25T00:00:00.000Z";

describe("P4 S4 anchor checkpoint gate", () => {
  it("derives a stable per-run gate id and recognizes its own gates", () => {
    const gate = buildAnchorCheckpointGate({ runId: "op-1", planHash: "h", anchorJobIds: ["a1"], now: NOW });
    expect(gate.gateId).toBe(anchorCheckpointGateId("op-1", ["a1"]));
    expect(gate.scope).toBe("anchor_checkpoint");
    expect(gate.status).toBe("waiting");
    expect(isAnchorCheckpointGate(gate)).toBe(true);
    // A budget gate is NOT an anchor checkpoint.
    expect(isAnchorCheckpointGate({ gateId: "gate-contract-v1", scope: "budget_envelope" })).toBe(false);
  });

  it("carries anchor jobIds and human (sanitizer-safe) copy with no internal terms", () => {
    const gate = buildAnchorCheckpointGate({ runId: "op-1", planHash: "h", anchorJobIds: ["a1", "a2"], now: NOW });
    expect(gate.jobIds).toEqual(["a1", "a2"]);
    for (const banned of ["锚", "封存", "物化", "合同"]) {
      expect(gate.title.includes(banned)).toBe(false);
      expect(gate.summary.includes(banned)).toBe(false);
    }
  });

  it("does NOT authorize budget when approved (it is a free quality gate, not a spend gate)", () => {
    // Approving the checkpoint through the reducer must not touch the budget — the scope is
    // anchor_checkpoint, and only budget_envelope decisions authorize the ledger (repository guard).
    const gate = buildAnchorCheckpointGate({ runId: "op-1", planHash: "plan-hash", anchorJobIds: ["a1"], now: NOW });
    const run: ProductionRun = {
      schemaVersion: 1, runId: "op-1", projectId: "project-1", revision: 3,
      status: "running", stageId: "generate", playbook: { name: "generation.single-shot", version: "1.0.0" },
      origin: { host: "semantic-mcp" },
      policy: { trustedHosts: [], allowedProviders: [], allowedModels: [], maxSpend: 10, maxAttemptsPerJob: 2, minimizeUploads: true },
      budget: { currency: "CNY", authorized: 0, reserved: 0, actual: 0, unsettled: 0, unknownInFlight: 0 },
      planVersion: 1, snapshotCursor: 3, stages: [], gates: [gate], jobs: [], artifacts: [],
      createdAt: NOW, updatedAt: NOW,
    };
    const effect = applyProductionCommand(run, {
      commandId: "decide-checkpoint", expectedRevision: 3, type: "gate.decide",
      payload: { gateId: gate.gateId, status: "approved" }, issuedAt: NOW,
    }, NOW);
    // The reducer marks the gate approved but never mutates the budget (that is the repository's
    // budget_envelope-only branch, exercised in the scheduler integration test).
    expect(effect.run.gates.find((g) => g.gateId === gate.gateId)?.status).toBe("approved");
    expect(effect.run.budget).toEqual(run.budget);
  });
});

it("看形象的门不会过期，花钱的门过了时限（或时限写坏了）就不能再点", () => {
  const look = buildAnchorCheckpointGate({ runId: "op-1", planHash: "h", anchorJobIds: ["a1"], now: NOW });
  const at = Date.parse(look.expiresAt);
  expect(gateDecisionLapsed(look, at + 30 * 24 * 60 * 60 * 1000)).toBe(false);
  const spend = { scope: "budget_envelope" as const, expiresAt: look.expiresAt };
  expect(gateDecisionLapsed(spend, at - 1)).toBe(false);
  expect(gateDecisionLapsed(spend, at)).toBe(true);
  expect(gateDecisionLapsed({ ...spend, expiresAt: "invalid" }, at - 1)).toBe(true);
  expect(gateDecisionLapsed(spend, Number.NaN)).toBe(true);
});

it("isolates quality approval between batches of the same run", () => {
  const first = buildAnchorCheckpointGate({ runId: "op-1", planHash: "batch-1", anchorJobIds: ["a1"], now: NOW });
  const second = buildAnchorCheckpointGate({ runId: "op-1", planHash: "batch-2", anchorJobIds: ["a2"], now: NOW });
  expect(second.gateId).not.toBe(first.gateId);
});

it("reuses the prior ready anchor checkpoint gate when a rework attempt was rejected before submission", () => {
  const hash = "a".repeat(64);
  const job1Id = productionGenerationJobId("op-1", hash, 1, "anchor-1");
  const job2Id = productionGenerationJobId("op-1", hash, 2, "anchor-1");
  const baseJob = (jobId: string, attempt: number, status: ProductionJob["status"], errorCode?: string): ProductionJob => ({
    jobId, stageId: "generate", status, attempt, provider: "apimart", model: "image-model",
    idempotencyKey: `idem-${attempt}`, metadata: { shotId: "anchor-1" },
    ...(errorCode ? { errorCode } : {}), createdAt: NOW, updatedAt: NOW,
  });
  const gate = buildAnchorCheckpointGate({ runId: "op-1", planHash: "batch-1", anchorJobIds: [job1Id], now: NOW });
  const candidate = {
    candidateId: "anchor-1", revision: 1, moduleId: "generation.single-shot", providerId: "apimart",
    modelId: "image-model", mode: "text-to-image", prompt: "hero", parameters: {}, references: [],
  };
  const contract = {
    schemaVersion: 1 as const, candidateId: "anchor-1", candidateRevision: 1, moduleId: "generation.single-shot",
    moduleVersion: "1.0.0", providerId: "apimart", modelId: "image-model", mode: "text-to-image",
    prompt: "hero", parameters: {}, references: [], contractHash: hash, warnings: [],
  };
  const makeRun = (jobs: ProductionJob[]): ProductionRun => ({
    schemaVersion: 1, runId: "op-1", projectId: "project-1", revision: 3,
    status: "running", stageId: "generate", playbook: { name: "generation.single-shot", version: "1.0.0" },
    origin: { host: "semantic-mcp" },
    policy: { trustedHosts: [], allowedProviders: [], allowedModels: [], maxSpend: 10, maxAttemptsPerJob: 2, minimizeUploads: true },
    budget: { currency: "CNY", authorized: 0, reserved: 0, actual: 0, unsettled: 0, unknownInFlight: 0 },
    planVersion: 1, snapshotCursor: 3, stages: [], gates: [gate], jobs, artifacts: [],
    generationPlan: {
      operationId: "op-1", state: "submitted", candidate, contract,
      shots: [{ shotId: "anchor-1", role: "anchor", attemptCount: 2, candidate, contract, updatedAt: NOW }],
      updatedAt: NOW,
    },
    createdAt: NOW, updatedAt: NOW,
  });

  expect(currentAnchorCheckpointGate(makeRun([
    baseJob(job1Id, 1, "ready"),
    baseJob(job2Id, 2, "detached", "production_gate_rejected"),
  ]))?.gateId).toBe(gate.gateId);

  expect(currentAnchorCheckpointGate(makeRun([
    baseJob(job1Id, 1, "ready"),
    baseJob(job2Id, 2, "detached", "canvas_detached"),
  ]))).toBeUndefined();

  expect(currentAnchorCheckpointGate(makeRun([
    baseJob(job1Id, 1, "ready"),
    baseJob(job2Id, 2, "authorized"),
  ]))).toBeUndefined();
});
