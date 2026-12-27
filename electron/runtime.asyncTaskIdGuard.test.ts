import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { approvedSend } from "./tasks/approvedRunTestUtils";

let userDataRoot = "";

vi.mock("electron", () => ({
  app: { getPath: () => userDataRoot, getAppPath: () => process.cwd() },
  safeStorage: {
    isEncryptionAvailable: () => true,
    encryptString: (value: string) => Buffer.from(value),
    decryptString: (value: Buffer) => value.toString(),
  },
  webContents: { getAllWebContents: () => [] },
}));

beforeEach(() => {
  userDataRoot = fs.mkdtempSync(path.join(os.tmpdir(), "nomi-async-task-id-"));
  vi.resetModules();
});

afterEach(() => {
  vi.unstubAllGlobals();
  fs.rmSync(userDataRoot, { recursive: true, force: true });
});

async function seedAsyncVendor(queryUpload?: { multipart: { fileField: string; fileSource: string } }): Promise<void> {
  const store = await import("./catalog/catalogStore");
  store.upsertModelCatalogVendor({
    key: "missing-id-provider",
    name: "Missing ID provider",
    enabled: true,
    authType: "bearer",
    baseUrlHint: "https://missing-id.example.test",
  });
  store.upsertModelCatalogVendorApiKey("missing-id-provider", { apiKey: "test-key" });
  store.upsertModelCatalogModel({
    vendorKey: "missing-id-provider",
    modelKey: "async-video",
    kind: "video",
    enabled: true,
  });
  store.mutateCatalog((tx) => tx.upsertMapping({
    vendorKey: "missing-id-provider",
    modelKey: "async-video",
    taskKind: "text_to_video",
    name: "async video",
    create: {
      method: "POST",
      path: "/create",
      body: { prompt: "{{request.prompt}}" },
      response_mapping: { status: "status" },
    },
    query: {
      method: "GET",
      path: "/tasks/{{providerMeta.task_id}}",
      response_mapping: { status: "status" },
      ...queryUpload,
    },
  }));
}

describe("async provider request-id guard", () => {
  it("fails closed after one create when the provider omits its remote task id", async () => {
    await seedAsyncVendor();
    const fetchFn = vi.fn<typeof fetch>(async () => new Response(JSON.stringify({ status: "IN_QUEUE" }), { status: 200 }));
    vi.stubGlobal("fetch", fetchFn);

    const { runTask } = await import("./runtime");
    const result = await runTask(...approvedSend({
      vendor: "missing-id-provider",
      request: {
        kind: "text_to_video",
        prompt: "one request only",
        extras: { modelKey: "async-video" },
      },
    }));

    expect(result.status).toBe("failed");
    expect(result.error).toMatch(/task ID|任务编号/);
    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect(String(fetchFn.mock.calls[0]?.[0])).toContain("/create");
  });

  // 以前存下的自配接法，查询步写成了上传文件：每查一次就把参考重传一遍。拦在扣钱之前。
  it("refuses before spending when the saved query step uploads files", async () => {
    await seedAsyncVendor({ multipart: { fileField: "file", fileSource: "{{request.params.image_url}}" } });
    const fetchFn = vi.fn<typeof fetch>(async () => new Response(JSON.stringify({ id: "task-1", status: "IN_QUEUE" }), { status: 200 }));
    vi.stubGlobal("fetch", fetchFn);

    const { runTask } = await import("./runtime");
    const admitted = vi.fn();
    await expect(runTask(...approvedSend({
      vendor: "missing-id-provider",
      request: { kind: "text_to_video", prompt: "no request at all", extras: { modelKey: "async-video" } },
    }, admitted))).rejects.toMatchObject({ refusalCode: "connector-invalid" });

    expect(admitted).not.toHaveBeenCalled();
    expect(fetchFn).not.toHaveBeenCalled();
  });
});
