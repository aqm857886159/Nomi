import { expect, it, onTestFinished, vi } from "vitest";
import { buildWorld } from "../../tests/world";
import * as modelCall from "../ai/modelCallBridge";
import { localAssetUrl } from "../assets/assetPaths";
import { __catalogReadStatsForTests as stats, getModelCatalogSnapshot } from "../catalog/catalogStore";
import { upsertRendererCatalogVendor, upsertRendererCatalogVendorApiKey } from "../catalog/rendererCatalogMutation";
import { makeApiKeyRecordFromPlain } from "../catalog/secrets";
import { askForAppBatch, type AppBatchLine } from "../productionRun/appSpendDecision";
import { fetchTaskResult, runTask } from "../runtime";
import { awaitedMediaToken } from "../shared/canvas/approvedRequest";
import { explainedRefusalOf } from "../shared/generationDefiniteSendRefusal";
import { approvedSend } from "../tasks/approvedRunTestUtils";
import { taskCache } from "../tasks/taskCache";
import { driveEngineA, installFetchCapture } from "./generationParityTestUtils";
import { PARITY_CASES } from "./parityCases";

vi.mock("electron", async () => {
  const { tmpdir } = await import("node:os");
  const { electronStub } = await import("./parityElectronMock");
  return electronStub(tmpdir());
});
const decide = vi.hoisted(() => vi.fn(async (op: string) => {
  if (op !== "spend.confirm") throw new Error(op);
  return { confirmed: true };
}));
vi.mock("../capabilityCore/rendererBridge", () => ({
  requestRendererDecision: decide,
  requestRenderer: async (op: string) => { throw new Error(op); },
}));

function start() {
  const now = new Date().toISOString();
  const world = buildWorld({ projects: [], encryptedApiKeys: {
    apimart: makeApiKeyRecordFromPlain("catalog-meter-fixture", "apimart", true, now, now),
  } });
  const restore = world.activate();
  const capture = installFetchCapture();
  onTestFinished(() => { capture.restore(); restore(); world.cleanup(); });
  decide.mockClear();
  expect(getModelCatalogSnapshot().vendors.find(v => v.key === "apimart")?.hasApiKey).toBe(true);
  return capture;
}

function delta(before: ReturnType<typeof stats>) {
  const after = stats();
  return { byteReads: after.byteReads - before.byteReads, clones: after.clones - before.clones, parses: after.parses - before.parses };
}

const { vendorKey, modelKey, prompt, parameters } = PARITY_CASES.find(row => row.id === "baseline-t2i")!;
const kind = "text_to_image";
const extras = { ...parameters, modelKey, modelAlias: modelKey, nodeId: "parity-node", nodeKind: "image" };

it("reads once per approved send, live poll, batch quote and separate post-confirmation order", async () => {
  const capture = start();
  const taskId = "catalog-task";
  onTestFinished(() => { taskCache.delete(taskId); });
  const pending = {
    ...capture,
    reset() {
      capture.reset();
      capture.respondWith(() => ({ status: 200, payload: { code: 200, data: [{ status: "submitted", task_id: taskId }] } }));
    },
  };
  const before = stats();
  const record = await driveEngineA(pending, { vendorKey, kind, prompt, extras });
  const send = delta(before);
  expect(capture.calls).toHaveLength(1);
  expect(record.request).toMatchObject({ method: "POST", path: "/v1/images/generations", body: { model: modelKey, prompt } });
  expect(taskCache.get(taskId)?.model?.modelKey).toBe(modelKey);
  expect(decide).not.toHaveBeenCalled();
  capture.reset();
  capture.respondWith(() => ({ status: 200, payload: { code: 200, data: { id: taskId, status: "processing", progress: 37 } } }));
  const pollBefore = stats();
  const response = await fetchTaskResult({ vendor: vendorKey, taskId, taskKind: kind });
  const poll = delta(pollBefore);
  expect(capture.calls.map(call => [call.method, new URL(call.url).pathname])).toEqual([["GET", "/v1/tasks/" + taskId]]);
  expect(response.result).toMatchObject({ id: taskId, status: "running" });

  // One remote batch decision, then a fresh check when an actual frame replaces its placeholder.
  capture.reset();
  const projectId = "catalog-film";
  const vision = "gemini-3.8-flash";
  const lines = Array.from({ length: 30 }, (_, i): AppBatchLine => {
    const key = "shot-" + (i + 1);
    const token = awaitedMediaToken(key + "-frame-0", "image");
    return { key, intentId: key, role: "vision", vendorKey, modelKey: vision, approved: {
      requests: [{ kind: "image_to_prompt", prompt: key, extras: { projectId, modelKey: vision, referenceImages: [token] } }],
      awaits: [{ token, from: key, gives: "frame" }],
    } };
  });
  const quoteBefore = stats();
  const agreement = await askForAppBatch({ origin: { kind: "remote" }, projectId, nodeId: "table", lines });
  const quote30 = delta(quoteBefore);
  expect(decide).toHaveBeenCalledWith("spend.confirm", expect.objectContaining({
    callCount: 30, quote: expect.objectContaining({ totals: expect.objectContaining({ itemCount: 30 }) }),
  }));
  const frame = localAssetUrl(projectId, "assets/frame.png");
  const orderBefore = stats();
  const order = agreement!.order("shot-1", { [lines[0]!.approved.awaits[0]!.token]: frame });
  const postDecision = delta(orderBefore);
  expect(order.params.referenceImages).toEqual([frame]);
  expect(agreement!.covers(order)).toBe(true);
  expect(agreement!.covers(order)).toBe(false);
  expect(decide).toHaveBeenCalledTimes(1);
  expect(capture.calls).toHaveLength(0);

  const once = { byteReads: 1, clones: 0, parses: 0 };
  expect({ send, poll, quote30, postDecision }).toEqual({ send: once, poll: once, quote30: once, postDecision: once });
});

it("does not dispatch with an old credential when the connection changes at the final wait", async () => {
  const capture = start();
  const previousRevision = getModelCatalogSnapshot().revision;
  // 让设置写入发生在发送的等待期间。写入本身失败时应直接暴露给测试，不能混作派发拒绝。
  let signalReady!: () => void;
  let resume!: () => void;
  const ready = new Promise<void>(resolve => { signalReady = resolve; });
  const waiting = new Promise<void>(resolve => { resume = resolve; });
  const beforeSend = vi.fn(() => {
    signalReady();
    return waiting;
  });
  const result = runTask(...approvedSend({ vendor: vendorKey, request: { kind, prompt, extras: { ...extras } } }),
    { beforeSend }).then(() => undefined, (error: unknown) => error);
  let error: unknown;
  try {
    expect(await Promise.race([ready.then(() => true), result.then(() => false)])).toBe(true);
    expect(capture.calls).toHaveLength(0);
    // 设置页存新凭据会先探测余额，仍由本地网络桩应答。生成请求必须保持为零。
    await upsertRendererCatalogVendorApiKey(vendorKey, { apiKey: "catalog-meter-replacement" });
    expect(getModelCatalogSnapshot().revision).toBeGreaterThan(previousRevision);
  } finally {
    resume();
    error = await result;
  }
  expect(beforeSend).toHaveBeenCalledTimes(1);
  expect(capture.calls.map(call => [call.method, new URL(call.url).pathname])).toEqual([["GET", "/v1/balance"]]);
  const refusal = explainedRefusalOf(error);
  if (error && !refusal) throw error;
  expect(refusal?.refusalCode).toBe("model-config");
});

it.each([
  { action: "replace-key", task: kind, model: modelKey, nodeKind: "image" },
  { action: "disable", task: "chat", model: "gemini-3.8-flash", nodeKind: "text" },
] as const)("refuses $task when the connection changes during spendGate ($action)", async ({ action, task, model, nodeKind }) => {
  const capture = start();
  const revision = getModelCatalogSnapshot().revision;
  const text = vi.spyOn(modelCall, "callModelOnce").mockRejectedValue(new Error("Unexpected text dispatch"));
  const taskId = "catalog-after-spend";
  onTestFinished(() => { text.mockRestore(); taskCache.delete(taskId); });
  capture.respondWith(() => ({ status: 200, payload: { code: 200, data: [{ status: "submitted", task_id: taskId }] } }));
  const [payload, admission] = approvedSend({
    vendor: vendorKey, request: { kind: task, prompt, extras: { ...extras, modelKey: model, modelAlias: model, nodeKind } },
  });
  // 保留真实请求指纹和一次性准入。只在准入等待中改设置，不传 beforeSend。
  const spendGate = vi.fn<typeof admission.spendGate>(async charge => {
    await admission.spendGate(charge);
    if (action === "replace-key") await upsertRendererCatalogVendorApiKey(vendorKey, { apiKey: "catalog-meter-replacement" });
    else upsertRendererCatalogVendor({ key: vendorKey, enabled: false });
  });
  const result = await runTask(payload, { ...admission, spendGate }).catch((error: unknown) => error);
  expect(spendGate).toHaveBeenCalledTimes(1);
  const after = getModelCatalogSnapshot();
  expect(after.revision).toBeGreaterThan(revision);
  if (action === "disable") expect(after.vendors.find(v => v.key === vendorKey)?.enabled).toBe(false);
  expect({
    refusal: explainedRefusalOf(result)?.refusalCode,
    textRequests: text.mock.calls.length,
    requests: capture.calls.map(call => [call.method, new URL(call.url).pathname]),
  }).toEqual({
    refusal: "model-config",
    textRequests: 0,
    requests: action === "replace-key" ? [["GET", "/v1/balance"]] : [],
  });
});
