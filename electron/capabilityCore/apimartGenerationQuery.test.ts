import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, onTestFinished, vi } from "vitest";
import { AGNES_VIDEO_25_QUERY_OP } from "../catalog/agnesVendor";
import { applyBuiltinSeeds } from "../catalog/seedBuiltins";
import { checkpointPaidResponse, withPaidReceiptWriter, type PaidSubmissionReceipt } from "../productionRun/paidSubmissionReceipt";
import { createProductionRunRuntimeEnvelope } from "../productionRun/productionRunRuntimeEnvelope";
import { RETRIEVAL_UNAVAILABLE_MESSAGE } from "../shared/nomiErrorCodes";
import { createGenerationRuntimeAdapter } from "./generationRuntimeAdapter";
import { RUNNINGHUB_QUERY_OP } from "../catalog/runninghub3d";
import { createCatalogGenerationProvider as createProvider } from "./apimartGenerationProvider";
import { acmeCatalog, input } from "./generationProvider.testFixtures";

// 沿用实际目录声明，地址、响应和连接只用离线夹具。
it("POST 查单按目录交付已受理任务号，只问一次", async () => {
  const state = acmeCatalog();
  state.mappings = state.mappings.map(mapping => mapping.vendorKey === "acme"
    ? { ...mapping, query: RUNNINGHUB_QUERY_OP }
    : mapping);
  const fetchImpl = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) =>
    Response.json({ taskId: "job-9", status: "processing" }));
  const provider = createProvider({
    vendorKey: "acme", catalogReader: () => state, initialState: state,
    resolveConnection: () => ({ apiKey: "fixture-only" }), fetchImpl,
  });
  await expect(provider.query?.("job-9")).resolves.toMatchObject({ status: "processing" });
  expect(fetchImpl).toHaveBeenCalledTimes(1);
  const [url, init] = fetchImpl.mock.calls[0]!;
  expect(String(url)).toBe("https://acme.example/query");
  expect(init?.method).toBe("POST");
  expect(new Headers(init?.headers).has("Idempotency-Key")).toBe(false);
  expect(JSON.parse(String(init?.body ?? "null"))).toEqual({ taskId: "job-9" });
});

// 真实双号样本见 catalog/agnes.test.ts。两次写回分别对应生产中的 persistAcceptance 和 afterDispatch。
it.each(["agnes-video-2.5", "agnes-video-2.5-flash"])("%s 重建后按已签受理的视频号查单，不重发", async (modelId) => {
  const dir = mkdtempSync(join(tmpdir(), "nomi-agnes-query-"));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  const open = () => createProductionRunRuntimeEnvelope({ filePath: join(dir, "envelope.json"), receiptKey: "local-fixture" });
  const state = applyBuiltinSeeds(
    { version: 11, vendors: [], models: [], mappings: [], apiKeysByVendor: {} },
    "2026-12-29T00:00:00.000Z",
  ).state;
  const accepted = { id: "task_abc", task_id: "task_abc", video_id: "video_xyz", status: "queued" };
  const done = { id: accepted.id, status: "completed", url: "https://fixture.invalid/out.mp4" };
  const fetchImpl = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => Response.json(done))
    .mockResolvedValueOnce(Response.json(accepted));
  const make = () => createProvider({
    vendorKey: "agnes", catalogReader: () => state, initialState: state,
    resolveConnection: () => ({ apiKey: "fixture-only" }), fetchImpl,
  });
  const { executionBinding, requestFingerprint, ...request } = input({
    providerId: "agnes", modelId, mode: "text_to_video", modeId: "text", parameters: {},
  });
  const envelope = open();
  envelope.seal({
    runId: executionBinding.runId, jobId: "job-1", runtimeTaskId: executionBinding.runtimeTaskId,
    contractHash: request.contractHash, providerIdempotencyKey: request.idempotencyKey, requestFingerprint,
    request: { ...request, requestFingerprint, executionBinding: { ...executionBinding, providerNamespace: request.providerId } },
  });
  const provider = make();
  const result = await withPaidReceiptWriter(
    acceptance => envelope.markProviderAccepted({ providerTaskId: acceptance.taskId, acceptance }),
    () => provider.submitWithContext(provider.buildRequest(request), request.idempotencyKey, request),
  );
  expect(result.providerTaskId).toBe(accepted.video_id);
  // 原始摘要另存、未签。即使其中的号被改过，也不得覆盖首份签过的受理。
  envelope.markProviderAccepted({ providerTaskId: result.providerTaskId, rawReceipt: { ...accepted, video_id: "other" } });
  const saved = open().read()!;
  expect(saved.acceptanceMac).toBeTruthy();
  expect(saved.acceptance).toMatchObject({
    source: "catalog", taskId: accepted.video_id, remoteTaskId: accepted.video_id, rawAcceptance: accepted,
    mapping: { id: `seed-${modelId}-text_to_video`, query: AGNES_VIDEO_25_QUERY_OP },
  });
  const adapter = createGenerationRuntimeAdapter({ providers: [make()] });
  const target = {
    providerId: request.providerId, providerTaskId: saved.providerTaskId!,
    context: { modelId, mode: request.mode, parameters: request.parameters, acceptance: saved.acceptance, rawReceipt: saved.rawReceipt },
  };
  const polled = await adapter.query(target);
  expect(fetchImpl.mock.calls.map(([, init]) => init?.method)).toEqual(["POST", "GET"]);
  expect(new URL(String(fetchImpl.mock.calls[0]![0])).pathname).toBe("/v1/videos");
  const query = new URL(String(fetchImpl.mock.calls[1]![0]));
  expect(query.pathname).toBe("/agnesapi");
  expect(query.searchParams.getAll("video_id")).toEqual([accepted.video_id]);
  expect(query.searchParams.getAll("model_name")).toEqual([modelId]);
  expect(polled.state).toBe("succeeded");
  await expect(adapter.materialize({ ...target, raw: polled.raw })).resolves.toMatchObject({
    outputs: [{ kind: "video", url: done.url }],
  });

  // 只有未签的原始回包，即使字段与传入号一致也不能作为这笔已受理的证据。
  await expect(adapter.query({
    ...target, context: { modelId, mode: request.mode, rawReceipt: accepted },
  })).rejects.toThrow(RETRIEVAL_UNAVAILABLE_MESSAGE);
  // 已受理的远端号和回执中原始视频号如有冲突，同样在发出查询之前停止。
  await expect(adapter.query({
    ...target, context: { ...target.context, acceptance: {
      ...saved.acceptance!, rawAcceptance: { ...accepted, video_id: "unrelated" },
    } },
  })).rejects.toThrow(RETRIEVAL_UNAVAILABLE_MESSAGE);
  expect(fetchImpl).toHaveBeenCalledTimes(2);
});

// 只回放已受理回执，夹具不经过 create，整个运行中不应有一笔 POST。
function falRetrieval() {
  let state = applyBuiltinSeeds(
    { version: 11, vendors: [], models: [], mappings: [], apiKeysByVendor: {} },
    "2026-12-29T00:00:00.000Z",
  ).state;
  const providerId = "fal";
  const modelId = "fal-ai/nano-banana-2";
  const providerTaskId = "job-9";
  const mapping = state.mappings.find(row => row.vendorKey === providerId && row.modelKey === modelId && row.modeId === "t2i")!;
  expect(mapping.result?.method).toBe("GET");
  const receipts: PaidSubmissionReceipt[] = [];
  withPaidReceiptWriter(receipt => receipts.push(structuredClone(receipt)), () => checkpointPaidResponse({
    source: "catalog", mapping, taskId: providerTaskId, remoteTaskId: providerTaskId,
    vendor: state.vendors.find(row => row.key === providerId)!,
    model: state.models.find(row => row.vendorKey === providerId && row.modelKey === modelId)!,
    rawAcceptance: { request_id: providerTaskId, status: "IN_QUEUE" },
  }));
  const target = { providerId, providerTaskId, context: { modelId, mode: mapping.taskKind, acceptance: receipts[0]! } };
  const fetchImpl = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => {
    return Response.json({ images: [{ url: "https://fixture.invalid/unexpected.png" }] });
  });
  const adapter = createGenerationRuntimeAdapter({ providers: [createProvider({
    vendorKey: providerId, catalogReader: () => state, initialState: state,
    resolveConnection: () => ({ apiKey: "fixture-only" }), fetchImpl,
  })] });
  const done = { request_id: providerTaskId, status: "COMPLETED", response_url: "https://other.invalid/ignore" };
  const disconnect = () => {
    state = { ...state, vendors: state.vendors.filter(row => row.key !== providerId) };
  };
  return { adapter, target, fetchImpl, done, disconnect };
}

it("fal 重新取回只按受理号读状态和结果，不跟随回包地址或再创建", async () => {
  const { adapter, target, fetchImpl, done } = falRetrieval();
  const url = "https://fixture.invalid/ready.png";
  fetchImpl.mockResolvedValueOnce(Response.json(done)).mockResolvedValueOnce(Response.json({ images: [{ url }] }));
  const polled = await adapter.query(target);
  expect(polled.state).toBe("succeeded");
  const result = await adapter.materialize({ ...target, raw: polled.raw });
  const base = "https://queue.fal.run/fal-ai/nano-banana-2/requests/job-9";
  expect(fetchImpl.mock.calls.map(([path, init]) => [String(path), init?.method])).toEqual([
    [base + "/status", "GET"], [base, "GET"],
  ]);
  for (const [, init] of fetchImpl.mock.calls) {
    const headers = new Headers(init?.headers);
    expect(headers.get("authorization")).toBe("Key fixture-only");
    expect(headers.has("Idempotency-Key")).toBe(false);
    expect(init?.body).toBeUndefined();
  }
  expect(result.outputs).toMatchObject([{ kind: "image", url }]);
});

it.each(["IN_PROGRESS", "FAILED", "CANCELLED", "UNRECOGNIZED"])("fal 状态 %s 不发第二跳", async status => {
  const { adapter, target, fetchImpl, done } = falRetrieval();
  fetchImpl.mockResolvedValueOnce(Response.json({ ...done, status }));
  expect((await adapter.query(target)).state).not.toBe("succeeded");
  expect(fetchImpl.mock.calls.map(([, init]) => init?.method)).toEqual(["GET"]);
});

it("fal 查状态期间连接停用，不再向旧地址取结果", async () => {
  const { adapter, target, fetchImpl, done, disconnect } = falRetrieval();
  fetchImpl.mockImplementationOnce(async () => {
    disconnect();
    return Response.json(done);
  });
  await expect(adapter.query(target)).rejects.toThrow(RETRIEVAL_UNAVAILABLE_MESSAGE);
  expect(fetchImpl.mock.calls.map(([, init]) => init?.method)).toEqual(["GET"]);
});

it("fal 取结果失败保留上游错误，不创建、不补发", async () => {
  const { adapter, target, fetchImpl, done } = falRetrieval();
  fetchImpl.mockResolvedValueOnce(Response.json(done))
    .mockResolvedValueOnce(Response.json({ detail: "denied" }, { status: 403 }));
  await expect(adapter.query(target)).rejects.toMatchObject({ code: "apimart_provider_error", cause: expect.any(Error) });
  expect(fetchImpl.mock.calls.map(([, init]) => init?.method)).toEqual(["GET", "GET"]);
});

it.each([{}, { status: "IN_PROGRESS" }])("fal 结果端尚无产物 %j，不把状态端的完成当成取回成功", async raw => {
  const { adapter, target, fetchImpl, done } = falRetrieval();
  fetchImpl.mockResolvedValueOnce(Response.json(done)).mockResolvedValueOnce(Response.json(raw));
  expect((await adapter.query(target)).state).not.toBe("succeeded");
  expect(fetchImpl.mock.calls.map(([, init]) => init?.method)).toEqual(["GET", "GET"]);
});
