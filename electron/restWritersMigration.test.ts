import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { IpcMainInvokeEvent } from "electron";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const ipcMocks = vi.hoisted(() => ({
  handlers: new Map<string, (event: IpcMainInvokeEvent, payload?: unknown) => Promise<unknown>>(),
  issued: null as null | { binding: { projectId: string }; assertCurrent: () => void },
}));

vi.mock("electron", () => ({
  ipcMain: {
    handle: (channel: string, handler: (event: IpcMainInvokeEvent, payload?: unknown) => Promise<unknown>) => {
      ipcMocks.handlers.set(channel, handler);
    },
    on: () => undefined,
  },
}));
vi.mock("./ipcSenderGuard", () => ({ assertTrustedUiSender: () => undefined }));
vi.mock("./browser/overlay/browserViewOverlay", () => ({ getOwnerWindowForSender: () => ({}) }));
vi.mock("./assets/windowProjectCapture", () => ({ issueWindowProject: () => ipcMocks.issued }));
vi.mock("./export/renderFilm", () => ({
  renderFilm: async () => ({ relativePath: "exports/out.mp4", absolutePath: "/tmp/out.mp4", size: 42 }),
  asExportFailure: async (err: unknown) => err,
}));
vi.mock("./export/renderManifestInput", () => ({
  readRenderManifest: async (raw: unknown) => ({
    manifest: raw,
    textImages: [{ path: "t1.png", png: Buffer.from("png") }],
  }),
  profileWithAudio: (profile: unknown) => profile,
}));
vi.mock("./export/exportAssetProbe", () => ({
  probeExportAssets: async ({ manifest }: { manifest: { assets: Record<string, unknown> } }) => ({
    assets: manifest.assets,
    anyHasAudio: false,
  }),
}));
vi.mock("./export/ffmpegFiltergraph", () => ({
  compileFfmpegFiltergraph: () => ({ filterComplex: "", audioExpected: false }),
}));
vi.mock("./export/exportManifest", () => ({
  assertValidManifest: () => undefined,
}));

import { buildWorld, type World } from "../tests/world";
import { laneUnsentPath, openLaneUnsentStore } from "./agentLane/laneUnsentStore";
import { readLaneWorkspaceSelection, writeLaneWorkspaceSelection } from "./agentLane/laneWorkspaceSelection";
import { registerBrowserPromptExtractionSettingsIpc } from "./browser/settings/browserPromptExtractionSettings";
import { ensureToken } from "./capabilityCore/security";
import { resolveCodexGeneratedImage } from "./catalog/codexCli";
import { configBackupPath } from "./configFileStore";
import { MobileBridgeServer } from "./director/mobileBridgeServer";
import { ExportJobStore } from "./export/exportJobStore";
import { executeProductionRunExport } from "./export/exportJobs";
import { relocateDraft } from "./export/jianying/jianyingDraft";
import type { ExportJobSnapshot } from "./export/exportJobManager";
import { projectDirById } from "./projects/repository";
import { ProviderAdapterStore } from "./providerAdapter/store";
import type { ProviderAdapterRun } from "./providerAdapter/types";
import { buildSkillPackage, writeSkillImport } from "./skills/skillPackage";
import {
  configureVendorBaseFallback,
  maybeResolveVendorBase,
  resetVendorBaseFallbackForTests,
} from "./vendor/vendorBaseFallback";

const tempRoots: string[] = [];
const worlds: Array<{ world: World; restore: () => void }> = [];
const liveServers: MobileBridgeServer[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempRoots.push(dir);
  return dir;
}

function makeWorldWithProject(): { projectId: string; projectDir: string } {
  const world = buildWorld({ builtinSeeds: false, projects: [{ name: "RestWritersTest" }] });
  const restore = world.activate();
  worlds.push({ world, restore });
  const project = world.projects[0] as { id: string };
  const projectDir = projectDirById(project.id)!;
  return { projectId: project.id, projectDir };
}

beforeEach(() => {
  ipcMocks.handlers.clear();
  ipcMocks.issued = null;
});

afterEach(async () => {
  await Promise.all(liveServers.splice(0).map((server) => server.stop()));
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  resetVendorBaseFallbackForTests();
  for (const entry of worlds.splice(0)) {
    entry.restore();
    entry.world.cleanup();
  }
  for (const dir of tempRoots.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

describe("rest-writers migration: atomic writes, backups, and permissions", () => {
  it("vendorBaseFallback and skillPackage write atomically via configFileStore/jsonFile without truncating on ENOSPC", async () => {
    const root = makeTempDir("nomi-rest-writers-cfg-");
    const enospc = Object.assign(new Error("ENOSPC"), { code: "ENOSPC" });

    // 1) vendorBaseFallback: ENOSPC mid-write preserves previous overrides byte-for-byte; success rotates .bak.json
    const overridesFile = path.join(root, "vendor-fallback-test.json");
    configureVendorBaseFallback(overridesFile, { restoreDelayMs: 9_999_999 });

    const connectFail = Object.assign(new TypeError("fetch failed"), {
      cause: Object.assign(new Error("UND_ERR_CONNECT_TIMEOUT"), { code: "UND_ERR_CONNECT_TIMEOUT" }),
    });
    vi.stubGlobal("fetch", vi.fn(async (url: string | URL) => {
      if (String(url).startsWith("https://api.aiuxu.com")) {
        return new Response(JSON.stringify({ error: { type: "apimart_error" } }), { status: 401 });
      }
      throw connectFail;
    }));
    await maybeResolveVendorBase("https://api.apimart.ai/v1/models", connectFail);
    const previousOverrides = fs.readFileSync(overridesFile, "utf8");
    expect(JSON.parse(previousOverrides).overrides.apimart).toBe("https://api.aiuxu.com");

    resetVendorBaseFallbackForTests();
    configureVendorBaseFallback(overridesFile, { restoreDelayMs: 9_999_999 });
    vi.stubGlobal("fetch", vi.fn(async (url: string | URL) => {
      if (String(url).startsWith("https://api.apib.ai")) {
        return new Response(JSON.stringify({ error: { type: "apimart_error" } }), { status: 401 });
      }
      throw connectFail;
    }));

    const realWriteSync = fs.writeFileSync.bind(fs);
    const vbfWriteSpy = vi.spyOn(fs, "writeFileSync").mockImplementation((file, ...rest) => {
      if (String(file) === overridesFile) {
        realWriteSync(file, "{");
        throw enospc;
      }
      return realWriteSync(file, ...rest);
    });
    const vbfRenameSpy = vi.spyOn(fs, "renameSync").mockImplementationOnce(() => {
      throw enospc;
    });

    await maybeResolveVendorBase("https://api.apimart.ai/v1/models", connectFail);
    vbfWriteSpy.mockRestore();
    vbfRenameSpy.mockRestore();
    expect(fs.readFileSync(overridesFile, "utf8")).toBe(previousOverrides);

    // Succeeding write updates overrides and keeps previous version in .bak.json
    resetVendorBaseFallbackForTests();
    configureVendorBaseFallback(overridesFile, { restoreDelayMs: 9_999_999 });
    await maybeResolveVendorBase("https://api.apimart.ai/v1/models", connectFail);
    expect(JSON.parse(fs.readFileSync(overridesFile, "utf8")).overrides.apimart).toBe("https://api.apib.ai");
    expect(fs.readFileSync(configBackupPath(overridesFile), "utf8")).toBe(previousOverrides);

    // 2) skillPackage.writeSkillImport: ENOSPC leaves no truncated SKILL.md on disk; success writes cleanly
    const skillsRoot = path.join(root, "skills");
    const pkg = buildSkillPackage("my-skill", { "SKILL.md": "---\nname: my-skill\n---\n\n# Body\n" }, 1);
    const expectedSkillMd = path.join(fs.realpathSync(root), "skills", "my-skill", "SKILL.md");

    const skillWriteSpy = vi.spyOn(fs, "writeFileSync").mockImplementation((file, ...rest) => {
      if (String(file) === expectedSkillMd) {
        realWriteSync(file, "---");
        throw enospc;
      }
      return realWriteSync(file, ...rest);
    });
    const skillRenameSpy = vi.spyOn(fs, "renameSync").mockImplementationOnce(() => {
      throw enospc;
    });

    expect(() => writeSkillImport(skillsRoot, pkg)).toThrow(/ENOSPC/);
    skillWriteSpy.mockRestore();
    skillRenameSpy.mockRestore();
    expect(fs.existsSync(expectedSkillMd)).toBe(false);

    fs.rmSync(path.join(skillsRoot, "my-skill"), { recursive: true, force: true });
    const imported = writeSkillImport(skillsRoot, pkg);
    expect(fs.readFileSync(path.join(imported.dir, "SKILL.md"), "utf8")).toBe(pkg.files["SKILL.md"]);
  });

  it("browserPromptExtractionSettings, laneUnsentStore, laneWorkspaceSelection, and providerAdapter/store rotate .bak.json backups before overwrite", async () => {
    const { projectId, projectDir } = makeWorldWithProject();

    // 1) browserPromptExtractionSettings
    registerBrowserPromptExtractionSettingsIpc();
    ipcMocks.issued = { binding: { projectId }, assertCurrent: () => undefined };
    const writeHandler = ipcMocks.handlers.get("browser:prompt-extraction-settings:write")!;
    const event = { sender: {} } as IpcMainInvokeEvent;
    await writeHandler(event, { settings: { mode: "first" } });
    await writeHandler(event, { settings: { mode: "second" } });
    const promptSettingsPath = path.join(projectDir, ".nomi", "browser-prompt-extraction.json");
    expect(JSON.parse(fs.readFileSync(promptSettingsPath, "utf8"))).toEqual({ mode: "second" });
    expect(JSON.parse(fs.readFileSync(configBackupPath(promptSettingsPath), "utf8"))).toEqual({ mode: "first" });

    // 2) laneUnsentStore
    const unsentStore = openLaneUnsentStore(projectDir);
    unsentStore.saveClient({ composer: { text: "draft-1" }, drafts: [] });
    await unsentStore.flush();
    unsentStore.saveClient({ composer: { text: "draft-2" }, drafts: [] });
    await unsentStore.flush();
    const unsentFile = laneUnsentPath(projectDir);
    expect(JSON.parse(fs.readFileSync(unsentFile, "utf8")).composer).toEqual({ text: "draft-2" });
    expect(JSON.parse(fs.readFileSync(configBackupPath(unsentFile), "utf8")).composer).toEqual({ text: "draft-1" });
    // Clearing to empty removes both the file and its .bak.json
    unsentStore.saveClient({ composer: null, drafts: [] });
    await unsentStore.flush();
    expect(fs.existsSync(unsentFile)).toBe(false);
    expect(fs.existsSync(configBackupPath(unsentFile))).toBe(false);

    // 3) laneWorkspaceSelection
    const selectionFile = path.join(projectDir, ".nomi", "agent-workspace.json");
    writeLaneWorkspaceSelection(projectDir, { laneName: "lane-a", sessionId: "sess-1" });
    writeLaneWorkspaceSelection(projectDir, { laneName: "lane-b", sessionId: "sess-2" });
    expect(readLaneWorkspaceSelection(projectDir)).toEqual({ laneName: "lane-b", sessionId: "sess-2" });
    expect(JSON.parse(fs.readFileSync(configBackupPath(selectionFile), "utf8"))).toEqual({ laneName: "lane-a", sessionId: "sess-1" });

    // 4) ProviderAdapterStore
    const adapterDir = makeTempDir("nomi-rest-writers-adapter-");
    const adapterFile = path.join(adapterDir, "provider-adapters.json");
    const adapterStore = new ProviderAdapterStore(adapterFile);
    const run: ProviderAdapterRun = {
      id: "run-1",
      vendorKey: "example",
      vendorName: "Example",
      connectionFingerprint: "fp",
      selectedModelKeys: ["m1"],
      stage: "queued",
      repairAttempt: 0,
      models: [],
      sourceUrls: [],
      createdAt: "2027-01-02T00:00:00.000Z",
      updatedAt: "2027-01-02T00:00:00.000Z",
    };
    adapterStore.upsertRun(run);
    adapterStore.updateRun("run-1", (current) => ({ ...current, stage: "testing" }));
    expect(JSON.parse(fs.readFileSync(adapterFile, "utf8")).runs[0].stage).toBe("testing");
    expect(JSON.parse(fs.readFileSync(configBackupPath(adapterFile), "utf8")).runs[0].stage).toBe("queued");
  });

  it("exportJobStore, exportJobs, jianyingDraft, mobileBridgeServer, security, and codexCli write atomically with 0600 on auth/pairing and zero .bak in JianYing drafts", async () => {
    const root = makeTempDir("nomi-rest-writers-export-");
    const enospc = Object.assign(new Error("ENOSPC"), { code: "ENOSPC" });
    const realWriteSync = fs.writeFileSync.bind(fs);
    const realWriteAsync = fs.promises.writeFile.bind(fs.promises);

    // 1) ExportJobStore: ENOSPC preserves existing job.json byte-for-byte
    const jobStore = new ExportJobStore();
    const jobDir = path.join(root, ".nomi", "jobs", "job-1");
    const snap: ExportJobSnapshot = {
      id: "job-1",
      projectId: "p1",
      projectIdentity: { projectId: "p1", immutableProjectUuid: "u1", projectGeneration: 1, canonicalRootDigest: "d1" },
      projectDir: root,
      jobDir,
      manifest: {
        version: 1,
        projectId: "p1",
        createdAt: "2027-01-02T00:00:00.000Z",
        timeline: { fps: 30, durationFrames: 30, range: { startFrame: 0, endFrame: 30 }, tracks: [] },
        profile: { preset: "publish", container: "mp4", videoCodec: "h264", audioCodec: "none", audioMode: "mute", width: 1920, height: 1080, fps: 30, pixelFormat: "yuv420p", quality: "standard" },
        assets: {},
        execution: { backend: "webm" },
      },
      manifestIntegrity: "canonical",
      status: "queued",
      progress: { ratio: 0, stage: "queued", message: "Queued" },
      cancelled: false,
      createdAt: "2027-01-02T00:00:00.000Z",
      updatedAt: "2027-01-02T00:00:00.000Z",
    };
    jobStore.create(snap);
    const jobFile = path.join(jobDir, "job.json");
    const previousJob = fs.readFileSync(jobFile, "utf8");
    const jobWriteSpy = vi.spyOn(fs, "writeFileSync").mockImplementation((file, ...rest) => {
      if (String(file) === jobFile) { realWriteSync(file, "{"); throw enospc; }
      return realWriteSync(file, ...rest);
    });
    const jobRenameSpy = vi.spyOn(fs, "renameSync").mockImplementationOnce(() => { throw enospc; });
    expect(() => jobStore.save({ ...snap, status: "encoding" })).toThrow(/ENOSPC/);
    jobWriteSpy.mockRestore();
    jobRenameSpy.mockRestore();
    expect(fs.readFileSync(jobFile, "utf8")).toBe(previousJob);

    // 2) exportJobs.executeProductionRunExport: ENOSPC preserves existing manifest.json byte-for-byte
    const { projectId, projectDir } = makeWorldWithProject();
    const runDir = path.join(projectDir, ".nomi", "runs", "run-export-1");
    fs.mkdirSync(runDir, { recursive: true });
    const runManifestPath = path.join(runDir, "manifest.json");
    const previousRunManifest = '{"previous":true}\n';
    fs.writeFileSync(runManifestPath, previousRunManifest, "utf8");
    const exportWriteSpy = vi.spyOn(fs.promises, "writeFile").mockImplementation(async (file, ...rest) => {
      if (String(file) === runManifestPath) { await realWriteAsync(file, "{"); throw enospc; }
      return realWriteAsync(file, ...rest);
    });
    const exportAsyncWriteSpy = vi.spyOn(fs, "write").mockImplementationOnce(((...args: unknown[]) => {
      const cb = args[args.length - 1] as (err: NodeJS.ErrnoException | null) => void;
      process.nextTick(() => cb(enospc));
    }) as typeof fs.write);
    await expect(executeProductionRunExport({
      projectId,
      runId: "run-export-1",
      outputName: "out",
      manifest: {
        version: 1,
        projectId,
        createdAt: "2027-01-02T00:00:00.000Z",
        timeline: { fps: 30, durationFrames: 30, range: { startFrame: 0, endFrame: 30 }, tracks: [] },
        profile: { preset: "publish", container: "mp4", videoCodec: "h264", audioCodec: "none", audioMode: "mute", width: 1920, height: 1080, fps: 30, pixelFormat: "yuv420p", quality: "standard" },
        assets: {},
        clipNames: {},
        execution: { backend: "ffmpeg" },
      },
    })).rejects.toThrow(/ENOSPC/);
    exportWriteSpy.mockRestore();
    exportAsyncWriteSpy.mockRestore();
    expect(fs.readFileSync(runManifestPath, "utf8")).toBe(previousRunManifest);

    // 3) jianyingDraft.relocateDraft: ENOSPC preserves draft_info.json byte-for-byte; success leaves zero .bak/.tmp files
    const stagingRoot = path.join(root, "jy-work");
    const stagedDraft = path.join(stagingRoot, "draft-1");
    const finalDraft = path.join(root, "jy-final", "draft-1");
    fs.mkdirSync(stagedDraft, { recursive: true });
    const draftInfoPath = path.join(stagedDraft, "draft_info.json");
    const previousDraftInfo = JSON.stringify({ path: path.join(stagedDraft, "assets", "a.mp4") });
    fs.writeFileSync(draftInfoPath, previousDraftInfo, "utf8");
    const jyWriteSpy = vi.spyOn(fs.promises, "writeFile").mockImplementation(async (file, ...rest) => {
      if (String(file) === draftInfoPath) { await realWriteAsync(file, "{"); throw enospc; }
      return realWriteAsync(file, ...rest);
    });
    const jyAsyncWriteSpy = vi.spyOn(fs, "write").mockImplementationOnce(((...args: unknown[]) => {
      const cb = args[args.length - 1] as (err: NodeJS.ErrnoException | null) => void;
      process.nextTick(() => cb(enospc));
    }) as typeof fs.write);
    await expect(relocateDraft(stagedDraft, stagingRoot, finalDraft)).rejects.toThrow(/ENOSPC/);
    jyWriteSpy.mockRestore();
    jyAsyncWriteSpy.mockRestore();
    expect(fs.readFileSync(draftInfoPath, "utf8")).toBe(previousDraftInfo);

    await relocateDraft(stagedDraft, stagingRoot, finalDraft);
    expect(JSON.parse(fs.readFileSync(draftInfoPath, "utf8")).path).toBe(path.join(finalDraft, "assets", "a.mp4"));
    const draftFiles = fs.readdirSync(stagedDraft);
    expect(draftFiles.some((name) => name.includes(".bak") || name.endsWith(".tmp"))).toBe(false);

    // 4) mobileBridgeServer: cert cache is 0600 on POSIX and ENOSPC preserves existing cert file byte-for-byte
    const certDir = path.join(root, "mobile-cert");
    const certFile = path.join(certDir, "director-mobile-cert.json");
    fs.mkdirSync(certDir, { recursive: true });
    const staleCert = JSON.stringify({ key: "old-key", cert: "old-cert", ips: "0.0.0.0" });
    fs.writeFileSync(certFile, staleCert, { encoding: "utf8", mode: 0o600 });
    const certWriteSpy = vi.spyOn(fs, "writeFileSync").mockImplementation((file, ...rest) => {
      if (String(file) === certFile) { realWriteSync(file, "{"); throw enospc; }
      return realWriteSync(file, ...rest);
    });
    const certAsyncWriteSpy = vi.spyOn(fs, "write").mockImplementationOnce(((...args: unknown[]) => {
      const cb = args[args.length - 1] as (err: NodeJS.ErrnoException | null) => void;
      process.nextTick(() => cb(enospc));
    }) as typeof fs.write);
    const serverFail = new MobileBridgeServer(() => {}, { secure: true, certDir, host: "127.0.0.1", pingIntervalMs: 10_000 });
    liveServers.push(serverFail);
    serverFail.grantConsent();
    await serverFail.start();
    await serverFail.stop();
    certWriteSpy.mockRestore();
    certAsyncWriteSpy.mockRestore();
    expect(fs.readFileSync(certFile, "utf8")).toBe(staleCert);

    const serverOk = new MobileBridgeServer(() => {}, { secure: true, certDir, host: "127.0.0.1", pingIntervalMs: 10_000 });
    liveServers.push(serverOk);
    serverOk.grantConsent();
    await serverOk.start();
    await serverOk.stop();
    if (process.platform !== "win32") {
      expect(fs.statSync(certFile).mode & 0o777).toBe(0o600);
    }

    // 5) capabilityCore/security.ensureToken: ENOSPC leaves no truncated token file; success writes 0600
    const capDir = path.join(root, "cap-core");
    vi.stubEnv("NOMI_CAPABILITY_DIR", capDir);
    const tokenFile = path.join(capDir, "token");
    const tokenWriteSpy = vi.spyOn(fs, "writeFileSync").mockImplementation((file, ...rest) => {
      if (String(file) === tokenFile) { realWriteSync(file, "half"); throw enospc; }
      return realWriteSync(file, ...rest);
    });
    const tokenRenameSpy = vi.spyOn(fs, "renameSync").mockImplementationOnce(() => { throw enospc; });
    expect(() => ensureToken()).toThrow(/ENOSPC/);
    tokenWriteSpy.mockRestore();
    tokenRenameSpy.mockRestore();
    expect(fs.existsSync(tokenFile)).toBe(false);

    const token = ensureToken();
    expect(fs.readFileSync(tokenFile, "utf8")).toBe(token);
    if (process.platform !== "win32") {
      expect(fs.statSync(tokenFile).mode & 0o777).toBe(0o600);
    }

    // 6) codexCli: ENOSPC preserves existing staged output PNG byte-for-byte
    const codexHome = path.join(root, "codex-home");
    vi.stubEnv("CODEX_HOME", codexHome);
    const jobsDir = path.join(codexHome, "nomi_image_jobs");
    fs.mkdirSync(jobsDir, { recursive: true });
    const stagedPng = path.join(jobsDir, "job-codex-1-output.png");
    const previousPng = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4, 5, 6]);
    fs.writeFileSync(stagedPng, previousPng);
    const newPng = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 9, 9, 9, 9, 9, 9, 9, 9, 9, 9, 9, 9, 9, 9, 9, 9, 9, 9]);
    const stdout = `${JSON.stringify({ type: "image_generation_end", result: newPng.toString("base64") })}\n`;
    const codexWriteSpy = vi.spyOn(fs, "writeFileSync").mockImplementation((file, ...rest) => {
      if (String(file) === stagedPng) { realWriteSync(file, Buffer.from([0x89])); throw enospc; }
      return realWriteSync(file, ...rest);
    });
    const codexRenameSpy = vi.spyOn(fs, "renameSync").mockImplementationOnce(() => { throw enospc; });
    expect(() => resolveCodexGeneratedImage({ jobId: "job-codex-1", threadId: "", stdout, startedAt: 0 })).toThrow(/ENOSPC/);
    codexWriteSpy.mockRestore();
    codexRenameSpy.mockRestore();
    expect(fs.readFileSync(stagedPng).equals(previousPng)).toBe(true);
  });
});
