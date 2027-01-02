import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { compileExecutionContract, type PlanCandidate } from "../capabilityCore/executionContract";
import { createModuleRegistry } from "../capabilityCore/moduleRegistry";
import { createProductionGenerationSubmission } from "./productionGenerationSubmission";
import { SubmissionReceiptUnknownError } from "./submissionOutbox";
import { sealAndApproveProductionGeneration } from "./productionGenerationAuthorizationTestUtils";
import { createProductionRunRepository } from "./productionRunRepository";
import { applyRunControl } from "./productionRunControl";
import { landedAdmission } from "./landFirstTestUtils";
import { submitWhenAvailable } from "./providerSubmissionQueue";
import { ProviderBusyError } from "../tasks/generationSettlement";
import { checkpointPaidResponse } from "./paidSubmissionReceipt";
import { envelopeRefFor } from "./productionGenerationBinding";
import { productionRunPaths } from "./productionRunPaths";
import { createRunObservationDrivers } from "../capabilityCore/appIntegrationRunObservation";
import {
  DISPATCH_CONSENT_WINDOW_MS,
  DispatchConsentLapsedError,
} from "../shared/productionDispatchConsent";
import { requestJson, VendorRequestError } from "../vendor/vendorHttp";
import type { Vendor } from "../catalog/types";

/** 目标：图出得慢也交得到账上；请求出去以后丢了锁，结局只能是「拿到了」或「不知道」，且只交一次。 */
const roots: string[] = [];
const capabilities = { submitIdempotency: true, query: true, reconcile: true, cancel: true };
const registry = createModuleRegistry([{
  moduleId: "generation.single-shot", version: "1.0.0", inputKinds: ["text"], outputKinds: ["image"], modes: ["text-to-image"],
  parameterSchema: {}, assetInputSchema: {},
  providers: [{ providerId: "fixture-provider", models: [{ modelId: "fixture-model", modes: ["text-to-image"], parameterSchema: {}, capabilities }] }],
}]);
const input = { projectId: "project-1", operationId: "op-1" };

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date("2026-12-23T00:00:00.000Z")); });
afterEach(() => {
  vi.useRealTimers();
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

async function setup(imageReply?: unknown) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "nomi-slow-submit-"));
  roots.push(root);
  const now = () => new Date().toISOString();
  const repository = createProductionRunRepository({ projectDirResolver: (id) => id === "project-1" ? root : null });
  const candidate: PlanCandidate = {
    candidateId: "candidate-1", revision: 1, moduleId: "generation.single-shot", providerId: "fixture-provider",
    modelId: "fixture-model", mode: "text-to-image", prompt: "A paper boat", parameters: {}, references: [],
  };
  const contract = compileExecutionContract(candidate, registry);
  repository.createGenerationDraft({
    operationId: "op-1", projectId: "project-1", origin: { host: "semantic-mcp" }, candidate,
    policy: { trustedHosts: ["semantic-mcp"], allowedProviders: ["fixture-provider"], allowedModels: ["fixture-model"], maxSpend: 0, maxAttemptsPerJob: 2 },
  });
  sealAndApproveProductionGeneration({
    repository, projectId: "project-1", operationId: "op-1", immutableProjectUuid: "uuid-1", projectGeneration: 1, projectRevision: 0,
    candidate, contract, now: now(),
    providers: [{ providerId: "fixture-provider", capabilities, buildRequest: (value) => value, submit: async () => ({ providerTaskId: "unused" }) }],
  });
  /** 供应商：回不回、什么时候回由用例定。 */
  let answer!: (value: { providerTaskId: string }) => void;
  let fail!: (error: Error) => void;
  const submit = vi.fn(async () => {
    const result = await new Promise<{ providerTaskId: string }>((resolve, reject) => { answer = resolve; fail = reject; });
    if (imageReply) checkpointPaidResponse({
      vendor: { key: "fixture-provider", name: "Fixture", enabled: true, createdAt: "", updatedAt: "", baseUrlHint: "https://fixture.example" },
      model: { vendorKey: "fixture-provider", modelKey: "fixture-model", kind: "image", labelZh: "Test", enabled: true, createdAt: "", updatedAt: "" },
      modeId: "text_to_image", source: "catalog", taskId: result.providerTaskId, remoteTaskId: null, rawAcceptance: imageReply,
    });
    return result;
  });
  const beforeDispatch = vi.fn((): void => undefined);
  const submission = createProductionGenerationSubmission({
    repository, projectRoot: root, immutableProjectUuid: "uuid-1", projectGeneration: 1, intentMacKey: "test-intent-key",
    beforeDispatch, now,
    provider: { providerId: "fixture-provider", capabilities, buildRequest: (value) => value, submit },
  });
  const started = submission.start({ ...input, admission: await landedAdmission(repository, "project-1", "op-1") });
  const outcome = started.then((value) => ({ value, error: null }), (error: unknown) => ({ value: null, error }));
  await vi.waitFor(() => expect(submit).toHaveBeenCalledTimes(1));
  const job = () => repository.read("project-1", "op-1")!.jobs[0];
  return { root, repository, submission, submit, beforeDispatch, outcome, job, answer: (id = "task-1") => answer({ providerTaskId: id }), fail: (e: Error) => fail(e) };
}

const lockFile = (root: string) => productionRunPaths(root, "op-1").lock;
/** 合盖睡过去：钟跳过一个租期，定时器没机会跑。 */
const sleepPastLease = () => vi.setSystemTime(Date.now() + 5 * 60_000);
/** 别的活着的进程接走了锁。 */
const takeOver = (root: string, pid = process.ppid) => fs.writeFileSync(lockFile(root), JSON.stringify({
  schemaVersion: 1, ownerId: "another-host", pid, acquiredAt: new Date().toISOString(),
  expiresAt: new Date(Date.now() + 30_000).toISOString(), fencingEpoch: 99, nonce: "theirs",
}));

it("limits the busy provider independently and drains waiters when a slot opens", async () => {
  let release!: () => void;
  const slot = new Promise<void>(resolve => { release = resolve; });
  let refused = false;
  const first = vi.fn(async () => {
    if (!refused) {
      refused = true;
      throw new ProviderBusyError();
    }
    await slot;
    return "accepted";
  });
  const pending = submitWhenAvailable("busy", first);
  await vi.advanceTimersByTimeAsync(1100);
  expect(first).toHaveBeenCalledTimes(2);
  const second = vi.fn(async () => "next");
  const beforeWait = vi.fn();
  const waiting = submitWhenAvailable("busy", second, undefined, beforeWait);
  expect(beforeWait).toHaveBeenCalledOnce();
  await expect(submitWhenAvailable("other", async () => "free")).resolves.toBe("free");
  expect(second).not.toHaveBeenCalled();
  release();
  await expect(Promise.all([pending, waiting])).resolves.toEqual(["accepted", "next"]);
  expect(second).toHaveBeenCalledTimes(1);
});

it("recovers provider concurrency gradually after consecutive successes", async () => {
  // 同一波突发里：先触发一次 429 压到 capacity=1，再连着 3 次成功回升到 capacity=2，确认随后两条能并行进入。
  let busyTriggered = false;
  let inFlight = 0;
  let peakConcurrent = 0;
  const gates: Array<() => void> = [];
  let releaseBlocker!: () => void;
  const firstDone = new Promise<void>((resolve) => { releaseBlocker = resolve; });
  const runBatch = [
    submitWhenAvailable("aimd-wave", async () => {
      if (!busyTriggered) {
        busyTriggered = true;
        throw new ProviderBusyError("busy", { retryAfterMs: 100 });
      }
      return "ok-1";
    }),
    submitWhenAvailable("aimd-wave", async () => "ok-2"),
    submitWhenAvailable("aimd-wave", async () => "ok-3"),
    submitWhenAvailable("aimd-wave", async () => {
      releaseBlocker();
      return "ok-4";
    }),
  ];
  // 先让前 4 条里至少 3 条连续成功把 capacity 从 1 升到 2，同时再挂两条并发探针（在 lane 仍活跃时入队）
  const probes = [
    submitWhenAvailable("aimd-wave", async () => {
      await firstDone;
      inFlight += 1;
      peakConcurrent = Math.max(peakConcurrent, inFlight);
      await new Promise<void>((resolve) => { gates.push(resolve); });
      inFlight -= 1;
      return "probe-1";
    }),
    submitWhenAvailable("aimd-wave", async () => {
      await firstDone;
      inFlight += 1;
      peakConcurrent = Math.max(peakConcurrent, inFlight);
      await new Promise<void>((resolve) => { gates.push(resolve); });
      inFlight -= 1;
      return "probe-2";
    }),
  ];
  await vi.advanceTimersByTimeAsync(300);
  await vi.waitFor(() => expect(gates.length).toBe(2));
  expect(peakConcurrent).toBe(2);
  gates.forEach((resolve) => resolve());
  await expect(Promise.all([...runBatch, ...probes])).resolves.toEqual(["ok-1", "ok-2", "ok-3", "ok-4", "probe-1", "probe-2"]);
});

it.each([0, -5_000])("keeps its own pace when a busy provider asks to wait %i ms", async (retryAfterMs) => {
  const submit = vi.fn(async () => {
    if (submit.mock.calls.length < 3) throw new ProviderBusyError("busy", { retryAfterMs });
    return "accepted";
  });
  const pending = submitWhenAvailable(`no-wait-${retryAfterMs}`, submit);
  await vi.advanceTimersByTimeAsync(900);
  expect(submit).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(200);
  expect(submit).toHaveBeenCalledTimes(2);
  await vi.advanceTimersByTimeAsync(2_100);
  await expect(pending).resolves.toBe("accepted");
  expect(submit).toHaveBeenCalledTimes(3);
});

describe("slow synchronous provider", () => {
  it.each([20, 35, 40, 45, 100])("records the acceptance after %i seconds and sends once", async (seconds) => {
    const run = await setup();
    await vi.advanceTimersByTimeAsync(seconds * 1000);
    run.answer();
    expect((await run.outcome).value).toMatchObject({ providerTaskId: "task-1" });
    expect(run.job()).toMatchObject({ status: "provider_accepted", providerTaskId: "task-1" });
    expect(run.submit).toHaveBeenCalledTimes(1);
  });

  it("releases the run lock while queued, then seals the original attempt only once", async () => {
    const run = await setup();
    run.fail(Object.assign(new Error("concurrency limit reached"), {
      providerAnswer: { httpStatus: 429, taskIdReturned: false, envelopeFailure: false, concurrencyBusy: true },
    }));
    await vi.advanceTimersByTimeAsync(100);
    expect(run.job()).toMatchObject({ status: "authorized", providerBusyCount: 1 });
    expect(fs.existsSync(lockFile(run.root))).toBe(false);
    await vi.advanceTimersByTimeAsync(1000);
    expect(run.submit).toHaveBeenCalledTimes(2);
    run.answer("accepted-once");
    expect((await run.outcome).value).toMatchObject({ providerTaskId: "accepted-once", attempt: 1 });
    expect(run.job().status).toBe("provider_accepted");
  });

  it("cannot submit a busy retry cancelled after admission but before the outbox write", async () => {
    const run = await setup();
    const read = () => run.repository.read(input.projectId, input.operationId)!;
    expect(run.beforeDispatch).toHaveBeenCalledTimes(1);
    run.beforeDispatch.mockImplementationOnce(() => {
      // Do not return this promise. Cancel between the two await continuations.
      void Promise.resolve().then(() => undefined).then(() => {
        const current = read();
        applyRunControl(run.repository, input.projectId, input.operationId, current, {
          commandId: "cancel-after-retry-admission",
          expectedRevision: current.revision,
          type: "run.control",
          payload: { action: "cancel" },
          issuedAt: new Date().toISOString(),
        });
      });
    });

    run.fail(Object.assign(new Error("concurrency limit reached"), {
      providerAnswer: { httpStatus: 429, taskIdReturned: false, envelopeFailure: false, concurrencyBusy: true },
    }));
    await vi.advanceTimersByTimeAsync(100);

    const job = run.job()!;
    expect(job).toMatchObject({ status: "authorized", providerBusyCount: 1 });
    const reservationId = `${input.operationId}:${job.jobId}:${job.attempt}`;
    const reservation = () => run.repository.readBudgetLedger(input.projectId, input.operationId).reservations[reservationId];
    expect(reservation()?.status).toBe("reserved");

    await vi.advanceTimersByTimeAsync(1100);
    expect(run.beforeDispatch).toHaveBeenCalledTimes(2);
    expect(read().status).toBe("cancelled");
    expect(reservation()?.status).toBe("released");
    expect(run.submit).toHaveBeenCalledTimes(1);
    expect(run.job()).toMatchObject({ status: "authorized", providerBusyCount: 1 });
    expect(run.job()!.providerTaskId).toBeFalsy();
  });

  it.each(["cancel", "pause"] as const)("%s settles only terminal queued reservations", async (action) => {
    const run = await setup();
    run.fail(Object.assign(new Error("concurrency limit reached"), {
      providerAnswer: { httpStatus: 429, taskIdReturned: false, envelopeFailure: false, concurrencyBusy: true },
    }));
    await vi.advanceTimersByTimeAsync(100);

    const job = run.job()!;
    expect(job).toMatchObject({ status: "authorized", providerBusyCount: 1 });
    expect(job.providerTaskId).toBeFalsy();

    const reservationId = `${input.operationId}:${job.jobId}:${job.attempt}`;
    const reservation = () => run.repository.readBudgetLedger(input.projectId, input.operationId).reservations[reservationId];
    expect(reservation()?.status).toBe("reserved");

    const read = () => run.repository.read(input.projectId, input.operationId)!;
    if (action === "pause" && read().status !== "running") {
      const current = read();
      run.repository.execute(input.projectId, input.operationId, {
        commandId: "busy-test-running",
        expectedRevision: current.revision,
        type: "run.status",
        payload: { status: "running" },
        issuedAt: new Date().toISOString(),
      });
    }

    const current = read();
    applyRunControl(run.repository, input.projectId, input.operationId, current, {
      commandId: `busy-test-${action}`,
      expectedRevision: current.revision,
      type: "run.control",
      payload: { action },
      issuedAt: new Date().toISOString(),
    });

    expect(reservation()?.status).toBe(action === "cancel" ? "released" : "reserved");
    await vi.advanceTimersByTimeAsync(1100);
    expect(run.submit).toHaveBeenCalledTimes(1);
    expect(read().status).toBe(action === "cancel" ? "cancelled" : "paused");
    expect(reservation()?.status).toBe(action === "cancel" ? "released" : "reserved");
  });

  it.each(["accepted", "unknown"] as const)("cancel preserves %s provider evidence", async (evidence) => {
    const run = await setup();
    if (evidence === "accepted") {
      run.answer("accepted-17");
    } else {
      run.fail(Object.assign(new Error("ambiguous busy response"), {
        providerAnswer: { httpStatus: 429, taskIdReturned: true, envelopeFailure: false, concurrencyBusy: true },
      }));
    }
    await run.outcome;

    const job = run.job()!;
    const reservationId = `${input.operationId}:${job.jobId}:${job.attempt}`;
    const reservation = () => run.repository.readBudgetLedger(input.projectId, input.operationId).reservations[reservationId];

    if (evidence === "accepted") {
      expect(job.providerTaskId).toBe("accepted-17");
      expect(job.status).toBe("provider_accepted");
    } else {
      expect(job.status).toBe("submission_unknown");
      expect(reservation()?.status).toBe("unsettled");
    }

    const before = reservation()?.status;
    expect(before).toBeDefined();
    expect(before).not.toBe("released");

    const current = run.repository.read(input.projectId, input.operationId)!;
    applyRunControl(run.repository, input.projectId, input.operationId, current, {
      commandId: `cancel-${evidence}`,
      expectedRevision: current.revision,
      type: "run.control",
      payload: { action: "cancel" },
      issuedAt: new Date().toISOString(),
    });

    await vi.advanceTimersByTimeAsync(1100);
    expect(run.submit).toHaveBeenCalledTimes(1);
    expect(reservation()?.status).toBe(before);
  });

  it("does not reconnect a busy retry after the user cancelled its run", async () => {
    const run = await setup();
    const read = () => run.repository.read(input.projectId, input.operationId)!;
    run.fail(Object.assign(new Error("concurrency limit reached"), {
      providerAnswer: { httpStatus: 429, taskIdReturned: false, envelopeFailure: false, concurrencyBusy: true },
    }));
    await vi.advanceTimersByTimeAsync(100);
    expect(run.job()).toMatchObject({ status: "authorized", providerBusyCount: 1 });
    expect(fs.existsSync(lockFile(run.root))).toBe(false);
    await vi.advanceTimersByTimeAsync(1000);
    expect(run.submit).toHaveBeenCalledTimes(2);
    expect(run.job()!.status).toBe("submitting");
    const current = read();
    const reservationId = [current.runId, run.job()!.jobId, run.job()!.attempt].join(":");
    const budget = () => run.repository.readBudgetLedger(input.projectId, input.operationId).reservations[reservationId]?.status;
    applyRunControl(run.repository, input.projectId, input.operationId, current, {
      commandId: "cancel-during-reconnect",
      expectedRevision: current.revision,
      type: "run.control",
      payload: { action: "cancel" },
      issuedAt: new Date().toISOString(),
    });
    expect(read().status).toBe("cancelled");
    expect(budget()).toBe("reserved");
    // 连接尚无结果时保留预留。确定未写出后，撤销应使这次重连失去许可。
    const cause = Object.assign(new Error("connect ECONNREFUSED 127.0.0.1:9"), { code: "ECONNREFUSED", syscall: "connect" });
    run.fail(Object.assign(new TypeError("fetch failed"), { cause }));
    await vi.advanceTimersByTimeAsync(100);
    const calls = run.submit.mock.calls.length;
    if (calls > 2) run.answer("accepted-after-cancel"); // 收尾意外的第三次假提交，避免挂住 Run 锁。
    await run.outcome;
    expect({ calls, status: read().status, budget: budget(), taskId: run.job()!.providerTaskId || null })
      .toEqual({ calls: 2, status: "cancelled", budget: "released", taskId: null });
  });

  it("releases a busy refusal arriving after cancellation", async () => {
    const run = await setup();
    const current = run.repository.read(input.projectId, input.operationId)!;
    const job = run.job()!;
    const reservationId = `${input.operationId}:${job.jobId}:${job.attempt}`;
    const reservation = () => run.repository.readBudgetLedger(input.projectId, input.operationId).reservations[reservationId];

    expect(job.status).toBe("submitting");
    expect(reservation()?.status).toBe("reserved");

    applyRunControl(run.repository, input.projectId, input.operationId, current, {
      commandId: "cancel-before-refusal",
      expectedRevision: current.revision,
      type: "run.control",
      payload: { action: "cancel" },
      issuedAt: new Date().toISOString(),
    });

    expect(reservation()?.status).toBe("reserved");
    run.fail(Object.assign(new Error("concurrency limit reached"), {
      providerAnswer: { httpStatus: 429, taskIdReturned: false, envelopeFailure: false, concurrencyBusy: true },
    }));

    await vi.advanceTimersByTimeAsync(1200);
    expect(run.submit).toHaveBeenCalledTimes(1);
    expect(reservation()?.status).toBe("released");
  });

  it("reopening an expired semantic single-shot queue releases its reservation without paying again", async () => {
    const run = await setup();

    run.fail(Object.assign(new Error("concurrency limit reached"), {
      providerAnswer: {
        httpStatus: 429,
        taskIdReturned: false,
        envelopeFailure: false,
        concurrencyBusy: true,
      },
    }));

    await vi.advanceTimersByTimeAsync(100);

    const queued = run.job()!;
    expect(queued).toMatchObject({
      status: "authorized",
      providerBusyCount: 1,
      attempt: 1,
    });
    expect(queued.providerTaskId).toBeFalsy();

    const reservationId = `${input.operationId}:${queued.jobId}:${queued.attempt}`;
    const reservation = () => run.repository
      .readBudgetLedger(input.projectId, input.operationId)
      .reservations[reservationId];

    expect(reservation()?.status).toBe("reserved");

    vi.setSystemTime(Date.now() + DISPATCH_CONSENT_WINDOW_MS);
    await vi.advanceTimersByTimeAsync(1_100);

    expect((await run.outcome).error)
      .toBeInstanceOf(DispatchConsentLapsedError);
    expect(run.submit).toHaveBeenCalledTimes(1);
    expect(run.job()).toMatchObject({
      status: "authorized",
      providerBusyCount: 1,
    });
    expect(reservation()?.status).toBe("reserved");

    const drivers = createRunObservationDrivers({
      repository: run.repository,
      buildSchedulerForRun: () => null,
      buildSubmissionForRun: () => run.submission,
    });

    const start = vi.spyOn(run.submission, "start");

    try {
      drivers.kickSchedulerForRun(input.projectId, input.operationId);

      await vi.waitFor(() => {
        expect(start).toHaveBeenCalledTimes(1);
        expect(run.job()).toMatchObject({
          status: "needs_attention",
          errorCode: "provider_rejected",
          attempt: 1,
        });
        expect(reservation()?.status).toBe("released");
      });

      expect(run.job()!.providerTaskId).toBeFalsy();
      expect(run.submit).toHaveBeenCalledTimes(1);

      drivers.kickSchedulerForRun(input.projectId, input.operationId);
      await vi.advanceTimersByTimeAsync(1_100);

      expect(start).toHaveBeenCalledTimes(1);
      expect(run.submit).toHaveBeenCalledTimes(1);
      expect(reservation()?.status).toBe("released");
    } finally {
      start.mockRestore();
      drivers.stop();
    }
  });

  it("records an unknown outcome, not a lock error, when the provider itself times out", async () => {
    const run = await setup();
    await vi.advanceTimersByTimeAsync(150_000);
    run.fail(new Error("fetch failed: headers timeout"));
    expect((await run.outcome).error).toBeInstanceOf(SubmissionReceiptUnknownError);
    expect(run.job().status).toBe("submission_unknown");
  });
});

describe("the lock is lost after the request left", () => {
  it.each([{ url: "https://fixture.example/result.png" }, { b64_json: "aW1hZ2U=" }])(
    "preserves the paid checkpoint across sleep under a fresh lease (%j)", async (image) => {
      const reply = { data: [image] };
      const run = await setup(reply);
      const paths = productionRunPaths(run.root, input.operationId);
      const epoch = () => JSON.parse(fs.readFileSync(paths.lockEpoch, "utf8")).fencingEpoch;
      const before = epoch();
      sleepPastLease();
      run.answer();
      expect((await run.outcome).value).toMatchObject({ providerTaskId: "task-1" });
      expect(epoch()).toBe(before + 1);
      const file = path.join(run.root, envelopeRefFor(input.operationId, run.job().jobId));
      expect(JSON.parse(fs.readFileSync(file, "utf8")).acceptance.rawAcceptance).toEqual(reply);
      expect(run.submit).toHaveBeenCalledTimes(1);
    },
  );

  it("recovers the accepted result from the envelope when the lease slept past", async () => {
    const run = await setup();
    sleepPastLease();
    run.answer();
    expect((await run.outcome).value).toMatchObject({ providerTaskId: "task-1" });
    expect(run.job()).toMatchObject({ status: "provider_accepted", providerTaskId: "task-1" });
    expect(run.submit).toHaveBeenCalledTimes(1);
  });

  it("says unknown when the lease slept past and there is no receipt", async () => {
    const run = await setup();
    sleepPastLease();
    run.fail(new Error("socket hang up"));
    expect((await run.outcome).error).toBeInstanceOf(SubmissionReceiptUnknownError);
    expect(run.job().status).toBe("submission_unknown");
    expect(run.submit).toHaveBeenCalledTimes(1);
  });

  it("leaves a newer lease in the same process alone", async () => {
    const run = await setup();
    takeOver(run.root, process.pid);
    run.answer();
    expect((await run.outcome).error).toBeInstanceOf(SubmissionReceiptUnknownError);
    expect(run.job().status).toBe("submitting");
  });

  it.each(["answered", "failed"] as const)("writes nothing once another live process holds the lock (%s)", async (how) => {
    const run = await setup();
    const file = path.join(run.root, envelopeRefFor(input.operationId, run.job().jobId));
    const sealed = fs.readFileSync(file, "utf8");
    takeOver(run.root);
    if (how === "answered") run.answer(); else run.fail(new Error("socket hang up"));
    expect((await run.outcome).error).toBeInstanceOf(SubmissionReceiptUnknownError);
    expect((await run.outcome).error).toMatchObject({ message: expect.stringContaining("NOMI_ERR::submission-unknown::") });
    expect(fs.readFileSync(file, "utf8")).toBe(sealed);
    expect(run.job().status).toBe("submitting");
    expect(run.submit).toHaveBeenCalledTimes(1);
  });

  it("429 带错误码 1002 按 Retry-After 排队发出去且成功 1 次；同样的 429 换成余额不足立刻说没钱、不重试", async () => {
    const httpVendor: Vendor = {
      key: "metaso", name: "秘塔 AI", enabled: true, createdAt: "", updatedAt: "",
      baseUrlHint: "https://metaso.cn", authType: "none",
    };
    const makeSubmission = (fetchImpl: typeof fetch) => {
      const root = fs.mkdtempSync(path.join(os.tmpdir(), "nomi-429-queue-"));
      roots.push(root);
      const now = () => new Date().toISOString();
      const repository = createProductionRunRepository({ projectDirResolver: (id) => id === "project-1" ? root : null });
      const candidate: PlanCandidate = {
        candidateId: "candidate-1", revision: 1, moduleId: "generation.single-shot", providerId: "fixture-provider",
        modelId: "fixture-model", mode: "text-to-image", prompt: "A paper boat", parameters: {}, references: [],
      };
      const contract = compileExecutionContract(candidate, registry);
      repository.createGenerationDraft({
        operationId: "op-1", projectId: "project-1", origin: { host: "semantic-mcp" }, candidate,
        policy: { trustedHosts: ["semantic-mcp"], allowedProviders: ["fixture-provider"], allowedModels: ["fixture-model"], maxSpend: 0, maxAttemptsPerJob: 2 },
      });
      sealAndApproveProductionGeneration({
        repository, projectId: "project-1", operationId: "op-1", immutableProjectUuid: "uuid-1", projectGeneration: 1, projectRevision: 0,
        candidate, contract, now: now(),
        providers: [{ providerId: "fixture-provider", capabilities, buildRequest: (value) => value, submit: async () => ({ providerTaskId: "unused" }) }],
      });
      let accepted = 0;
      const submit = vi.fn(async () => {
        const payload = await requestJson(httpVendor, "", "POST", "https://metaso.cn/api/minimax/v2/image_generation", {}, {}, { prompt: "A paper boat" }, undefined, { fetchImpl }) as { task_id: string };
        accepted += 1;
        return { providerTaskId: payload.task_id };
      });
      const submission = createProductionGenerationSubmission({
        repository, projectRoot: root, immutableProjectUuid: "uuid-1", projectGeneration: 1, intentMacKey: "test-intent-key",
        now,
        provider: { providerId: "fixture-provider", capabilities, buildRequest: (value) => value, submit },
      });
      return { repository, submission, submit, acceptedCount: () => accepted };
    };

    // 1) 429 + 秘塔错误码 1002 + Retry-After: 3 → 排队等 3 秒后再发，总成功提交 1 次
    let busyCalls = 0;
    const busyRun = makeSubmission(vi.fn(async () => {
      busyCalls += 1;
      if (busyCalls === 1) {
        return Response.json({ code: 1002, message: "请求频率超限" }, { status: 429, headers: { "Retry-After": "3" } });
      }
      return Response.json({ task_id: "metaso-task-1" }, { status: 200 });
    }) as unknown as typeof fetch);
    const busyPending = busyRun.submission.start({ ...input, admission: await landedAdmission(busyRun.repository, "project-1", "op-1") });
    await vi.waitFor(() => expect(busyCalls).toBe(1));
    await vi.advanceTimersByTimeAsync(2_000);
    expect(busyCalls).toBe(1); // 遵守 Retry-After: 3，2 秒时不能提前重发
    await vi.advanceTimersByTimeAsync(1_200);
    await expect(busyPending).resolves.toMatchObject({ providerTaskId: "metaso-task-1" });
    expect(busyCalls).toBe(2);
    expect(busyRun.acceptedCount()).toBe(1);

    // 2) 同样的 429 换成余额不足 → 立刻报 balance、不重试
    let balanceCalls = 0;
    const balanceRun = makeSubmission(vi.fn(async () => {
      balanceCalls += 1;
      return Response.json(
        { error: { code: "insufficient_quota", message: "账户余额不足，请充值" } },
        { status: 429, headers: { "Retry-After": "1" } },
      );
    }) as unknown as typeof fetch);
    const balanceErr = await balanceRun.submission.start({ ...input, admission: await landedAdmission(balanceRun.repository, "project-1", "op-1") }).catch((e) => e);
    expect(balanceErr).toBeInstanceOf(VendorRequestError);
    expect((balanceErr as VendorRequestError).structured).toMatchObject({ category: "balance", retryable: false });
    await vi.advanceTimersByTimeAsync(5_000);
    expect(balanceCalls).toBe(1);
    expect(balanceRun.acceptedCount()).toBe(0);
  });
});
