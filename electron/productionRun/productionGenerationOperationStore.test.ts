import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { compileExecutionContract } from "../capabilityCore/executionContract";
import { candidate as mediaCandidate, lease, registry as mediaRegistry } from "../capabilityCore/agentPanelSpendConfirmTestUtils";
import { withFixedCatalog } from "../capabilityCore/generationFixedCatalog.testkit";
import { createGenerationPlanningHandler, type GenerationOperation } from "../capabilityCore/mcpGenerationTools";
import { validateToolArguments } from "../capabilityCore/mcpInputValidationDetails";
import { MCP_TOOL_RESOLVER } from "../capabilityCore/mcpToolCatalog";
import { buildToolErrorOutcome } from "../capabilityCore/mcpToolErrorResults";
import { createModuleRegistry } from "../capabilityCore/moduleRegistry";
import { createProductionRunRepository } from "./productionRunRepository";
import { appendedGenerationShots } from "./productionGenerationPlanEdits";
import { createProductionGenerationOperationStore } from "./productionGenerationOperationStore";
import { createProductionRunService } from "./productionRunService";

const roots: string[] = [];
const registry = createModuleRegistry([{
  moduleId: "generation.single-shot",
  version: "1.0.0",
  inputKinds: ["text"],
  outputKinds: ["image"],
  modes: ["text-to-image"],
  parameterSchema: {},
  assetInputSchema: { references: { kind: "image", max: 4 } },
  providers: [{
    providerId: "fixture-provider",
    models: [{ modelId: "fixture-model", modes: ["text-to-image"], parameterSchema: {}, capabilities: { submitIdempotency: true, query: true, reconcile: true, cancel: true } }],
  }],
}]);

function candidate() {
  return {
    candidateId: "candidate-1", revision: 1, moduleId: "generation.single-shot", providerId: "fixture-provider", modelId: "fixture-model", mode: "text-to-image", prompt: "A paper boat", parameters: {}, references: [],
  };
}

afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

describe("nomi_operation_plan shot addressing", () => {
  const tool = MCP_TOOL_RESOLVER.resolve("nomi_operation_plan")!;
  const operationId = "op-edit";
  const now = () => "2026-12-20T00:00:00.000Z";

  async function draft(single = false) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "nomi-plan-edit-"));
    roots.push(root);
    const repository = createProductionRunRepository({ projectDirResolver: () => root, now });
    const service = createProductionRunService({ repository, projectRootResolver: () => root, sleep: async () => {} });
    const operations = createProductionGenerationOperationStore(service);
    const handler = createGenerationPlanningHandler(withFixedCatalog({
      registry: mediaRegistry, operations, now,
      defaultModelForTaskKind: (mode: string) => ({ moduleId: "generation.single-shot", providerId: "acme", modelId: "img-model", mode }),
      resolveModelPricing: () => ({ enabled: true, cost: 2, specCosts: [{ specKey: "duration:7", cost: 5, enabled: true }] }),
    }));
    const shots = ["opening", "close"].map((shotId, index) => ({
      shotId, candidate: { ...mediaCandidate("vid-model", { duration: 3 + index }, shotId), candidateId: `cand-${index}` },
    }));
    await handler({ capability: "create", lease, params: { operationId, ...(single ? { candidate: shots[0].candidate } : { shots }) } });
    const read = () => service.readFull(lease.projectId, operationId);
    const edit = (shotId?: string) => {
      const args = {
        leaseHandle: "lease", operationId, ...(shotId === undefined ? {} : { shotId }),
        patch: { prompt: "Sunrise", parameters: { duration: 7 } },
      };
      expect(validateToolArguments(tool.name, tool.runtimeInputSchema, args)).toBeNull();
      return handler({ capability: "plan", lease, params: tool.build(args) });
    };
    return { edit, read, handler, operations, repository, service };
  }

  it("S18 checks the persisted shot and refuses without writing a Run command or notifying the canvas", async () => {
    const { operations, read, service } = await draft();
    const hand = "The rider has a bandage on her left hand";
    await operations.patch(lease.projectId, operationId, { prompt: hand }, now(), "opening");
    const before = read();
    let notified = 0;
    const reopened = createProductionGenerationOperationStore(service, { onPlanChanged() { notified++ } });
    await expect(reopened.patch(lease.projectId, operationId, { prompt: "Early morning" }, now(), "opening",
      undefined, undefined, latest => {
        expect(latest.runRevision).toBe(before.revision);
        expect(latest.shots![0].candidate.prompt).toBe(hand);
        throw new Error("current shot needed");
      })).rejects.toThrow("current shot needed");
    expect(read()).toEqual(before);
    expect(notified).toBe(0);
  });

  it("Q09 attaches the checked shot to its committed revision for landing only", async () => {
    const { service, read } = await draft();
    const seen: unknown[] = [];
    const reopened = createProductionGenerationOperationStore(service, {
      onPlanChanged(projectId, runId, edit) { seen.push({ projectId, runId, edit }); },
    });
    const checked = { shotId: "opening", nodeId: "node-a", prior: 1, fields: { prompt: "opaque-stamp" } };
    const updated = await reopened.patch(lease.projectId, operationId, { prompt: "Dawn" }, now(), "opening",
      undefined, undefined, () => checked);
    const revision = updated.shots![0].candidate.revision;
    expect(revision).toBe(2);
    expect(seen).toEqual([{ projectId: lease.projectId, runId: operationId, edit: { ...checked, revision } }]);
    expect(JSON.stringify(read())).not.toContain("opaque-stamp");
  });

  it("appends to a canvas draft without changing earlier shots or replaying a command twice", async () => {
    const { handler, read, service } = await draft();
    const before = read();
    const prev = before.generationPlan!.shots!;
    const next = { candidate: { ...mediaCandidate(), candidateId: "hero" }, title: "Hero" };
    await handler({ capability: "extend", lease, params: { operationId, shots: [next] } });
    const after = read();
    expect(after.generationPlan!.shots!.slice(0, 2)).toEqual(prev);
    expect(after.generationPlan!.shots![2]).toMatchObject({ shotId: "shot-3", title: "Hero" });
    expect(after.policy.allowedModels).toEqual(expect.arrayContaining(["img-model", "vid-model"]));
    expect(after.jobs).toEqual(before.jobs);
    const command = { commandId: "same-addition", type: "generation.append", expectedRevision: after.revision,
      issuedAt: now(), payload: { shots: [{ ...next, shotId: "shot-4" }] } };
    await service.command(lease.projectId, operationId, command);
    await service.command(lease.projectId, operationId, command);
    expect(read().generationPlan!.shots!.map((item) => item.shotId)).toEqual(["opening", "close", "shot-3", "shot-4"]);
    await expect(handler({ capability: "extend", lease, params: { operationId, shots: [{ ...next, shotId: "shot-3" }] } })).rejects.toThrow(/shot-3/);
    expect(read().generationPlan!.shots).toHaveLength(4);
  });

  it("保存场景和首帧，改时长只认一份，候选不带编排字段", async () => {
    const { handler, read } = await draft();
    const edit = (parameters: Record<string, unknown>) => handler({ capability: "plan", lease, params: {
      operationId, shotId: "close", patch: { parameters, storyboard: {
        sceneId: "pier", keyframe: { enabled: true, prompt: "First" }, durationSec: 7,
      } },
    } });
    const before = read();
    await expect(edit({ duration: 6 })).rejects.toThrow(/durationSec/);
    expect(read()).toEqual(before);
    await edit({});
    const shot = read().generationPlan!.shots![1]!;
    expect(shot).toMatchObject({ sceneId: "pier", anchorIds: ["close-frame"], candidate: { parameters: { duration: 7 } } });
    expect(read().generationPlan!.shots!.at(-1)).toMatchObject({ shotId: "close-frame", role: "anchor", anchorKind: "frame", candidate: { prompt: "First" } });
    expect(shot.candidate).not.toHaveProperty("storyboard");
    expect(shot.candidate).not.toHaveProperty("sceneId");
    expect(shot.candidate).not.toHaveProperty("keyframe");
  });

  it("拒绝给已封存草稿和无镜头表的旧草稿补镜，保留原授权和任务", async () => {
    const { handler, read } = await draft();
    await handler({ capability: "preview", lease, params: { operationId } });
    await handler({ capability: "gate_request", lease, params: { operationId } });
    const before = read();
    const additions = [{ shotId: "new-shot", candidate: mediaCandidate() }];
    await expect(handler({ capability: "extend", lease, params: { operationId, shots: additions } })).rejects.toThrow(/new draft/);
    expect(read()).toEqual(before);
    expect(() => appendedGenerationShots({ state: "draft" }, additions, now())).toThrow(/new_draft_required/);
  });

  it("joins only calls from the same canvas turn and honors the explicit new plan", async () => {
    const { handler, operations } = await draft();
    const add = (turnId: string, id: string, newPlan = false) => handler({
      capability: "create", lease, turnId, params: { operationId: id, newPlan, cardHidden: true,
        shots: [{ candidate: mediaCandidate() }] },
    });
    await add("t1", "one");
    await add("t1", "unused");
    await add("t2", "two");
    await add("t1", "other", true);
    await add("t1", "unused-again");
    for (const [id, count] of [["one", 2], ["two", 1], ["other", 2]] as const) {
      const run = await operations.read(lease.projectId, id);
      expect(run?.shots).toHaveLength(count);
      expect(run?.cardHidden).toBe(true);
    }
  });

  it("publishes the edit address alongside patch", () => {
    expect(tool.description).toContain("shotId");
    expect(tool.inputSchema).toMatchObject({
      properties: { shotId: { type: "string", description: expect.stringContaining("shots[].shotId") } },
    });
    expect(tool.resolveMethod?.({ operationId })).toBe("nomi_submit_generation_plan");
    expect(validateToolArguments(tool.name, tool.runtimeInputSchema, {
      leaseHandle: "lease", operationId, shotId: "  ", patch: { prompt: "Sunrise" },
    })).toMatchObject({ code: "capability_input_invalid", details: { fields: ["shotId"] } });
  });

  it.each([undefined, "missing"])("rejects shotId %j with both addresses and zero writes", async (shotId) => {
    const { edit, read } = await draft();
    const before = read();
    const result = await edit(shotId).catch((error: unknown) => buildToolErrorOutcome(tool.name, error, "en").outcome);
    expect(result).toMatchObject({
      kind: "error", errorCode: "generation_input_invalid", nextAction: expect.not.stringMatching(/^preview$/),
      problem: { field: "shotId", allowed: ["opening", "close"] },
      message: expect.stringMatching(/shotId.*opening.*close/),
    });
    expect(read()).toEqual(before);
  });

  it.each([undefined, "missing", "  "])("also rejects shotId %j on direct store and Run writes", async (shotId) => {
    const { read, operations, repository } = await draft();
    const before = read();
    const patch = { prompt: "Unaddressed" };
    await expect(operations.patch(lease.projectId, operationId, patch, now(), shotId)).rejects.toThrow(/shotId.*opening.*close/);
    expect(() => repository.execute(lease.projectId, operationId, {
      commandId: "patch", expectedRevision: before.revision, type: "generation.patch", issuedAt: now(), payload: { shotId, patch },
    })).toThrow(/shotId.*opening.*close/);
    expect(read()).toEqual(before);
  });

  it("quotes and seals the edited second shot without changing the first", async () => {
    const { edit, read, handler } = await draft();
    const before = read().generationPlan!;
    const result = await edit("close") as { operation: GenerationOperation; nextAction: string };
    expect(result.nextAction).toBe("preview");
    expect(result.operation.shots).toMatchObject([
      { shotId: "opening", candidate: before.shots![0].candidate },
      { shotId: "close", candidate: { candidateId: "cand-1", revision: 2, prompt: "Sunrise", parameters: { duration: 7 } } },
    ]);
    expect(read().generationPlan!.shots![0]).toEqual(before.shots![0]);
    expect(read().generationPlan!.candidate).toEqual(before.candidate);
    await expect(handler({ capability: "preview", lease, params: { operationId } })).resolves.toMatchObject({
      pricing: {
        shots: [
          { shotId: "opening", durationEstimate: { seconds: 3 }, price: { amount: 2 } },
          { shotId: "close", durationEstimate: { seconds: 7 }, price: { amount: 7 } },
        ],
        total: { knownSubtotal: 9 },
      },
    });
    await expect(handler({ capability: "gate_request", lease, params: { operationId } })).resolves.toMatchObject({
      maximumCost: 9,
      shots: { shots: [{ shotId: "opening" }, { shotId: "close", sceneOneLiner: "Sunrise", durationSeconds: 7, price: { amount: 7 } }] },
    });
    expect(read().generationPlan!.shots).toMatchObject([
      { shotId: "opening", contract: { candidateRevision: 1, prompt: "opening" } },
      { shotId: "close", contract: { candidateRevision: 2, prompt: "Sunrise", parameters: { duration: 7 } } },
    ]);
  });

  it("only cleans obsolete sibling parameters on a subsequent preview, once per shot", async () => {
    const { edit, read, operations, handler } = await draft();
    await operations.patch(lease.projectId, operationId, { parameters: { duration: 3, legacy_knob: 1 } }, now(), "opening");
    const before = read();
    await expect(edit()).rejects.toMatchObject({ problem: { field: "shotId" } });
    expect(read()).toEqual(before);
    await edit("close");
    expect(read().generationPlan!.shots![0]).toEqual(before.generationPlan!.shots![0]);
    await expect(handler({ capability: "preview", lease, params: { operationId } })).resolves.toMatchObject({
      clearedParameters: ["legacy_knob"],
    });
    const plan = read().generationPlan!;
    expect(plan.candidate).toEqual(plan.shots![0].candidate);
    expect(plan.candidate.revision).toBe(3);
    expect(plan.candidate.parameters).toEqual({ duration: 3 });
  });

  it("keeps the implicit single shot in sync with the top-level preview", async () => {
    const { edit, read } = await draft(true);
    await edit();
    const plan = read().generationPlan!;
    expect(plan.candidate).toMatchObject({ revision: 2, prompt: "Sunrise" });
    expect(plan.shots).toMatchObject([{ shotId: "cand-0", candidate: plan.candidate }]);
  });
});

describe("ProductionRun-owned generation operation store", () => {
  /**
   * 花钱轴的一条静默故障：`generation.present`（用户在卡上改勾选）会把**顶层候选**重写成
   * 「第一个被勾上的那一镜」，而顶层改草稿的幂等键当时是 `generation.patch:<op>:<顶层候选 revision>`。
   * 于是「改一版 → 改勾选 → 再改一版」会撞上第一次的键，被命令存储当成重放吃掉：
   * 用户按了、界面没反应、报价卡还印着旧参数。**一个纯粹的勾选动作，不该改变任何一条键的身份。**
   */
  it("改勾选之后再改草稿，不会被当成第一次的重放吃掉（幂等键不随勾选漂移）", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "nomi-generation-present-key-"));
    roots.push(root);
    const repository = createProductionRunRepository({ projectDirResolver: () => root, now: () => "2026-09-21T00:00:00.000Z" });
    const service = createProductionRunService({ repository, projectRootResolver: () => root, sleep: async () => {} });
    const operations = createProductionGenerationOperationStore(service);
    const shot = (id: string) => ({ shotId: id, candidate: { ...candidate(), candidateId: id }, updatedAt: "2026-09-21T00:00:00.000Z" });
    await operations.create({
      operationId: "op-present", projectId: "project-1", candidate: { ...candidate(), candidateId: "shot-a" },
      shots: [shot("shot-a"), shot("shot-b")], now: "2026-09-21T00:00:00.000Z",
    });

    const first = await operations.patch("project-1", "op-present", { prompt: "第一版" }, "2026-09-21T00:00:01.000Z", "shot-a");
    expect(first.candidate.prompt).toBe("第一版");

    // 用户在卡上只改了勾选：取消第一镜、只留第二镜。没有改任何创作内容。
    await operations.present("project-1", "op-present", "2026-09-21T00:00:02.000Z", ["shot-b"]);

    const second = await operations.patch("project-1", "op-present", { prompt: "第二版" }, "2026-09-21T00:00:03.000Z", "shot-b");
    expect(second.candidate.prompt, "改勾选之后的这一版必须真的落下去，而不是被当成上一条命令的重放").toBe("第二版");
    expect(second.shots?.map((shot) => shot.candidate.prompt)).toEqual(["第一版", "第二版"]);
  });


  it.each([{ shots: undefined }, { shots: [] }])("persists a candidate through edit, seal and restart with shots=$shots", async ({ shots }) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "nomi-generation-run-store-"));
    roots.push(root);
    const repository = createProductionRunRepository({ projectDirResolver: () => root, now: () => "2026-08-23T00:00:00.000Z" });
    const service = createProductionRunService({ repository, projectRootResolver: () => root, sleep: async () => {} });
    const operations = createProductionGenerationOperationStore(service);
    const created = await operations.create({ operationId: "op-1", projectId: "project-1", candidate: candidate(), shots, now: "2026-08-23T00:00:00.000Z" });
    expect(created).toMatchObject({ operationId: "op-1", state: "draft", candidate: { revision: 1 } });
    const shotId = created.candidate.candidateId;
    expect(created.shots).toMatchObject([{ shotId, candidate: created.candidate }]);

    const edited = await operations.patch("project-1", "op-1", { mode: "text-to-image", prompt: "A red paper boat" }, "2026-08-23T00:00:01.000Z");
    expect(edited).toMatchObject({ candidate: { revision: 2, prompt: "A red paper boat" } });
    expect(edited.shots?.[0].candidate).toEqual(edited.candidate);
    const contract = compileExecutionContract(edited.candidate, registry);
    const sealed = await operations.seal("project-1", "op-1", contract, "2026-08-23T00:00:02.000Z", {
      shots: [{ shotId, candidate: { ...edited.candidate, sealedContractHash: contract.contractHash }, contract }],
      scope: [shotId], planHash: "one-shot-plan",
    });
    expect(sealed).toMatchObject({ state: "sealed", contract: { contractHash: contract.contractHash } });
    // 批准住在「批这一份的那道门」上（gate.decide），不在草稿存储里另记一份，所以这里只验封印能跨重启读回。

    const restartedService = createProductionRunService({
      repository: createProductionRunRepository({ projectDirResolver: () => root, now: () => "2026-08-23T00:00:03.000Z" }),
      projectRootResolver: () => root,
      sleep: async () => {},
    });
    expect(await createProductionGenerationOperationStore(restartedService).read("project-1", "op-1")).toMatchObject({
      state: "sealed", contract, shots: [{ shotId, contract }],
    });
  });

  it("persists the authenticated transport origin instead of replacing it with a semantic default", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "nomi-generation-origin-"));
    roots.push(root);
    const repository = createProductionRunRepository({ projectDirResolver: () => root, now: () => "2026-08-23T00:00:00.000Z" });
    const service = createProductionRunService({ repository, projectRootResolver: () => root, sleep: async () => {} });
    const operations = createProductionGenerationOperationStore(service);

    await operations.create({
      operationId: "op-origin",
      projectId: "project-1",
      origin: { host: "codex", actorId: "client-1" },
      candidate: candidate(),
      now: "2026-08-23T00:00:00.000Z",
    });

    expect(service.readFull("project-1", "op-origin")).toMatchObject({
      origin: { host: "codex", actorId: "client-1" },
      policy: { trustedHosts: ["codex"], allowedProviders: ["fixture-provider"], allowedModels: ["fixture-model"] },
    });
  });

  it("inherits live automation budget and retry policy for semantic drafts", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "nomi-generation-policy-"));
    roots.push(root);
    const repository = createProductionRunRepository({ projectDirResolver: () => root, now: () => "2026-08-23T00:00:00.000Z" });
    const service = createProductionRunService({
      repository,
      projectRootResolver: () => root,
      sleep: async () => {},
      policyResolver: () => ({
        maxSpend: 100,
        maxAttemptsPerJob: 2,
        trustedHosts: ["nomi"],
        allowedProviders: ["fixture-provider"],
        allowedModels: ["fixture-model"],
        minimizeUploads: false,
      }),
    });
    const operations = createProductionGenerationOperationStore(service);

    await operations.create({ operationId: "op-policy", projectId: "project-1", origin: { host: "codex" }, candidate: candidate(), now: "2026-08-23T00:00:00.000Z" });

    expect(service.readFull("project-1", "op-policy").policy).toMatchObject({
      maxSpend: 100,
      maxAttemptsPerJob: 2,
      minimizeUploads: false,
      // The semantic operation still narrows the configured allowlist to the
      // authenticated candidate and transport origin.
      trustedHosts: ["codex"],
      allowedProviders: ["fixture-provider"],
      allowedModels: ["fixture-model"],
    });
  });
});


it('rejects writes whose captured source document no longer matches the Run', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nomi-storyboard-target-')); roots.push(root);
  const repository = createProductionRunRepository({ projectDirResolver: () => root });
  const service = createProductionRunService({ repository, projectRootResolver: () => root, sleep: async () => {} });
  const operations = createProductionGenerationOperationStore(service);
  const target = { projectId: 'project-1', sourceDocumentId: 'doc-a', sourceDocumentRevision: 3, sourceDocumentContentHash: 'hash-a',
    targetKind: 'storyboard' as const, requestId: 'request-a', plans: [{ id: 'op-a', title: 'Plan' }] };
  await operations.create({ operationId: 'op-a', projectId: 'project-1', candidate: candidate(), now: '2026-09-19T00:00:00Z',
    origin: { host: 'nomi', sourceDocument: { documentId: 'doc-a', revision: 3, contentHash: 'hash-a' } } });
  await operations.patch('project-1', 'op-a', { prompt: 'first saved edit' }, '2026-09-19T00:00:01Z', undefined, target);
  for (const mismatch of [{ sourceDocumentId: 'doc-b' }, { sourceDocumentRevision: 4 }, { sourceDocumentContentHash: 'hash-b' }]) {
    await expect(operations.patch('project-1', 'op-a', { prompt: 'wrong source' }, '2026-09-19T00:00:03Z', undefined, { ...target, ...mismatch })).rejects.toThrow('storyboard_target_stale');
  }
  // Two edits in a row from the same request are ordinary, not a conflict: the plan the user sees
  // is the project record's, and its own owner arbitrates concurrent writes.
  const second = await operations.patch('project-1', 'op-a', { prompt: 'second saved edit' }, '2026-09-19T00:00:04Z', undefined, target);
  expect(second).toMatchObject({ runRevision: 2, candidate: { prompt: 'second saved edit' } });
});

it('findGeneratingDuplicate warns on submission_unknown / reconciling / submit_intent_persisted / cancel_requested jobs and ignores terminal / detached / awaiting-human jobs', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nomi-dup-job-status-')); roots.push(root);
  const repository = createProductionRunRepository({ projectDirResolver: () => root, now: () => '2026-12-24T00:00:00.000Z' });
  const service = createProductionRunService({ repository, projectRootResolver: () => root, sleep: async () => {} });
  let listedRuns: ReturnType<typeof service.readFull>[] = [];
  const operations = createProductionGenerationOperationStore(service, { listRuns: () => listedRuns });
  const baseOp = await operations.create({ operationId: 'op-existing', projectId: 'project-1', candidate: candidate(), now: '2026-12-24T00:00:00.000Z' });
  const incomingOp = await operations.create({ operationId: 'op-incoming', projectId: 'project-1', candidate: candidate(), now: '2026-12-24T00:00:00.000Z' });
  const baseRun = service.readFull('project-1', baseOp.operationId);

  const runWithJobStatus = (status: typeof baseRun.jobs[number]['status']) => ({
    ...baseRun,
    status: 'running' as const,
    jobs: [{
      jobId: 'job-1', stageId: 'generate', status, attempt: 1,
      provider: 'fixture-provider', model: 'fixture-model', idempotencyKey: 'k-1',
      createdAt: '2026-12-24T00:00:00.000Z', updatedAt: '2026-12-24T00:00:00.000Z',
    }],
  });

  for (const status of ['submission_unknown', 'reconciling', 'submit_intent_persisted', 'cancel_requested', 'polling'] as const) {
    listedRuns = [runWithJobStatus(status)];
    expect(operations.findGeneratingDuplicate!('project-1', incomingOp), status).toBe('op-existing');
  }

  for (const status of ['ready', 'adopted', 'needs_attention', 'cancelled_remote', 'detached', 'too_late', 'planned', 'authorization_required'] as const) {
    listedRuns = [runWithJobStatus(status)];
    expect(operations.findGeneratingDuplicate!('project-1', incomingOp), status).toBeUndefined();
  }
});
