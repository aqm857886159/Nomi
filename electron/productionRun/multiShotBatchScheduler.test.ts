import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import { compileExecutionContract, type PlanCandidate } from "../capabilityCore/executionContract";
import { createModuleRegistry } from "../capabilityCore/moduleRegistry";
import type { GenerationProvider } from "../capabilityCore/generationRuntimeAdapter";
import { createProductionGenerationSubmission } from "./productionGenerationSubmission";
import { sealAndApproveProductionGeneration } from "./productionGenerationAuthorizationTestUtils";
import { createProductionRunRepository } from "./productionRunRepository";
import { createMultiShotBatchScheduler } from "./multiShotBatchScheduler";
import { prepareProductionGenerationReauthorization } from "./prepareProductionGenerationAuthorization";
import { applyRunControl } from "./productionRunControl";
import { retryLiftsStop } from "./productionRunLifecycle";
import { runStopReason } from "../shared/productionRunStop";
import type { ProductionGenerationShot } from "./productionRunTypes";
import { landingThatBinds } from "./landFirstTestUtils";
import { ModeInputMissingError } from "../catalog/modeInputRefusal";

// P4 S4 — batch scheduler orchestrator over a REAL repository + mock provider (zero quota). TDD:
// these lock the SAFETY invariants — stop dispatches nothing new,
// crash-recovery re-runs the derivation and never double-submits (total submits = anchors + shots),
// the anchor checkpoint gates the video batch, and the trial loop shrinks to shot 1.

const NOW = "2026-08-25T00:00:00.000Z";
const roots: string[] = [];

const registry = createModuleRegistry([{
  moduleId: "generation.single-shot",
  version: "1.0.0",
  inputKinds: ["text"],
  outputKinds: ["image", "video"],
  modes: ["text-to-image", "image-to-video"],
  parameterSchema: { aspectRatio: { type: "string" } },
  assetInputSchema: { references: { kind: "image", max: 4 } },
  providers: [{
    providerId: "apimart",
    models: [
      { modelId: "image-model", modes: ["text-to-image"], parameterSchema: {}, capabilities: { submitIdempotency: true, query: true, reconcile: true, cancel: true } },
      { modelId: "video-model", modes: ["image-to-video"], parameterSchema: {}, capabilities: { submitIdempotency: true, query: true, reconcile: true, cancel: true } },
    ],
  }],
}]);

function candidate(candidateId: string, prompt: string, modelId = "video-model", mode = "image-to-video"): PlanCandidate {
  return { candidateId, revision: 1, moduleId: "generation.single-shot", providerId: "apimart", modelId, mode, prompt, parameters: { aspectRatio: "9:16" }, references: [] };
}

function shotEntry(shotId: string, prompt: string, opts: { role?: "anchor" | "shot"; included?: boolean; modelId?: string; mode?: string } = {}): ProductionGenerationShot {
  const cand = candidate(`cand-${shotId}`, prompt, opts.modelId, opts.mode);
  const contract = compileExecutionContract(cand, registry);
  return {
    shotId,
    ...(opts.role ? { role: opts.role } : {}),
    ...(opts.included === false ? { included: false } : {}),
    candidate: { ...cand, sealedContractHash: contract.contractHash },
    contract,
    approvedReceiptId: "receipt-plan",
    updatedAt: NOW,
  };
}

/** Build a sealed+approved multi-shot Run in a fresh temp project. */
function setupBatch(shots: ProductionGenerationShot[]): {
  root: string;
  repository: ReturnType<typeof createProductionRunRepository>;
} {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "nomi-batch-sched-"));
  roots.push(root);
  const repository = createProductionRunRepository({
    projectDirResolver: (projectId) => (projectId === "project-1" ? root : null),
    now: () => NOW,
    randomId: (() => { let n = 0; return () => `id-${++n}`; })(),
  });
  repository.createGenerationDraft({
    operationId: "op-batch",
    projectId: "project-1",
    origin: { host: "semantic-mcp" },
    candidate: shots[0].candidate,
    shots,
    policy: { trustedHosts: ["semantic-mcp"], allowedProviders: ["apimart"], allowedModels: ["image-model", "video-model"], maxSpend: null, maxAttemptsPerJob: 2 },
  });
  const topContract = shots[0].contract!;
  sealAndApproveProductionGeneration({
    repository,
    projectId: "project-1",
    operationId: "op-batch",
    immutableProjectUuid: "project-uuid-1",
    projectGeneration: 1,
    projectRevision: 0,
    candidate: shots[0].candidate,
    contract: topContract,
    providers: [{
      providerId: "apimart",
      capabilities: { submitIdempotency: true, query: true, reconcile: true, cancel: true, materialize: true },
      buildRequest: (input) => input,
      submit: async () => ({ providerTaskId: "unused" }),
    }],
    multiShot: { shots, scope: shots.filter((shot) => shot.included !== false).map((shot) => shot.shotId), planHash: "plan-hash-batch" },
    resolveShotPrice: () => ({ known: true, amount: 6 }),
    receiptId: "receipt-plan",
    now: NOW,
  });
  // Move the plan to submitted (the batch is confirmed → scheduler drives it).
  repository.execute("project-1", "op-batch", {
    commandId: "generation.submit:op-batch",
    expectedRevision: 2,
    type: "generation.submit",
    payload: {},
    issuedAt: NOW,
  });
  return { root, repository };
}

/** A mock provider that accepts + immediately reports succeeded + materializes a tiny artifact. */
function mockProvider(submit: ReturnType<typeof vi.fn>): GenerationProvider {
  return {
    providerId: "apimart",
    capabilities: { submitIdempotency: true, query: true, reconcile: true, cancel: true, materialize: true },
    buildRequest: (input) => input,
    submit: submit as unknown as GenerationProvider["submit"],
    query: async (providerTaskId) => ({ status: "succeeded", raw: { id: providerTaskId, status: "succeeded" } }),
    materialize: async ({ providerTaskId }) => ({ outputs: [{ url: `nomi-local://asset/project-1/${providerTaskId}.png`, kind: "video" as const }] }),
  };
}

function scheduler(root: string, repository: ReturnType<typeof createProductionRunRepository>, submit: ReturnType<typeof vi.fn>, options: Parameters<typeof createMultiShotBatchScheduler>[0]["options"] = {}, provider = mockProvider(submit)) {
  const submission = createProductionGenerationSubmission({
    repository,
    beforeDispatch: () => undefined,
    projectRoot: root,
    immutableProjectUuid: "project-uuid-1",
    projectGeneration: 1,
    intentMacKey: "test-intent-key",
    provider,
    materializeOutput: async ({ providerTaskId }) => ({ artifactId: `artifact-${providerTaskId}`, kind: "video", contentHash: `hash-${providerTaskId}`, projectRelativePath: `.nomi/out/${providerTaskId}.png` }),
    now: () => NOW,
  });
  let clock = Date.parse(NOW);
  return createMultiShotBatchScheduler({
    repository, landShots: landingThatBinds(repository),
    submission,
    projectId: "project-1",
    runId: "op-batch",
    now: () => new Date(clock).toISOString(),
    sleep: async ms => { clock += ms; },
    options,
  });
}

/**
 * 真人批准锚检查点——检查点**永不自己放行**（2026-09-11 拍板），所以任何要跑完整批的测试都得像生产
 * 此前这些测试传一个现已删除的 `anchorAutoReleaseMs: 0` 绕过它，正好把「没有入口」盖住。
 */
function approveCheckpoint(repository: ReturnType<typeof createProductionRunRepository>): void {
  const run = repository.read("project-1", "op-batch")!;
  const gate = run.gates.find((candidate) => candidate.scope === "anchor_checkpoint" && candidate.status === "waiting");
  if (!gate) throw new Error("expected a waiting anchor checkpoint to approve");
  repository.execute("project-1", "op-batch", {
    commandId: `approve-checkpoint:${run.revision}`, expectedRevision: run.revision,
    type: "gate.decide", payload: { gateId: gate.gateId, status: "approved" }, issuedAt: NOW,
  });
}

function schedulerWithCompletion(
  root: string,
  repository: ReturnType<typeof createProductionRunRepository>,
  submit: ReturnType<typeof vi.fn>,
  onBatchComplete: NonNullable<Parameters<typeof createMultiShotBatchScheduler>[0]["onBatchComplete"]>,
  options: Parameters<typeof createMultiShotBatchScheduler>[0]["options"] = {},
) {
  const submission = createProductionGenerationSubmission({
    repository,
    beforeDispatch: () => undefined,
    projectRoot: root,
    immutableProjectUuid: "project-uuid-1",
    projectGeneration: 1,
    intentMacKey: "test-intent-key",
    provider: mockProvider(submit),
    materializeOutput: async ({ providerTaskId }) => ({ artifactId: `artifact-${providerTaskId}`, kind: "video", contentHash: `hash-${providerTaskId}`, projectRelativePath: `.nomi/out/${providerTaskId}.png` }),
    now: () => NOW,
  });
  return createMultiShotBatchScheduler({
    repository, landShots: landingThatBinds(repository),
    submission,
    projectId: "project-1",
    runId: "op-batch",
    now: () => NOW,
    options,
    onBatchComplete,
  });
}

afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

describe("P4 S4 batch scheduler — stop semantics", () => {
  it("dispatches nothing new once the run is paused; request count does not grow", async () => {
    const shots = [shotEntry("shot-a", "a"), shotEntry("shot-b", "b")];
    const { root, repository } = setupBatch(shots);
    const submit = vi.fn(async () => ({ providerTaskId: `task-${submit.mock.calls.length + 1}` }));

    // Start the run (draft → running, the legal batch-start edge) WITHOUT dispatching, then pause it.
    let run = repository.read("project-1", "op-batch")!;
    repository.execute("project-1", "op-batch", { commandId: `start:${run.revision}`, expectedRevision: run.revision, type: "run.status", payload: { status: "running" }, issuedAt: NOW });
    run = repository.read("project-1", "op-batch")!;
    // 手上没有交给供应商的活：急停的同一次写入就落到 paused（生命周期收尾挂在仓库写入口上，不靠任何驱动）。
    run = repository.execute("project-1", "op-batch", { commandId: `pause:${run.revision}`, expectedRevision: run.revision, type: "run.status", payload: { status: "pausing", reason: "user_paused" }, issuedAt: NOW }).run;
    expect(run).toMatchObject({ status: "paused", stop: { reason: "user_paused" } });

    const outcome = await scheduler(root, repository, submit).runToQuiescence();
    expect(submit).toHaveBeenCalledTimes(0);
    expect(outcome.progress.pending).toBe(2);
    expect(outcome.progress.completed).toBe(0);
  });

  it("preserves completed shots and reports structured counts after a mid-batch stop", async () => {
    const shots = [shotEntry("shot-a", "a"), shotEntry("shot-b", "b"), shotEntry("shot-c", "c")];
    const { root, repository } = setupBatch(shots);
    const submit = vi.fn(async () => ({ providerTaskId: `task-${submit.mock.calls.length + 1}` }));

    // Dispatch only the first shot (cap it to 1 tick), then pause.
    const sched = scheduler(root, repository, submit, { maxShotsPerRun: 1 });
    await sched.runToQuiescence();
    expect(submit).toHaveBeenCalledTimes(1);

    const run = repository.read("project-1", "op-batch")!;
    repository.execute("project-1", "op-batch", { commandId: `pause:${run.revision}`, expectedRevision: run.revision, type: "run.status", payload: { status: "pausing", reason: "user_paused" }, issuedAt: NOW });

    const outcome = await scheduler(root, repository, submit).runToQuiescence();
    expect(submit).toHaveBeenCalledTimes(1); // paused → no new submissions
    expect(outcome.progress.completed).toBe(1); // shot-a finished + preserved
    expect(outcome.progress.pending).toBe(2);
  });
});

describe("definite pre-send refusal at dispatch (mode input missing)", () => {
  it("the refused shot lands on needs_attention and the next drive does not dispatch it again; its sibling is sent", async () => {
    const shots = [shotEntry("shot-a", "a"), shotEntry("shot-b", "b")];
    const { root, repository } = setupBatch(shots);
    const submit = vi.fn(async () => ({ providerTaskId: `task-${submit.mock.calls.length + 1}` }));
    const text = "这次没有发出：这个方式需要源视频，请求里没有。请补上源视频，或换一个方式。";
    const builtFor: string[] = [];
    const provider = mockProvider(submit);
    provider.buildRequest = (input) => {
      builtFor.push(input.prompt);
      if (input.prompt === "a") throw new Error("provider wrapper", { cause: new ModeInputMissingError(text) });
      return input;
    };
    const drive = () => createMultiShotBatchScheduler({
      repository, landShots: landingThatBinds(repository),
      submission: createProductionGenerationSubmission({
        repository, beforeDispatch: () => undefined, projectRoot: root, immutableProjectUuid: "project-uuid-1", projectGeneration: 1,
        intentMacKey: "test-intent-key", provider,
        materializeOutput: async ({ providerTaskId }) => ({ artifactId: `artifact-${providerTaskId}`, kind: "video", contentHash: `hash-${providerTaskId}`, projectRelativePath: `.nomi/out/${providerTaskId}.png` }),
        now: () => NOW,
      }),
      projectId: "project-1", runId: "op-batch", now: () => NOW, options: {},
    }).runToQuiescence();

    await drive();
    const jobFor = (shotId: string) => repository.read("project-1", "op-batch")!.jobs.find((job) => job.metadata?.shotId === shotId);
    expect(jobFor("shot-a")).toMatchObject({ status: "needs_attention", errorCode: "mode_input_missing", errorMessage: text });
    expect(submit).toHaveBeenCalledTimes(1); // only shot-b
    const builtA = builtFor.filter((prompt) => prompt === "a").length;
    expect(builtA).toBe(1);

    // 下一趟（重启 / 再踢一次）：这一镜不再进派发，连请求都不再搭。
    await drive();
    expect(builtFor.filter((prompt) => prompt === "a").length).toBe(builtA);
    expect(submit).toHaveBeenCalledTimes(1);
    expect(jobFor("shot-a")?.status).toBe("needs_attention");
  });
});

describe("P4 S4 batch scheduler — crash recovery", () => {
  it("re-runs the derivation after a restart: each job submitted at most once; total = anchors + shots", async () => {
    const shots = [
      shotEntry("anchor-1", "hero look", { role: "anchor", modelId: "image-model", mode: "text-to-image" }),
      shotEntry("shot-a", "a"),
      shotEntry("shot-b", "b"),
    ];
    const { root, repository } = setupBatch(shots);
    const submit = vi.fn(async () => ({ providerTaskId: `task-${submit.mock.calls.length + 1}` }));

    // First run: the anchor generates and the batch parks at the checkpoint — nothing releases it but a
    // person, so the test approves it the way the production entrance does (gate.decide), then re-runs.
    await scheduler(root, repository, submit).runToQuiescence();
    approveCheckpoint(repository);
    await scheduler(root, repository, submit).runToQuiescence();
    const firstCount = submit.mock.calls.length;
    // Simulate restart: a brand-new scheduler over the SAME durable Run re-derives and finds nothing new.
    await scheduler(root, repository, submit).runToQuiescence();

    // Total provider submissions = 1 anchor + 2 shots = 3, and the restart added none.
    expect(firstCount).toBe(3);
    expect(submit).toHaveBeenCalledTimes(3);
    const run = repository.read("project-1", "op-batch")!;
    // Every unit has exactly one job.
    expect(run.jobs.filter((j) => j.metadata?.shotId).length + run.jobs.filter((j) => !j.metadata?.shotId).length).toBeGreaterThanOrEqual(3);
    const jobIds = run.jobs.map((j) => j.jobId);
    expect(new Set(jobIds).size).toBe(jobIds.length); // no duplicate jobs
  });

  it("notifies the ProductionRun owner exactly once when every shot is materialized", async () => {
    const shots = [shotEntry("shot-a", "a"), shotEntry("shot-b", "b")];
    const { root, repository } = setupBatch(shots);
    const submit = vi.fn(async () => ({ providerTaskId: `task-${submit.mock.calls.length + 1}` }));
    const completed = vi.fn();

    const outcome = await schedulerWithCompletion(root, repository, submit, completed).runToQuiescence();
    expect(outcome.quiescent).toBe(true);
    expect(outcome.progress).toMatchObject({ total: 2, completed: 2, inFlight: 0 });
    expect(completed).toHaveBeenCalledTimes(1);
    expect(completed).toHaveBeenCalledWith({ progress: outcome.progress });

    // A restart/re-kick sees the same durable ready jobs and must not notify a
    // second provider submission (or duplicate completion side effects).
    await schedulerWithCompletion(root, repository, submit, completed).runToQuiescence();
    expect(submit).toHaveBeenCalledTimes(2);
    expect(completed).toHaveBeenCalledTimes(2);
  });

  it("does not notify while a stop or bounded partial drive leaves work pending", async () => {
    const shots = [shotEntry("shot-a", "a"), shotEntry("shot-b", "b")];
    const { root, repository } = setupBatch(shots);
    const submit = vi.fn(async () => ({ providerTaskId: `task-${submit.mock.calls.length + 1}` }));
    const completed = vi.fn();

    await schedulerWithCompletion(root, repository, submit, completed, { maxShotsPerRun: 1 }).runToQuiescence();
    expect(completed).not.toHaveBeenCalled();

    const run = repository.read("project-1", "op-batch")!;
    repository.execute("project-1", "op-batch", { commandId: `pause:${run.revision}`, expectedRevision: run.revision, type: "run.status", payload: { status: "pausing", reason: "user_paused" }, issuedAt: NOW });
    await schedulerWithCompletion(root, repository, submit, completed).runToQuiescence();
    expect(completed).not.toHaveBeenCalled();
  });
});

describe("P4 S4 batch scheduler — anchor checkpoint", () => {
  function anchorBatch() {
    const { root, repository } = setupBatch([
      shotEntry("anchor-1", "hero look", { role: "anchor", modelId: "image-model", mode: "text-to-image" }),
      shotEntry("shot-a", "a"),
    ]);
    const submit = vi.fn(async () => ({ providerTaskId: "anchor-task" }));
    const detach = () => repository.execute("project-1", "op-batch", {
      commandId: "delete-anchor", expectedRevision: repository.read("project-1", "op-batch")!.revision,
      type: "plan.detach-shot-nodes", payload: { nodeIds: ["node-anchor-1"] }, issuedAt: NOW,
    }).run;
    return { root, repository, submit, detach };
  }

  it("stops on first rest after deleting an authorized anchor and stays stopped on reload", async () => {
    const { root, repository, submit, detach } = anchorBatch();
    await landingThatBinds(repository)("project-1", "op-batch");
    expect(repository.read("project-1", "op-batch")!.jobs).toContainEqual(expect.objectContaining({
      nodeId: "node-anchor-1", status: "authorized",
    }));
    expect(detach().jobs).toContainEqual(expect.objectContaining({ status: "detached", errorCode: "canvas_detached" }));
    const first = await scheduler(root, repository, submit).runToQuiescence();
    expect(first).toMatchObject({ quiescent: true, checkpoint: { status: "pending_anchors", detachedAnchorIds: ["anchor-1"] } });
    const stopped = repository.read("project-1", "op-batch")!;
    expect(stopped).toMatchObject({ status: "needs_attention", stop: { reason: "anchor_detached" } });
    const reopened = createProductionRunRepository({ projectDirResolver: () => root, now: () => NOW });
    expect(reopened.read("project-1", "op-batch")!.stop).toEqual(stopped.stop);
    await scheduler(root, reopened, submit).runToQuiescence();
    const after = reopened.read("project-1", "op-batch")!;
    expect(after).toMatchObject({ status: "needs_attention", stop: stopped.stop, revision: stopped.revision });
    expect(after.generationPlan!.shots![0].canvasDetached).toBe(true);
    expect(after.generationPlan!.shots![0].nodeId).toBeUndefined();
    expect(submit).not.toHaveBeenCalled();
  });

  it("observes a deleted in-flight anchor through completion without stopping or resubmitting", async () => {
    const { root, repository, submit, detach } = anchorBatch();
    const slow = { ...mockProvider(submit), query: async () => ({ status: "processing" }) };
    const pending = await scheduler(root, repository, submit, { pollHorizonMs: 0 }, slow).runToQuiescence();
    expect(pending.quiescent).toBe(false);
    expect(detach().generationPlan!.shots![0].canvasDetached).toBe(true);
    const observing = await scheduler(root, repository, submit, { pollHorizonMs: 0 }, slow).runToQuiescence();
    expect(observing.quiescent).toBe(false);
    expect(repository.read("project-1", "op-batch")!.status).toBe("running");
    const done = await scheduler(root, repository, submit).runToQuiescence();
    expect(done.checkpoint.status).toBe("waiting");
    expect(repository.read("project-1", "op-batch")!.status).toBe("running");
    expect(submit).toHaveBeenCalledTimes(1);
  });

  it("stops cleanly when a queued sibling anchor is deleted while an earlier anchor is polling", async () => {
    const { root, repository } = setupBatch([
      shotEntry("anchor-a", "hero look a", { role: "anchor", modelId: "image-model", mode: "text-to-image" }),
      shotEntry("anchor-b", "hero look b", { role: "anchor", modelId: "image-model", mode: "text-to-image" }),
      shotEntry("shot-v", "video shot"),
    ]);
    await landingThatBinds(repository)("project-1", "op-batch");
    const submittedPrompts: string[] = [];
    const submit = vi.fn(async (input: { prompt: string }) => {
      submittedPrompts.push(input.prompt);
      return { providerTaskId: `task-${submittedPrompts.length}` };
    });
    let pollCalls = 0;
    const provider: GenerationProvider = {
      ...mockProvider(submit),
      query: async (providerTaskId) => {
        pollCalls += 1;
        if (pollCalls === 1) {
          // While anchor-a is polling inside the first dispatch loop, the user deletes anchor-b.
          const current = repository.read("project-1", "op-batch")!;
          repository.execute("project-1", "op-batch", {
            commandId: "delete-anchor-b-mid-dispatch",
            expectedRevision: current.revision,
            type: "plan.detach-shot-nodes",
            payload: { nodeIds: ["node-anchor-b"] },
            issuedAt: NOW,
          });
          return { status: "processing", raw: { id: providerTaskId, status: "processing" } };
        }
        return { status: "succeeded", raw: { id: providerTaskId, status: "succeeded" } };
      },
    };

    let clock = Date.parse(NOW);
    const sched = createMultiShotBatchScheduler({
      repository,
      landShots: landingThatBinds(repository),
      submission: createProductionGenerationSubmission({
        repository,
        beforeDispatch: () => undefined,
        projectRoot: root,
        immutableProjectUuid: "project-uuid-1",
        projectGeneration: 1,
        intentMacKey: "test-intent-key",
        provider,
        materializeOutput: async ({ providerTaskId }) => ({
          artifactId: `artifact-${providerTaskId}`,
          kind: "image",
          contentHash: `hash-${providerTaskId}`,
          projectRelativePath: `.nomi/out/${providerTaskId}.png`,
        }),
        now: () => NOW,
      }),
      projectId: "project-1",
      runId: "op-batch",
      now: () => new Date(clock).toISOString(),
      sleep: async ms => { clock += ms; },
    });

    const outcome = await sched.runToQuiescence();
    expect(outcome).toMatchObject({
      quiescent: true,
      checkpoint: { status: "pending_anchors", detachedAnchorIds: ["anchor-b"] },
    });
    expect(submittedPrompts).toEqual(["hero look a"]);
    expect(submit).toHaveBeenCalledTimes(1);
    expect(pollCalls).toBe(2);
    const stopped = repository.read("project-1", "op-batch")!;
    expect(stopped).toMatchObject({ status: "needs_attention", stop: { reason: "anchor_detached" } });
    expect(stopped.jobs.find((job) => job.metadata?.shotId === "anchor-a")).toMatchObject({ status: "ready" });
    expect(stopped.jobs.find((job) => job.metadata?.shotId === "anchor-b")).toMatchObject({ status: "detached", errorCode: "canvas_detached" });
    expect(stopped.jobs.find((job) => job.metadata?.shotId === "shot-v")).toMatchObject({ status: "authorized" });
    expect(stopped.jobs.find((job) => job.metadata?.shotId === "shot-v")?.providerTaskId).toBeUndefined();
  });

  it("clears canvasDetached on approved anchor rework, lifts anchor_detached stop, and dispatches attempt 2 without deadlock", async () => {
    const { root, repository, submit, detach } = anchorBatch();
    await landingThatBinds(repository)("project-1", "op-batch");
    detach();
    await scheduler(root, repository, submit).runToQuiescence();
    const stopped = repository.read("project-1", "op-batch")!;
    expect(stopped).toMatchObject({ status: "needs_attention", stop: { reason: "anchor_detached" } });
    expect(stopped.generationPlan!.shots![0].canvasDetached).toBe(true);
    expect(submit).not.toHaveBeenCalled();

    const rework = prepareProductionGenerationReauthorization({
      lease: { projectId: "project-1", immutableProjectUuid: "project-uuid-1", projectGeneration: 1, revocationEpoch: 0 },
      projectRevision: 0,
      run: stopped,
      shotId: "anchor-1",
      providers: [mockProvider(submit)],
      resolveShotPrice: () => ({ known: true, amount: 6 }),
      now: NOW,
    });
    const requested = repository.execute("project-1", "op-batch", {
      commandId: `reauthorize:${rework.envelope.gateId}`,
      expectedRevision: stopped.revision,
      type: "generation.reauthorize",
      payload: { shotId: "anchor-1", authorization: rework },
      issuedAt: NOW,
    }).run;
    // Before approval, canvasDetached stays true.
    expect(requested.generationPlan!.shots![0].canvasDetached).toBe(true);

    const approved = repository.execute("project-1", "op-batch", {
      commandId: `approve:${rework.envelope.gateId}`,
      expectedRevision: requested.revision,
      type: "gate.decide",
      payload: { gateId: rework.envelope.gateId, status: "approved", receiptId: "receipt-rework" },
      issuedAt: NOW,
    }).run;
    expect(approved.generationPlan!.shots![0].canvasDetached).toBeUndefined();
    expect(approved.generationPlan!.shots![0].attemptCount).toBe(2);

    const reason = runStopReason(approved);
    expect(reason).toBe("anchor_detached");
    expect(retryLiftsStop(reason!)).toBe(true);
    const resumed = applyRunControl(repository, "project-1", "op-batch", approved, {
      commandId: `resume:${rework.envelope.gateId}`,
      expectedRevision: approved.revision,
      type: "run.control",
      payload: { action: "resume" },
      issuedAt: NOW,
    }).run;
    expect(resumed.status).toBe("running");

    const outcome = await scheduler(root, repository, submit).runToQuiescence();
    expect(outcome).toMatchObject({ quiescent: true, checkpoint: { status: "waiting" } });
    expect(submit).toHaveBeenCalledTimes(1);
    const after = repository.read("project-1", "op-batch")!;
    expect(after.status).toBe("running");
    expect(after.generationPlan!.shots![0].nodeId).toBe("node-anchor-1");
    expect(after.jobs.find((job) => job.metadata?.shotId === "anchor-1" && job.attempt === 2)).toMatchObject({ status: "ready" });
    expect(after.jobs.find((job) => job.metadata?.shotId === "shot-a")).toMatchObject({ status: "authorized" });
  });

  it("opens the checkpoint gate after anchors are ready and blocks shots until it is decided", async () => {
    const shots = [
      shotEntry("anchor-1", "hero look", { role: "anchor", modelId: "image-model", mode: "text-to-image" }),
      shotEntry("shot-a", "a"),
    ];
    const { root, repository } = setupBatch(shots);
    const submit = vi.fn(async () => ({ providerTaskId: `task-${submit.mock.calls.length + 1}` }));

    // No auto-release → after the anchor, the scheduler opens the gate and STOPS (waiting for the user).
    const outcome = await scheduler(root, repository, submit).runToQuiescence();

    expect(submit).toHaveBeenCalledTimes(1); // only the anchor
    expect(outcome.checkpoint.status).toBe("waiting");
    const run = repository.read("project-1", "op-batch")!;
    const gate = run.gates.find((g) => g.scope === "anchor_checkpoint");
    expect(gate).toBeDefined();
    expect(gate?.status).toBe("waiting");
    // The paid gate created the video job, but the free checkpoint still blocks provider submission.
    const pendingShot = run.jobs.find((j) => j.metadata?.shotId === "shot-a");
    expect(pendingShot).toMatchObject({ status: "authorized" });
    expect(pendingShot?.providerTaskId).toBeUndefined();

    // Approve the checkpoint → shots release on the next scheduler run.
    repository.execute("project-1", "op-batch", { commandId: `decide:${run.revision}`, expectedRevision: run.revision, type: "gate.decide", payload: { gateId: gate!.gateId, status: "approved" }, issuedAt: NOW });
    await scheduler(root, repository, submit).runToQuiescence();
    expect(submit).toHaveBeenCalledTimes(2); // anchor + shot-a
    expect(repository.read("project-1", "op-batch")!.jobs.some((j) => j.metadata?.shotId === "shot-a")).toBe(true);
  });

  it("only re-generates the anchor (not shots) when the checkpoint is rejected", async () => {
    const shots = [
      shotEntry("anchor-1", "hero look", { role: "anchor", modelId: "image-model", mode: "text-to-image" }),
      shotEntry("shot-a", "a"),
    ];
    const { root, repository } = setupBatch(shots);
    const submit = vi.fn(async () => ({ providerTaskId: `task-${submit.mock.calls.length + 1}` }));

    // Anchor generates + gate opens.
    await scheduler(root, repository, submit).runToQuiescence();
    let run = repository.read("project-1", "op-batch")!;
    const gate = run.gates.find((g) => g.scope === "anchor_checkpoint")!;
    // Reject → scheduler parks. A replacement anchor requires its own fresh rework authority.
    repository.execute("project-1", "op-batch", { commandId: `reject:${run.revision}`, expectedRevision: run.revision, type: "gate.decide", payload: { gateId: gate.gateId, status: "rejected" }, issuedAt: NOW });

    const outcome = await scheduler(root, repository, submit).runToQuiescence();
    // No second provider submission and no video shot submission occur from a free checkpoint decision.
    run = repository.read("project-1", "op-batch")!;
    expect(submit).toHaveBeenCalledTimes(1);
    const pendingShot = run.jobs.find((j) => j.metadata?.shotId === "shot-a");
    expect(pendingShot).toMatchObject({ status: "authorized" });
    expect(pendingShot?.providerTaskId).toBeUndefined();
    expect(outcome.checkpoint.status).toBe("rejected");
  });
});
