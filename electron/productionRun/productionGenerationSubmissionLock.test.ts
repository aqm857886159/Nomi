import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { compileExecutionContract, type PlanCandidate } from "../capabilityCore/executionContract";
import { createModuleRegistry } from "../capabilityCore/moduleRegistry";
import { SubmissionReceiptUnknownError, createProductionGenerationSubmission } from "./productionGenerationSubmission";
import { sealAndApproveProductionGeneration } from "./productionGenerationAuthorizationTestUtils";
import { createProductionRunRepository } from "./productionRunRepository";
import { landedAdmission } from "./landFirstTestUtils";
import { productionRunPaths } from "./productionRunPaths";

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

async function setup() {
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
  const submit = vi.fn(() => new Promise<{ providerTaskId: string }>((resolve, reject) => { answer = resolve; fail = reject; }));
  const submission = createProductionGenerationSubmission({
    repository, projectRoot: root, immutableProjectUuid: "uuid-1", projectGeneration: 1, intentMacKey: "test-intent-key",
    beforeDispatch: () => undefined, now,
    provider: { providerId: "fixture-provider", capabilities, buildRequest: (value) => value, submit },
  });
  const started = submission.start({ ...input, admission: await landedAdmission(repository, "project-1", "op-1") });
  const outcome = started.then((value) => ({ value, error: null }), (error: unknown) => ({ value: null, error }));
  await vi.waitFor(() => expect(submit).toHaveBeenCalledTimes(1));
  const job = () => repository.read("project-1", "op-1")!.jobs[0];
  return { root, submit, outcome, job, answer: (id = "task-1") => answer({ providerTaskId: id }), fail: (e: Error) => fail(e) };
}

const lockFile = (root: string) => productionRunPaths(root, "op-1").lock;
/** 合盖睡过去：钟跳过一个租期，定时器没机会跑。 */
const sleepPastLease = () => vi.setSystemTime(Date.now() + 5 * 60_000);
/** 别的活着的进程接走了锁。 */
const takeOver = (root: string) => fs.writeFileSync(lockFile(root), JSON.stringify({
  schemaVersion: 1, ownerId: "another-host", pid: process.ppid, acquiredAt: new Date().toISOString(),
  expiresAt: new Date(Date.now() + 30_000).toISOString(), fencingEpoch: 99, nonce: "theirs",
}));

describe("slow synchronous provider", () => {
  it.each([20, 35, 45, 100])("records the acceptance after %i seconds and sends once", async (seconds) => {
    const run = await setup();
    await vi.advanceTimersByTimeAsync(seconds * 1000);
    run.answer();
    expect((await run.outcome).value).toMatchObject({ providerTaskId: "task-1" });
    expect(run.job()).toMatchObject({ status: "provider_accepted", providerTaskId: "task-1" });
    expect(run.submit).toHaveBeenCalledTimes(1);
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

  it.each(["answered", "failed"] as const)("writes nothing once another live process holds the lock (%s)", async (how) => {
    const run = await setup();
    takeOver(run.root);
    if (how === "answered") run.answer(); else run.fail(new Error("socket hang up"));
    expect((await run.outcome).error).toBeInstanceOf(SubmissionReceiptUnknownError);
    expect(run.job().status).toBe("submitting");
    expect(run.submit).toHaveBeenCalledTimes(1);
  });
});
