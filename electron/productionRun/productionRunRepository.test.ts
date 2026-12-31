import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  ProductionRunRevisionConflictError,
  createProductionRunRepository,
} from "./productionRunRepository";
import { withUnreadableRunDirectory } from "../../tests/fixtures/unreadableRunDirectory";
import { productionRunPaths, productionRunsRoot } from "./productionRunPaths";
import { createProductionRunLock } from "./productionRunLock";
import { markCanvasRunOpen, openCanvasRuns } from "./canvasShotRunIndex";

let root = "";

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "nomi-production-run-"));
});

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

function repository() {
  return createProductionRunRepository({
    projectDirResolver: (projectId) => (projectId === "project-1" ? root : null),
    now: () => "2026-08-08T08:00:00.000Z",
  });
}

// create 要求 playbook 已登记 + 带 brief（否则造不出可推进的 Run，见 productionPlaybooks.ts）。
// 起草会写 2 条事件（run.created + gate.waiting），所以下面的游标断言都从 2 起步。
function createRun() {
  return repository().create({
    runId: "run-1",
    projectId: "project-1",
    playbook: { name: "brand.promo", version: "1.0.0" },
    origin: { host: "codex" },
    brief: { goal: "repository fixture" },
  });
}

function generationCandidate() {
  return {
    candidateId: "candidate-1",
    revision: 1,
    moduleId: "generation.single-shot",
    providerId: "fixture-provider",
    modelId: "fixture-model",
    mode: "text-to-image",
    prompt: "A paper boat",
    parameters: {},
    references: [],
  };
}

describe("ProductionRunRepository", () => {
  it("only lists a canvas job while it needs reconciliation and sends its removal", () => {
    const repo = repository();
    const listener = vi.fn();
    const stop = repo.onListChange(listener);
    const projectId = "project-1";
    const runId = "canvas-1";
    const issuedAt = "2026-08-08T08:00:00.000Z";
    markCanvasRunOpen(root, runId, "node");
    repo.createGenerationDraft({ projectId, operationId: runId, origin: { host: "nomi" }, candidate: generationCandidate() });
    expect(listener).not.toHaveBeenCalled();
    repo.execute(projectId, runId, {
      type: "job.add", expectedRevision: 0, commandId: "add", issuedAt,
      payload: { job: { jobId: "job", status: "submission_unknown" } },
    });
    expect(listener).toHaveBeenLastCalledWith({ type: "upsert", summary: repo.list(projectId)[0] });
    repo.execute(projectId, runId, {
      type: "job.status", expectedRevision: 1, commandId: "settle", issuedAt,
      payload: { jobId: "job", status: "needs_attention" },
    });
    expect(repo.list(projectId)).toEqual([]);
    expect(listener).toHaveBeenLastCalledWith({ type: "deleted", projectId, runId, revision: 2 });
    stop();
  });

  it("publishes the list projection for creates and committed commands, never for replays or failed writes", () => {
    const repo = repository();
    const listener = vi.fn();
    const stop = repo.onListChange(listener);
    const projectId = "project-1";
    const origin = { host: "nomi" };
    repo.create({ projectId, runId: "run", origin, playbook: { name: "brand.promo", version: "1" }, brief: { goal: "demo" } });
    repo.createGenerationDraft({ projectId, operationId: "draft", origin, candidate: generationCandidate() });
    expect(listener.mock.calls.map(([event]) => event.summary)).toEqual(["run", "draft"].map(id =>
      repo.list(projectId).find(item => item.runId === id)));
    const command = (status: string, reason?: string) => ({
      commandId: status, type: "run.status" as const, payload: { status, reason }, issuedAt: "2026-08-08T08:00:00.000Z",
    });
    const running = { ...command("running"), expectedRevision: 0 };
    repo.execute(projectId, "run", running);
    const batch = [command("needs_attention", "failed"), command("cancelled", "user_cancelled")];
    repo.executeBatch(projectId, "run", 1, batch);
    repo.execute(projectId, "run", running);
    repo.executeBatch(projectId, "run", 1, batch);
    expect(() => repo.execute(projectId, "run", { ...command("completed"), expectedRevision: 0 })).toThrow();
    repo.executeBatch(projectId, "draft", 0, [command("running"), command("completed")]);
    expect(listener.mock.calls.map(([event]) => event.summary.status)).toEqual([
      "awaiting_direction", "draft", "running", "needs_attention", "cancelled", "running", "completed",
    ]);
    stop();
    repo.createGenerationDraft({ projectId, operationId: "after", origin, candidate: generationCandidate() });
    expect(listener).toHaveBeenCalledTimes(7);
  });

  it("creates and reads a checksummed run snapshot", () => {
    const created = createRun();

    expect(created).toMatchObject({ runId: "run-1", revision: 0, status: "awaiting_direction", snapshotCursor: 2 });
    expect(repository().read("project-1", "run-1")).toEqual(created);
    expect(repository().list("project-1")).toHaveLength(1);
  });

  it("creates a single-shot generation draft in the same durable Run owner", () => {
    const created = repository().createGenerationDraft({
      operationId: "op-1",
      projectId: "project-1",
      origin: { host: "semantic-mcp" },
      candidate: generationCandidate(),
    });

    expect(created).toMatchObject({
      runId: "op-1",
      playbook: { name: "generation.single-shot" },
      status: "draft",
      gates: [],
      generationPlan: { operationId: "op-1", state: "draft", candidate: { revision: 1 } },
    });
    expect(repository().read("project-1", "op-1")).toEqual(created);
    expect(repository().list("project-1")).toHaveLength(1);
  });

  it("projects only the plan's presence facts into the list, never its candidates or contract", () => {
    const candidate = { ...generationCandidate(), references: [] };
    repository().createGenerationDraft({
      operationId: "op-hidden", projectId: "project-1", origin: { host: "nomi" }, candidate, cardHidden: true,
    });
    repository().createGenerationDraft({
      operationId: "op-shown", projectId: "project-1", origin: { host: "nomi" }, candidate,
    });
    createRun();

    const byId = new Map(repository().list("project-1").map((summary) => [summary.runId, summary]));
    expect(byId.get("op-hidden")?.generationPlan).toEqual({ state: "draft", cardHidden: true });
    expect(byId.get("op-shown")?.generationPlan).toEqual({ state: "draft" });
    expect(byId.get("run-1")).not.toHaveProperty("generationPlan");
    expect(byId.get("op-shown")).not.toHaveProperty("jobs");
  });

  it("serializes mutations with revision CAS and monotonic cursors", () => {
    createRun();
    const first = repository().execute("project-1", "run-1", {
      commandId: "cmd-1",
      expectedRevision: 0,
      type: "run.status",
      payload: { status: "running" },
      issuedAt: "2026-08-08T08:00:00.000Z",
    });

    expect(first.run).toMatchObject({ revision: 1, status: "running", snapshotCursor: 3 });
    expect(first.events.map((event) => event.cursor)).toEqual([3]);
    expect(() =>
      repository().execute("project-1", "run-1", {
        commandId: "cmd-stale",
        expectedRevision: 0,
        type: "run.status",
        payload: { status: "cancelled", reason: "user_cancelled" },
        issuedAt: "2026-08-08T08:00:00.000Z",
      }),
    ).toThrow(ProductionRunRevisionConflictError);
  });

  // 一次落盘多条命令（发动机收敛第一刀第 3 步的性能尾巴）：盘上的形状必须与逐条执行逐字相同（旧版本照样读写，回滚安全）。
  it("a command batch lands exactly what the same commands executed one by one would, in one append", () => {
    const commands = [
      { commandId: "batch-a", type: "run.stage", payload: { stageId: "plan" }, issuedAt: "2026-08-08T08:00:00.000Z" },
      { commandId: "batch-b", type: "run.status", payload: { status: "running" }, issuedAt: "2026-08-08T08:00:00.000Z" },
    ];
    createRun();
    const batched = repository().executeBatch("project-1", "run-1", 0, commands);
    const batchedEvents = repository().readEvents("project-1", "run-1");
    const batchedCommands = fs.readFileSync(productionRunPaths(root, "run-1").commands, "utf8");

    fs.rmSync(root, { recursive: true, force: true });
    fs.mkdirSync(root, { recursive: true });
    createRun();
    repository().execute("project-1", "run-1", { ...commands[0], expectedRevision: 0 });
    const single = repository().execute("project-1", "run-1", { ...commands[1], expectedRevision: 1 });
    const singleEvents = repository().readEvents("project-1", "run-1");

    expect(batched.map((result) => result.run.revision)).toEqual([1, 2]);
    expect(batched.at(-1)!.run).toEqual(single.run);
    const strip = (events: typeof singleEvents) => events.map(({ eventId: _eventId, ...rest }) => rest);
    expect(strip(batchedEvents)).toEqual(strip(singleEvents));
    expect(batchedCommands).toBe(fs.readFileSync(productionRunPaths(root, "run-1").commands, "utf8"));
    expect(repository().read("project-1", "run-1")).toEqual(single.run);
  });

  it("a retried batch replays every result; a batch reusing only some recorded ids or a stale revision is refused", () => {
    createRun();
    const commands = [
      { commandId: "batch-a", type: "run.stage", payload: { stageId: "plan" }, issuedAt: "2026-08-08T08:00:00.000Z" },
      { commandId: "batch-b", type: "run.status", payload: { status: "running" }, issuedAt: "2026-08-08T08:00:00.000Z" },
    ];
    const first = repository().executeBatch("project-1", "run-1", 0, commands);
    const replay = repository().executeBatch("project-1", "run-1", 0, commands);
    expect(replay.map((result) => result.run.revision)).toEqual(first.map((result) => result.run.revision));
    expect(repository().readEvents("project-1", "run-1")).toHaveLength(4);

    expect(() => repository().executeBatch("project-1", "run-1", 2, [commands[1], { ...commands[0], commandId: "batch-c" }])).toThrow(/only partly recorded/);
    expect(() => repository().executeBatch("project-1", "run-1", 2, [{ ...commands[0], commandId: "batch-d" }, commands[1]])).toThrow(/reuses a recorded command id/);
    expect(() => repository().executeBatch("project-1", "run-1", 1, [{ ...commands[0], commandId: "batch-e" }])).toThrow(ProductionRunRevisionConflictError);
  });

  it("fails closed when another process owns the repository mutation lock", () => {
    createRun();
    const paths = productionRunPaths(root, "run-1");
    const held = createProductionRunLock({
      filePath: paths.repositoryLock,
      epochPath: paths.repositoryLockEpoch,
      ownerId: "other-process",
      now: () => "2026-08-08T08:00:00.000Z",
      randomId: () => "held-lock",
    });
    const lease = held.acquire();
    try {
      let error: unknown;
      try {
        repository().execute("project-1", "run-1", {
          commandId: "blocked-by-lock",
          expectedRevision: 0,
          type: "run.status",
          payload: { status: "running" },
          issuedAt: "2026-08-08T08:00:00.000Z",
        });
      } catch (caught) {
        error = caught;
      }
      expect(error).toMatchObject({ code: "run_lock_busy" });
    } finally {
      held.release(lease);
    }
  });

  it("returns the original result for a repeated command id", () => {
    createRun();
    const command = {
      commandId: "cmd-repeat",
      expectedRevision: 0,
      type: "run.status",
      payload: { status: "running" },
      issuedAt: "2026-08-08T08:00:00.000Z",
    };
    const first = repository().execute("project-1", "run-1", command);
    repository().execute("project-1", "run-1", {
      commandId: "cmd-2",
      expectedRevision: 1,
      type: "run.status",
      payload: { status: "cancelled", reason: "user_cancelled" },
      issuedAt: "2026-08-08T08:00:00.000Z",
    });

    const repeated = repository().execute("project-1", "run-1", command);
    expect(repeated).toEqual(first);
    expect(repository().readEvents("project-1", "run-1")).toHaveLength(4);
  });

  it("deduplicates from the durable event even if the command index was lost", () => {
    createRun();
    const command = {
      commandId: "cmd-event-dedupe",
      expectedRevision: 0,
      type: "run.status",
      payload: { status: "running" },
      issuedAt: "2026-08-08T08:00:00.000Z",
    };
    const first = repository().execute("project-1", "run-1", command);
    fs.writeFileSync(productionRunPaths(root, "run-1").commands, "", "utf8");

    expect(repository().execute("project-1", "run-1", command)).toEqual(first);
    expect(repository().readEvents("project-1", "run-1")).toHaveLength(3);
  });

  it("recovers a corrupt snapshot from events and preserves the corrupt bytes", () => {
    createRun();
    const paths = productionRunPaths(root, "run-1");
    const envelope = JSON.parse(fs.readFileSync(paths.snapshot, "utf8")) as Record<string, unknown>;
    fs.writeFileSync(paths.snapshot, JSON.stringify({ ...envelope, checksum: "wrong" }), "utf8");
    const beforeBytes = fs.readFileSync(paths.snapshot);
    const beforeEntries = fs.readdirSync(paths.dir).sort();

    // 快照坏掉时从事件重建：重建出的 run 必须自报最后一条事件的游标（2），否则每次 read 都判过期。
    expect(repository().read("project-1", "run-1")).toMatchObject({ status: "awaiting_direction", snapshotCursor: 2 });
    expect(fs.readFileSync(paths.snapshot)).toEqual(beforeBytes);
    expect(fs.readdirSync(paths.dir).sort()).toEqual(beforeEntries);
  });

  it("rebuilds a stale snapshot in memory without rewriting the snapshot or directory", () => {
    createRun();
    const paths = productionRunPaths(root, "run-1");
    const latest = repository().readEvents("project-1", "run-1").at(-1)!;
    fs.appendFileSync(paths.events, `${JSON.stringify({ ...latest, eventId: "evt-stale", cursor: 3 })}\n`, "utf8");
    const beforeBytes = fs.readFileSync(paths.snapshot);
    const beforeEntries = fs.readdirSync(paths.dir).sort();

    expect(repository().read("project-1", "run-1")).toMatchObject({ status: "awaiting_direction", snapshotCursor: 2 });
    expect(fs.readFileSync(paths.snapshot)).toEqual(beforeBytes);
    expect(fs.readdirSync(paths.dir).sort()).toEqual(beforeEntries);
  });

  it("surfaces a torn final event as a migration parse error instead of silently truncating the Run", () => {
    createRun();
    const paths = productionRunPaths(root, "run-1");
    fs.appendFileSync(paths.events, "{torn", "utf8");

    const restarted = repository();
    expect(() => restarted.read("project-1", "run-1")).toThrow(/migration_parse_error/);
    expect(() => restarted.readEvents("project-1", "run-1")).toThrow(/migration_parse_error/);
  });

  it("rejects an artifact payload with an unknown lifecycle status", () => {
    createRun();

    expect(() =>
      repository().execute("project-1", "run-1", {
        commandId: "cmd-invalid-artifact",
        expectedRevision: 0,
        type: "artifact.add",
        payload: {
          artifact: {
            artifactId: "artifact-1",
            stageId: "brief",
            kind: "brief",
            status: "published",
            createdAt: "2026-08-08T08:00:00.000Z",
          },
        },
        issuedAt: "2026-08-08T08:00:00.000Z",
      }),
    ).toThrow("Invalid artifact status");
  });

  it("persists approved authority in the same revision stream", () => {
    createRun();
    const result = repository().execute("project-1", "run-1", {
      commandId: "cmd-approval",
      expectedRevision: 0,
      type: "approval.record",
      payload: {
        approval: {
          approvalId: "approval-1",
          runId: "run-1",
          scope: "job_set",
          planHash: "plan-1",
          jobIds: ["job-1"],
          allowedProviders: ["tapcanvas"],
          allowedModels: ["seedance-1.0"],
          currency: "CNY",
          maxSpend: 10,
          maxAttemptsPerJob: 2,
          decidedAt: "2026-08-08T08:00:00.000Z",
          expiresAt: "2026-08-08T09:00:00.000Z",
        },
      },
      issuedAt: "2026-08-08T08:00:00.000Z",
    });

    expect(result).toMatchObject({ run: { revision: 1 }, events: [{ type: "approval.recorded" }] });
    expect(repository().readApprovals("project-1", "run-1")).toMatchObject([{ approvalId: "approval-1" }]);
    expect(fs.readFileSync(productionRunPaths(root, "run-1").approvals, "utf8")).not.toContain("/Users/");
  });

  it("derives durable authority and budget from an approved gate without trusting renderer authority", () => {
    repository().create({
      runId: "run-1",
      projectId: "project-1",
      playbook: { name: "brand.promo", version: "1.0.0" },
      origin: { host: "codex" },
      brief: { goal: "durable authority fixture" },
      policy: {
        trustedHosts: ["codex"],
        allowedProviders: ["tapcanvas"],
        allowedModels: ["seedance-1.0"],
        maxSpend: 60,
        maxAttemptsPerJob: 2,
      },
    });
    repository().execute("project-1", "run-1", {
      commandId: "setup-job",
      expectedRevision: 0,
      type: "job.add",
      payload: {
        job: {
          jobId: "job-1", stageId: "production", status: "authorization_required", attempt: 1,
          provider: "tapcanvas", model: "seedance-1.0", idempotencyKey: "job-1:1",
          createdAt: "2026-08-08T08:00:00.000Z", updatedAt: "2026-08-08T08:00:00.000Z",
        },
      },
      issuedAt: "2026-08-08T08:00:00.000Z",
    });
    repository().execute("project-1", "run-1", {
      commandId: "setup-gate",
      expectedRevision: 1,
      type: "gate.add",
      payload: {
        gate: {
          gateId: "gate-contract", scope: "budget_envelope", status: "waiting", planHash: "plan-1", jobIds: ["job-1"],
          title: "Contract", summary: "Summary", createdAt: "2026-08-08T08:00:00.000Z", expiresAt: "2026-08-08T09:00:00.000Z",
        },
      },
      issuedAt: "2026-08-08T08:00:00.000Z",
    });
    // 起草后是 awaiting_direction，要按真实状态机走到 awaiting_contract：定方向 → 拟分镜 → 审完出合同。
    for (const [index, status] of ["running", "awaiting_storyboard_review", "awaiting_contract"].entries()) {
      repository().execute("project-1", "run-1", {
        commandId: `to-${status}`,
        expectedRevision: 2 + index,
        type: "run.status",
        payload: { status },
        issuedAt: "2026-08-08T08:00:00.000Z",
      });
    }

    const result = repository().execute("project-1", "run-1", {
      commandId: "approve-gate",
      expectedRevision: 5,
      type: "gate.decide",
      payload: { gateId: "gate-contract", status: "approved", approval: { maxSpend: 999999 } },
      issuedAt: "2026-08-08T08:00:00.000Z",
    });

    expect(result.run).toMatchObject({
      status: "ready",
      jobs: [{ jobId: "job-1", status: "authorized" }],
      budget: { authorized: 60 },
    });
    // 起草自带方向门，所以这里按 id 找合同门，不整数组比对。
    expect(result.run.gates).toContainEqual(expect.objectContaining({ gateId: "gate-contract", status: "approved" }));
    expect(repository().readApprovals("project-1", "run-1")).toMatchObject([{
      approvalId: "approval:gate-contract",
      runId: "run-1",
      planHash: "plan-1",
      jobIds: ["job-1"],
      allowedProviders: ["tapcanvas"],
      allowedModels: ["seedance-1.0"],
      maxSpend: 60,
      maxAttemptsPerJob: 2,
    }]);
  });

  it("persists and replays deduplicated budget entries into the run summary", () => {
    createRun();
    const auth = {
      billingEntryId: "billing-auth-1",
      kind: "authorize",
      amount: 20,
      occurredAt: "2026-08-08T08:00:00.000Z",
    };
    const authorized = repository().execute("project-1", "run-1", {
      commandId: "cmd-budget-auth",
      expectedRevision: 0,
      type: "budget.entry",
      payload: { entry: auth },
      issuedAt: "2026-08-08T08:00:00.000Z",
    });
    const reserved = repository().execute("project-1", "run-1", {
      commandId: "cmd-budget-reserve",
      expectedRevision: 1,
      type: "budget.entry",
      payload: {
        entry: {
          billingEntryId: "billing-reserve-1",
          kind: "reserve",
          reservationId: "reservation-1",
          jobId: "job-1",
          amount: 7,
          occurredAt: "2026-08-08T08:00:00.000Z",
        },
      },
      issuedAt: "2026-08-08T08:00:00.000Z",
    });

    expect(authorized.run.budget.authorized).toBe(20);
    expect(reserved.run.budget.reserved).toBe(7);
    expect(repository().readBudgetLedger("project-1", "run-1").entries).toHaveLength(2);
    expect(repository().read("project-1", "run-1")?.budget).toEqual({
      currency: "CNY",
      authorized: 20,
      reserved: 7,
      actual: 0,
      unsettled: 0,
      unknownInFlight: 0,
    });
  });

  it("does not leak orphaned budget reserve entries when a later command in the batch throws, so retry succeeds without Budget authorization exceeded", () => {
    createRun();
    repository().execute("project-1", "run-1", {
      commandId: "cmd-auth",
      expectedRevision: 0,
      type: "budget.entry",
      payload: {
        entry: {
          billingEntryId: "billing-auth-1",
          kind: "authorize",
          amount: 10,
          occurredAt: "2026-08-08T08:00:00.000Z",
        },
      },
      issuedAt: "2026-08-08T08:00:00.000Z",
    });

    const reserveEntry = {
      billingEntryId: "attempt-1:reserve",
      kind: "reserve" as const,
      reservationId: "run-1:job-1:1",
      jobId: "job-1",
      amount: 10,
      occurredAt: "2026-08-08T08:00:00.000Z",
    };
    expect(() =>
      repository().executeBatch("project-1", "run-1", 1, [
        {
          commandId: "cmd-reserve-1",
          type: "budget.entry",
          payload: { entry: reserveEntry },
          issuedAt: "2026-08-08T08:00:00.000Z",
        },
        {
          commandId: "cmd-missing-job",
          type: "job.status",
          payload: { jobId: "missing-job", status: "submitting", patch: {} },
          issuedAt: "2026-08-08T08:00:00.000Z",
        },
      ]),
    ).toThrow(/Production entity not found/);

    expect(repository().read("project-1", "run-1")?.revision).toBe(1);
    expect(repository().readBudgetLedger("project-1", "run-1").entries).toHaveLength(1);
    expect(repository().readBudgetLedger("project-1", "run-1").reservations).toEqual({});

    const retry = repository().executeBatch("project-1", "run-1", 1, [
      {
        commandId: "cmd-reserve-retry",
        type: "budget.entry",
        payload: {
          entry: {
            ...reserveEntry,
            billingEntryId: "attempt-2:reserve",
            reservationId: "run-1:job-1:2",
          },
        },
        issuedAt: "2026-08-08T08:00:00.000Z",
      },
      {
        commandId: "cmd-stage-next",
        type: "run.stage",
        payload: { stageId: "plan" },
        issuedAt: "2026-08-08T08:00:00.000Z",
      },
    ]);
    expect(retry.at(-1)?.run.budget.reserved).toBe(10);
  });

  it("does not leak orphaned approval or authorize entries when a gate.decide batch fails on a later command or events.ndjson write", () => {
    repository().create({
      runId: "run-1",
      projectId: "project-1",
      playbook: { name: "brand.promo", version: "1.0.0" },
      origin: { host: "codex" },
      brief: { goal: "atomic gate batch fixture" },
      policy: {
        trustedHosts: ["codex"],
        allowedProviders: ["tapcanvas"],
        allowedModels: ["seedance-1.0"],
        maxSpend: 60,
        maxAttemptsPerJob: 2,
      },
    });
    repository().execute("project-1", "run-1", {
      commandId: "setup-job",
      expectedRevision: 0,
      type: "job.add",
      payload: {
        job: {
          jobId: "job-1", stageId: "production", status: "authorization_required", attempt: 1,
          provider: "tapcanvas", model: "seedance-1.0", idempotencyKey: "job-1:1",
          createdAt: "2026-08-08T08:00:00.000Z", updatedAt: "2026-08-08T08:00:00.000Z",
        },
      },
      issuedAt: "2026-08-08T08:00:00.000Z",
    });
    repository().execute("project-1", "run-1", {
      commandId: "setup-gate",
      expectedRevision: 1,
      type: "gate.add",
      payload: {
        gate: {
          gateId: "gate-contract", scope: "budget_envelope", status: "waiting", planHash: "plan-1", jobIds: ["job-1"],
          title: "Contract", summary: "Summary", createdAt: "2026-08-08T08:00:00.000Z", expiresAt: "2026-08-08T09:00:00.000Z",
        },
      },
      issuedAt: "2026-08-08T08:00:00.000Z",
    });
    for (const [index, status] of ["running", "awaiting_storyboard_review", "awaiting_contract"].entries()) {
      repository().execute("project-1", "run-1", {
        commandId: `to-${status}`,
        expectedRevision: 2 + index,
        type: "run.status",
        payload: { status },
        issuedAt: "2026-08-08T08:00:00.000Z",
      });
    }

    expect(() =>
      repository().executeBatch("project-1", "run-1", 5, [
        {
          commandId: "approve-gate",
          type: "gate.decide",
          payload: { gateId: "gate-contract", status: "approved" },
          issuedAt: "2026-08-08T08:00:00.000Z",
        },
        {
          commandId: "bad-second-command",
          type: "job.status",
          payload: { jobId: "non-existent", status: "submitting", patch: {} },
          issuedAt: "2026-08-08T08:00:00.000Z",
        },
      ]),
    ).toThrow(/Production entity not found/);

    expect(repository().readApprovals("project-1", "run-1")).toEqual([]);
    expect(repository().readBudgetLedger("project-1", "run-1").entries).toEqual([]);

    const paths = productionRunPaths(root, "run-1");
    const realOpenSync = fs.openSync;
    const spy = vi.spyOn(fs, "openSync").mockImplementation((filePath, ...rest) => {
      if (String(filePath) === paths.events) throw Object.assign(new Error("disk write failed"), { code: "EIO" });
      return realOpenSync(filePath, ...rest);
    });
    try {
      expect(() =>
        repository().executeBatch("project-1", "run-1", 5, [
          {
            commandId: "approve-gate",
            type: "gate.decide",
            payload: { gateId: "gate-contract", status: "approved" },
            issuedAt: "2026-08-08T08:00:00.000Z",
          },
        ]),
      ).toThrow("disk write failed");
    } finally {
      spy.mockRestore();
    }

    expect(repository().readApprovals("project-1", "run-1")).toEqual([]);
    expect(repository().readBudgetLedger("project-1", "run-1").entries).toEqual([]);

    const committed = repository().executeBatch("project-1", "run-1", 5, [
      {
        commandId: "approve-gate",
        type: "gate.decide",
        payload: { gateId: "gate-contract", status: "approved" },
        issuedAt: "2026-08-08T08:00:00.000Z",
      },
      {
        commandId: "reserve-after-approve",
        type: "budget.entry",
        payload: {
          entry: {
            billingEntryId: "run-1:job-1:1:reserve",
            kind: "reserve",
            reservationId: "run-1:job-1:1",
            jobId: "job-1",
            amount: 25,
            occurredAt: "2026-08-08T08:00:00.000Z",
          },
        },
        issuedAt: "2026-08-08T08:00:00.000Z",
      },
    ]);
    expect(committed.at(-1)?.run.budget).toMatchObject({ authorized: 60, reserved: 25 });
    expect(repository().readApprovals("project-1", "run-1")).toHaveLength(1);
    expect(repository().readBudgetLedger("project-1", "run-1").entries).toHaveLength(2);
  });
});

describe('K3 trusted absence boundary', () => {
  it.each(['missing', 'empty', 'wrong-shape'] as const)('rejects a corrupt snapshot with %s event history without rewriting evidence', (history) => {
    const paths = productionRunPaths(root, 'run-damaged');
    fs.mkdirSync(paths.dir, { recursive: true });
    const damaged = '{synthetic-secret-corrupt-snapshot';
    fs.writeFileSync(paths.snapshot, damaged);
    if (history !== 'missing') fs.writeFileSync(paths.events, history === 'empty' ? '' : '{}\n');
    expect(() => repository().read('project-1', 'run-damaged')).toThrow();
    expect(fs.readFileSync(paths.snapshot, 'utf8')).toBe(damaged);
  });

  it('reserves null for absent durable records', () => {
    expect(repository().read('project-1', 'never-created')).toBeNull();
    fs.mkdirSync(productionRunPaths(root, 'empty').dir, { recursive: true });
    expect(repository().read('project-1', 'empty')).toBeNull();
  });

  it('rejects a file occupying the Run directory even when both child reads report ENOENT', () => {
    const paths = productionRunPaths(root, 'run-blocked');
    fs.mkdirSync(path.dirname(paths.dir), { recursive: true });
    fs.writeFileSync(paths.dir, 'preserve this record');
    // Exercise the Windows child lookup result on every host. The parent and its bytes are real.
    const realRead = fs.readFileSync;
    const spy = vi.spyOn(fs, 'readFileSync').mockImplementation((...args: Parameters<typeof fs.readFileSync>) => {
      if (args[0] === paths.events || args[0] === paths.snapshot) throw Object.assign(new Error('missing child'), { code: 'ENOENT' });
      return realRead(...args);
    });
    try {
      expect(() => repository().read('project-1', 'run-blocked')).toThrow('Production run storage read failed');
    } finally { spy.mockRestore(); }
    expect(fs.readFileSync(paths.dir, 'utf8')).toBe('preserve this record');
  });

  it('does not classify an existing empty event log as an absent Run', () => {
    const paths = productionRunPaths(root, 'run-damaged');
    fs.mkdirSync(paths.dir, { recursive: true });
    fs.writeFileSync(paths.events, '');
    expect(() => repository().read('project-1', 'run-damaged')).toThrow();
  });
});

  it('K3 refuses a storage permission failure instead of minting absence', () => {
    const realRead = fs.readFileSync;
    const spy = vi.spyOn(fs, 'readFileSync').mockImplementation((...args: Parameters<typeof fs.readFileSync>) => {
      if (String(args[0]).includes('run-unreadable')) throw Object.assign(new Error('synthetic-secret-permission'), { code: 'EACCES' });
      return realRead(...args);
    });
    try {
      expect(() => repository().read('project-1', 'run-unreadable')).toThrow('Production run storage read failed');
    } finally { spy.mockRestore(); }
  });

  it('listRuns refuses an unreadable directory and still lists the same run after recovery', async () => {
    expect(repository().listRuns('project-1')).toEqual([]);
    const created = createRun();
    await withUnreadableRunDirectory(productionRunsRoot(root), 'EIO', () => {
      expect(() => repository().listRuns('project-1')).toThrow('Production run storage read failed');
    });
    expect(repository().listRuns('project-1').map(run => run.runId)).toEqual([created.runId]);
  });

  it('listRuns stays fail-closed on a corrupt canvas open index while listRunsForRecovery isolates it', () => {
    const created = createRun();
    const openPath = path.join(root, '.nomi', 'canvas-runs', 'open');
    fs.mkdirSync(path.dirname(openPath), { recursive: true });
    fs.writeFileSync(openPath, 'not-a-directory', 'utf8');
    expect(() => openCanvasRuns(root)).toThrow();
    expect(() => repository().listRuns('project-1')).toThrow();
    expect(repository().listRunsForRecovery('project-1').map((run) => run.runId)).toEqual([created.runId]);
  });

  it('listRuns stays fail-closed on a corrupt open canvas run entry while listRunsForRecovery isolates it', () => {
    const repo = repository();
    const created = createRun();
    const corruptId = 'canvas-corrupt';
    const goodId = 'canvas-good';
    markCanvasRunOpen(root, corruptId, 'node-bad');
    const corruptPaths = productionRunPaths(root, corruptId);
    fs.mkdirSync(corruptPaths.dir, { recursive: true });
    fs.writeFileSync(corruptPaths.snapshot, '{corrupt', 'utf8');
    markCanvasRunOpen(root, goodId, 'node-good');
    repo.createGenerationDraft({ projectId: 'project-1', operationId: goodId, origin: { host: 'nomi' }, candidate: generationCandidate() });
    repo.execute('project-1', goodId, {
      type: 'job.add', expectedRevision: 0, commandId: 'add-unknown', issuedAt: '2026-08-08T08:00:00.000Z',
      payload: { job: { jobId: 'job-good', status: 'submission_unknown' } },
    });
    expect(() => repo.read('project-1', corruptId)).toThrow();
    expect(() => repo.listRuns('project-1')).toThrow();
    expect(repo.listRunsForRecovery('project-1').map((run) => run.runId).sort()).toEqual([goodId, created.runId].sort());
  });
