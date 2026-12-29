import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  ProductionRunRevisionConflictError,
  createProductionRunRepository,
} from "./productionRunRepository";
import { productionRunPaths } from "./productionRunPaths";
import { createProductionRunIntentLog } from "./productionRunIntentLog";
import { ProductionRunLockLostError, createProductionRunLock } from "./productionRunLock";
import { checkpointPaidResponse } from "./paidSubmissionReceipt";
import { CustomCallSandboxError } from "../catalog/customCallSandbox";
import { CustomCallScriptError } from "../catalog/customCallRunner";
import { generatedMediaValidationError } from "../assets/generatedMediaDecode";
import { withResultLandingEvidence } from "../outboundDispatchEvidence";
import { matchNomiErrorCode, tagNomiError } from "../shared/nomiErrorCodes";
import { jobAwaitsRetrieval } from "../shared/productionShotPhase";
import type { RunCommand } from "./productionRunTypes";
import {
  SubmissionNotDispatchedError,
  SubmissionReceiptUnknownError,
  SubmissionReconciliationRequiredError,
  createSubmissionOutbox,
} from "./submissionOutbox";

let root = "";

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "nomi-submission-outbox-"));
});

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

function setup() {
  const repository = createProductionRunRepository({
    projectDirResolver: (projectId) => (projectId === "project-1" ? root : null),
    now: () => "2026-08-08T08:00:00.000Z",
    randomId: (() => {
      let id = 0;
      return () => `id-${++id}`;
    })(),
  });
  repository.create({
    runId: "run-1",
    projectId: "project-1",
    playbook: { name: "brand.promo", version: "1.0.0" },
    origin: { host: "codex" },
    brief: { goal: "submission outbox fixture" },
    policy: {
      trustedHosts: ["codex"],
      allowedProviders: ["tapcanvas"],
      allowedModels: ["seedance-1.0"],
      maxSpend: 20,
      maxAttemptsPerJob: 2,
    },
  });
  repository.execute("project-1", "run-1", {
    commandId: "setup-job",
    expectedRevision: 0,
    type: "job.add",
    payload: {
      job: {
        jobId: "job-1",
        stageId: "production",
        status: "authorized",
        attempt: 1,
        provider: "tapcanvas",
        model: "seedance-1.0",
        idempotencyKey: "run-1:job-1:1",
        createdAt: "2026-08-08T08:00:00.000Z",
        updatedAt: "2026-08-08T08:00:00.000Z",
      },
    },
    issuedAt: "2026-08-08T08:00:00.000Z",
  });
  repository.execute("project-1", "run-1", {
    commandId: "setup-approval",
    expectedRevision: 1,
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
  repository.execute("project-1", "run-1", {
    commandId: "setup-budget",
    expectedRevision: 2,
    type: "budget.entry",
    payload: {
      entry: {
        billingEntryId: "setup-budget",
        kind: "authorize",
        amount: 10,
        occurredAt: "2026-08-08T08:00:00.000Z",
      },
    },
    issuedAt: "2026-08-08T08:00:00.000Z",
  });
  return repository;
}

const request = {
  projectId: "project-1",
  runId: "run-1",
  jobId: "job-1",
  approvalId: "approval-1",
  planHash: "plan-1",
  costCeiling: 5,
  currency: "CNY",
};

function outbox(deps: Omit<Parameters<typeof createSubmissionOutbox>[0], "now">) {
  return createSubmissionOutbox({ ...deps, now: () => "2026-08-08T08:00:00.000Z" });
}

describe("SubmissionOutbox", () => {
  it("persists reservation and submit intent before provider dispatch", async () => {
    const repository = setup();
    const dispatch = vi.fn(async ({ idempotencyKey }: { idempotencyKey: string }) => {
      const run = repository.read("project-1", "run-1");
      expect(run?.jobs[0].status).toBe("submitting");
      expect(run?.budget.reserved).toBe(5);
      expect(idempotencyKey).toBe("run-1:job-1:1");
      return { providerTaskId: "provider-task-1" };
    });

    const result = await outbox({ repository, dispatch }).submit(request);

    expect(result.providerTaskId).toBe("provider-task-1");
    expect(repository.read("project-1", "run-1")?.jobs[0]).toMatchObject({
      status: "provider_accepted",
      providerTaskId: "provider-task-1",
    });
    expect(dispatch).toHaveBeenCalledTimes(1);
  });

  // 预留 → 提交意向 → 提交中是同一次落盘：进程在这一批写下之前倒下，盘上什么都没有（没有预留、没有提交意向），重来照常交一次。
  it("resumes safely when interrupted before the pre-dispatch batch is written", async () => {
    const repository = setup();
    const dispatch = vi.fn(async () => ({ providerTaskId: "provider-task-1" }));
    const crashing = {
      ...repository,
      executeBatch: (projectId: string, runId: string, expectedRevision: number, commands: ReadonlyArray<Omit<RunCommand, "expectedRevision">>) => {
        if (commands.some((command) => command.type === "job.status" && command.payload.status === "submitting")) throw new Error("crash before dispatch");
        return repository.executeBatch(projectId, runId, expectedRevision, commands);
      },
    };

    await expect(outbox({ repository: crashing, dispatch }).submit(request)).rejects.toThrow("crash before dispatch");
    expect(dispatch).not.toHaveBeenCalled();
    expect(repository.read("project-1", "run-1")?.jobs[0].status).toBe("authorized");
    expect(repository.readBudgetLedger("project-1", "run-1").reservations).toEqual({});

    await outbox({ repository, dispatch }).submit(request);
    expect(dispatch).toHaveBeenCalledTimes(1);
  });

  it("the reservation, submit intent and submitting state land in one write before the provider is called; acceptance in one more", async () => {
    const repository = setup();
    const batches: string[][] = [];
    const observed = {
      ...repository,
      executeBatch: (projectId: string, runId: string, expectedRevision: number, commands: ReadonlyArray<Omit<RunCommand, "expectedRevision">>) => {
        batches.push(commands.map((command) => `${command.type}:${String(command.payload.status ?? (command.payload.entry as { kind?: string } | undefined)?.kind)}`));
        return repository.executeBatch(projectId, runId, expectedRevision, commands);
      },
    };
    const dispatch = vi.fn(async () => {
      expect(repository.read("project-1", "run-1")?.jobs[0].status).toBe("submitting");
      return { providerTaskId: "provider-task-1" };
    });
    await outbox({ repository: observed, dispatch }).submit(request);
    // 受理之后：「已受理」和收尾（这里没有收尾命令）也是一次落盘。
    expect(batches).toEqual([["budget.entry:reserve", "job.status:submit_intent_persisted", "job.status:submitting"], ["job.status:provider_accepted"]]);
    expect(dispatch).toHaveBeenCalledTimes(1);
  });

  it("asks the dispatch gate before anything is persisted; a refusal leaves no reservation and no submit intent", async () => {
    const repository = setup();
    const paths = productionRunPaths(root, "run-1");
    const intentLog = createProductionRunIntentLog({ filePath: paths.intents, macKey: "test-app-owned-key" });
    const dispatch = vi.fn(async () => ({ providerTaskId: "provider-task-1" }));
    const seen: Array<{ status: string | undefined; reservations: number; intents: number }> = [];
    let refuse = true;
    const beforeDispatch = () => {
      seen.push({
        status: repository.read("project-1", "run-1")?.jobs[0].status,
        reservations: Object.keys(repository.readBudgetLedger("project-1", "run-1").reservations).length,
        intents: intentLog.list().length,
      });
      if (refuse) throw Object.assign(new Error("production_shot_claimed: run_stopped"), { code: "production_shot_claimed" });
    };
    const gated = outbox({ repository, dispatch, intentLog, beforeDispatch });

    await expect(gated.submit(request)).rejects.toThrow("production_shot_claimed");
    expect(seen).toEqual([{ status: "authorized", reservations: 0, intents: 0 }]);
    const refused = repository.read("project-1", "run-1")!;
    expect(refused.jobs[0].status, "a refused attempt is never written as a submit intent").toBe("authorized");
    expect(refused.budget.reserved).toBe(0);
    expect(repository.readBudgetLedger("project-1", "run-1").reservations).toEqual({});
    expect(intentLog.list()).toHaveLength(0);
    expect(dispatch).not.toHaveBeenCalled();

    // 闸放行（例如用户点了「继续剩余」）：同一个 attempt 照常提交，只提交一次。
    refuse = false;
    await gated.submit(request);
    expect(seen[1]).toEqual({ status: "authorized", reservations: 0, intents: 0 });
    expect(dispatch).toHaveBeenCalledTimes(1);
    expect(repository.read("project-1", "run-1")?.jobs[0].status).toBe("provider_accepted");
  });

  it("确定没写出去 → 自动重发一次，幂等键逐字不变；用真实意图日志跑（生产形态）", async () => {
    const repository = setup();
    const paths = productionRunPaths(root, "run-1");
    const intentLog = createProductionRunIntentLog({ filePath: paths.intents, macKey: "test-app-owned-key" });
    const dispatch = vi.fn()
      .mockRejectedValueOnce(new SubmissionNotDispatchedError(new Error("socket failed before write"), "connect_failed"))
      .mockResolvedValueOnce({ providerTaskId: "provider-task-1" });

    await outbox({ repository, dispatch, intentLog }).submit(request);
    expect(dispatch).toHaveBeenCalledTimes(2);
    expect(dispatch.mock.calls[0][0].idempotencyKey).toBe(dispatch.mock.calls[1][0].idempotencyKey);
    expect(repository.read("project-1", "run-1")?.jobs[0].status).toBe("provider_accepted");
    // 这一次尝试只有一条意图，且仍是 committed：它覆盖的就是同一个 attempt 的这两次调用。
    expect(intentLog.list()).toHaveLength(1);
    expect(intentLog.list()[0].status).toBe("committed");
  });

  it("重发也没写出去 → 落在确定态 needs_attention，预留被安全释放，且只重发一次", async () => {
    // 与下一条（收据丢了 → submission_unknown）是同一条轴的两端：
    // 「供应商那边什么都没发生」和「供应商可能已经收下」处置必须不同。
    const repository = setup();
    const dispatch = vi.fn().mockRejectedValue(new SubmissionNotDispatchedError(new Error("socket failed before write"), "connect_failed"));

    await expect(outbox({ repository, dispatch }).submit(request)).rejects.toBeInstanceOf(SubmissionNotDispatchedError);
    expect(dispatch).toHaveBeenCalledTimes(2);
    const run = repository.read("project-1", "run-1")!;
    expect(run.jobs[0].status).toBe("needs_attention");
    expect(run.jobs[0].errorCode).toBe("provider_not_reached");
    expect(run.budget).toMatchObject({ reserved: 0, unsettled: 0 });
  });

  it("turns a lost receipt into submission_unknown and never submits twice", async () => {
    const repository = setup();
    const dispatch = vi.fn(async () => ({ providerTaskId: "provider-task-1" }));
    const submissionOutbox = outbox({
      repository,
      dispatch,
      afterDispatch: () => {
        throw new Error("receipt persistence unavailable");
      },
    });

    await expect(submissionOutbox.submit(request)).rejects.toBeInstanceOf(SubmissionReceiptUnknownError);
    expect(repository.read("project-1", "run-1")?.jobs[0].status).toBe("submission_unknown");
    expect(repository.read("project-1", "run-1")?.budget).toMatchObject({ reserved: 0, unsettled: 5 });

    await expect(submissionOutbox.submit(request)).rejects.toBeInstanceOf(SubmissionReconciliationRequiredError);
    expect(dispatch).toHaveBeenCalledTimes(1);
  });

  it("persists a Run-owned provider claim and refuses a restart resubmit after receipt loss", async () => {
    const repository = setup();
    const paths = productionRunPaths(root, "run-1");
    const intentLog = createProductionRunIntentLog({ filePath: paths.intents, macKey: "test-app-owned-key" });
    const firstDispatch = vi.fn(async () => ({ providerTaskId: "provider-task-1" }));
    const first = outbox({
      repository,
      dispatch: firstDispatch,
      intentLog,
      lock: createProductionRunLock({ filePath: paths.lock, epochPath: paths.lockEpoch, ownerId: "worker-a" }),
      afterDispatch: () => { throw new Error("crash after provider acceptance"); },
    });

    await expect(first.submit(request)).rejects.toBeInstanceOf(SubmissionReceiptUnknownError);
    expect(firstDispatch).toHaveBeenCalledTimes(1);
    expect(intentLog.list()).toHaveLength(1);
    expect(intentLog.list()[0].status).toBe("committed");

    const restartedDispatch = vi.fn(async () => ({ providerTaskId: "provider-task-2" }));
    const restarted = outbox({
      repository,
      dispatch: restartedDispatch,
      intentLog: createProductionRunIntentLog({ filePath: paths.intents, macKey: "test-app-owned-key" }),
      lock: createProductionRunLock({ filePath: paths.lock, epochPath: paths.lockEpoch, ownerId: "worker-b" }),
    });
    await expect(restarted.submit(request)).rejects.toBeInstanceOf(SubmissionReconciliationRequiredError);
    expect(restartedDispatch).not.toHaveBeenCalled();
  });

  it("coalesces concurrent process-local calls while durable state remains authoritative", async () => {
    const repository = setup();
    let release: (value: { providerTaskId: string }) => void = () => undefined;
    const dispatch = vi.fn(() => new Promise<{ providerTaskId: string }>((resolve) => { release = resolve; }));
    const submissionOutbox = outbox({ repository, dispatch });

    const first = submissionOutbox.submit(request);
    const second = submissionOutbox.submit(request);
    await vi.waitFor(() => expect(dispatch).toHaveBeenCalledTimes(1));
    release({ providerTaskId: "provider-task-1" });

    await expect(first).resolves.toMatchObject({ providerTaskId: "provider-task-1" });
    await expect(second).resolves.toMatchObject({ providerTaskId: "provider-task-1" });
    expect(dispatch).toHaveBeenCalledTimes(1);
  });

  describe("同一段脚本出错，只有确实答过且没有远端编号的才当场收场", () => {
    function interrupted(statuses: ("ok" | "error" | "pending")[], method = "POST", kind: CustomCallSandboxError["kind"] = "stalled") {
      return new CustomCallScriptError("账户余额不足，请充值", statuses.map((status) => ({
        method, status, durationMs: 1, url: "https://api.example/jobs",
      })), new CustomCallSandboxError(kind, "script interrupted"));
    }

    it.each([
      ["没有写请求", interrupted([])],
      ["只有查询", interrupted(["ok"], "GET")],
      ["只有 HEAD", interrupted(["ok"], "HEAD")],
      ["还有写入未返回", interrupted(["ok", "pending"])],
      ["另一次连接断开", interrupted(["error", "ok"])],
      ["普通等待超时", interrupted(["ok"], "POST", "timeout")],
      ["脚本运行报错", interrupted(["ok"], "POST", "runtime")],
      ["只有文字相同", new Error("账户余额不足，请充值")],
      ["伪造的请求记录", Object.assign(new Error("账户余额不足，请充值"), {
        transcript: [{ method: "POST", status: "ok" }], causeError: new CustomCallSandboxError("stalled", "script interrupted"),
      })],
      ["回话在停住之后才到", (() => {
        const fault = interrupted(["pending"]);
        fault.transcript[0].status = "ok";
        return fault;
      })()],
    ] as const)("%s，缺少本笔可确定的回答，不放开重发", async (_name, error) => {
      const repository = setup();
      const dispatch = vi.fn(async () => { throw error; });
      const box = outbox({ repository, dispatch });
      await expect(box.submit(request)).rejects.toBeInstanceOf(SubmissionReceiptUnknownError);
      expect(repository.read("project-1", "run-1")?.jobs[0].status).toBe("submission_unknown");
      await expect(box.submit(request)).rejects.toBeInstanceOf(SubmissionReconciliationRequiredError);
      expect(dispatch).toHaveBeenCalledTimes(1);
    });

    it.each(["可查询的远端编号", "只有编号没有查询", "首笔有图，另有写入未回", "首笔有图，另一笔连接断开"])("%s", async (kind) => {
      const queryable = kind === "可查询的远端编号";
      const hasId = queryable || kind === "只有编号没有查询";
      const id = hasId ? "remote-1" : "local-only";
      const repository = setup();
      const dispatch = vi.fn(async () => {
        checkpointPaidResponse({
          vendor: { key: "tapcanvas", name: "TapCanvas", enabled: true, createdAt: "", updatedAt: "", baseUrlHint: "https://api.example" },
          model: { vendorKey: "tapcanvas", modelKey: "seedance-1.0", kind: "image", labelZh: "Test", enabled: true, createdAt: "", updatedAt: "" },
          modeId: "text_to_image", source: "script", remoteTaskId: hasId ? id : null, taskId: id,
          mapping: queryable ? {
            vendorKey: "tapcanvas", taskKind: "text_to_image", id: "one", name: "Test", enabled: true, createdAt: "", updatedAt: "",
            create: { method: "POST", path: "/draw" }, query: { method: "GET", path: "/lookup" },
          } : undefined,
          rawAcceptance: hasId ? { task_id: id } : { url: "https://cdn.example/a.png" },
        });
        throw interrupted(hasId ? ["ok"] : ["ok", kind.endsWith("未回") ? "pending" : "error"]);
      });
      const box = outbox({ repository, dispatch, persistAcceptance: vi.fn() });
      if (hasId && !queryable) {
        const reason = await box.submit(request).then(() => "", (error: Error) => error.message);
        expect(matchNomiErrorCode(reason)).toBe("custom-script-stalled");
        const job = repository.read("project-1", "run-1")!.jobs[0];
        expect(job.status).toBe("needs_attention");
        expect(jobAwaitsRetrieval(job)).toBe(false);
      } else if (queryable) {
        await expect(box.submit(request)).resolves.toMatchObject({ providerTaskId: id });
        expect(repository.read("project-1", "run-1")?.jobs[0]).toMatchObject({ status: "provider_accepted", providerTaskId: id });
      } else {
        await expect(box.submit(request)).rejects.toBeInstanceOf(SubmissionReceiptUnknownError);
        expect(repository.read("project-1", "run-1")?.jobs[0]).toMatchObject({
          status: "submission_unknown", scriptWritesAnswered: false, providerTaskId: "",
        });
        await expect(box.submit(request)).rejects.toBeInstanceOf(SubmissionReconciliationRequiredError);
      }
      expect(repository.read("project-1", "run-1")?.budget).toMatchObject(
        hasId ? { reserved: 5, unsettled: 0 } : { reserved: 0, unsettled: 5 },
      );
      expect(dispatch).toHaveBeenCalledTimes(1);
    });
  });

  it("sync checkpointed receipt followed by deterministic GeneratedMediaValidationError does not swallow into queued — lands as result_landing_failed and throws output-unreadable", async () => {
    const repository = setup();
    const persistedReceipts: string[] = [];
    const dispatch = vi.fn(async () => {
      checkpointPaidResponse({
        vendor: { key: "tapcanvas", name: "TapCanvas", enabled: true, createdAt: "", updatedAt: "", baseUrlHint: "https://api.example" },
        model: { vendorKey: "tapcanvas", modelKey: "seedance-1.0", kind: "image", labelZh: "Test", enabled: true, createdAt: "", updatedAt: "" },
        modeId: "text_to_image",
        source: "profile",
        remoteTaskId: null,
        taskId: "synthetic-sync-task-1",
        rawAcceptance: { data: [{ url: "data:image/jpeg;base64,/9j/4A==" }] },
      });
      throw withResultLandingEvidence(generatedMediaValidationError("decode_failed"));
    });

    const thrown = await outbox({
      repository,
      dispatch,
      persistAcceptance: (receipt) => { persistedReceipts.push(receipt.taskId); },
    }).submit(request).then(() => null, (error: Error) => error);

    expect(persistedReceipts).toEqual(["synthetic-sync-task-1"]);
    expect(thrown).toBeInstanceOf(Error);
    expect(thrown).not.toBeInstanceOf(SubmissionReceiptUnknownError);
    expect(matchNomiErrorCode(thrown?.message ?? "")).toBe("output-unreadable");
    const run = repository.read("project-1", "run-1")!;
    expect(run.jobs[0]).toMatchObject({
      status: "needs_attention",
      errorCode: "output_retrieval_failed",
      providerTaskId: "",
    });
    expect(jobAwaitsRetrieval(run.jobs[0])).toBe(false);
    // Provider answered — reservation must remain reserved (never silently released).
    expect(run.budget).toMatchObject({ reserved: 5, unsettled: 0 });
  });

  it("recovers updated accepted run when persistAcceptance succeeded and recordAcceptance fails once before retrying", async () => {
    const repository = setup();
    let failKind: "revision" | "transient" | null = "revision";
    const retriedRepo = {
      ...repository,
      executeBatch: (
        projectId: string,
        runId: string,
        expectedRevision: number,
        commands: ReadonlyArray<Omit<RunCommand, "expectedRevision">>,
      ) => {
        if (failKind && commands.some((cmd) => cmd.type === "job.status" && cmd.payload.status === "provider_accepted")) {
          const kind = failKind;
          failKind = kind === "revision" ? "transient" : null;
          throw kind === "revision"
            ? new ProductionRunRevisionConflictError(expectedRevision, expectedRevision + 1)
            : new Error("transient acceptance persistence failure");
        }
        return repository.executeBatch(projectId, runId, expectedRevision, commands);
      },
    };
    const dispatch = vi.fn(async () => {
      checkpointPaidResponse({
        vendor: { key: "tapcanvas", name: "TapCanvas", enabled: true, createdAt: "", updatedAt: "", baseUrlHint: "https://api.example" },
        model: { vendorKey: "tapcanvas", modelKey: "seedance-1.0", kind: "image", labelZh: "Test", enabled: true, createdAt: "", updatedAt: "" },
        modeId: "text_to_image",
        source: "profile",
        remoteTaskId: "remote-1",
        taskId: "provider-task-retry-1",
        rawAcceptance: { id: "remote-1" },
      });
      return { providerTaskId: "provider-task-retry-1" };
    });

    const result = await outbox({
      repository: retriedRepo,
      dispatch,
      persistAcceptance: () => undefined,
    }).submit(request);

    expect(result.providerTaskId).toBe("provider-task-retry-1");
    expect(result.run.jobs[0]).toMatchObject({
      status: "provider_accepted",
      providerTaskId: "provider-task-retry-1",
    });
    expect(dispatch).toHaveBeenCalledTimes(1);
  });

  it("reconciles concurrent acceptance when persistAcceptance succeeded and another writer already moved job to provider_accepted", async () => {
    const repository = setup();
    const dispatchConcurrent = vi.fn(async () => {
      checkpointPaidResponse({
        vendor: { key: "tapcanvas", name: "TapCanvas", enabled: true, createdAt: "", updatedAt: "", baseUrlHint: "https://api.example" },
        model: { vendorKey: "tapcanvas", modelKey: "seedance-1.0", kind: "image", labelZh: "Test", enabled: true, createdAt: "", updatedAt: "" },
        modeId: "text_to_image",
        source: "profile",
        remoteTaskId: "remote-2",
        taskId: "provider-task-concurrent-1",
        rawAcceptance: { id: "remote-2" },
      });
      const current = repository.read("project-1", "run-1")!;
      repository.execute(request.projectId, request.runId, {
        commandId: "external-recover-accepted",
        expectedRevision: current.revision,
        type: "job.status",
        payload: { jobId: request.jobId, status: "provider_accepted", patch: { providerTaskId: "provider-task-concurrent-1" } },
        issuedAt: "2026-08-08T08:00:00.000Z",
      });
      throw new Error("transient failure after acceptance");
    });

    const result = await outbox({
      repository,
      dispatch: dispatchConcurrent,
      persistAcceptance: () => undefined,
    }).submit(request);

    expect(result.providerTaskId).toBe("provider-task-concurrent-1");
    expect(result.run.jobs[0]).toMatchObject({
      status: "provider_accepted",
      providerTaskId: "provider-task-concurrent-1",
    });
  });

  it("does not reserve or send if admission outlives ownership", async () => {
    const repository = setup();
    const filePath = productionRunPaths(root, request.runId).lock;
    const lock = createProductionRunLock({ filePath });
    const dispatch = vi.fn(async () => ({ providerTaskId: "task" }));
    await expect(outbox({
      repository, lock, dispatch, beforeDispatch: async () => fs.unlinkSync(filePath),
    }).submit(request)).rejects.toBeInstanceOf(ProductionRunLockLostError);
    expect(dispatch).not.toHaveBeenCalled();
    expect(repository.read(request.projectId, request.runId)?.jobs[0].status).toBe("authorized");
  });

  it("refuses acceptance recovery under assertOwned if the Run fencing lock was lost before recordAcceptance", async () => {
    const repository = setup();
    const paths = productionRunPaths(root, "run-1");
    const runLock = createProductionRunLock({ filePath: paths.lock, epochPath: paths.lockEpoch, ownerId: "worker-a" });
    const lease = runLock.acquire();
    const persistAcceptance = vi.fn();
    const dispatch = vi.fn(async () => {
      // Simulate lock loss while dispatch was awaiting network before acceptance could be recorded.
      fs.rmSync(paths.lock, { force: true });
      checkpointPaidResponse({
        vendor: { key: "tapcanvas", name: "TapCanvas", enabled: true, createdAt: "", updatedAt: "", baseUrlHint: "https://api.example" },
        model: { vendorKey: "tapcanvas", modelKey: "seedance-1.0", kind: "image", labelZh: "Test", enabled: true, createdAt: "", updatedAt: "" },
        modeId: "text_to_image",
        source: "profile",
        remoteTaskId: "remote-lock",
        taskId: "provider-task-lock-lost",
        rawAcceptance: { id: "remote-lock" },
      });
      return { providerTaskId: "provider-task-lock-lost" };
    });

    await expect(
      outbox({
        repository,
        lock: runLock,
        lockLease: lease,
        dispatch,
        persistAcceptance,
      }).submit(request),
    ).rejects.toBeInstanceOf(ProductionRunLockLostError);
    expect(persistAcceptance).not.toHaveBeenCalled();
    expect(repository.read("project-1", "run-1")?.jobs[0].status).toBe("submitting");
  });

  it("sync checkpointed receipt followed by transient download failure preserves provider_accepted and returns durableId without re-submitting", async () => {
    const repository = setup();
    const dispatch = vi.fn(async () => {
      checkpointPaidResponse({
        vendor: { key: "tapcanvas", name: "TapCanvas", enabled: true, createdAt: "", updatedAt: "", baseUrlHint: "https://api.example" },
        model: { vendorKey: "tapcanvas", modelKey: "seedance-1.0", kind: "image", labelZh: "Test", enabled: true, createdAt: "", updatedAt: "" },
        modeId: "text_to_image",
        source: "profile",
        remoteTaskId: null,
        taskId: "synthetic-sync-task-2",
        rawAcceptance: { data: [{ url: "https://cdn.example/paid.png" }] },
      });
      throw withResultLandingEvidence(new Error(tagNomiError("retrieval-download", "download interrupted")));
    });

    const result = await outbox({
      repository,
      dispatch,
      persistAcceptance: () => undefined,
    }).submit(request);

    expect(result.providerTaskId).toBe("synthetic-sync-task-2");
    expect(repository.read("project-1", "run-1")?.jobs[0]).toMatchObject({
      status: "provider_accepted",
      providerTaskId: "synthetic-sync-task-2",
    });
    expect(dispatch).toHaveBeenCalledTimes(1);
  });
});
