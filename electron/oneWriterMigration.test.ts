import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { IpcMainInvokeEvent } from "electron";

const mocks = vi.hoisted(() => ({
  handlers: new Map<string, (event: IpcMainInvokeEvent, payload?: unknown) => Promise<unknown>>(),
  showSaveDialog: vi.fn(),
  getPath: vi.fn(),
  getVersion: vi.fn(() => "0.26.0"),
  getLocale: vi.fn(() => "zh-CN"),
  buildDiagnosticsBundle: vi.fn(),
}));

vi.mock("electron", () => ({
  app: { getPath: mocks.getPath, getVersion: mocks.getVersion, getLocale: mocks.getLocale },
  dialog: { showSaveDialog: mocks.showSaveDialog },
  ipcMain: {
    handle: (name: string, handler: (event: IpcMainInvokeEvent, payload?: unknown) => Promise<unknown>) => {
      mocks.handlers.set(name, handler);
    },
    on: () => undefined,
  },
}));
vi.mock("./ipcSenderGuard", () => ({ assertTrustedSender: () => undefined, assertTrustedUiSender: () => undefined }));
vi.mock("./diagnostics/diagnosticsBundle", () => ({
  buildDiagnosticsBundle: mocks.buildDiagnosticsBundle,
  diagnosticsBundleFileName: () => "nomi-diag.zip",
}));
vi.mock("./diagnostics/diagnosticsFacts", () => ({
  collectHardwareFacts: async () => ({}),
  collectProjectSize: async () => ({}),
}));
vi.mock("./diagnostics/stallMonitor", () => ({
  getStallMonitorStatus: () => ({}),
  registerStallReportIpc: () => undefined,
}));
vi.mock("./diagnostics/stallTimeline", () => ({ readStallTimeline: () => [] }));
vi.mock("./capabilityCore/canvasReadSurfaceRuntime", () => ({
  canvasReadSurfaceRuntime: { getCommittedProjectSelection: () => null },
}));

import { writeAssetSidecarMeta } from "./assets/assetSidecar";
import { registerDiagnosticsIpc } from "./diagnostics/diagnosticsIpc";
import { canvasOpenDir, markCanvasRunOpen } from "./productionRun/canvasShotRunIndex";
import { createProductionRunService } from "./productionRun/productionRunService";
import { TerminalWriteGuarantee, readTerminalWriteFailures } from "./providerAdapter/terminalGuarantee";
import type { ProviderAdapterRun } from "./providerAdapter/types";

const tempRoots: string[] = [];
function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempRoots.push(dir);
  return dir;
}

beforeEach(() => {
  mocks.handlers.clear();
  mocks.showSaveDialog.mockReset();
  mocks.buildDiagnosticsBundle.mockReset();
});

afterEach(() => {
  vi.restoreAllMocks();
  for (const dir of tempRoots.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

describe("one-writer migration: direct writers routed through jsonFile", () => {
  it("assetSidecar preserves existing .meta byte-for-byte on ENOSPC and writes atomically", () => {
    const root = makeTempDir("nomi-one-writer-sidecar-");
    const enospc = Object.assign(new Error("ENOSPC"), { code: "ENOSPC" });
    const realWriteSync = fs.writeFileSync.bind(fs);
    const assetPath = path.join(root, "shot.png");
    const metaPath = `${assetPath}.meta`;
    const previousMeta = '{"kind":"generated","originalUrl":"https://cdn.example/1.png"}';
    fs.writeFileSync(metaPath, previousMeta, "utf8");
    const metaWriteSpy = vi.spyOn(fs, "writeFileSync").mockImplementation((file, ...rest) => {
      if (String(file) === metaPath) {
        realWriteSync(file, "{");
        throw enospc;
      }
      return realWriteSync(file, ...rest);
    });
    const metaRenameSpy = vi.spyOn(fs, "renameSync").mockImplementationOnce(() => { throw enospc; });

    writeAssetSidecarMeta(assetPath, { kind: "generated", width: 1024 });
    metaWriteSpy.mockRestore();
    metaRenameSpy.mockRestore();
    expect(fs.readFileSync(metaPath, "utf8")).toBe(previousMeta);

    writeAssetSidecarMeta(assetPath, { kind: "generated", width: 1024 });
    expect(JSON.parse(fs.readFileSync(metaPath, "utf8"))).toEqual({ kind: "generated", width: 1024 });
  });

  it("canvasShotRunIndex & terminalGuarantee compact/mark atomically without direct fs.writeFileSync", () => {
    const root = makeTempDir("nomi-one-writer-run-");
    const runId = "canvas-run-1";
    const writeSyncSpy = vi.spyOn(fs, "writeFileSync");

    markCanvasRunOpen(root, runId, "node-a");
    expect(writeSyncSpy).not.toHaveBeenCalled();
    expect(fs.readdirSync(canvasOpenDir(root)).some((name) => name.endsWith(`~${runId}.json`))).toBe(true);
    writeSyncSpy.mockRestore();

    // terminalGuarantee: failing journal compaction keeps remaining entries intact
    const journalPath = path.join(root, "provider-adapters.json.errors.jsonl");
    const entry1 = { schemaVersion: 1, runId: "r1", stage: "failed", message: "m1", recordedAt: "2027-01-02T00:00:00Z", writeError: "lock" };
    const entry2 = { schemaVersion: 1, runId: "r2", stage: "failed", message: "m2", recordedAt: "2027-01-02T00:00:00Z", writeError: "lock" };
    const initialJournal = `${JSON.stringify(entry1)}\n${JSON.stringify(entry2)}\n`;
    fs.writeFileSync(journalPath, initialJournal, "utf8");

    const enospc = Object.assign(new Error("ENOSPC"), { code: "ENOSPC" });
    const realWriteSync = fs.writeFileSync.bind(fs);
    const jWriteSpy = vi.spyOn(fs, "writeFileSync").mockImplementation((file, ...rest) => {
      if (String(file) === journalPath) {
        realWriteSync(file, "{");
        throw enospc;
      }
      return realWriteSync(file, ...rest);
    });
    const jRenameSpy = vi.spyOn(fs, "renameSync").mockImplementationOnce(() => { throw enospc; });

    const guarantee = new TerminalWriteGuarantee({
      journalPath,
      read: (id) => ({ id, stage: "certifying" } as unknown as ProviderAdapterRun),
      write: (id) => { if (id === "r2") throw new Error("still locked"); },
    });
    expect(() => guarantee.compensate()).toThrow(/ENOSPC/);
    jWriteSpy.mockRestore();
    jRenameSpy.mockRestore();
    expect(fs.readFileSync(journalPath, "utf8")).toBe(initialJournal);

    expect(guarantee.compensate()).toEqual({ repaired: ["r1"], stillFailing: ["r2"] });
    expect(readTerminalWriteFailures(journalPath).map((entry) => entry.runId)).toEqual(["r2"]);
  });

  it("diagnosticsIpc & productionRunService write atomically, preserving existing zip on ENOSPC with normal mode", async () => {
    const root = makeTempDir("nomi-one-writer-diag-");
    const targetZip = path.join(root, "diag.zip");
    const oldZip = Buffer.from("PK\x03\x04old-zip-contents");
    const newZip = Buffer.from("PK\x03\x04new-zip-contents");
    fs.writeFileSync(targetZip, oldZip);
    const refFile = path.join(root, "normal-ref.txt");
    fs.writeFileSync(refFile, "x");
    const normalMode = fs.statSync(refFile).mode & 0o777;

    mocks.getPath.mockReturnValue(root);
    mocks.showSaveDialog.mockResolvedValue({ canceled: false, filePath: targetZip });
    mocks.buildDiagnosticsBundle.mockReturnValue({ zip: newZip, manifest: { entries: [], totalBytes: newZip.length } });

    registerDiagnosticsIpc();
    const handler = mocks.handlers.get("nomi:diagnostics:export")!;
    const enospc = Object.assign(new Error("ENOSPC"), { code: "ENOSPC" });
    const realWriteSync = fs.writeFileSync.bind(fs);
    const syncSpy = vi.spyOn(fs, "writeFileSync").mockImplementation((file, ...rest) => {
      if (String(file) === targetZip) {
        realWriteSync(file, Buffer.from([1]));
        throw enospc;
      }
      return realWriteSync(file, ...rest);
    });
    const asyncWriteSpy = vi.spyOn(fs, "write").mockImplementationOnce(((...args: unknown[]) => {
      const cb = args[args.length - 1] as (err: NodeJS.ErrnoException | null) => void;
      process.nextTick(() => cb(enospc));
    }) as typeof fs.write);

    const failed = await handler({} as IpcMainInvokeEvent);
    syncSpy.mockRestore();
    asyncWriteSpy.mockRestore();
    expect(failed).toEqual({ ok: false, reason: "failed" });
    expect(fs.readFileSync(targetZip).equals(oldZip)).toBe(true);

    const ok = await handler({} as IpcMainInvokeEvent);
    expect(ok).toMatchObject({ ok: true, filePath: targetZip });
    expect(fs.readFileSync(targetZip).equals(newZip)).toBe(true);
    if (process.platform !== "win32") {
      expect(fs.statSync(targetZip).mode & 0o777).toBe(normalMode);
      expect(fs.statSync(targetZip).mode & 0o777).not.toBe(0o600);
    }

    // productionRunService.writeProjectJson via proposeScript uses atomic write (no direct fs.writeFileSync)
    const projectDir = path.join(root, "proj");
    fs.mkdirSync(projectDir, { recursive: true });
    const runRecord = {
      runId: "run-1",
      projectId: "proj-1",
      revision: 1,
      stageId: "direction",
      status: "running",
      brief: { goal: "30s ad" },
      playbook: { name: "short-film", version: 1 },
      policy: {},
      stages: [
        { stageId: "direction", status: "completed" },
        { stageId: "script", status: "running" },
      ],
      gates: [{ gateId: "gate-direction-v1", status: "approved", scope: "stage" }],
      jobs: [],
      artifacts: [],
      budget: { authorized: 0, spent: 0, currency: "CNY" },
    };
    const fakeRepo = {
      read: () => runRecord,
      readEvents: () => [],
      execute: () => ({ run: runRecord, events: [] }),
      executeBatch: () => [{ run: runRecord, events: [] }],
      list: () => [],
      create: () => runRecord,
      createGenerationDraft: () => runRecord,
    };
    const service = createProductionRunService({
      repository: fakeRepo as never,
      projectRootResolver: () => projectDir,
      requestRenderer: async () => ({ content: "# Scene 1\nRain falls on neon streets." }),
    });
    const prodWriteSyncSpy = vi.spyOn(fs, "writeFileSync");
    await service.proposeScript(runRecord as never);
    expect(prodWriteSyncSpy).not.toHaveBeenCalled();
    const writtenFiles = fs.readdirSync(path.join(projectDir, ".nomi", "runs", "run-1"));
    expect(writtenFiles.some((name) => name.endsWith(".json"))).toBe(true);
  });
});
