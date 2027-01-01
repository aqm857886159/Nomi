import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { approvedSend } from "./tasks/approvedRunTestUtils";

const mocks = vi.hoisted(() => ({
  preflight: vi.fn(), run: vi.fn(), requested: vi.fn(), completed: vi.fn(), admitted: vi.fn(),
}));

let userDataRoot = "";
vi.mock("electron", () => ({
  app: { getPath: () => userDataRoot, getAppPath: () => process.cwd() },
  safeStorage: {
    isEncryptionAvailable: () => false,
    encryptString: (value: string) => Buffer.from(value),
    decryptString: (value: Buffer) => value.toString(),
  },
}));
vi.mock("./ai/antigravityTask", () => ({
  prepareAntigravityTask: (...args: unknown[]) => mocks.preflight(...args),
  runPreparedAntigravityTask: (...args: unknown[]) => mocks.run(...args),
  assertPreparedAntigravityTaskMatches: vi.fn(),
  consumePreparedAntigravityTask: vi.fn(),
}));
// The connectivity discovery is live in the production caller. These cases isolate exact capability preflight.
vi.mock("./ai/antigravityIpc", () => ({ refreshAntigravityConnection: async () => undefined }));
vi.mock("./ai/antigravityConnection", async (importOriginal) => ({
  ...await importOriginal<typeof import("./ai/antigravityConnection")>(),
  antigravityConnectionReady: () => true,
}));
vi.mock("./events/vendorCallTrace", () => ({
  traceVendorRequested: (...args: unknown[]) => mocks.requested(...args),
  traceVendorCompleted: (...args: unknown[]) => mocks.completed(...args),
}));
vi.mock("./tasks/taskAdmission", () => ({
  markTaskAdmitted: (...args: unknown[]) => mocks.admitted(...args),
  wasTaskAdmitted: () => false,
}));

const prepared = {
  discovery: { version: "1.1.21", models: [{ id: "real-model", label: "Real" }] },
  invocation: { command: "/probe/A/agy", args: [] },
  identity: { realpath: "/probe/A/agy", dev: "1", ino: "2", size: "3", mtimeNs: "4", ctimeNs: "5" },
  env: {}, capability: "image", modelId: "auto", prompt: "draw", model: "auto", images: [],
};

async function writeCatalog(mutate?: (mapping: Record<string, unknown>) => Record<string, unknown>, enabled = true) {
  const [{ antigravityImageMappings }, { catalogPath, defaultCatalogState, readCatalogFile }] = await Promise.all([
    import("./catalog/antigravityCatalog"), import("./catalog/catalogFileAccess"),
  ]);
  const status = { state: "ready" as const, version: "1.1.21", checkedAt: Date.now(), loginCommand: "agy", models: [],
    checks: [{ capability: "image" as const, modelId: "auto", state: "passed" as const, version: "1.1.21", checkedAt: Date.now() }] };
  const mapping = antigravityImageMappings(status)[0] as unknown as Record<string, unknown>;
  expect(catalogPath()).toBe(path.join(userDataRoot, "model-catalog.json"));
  fs.writeFileSync(catalogPath(), JSON.stringify({
    ...defaultCatalogState(),
    vendors: [{ key: "antigravity-cli", name: "Antigravity CLI", authType: "none", enabled, baseUrlHint: "local://antigravity" }],
    models: [{ vendorKey: "antigravity-cli", modelKey: "generate_image", labelZh: "Antigravity image", kind: "image", enabled: true,
      createdAt: new Date(0).toISOString(), updatedAt: new Date(0).toISOString() }],
    mappings: [mutate ? mutate(mapping) : mapping],
  }), "utf8");
  expect(readCatalogFile()).toMatchObject({ kind: "ok", raw: { vendors: [{ key: "antigravity-cli", enabled }] } });
}

const spent = vi.fn();
async function request() {
  const { runTask } = await import("./runtime");
  return runTask(...approvedSend({ vendor: "antigravity-cli", request: { kind: "text_to_image", prompt: "draw",
    extras: { modelKey: "generate_image", projectId: "project", nodeId: "node" } } }, spent));
}

describe("runTask Antigravity create preflight", () => {
  beforeEach(() => {
    userDataRoot = fs.mkdtempSync(path.join(os.tmpdir(), "nomi-runtime-antigravity-preflight-"));
    vi.stubEnv("NOMI_SETTINGS_DIR", userDataRoot);
    vi.resetModules(); vi.clearAllMocks();
    mocks.preflight.mockResolvedValue(prepared);
    mocks.run.mockResolvedValue({ text: "done", conversationId: "c", usage: {}, artifacts: [] });
  });
  afterEach(() => {
    fs.rmSync(userDataRoot, { recursive: true, force: true });
  });

  it("rejects a disabled vendor before CLI preflight or spend", async () => {
    await writeCatalog(undefined, false);
    await expect(request()).rejects.toMatchObject({ refusalCode: "model-disabled" });
    expect(mocks.preflight).not.toHaveBeenCalled();
    expect(spent).not.toHaveBeenCalled();
    expect(mocks.run).not.toHaveBeenCalled();
    expect(mocks.admitted).not.toHaveBeenCalled();
  });

  it.each([
    ["missing proof", () => new Error("ANTIGRAVITY_TEST_REQUIRED")],
    ["wrong proof", () => new Error("ANTIGRAVITY_TEST_REQUIRED")],
  ])("rejects %s before spend, admission, trace, or queued response", async (_name, failure) => {
    await writeCatalog(); mocks.preflight.mockRejectedValueOnce(failure());
    await expect(request()).rejects.toThrow("ANTIGRAVITY_TEST_REQUIRED");
    expect(spent).not.toHaveBeenCalled();
    expect(mocks.run).not.toHaveBeenCalled(); expect(mocks.admitted).not.toHaveBeenCalled(); expect(mocks.requested).not.toHaveBeenCalled();
  });

  it("rejects a poisoned create envelope before spend or job admission", async () => {
    await writeCatalog((mapping) => ({ ...mapping, create: { ...(mapping.create as object), body: { prompt: "tampered" } } }));
    await expect(request()).rejects.toThrow("ANTIGRAVITY_INVALID_CONFIG");
    expect(spent).not.toHaveBeenCalled();
    expect(mocks.preflight).not.toHaveBeenCalled(); expect(mocks.run).not.toHaveBeenCalled();
    expect(mocks.admitted).not.toHaveBeenCalled(); expect(mocks.requested).not.toHaveBeenCalled();
  });

  it("consumes once, queues once, and passes the same prepared invocation to execution", async () => {
    await writeCatalog();
    await expect(request()).resolves.toMatchObject({ status: "queued" });
    expect(spent).toHaveBeenCalledOnce();
    expect(mocks.preflight).toHaveBeenCalledOnce();
    expect(mocks.run).toHaveBeenCalledWith(prepared, { signal: expect.any(AbortSignal), beforeDispatch: expect.any(Function) });
    expect(mocks.admitted).toHaveBeenCalledOnce(); expect(mocks.requested).toHaveBeenCalledOnce();
  });
});
