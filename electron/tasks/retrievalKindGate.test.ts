// V-1213 第 2 次复验阻断的收口：两台引擎取回的产物都经同一道落盘关口，关口按「任务期望的类型」核字节。
//
// 复现照验收线写（V1213.scope2-landing.test.ts 与 A 的残余反例）：
//   · 引擎 B：参考地址只在授权快照里（合同参数只有 duration）、地址没有扩展名；新建 provider（内存里没有这笔）
//     凭生产同形的上下文取产物 → 读取层认不出它是回显（上下文里没有那个地址、扩展名也判不了类型），交出 kind=video；
//     真回环服务器给 PNG 字节 → 以前落盘成功、回执标 video；现在落盘关口拒收，项目里没有新文件。
//   · 引擎 A：缓存已清、凭磁盘任务身份无状态重建（重建的请求里没有参考地址），合同位置给同一类无扩展名地址 →
//     以前落进项目；现在同一道关口拒收，取回失败带 retrieval-download 码（可找回）。
// 两条都是真下载、真暂存、真校验；零花费：本机回环、合成凭据、模拟受理。
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { BoundedProcessError, runBoundedProcess } from "../export/mediaProbe";

const projectRoot = fs.mkdtempSync(path.join(process.env.TEMP || os.tmpdir(), "nomi-retrieval-kind-gate-"));
const fixture = (name: string) => fs.readFileSync(path.join(__dirname, "../providerAdapter/__fixtures__/certification-media", name));
const PNG = fixture("valid.png");
const MP4 = fixture("valid.mp4");
const shot = fs.readFileSync(path.join(__dirname, "../../tests/ux/fixtures/real-shot-640x360.mp4"));
const requests: string[] = [];
const startsAtBinaryRequest: number[] = [];
let base = "";
let server: http.Server;

vi.mock("electron", () => ({
  app: { getPath: () => projectRoot, getAppPath: () => process.cwd() },
  safeStorage: { isEncryptionAvailable: () => false },
  webContents: { getAllWebContents: () => [] },
}));
vi.mock("../projects/repository", async (importOriginal) => ({
  ...await importOriginal<typeof import("../projects/repository")>(),
  projectDirById: () => projectRoot,
  resolveProjectRelativePath: (_projectId: string, relativePath: string) => path.join(projectRoot, relativePath),
}));
vi.mock("../export/mediaProbe", async (original) => {
  const actual = await original<typeof import("../export/mediaProbe")>();
  return { ...actual, runBoundedProcess: vi.fn(actual.runBoundedProcess) };
});
vi.mock("../review/reviewTrace", () => ({ scheduleTechnicalReview: vi.fn() }));
vi.mock("../assets/assetEvents", async (importOriginal) => ({ ...await importOriginal<typeof import("../assets/assetEvents")>(), broadcastAssetLocalizationStarted: vi.fn(async () => {}), broadcastAssetsUpdated: vi.fn() }));
vi.mock("../runtime", async () => {
  const actual = await vi.importActual<typeof import("../runtime")>("../runtime");
  return {
    ...actual,
    findExecutableModel: () => ({
      vendor: { key: "relay", name: "relay", enabled: true, baseUrlHint: `${base}/v1`, authType: "bearer", authHeader: "Authorization" },
      model: { modelKey: "doubao-seedance-2-0-fast-260128", vendorKey: "relay", kind: "video" },
      apiKey: "synthetic-key",
    }),
    findTaskMapping: () => relayMapping(),
  };
});

const { setupCanvasShots } = await import("../capabilityCore/canvasShotTestUtils");
const { lazyCanvasTransport } = await import("../capabilityCore/canvasTransportProvider");
const { checkpointPaidResponse } = await import("../productionRun/paidSubmissionReceipt");
const { canvasRunIdFor } = await import("../productionRun/canvasShotRunIndex");
const { jobAwaitsRetrieval } = await import("../shared/productionShotPhase");
const { OUTPUT_RETRIEVAL_FAILED } = await import("../productionRun/productionRunTypes");
const { generatedMediaValidationError } = await import("../assets/generatedMediaDecode");
const { broadcastAssetLocalizationStarted } = await import("../assets/assetEvents");
const { writeWorkspaceManifest } = await import("../workspace/workspaceManifest");
const { fetchTaskResult } = await import("./taskResultQuery");
const { taskCache } = await import("../runtime");
const { newapiTransportFor } = await import("../catalog/newapiTransport");
const { createCatalogGenerationProvider } = await import("../capabilityCore/apimartGenerationProvider");
const { createGenerationOutputMaterializer, GenerationOutputRetrievalError } = await import("../capabilityCore/generationOutputMaterializer");
const { APIMART_VIDEO_MODELS } = await import("../catalog/apimartVideos");
const { APIMART_STATUS_MAPPING, APIMART_VENDOR_SEED } = await import("../catalog/apimartVendor");
const { spendReferenceKey } = await import("../shared/contracts/pendingSpendConfirm");
const { matchNomiErrorCode } = await import("../shared/nomiErrorCodes");
type CatalogState = import("../catalog/types").CatalogState;

function relayMapping() {
  const generic = newapiTransportFor("video");
  return { vendorKey: "relay", taskKind: "image_to_video", name: "generic", enabled: true, create: generic.imageToVideo!.create, query: generic.query, statusMapping: generic.statusMapping, createdAt: "", updatedAt: "" };
}

/** 项目里落下的媒体文件（不含 sidecar）。 */
const landed = () => fs.existsSync(path.join(projectRoot, "assets"))
  ? fs.readdirSync(path.join(projectRoot, "assets"), { recursive: true }).map(String).filter((name) => /\.\w+$/.test(name) && !name.endsWith(".meta"))
  : [];

beforeAll(async () => {
  server = http.createServer((req, res) => {
    requests.push(`${req.method} ${req.url}`);
    const relayTask = /^\/v1\/video\/generations\/(task_\w+)/.exec(req.url || "")?.[1];
    if (relayTask) {
      const resultUrl = relayTask === "task_magic" ? `${base}/files/magic.mp4`
        : relayTask === "task_chunked" ? `${base}/files/chunked.mp4`
        : relayTask === "task_video" ? `${base}/files/out.mp4` : `${base}/files/signed-reference`;
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ code: "success", message: "", data: { task_id: relayTask, status: "SUCCESS", progress: "100%", result_url: resultUrl } }));
      return;
    }
    if (req.url === "/files/signed-reference") {
      res.writeHead(200, { "Content-Type": "application/octet-stream", "Content-Length": String(PNG.length) });
      res.end(PNG);
      return;
    }
    if (req.url === "/files/chunked.mp4") {
      const first = requests.filter((line) => line === "GET /files/chunked.mp4").length === 1;
      res.writeHead(200, { "Content-Type": "video/mp4", "Transfer-Encoding": "chunked" });
      res.write(first ? shot.subarray(0, 67_203) : shot);
      res.end();
      return;
    }
    if (req.url === "/files/magic.mp4") {
      const bytes = Buffer.from(shot);
      if (requests.filter(line => line === "GET /files/magic.mp4").length === 1) bytes.fill(0, 4, 8);
      res.writeHead(200, { "Content-Type": "video/mp4" });
      res.end(bytes);
      return;
    }
    if (req.url === "/files/out.mp4" || req.url === "/v1/files/out.mp4") {
      if (req.url === "/v1/files/out.mp4") startsAtBinaryRequest.push(vi.mocked(broadcastAssetLocalizationStarted).mock.calls.length);
      res.writeHead(200, { "Content-Type": "video/mp4", "Content-Length": String(MP4.length) });
      res.end(MP4);
      return;
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
beforeEach(() => {
  requests.length = 0;
  startsAtBinaryRequest.length = 0;
  fs.rmSync(path.join(projectRoot, "assets"), { recursive: true, force: true });
  writeWorkspaceManifest(projectRoot, { id: "project-1", name: "project", version: 2, createdAt: 1, updatedAt: 1, savedAt: 1, revision: 0,
    immutableProjectUuid: "11111111-1111-4111-8111-111111111111", projectGeneration: 1, payload: {} });
});
afterAll(() => {
  server?.close();
  fs.rmSync(projectRoot, { recursive: true, force: true });
});

describe("#165 saved canvas Run", () => {
  it.each([
    ["task_chunked", "incomplete_video", "chunked"],
    ["task_magic", "unknown_bytes", "magic"],
    ["task_video", "timeout", "out"],
  ] as const)("keeps %s retrievable across restart without another submission (%s)", async (taskId, reason, file) => {
    const projectId = "project-1", vendor = "relay", nodeId = taskId, modelKey = "video-165";
    const kind = "image_to_video", runRecordId = `run-${taskId}`;
    const raw = { data: { task_id: taskId, status: "PENDING" } };
    const execute = vi.fn(async () => {
      checkpointPaidResponse({
        vendor: { key: vendor, name: vendor, baseUrlHint: `${base}/v1`, authType: "none", enabled: true, createdAt: "", updatedAt: "" },
        model: { vendorKey: vendor, modelKey, kind: "video", labelZh: "Video", enabled: true, createdAt: "", updatedAt: "" },
        mapping: { ...relayMapping(), id: "mapping-165", taskKind: kind, modelKey,
          ...(reason === "timeout" ? { result: { method: "GET", path: "/files/out.mp4",
            mediaResponse: { kind: "binary", contentType: "video/mp4" } } } as const : {}) },
        source: "profile", rawAcceptance: raw, taskId, remoteTaskId: taskId,
      });
      return { id: taskId, kind, status: "queued" as const, assets: [], raw };
    });
    const open = () => setupCanvasShots({ root: projectRoot, vendorKey: vendor, transport: { ...lazyCanvasTransport(), execute } });
    const { runs, gesture, senderId } = open();
    const poll = { projectId, runRecordId, senderId };
    const submit = { ...poll, gesture, nodeId, vendor, request: { kind, prompt: "pan", extras: { projectId, nodeId, modelKey } } };
    await expect(runs.submit(submit)).resolves.toMatchObject({ id: taskId, status: "queued" });
    taskCache.delete(taskId);
    vi.mocked(broadcastAssetLocalizationStarted).mockClear();
    if (reason === "timeout") vi.mocked(runBoundedProcess).mockRejectedValueOnce(new BoundedProcessError("timeout"));
    const diagnostic = generatedMediaValidationError(reason, "video").message;
    await expect(runs.poll(poll)).resolves.toMatchObject({ id: taskId, status: "failed", error: diagnostic });
    expect(landed().filter(name => name.endsWith(".mp4"))).toEqual([]);
    const restarted = open();
    const saved = () => restarted.repository.read(projectId, canvasRunIdFor(runRecordId))!;
    expect(saved().jobs[0]).toMatchObject({ providerTaskId: taskId, status: "needs_attention",
      errorCode: OUTPUT_RETRIEVAL_FAILED, errorMessage: diagnostic });
    expect(jobAwaitsRetrieval(saved().jobs[0])).toBe(true);
    await expect(restarted.runs.submit(submit)).resolves.toMatchObject({ id: taskId, error: diagnostic });
    expect(broadcastAssetLocalizationStarted).toHaveBeenCalledWith({ projectId, nodeId });
    taskCache.delete(taskId);
    await expect(restarted.runs.poll(poll)).resolves.toMatchObject({ id: taskId, status: "succeeded", assets: [{ type: "video" }] });
    expect(saved()).toMatchObject({ status: "completed", jobs: [{ status: "ready", providerTaskId: taskId }] });
    expect(execute).toHaveBeenCalledTimes(1);
    if (reason === "timeout") expect(startsAtBinaryRequest).toEqual([1, 2]);
    expect(requests.filter(line => line.endsWith(`/files/${file}.mp4`))).toHaveLength(2);
    expect(requests.every(line => line.startsWith("GET "))).toBe(true);
  });
});

describe("引擎 A：无状态重建后，无扩展名的回显参考图不进项目", () => {
  it.each([
    ["task_magic", "retrieval-download", "unknown_bytes"],
    ["task_video", "retrieval-timeout", "timeout"],
  ] as const)("review #165 — %s keeps its paid task ID and diagnostic and recovers via GET", async (taskId, code, reason) => {
    const job = { taskId, vendor: "relay", taskKind: "image_to_video", modelKey: "doubao-seedance-2-0-fast-260128", projectId: "project-1" } as const;
    taskCache.delete(taskId);
    if (reason === "timeout") vi.mocked(runBoundedProcess).mockRejectedValueOnce(new BoundedProcessError("timeout"));
    const failure = await fetchTaskResult(job).then(() => null, (error: Error) => error);
    expect(failure).toMatchObject({ reason });
    expect(matchNomiErrorCode(failure!.message)).toBe(code);
    expect(landed()).toEqual([]);
    expect((await fetchTaskResult(job)).result.assets).toMatchObject([{ type: "video" }]);
    expect(requests.filter(line => line.includes(taskId))).toHaveLength(2);
    expect(requests.every(line => line.startsWith("GET "))).toBe(true);
  });

  it("#165 no Content-Length: a clean HTTP end with half a video leaves the same task retrievable without a POST", async () => {
    const job = { taskId: "task_chunked", vendor: "relay", taskKind: "image_to_video", modelKey: "doubao-seedance-2-0-fast-260128", projectId: "project-1" } as const;
    taskCache.delete(job.taskId);
    await expect(fetchTaskResult(job)).rejects.toThrow(/NOMI_ERR::retrieval-download::/);
    expect(landed()).toEqual([]);
    const recovered = await fetchTaskResult(job);
    expect(recovered.result.assets).toMatchObject([{ type: "video" }]);
    expect(landed().filter((name) => name.endsWith(".mp4"))).toHaveLength(1);
    expect(requests.filter((line) => line === "GET /files/chunked.mp4")).toHaveLength(2);
    expect(requests.every((line) => line.startsWith("GET "))).toBe(true);
  });

  it("合同位置给参考 PNG（无扩展名、octet-stream）→ 取回失败带 retrieval-download，项目里没有新文件，没有提交请求", async () => {
    taskCache.delete("task_echo");
    const error = await fetchTaskResult({ taskId: "task_echo", vendor: "relay", taskKind: "image_to_video", modelKey: "doubao-seedance-2-0-fast-260128", projectId: "project-1" })
      .then(() => null, (caught: Error) => caught);
    expect(error, "video task must not land the reference PNG").toBeInstanceOf(Error);
    expect(matchNomiErrorCode(error!.message)).toBe("retrieval-download");
    expect(landed()).toEqual([]);
    expect(requests.filter((line) => line.startsWith("POST"))).toEqual([]);
  });

  it("对照：同一条路上真 MP4 照常落进项目", async () => {
    taskCache.delete("task_video");
    const recovered = await fetchTaskResult({ taskId: "task_video", vendor: "relay", taskKind: "image_to_video", modelKey: "doubao-seedance-2-0-fast-260128", projectId: "project-1" });
    expect(recovered.result.assets).toMatchObject([{ type: "video" }]);
    expect(landed().filter((name) => name.endsWith(".mp4"))).toHaveLength(1);
  });
});

function videoCatalog(): CatalogState {
  const now = "now";
  return {
    version: 11,
    vendors: [{ key: "v1213", name: APIMART_VENDOR_SEED.name, enabled: true, baseUrlHint: APIMART_VENDOR_SEED.baseUrl, authType: APIMART_VENDOR_SEED.authType, authHeader: APIMART_VENDOR_SEED.authHeader, createdAt: now, updatedAt: now }],
    models: APIMART_VIDEO_MODELS.map((model) => ({ modelKey: model.modelKey, vendorKey: "v1213", labelZh: model.labelZh, kind: "video" as const, enabled: true, meta: { archetypeId: model.archetypeId }, createdAt: now, updatedAt: now })),
    mappings: APIMART_VIDEO_MODELS.flatMap((model) => model.mappings.map((mapping) => ({
      ...mapping, vendorKey: "v1213", modelKey: model.modelKey, enabled: true, statusMapping: APIMART_STATUS_MAPPING, createdAt: now, updatedAt: now,
      query: { method: "GET" as const, path: "/v1/tasks/{{providerMeta.task_id}}", response_mapping: { status: "status", video_url: "output" } },
    }))),
    apiKeysByVendor: {},
  } as CatalogState;
}

describe("引擎 B：授权快照里的无扩展名参考地址，provider 重建后也落不进项目", () => {
  it("#165 deterministic materialization can retrieve the same paid output after a short chunked response", async () => {
    const job = { projectId: "project-1", providerTaskId: "task_chunked", output: { kind: "video" as const, url: `${base}/files/chunked.mp4` } };
    const materializer = createGenerationOutputMaterializer();
    await expect(materializer.materialize(job)).rejects.toMatchObject({
      name: "GenerationOutputRetrievalError", deterministic: true, cause: { reason: "incomplete_video" },
    });
    expect(landed()).toEqual([]);
    const receipt = await materializer.materialize(job);
    expect(fs.readFileSync(path.join(projectRoot, receipt.projectRelativePath)).equals(shot)).toBe(true);
    expect(requests).toEqual(["GET /files/chunked.mp4", "GET /files/chunked.mp4"]);
  });

  it("复现 V-1213 第 2 次复验：取产物交出 kind=video，落盘关口按字节拒收，项目里没有新文件", async () => {
    const reference = { assetId: "synthetic-ref", contentHash: "c".repeat(64), version: 1, kind: "image", role: "character" };
    const url = `${base}/files/signed-reference`;
    const state = videoCatalog();
    const posts: unknown[] = [];
    const make = () => createCatalogGenerationProvider({ vendorKey: "v1213", resolveConnection: () => ({ apiKey: "synthetic" }), catalogReader: () => state,
      fetchImpl: (async (_url: string, init?: RequestInit) => {
        posts.push(JSON.parse(String(init?.body)));
        return new Response(JSON.stringify({ code: 200, data: [{ status: "submitted", task_id: "snapshot-task" }] }), { status: 200 });
      }) as unknown as typeof fetch });
    const semantic = {
      moduleId: "generation.single-shot", providerId: "v1213", modelId: "kling-v3", mode: "image_to_video", prompt: "a paper crane",
      // 合成渠道用通用档 3、5、10 秒，确保走到产物取回与落盘关口。
      parameters: { duration: 5 }, references: [reference],
      referenceUrls: { [spendReferenceKey(reference as Parameters<typeof spendReferenceKey>[0])]: url },
      contractHash: "a".repeat(64), idempotencyKey: "stable", requestFingerprint: "b".repeat(64),
      executionBinding: { immutableProjectUuid: "11111111-1111-4111-8111-111111111111", projectGeneration: 1, runId: "run-1", shotId: "shot-1", contractHash: "a".repeat(64),
        runtimeTaskId: "runtime-1", providerNamespace: "v1213", providerIdempotencyKey: "stable", requestFingerprint: "b".repeat(64), runtimeEnvelopeRef: ".nomi/runs/run-1/runtime.json", fencingEpoch: 1 },
    };
    const first = make();
    const contextual = (first as typeof first & { submitWithContext: (request: unknown, key: string, input: typeof semantic) => Promise<unknown> }).submitWithContext;
    await contextual(first.buildRequest(semantic as never), "synthetic", semantic);
    expect(posts).toHaveLength(1);

    const context = { modelId: semantic.modelId, mode: semantic.mode, parameters: semantic.parameters };
    const outputs = (await make().materialize!({ providerTaskId: "snapshot-task", raw: { status: "success", output: url }, context })).outputs;
    expect(outputs, "读取层在重建后认不出这条回显（这正是落盘关口要兜住的那一种）").toMatchObject([{ kind: "video", url }]);

    const materializer = createGenerationOutputMaterializer({ attachPreview: async (record) => record });
    const error = await materializer.materialize({ projectId: "project-1", providerTaskId: "snapshot-task", output: outputs[0] }).then(() => null, (caught: Error) => caught);
    expect(error, "video task must not publish the reference PNG").toBeInstanceOf(GenerationOutputRetrievalError);
    expect((error as InstanceType<typeof GenerationOutputRetrievalError>).deterministic).toBe(true);
    expect(landed()).toEqual([]);
    expect(posts).toHaveLength(1);
  });
});
