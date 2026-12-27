import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import { buildWorld } from "../../tests/world";
import { workspaceProjectRecordSchema } from "../workspace/workspaceTypes";
import { setMainWindow } from "../appWindowRegistry";
import { createRunObservationDrivers } from "../capabilityCore/appIntegrationRunObservation";
import { createApprovalReceiptAuthority, HumanApprovalRequiredError } from "../capabilityCore/approvalReceipt";
import { dispatch, type DispatchContext } from "../capabilityCore/dispatcher";
import { compileExecutionContract, type PlanCandidate } from "../capabilityCore/executionContract";
import { createGenerationDomain } from "../capabilityCore/generationDomain";
import type { GenerationProvider } from "../capabilityCore/generationRuntimeAdapter";
import { startSemanticMultiShotBatch } from "../capabilityCore/mcpSemanticBatchStart";
import { createModuleRegistry } from "../capabilityCore/moduleRegistry";
import { createProjectLeaseAuthority } from "../capabilityCore/projectLease";
import { createProjectLeaseStore } from "../capabilityCore/projectLeaseStore";
import { createProjectSessionAuthority } from "../capabilityCore/projectSessionAuthority";
import { bindApprovalReceiptIssuer, createGenerationGateAnswers, createRunOwnedGenerationGateAuthority } from "../capabilityCore/runOwnedGenerationGateAuthority";
import { registerBatchSchedulerKicker } from "./batchSchedulerKick";
import { landingThatBinds } from "./landFirstTestUtils";
import { createMultiShotBatchScheduler } from "./multiShotBatchScheduler";
import { prepareProductionGenerationAuthorization } from "./prepareProductionGenerationAuthorization";
import { createProductionGenerationSubmission } from "./productionGenerationSubmission";
import { ProductionPolicyIncompleteError } from "./productionPolicyReadiness";
import { registerProductionRunIpc } from "./productionRunIpc";
import { productionRunPaths } from "./productionRunPaths";
import { createProductionRunRepository, ProductionRunRevisionConflictError } from "./productionRunRepository";
import { createProductionRunService } from "./productionRunService";
import type { ProductionRun, RunCommandResult } from "./productionRunTypes";

type CommandHandler = (event: unknown, payload: unknown) => Promise<RunCommandResult>;
const handlers = new Map<string, CommandHandler>();
const frame = { routingId: 7, url: "file:///app/index.html" };
const win = {
  id: 3, isDestroyed: () => false,
  webContents: { id: 19, mainFrame: frame, isDestroyed: () => false, getURL: () => frame.url },
};

vi.mock("electron", () => ({
  BrowserWindow: { fromWebContents: (sender: unknown) => sender === win.webContents ? win : null },
  ipcMain: { handle: (channel: string, handler: CommandHandler) => handlers.set(channel, handler) },
}));

function trustedEvent() {
  setMainWindow(win as never);
  return { sender: win.webContents, senderFrame: frame };
}

const lease = { projectId: "project-1", immutableProjectUuid: "project-uuid-1", projectGeneration: 1, revocationEpoch: 0 };
const capabilities = { submitIdempotency: true, query: true, reconcile: true, cancel: true, materialize: true };
const registry = createModuleRegistry([{
  moduleId: "generation.single-shot", version: "1.0.0", inputKinds: ["text"], outputKinds: ["video"],
  modes: ["text-to-video"], parameterSchema: {}, assetInputSchema: {},
  providers: [{ providerId: "loopback", models: [{ modelId: "video-model", modes: ["text-to-video"], parameterSchema: {}, capabilities }] }],
}]);
const sealedAt = "2026-12-19T00:00:00.000Z";
const oldRunId = "canvas-run-gen-v2-image-mwxpr3l0-hfyi-1795707285030-enpbb1";
const oldProjectId = "project-1795707276012-f4tys8";
const cleanups: Array<() => void | Promise<void>> = [];

afterEach(async () => {
  registerBatchSchedulerKicker(null);
  setMainWindow(null);
  handlers.clear();
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

const externalProject = workspaceProjectRecordSchema.required({
  immutableProjectUuid: true, projectGeneration: true, lastKnownRootPath: true,
});

async function setup({ now = (): string => sealedAt, withAuthority = true, project }: {
  now?: () => string; withAuthority?: boolean; project?: ReturnType<typeof externalProject.parse>;
} = {}) {
  const root = project?.lastKnownRootPath ?? fs.mkdtempSync(path.join(os.tmpdir(), "nomi-gate-decide-"));
  if (!project) cleanups.push(() => fs.rmSync(root, { recursive: true, force: true }));
  const repository = createProductionRunRepository({ projectDirResolver: () => root, now });
  const receipts = createApprovalReceiptAuthority({ filePath: path.join(root, "receipts.json"), macKey: "test-mac-key", now });
  // Use the same reader/issuer split as approvalReceiptRuntime.
  bindApprovalReceiptIssuer(receipts.reader, receipts);
  const service = createProductionRunService({
    repository, projectRootResolver: () => root, previewSecret: "test-preview",
    policyResolver: () => ({ trustedHosts: ["nomi", "codex"], allowedProviders: ["loopback"], allowedModels: ["video-model"], maxSpend: null }),
    ...(withAuthority ? { approvalReceiptAuthority: receipts.reader } : {}),
  });
  const command = vi.spyOn(service, "command");
  cleanups.push(registerProductionRunIpc(service, { now }));

  const tasks: Array<{ key: string; providerTaskId: string }> = [];
  const server = http.createServer((request, response) => {
    const key = String(request.headers["idempotency-key"]);
    const providerTaskId = `loopback-task-${tasks.length + 1}`;
    tasks.push({ key, providerTaskId });
    request.resume();
    response.writeHead(200, { "content-type": "application/json" });
    response.end(JSON.stringify({ providerTaskId }));
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  cleanups.push(() => new Promise<void>(resolve => {
    server.closeAllConnections?.();
    server.close(() => resolve());
  }));
  const { port } = server.address() as { port: number };
  const provider: GenerationProvider = {
    providerId: "loopback", capabilities, buildRequest: input => input,
    submit: async (request, idempotencyKey) => {
      const result = await fetch(`http://127.0.0.1:${port}/tasks`, {
        method: "POST", headers: { "idempotency-key": idempotencyKey }, body: JSON.stringify(request),
      });
      return await result.json() as { providerTaskId: string };
    },
    query: async () => ({ status: "processing" }),
  };
  const submission = createProductionGenerationSubmission({
    repository, projectRoot: root, immutableProjectUuid: (project ?? lease).immutableProjectUuid,
    projectGeneration: (project ?? lease).projectGeneration, intentMacKey: "test-intent-key", provider, now,
  });
  // The actual registered driver ignores sealed plans. Calling the scheduler directly would hide a missed start.
  const drives: Promise<unknown>[] = [];
  const drivers = createRunObservationDrivers({
    repository,
    buildSchedulerForRun(projectId, runId) {
      const scheduler = createMultiShotBatchScheduler({
        repository, projectId, runId, submission, now, landShots: landingThatBinds(repository),
        options: { pollHorizonMs: 0 },
      });
      return {
        runToQuiescence() {
          const drive = scheduler.runToQuiescence();
          drives.push(drive);
          return drive;
        },
      };
    },
  });
  const kick = vi.fn(drivers.kickSchedulerForRun);
  registerBatchSchedulerKicker(kick);
  cleanups.push(async () => {
    await Promise.allSettled(drives);
    drivers.stop();
  });

  function seal(runId = "batch-a") {
    const { projectId } = lease;
    const shots = ["shot-1", "shot-2"].map(shotId => {
      const candidate: PlanCandidate = {
        candidateId: `candidate-${shotId}`, revision: 1, moduleId: "generation.single-shot",
        providerId: provider.providerId, modelId: "video-model", mode: "text-to-video",
        prompt: `A quiet lake, ${shotId}`, parameters: {}, references: [],
      };
      const contract = compileExecutionContract(candidate, registry);
      return { shotId, candidate: { ...candidate, sealedContractHash: contract.contractHash }, contract };
    });
    const { candidate, contract } = shots[0];
    const run = repository.createGenerationDraft({
      operationId: runId, projectId, origin: { host: "nomi" }, shots, candidate,
      policy: { trustedHosts: ["nomi"], allowedProviders: [provider.providerId], allowedModels: ["video-model"], maxSpend: null },
    });
    const multiShot = { shots, scope: shots.map(shot => shot.shotId), planHash: "plan-hash" };
    const authorization = prepareProductionGenerationAuthorization({
      run, lease, projectRevision: 12, operation: { operationId: runId, projectId, candidate, planVersion: run.planVersion },
      contract, multiShot, providers: [provider], resolveShotPrice: () => ({ known: true, amount: 6 }), now: sealedAt,
    });
    return repository.execute(projectId, runId, {
      commandId: "seal", expectedRevision: run.revision, type: "generation.seal",
      payload: { contract, ...multiShot, authorization }, issuedAt: sealedAt,
    }).run;
  }

  function readOldRun() {
    const fixture = path.resolve("tests/fixtures/old-user-data/projects/v0.24.1-readonly-open/userData/Nomi Projects/未命名项目 11_26 23_34-mwxpqxv2-8fd3e640");
    const events = fs.readFileSync(productionRunPaths(fixture, oldRunId).events, "utf8").split("\n").slice(0, 2);
    expect(JSON.parse(events[1])).toMatchObject({ cursor: 2, type: "generation.plan.sealed" });
    const paths = productionRunPaths(root, oldRunId);
    fs.mkdirSync(paths.dir, { recursive: true });
    fs.writeFileSync(paths.events, events.join("\n") + "\n");
    const run = repository.read(oldProjectId, oldRunId)!;
    expect(run.gates[0]).toMatchObject({
      gateId: `generation-authorization:${oldRunId}:v1:n1`, status: "waiting", expiresAt: "2026-11-26T15:44:45.117Z",
    });
    return run;
  }

  function expectUnchanged(run: ProductionRun) {
    expect(repository.read(run.projectId, run.runId)?.gates).toEqual(run.gates);
    expect(repository.readApprovals(run.projectId, run.runId)).toEqual([]);
    expect(fs.existsSync(receipts.filePath)).toBe(false);
    expect(kick).not.toHaveBeenCalled();
    expect(tasks).toHaveLength(0);
  }

  function verifyApproval(run: ProductionRun) {
    const gate = run.gates[0];
    expect(gate.status).toBe("approved");
    expect(gate.receiptId).toMatch(/\S/);
    const receipt = receipts.verifyReceipt(receipts.resolveReceiptToken(gate.receiptId!));
    expect(receipt).toMatchObject({
      receiptId: gate.receiptId, projectId: run.projectId, runId: run.runId, gateId: gate.gateId,
      contractHash: gate.authorizationDigest, projectRevision: gate.authorizationEnvelope!.projectRevision,
      decidedBy: "human:gesture", issuedAt: now(),
      gestureAttestation: { webContentsId: win.webContents.id, frameId: frame.routingId, origin: "file://" },
    });
    expect(gate.decidedAt).toBe(now());
    expect(repository.readApprovals(run.projectId, run.runId)).toEqual([
      expect.objectContaining({ approvalId: `approval:${gate.gateId}`, receiptId: receipt.receiptId, decidedAt: now() }),
    ]);
    expect(run.jobs.map(job => job.status)).toEqual(run.jobs.map(() => "authorized"));
  }

  return { seal, readOldRun, expectUnchanged, verifyApproval, repository, service, command, receipts, kick, drives, tasks, provider };
}

async function setupExternal(clock: { now?: () => string } = {}) {
  const world = buildWorld({ builtinSeeds: false, projects: [{ id: oldProjectId, name: "Gate test" }] });
  cleanups.push(world.cleanup, world.activate());
  const project = externalProject.parse(world.projects[0]);
  const harness = await setup({ project, ...clock });
  return { ...harness, project };
}

// Dispatch the external methods against the host factory, with an isolated project and one loopback model.
async function requestExternalGate(h: Awaited<ReturnType<typeof setupExternal>>) {
  const { service, repository, receipts, provider, drives } = h;
  vi.useFakeTimers({ toFake: ["Date"], now: Date.parse(sealedAt) });
  const { id: projectId, immutableProjectUuid, projectGeneration, lastKnownRootPath: root } = h.project;
  vi.stubEnv("NOMI_CAPABILITY_DIR", root);
  vi.stubEnv("NOMI_POLL_TIMEOUT_MS", "1");
  const connection = { authenticatedClient: "codex", principal: "mcp:codex", sessionId: "mcp-session:test", connectionNonce: "connection-test" } as const;
  const identity = { immutableProjectUuid, projectGeneration, projectId, canonicalRootDigest: "root", manifestDigest: "manifest" };
  const authority = createProjectSessionAuthority({
    leaseAuthority: createProjectLeaseAuthority({
      macKey: "test-lease-key", keyId: "test-lease",
      store: createProjectLeaseStore({ filePath: path.join(root, "leases.json"), macKey: "test-store-key", keyId: "test-store" }),
      verifyProjectIdentity: async () => identity,
    }),
    resolveProjectSelection: async () => identity,
  });
  const { leaseHandle } = await authority.open({ bootstrap: { mode: "current_project" } }, connection);
  const { operations, planning, catalog } = createGenerationDomain({
    runs: service, renderer: null, landShots: landingThatBinds(repository),
    onPlanChanged: () => {}, settleBeforeAuthorization: async () => {},
    kickMultiShotBatch: ({ operation, readRun, submitPlan, createScheduler }) => startSemanticMultiShotBatch(operation, {
      readRun, submitPlan, createScheduler, driveScheduler: scheduler => drives.push(scheduler.runToQuiescence()),
    }),
    observeSingleShot: vi.fn(), onReconciled: vi.fn(),
  });
  const ready = { providerReady: true, capabilities };
  vi.spyOn(catalog, "openCall").mockReturnValue({
    registry, bootstrap: { providers: [provider], readinessByProvider: { loopback: ready } },
    providerReadiness: () => ready, modelEntries: [], videoModelCandidates: [], defaultModelForTaskKind: () => undefined,
    resolveModelPricing: () => undefined, resolveShotPrice: () => ({ known: true, amount: 6 }),
  });
  let ctx: DispatchContext = {
    productionRuns: service, origin: { host: "codex" }, trustedHosts: () => ["codex"], approvalPolicy: () => ({ mode: "request" }),
    projectSession: { authority, connection }, generationPlanning: planning, approvalReceiptAuthority: receipts.reader,
    ...createRunOwnedGenerationGateAuthority({ owner: service, operations, planning, receipts: receipts.reader }),
    runTask: vi.fn(), makeGateway: vi.fn(), admitCanvasNodes: null,
  };
  const created = await dispatch("nomi_operation_create", {
    projectId, leaseHandle, candidate: {
      candidateId: "candidate-solo", revision: 1, moduleId: "generation.single-shot",
      providerId: "loopback", modelId: "video-model", mode: "text-to-video",
      prompt: "A quiet lake", parameters: {}, references: [],
    },
  }, ctx) as { operation: { operationId: string } };
  const { operationId } = created.operation;
  expect(operationId).toMatch(/^op-/);
  const params = { projectId, leaseHandle, operationId };
  const draft = service.readFull(projectId, operationId);
  let gate = await dispatch("nomi_request_generation_gate", params, ctx) as { handoff: { challengeToken: string } };
  const read = () => service.readFull(projectId, operationId);
  const run = read();
  expect(run.generationPlan?.state).toBe("sealed");
  expect(run.gates[0]).toMatchObject({ scope: "budget_envelope", status: "waiting" });
  expect(run.jobs.map(job => job.status)).toEqual(["authorization_required"]);

  async function approveFromClient() {
    const { receiptId } = createGenerationGateAnswers({
      receipts: receipts.reader, requestRendererDecision: vi.fn(), rendererTargetIdentity: () => null,
    }).answerFromClient({ challengeToken: gate.handoff.challengeToken, client: "codex", answer: { action: "accept", confirm: true } });
    const decision = await dispatch("nomi_decide_generation_gate", { ...params, receiptId }, ctx) as { leaseHandle: string };
    expect(read().gates[0]).toMatchObject({ status: "approved", receiptId });
    return () => dispatch("nomi_start_generation", { ...params, leaseHandle: decision.leaseHandle, receiptId }, ctx);
  }
  /** 助手关掉重开（换了会话），过一阵子对同一份草稿再要一次确认；之后的「确认」答的就是这一张。 */
  async function askAgain(secondsLater: number) {
    vi.setSystemTime(Date.parse(sealedAt) + secondsLater * 1000);
    const reopened = { ...connection, sessionId: `mcp-session:${secondsLater}`, connectionNonce: `connection-${secondsLater}` };
    ctx = { ...ctx, projectSession: { authority, connection: reopened } };
    params.leaseHandle = (await authority.open({ bootstrap: { mode: "current_project" } }, reopened)).leaseHandle;
    gate = await dispatch("nomi_request_generation_gate", params, ctx) as typeof gate;
    return gate.handoff.challengeToken;
  }
  return { draft, run, read, approveFromClient, askAgain, firstChallenge: gate.handoff.challengeToken };
}

async function approveFromTaskCenter(run: ProductionRun) {
  const { run: refreshed } = await handlers.get("nomi:production-runs:command")!(trustedEvent(), {
    projectId: run.projectId, runId: run.runId,
    command: { commandId: "refresh", expectedRevision: run.revision, type: "policy.refresh", payload: {}, issuedAt: sealedAt },
  });
  expect(refreshed.revision).toBe(run.revision + 1);
  return decide(refreshed);
}

function decide(run: ProductionRun, {
  projectId = run.projectId, runId = run.runId, commandId = "task-center-approve", expectedRevision = run.revision,
  gateId = run.gates[0].gateId, status = "approved", issuedAt = run.updatedAt,
} = {}) {
  return handlers.get("nomi:production-runs:command")!(trustedEvent(), {
    projectId, runId, command: { commandId, expectedRevision, type: "gate.decide", payload: { gateId, status }, issuedAt },
  });
}

describe("Task Center gate.decide through trusted production IPC", () => {
  it("submits an external single shot without shots once after Task Center refresh and approval", async () => {
    const h = await setupExternal();
    const { draft, run, read } = await requestExternalGate(h);
    const { run: approved } = await approveFromTaskCenter(run);
    h.verifyApproval(approved);
    expect(h.command).toHaveBeenLastCalledWith(run.projectId, run.runId, expect.objectContaining({ type: "gate.decide", humanGesture: true }));
    await Promise.all(h.drives);
    const submitted = read();
    const [job] = submitted.jobs;
    expect({
      plan: submitted.generationPlan?.state, status: job.status, kicks: h.kick.mock.calls.length,
      requests: h.tasks.length, providerTaskId: job.providerTaskId,
    }).toEqual({
      plan: "submitted", status: expect.stringMatching(/^(provider_accepted|polling)$/), kicks: 1,
      requests: 1, providerTaskId: "loopback-task-1",
    });
    expect(h.tasks).toEqual([{ key: job.providerIdempotencyKey, providerTaskId: job.providerTaskId }]);
    expect(draft.generationPlan?.shots).toMatchObject([{ shotId: draft.generationPlan?.candidate.candidateId }]);
  });

  it("submits the same one-shot plan once when the external client explicitly starts it", async () => {
    const h = await setupExternal();
    const { run, read, approveFromClient } = await requestExternalGate(h);
    expect(run.generationPlan?.shots).toHaveLength(1);
    const start = await approveFromClient();
    expect(read().generationPlan?.state).toBe("sealed");
    expect(h.tasks).toHaveLength(0);
    await start();
    await Promise.all(h.drives);
    const submitted = read();
    expect(submitted.generationPlan?.state).toBe("submitted");
    expect(submitted.jobs).toMatchObject([{ providerTaskId: "loopback-task-1" }]);
    expect(h.tasks).toEqual([{ key: submitted.jobs[0].providerIdempotencyKey, providerTaskId: "loopback-task-1" }]);
  });

  it("asks for the same confirmation again after a pause, and for a fresh one once the sealed quote lapsed", async () => {
    const h = await setupExternal({ now: () => new Date().toISOString() });
    const { read, askAgain, firstChallenge } = await requestExternalGate(h);
    // 这一份还没过期：同一张确认，不另封一份。
    expect(await askAgain(90)).toBe(firstChallenge);
    expect(read().gates.map(gate => gate.status)).toEqual(["waiting"]);
    // 十分钟没人答，那一份批不了了：撤掉、重封、重问，不是从此要不到确认。
    expect(await askAgain(700)).not.toBe(firstChallenge);
    expect(read().gates.map(gate => gate.status).sort()).toEqual(["revoked", "waiting"]);
    expect(read().jobs.map(job => job.status)).toEqual(["authorization_required"]);
    expect(h.tasks).toHaveLength(0);
  });

  it("keeps an unsubmitted external plan sealed after a client receipt without a human gesture", async () => {
    const h = await setupExternal();
    const { run, read, approveFromClient } = await requestExternalGate(h);
    expect(run.generationPlan?.shots).toHaveLength(1);
    await approveFromClient();
    expect(h.command.mock.calls.at(-1)?.[2].humanGesture).toBeUndefined();
    expect(read().generationPlan?.state).toBe("sealed");
    expect(read().jobs.map(job => [job.status, job.providerTaskId])).toEqual([["authorized", undefined]]);
    expect(h.kick).not.toHaveBeenCalled();
    expect(h.drives).toHaveLength(0);
    expect(h.tasks).toHaveLength(0);
  });

  it("approves a sealed multi-shot gate and submits each authorized job to loopback once", async () => {
    const now = () => "2026-12-19T00:00:30.000Z";
    const { seal, verifyApproval, repository, command, kick, drives, tasks } = await setup({ now });
    const run = seal();
    expect(run.gates[0]).toMatchObject({ gateId: `generation-authorization:${run.runId}:v1:n1`, status: "waiting" });
    expect(run.jobs.map(job => job.status)).toEqual(["authorization_required", "authorization_required"]);
    const { run: approved } = await decide(run, { issuedAt: sealedAt });
    verifyApproval(approved);
    const gate = approved.gates[0];
    expect(command).toHaveBeenCalledWith(run.projectId, run.runId, {
      commandId: "task-center-approve", expectedRevision: run.revision, type: "gate.decide", humanGesture: true, issuedAt: sealedAt,
      payload: { gateId: gate.gateId, status: "approved", receiptId: gate.receiptId, authorizationDigest: gate.authorizationDigest, projectRevision: 12 },
    });
    expect(kick).toHaveBeenCalledWith(run.projectId, run.runId);
    await Promise.all(drives);
    const submitted = repository.read(run.projectId, run.runId)!;
    expect(submitted.generationPlan?.state).toBe("submitted");
    expect(tasks).toHaveLength(2);
    for (const job of submitted.jobs) {
      expect(["provider_accepted", "polling"]).toContain(job.status);
      expect(job.providerTaskId).toMatch(/^loopback-task-/);
      expect(tasks).toContainEqual({ key: job.providerIdempotencyKey, providerTaskId: job.providerTaskId });
    }
  });

  it("leaves a submitted multi-shot Run awaiting explicit start after an external client approves", async () => {
    const { seal, repository, receipts, service, kick, drives, tasks } = await setup();
    const sealed = seal();
    const { run } = repository.execute(sealed.projectId, sealed.runId, {
      commandId: "submit", expectedRevision: sealed.revision, type: "generation.submit", payload: {}, issuedAt: sealedAt,
    });
    const gate = run.gates[0];
    expect(run.generationPlan?.state).toBe("submitted");
    expect(gate.status).toBe("waiting");
    const envelope = gate.authorizationEnvelope!;
    const digest = gate.authorizationDigest!;
    const challenge = receipts.requestChallenge({
      ...lease, challengeKey: gate.gateId, runId: run.runId, gateId: gate.gateId,
      contractHash: digest, targetHash: digest, projectRevision: envelope.projectRevision,
      costScope: envelope.costScope, pricingSnapshotHash: digest, reservationPreview: envelope.budget,
    });
    const { receiptId } = createGenerationGateAnswers({
      receipts: receipts.reader, requestRendererDecision: vi.fn(), rendererTargetIdentity: () => null,
    }).answerFromClient({ challengeToken: challenge.token, client: "mcp-client", answer: { action: "accept", confirm: true } });
    const { run: approved } = await service.command(run.projectId, run.runId, {
      commandId: "client-approve", expectedRevision: run.revision, type: "gate.decide", issuedAt: sealedAt,
      payload: { gateId: gate.gateId, status: "approved", receiptId, authorizationDigest: digest, projectRevision: envelope.projectRevision },
    });
    expect(approved.gates[0]).toMatchObject({ status: "approved", receiptId });
    expect(approved.jobs.map(job => job.status)).toEqual(["authorized", "authorized"]);
    await Promise.all(drives);
    expect(kick).not.toHaveBeenCalled();
    expect(tasks).toHaveLength(0);
  });

  it("rejects a waiting colon gate without a receipt or submission", async () => {
    const { seal, repository, receipts, kick, tasks } = await setup();
    const run = seal();
    await decide(run, { status: "rejected" });
    const gate = repository.read(run.projectId, run.runId)!.gates[0];
    expect(gate.status).toBe("rejected");
    expect(gate.receiptId).toBeUndefined();
    expect(fs.existsSync(receipts.filePath)).toBe(false);
    expect(repository.readApprovals(run.projectId, run.runId)).toEqual([]);
    expect(kick).not.toHaveBeenCalled();
    expect(tasks).toHaveLength(0);
  });

  it.each(["2026-12-19T00:10:00.000Z", "2026-12-19T00:10:01.000Z"])(
    "refuses a backdated approval at or after expiry (%s) before minting", async timestamp => {
      let clock = sealedAt;
      const { seal, expectUnchanged } = await setup({ now: () => clock });
      const run = seal();
      clock = timestamp;
      expect(Date.parse(sealedAt)).toBeLessThan(Date.parse(run.gates[0].expiresAt));
      await expect(decide(run, { issuedAt: sealedAt })).rejects.toThrow("Production gate has expired");
      expectUnchanged(run);
    },
  );

  it("refuses another Run's waiting gate in the same project", async () => {
    const { seal, expectUnchanged } = await setup();
    const a = seal("batch-a");
    const b = seal("batch-b");
    await expect(decide(a, { gateId: b.gates[0].gateId })).rejects.toThrow("Invalid gate id");
    await expect(decide(a, { gateId: b.gates[0].gateId, expectedRevision: a.revision - 1 })).rejects.toThrow("Invalid gate id");
    expectUnchanged(a);
    expectUnchanged(b);
  });

  it("refuses forged or malformed gate IDs and keeps all command address fields strict", async () => {
    const { seal, expectUnchanged } = await setup();
    const run = seal();
    for (const gateId of [`generation-authorization:${run.runId}:v1:n2`, "gate\u001f:1", "x".repeat(513)]) {
      await expect(decide(run, { gateId })).rejects.toThrow("Invalid gate id");
    }
    await expect(decide(run, { projectId: "project:1" })).rejects.toThrow("Invalid project id");
    await expect(decide(run, { runId: "run:1" })).rejects.toThrow("Invalid run id");
    await expect(decide(run, { commandId: "cmd:1" })).rejects.toThrow("Invalid command id");
    expectUnchanged(run);
  });

  it("replays the same command once decided but refuses new decisions on that gate", async () => {
    const { seal, repository, drives, receipts, kick, tasks } = await setup();
    const run = seal();
    const issue = vi.spyOn(receipts, "issueDecisionReceipt");
    const first = await decide(run);
    await Promise.all(drives);
    const replay = await decide(run);
    expect(replay.run.gates).toEqual(first.run.gates);
    expect(replay.events).toEqual(first.events.filter(event => event.commandId === "task-center-approve"));
    await expect(decide(replay.run, { commandId: "again" })).rejects.toThrow("Invalid gate id");
    await expect(decide(replay.run, { commandId: "undo", status: "rejected" })).rejects.toThrow("Invalid gate id");
    expect(issue).toHaveBeenCalledTimes(1);
    expect(repository.readApprovals(run.projectId, run.runId)).toHaveLength(1);
    expect(kick).toHaveBeenCalledTimes(1);
    expect(tasks).toHaveLength(2);
  });

  it("reports a concurrent approval as a revision conflict only for a stale decision", async () => {
    const { readOldRun, repository } = await setup({ now: () => "2026-11-26T15:35:00.000Z" });
    const run = readOldRun();
    const { run: approved } = await decide(run);
    expect(approved.gates[0].status).toBe("approved");
    expect(approved.revision).toBe(run.revision + 1);
    await expect(decide(run, { commandId: "stale" })).rejects.toBeInstanceOf(ProductionRunRevisionConflictError);
    await expect(decide(approved, { commandId: "current" })).rejects.toThrow("Invalid gate id");
    expect(repository.readApprovals(run.projectId, run.runId)).toHaveLength(1);
  });

  it("requires the main-process receipt authority even for a trusted sender", async () => {
    const { seal, expectUnchanged } = await setup({ withAuthority: false });
    const run = seal();
    await expect(decide(run)).rejects.toBeInstanceOf(HumanApprovalRequiredError);
    expectUnchanged(run);
  });

  it("reports a stale Run revision before signing a receipt", async () => {
    const { seal, expectUnchanged } = await setup();
    const run = seal();
    await expect(decide(run, { expectedRevision: run.revision - 1 })).rejects.toThrow("Production run revision conflict");
    expectUnchanged(run);
  });

  it.each(["allowedProviders", "allowedModels"] as const)(
    "refuses a sealed batch before signing when the current policy excludes its %s", async field => {
      const { seal, repository, expectUnchanged } = await setup();
      const sealed = seal();
      const { run } = repository.execute(sealed.projectId, sealed.runId, {
        commandId: "restrict-policy", expectedRevision: sealed.revision, type: "policy.set", issuedAt: sealedAt,
        payload: { policy: { ...sealed.policy, [field]: ["other"] } },
      });
      await expect(decide(run)).rejects.toBeInstanceOf(ProductionPolicyIncompleteError);
      expectUnchanged(run);
    },
  );

  it.each(["missing plan", "missing job", "wrong job digest"] as const)(
    "refuses an inconsistent Run before signing (%s)", async problem => {
      const { seal, expectUnchanged, service } = await setup();
      const run = seal();
      const current = structuredClone(run);
      if (problem === "missing plan") delete current.generationPlan;
      if (problem === "missing job") current.jobs.pop();
      if (problem === "wrong job digest") current.jobs[1].authorizationDigest = "other";
      vi.spyOn(service, "readFull").mockReturnValueOnce(current);
      await expect(decide(run)).rejects.toThrow("Generation authorization gate is incomplete or inconsistent");
      expectUnchanged(run);
    },
  );

  it.each(["missing", "wrong gate", "invalid expiry", "expired", "changed revision", "wrong jobs"] as const)(
    "refuses an inconsistent authorization envelope before signing (%s)", async problem => {
      const { seal, expectUnchanged, service } = await setup();
      const run = seal();
      const current = structuredClone(run);
      const gate = current.gates[0];
      const envelope = gate.authorizationEnvelope!;
      if (problem === "missing") delete gate.authorizationEnvelope;
      if (problem === "wrong gate") gate.authorizationEnvelope = { ...envelope, gateId: "other:gate" };
      if (problem === "invalid expiry") gate.authorizationEnvelope = { ...envelope, expiresAt: "invalid" };
      if (problem === "expired") gate.authorizationEnvelope = { ...envelope, expiresAt: sealedAt };
      if (problem === "changed revision") gate.authorizationEnvelope = { ...envelope, projectRevision: envelope.projectRevision + 1 };
      if (problem === "wrong jobs") gate.jobIds.reverse();
      vi.spyOn(service, "readFull").mockReturnValueOnce(current);
      await expect(decide(run)).rejects.toThrow(problem === "expired"
        ? "Production gate has expired" : "Generation authorization gate is incomplete or inconsistent");
      expectUnchanged(run);
    },
  );

  it("approves the old v0.24.1 waiting gate recovered from cursor 2 before expiry", async () => {
    const { readOldRun, repository, verifyApproval, kick } = await setup({ now: () => "2026-11-26T15:35:00.000Z" });
    const run = readOldRun();
    expect(run.jobs[0].status).toBe("authorization_required");
    await decide(run);
    verifyApproval(repository.read(run.projectId, run.runId)!);
    expect(kick).not.toHaveBeenCalled();
  });

  it("refuses an expired v0.24.1 flat gate without blocking a fresh request in the same project", async () => {
    const h = await setupExternal();
    const run = h.readOldRun();
    expect(run.generationPlan?.shots).toBeUndefined();
    await expect(decide(run)).rejects.toThrow("Production gate has expired");
    h.expectUnchanged(run);
    const fresh = await requestExternalGate(h);
    expect(fresh.run.projectId).toBe(run.projectId);
    await approveFromTaskCenter(fresh.run);
    await Promise.all(h.drives);
    expect(fresh.read().jobs).toMatchObject([{ providerTaskId: "loopback-task-1" }]);
    expect(h.tasks).toHaveLength(1);
    expect(h.service.readFull(run.projectId, run.runId).gates).toEqual(run.gates);
  });

  it("uses the injected authority and replays the recorded command in repository mode", async () => {
    const now = () => "2026-11-26T15:35:00.000Z";
    const { readOldRun, repository, verifyApproval, receipts } = await setup({ now });
    cleanups.push(registerProductionRunIpc(repository, { now, approvalReceiptAuthority: receipts.reader }));
    const run = readOldRun();
    const first = await decide(run);
    verifyApproval(first.run);
    expect((await decide(run)).events).toEqual(first.events);
    expect(repository.readApprovals(run.projectId, run.runId)).toHaveLength(1);
  });
});
