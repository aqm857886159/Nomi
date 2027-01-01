import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { approvedSend } from "./tasks/approvedRunTestUtils";

const mocks = vi.hoisted(() => ({
  prepareCli: vi.fn(), restore: vi.fn(), hasPassed: vi.fn(), readEvidence: vi.fn(),
  readLocal: vi.fn(), fetch: vi.fn(), validateImage: vi.fn(), runProcess: vi.fn(),
  requested: vi.fn(), completed: vi.fn(), admitted: vi.fn(),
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
vi.mock("./ai/antigravityConnection", () => ({
  prepareAntigravity: (...args: unknown[]) => mocks.prepareCli(...args),
  antigravityConnection: { restore: mocks.restore, hasPassed: mocks.hasPassed },
  antigravityConnectionReady: () => true,
  antigravityConnectionGeneration: () => 0,
}));
vi.mock("./ai/antigravityIpc", () => ({ refreshAntigravityConnection: async () => undefined }));
vi.mock("./ai/antigravityEvidenceStore", () => ({ readAntigravityEvidence: () => mocks.readEvidence() }));
vi.mock("./ai/antigravityProcess", () => ({ runAntigravityProcess: (...args: unknown[]) => mocks.runProcess(...args) }));
vi.mock("./ai/antigravityArtifacts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./ai/antigravityArtifacts")>();
  return { ...actual, validateAntigravityImage: (...args: unknown[]) => mocks.validateImage(...args) };
});
vi.mock("./assets/localAssetFile", () => ({
  readNomiLocalAsset: (...args: unknown[]) => mocks.readLocal(...args),
  postJsonForAssetUpload: vi.fn(), postMultipartForAssetUpload: vi.fn(),
}));
vi.mock("./hardenedFetch", () => ({ hardenedFetch: (...args: unknown[]) => mocks.fetch(...args) }));
vi.mock("./events/vendorCallTrace", () => ({
  traceVendorRequested: (...args: unknown[]) => mocks.requested(...args),
  traceVendorCompleted: (...args: unknown[]) => mocks.completed(...args),
}));
vi.mock("./tasks/taskAdmission", () => ({
  markTaskAdmitted: (...args: unknown[]) => mocks.admitted(...args), wasTaskAdmitted: () => false,
}));

const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a5foAAAAASUVORK5CYII=", "base64");
const preparedCli = {
  discovery: { version: "1.1.21", models: [{ id: "real-model", label: "Real" }] },
  invocation: { command: "/probe/A/agy", args: [] }, env: {},
  identity: { realpath: "/probe/A/agy", dev: "1", ino: "2", size: "3", mtimeNs: "4", ctimeNs: "5" },
};

async function writeCatalog() {
  const [{ antigravityImageMappings }, { catalogPath, defaultCatalogState, readCatalogFile }] = await Promise.all([
    import("./catalog/antigravityCatalog"), import("./catalog/catalogFileAccess"),
  ]);
  const status = { state: "ready" as const, version: "1.1.21", checkedAt: Date.now(), loginCommand: "agy", models: [],
    checks: [{ capability: "edit" as const, modelId: "auto", state: "passed" as const, version: "1.1.21", checkedAt: Date.now() }] };
  expect(catalogPath()).toBe(path.join(userDataRoot, "model-catalog.json"));
  fs.writeFileSync(catalogPath(), JSON.stringify({
    ...defaultCatalogState(),
    vendors: [{ key: "antigravity-cli", name: "Antigravity CLI", authType: "none", enabled: true, baseUrlHint: "local://antigravity" }],
    models: [{ vendorKey: "antigravity-cli", modelKey: "generate_image", labelZh: "Antigravity image", kind: "image", enabled: true,
      createdAt: new Date(0).toISOString(), updatedAt: new Date(0).toISOString() }],
    mappings: [antigravityImageMappings(status)[1]],
  }), "utf8");
  expect(readCatalogFile()).toMatchObject({ kind: "ok", raw: { vendors: [{ key: "antigravity-cli", enabled: true }] } });
}

const spent = vi.fn();
async function request(referenceImages: string[]) {
  const { runTask } = await import("./runtime");
  return runTask(...approvedSend({ vendor: "antigravity-cli", request: { kind: "image_edit", prompt: "edit once",
    extras: { modelKey: "generate_image", projectId: "project", nodeId: "node", referenceImages } } }, spent));
}

describe("runTask Antigravity media preflight", () => {
  beforeEach(async () => {
    userDataRoot = fs.mkdtempSync(path.join(os.tmpdir(), "nomi-runtime-antigravity-media-"));
    vi.stubEnv("NOMI_SETTINGS_DIR", userDataRoot);
    vi.resetModules(); vi.restoreAllMocks(); vi.clearAllMocks();
    mocks.prepareCli.mockResolvedValue(preparedCli); mocks.hasPassed.mockReturnValue(true); mocks.readEvidence.mockReturnValue([]);
    mocks.readLocal.mockReturnValue({ bytes: png, contentType: "image/png" });
    mocks.validateImage.mockResolvedValue({ mimeType: "image/png", extension: "png", width: 1, height: 1 });
    mocks.runProcess.mockResolvedValue({ text: "done", conversationId: "c", usage: {}, artifacts: [] });
    await writeCatalog();
  });
  afterEach(() => {
    fs.rmSync(userDataRoot, { recursive: true, force: true });
  });

  it("does not accept an enabled edit mapping without a passing CLI check", async () => {
    mocks.hasPassed.mockReturnValue(false);
    await expect(request(["nomi-local://asset/project/ref.png"])).rejects.toThrow("ANTIGRAVITY_TEST_REQUIRED");
    expect(mocks.hasPassed).toHaveBeenCalledWith({ capability: "edit", modelId: "auto" }, preparedCli.discovery.version);
    expect(spent).not.toHaveBeenCalled();
    expect(mocks.runProcess).not.toHaveBeenCalled();
    expect(mocks.admitted).not.toHaveBeenCalled();
  });

  it.each([
    ["file URL", ["file:///private/secret.png"], undefined],
    ["missing local asset", ["nomi-local://asset/project/missing.png"], null],
    ["more than four images", Array(5).fill("nomi-local://asset/project/ref.png"), undefined],
    ["malformed data URL", ["data:image/png;base64,%%"], undefined],
  ] as const)("rejects %s before spend, local job, trace, admission, or queued response", async (_name, refs, localResult) => {
    if (localResult === null) mocks.readLocal.mockReturnValueOnce(null);
    const jobs = await import("./tasks/localTaskJobs");
    const start = vi.spyOn(jobs.LocalTaskJobs.prototype, "start");
    await expect(request([...refs])).rejects.toThrow(/ANTIGRAVITY_(IMAGE_SOURCE_INVALID|INVALID_IMAGES)/);
    expect(spent).not.toHaveBeenCalled();
    expect(start).not.toHaveBeenCalled(); expect(mocks.runProcess).not.toHaveBeenCalled();
    expect(mocks.requested).not.toHaveBeenCalled(); expect(mocks.admitted).not.toHaveBeenCalled();
  });

  it("rejects a local reader failure before every paid or queued side effect", async () => {
    mocks.readLocal.mockImplementationOnce(() => { throw new Error("local read failed"); });
    const jobs = await import("./tasks/localTaskJobs");
    const start = vi.spyOn(jobs.LocalTaskJobs.prototype, "start");
    // 取图（electron/ai/modelImageInput.ts 的 readModelImage）读不出时，对本机 CLI 一律是同一个稳定码（2026-10-21 文本任务迁
    // pi-ai 时定的契约，界面按 antigravity.errors.invalidImage 给人话），不再把底层读盘的原话冒给用户。
    await expect(request(["nomi-local://asset/project/ref.png"])).rejects.toThrow("ANTIGRAVITY_IMAGE_SOURCE_INVALID");
    // 失败确实来自本机读图那一步（不是更早别的拒绝顶替了它）。
    expect(mocks.readLocal).toHaveBeenCalledWith("nomi-local://asset/project/ref.png", expect.anything());
    expect(spent).not.toHaveBeenCalled();
    expect(start).not.toHaveBeenCalled(); expect(mocks.runProcess).not.toHaveBeenCalled();
    expect(mocks.requested).not.toHaveBeenCalled(); expect(mocks.admitted).not.toHaveBeenCalled();
  });

  it("rejects syntactically valid data whose decoded image is invalid before every side effect", async () => {
    mocks.validateImage.mockRejectedValueOnce(new Error("ANTIGRAVITY_IMAGE_INVALID"));
    const jobs = await import("./tasks/localTaskJobs");
    const start = vi.spyOn(jobs.LocalTaskJobs.prototype, "start");
    await expect(request(["data:image/png;base64,AAAA"])).rejects.toThrow("ANTIGRAVITY_IMAGE_INVALID");
    expect(spent).not.toHaveBeenCalled();
    expect(start).not.toHaveBeenCalled(); expect(mocks.runProcess).not.toHaveBeenCalled();
    expect(mocks.requested).not.toHaveBeenCalled(); expect(mocks.admitted).not.toHaveBeenCalled();
  });

  it.each([
    ["same-count replacement", ["nomi-local://asset/project/a.png", "nomi-local://asset/project/b.png"],
      ["nomi-local://asset/project/a.png", "nomi-local://asset/project/c.png"]],
    ["reordering", ["nomi-local://asset/project/a.png", "nomi-local://asset/project/b.png"],
      ["nomi-local://asset/project/b.png", "nomi-local://asset/project/a.png"]],
  ])("rejects %s after media preflight before spend, job, trace, admission, or queued response",
    async (_name, initial, mutated) => {
      const refs = [...initial];
      mocks.prepareCli.mockImplementationOnce(async () => { refs.splice(0, refs.length, ...mutated); return preparedCli; });
      const jobs = await import("./tasks/localTaskJobs");
      const start = vi.spyOn(jobs.LocalTaskJobs.prototype, "start");
      await expect(request(refs)).rejects.toThrow("ANTIGRAVITY_PREFLIGHT_MISMATCH");
      expect(spent).not.toHaveBeenCalled();
      expect(start).not.toHaveBeenCalled(); expect(mocks.runProcess).not.toHaveBeenCalled();
      expect(mocks.requested).not.toHaveBeenCalled(); expect(mocks.admitted).not.toHaveBeenCalled();
    });

  it.each([
    ["local", "nomi-local://asset/project/ref.png"],
    ["data", `data:image/png;base64,${png.toString("base64")}`],
  ])("materializes and validates one %s image before spend, then reuses its bytes in the job", async (source, url) => {
    const jobs = await import("./tasks/localTaskJobs");
    const { prepareAntigravityMedia } = await import("./ai/antigravityMedia");
    const start = vi.spyOn(jobs.LocalTaskJobs.prototype, "start");
    let spentAtRead = -1;
    let stagedBytes: Buffer | undefined;
    mocks.readLocal.mockImplementation(() => {
      spentAtRead = spent.mock.calls.length;
      return { bytes: png, contentType: "image/png" };
    });
    mocks.runProcess.mockImplementationOnce(async (input: { capability: "edit" }, options: { preparedImages: never[] }) => {
      const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "nomi-agy-prepared-media-"));
      try { stagedBytes = (await prepareAntigravityMedia(cwd, input.capability, options.preparedImages)).snapshots[0].bytes; }
      finally { fs.rmSync(cwd, { recursive: true, force: true }); }
      return { text: "done", conversationId: "c", usage: {}, artifacts: [] };
    });
    await expect(request([url])).resolves.toMatchObject({ status: "queued" });
    await vi.waitFor(() => { expect(mocks.runProcess).toHaveBeenCalledOnce(); expect(stagedBytes).toBeDefined(); });
    if (source === "local") {
      expect(mocks.readLocal).toHaveBeenCalledOnce(); expect(spentAtRead).toBe(0);
      expect(mocks.readLocal.mock.invocationCallOrder[0]).toBeLessThan(start.mock.invocationCallOrder[0]);
    } else expect(mocks.readLocal).not.toHaveBeenCalled();
    expect(mocks.validateImage).toHaveBeenCalledOnce();
    expect(mocks.runProcess).toHaveBeenCalledWith(expect.objectContaining({ prompt: "edit once", capability: "edit" }),
      expect.objectContaining({ preparedImages: [expect.any(Object)] }));
    expect(stagedBytes).toEqual(png); expect(stagedBytes).not.toBe(png);
    expect(spent).toHaveBeenCalledOnce();
    expect(start).toHaveBeenCalledOnce(); expect(mocks.requested).toHaveBeenCalledOnce(); expect(mocks.admitted).toHaveBeenCalledOnce();
  });
});
