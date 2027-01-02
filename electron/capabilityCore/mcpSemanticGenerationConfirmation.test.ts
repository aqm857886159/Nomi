import { issueGenerationPlanningForTest } from "./generationPlanningIssue";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import { createApprovalReceiptAuthority } from "./approvalReceipt";
import { dispatch } from "./dispatcher";
import type { McpConnectionContext } from "./mcpConnectionContext";
import { createMcpProtocol, type McpTransport } from "./mcpProtocol";
import { createGenerationPlanningHandler } from "./mcpGenerationTools";
import { createModuleRegistry } from "./moduleRegistry";
import { createProjectLeaseAuthority } from "./projectLease";
import { createProjectLeaseStore } from "./projectLeaseStore";
import { createProjectSessionAuthority } from "./projectSessionAuthority";
import { createRunOwnedGenerationGateAuthority } from "./runOwnedGenerationGateAuthority";
import type { GenerationProvider } from "./generationRuntimeAdapter";
import { createProductionGenerationOperationStore } from "../productionRun/productionGenerationOperationStore";
import { createProductionRunRepository } from "../productionRun/productionRunRepository";
import { projectPendingSpendConfirm } from "../productionRun/productionPendingSpend";
import { prepareProductionGenerationAuthorization } from "../productionRun/prepareProductionGenerationAuthorization";
import { withFixedCatalog } from "./generationFixedCatalog.testkit";

const roots: string[] = [];
const connection: McpConnectionContext = Object.freeze({
  authenticatedClient: "codex",
  principal: "mcp:codex",
  sessionId: "mcp-session:test",
  connectionNonce: "nonce-test",
});
const projectIdentity = Object.freeze({
  projectId: "project-1",
  immutableProjectUuid: "project-uuid",
  projectGeneration: 1,
  canonicalRootDigest: "root",
});
const registry = createModuleRegistry([{
  moduleId: "generation.single-shot",
  version: "1.0.0",
  inputKinds: ["text"],
  outputKinds: ["image"],
  modes: ["text-to-image"],
  parameterSchema: { aspectRatio: { type: "enum", enum: ["1:1", "16:9"] } },
  assetInputSchema: { references: { kind: "image", max: 4 } },
  providers: [{
    providerId: "fixture-provider",
    models: [{ modelId: "fixture-model", modes: ["text-to-image"], parameterSchema: {}, capabilities: { submitIdempotency: true, query: true, reconcile: true, cancel: true } }],
  }],
}]);

function authority(root: string) {
  return createApprovalReceiptAuthority({
    filePath: path.join(root, "receipts.json"),
    macKey: "receipt-key",
    storeMacKey: "receipt-store-key",
    keyId: "receipt-v1",
    now: () => "2026-08-23T00:00:00.000Z",
    randomId: (() => { let n = 0; return () => `receipt-${++n}`; })(),
  });
}

function leaseAuthority(root: string) {
  return createProjectLeaseAuthority({
    macKey: "lease-key",
    keyId: "lease-v1",
    store: createProjectLeaseStore({ filePath: path.join(root, "leases.json"), macKey: "lease-store-key", keyId: "lease-store-v1", now: () => "2026-08-23T00:00:00.000Z" }),
    verifyProjectIdentity: async (projectId) => {
      if (projectId !== projectIdentity.projectId) throw new Error("project identity unavailable");
      return projectIdentity;
    },
    now: () => "2026-08-23T00:00:00.000Z",
    randomId: (() => { let n = 0; return () => `lease-${++n}`; })(),
  });
}

function candidate() {
  return {
    candidateId: "candidate-1",
    revision: 1,
    moduleId: "generation.single-shot",
    providerId: "fixture-provider",
    modelId: "fixture-model",
    mode: "text-to-image",
    prompt: "A paper boat on a lake",
    parameters: { aspectRatio: "16:9" },
    references: [],
  };
}

afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});


type ConfirmationSurface = "client" | "nomi";

/** 用户存没存默认、宿主推荐的是谁；供应商是夹具，一次都不会真发。 */
function defaultsFor(pick: "recommendation" | "starter" | "saved" | "named") {
  const row = { moduleId: "generation.single-shot", providerId: "fixture-provider", modelId: "fixture-model", mode: "text-to-image" };
  // 假目录里的模式名和产品的枚举不是一套，整体按依赖的类型收下。
  return Object.assign(() => (pick === "saved" ? row : undefined), {
    recommendationForTaskKind: () => ({ ...row, ...(pick === "starter" ? { starterResolution: "480p" } : {}) }),
  }) as unknown as Parameters<typeof withFixedCatalog>[0]["defaultModelForTaskKind"];
}

/**
 * One real semantic MCP gate journey: real protocol, real dispatcher, real Run-owned gate authority,
 * real receipts and a real durable Run repository. Only the provider start and the human click are stubs.
 * `whileCardOpen` runs after the challenge was sealed and the receipt minted, before the decide step —
 * the window in which a real confirmation card sits on screen.
 */
async function semanticGateJourney(options: { direct?: boolean; trusted?: boolean; notSent?: boolean; brake?: "paused" | "out-of-plan" | "retry-limit" | "read-error" | "canvas-run-read-error"; surface?: ConfirmationSurface; unnamed?: "recommendation" | "starter" | "saved" | "named"; whileCardOpen?: (state: { bumpProjectRevision: () => void; cancelOperation: () => Promise<unknown> }) => unknown } = {}) {
  const surface = options.surface ?? "client";
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "nomi-semantic-confirmation-"));
  roots.push(root);
  const receipts = authority(root);
  const leases = leaseAuthority(root);
  const selection = leases.issueSelectionHandle({ ...projectIdentity, manifestDigest: "manifest", scopeSet: ["context:read", "generation:create", "generation:plan", "generation:preview", "generation:gate", "generation:read"] }, connection);
  const lease = (await leases.issueLease(selection.token, connection)).token;
  // The project document revision is live state: every project save (canvas landing, another shot's
  // result, the user nudging a node) moves it. The sealed envelope copies it once, at gate_request.
  let projectRevision = 1;
  const bumpProjectRevision = () => { projectRevision += 1; };
  // The semantic gate is run-owned: use the durable ProductionRun operation
  // store and the same request/authorize authority as appIntegration.  The
  // previous fixture only supplied generationPlanning, so gate_decide was
  // correctly rejected by production code and the start mock never ran.
  const repository = createProductionRunRepository({
    projectDirResolver: (projectId) => projectId === projectIdentity.projectId ? root : null,
    now: () => "2026-08-23T00:00:00.000Z",
  });
  const owner = {
    createGenerationDraft: repository.createGenerationDraft,
    readFull: (projectId: string, operationId: string) => {
      const run = repository.read(projectId, operationId);
      if (!run) throw new Error(`Run not found: ${operationId}`);
      return run;
    },
    command: (projectId: string, operationId: string, command: Parameters<typeof repository.execute>[2]) => repository.execute(projectId, operationId, command),
  };
  const operations = createProductionGenerationOperationStore(owner as never);
  let createdOperationId = "";
  const createOperation = operations.create.bind(operations);
  operations.create = (input) => {
    createdOperationId = input.operationId;
    return createOperation(input);
  };
  const start = vi.fn(async (operation: { operationId: string; authorization?: { status: string } }) => ({ operationId: operation.operationId, authorizationStatus: operation.authorization?.status, nextAction: "provider_not_configured" }));
  const provider: GenerationProvider = {
    providerId: "fixture-provider",
    capabilities: { submitIdempotency: true, query: true, reconcile: true, cancel: true, materialize: true },
    buildRequest: (input) => structuredClone(input),
    submit: vi.fn(async () => ({ providerTaskId: "fixture-task-1" })),
  };
  const planning = createGenerationPlanningHandler(withFixedCatalog({
    registry,
    operations,
    start,
    ...(options.unnamed ? { defaultModelForTaskKind: defaultsFor(options.unnamed) } : {}),
    now: () => "2026-08-23T00:00:00.000Z",
    resolveModelPricing: () => ({ cost: 0, enabled: true, specCosts: [] }),
    prepareAuthorization: ({ lease: projectLease, operation, contract, multiShot }) => prepareProductionGenerationAuthorization({
      lease: projectLease,
      projectRevision,
      operation,
      contract,
      // 授权站在真实 Run 上（`run` 必填）：不传曾经让这台 harness 恒停在 attempt=1。
      run: repository.read(operation.projectId, operation.operationId)!,
      ...(multiShot ? { multiShot } : {}),
      providers: [provider],
      resolveShotPrice: () => ({ known: true, amount: 0 }),
      now: "2026-08-23T00:00:00.000Z",
    }),
  }));
  const generationAuthority = createRunOwnedGenerationGateAuthority({
    owner: owner as never,
    operations,
    planning: issueGenerationPlanningForTest(planning),
    receipts,
    now: () => "2026-08-23T00:00:00.000Z",
  });
  const runTask = vi.fn(async () => ({ status: "succeeded" }));
  const handOverToCanvas = {
    handOver: vi.fn(async (_input: { by: string; stillDecided: () => boolean }) => undefined),
    outcome: vi.fn((_projectId: string, _runId: string, shotIds: readonly string[]) => options.notSent
      ? { accepted: [], pending: [], failed: [...shotIds] } : { accepted: [], pending: [...shotIds], failed: [] }),
  };
  const markPolicyDecisionFailed = vi.fn(async ({ params }: { params: Record<string, unknown> }) => {
    const id = String(params.operationId ?? createdOperationId);
    const current = owner.readFull(projectIdentity.projectId, id);
    await owner.command(projectIdentity.projectId, id, {
      commandId: `generation.policy_decision_failed:${id}:${current.revision}`,
      expectedRevision: current.revision,
      type: "generation.policy_decision_failed",
      payload: {},
      issuedAt: "2026-08-23T00:00:00.000Z",
    });
  });
  const context = {
    runTask,
    makeGateway: vi.fn(() => { throw new Error("semantic confirmation must not create a gateway"); }),
    productionRuns: { createDraft: vi.fn(), readProjection: (projectId: string, runId: string) => ({
      projectId, runId, status: "completed", budget: { currency: "CNY", actual: 0 },
      artifacts: [{ kind: "image", preview: { url: "https://example.org/shot.jpg" } }],
    }), readEvents: vi.fn(), readArtifactProjection: vi.fn(), readFull: (projectId: string, id: string) => {
      if (options.brake === "canvas-run-read-error" && id === "canvas-run-err") {
        throw new Error("simulated canvas run read EIO");
      }
      const run = owner.readFull(projectId, id);
      if (!options.brake) return run;
      if (options.brake === "read-error") throw new Error("simulated run read EIO");
      if (options.brake === "canvas-run-read-error") {
        const presentations = run.generationPlan?.presentations ?? [];
        const latest = presentations.at(-1);
        return latest && run.generationPlan
          ? {
              ...run,
              generationPlan: {
                ...run.generationPlan,
                presentations: [
                  ...presentations.slice(0, -1),
                  {
                    ...latest,
                    handOvers: [{ shotId: "candidate-1", by: "policy" as const, at: "2026-08-23T00:00:00.000Z", canvasRunId: "canvas-run-err" }],
                  },
                ],
              },
            }
          : run;
      }
      if (options.brake === "paused") return { ...run, status: "paused" };
      const shots = [{ shotId: "first" }, { shotId: "added", included: options.brake === "out-of-plan" }];
      const jobs = [1, 2, 3].slice(0, options.brake === "retry-limit" ? 3 : 1).map(attempt => ({
        jobId: String(attempt), stageId: "generate", status: "needs_attention", attempt,
        providerTaskId: String(attempt), metadata: { shotId: "first" },
      }));
      return { ...run, generationPlan: { shots }, jobs };
    }, command: vi.fn() },
    origin: { host: "codex" as const },
    approvalPolicy: () => ({ mode: options.direct ? "direct" : "request" }),
    trustedHosts: () => options.trusted === false ? [] : ["codex"],
    generationPlanning: issueGenerationPlanningForTest(planning),
    requestGenerationGate: generationAuthority.requestGenerationGate,
    authorizeGeneration: generationAuthority.authorizeGeneration,
    handOverToCanvas,
    markPolicyDecisionFailed,
    draftLanding: async (projectId: string, id: string) => ({
      state: "placed" as const,
      nodes: [{ shotId: "candidate-1", nodeId: `node-${id}` }],
      shotCount: 1,
    }),
    projectSession: {
      authority: createProjectSessionAuthority({
        leaseAuthority: leases,
        resolveProjectSelection: async () => ({ ...projectIdentity, manifestDigest: "manifest" }),
      }),
      connection,
    },
    approvalReceiptAuthority: receipts,
    projectRevisionResolver: () => projectRevision,
  };

  // The human click on either confirmation surface: the main process mints the receipt for the
  // exact challenge it was shown, then the card stays open for a moment before the decide lands.
  const cancelOperation = async () => operations.cancel(projectIdentity.projectId, createdOperationId, "2026-08-23T00:00:00.000Z");
  const humanConfirms = async (challenge: { handoff?: Record<string, unknown> }, origin: string) => {
    const token = typeof challenge.handoff?.challengeToken === "string" ? challenge.handoff.challengeToken : "";
    const gesture = receipts.createMainProcessGestureAttestation(token, { webContentsId: 1, frameId: 1, origin, decision: "accept" });
    const receipt = receipts.mintReceipt(token, gesture);
    await options.whileCardOpen?.({ bumpProjectRevision, cancelOperation });
    return { confirmed: true, receiptId: receipt.receipt.receiptId, receiptToken: receipt.token };
  };
  const protocolRef: { current?: ReturnType<typeof createMcpProtocol> } = {};
  const queue: Record<string, unknown>[] = [];
  const waiters: Array<(message: Record<string, unknown>) => void> = [];
  const elicited = vi.fn();
  const transport: McpTransport = {
    send: (frame) => {
      const message = frame as Record<string, unknown>;
      if (message.method === "elicitation/create") {
        elicited();
        setTimeout(() => protocolRef.current?.handleIncoming({ jsonrpc: "2.0", id: message.id, result: { action: "accept", content: { confirm: true, attestation: "signed-client-attestation" } } }), 0);
        return;
      }
      const waiter = waiters.shift();
      if (waiter) waiter(message); else queue.push(message);
    },
    invoke: vi.fn((method, params) => dispatch(method, params, context as never)),
    isAppOpen: () => surface === "nomi",
    getAuthenticatedClient: () => "codex",
    verifyClientGenerationConfirmation: vi.fn(async (challenge: { handoff?: Record<string, unknown> }, answer: unknown) => {
      // 交给主进程的是人的原话；客户端自带的 attestation 字段不往下传。
      expect(answer).toEqual({ action: "accept", confirm: true });
      return humanConfirms(challenge, "mcp://codex");
    }),
    confirmGenerationInNomi: vi.fn(async (challenge: { handoff?: Record<string, unknown> }) => humanConfirms(challenge, "app://nomi")),
  };
  const protocol = createMcpProtocol(transport);
  protocolRef.current = protocol;
  const next = () => {
    const value = queue.shift();
    if (value && value.method !== "elicitation/create") return Promise.resolve(value);
    return new Promise<Record<string, unknown>>((resolve) => waiters.push(resolve));
  };
  const call = async (id: number, method: string, params?: Record<string, unknown>) => {
    protocol.handleIncoming({ jsonrpc: "2.0", id, method, params });
    return next();
  };

  await call(1, "initialize", { protocolVersion: "2025-11-25", capabilities: surface === "client" ? { elicitation: {} } : {}, clientInfo: { name: "Codex", version: "1" } });
  const created = await call(2, "tools/call", { name: "nomi_operation_plan", arguments: { leaseHandle: lease, ...(!options.unnamed ? { candidate: candidate() }
    : { prompt: candidate().prompt, taskKind: "text_to_image", ...(options.unnamed === "named" ? { model: "fixture-model" } : {}) }) } });
  expect(created.result).toBeTruthy();
  const operationId = createdOperationId;
  expect(operationId).toMatch(/^op-/);
  await call(3, "tools/call", { name: "nomi_operation_preview", arguments: { leaseHandle: lease, operationId } });
  const gate = await call(4, "tools/call", { name: "nomi_operation_gate", arguments: { phase: "request", leaseHandle: lease, operationId } });
  return { gate, elicited, receipts, operationId, repository, start, provider, runTask, transport, handOverToCanvas, markPolicyDecisionFailed, projectRevision: () => projectRevision };
}

describe("semantic MCP one-confirmation journey (ACP S1 non-blocking)", () => {
  it.each(["client", "nomi"] as const)("hands off via direct-generation policy without opening %s elicitation or blocking", async (surface) => {
    const { gate, elicited, transport, handOverToCanvas, operationId } = await semanticGateJourney({ surface, direct: true });
    expect(handOverToCanvas.handOver).toHaveBeenCalledTimes(1);
    expect(handOverToCanvas.handOver).toHaveBeenCalledWith({
      projectId: projectIdentity.projectId,
      runId: operationId,
      shotIds: ["candidate-1"],
      by: "policy",
      stillDecided: expect.any(Function),
    });
    expect(handOverToCanvas.handOver.mock.calls[0][0].stillDecided()).toBe(true);
    expect(elicited).not.toHaveBeenCalled();
    expect(transport.confirmGenerationInNomi).not.toHaveBeenCalled();
    expect(transport.verifyClientGenerationConfirmation).not.toHaveBeenCalled();
    expect(gate.result).toMatchObject({
      structuredContent: {
        nomiOutcome: {
          operationId,
          nextAction: "observe",
          spendDecision: { decidedBy: "policy:full_auto" },
          canvasLanding: { state: "placed", shotCount: 1 },
        },
      },
    });
    expect(JSON.stringify(gate.result)).not.toMatch(/handoff|receiptToken|challengeToken/);
  });

  it.each(["recommendation", "starter"] as const)("goes back to the spend card when nobody chose the model (%s), even in the direct tier", async (unnamed) => {
    const { gate, handOverToCanvas, provider, operationId, repository } = await semanticGateJourney({ direct: true, unnamed });
    expect(handOverToCanvas.handOver).not.toHaveBeenCalled();
    expect(provider.submit).not.toHaveBeenCalled();
    expect(gate.result).toMatchObject({ structuredContent: { nomiOutcome: { operationId, nextAction: "await_user" } } });
    const persisted = repository.read(projectIdentity.projectId, operationId)!;
    expect(persisted.generationPlan?.candidate?.modelAuto).toBe(true);
    expect(projectPendingSpendConfirm(persisted)).toBeDefined();
  });

  it.each(["saved", "named"] as const)("still hands off directly when the user chose the model (%s)", async (unnamed) => {
    const { handOverToCanvas } = await semanticGateJourney({ direct: true, unnamed });
    expect(handOverToCanvas.handOver).toHaveBeenCalledTimes(1);
  });

  it("does not claim generation started when the hand-over ended with a shot that was never sent", async () => {
    const { gate, handOverToCanvas, operationId } = await semanticGateJourney({ direct: true, notSent: true });
    expect(handOverToCanvas.handOver).toHaveBeenCalledTimes(1);
    expect(gate.result).toMatchObject({ structuredContent: { nomiOutcome: { operationId, nextAction: "await_user" } } });
    expect(JSON.stringify(gate.result)).not.toMatch(/spendDecision|handedToCanvas/);
  });

  it.each([{ direct: false }, { direct: true, trusted: false }, ...(["paused", "out-of-plan", "retry-limit", "read-error"] as const).map(brake => ({ direct: true, brake }))])
    ("returns immediately to the single spend card without elicitation when delegation is unavailable %j", async (options) => {
      const { gate, elicited, transport, handOverToCanvas, operationId, repository } = await semanticGateJourney(options);
      expect(elicited).not.toHaveBeenCalled();
      expect(transport.confirmGenerationInNomi).not.toHaveBeenCalled();
      expect(handOverToCanvas.handOver).not.toHaveBeenCalled();
      expect(gate.result).toMatchObject({
        structuredContent: {
          nomiOutcome: { operationId, nextAction: "await_user", canvasLanding: { state: "placed", shotCount: 1 } },
        },
      });
      const persisted = repository.read(projectIdentity.projectId, operationId);
      const latestPresentation = persisted?.generationPlan?.presentations?.at(-1);
      expect(latestPresentation).toBeDefined();
      expect(latestPresentation?.closed).toBeUndefined();
      expect(latestPresentation?.shotIds).toEqual(["candidate-1"]);
      expect(projectPendingSpendConfirm(persisted!)).toBeDefined();
    });

  it("fails closed to the spend card when reading a handed-over canvasRunId fails during direct policy evaluation", async () => {
    const { gate, handOverToCanvas, markPolicyDecisionFailed, operationId, repository } = await semanticGateJourney({
      direct: true,
      brake: "canvas-run-read-error",
    });
    expect(handOverToCanvas.handOver).not.toHaveBeenCalled();
    expect(markPolicyDecisionFailed).toHaveBeenCalledTimes(1);
    expect(gate.result).toMatchObject({
      structuredContent: {
        nomiOutcome: { operationId, nextAction: "await_user", canvasLanding: { state: "placed", shotCount: 1 } },
      },
    });
    const persisted = repository.read(projectIdentity.projectId, operationId)!;
    expect(persisted.generationPlan?.presentations?.at(-1)?.policyDecisionState).toBe("failed");
    expect(projectPendingSpendConfirm(persisted)).toBeDefined();
  });

  it("opens the spend card immediately with zero provider spend and ignores subsequent project revision bumps", async () => {
    const { gate, operationId, repository, start, provider, runTask, transport } = await semanticGateJourney();
    expect(gate.result).toBeTruthy();
    expect((gate.result as { isError?: boolean }).isError).not.toBe(true);
    expect(start).not.toHaveBeenCalled();
    expect(provider.submit).not.toHaveBeenCalled();
    expect(runTask).not.toHaveBeenCalled();
    expect(transport.verifyClientGenerationConfirmation).not.toHaveBeenCalled();
    const persisted = repository.read(projectIdentity.projectId, operationId);
    expect(persisted?.generationPlan).toMatchObject({ state: "draft" });
    expect(persisted?.budget).toMatchObject({ authorized: 0, reserved: 0, actual: 0, unsettled: 0 });
  });
});