import { issueGenerationPlanningForTest } from "./generationPlanningIssue";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { createApprovalReceiptAuthority } from "./approvalReceipt";
import { createModuleRegistry } from "./moduleRegistry";
import { createGenerationRuntimeAdapter, type GenerationProvider } from "./generationRuntimeAdapter";
import type { PlanAssetReference } from "./executionContract";
import {
  createGenerationPlanningHandler,
  type GenerationOperation,
  type GenerationOperationStore,
} from "./mcpGenerationTools";
import { PROJECT_LEASE_ALGORITHM, PROJECT_LEASE_AUDIENCE, PROJECT_LEASE_VERSION, type ProjectLeaseV2 } from "./projectLease";
import { createRunOwnedGenerationGateAuthority } from "./runOwnedGenerationGateAuthority";
import { createProductionGenerationOperationStore } from "../productionRun/productionGenerationOperationStore";
import { createProductionGenerationSubmission } from "../productionRun/productionGenerationSubmission";
import { prepareProductionGenerationAuthorization } from "../productionRun/prepareProductionGenerationAuthorization";
import { createProductionRunRepository } from "../productionRun/productionRunRepository";
import { createMultiShotBatchScheduler } from "../productionRun/multiShotBatchScheduler";
import { currentAnchorCheckpointGate } from "../productionRun/anchorCheckpoint";
import { landingThatBinds } from "../productionRun/landFirstTestUtils";
import { withFixedCatalog } from "./generationFixedCatalog.testkit";

// 外部宿主封存拒绝（PR-0 ⑥）。harness 取自 mcpMultiShotAnchorReuse.e2e 同形：真实语义 create 入口 + 真实 Run 仓库 + 回环 HTTP 供应商（零额度）。
// the REAL durable scheduler (NOT test injection). The reused anchor is NOT a role:"anchor" shot (there is
// nothing to generate); it is an ALREADY-EXISTING project asset carried as a `character` reference on every
// video shot's candidate. The proof this file demands (the review's "framework supports it but there is no
// end-to-end evidence"):
//   ① seal → scheduler: total provider submissions = 视频镜数 (the reused anchor is 0 submits — no anchor job),
//   ② 每 Job ≤1 submit (idempotency keys unique), 无锚检查点 (not_required — no anchor-role shot to gate),
//   ③ 每镜子合同的 references 携带该已有资产 → 跨镜身份继承自复用锚 (asserted on shot.contract.references),
//   ④ 反向对照: 锚声明为「新生成」时 submits = 锚数 + 镜数 且停锚检查点 (existing form, one contrast assertion),
//   ⑤ 授权面: 外来/不存在的 assetId 当场拒 (对抗矩阵 #3) — 单镜与多镜同守 (P2 通用性).
// Zero quota: a real loopback HTTP vendor.

const NOW_BASE = Date.parse("2026-08-25T00:00:00.000Z");
const roots: string[] = [];
let clock = NOW_BASE;
const now = () => new Date(clock).toISOString();

const registry = createModuleRegistry([{
  moduleId: "generation.single-shot",
  version: "1.0.0",
  inputKinds: ["text", "image"],
  outputKinds: ["image", "video"],
  modes: ["text-to-image", "image-to-video"],
  parameterSchema: {},
  assetInputSchema: { references: { kind: "image", max: 4 } },
  providers: [{
    providerId: "apimart",
    models: [
      { modelId: "image-model", modes: ["text-to-image"], parameterSchema: {}, capabilities: { submitIdempotency: true, query: true, reconcile: true, cancel: true, materialize: true } },
      { modelId: "video-model", modes: ["image-to-video"], parameterSchema: {}, capabilities: { submitIdempotency: true, query: true, reconcile: true, cancel: true, materialize: true } },
    ],
  }],
}]);

const lease: ProjectLeaseV2 = {
  version: PROJECT_LEASE_VERSION,
  keyId: "key-1",
  algorithm: PROJECT_LEASE_ALGORITHM,
  issuer: "nomi-main",
  nonce: "nonce-1",
  scopeHash: "scope-hash-1",
  mac: "mac-1",
  projectId: "project-1",
  immutableProjectUuid: "project-uuid-1",
  projectGeneration: 1,
  canonicalRootDigest: "root-1",
  manifestDigest: "manifest-1",
  issuedAt: "2026-08-25T00:00:00.000Z",
  expiresAt: "2026-08-25T01:00:00.000Z",
  audience: PROJECT_LEASE_AUDIENCE,
  leasePrincipal: "mcp:codex",
  sessionId: "session-1",
  connectionNonce: "connection-1",
  revocationEpoch: 0,
  scopeSet: ["generation:create", "generation:plan", "generation:preview", "generation:gate", "generation:submit", "generation:read"],
};

// The reused anchor: a定妆照 asset that ALREADY exists in this project (produced by a此前 batch). In the app
// this comes from the project asset store; here we model it as a known {assetId, contentHash, version} that
// the injected ownership guard recognizes. `role:"character"` = the face to inherit across every shot.
const REUSED_ANCHOR_ASSET: PlanAssetReference = { assetId: "asset-anchor-yu", contentHash: "hash-anchor-yu", version: 3, kind: "image", role: "character" };

/** The project's known assets (what "已有且属于本项目" means for the guard). Only this asset is resolvable. */
const PROJECT_ASSETS = new Map<string, PlanAssetReference>([[`${REUSED_ANCHOR_ASSET.assetId}:${REUSED_ANCHOR_ASSET.version}`, REUSED_ANCHOR_ASSET]]);

/** The REAL server-side guard shape the app wires: reject any reference not present in / not owned by the project. */
function assertReferencesResolvable(projectId: string, references: ReadonlyArray<PlanAssetReference>): void {
  if (projectId !== "project-1") throw new Error(`未知项目：${projectId}`);
  for (const reference of references) {
    const found = PROJECT_ASSETS.get(`${reference.assetId}:${reference.version}`);
    if (!found || found.contentHash !== reference.contentHash) {
      throw new Error(`该参考素材在本项目中不存在或不属于本项目：${reference.assetId}`);
    }
  }
}

/** A real loopback HTTP vendor (zero quota): accepts a task, reports succeeded, returns a decodable data URL. */
async function startLoopbackVendor() {
  const hits: Array<{ url: string; method: string }> = [];
  const pngDataUrl = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
  const server = http.createServer((req, res) => {
    hits.push({ url: req.url ?? "", method: req.method ?? "" });
    req.on("data", () => { /* drain */ }); req.on("end", () => {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ created: 1, data: [{ task_id: `task-${hits.length}`, status: "succeeded", url: pngDataUrl, images: [{ url: pngDataUrl }] }] }));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const { port } = server.address() as { port: number };
  return { origin: `http://127.0.0.1:${port}`, hits, close: () => new Promise<void>((r) => server.close(() => r())) };
}

function loopbackProvider(origin: string, submits: string[]): GenerationProvider {
  return {
    providerId: "apimart",
    capabilities: { submitIdempotency: true, query: true, reconcile: true, cancel: true, materialize: true },
    buildRequest: (input) => input,
    submit: async (_request, idempotencyKey) => {
      submits.push(idempotencyKey);
      const res = await fetch(`${origin}/v1/generations`, { method: "POST", body: JSON.stringify({ idempotencyKey }) });
      const json = await res.json() as { data: Array<{ task_id: string }> };
      return { providerTaskId: json.data[0].task_id, raw: json };
    },
    query: async (providerTaskId) => ({ status: "succeeded", raw: { id: providerTaskId, status: "succeeded" } }),
    materialize: async ({ providerTaskId }) => ({ outputs: [{ kind: "video", url: `nomi-local://asset/project-1/${providerTaskId}.png` }] }),
  };
}

/** A video shot whose candidate references the REUSED anchor asset (跨镜身份继承自复用锚). */
function reuseShotCandidate(id: string, prompt: string, references: PlanAssetReference[] = [REUSED_ANCHOR_ASSET]) {
  return { candidateId: `cand-${id}`, revision: 1, moduleId: "generation.single-shot", providerId: "apimart", modelId: "video-model", mode: "image-to-video", prompt, parameters: {}, references };
}

/** A shot for the "新生成锚" contrast form (anchor = a real role:"anchor" image shot that DOES generate). */
function freshShotCandidate(id: string, prompt: string, role: "anchor" | "shot") {
  const modelId = role === "anchor" ? "image-model" : "video-model";
  const mode = role === "anchor" ? "text-to-image" : "image-to-video";
  return { candidateId: `cand-${id}`, revision: 1, moduleId: "generation.single-shot", providerId: "apimart", modelId, mode, prompt, parameters: {}, references: [] };
}

function harness(vendorOrigin: string, submits: string[]) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "nomi-anchor-reuse-e2e-"));
  roots.push(root);
  const repository = createProductionRunRepository({ projectDirResolver: (p) => (p === "project-1" ? root : null), now });
  const owner = {
    createGenerationDraft: repository.createGenerationDraft,
    readFull: (projectId: string, operationId: string) => {
      const run = repository.read(projectId, operationId);
      if (!run) throw new Error(`Run not found: ${operationId}`);
      return run;
    },
    command: async (projectId: string, operationId: string, command: Parameters<typeof repository.execute>[2]) => repository.execute(projectId, operationId, command),
  };
  const operations = createProductionGenerationOperationStore(owner as never) as GenerationOperationStore;
  const provider = loopbackProvider(vendorOrigin, submits);
  createGenerationRuntimeAdapter({ providers: [provider] }); // sanity: the real adapter accepts this provider
  const submission = createProductionGenerationSubmission({
    repository, beforeDispatch: () => undefined, projectRoot: root, immutableProjectUuid: "project-uuid-1", projectGeneration: 1,
    intentMacKey: "test-intent-key", providers: [provider],
    materializeOutput: async ({ providerTaskId }) => ({ artifactId: `artifact-${providerTaskId}`, kind: "video", contentHash: `hash-${providerTaskId}`, projectRelativePath: `.nomi/out/${providerTaskId}.png` }),
    now,
  });
  const buildScheduler = () => createMultiShotBatchScheduler({ repository, landShots: landingThatBinds(repository), submission, projectId: "project-1", runId: "op-reuse", now });
  const handler = createGenerationPlanningHandler(withFixedCatalog({
    registry,
    operations,
    resolveModelPricing: () => ({ cost: 6, enabled: true, specCosts: [] }),
    // The ownership guard under test — wired exactly the way the app would inject it.
    assertReferencesResolvable,
    now,
    prepareAuthorization: ({ lease: projectLease, operation, contract, multiShot }) => prepareProductionGenerationAuthorization({
      lease: projectLease,
      projectRevision: 0,
      operation,
      contract,
      // 授权站在真实 Run 上（`run` 必填）：不传曾经让这台 harness 恒停在 attempt=1，
      // 第二批次那条真实路径于是一条测试都没走过。
      run: repository.read(operation.projectId, operation.operationId)!,
      ...(multiShot ? { multiShot } : {}),
      providers: [provider],
      resolveShotPrice: () => ({ known: true, amount: 6 }),
      now: now(),
    }),
    start: async (operation: GenerationOperation) => {
      const run = repository.read("project-1", operation.operationId)!;
      if (run.generationPlan?.state === "sealed") {
        repository.execute("project-1", operation.operationId, { commandId: `submit:${operation.operationId}`, expectedRevision: run.revision, type: "generation.submit", payload: {}, issuedAt: now() });
      }
      await buildScheduler().runToQuiescence();
      return { operationId: operation.operationId, nextAction: "observe" };
    },
  }));
  let receiptSequence = 0;
  const receipts = createApprovalReceiptAuthority({
    filePath: path.join(root, "approval-receipts.json"),
    macKey: "test-receipt-key",
    storeMacKey: "test-receipt-store-key",
    keyId: "test-receipt-v1",
    now,
    randomId: () => `receipt-sequence-${++receiptSequence}`,
  });
  const generationAuthority = createRunOwnedGenerationGateAuthority({ owner: owner as never, operations, planning: issueGenerationPlanningForTest(handler), receipts, now });
  return { root, repository, handler, buildScheduler, generationAuthority, receipts };
}

async function approveGenerationGate(
  generationAuthority: ReturnType<typeof createRunOwnedGenerationGateAuthority>,
  receipts: ReturnType<typeof createApprovalReceiptAuthority>,
  operationId: string,
  challengeToken: string,
) {
  const gesture = receipts.createMainProcessGestureAttestation(challengeToken, {
    webContentsId: 1,
    frameId: 0,
    origin: "app://nomi",
    decision: "accept",
  });
  const minted = receipts.mintReceipt(challengeToken, gesture);
  const decided = await generationAuthority.authorizeGeneration({ params: { operationId }, lease, receipt: minted.receipt });
  receipts.consumeReceipt(minted.token);
  return decided;
}

afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); clock = NOW_BASE; });

describe("PR-0 验收 #15：外部宿主（gate_request）起草「锚 + 引用它的视频」", () => {
  const draft = (anchorIds: string[] | undefined) => ({ operationId: "op-reuse", shots: [
    { shotId: "anchor-1", role: "anchor", storyboard: { kind: "character" }, candidate: freshShotCandidate("anchor-1", "阿雨 定妆照", "anchor") },
    { shotId: "shot-1", role: "shot", ...(anchorIds ? { storyboard: { anchorIds } } : {}), candidate: freshShotCandidate("shot-1", "雨夜推门", "shot") },
  ] });

  async function sealAttempt(anchorIds: string[] | undefined) {
    const vendor = await startLoopbackVendor();
    const submits: string[] = [];
    const world = harness(vendor.origin, submits);
    try {
      const created = await world.handler({ capability: "create", lease, params: draft(anchorIds) }) as { operation: { operationId: string } };
      const operationId = created.operation.operationId;
      await world.handler({ capability: "preview", lease, params: { operationId } });
      let gate: { ok: true } | { ok: false; error: unknown };
      try {
        await world.generationAuthority.requestGenerationGate({ lease, params: { operationId } });
        gate = { ok: true };
      } catch (error) {
        gate = { ok: false, error };
      }
      return { gate, submits, vendorHits: vendor.hits.length, run: world.repository.read("project-1", operationId) };
    } finally { await vendor.close(); }
  }

  it("引用了锚的视频：封存当场拒（needs_canvas），锚一次都没花钱、供应商 0 次请求、Run 没进可批准态", async () => {
    const result = await sealAttempt(["anchor-1"]);
    expect(result.gate.ok).toBe(false);
    expect(JSON.stringify((result.gate as { error: unknown }).error)).toContain("needs_canvas");
    expect(result.submits).toEqual([]);
    expect(result.vendorHits).toBe(0);
    expect(result.run?.generationPlan?.state).not.toBe("sealed");
  });

  it("反例：没有引用锚的计划（锚 + 不引用它的视频）照旧能封存，不被误拦", async () => {
    const result = await sealAttempt(undefined);
    expect(result.gate.ok).toBe(true);
  });

  it("反例：引用的 id 不是计划里的视觉锚（写错 / 指向普通镜头）按没引用算，不被误拦", async () => {
    const result = await sealAttempt(["ghost", "shot-1"]);
    expect(result.gate.ok).toBe(true);
  });
});

describe("PR-0 验收 #9（主进程一侧）：改稿的锚依赖 → 信封 → Run 计划", () => {
  async function drafted() {
    const vendor = await startLoopbackVendor();
    const world = harness(vendor.origin, []);
    const created = await world.handler({ capability: "create", lease, params: { operationId: "op-reuse", shots: [
      { shotId: "anchor-1", role: "anchor", storyboard: { kind: "character" }, candidate: freshShotCandidate("anchor-1", "阿雨 定妆照", "anchor") },
      { shotId: "anchor-2", role: "anchor", storyboard: { kind: "prop" }, candidate: freshShotCandidate("anchor-2", "旧渔灯", "anchor") },
      { shotId: "shot-1", role: "shot", storyboard: { anchorIds: ["anchor-1"] }, candidate: freshShotCandidate("shot-1", "雨夜推门", "shot") },
    ] } }) as { operation: { operationId: string } };
    const operationId = created.operation.operationId;
    const shotOf = (id: string) => world.repository.read("project-1", operationId)!.generationPlan!.shots!.find((shot) => shot.shotId === id)!;
    const revise = (patch: Record<string, unknown>) => world.handler({ capability: "plan", lease, params: { operationId, shotId: "shot-1", patch } });
    return { world, vendor, shotOf, revise };
  }

  const anchorIdsOf = (shot: unknown) => (shot as { anchorIds?: string[] }).anchorIds;

  it("起草时锚种类 / 锚 id 进了计划信封；文本锚（无视觉种类）不带种类", async () => {
    const { vendor, shotOf } = await drafted();
    try {
      expect(shotOf("anchor-1")).toMatchObject({ role: "anchor", anchorKind: "character" });
      expect(shotOf("anchor-2")).toMatchObject({ role: "anchor", anchorKind: "prop" });
      expect(anchorIdsOf(shotOf("shot-1"))).toEqual(["anchor-1"]);
    } finally { await vendor.close(); }
  });

  it("改稿加 / 去锚 id：信封跟着变，候选 revision 照常 +1（落地据此重跟随）；只改提示词不碰锚 id；未知 id 与自己被丢掉", async () => {
    const { vendor, shotOf, revise } = await drafted();
    try {
      const before = shotOf("shot-1").candidate.revision;
      await revise({ storyboard: { anchorIds: ["anchor-1", "anchor-2", "ghost", "shot-1"] } });
      expect(anchorIdsOf(shotOf("shot-1"))).toEqual(["anchor-1", "anchor-2"]);
      expect(shotOf("shot-1").candidate.revision).toBeGreaterThan(before);
      await revise({ prompt: "只改提示词" });
      expect(anchorIdsOf(shotOf("shot-1"))).toEqual(["anchor-1", "anchor-2"]);
      await revise({ storyboard: { anchorIds: ["anchor-2"] } });
      expect(anchorIdsOf(shotOf("shot-1"))).toEqual(["anchor-2"]);
      await revise({ storyboard: { anchorIds: [] } });
      expect(anchorIdsOf(shotOf("shot-1"))).toBeUndefined();
    } finally { await vendor.close(); }
  });
});
