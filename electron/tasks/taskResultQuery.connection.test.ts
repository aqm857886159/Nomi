import { afterEach, expect, it, onTestFinished, vi } from "vitest";
import { buildWorld } from "../../tests/world";
import "../catalog/comfyuiLocal";
import { __catalogReadStatsForTests as stats } from "../catalog/catalogStore";
import { upsertRendererCatalogVendor } from "../catalog/rendererCatalogMutation";
import { desktopT } from "../desktopStrings";
import { admitTask, taskCache, type CachedTask } from "../runtime";
import { explainedRefusalOf } from "../shared/generationDefiniteSendRefusal";
import { matchNomiErrorCode } from "../shared/nomiErrorCodes";
import { executeTaskQuery, fetchTaskResult } from "./taskResultQuery";

const io = vi.hoisted(() => ({ json: vi.fn() }));
vi.mock("../vendor/vendorHttp", async original => ({
  ...await original<typeof import("../vendor/vendorHttp")>(), requestJson: io.json,
}));

const id = "accepted-two-hop";
const time = { createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z" };
const vendor = { ...time, key: "receipt-test", name: "Receipt", enabled: true, authType: "none" as const, baseUrlHint: "https://accepted.invalid" };
const model = { ...time, vendorKey: vendor.key, modelKey: "paint", labelZh: "Paint", kind: "image" as const, enabled: true };
const query = "/status/" + id;
const result = "/output/" + id;
const mapping = {
  ...time, id: "two-hop", name: "Two hop", enabled: true, vendorKey: vendor.key, modelKey: model.modelKey, taskKind: "text_to_image",
  create: { method: "POST", path: "/create", body: { prompt: "{{request.prompt}}" } },
  query: { method: "GET", path: query }, result: { method: "GET", path: result },
} as const;
const task: CachedTask = {
  vendor: vendor.key, model, wantedKind: "image", raw: {},
  request: { kind: "text_to_image", prompt: "paint", extras: { modelKey: model.modelKey } },
  providerMeta: { task_id: id, query_id: id },
  mapping,
};
function arrange(frozen = false) {
  const world = buildWorld({ builtinSeeds: false, projects: [], catalog: {
    vendors: [vendor], models: [model], mappings: [mapping],
  } });
  const restore = world.activate();
  onTestFinished(() => { restore(); world.cleanup(); });
  const changeConnection = () => upsertRendererCatalogVendor({ key: vendor.key, baseUrlHint: "https://changed.invalid" });
  if (frozen) changeConnection();
  const requests: string[] = [];
  io.json.mockImplementation(async (_vendor: unknown, _key: unknown, method: string, url: string) => {
    requests.push(method + " " + url);
    if (url === vendor.baseUrlHint + query) {
      // 第一跳已经出站，但成功响应还没交回续查层。
      if (!frozen && requests.length === 1) {
        await Promise.resolve();
        changeConnection();
      }
      return { task_id: id, status: "succeeded" };
    }
    if (url === vendor.baseUrlHint + result) {
      return { task_id: id, status: "succeeded", data: [{ url: "https://asset.invalid/out.png" }] };
    }
    throw new Error("unexpected request");
  });
  return requests;
}
const statusGet = "GET " + vendor.baseUrlHint + query;
const outputGet = "GET " + vendor.baseUrlHint + result;
afterEach(() => {
  taskCache.delete(id);
  io.json.mockReset();
});

it("已受理任务等状态时连接变了，停止第二跳，恢复后沿原任务号取回", async () => {
  const requests = arrange();
  admitTask(id, task);
  const poll = () => fetchTaskResult({ taskId: id });
  const error = await poll().then(() => undefined, (reason: unknown) => reason);
  expect(requests).toEqual([statusGet]);
  expect(error).toBeInstanceOf(Error);
  expect(matchNomiErrorCode(String(error))).toBe("retrieval-query");
  expect(String(error)).toContain(desktopT("tasks.refusedLocallyAfterSubmit", { code: "model-config" }));
  expect(explainedRefusalOf(error)).toBeUndefined();
  expect(taskCache.get(id)?.providerMeta?.task_id).toBe(id);

  upsertRendererCatalogVendor({ key: vendor.key, baseUrlHint: vendor.baseUrlHint });
  await expect(poll()).resolves.toMatchObject({ result: { id, status: "succeeded", assets: [expect.anything()] } });
  expect([[statusGet, statusGet, outputGet], [statusGet, outputGet]]).toContainEqual(requests);
  expect(taskCache.get(id)).toBeFalsy();
});

it("冻结连接的两跳均沿用回执，不取实时目录", async () => {
  const requests = arrange(true);
  const before = stats();
  const recovered = await executeTaskQuery(id, task, undefined, { vendor, model, apiKey: "" });
  expect(recovered.result).toMatchObject({ id, status: "succeeded" });
  expect(requests).toEqual([statusGet, outputGet]);
  expect(stats()).toEqual(before);
});

it("keeps an accepted ComfyUI result with no matching output on the retrieval path", async () => {
  const comfyTask: CachedTask = {
    ...task,
    mapping: {
      ...mapping, result: undefined,
      query: { method: "GET", path: "/history/" + id, response_transform: "comfyui-history",
        response_mapping: { image_url: "image_url", error_message: "error" } },
    },
  };
  const completed = { status: { status_str: "success", completed: true }, outputs: {} };
  io.json.mockResolvedValueOnce({ unrelated: completed }).mockResolvedValueOnce({ [id]: completed });

  const poll = () => executeTaskQuery(id, comfyTask, undefined, { vendor, model, apiKey: "" });
  await expect(poll()).resolves.toMatchObject({ result: { id, status: "queued", assets: [] } });
  const error = await poll().then(() => undefined, (reason: unknown) => reason);
  expect(matchNomiErrorCode(String(error))).toBe("retrieval-parse");
  expect(taskCache.get(id)?.providerMeta?.task_id).toBe(id);
  expect(io.json.mock.calls.map(([, , method, url]) => [method, url])).toEqual([
    ["GET", vendor.baseUrlHint + "/history/" + id],
    ["GET", vendor.baseUrlHint + "/history/" + id],
  ]);
});
