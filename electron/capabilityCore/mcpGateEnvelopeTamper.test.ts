// 外部 MCP 付费门放宽「比信封封好时的版本」之后的反向保护（V-1049 独立验收写的 12 条）：卡开着时撤回计划 / 放弃授权 → 确认一律被拒、start 与供应商 submit 都是 0 次；改提示词 / 模型 / 参数 / 参考图 → 改不动（已封的草稿拒改稿），确认的正是封好的那一份。两个确认面各一遍。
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

/** What a test may touch while the confirmation card is open (the decide step has not landed yet). */
type CardOpenState = {
  bumpProjectRevision: () => void
  cancelOperation: () => Promise<unknown>
  // abandonWaitingAuthorization 在 store 类型上是可选的；这里要的是真 store，缺了就让改动抛错——
  // 改动没生效时确认会照常通过，断言当场变红，不会空转。
  operations: Required<ReturnType<typeof createProductionGenerationOperationStore>>
  owner: {
    readFull: (projectId: string, operationId: string) => NonNullable<ReturnType<ReturnType<typeof createProductionRunRepository>["read"]>>
    command: (projectId: string, operationId: string, command: Parameters<ReturnType<typeof createProductionRunRepository>["execute"]>[2]) => unknown
  }
  operationId: () => string
}

/**
 * One real semantic MCP gate journey: real protocol, real dispatcher, real Run-owned gate authority,
 * real receipts and a real durable Run repository. Only the provider start and the human click are stubs.
 * `whileCardOpen` runs after the challenge was sealed and the receipt minted, before the decide step —
 * the window in which a real confirmation card sits on screen.
 */
async function semanticGateJourney(options: { surface?: ConfirmationSurface; whileCardOpen?: (state: CardOpenState) => unknown } = {}) {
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
  const context = {
    runTask,
    makeGateway: vi.fn(() => { throw new Error("semantic confirmation must not create a gateway"); }),
    productionRuns: { createDraft: vi.fn(), readProjection: vi.fn(), readEvents: vi.fn(), readArtifactProjection: vi.fn(), readFull: vi.fn(), command: vi.fn() },
    origin: { host: "codex" as const },
    generationPlanning: issueGenerationPlanningForTest(planning),
    requestGenerationGate: generationAuthority.requestGenerationGate,
    authorizeGeneration: generationAuthority.authorizeGeneration,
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
    await options.whileCardOpen?.({ bumpProjectRevision, cancelOperation, operations: operations as CardOpenState["operations"], owner, operationId: () => createdOperationId });
    return { confirmed: true, receiptId: receipt.receipt.receiptId, receiptToken: receipt.token };
  };
  const protocolRef: { current?: ReturnType<typeof createMcpProtocol> } = {};
  const queue: Record<string, unknown>[] = [];
  const waiters: Array<(message: Record<string, unknown>) => void> = [];
  const transport: McpTransport = {
    send: (frame) => {
      const message = frame as Record<string, unknown>;
      if (message.method === "elicitation/create") {
        queue.push(message);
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
  const created = await call(2, "tools/call", { name: "nomi_operation_plan", arguments: { leaseHandle: lease, candidate: candidate() } });
  expect(created.result).toBeTruthy();
  const operationId = createdOperationId;
  expect(operationId).toMatch(/^op-/);
  await call(3, "tools/call", { name: "nomi_operation_preview", arguments: { leaseHandle: lease, operationId } });
  // Direct low-level gate envelope tamper test: request challenge -> tamper while card is open -> decide -> start.
  const challenge = await transport.invoke("nomi_request_generation_gate", { leaseHandle: lease, operationId }) as { handoff?: Record<string, unknown> };
  const verified = await humanConfirms(challenge, surface === "client" ? "mcp://codex" : "app://nomi");
  let gate: Record<string, unknown>;
  try {
    const decided = await transport.invoke("nomi_decide_generation_gate", {
      leaseHandle: lease,
      operationId,
      contractHash: challenge.handoff?.contractHash,
      receiptId: verified.receiptId,
      receiptToken: verified.receiptToken,
    }) as { leaseHandle?: string };
    await transport.invoke("nomi_start_generation", {
      leaseHandle: decided.leaseHandle ?? lease,
      operationId,
      receiptId: verified.receiptId,
      receiptToken: verified.receiptToken,
    });
    gate = { result: { isError: false } };
  } catch {
    gate = { result: { isError: true } };
  }
  return { gate, operationId, repository, start, provider, runTask, transport, projectRevision: () => projectRevision };
}


// 卡开着时还能改动信封的两条路：撤回这一次出价、放弃那份在等的授权。改了 → 确认一律被拒、供应商不被碰。
const mutations: Record<string, (st: CardOpenState) => unknown> = {
  "withdraw": (st) => st.owner.command(projectIdentity.projectId, st.operationId(), { commandId: "w1", expectedRevision: st.owner.readFull(projectIdentity.projectId, st.operationId()).revision, type: "generation.withdraw", payload: {}, issuedAt: "2026-08-23T00:00:00.000Z" }),
  "abandon": (st) => st.operations.abandonWaitingAuthorization(projectIdentity.projectId, st.operationId(), "2026-08-23T00:00:00.000Z"),
};
describe("卡开着时信封被撤：确认一律被拒、供应商不被碰", () => {
  for (const surface of ["client", "nomi"] as const) for (const [name, fn] of Object.entries(mutations)) {
    it(`${surface}: ${name} -> refused, provider untouched`, async () => {
      const { gate, start, provider, runTask } = await semanticGateJourney({ surface, whileCardOpen: async (st) => { try { await fn(st) } catch { /* 改动本身被拒也算「卡上的东西变了」：断言看的是确认被拒、供应商没碰 */ } } });
      const result = gate.result as { isError?: boolean };
      expect(result.isError).toBe(true);
      expect(start).not.toHaveBeenCalled();
      expect(provider.submit).not.toHaveBeenCalled();
      expect(runTask).not.toHaveBeenCalled();
    });
  }
});

// 卡开着时改提示词 / 模型 / 参数 / 参考图：**改不动**。原来能改的那一条是付费卡上的「改参数」（`generation.revise`，
// 封着也能改、改完撤授权重封）；D2 第③步卡上没有参数了，它随旧卡删掉——剩下的改稿口（`generation.patch`）只收草稿，
// 封着的一律拒（new_draft_required）。所以确认的正是封好的那一份：start 恰好一次、读到的是原样的候选。
const contentPatches: Record<string, Record<string, unknown>> = {
  "patch prompt": { prompt: "A red car" },
  "patch model": { modelId: "other-model" },
  "patch parameters": { parameters: { aspectRatio: "1:1" } },
  "patch references": { references: [{ assetId: "x", kind: "image" }] },
};
describe("卡开着时改信封内容：已封的草稿拒改稿，确认的正是封好的那一份", () => {
  for (const surface of ["client", "nomi"] as const) for (const [name, patch] of Object.entries(contentPatches)) {
    it(`${surface}: ${name} -> the patch is refused, the sealed envelope is confirmed unchanged`, async () => {
      let refusal: unknown;
      const { gate, start, operationId, repository } = await semanticGateJourney({ surface, whileCardOpen: async (st) => {
        try { await st.operations.patch(projectIdentity.projectId, st.operationId(), patch, "2026-08-23T00:00:00.000Z"); } catch (error) { refusal = error; }
      } });
      expect(String((refusal as Error | undefined)?.message)).toContain("new_draft_required");
      expect((gate.result as { isError?: boolean }).isError).not.toBe(true);
      expect(start).toHaveBeenCalledTimes(1);
      expect(repository.read(projectIdentity.projectId, operationId)?.generationPlan?.candidate)
        .toMatchObject({ prompt: "A paper boat on a lake", modelId: "fixture-model", parameters: { aspectRatio: "16:9" }, references: [] });
    });
  }
});
