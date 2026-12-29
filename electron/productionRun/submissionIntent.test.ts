import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createProductionRunRepository } from "./productionRunRepository";
import { listPendingSpendConfirms, projectAppPendingSpendConfirm, projectPendingSpendConfirm } from "./productionPendingSpend";
import { isProductionRunTask } from "../../src/workbench/production/productionRunView";
import { buildProductionRunTaskRows, productionRunTaskLabels } from "../../src/workbench/taskCenter/productionRunTaskCenter";
import { createSubmissionIntent } from "./submissionIntent";
import { SubmissionNotDispatchedError } from "./submissionOutbox";
import { handOffToNetwork, withResultLandingEvidence } from "../outboundDispatchEvidence";
import { bundleColdProcess } from "../testSupport/coldProcess.testkit";

vi.mock("electron", () => ({ app: { getPath: () => os.tmpdir(), getName: () => "Nomi" }, ipcMain: { on() {}, handle() {} } }));
const decide = vi.hoisted(() => vi.fn());
vi.mock("../capabilityCore/rendererBridge", () => ({ requestRendererDecision: decide }));
const exec = promisify(execFile);
const scope = ["model-trial", "example", "model"];
const request = { vendor: "example", model: "model", kind: "text_to_image", prompt: "apple", params: {}, spendDecidedBy: "policy:full_auto" };
let root: string;
let cold: Awaited<ReturnType<typeof bundleColdProcess>>;
beforeAll(async () => { cold = await bundleColdProcess("submission-intent-host.mjs", { electron: "cold-host-electron.cjs" }); });
afterAll(() => cold?.dispose());
beforeEach(() => {
  decide.mockReset();
  root = fs.mkdtempSync(path.join(os.tmpdir(), "intent-matrix-"));
  vi.stubEnv("NOMI_SETTINGS_DIR", root);
});
afterEach(() => { vi.unstubAllEnvs(); fs.rmSync(root, { recursive: true, force: true }); });
const open = () => createSubmissionIntent({ root, scope });
const claim = () => {
  const claimed = open().claim(request);
  if (!claimed.owned) throw new Error("fixture did not own initial claim");
  return claimed;
};
async function anotherHost(prompt = "changed") {
  const { stdout } = await exec(process.execPath, [cold.file, root, prompt]);
  return JSON.parse(stdout);
}

describe("试跑写记录时撞上损坏或被占着的生命周期锁", () => {
  afterEach(() => { vi.useRealTimers(); });
  function runtimeFile(dir: string): string {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isFile() && entry.name === "runtime.json") return full;
      if (entry.isDirectory()) { try { return runtimeFile(full); } catch { /* keep looking */ } }
    }
    throw new Error("no runtime envelope here");
  }
  async function accepted() {
    const intent = open();
    const first = claim();
    await intent.submit(first, async () => ({ id: "remote-job", status: "queued", assets: [] }));
    return { intent, jobId: first.job.jobId, lockFile: `${runtimeFile(root)}.lifecycle-lock` };
  }

  it("坏记录放了超过一个租期：调用返回，这次的结果也记上了", async () => {
    const { intent, jobId, lockFile } = await accepted();
    fs.writeFileSync(lockFile, "");
    const stamped = new Date(Date.now() - 31_000);
    fs.utimesSync(lockFile, stamped, stamped);

    await intent.recordResult(jobId, { id: "remote-job", status: "running", assets: [] });

    expect(intent.read()?.result?.status).toBe("running");
    expect(fs.existsSync(lockFile)).toBe(false);
  });

  it("别的进程一直占着：等到期限就返回，不挂死；这次没记上，下一次观察再问供应商", async () => {
    const { intent, jobId, lockFile } = await accepted();
    fs.writeFileSync(lockFile, JSON.stringify({ schemaVersion: 1, ownerId: "alive", pid: 1, acquiredAt: new Date().toISOString(), expiresAt: new Date(Date.now() + 600_000).toISOString(), fencingEpoch: 1, nonce: "n" }));
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
    let returned = false;
    const recording = intent.recordResult(jobId, { id: "remote-job", status: "running", assets: [] }).then(() => { returned = true; });

    await vi.advanceTimersByTimeAsync(44_000);
    expect(returned).toBe(false);
    await vi.advanceTimersByTimeAsync(2_000);
    await recording;

    expect(returned).toBe(true);
    expect(intent.read()?.result?.status).not.toBe("running");
    expect(fs.existsSync(lockFile)).toBe(true);
  });
});

describe("shared durable submission intent", () => {
  it("claim is pending, only one confirmed Run may reach transport", async () => {
    const intent = open();
    const first = claim();
    const repo = createProductionRunRepository({ projectDirResolver: () => root });
    const read = () => repo.read("app-executions", first.receipt.intentId)!;
    const approvals = () => repo.readApprovals("app-executions", first.receipt.intentId);
    expect(approvals()).toEqual([]);
    expect(read().jobs[0].status).toBe("authorization_required");
    const expectHidden = () => {
      expect(read().generationPlan?.presentations).toEqual([]);
      expect(projectPendingSpendConfirm(read())).toBeUndefined();
      expect(listPendingSpendConfirms(repo.listRuns("app-executions"), () => undefined)).toEqual([]);
      const summaries = repo.list("app-executions");
      expect(summaries).toMatchObject([{ runId: first.receipt.intentId, generationPlan: { state: "draft", cardHidden: true } }]);
      expect(isProductionRunTask(summaries[0])).toBe(false);
      expect(buildProductionRunTaskRows(summaries, productionRunTaskLabels(String))).toEqual([]);
    };
    expectHidden();
    expect(first.pending.operationId).toBe(first.receipt.intentId);
    expect(first.pending).toEqual(projectAppPendingSpendConfirm(read(), first.job.jobId));
    expect(first.pending).not.toHaveProperty("presentationId");
    expect(projectAppPendingSpendConfirm(read(), "other-job")).toBeUndefined();
    expect(projectAppPendingSpendConfirm({ ...read(), projectId: "project-1" }, first.job.jobId)).toBeUndefined();
    const dispatch = vi.fn(async () => ({ id: "real-task", status: "queued", assets: [] }));
    await intent.submit(first, dispatch);
    expect(approvals()).toMatchObject([{ runId: first.receipt.intentId, jobIds: [first.job.jobId], maxAttemptsPerJob: 1 }]);
    expectHidden();
    expect(projectAppPendingSpendConfirm(read(), first.job.jobId)).toBeUndefined();
    expect(read().jobs[0].providerTaskId).toBe("real-task");
    await expect(intent.submit(first, dispatch)).rejects.toThrow();
    expect(dispatch).toHaveBeenCalledTimes(1);
  });
  it.each([
    { scenario: "ordinary", ask: false },
    { scenario: "browser", ask: true },
    { scenario: "unknown", ask: true },
    { scenario: "explicit", ask: true },
  ])("local price and policy respect mandatory decisions ($scenario)", async ({ scenario, ask }) => {
    const local = { ...request, vendor: "comfyui-local" };
    const intent = createSubmissionIntent({ root, scope: ["model-trial", local.vendor, local.model] });
    const previous = scenario === "explicit" ? intent.claim(local) : undefined;
    if (previous && !previous.owned) throw new Error("expected the first order");
    if (previous) await intent.submit(previous, async () => ({ id: "previous", status: "succeeded" }));
    const attempt = intent.claim({
      ...local, spendDecidedBy: scenario === "ordinary" ? "user" : "policy:full_auto",
      ...(scenario === "browser" ? { source: { kind: "browser", subject: "image" } as const } : {}),
      ...(scenario === "unknown" ? { priorOutcomeUnknown: true } : {}),
    }, previous?.job.jobId);
    if (!attempt.owned) throw new Error("expected a new claim");
    const dispatch = vi.fn(async () => ({ id: "accepted", status: "succeeded" }));
    decide.mockResolvedValue({ confirmed: false });
    const submitted = intent.submit(attempt, dispatch);
    if (ask) {
      await expect(submitted).rejects.toThrow("not confirmed");
      expect(decide).toHaveBeenCalledWith("spend.confirm", expect.objectContaining({ operationId: attempt.receipt.operationId }));
    } else {
      await expect(submitted).resolves.toMatchObject({ id: "accepted" });
    }
    expect(decide).toHaveBeenCalledTimes(ask ? 1 : 0);
    expect(dispatch).toHaveBeenCalledTimes(ask ? 0 : 1);
    if (scenario === "explicit") {
      // A fresh caller gets one safe retry. The declined order still requires a human decision.
      const reopened = createSubmissionIntent({ root, scope: ["model-trial", local.vendor, local.model] });
      const retry = reopened.claim(local);
      if (!retry.owned) throw new Error("expected a retry after refusal");
      await expect(reopened.submit(retry, dispatch)).rejects.toThrow("not confirmed");
      expect(decide).toHaveBeenCalledTimes(2);
      expect(dispatch).not.toHaveBeenCalled();
    }
  });

  // 本机工作流首单不问；重开一单、上一单不知道成没成，档位代答也得问一次——问过答应了，就只发一次。
  it.each([["explicit"], ["unknown"]])("a local order that had to be asked about is sent exactly once after yes (%s)", async (scenario) => {
    const local = { ...request, vendor: "comfyui-local", spendDecidedBy: "user" };
    const intent = createSubmissionIntent({ root, scope: ["model-trial", local.vendor, local.model] });
    const first = intent.claim(local);
    if (!first.owned) throw new Error("expected the first order");
    const sent = vi.fn(async () => {
      if (scenario === "unknown" && sent.mock.calls.length === 1) throw new Error("socket closed after the request left");
      return { id: `task-${sent.mock.calls.length}`, status: "succeeded" };
    });
    const opened = intent.submit(first, sent);
    if (scenario === "unknown") await expect(opened).rejects.toThrow();
    else await opened;
    expect(intent.read()?.accepted).toBe(scenario === "unknown" ? "unknown" : "accepted");
    expect(decide).not.toHaveBeenCalled();
    decide.mockResolvedValue({ confirmed: true });
    const again = intent.claim({ ...local, spendDecidedBy: "policy:full_auto" }, first.job.jobId);
    if (!again.owned) throw new Error("expected a new order");
    await intent.submit(again, sent);
    expect(decide).toHaveBeenCalledTimes(1);
    expect(sent).toHaveBeenCalledTimes(2);
    expect(intent.claim(local).owned).toBe(false);
  });

  it("rejects a changed quote before asking or writing approval, even without a panel presentation", async () => {
    const intent = open();
    const attempt = claim();
    const repo = createProductionRunRepository({ projectDirResolver: () => root });
    const dispatch = vi.fn(async () => ({ id: "never" }));
    const pending = { ...attempt.pending, quoteId: "stale" };
    await expect(intent.submit({ ...attempt, pending }, dispatch)).rejects.toThrow("generation_presentation_stale");
    expect(repo.readApprovals("app-executions", attempt.pending.runId)).toEqual([]);
    expect(decide).not.toHaveBeenCalled();
    expect(dispatch).not.toHaveBeenCalled();
  });

  it("does not authorize a superseded attempt or a mutated order", async () => {
    const intent = open();
    const first = claim();
    const dispatch = vi.fn(async () => ({ id: "never" }));
    first.frozen.model = "other";
    await expect(intent.submit(first, dispatch)).rejects.toThrow("not current");
    first.frozen.model = request.model;
    const next = intent.claim(request, first.job.jobId);
    expect(next.receipt.operationId).not.toBe(first.receipt.operationId);
    await expect(intent.submit(first, dispatch)).rejects.toThrow("not current");
    expect(dispatch).not.toHaveBeenCalled();
  });

  it("binds the admission to the approved node, model and one attempt", async () => {
    const intent = open();
    const first = claim();
    const id = first.receipt.operationId;
    await intent.submit(first, async (payload, admission, options) => {
      expect(options.idempotencyKey).toBe(`${id}:attempt-1:1`);
      const charge = { vendorKey: payload.vendor, modelKey: request.model, nodeId: id,
        request: { kind: "text_to_image" as const, prompt: request.prompt } };
      await expect(admission.spendGate({ ...charge, modelKey: "other" })).rejects.toThrow();
      await expect(admission.spendGate({ ...charge, nodeId: "other" })).rejects.toThrow();
      await admission.spendGate(charge);
      await expect(admission.spendGate(charge)).rejects.toThrow();
      return { id: "only-once", status: "succeeded" };
    });
    expect(intent.current().taskId).toBe("only-once");
  });

  it("only a durable bounded safe-failure budget can retry; a third call cannot allocate", async () => {
    const intent = open();
    const first = claim();
    await expect(intent.submit(first, async () => { throw new SubmissionNotDispatchedError(new Error("never sent"), "never_reached_network"); })).rejects.toThrow();
    const retry = open().claim(request);
    expect(retry.owned).toBe(true);
    if (!retry.owned) return;
    await expect(open().submit(retry, async () => { throw new SubmissionNotDispatchedError(new Error("never sent"), "never_reached_network"); })).rejects.toThrow();
    expect(open().claim(request).owned).toBe(false);
    expect((await anotherHost()).owned).toBe(false);
    expect(open().read()?.accepted).toBe("not_sent");
    expect(open().read()?.allowedActions).not.toContain("retry");
  });

  it("a new-order request references the current attempt, forces human authorization, and replays idempotently", async () => {
    const intent = open();
    const first = claim();
    await expect(intent.submit(first, async () => { throw new Error("unknown"); })).rejects.toThrow();
    const next = open().claim({ ...request, spendDecidedBy: "user" }, first.job.jobId);
    expect(next.owned).toBe(true);
    if (!next.owned) return;
    expect(next.job.jobId).not.toBe(first.job.jobId);
    expect(open().claim(request, first.job.jobId).owned).toBe(false);
    decide.mockResolvedValue({ confirmed: true });
    const dispatch = vi.fn(async () => { throw new SubmissionNotDispatchedError(new Error("offline"), "never_reached_network"); });
    await expect(intent.submit(next, dispatch)).rejects.toThrow();
    expect(decide).toHaveBeenCalledTimes(1);
    expect(dispatch).toHaveBeenCalledTimes(1);
    const retry = open().claim(request);
    expect(retry.receipt.request?.spendDecidedBy).toBe("user");
    expect(open().read(first.job.jobId)?.accepted).toBe("unknown");
  });

  it("an unreadable receipt fails closed without a bare error; only an explicit new order moves it aside, untouched", () => {
    const first = claim();
    const dir = path.join(root, ".nomi/runs", first.receipt.intentId);
    const base = path.join(dir, "jobs", first.job.jobId, "runtime.json");
    fs.writeFileSync(base, "broken");
    const plain = open().claim(request);
    expect(plain.owned).toBe(false);
    expect(plain.receipt).toMatchObject({ attemptId: first.job.jobId, accepted: "unknown", recordDamage: "receipt_unreadable",
      allowedActions: ["inspect_provider", "request_new_attempt"], newAttemptRequiresUserConfirmation: true });
    expect(fs.readFileSync(base, "utf8")).toBe("broken");
    const next = open().claim(request, first.job.jobId);
    if (!next.owned) throw new Error("the new order did not open");
    expect(next.job.jobId).toBe("attempt-r1-1");
    expect(next.receipt.request).toMatchObject({ spendDecidedBy: "user", priorOutcomeUnknown: true });
    expect(fs.readFileSync(path.join(root, ".nomi/intent-claims", first.receipt.intentId, "quarantine/r1/jobs", first.job.jobId, "runtime.json"), "utf8")).toBe("broken");
    expect(open().read()?.recordDamage).toBeUndefined();
  });

  it.each([
    { httpStatus: 400, taskIdReturned: false, envelopeFailure: false, retry: true },
    { httpStatus: 429, taskIdReturned: false, envelopeFailure: false, concurrencyBusy: true, retry: true },
    { httpStatus: 429, taskIdReturned: true, envelopeFailure: false, concurrencyBusy: true, retry: false },
    { httpStatus: 503, taskIdReturned: false, envelopeFailure: false, concurrencyBusy: true, retry: false },
    { httpStatus: 503, taskIdReturned: false, envelopeFailure: false, retry: false },
    { httpStatus: 409, taskIdReturned: false, envelopeFailure: false, retry: false },
    { httpStatus: 400, taskIdReturned: true, envelopeFailure: false, retry: false },
    { httpStatus: 200, taskIdReturned: false, envelopeFailure: true, retry: true },
  ])("only evidence of explicit rejection unlocks retry: $httpStatus / task=$taskIdReturned", async ({ retry, ...providerAnswer }) => {
    const intent = open();
    const first = claim();
    const error = Object.assign(new Error("provider response"), { providerAnswer });
    await expect(intent.submit(first, async () => { throw error; })).rejects.toThrow();
    expect(intent.read()?.allowedActions.includes("retry")).toBe(retry);
    // The order arrived and was turned down. It must never be told as "nothing was sent".
    expect(intent.read()?.accepted === "rejected").toBe(retry);
    expect(intent.read()?.accepted).not.toBe("not_sent");
    if (!retry) expect(intent.read()?.accepted).toBe("unknown");
    expect(open().claim(request).owned).toBe(retry);
  });

  it("answered but landing failed is accepted evidence, never permission to resubmit", async () => {
    const intent = open();
    const first = claim();
    await expect(intent.submit(first, async () => { throw withResultLandingEvidence(new Error("disk write failed", { cause: Object.assign(new Error("download connection failed"), { code: "ECONNREFUSED" }) })); })).rejects.toThrow();
    expect(intent.read()?.accepted).toBe("accepted");
    expect(intent.read()?.allowedActions).not.toContain("retry");
    expect(open().claim(request).owned).toBe(false);
  });
  it("an accepted POST followed by a renderer-like message cannot prove that nothing was sent", async () => {
    const intent = createSubmissionIntent({ root, scope, networkTransport: "app-fetch" });
    const first = claim();
    await expect(intent.submit(first, async () => {
      await handOffToNetwork("https://example.invalid/create", { method: "POST" }, async () => undefined);
      throw new Error("RendererUnavailableError: Nomi 窗口");
    })).rejects.toThrow();
    expect(intent.read()?.accepted).toBe("unknown");
    expect(intent.read()?.allowedActions).not.toContain("retry");
    expect(open().claim(request).owned).toBe(false);
  });

});
