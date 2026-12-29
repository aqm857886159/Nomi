import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, expectTypeOf, it, vi } from "vitest";
import { ipcMain, type IpcMainInvokeEvent } from "electron";
import type { DesktopBridge } from "../../src/desktop/bridge";
import type { WorkspaceOpenInspection, WorkspaceSyncInspection } from "../shared/workspaceSyncContracts";
import type { ProjectContentCommand, ProjectViewportsCommand } from "../shared/contracts/projectSave";
import * as senderGuard from "../ipcSenderGuard";
import { rendererCreate } from "../projects/__tests__/rendererCreate";
import { saveProject } from "../projects/repository";
import { readProjectForOpening } from "../projects/projectOpenRead";
import * as syncBaseline from "./workspaceSyncBaseline";

import { createWorkspaceProject, createWorkspaceProjectAsync, readWorkspaceProjectAsync, saveWorkspaceProject } from "./workspaceRepository";
import { workspaceProjectFile, workspaceProjectOriginalFile } from "./workspacePaths";
import { withWorkspaceManifestStagedTransaction } from "./workspaceManifestTransaction";
import { inspectProjectsSyncBatch, registerWorkspaceSyncIpc } from "./workspaceSyncIpc";
import { inspectWorkspaceSync } from "./workspaceSync";
import { readWorkspaceSyncBaseline, writeWorkspaceSyncBaselineAsync } from "./workspaceSyncBaseline";

const dirs: string[] = [];
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

function setup() {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "nomi-save-restart-"));
  dirs.push(base);
  const root = path.join(base, "project");
  const deps = { settingsRoot: path.join(base, "local"), defaultProjectsRoot: base };
  const { id } = createWorkspaceProject({ rootPath: root, record: { name: "cut", payload: { cut: 0 } } }, deps);
  const manifest = workspaceProjectFile(root);
  const baseline = path.join(deps.settingsRoot, "workspace-sync-baseline.json");
  const inspect = async (settingsRoot = deps.settingsRoot) =>
    (await inspectProjectsSyncBatch(settingsRoot, [id], { rootPathOf: () => root }))[id]!;
  const read = () => JSON.parse(fs.readFileSync(manifest, "utf8"));
  const replace = (value: unknown) => withWorkspaceManifestStagedTransaction(root, (tx) => {
    tx.replaceJson(tx.manifestPath, value);
  });
  const interrupt = async (change: ProjectContentCommand | ProjectViewportsCommand) => {
    const old = fs.readFileSync(manifest);
    // Fail opening only the acknowledgement temp file. The real project and preparation have already landed.
    const open = fs.open.bind(fs);
    const interrupted = vi.spyOn(fs, "open").mockImplementation(((...args: unknown[]) => {
      if (String(args[0]).startsWith(path.join(deps.settingsRoot, ".workspace-sync-baseline.json."))
        && !fs.readFileSync(manifest).equals(old)) {
        const callback = args.at(-1) as (error: Error) => void;
        return process.nextTick(callback, Object.assign(new Error("interrupted before acknowledgement"), { code: "ENOSPC" }));
      }
      return (open as (...values: unknown[]) => void)(...args);
    }) as typeof fs.open);
    try {
      const saved = await saveWorkspaceProject(id, change, deps);
      expect(saved.revision).toBe(read().revision ?? 0);
      expect(fs.readFileSync(manifest).equals(old)).toBe(false);
    } finally {
      interrupted.mockRestore();
    }
    expect(readWorkspaceSyncBaseline(deps.settingsRoot, id, root)?.pending?.revision).toBe(read().revision ?? 0);
  };
  return { base, root, deps, id, manifest, baseline, inspect, read, replace, interrupt };
}

function beforeStage(target: string, observe: () => void | Promise<void>) {
  const prefix = path.join(path.dirname(target), `.${path.basename(target)}.`);
  const open = fs.open.bind(fs) as (...args: unknown[]) => void;
  vi.spyOn(fs, "open").mockImplementation(((...args: unknown[]) => {
    if (!String(args[0]).startsWith(prefix)) return open(...args);
    void Promise.resolve().then(observe).then(() => open(...args), args.at(-1) as (error: Error) => void);
  }) as typeof fs.open);
}

describe("desktop foreground reads", () => {
  // readFileSync(path) 可直接读取。先 openSync 再按 fd 读则只有打开时带路径。
  function observeSyncReads(control: string) {
    const direct = new Set<string>();
    const opened = new Set<string>();
    const read = fs.readFileSync.bind(fs);
    const open = fs.openSync.bind(fs);
    vi.spyOn(fs, "readFileSync").mockImplementation((...args) => {
      if (typeof args[0] !== "number") direct.add(String(args[0]));
      return read(...args);
    });
    vi.spyOn(fs, "openSync").mockImplementation((file, flags, mode) => {
      const readable = typeof flags === "number"
        ? (flags & fs.constants.O_WRONLY) === 0
        : flags.startsWith("r") || flags.includes("+");
      if (readable) opened.add(String(file));
      return open(file, flags, mode);
    });

    // 用本例已落盘的表逐一校准，再开始观察。写入时的只写打开不算读取。
    fs.readFileSync(control, "utf8");
    expect(direct.has(control)).toBe(true);
    opened.clear();
    fs.closeSync(fs.openSync(control, fs.constants.O_RDONLY));
    expect(opened.has(control)).toBe(true);
    direct.clear();
    opened.clear();
    return (...files: string[]) => {
      for (const file of files) {
        expect(direct.has(file), file).toBe(false);
        expect(opened.has(file), file).toBe(false);
      }
    };
  }

  function fixture() {
    const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "nomi-foreground-")));
    dirs.push(base);
    const settings = path.join(base, "settings");
    vi.stubEnv("NOMI_SETTINGS_DIR", settings);
    vi.stubEnv("NOMI_PROJECTS_DIR", path.join(base, "projects"));
    return {
      registry: path.join(settings, "recent-workspaces.json"),
      baseline: path.join(settings, "workspace-sync-baseline.json"),
    };
  }

  it("R185-F checks ready cards through the batch IPC without synchronous registry or baseline reads", async () => {
    const { registry, baseline } = fixture();
    const { id } = await rendererCreate({ name: "Batch" });
    const handle = vi.spyOn(ipcMain, "handle").mockImplementation(() => undefined);
    vi.spyOn(senderGuard, "assertTrustedSender").mockImplementation(() => undefined);
    const readProject = vi.fn();
    registerWorkspaceSyncIpc({ readProject });
    const inspect = handle.mock.calls.find(([name]) => name === "nomi:workspace:sync-inspect-many")![1];
    const expectNoSyncReads = observeSyncReads(registry);
    const read = fsp.readFile.bind(fsp);
    let registryReads = 0;
    vi.spyOn(fsp, "readFile").mockImplementation((...args) => {
      if (args[0] === registry) registryReads++;
      return read(...args);
    });
    await expect(inspect({} as IpcMainInvokeEvent, [id, id])).resolves.toMatchObject({ [id]: { status: "ready" } });
    expectNoSyncReads(registry, baseline);
    expect(registryReads).toBe(1);
    expect(readProject).not.toHaveBeenCalled();
  });

  it("R185-F two cards starting together share one async table read, the queued card needs fresh evidence", async () => {
    const { baseline } = fixture();
    const first = await rendererCreate({ name: "A" });
    const second = await rendererCreate({ name: "B" });
    const queued = await rendererCreate({ name: "C" });
    const roots = new Map([first, second, queued].map(project => [project.id, project.lastKnownRootPath] as const));
    const table = JSON.parse(fs.readFileSync(baseline, "utf8"));
    expect(table.projects[queued.id].nativeInstance).toMatch(/^[a-f0-9]{64}$/);
    const expectNoSyncReads = observeSyncReads(baseline);
    const read = fs.readFile.bind(fs);
    let tableReads = 0;
    vi.spyOn(fs, "readFile").mockImplementation((...args) => {
      if (args[0] === baseline) tableReads++;
      return read(...args);
    });
    const stats = vi.spyOn(fs, "lstatSync");
    let replaced = false;
    const result = await inspectProjectsSyncBatch(path.dirname(baseline), [...roots.keys()], {
      concurrency: 2,
      rootPathOf: id => roots.get(id) ?? null,
      inspect: async (...args) => {
        if (!replaced) {
          replaced = true;
          table.projects[queued.id].nativeInstance = table.projects[first.id].nativeInstance;
          fs.writeFileSync(baseline, JSON.stringify(table));
        }
        return inspectWorkspaceSync(...args);
      },
    });
    expect(result[first.id]?.status).toBe("ready");
    expect(result[second.id]?.status).toBe("ready");
    expect(result[queued.id]).toBeNull();
    expectNoSyncReads(baseline);
    expect(tableReads).toBe(2);
    const targets = new Set([...roots.values()].flatMap(root => [path.dirname(root), root, path.join(root, ".nomi")]));
    expect(stats.mock.calls.filter(([file]) => targets.has(String(file)))).toHaveLength(0);
  });

  it("R185-F opens an observed native directory without probing it twice, still distinguishes an offline folder", async () => {
    const { registry } = fixture();
    const { id, lastKnownRootPath: root } = await rendererCreate({ name: "A" });
    const deps = { settingsRoot: path.dirname(registry) };
    const access = fs.promises.access.bind(fs.promises);
    let rootChecks = 0;
    vi.spyOn(fs.promises, "access").mockImplementation((file, mode) => {
      if (file === root) rootChecks++;
      return access(file, mode);
    });
    await expect(readWorkspaceProjectAsync(id, deps)).resolves.toMatchObject({ id });
    expect(rootChecks).toBe(0);
    await fs.promises.access(root);
    expect(rootChecks).toBe(1);
    fs.renameSync(root, root + "-offline");
    await expect(readWorkspaceProjectAsync(id, deps)).resolves.toBeNull();
    expect(fs.existsSync(root)).toBe(false);
  });

  it("R185-V2 same-path substitution cannot claim either fingerprint, the original still opens", async () => {
    const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "nomi-instance-")));
    dirs.push(base);
    const settingsRoot = path.join(base, "settings");
    const deps = { settingsRoot, defaultProjectsRoot: path.join(base, "projects") };
    const root = path.join(deps.defaultProjectsRoot, "Film");
    const origin = { source: "native" as const, nativeRootPath: deps.defaultProjectsRoot };
    const { id } = await createWorkspaceProjectAsync({ rootPath: root, record: { name: "Film", payload: { cut: 1 } }, origin }, deps);
    const registry = path.join(settingsRoot, "recent-workspaces.json");
    const baseline = path.join(settingsRoot, "workspace-sync-baseline.json");
    const state = JSON.parse(fs.readFileSync(baseline, "utf8"));
    const entry = state.projects[id];
    entry.pending = { revision: entry.revision + 1, contentHash: "b".repeat(64) };
    fs.writeFileSync(baseline, JSON.stringify(state));
    const original = root + "-original";
    fs.renameSync(root, original);
    // Replace only the outer directory. Keep even the original .nomi instance and all owner-written bytes.
    fs.mkdirSync(root);
    fs.renameSync(path.join(original, ".nomi"), path.join(root, ".nomi"));
    const before = [registry, baseline].map(file => fs.readFileSync(file));
    await expect(readWorkspaceProjectAsync(id, deps)).rejects.toThrow("Workspace folder changed");
    await expect(createWorkspaceProjectAsync({ rootPath: root, record: { name: "Copy" } }, deps))
      .rejects.toThrow("Workspace folder changed");
    expect([registry, baseline].map(file => fs.readFileSync(file))).toEqual(before);
    fs.renameSync(path.join(root, ".nomi"), path.join(original, ".nomi"));
    fs.renameSync(root, root + "-empty");
    fs.renameSync(original, root);
    await expect(readWorkspaceProjectAsync(id, deps)).resolves.toMatchObject({ id, payload: { cut: 1 } });
    expect(readWorkspaceSyncBaseline(settingsRoot, id, root)).toMatchObject({
      revision: entry.revision, contentHash: entry.contentHash, pending: entry.pending,
    });
    expect([registry, baseline].map(file => fs.readFileSync(file))).toEqual(before);
  });

  it("creates an auto-named draft without synchronous registry or initial identity reads", async () => {
    const { registry, baseline } = fixture();
    await rendererCreate({ name: "Film" });
    const expectNoSyncReads = observeSyncReads(registry);
    const created = await rendererCreate({ name: "Film", autoName: true, draft: true });
    expect(created.name).toBe("Film (2)");
    const root = created.lastKnownRootPath;
    expectNoSyncReads(registry, baseline, path.join(root, "project.json"),
      path.join(root, ".nomi", "project.json"), path.join(root, ".nomi", "project.backup.json"));
    expect(JSON.parse(fs.readFileSync(workspaceProjectFile(root), "utf8")))
      .toMatchObject({ id: created.id, name: "Film (2)", draft: true, autoName: true });
  });

  function libraryChecks() {
    const handle = vi.spyOn(ipcMain, "handle").mockImplementation(() => undefined);
    vi.spyOn(senderGuard, "assertTrustedSender").mockImplementation(() => undefined);
    registerWorkspaceSyncIpc({ readProject: vi.fn() });
    const inspect = handle.mock.calls.find(([name]) => name === "nomi:workspace:sync-inspect")![1];
    const batch = handle.mock.calls.find(([name]) => name === "nomi:workspace:sync-inspect-many")![1];
    const click = (projectId: string) => inspect({} as IpcMainInvokeEvent, { projectId, adopt: false });
    return { click, batch };
  }

  function publishRevisionInChild(
    deps: { settingsRoot: string; defaultProjectsRoot: string },
    targets: { id: string; root: string; saveView?: boolean }[],
    revision = 1,
  ) {
    const child = spawnSync(process.execPath, ["--require", "tsx/cjs", "-e", `
      const { saveWorkspaceProject, drainWorkspacePersistenceWrites } = require(process.argv[1]);
      const { targets, deps, revision } = JSON.parse(process.argv[2]);
      (async () => {
        for (const { id, root, saveView } of targets) {
          const saved = await saveWorkspaceProject(id, {
            kind: "content", baseRevision: revision - 1, expectedRootPath: root, payload: { cut: revision },
          }, deps);
          if (saved.id !== id || saved.revision !== revision) throw new Error("Missing local save");
          if (saved.syncConflictIds?.length) throw new Error("Unexpected conflict with own content");
          if (saveView) {
            const view = await saveWorkspaceProject(id, {
              kind: "viewports", expectedRootPath: root,
              payload: { categoryViewports: { cast: { zoom: 0.5, offset: { x: 1, y: 2 } } } },
            }, deps);
            if (view.syncConflictIds?.length) throw new Error("Unexpected conflict with own view at r" + revision);
          }
        }
        await drainWorkspacePersistenceWrites();
      })().catch(error => { console.error(error); process.exitCode = 1; });
    `, path.resolve(__dirname, "workspaceRepository.ts"), JSON.stringify({ targets, deps, revision })],
    { encoding: "utf8", timeout: 15_000, windowsHide: true });
    expect(child.error).toBeUndefined();
    expect(child.status, child.stderr).toBe(0);
  }

  it("keeps an exiting writer's own view but rejects a delivery during the final publication read", async () => {
    const { baseline } = fixture();
    const { id, lastKnownRootPath: root } = await rendererCreate({ name: "View", payload: { cut: 0 } });
    const late = await rendererCreate({ name: "Late", payload: { cut: 0 } });
    const other = await rendererCreate({ name: "Other", payload: { cut: 7 } });
    const otherFile = workspaceProjectFile(other.lastKnownRootPath);
    const original = fs.readFileSync(otherFile);
    const table = JSON.parse(fs.readFileSync(baseline, "utf8"));
    table.projects[other.id] = { revision: -1, opaque: "preserve" };
    const mixed = Buffer.from(JSON.stringify(table));
    fs.writeFileSync(baseline, mixed);
    const deps = { settingsRoot: path.dirname(baseline), defaultProjectsRoot: path.dirname(root) };
    publishRevisionInChild(deps, [{ id, root, saveView: true }, { id: late.id, root: late.lastKnownRootPath }]);
    const { click, batch } = libraryChecks();
    const bytes = fs.readFileSync(workspaceProjectFile(root));
    expect(JSON.parse(bytes.toString())).toMatchObject({
      id, revision: 1, payload: { cut: 1, categoryViewports: { cast: { zoom: 0.5, offset: { x: 1, y: 2 } } } },
    });
    const first = await click(id);
    const cards = await batch({} as IpcMainInvokeEvent, [id, other.id]);
    const resumed = await saveWorkspaceProject(id, { kind: "content", baseRevision: 1, expectedRootPath: root, payload: { cut: 2 } }, deps);
    expect(resumed.revision).toBe(2);

    const manifest = workspaceProjectFile(late.lastKnownRootPath);
    await expect(click(late.id)).resolves.toMatchObject({ status: "ready", observedRevision: 1 });
    const own = fs.readFileSync(manifest);
    const foreign = Buffer.from(own.toString().replace(/"cut"\s*:\s*1\b/, part => part.slice(0, -1) + "9"));
    expect(foreign.length).toBe(own.length);
    expect(JSON.parse(foreign.toString())).toMatchObject({ id: late.id, revision: 1, payload: { cut: 9 } });
    const read = fs.readFile.bind(fs) as (...args: unknown[]) => void;
    let reads = 0;
    const pending = vi.spyOn(fs, "readFile").mockImplementation(((...args: unknown[]) => {
      if (typeof args[0] !== "string" || !path.basename(args[0]).startsWith("workspace-published-") || ++reads !== 2) {
        return read(...args);
      }
      const done = args.pop() as (...response: unknown[]) => void;
      read(...args, (...response: unknown[]) => {
        // Delay only the last real receipt read. The directory, receipt and registration stay untouched.
        void withWorkspaceManifestStagedTransaction(late.lastKnownRootPath, tx => { tx.writeFile(tx.manifestPath, foreign); })
          .then(() => done(...response), error => done(error));
      });
    }) as typeof fs.readFile);
    const afterDelivery = await click(late.id);
    pending.mockRestore();
    expect(reads).toBe(2);
    expect(fs.readFileSync(manifest)).toEqual(foreign);
    expect(fs.readFileSync(baseline)).toEqual(mixed);
    expect(fs.readFileSync(otherFile)).toEqual(original);
    const ready = { status: "ready", observedRevision: 1, contentHash: createHash("sha256").update(bytes).digest("hex") };
    expect({ first, cards, conflicts: resumed.syncConflictIds ?? [], afterDelivery }).toMatchObject({
      first: ready, cards: { [id]: ready, [other.id]: null }, conflicts: [], afterDelivery: { status: "external-change" },
    });
  });

  it("keeps the exit view of a resumed writer, but preserves a same-length delivery after its edit", async () => {
    const { baseline } = fixture();
    const { id, lastKnownRootPath: root } = await rendererCreate({ name: "Resumed", payload: { cut: 0 } });
    const other = await rendererCreate({ name: "Other" });
    const changed = await rendererCreate({ name: "Changed", payload: { cut: 0 } });
    const deps = { settingsRoot: path.dirname(baseline), defaultProjectsRoot: path.dirname(root) };
    const table = JSON.parse(fs.readFileSync(baseline, "utf8"));
    table.projects[other.id] = { revision: -1, opaque: "preserve" };
    const mixed = Buffer.from(JSON.stringify(table));
    fs.writeFileSync(baseline, mixed);
    const { click } = libraryChecks();
    const cast = { zoom: 0.5, offset: { x: 1, y: 2 } };
    const changedRoot = changed.lastKnownRootPath;
    publishRevisionInChild(deps, [{ id, root }, { id: changed.id, root: changedRoot }]);
    await expect(click(id)).resolves.toMatchObject({ status: "ready", observedRevision: 1 });

    // A different writer replaces r2 between the content commit and the view-only exit.
    const saved = await saveWorkspaceProject(changed.id, { kind: "content", baseRevision: 1, expectedRootPath: changedRoot, payload: { cut: 2 } }, deps);
    expect(saved.syncConflictIds ?? []).toEqual([]);
    const file = workspaceProjectFile(changedRoot);
    const own = fs.readFileSync(file);
    const foreign = Buffer.from(own.toString().replace(/"cut"\s*:\s*2\b/, part => part.slice(0, -1) + "9"));
    expect(foreign.length).toBe(own.length);
    expect(JSON.parse(foreign.toString())).toMatchObject({ id: changed.id, revision: 2, payload: { cut: 9 } });
    await withWorkspaceManifestStagedTransaction(changedRoot, tx => { tx.writeFile(tx.manifestPath, foreign); });
    const exit = await saveWorkspaceProject(changed.id, {
      kind: "viewports", expectedRootPath: changedRoot, payload: { categoryViewports: { cast } },
    }, deps);
    const key = createHash("sha256").update(foreign).digest("hex");
    expect(exit.syncConflictIds).toContain(key);
    expect(fs.readFileSync(workspaceProjectOriginalFile(changedRoot, "sync", key))).toEqual(foreign);
    await expect(click(changed.id)).resolves.toMatchObject({ status: "external-change" });

    // Neither child shares the library's process-local publication map.
    publishRevisionInChild(deps, [{ id, root, saveView: true }], 2);
    const bytes = fs.readFileSync(workspaceProjectFile(root));
    expect(JSON.parse(bytes.toString())).toMatchObject({ id, revision: 2, payload: { cut: 2, categoryViewports: { cast } } });
    await expect(click(id)).resolves.toMatchObject({
      status: "ready", observedRevision: 2, contentHash: createHash("sha256").update(bytes).digest("hex"),
    });
    expect(fs.readFileSync(baseline)).toEqual(mixed);
  });

  it("rejects a replacement while confirming a local publication's registered location", async () => {
    const { registry, baseline } = fixture();
    const { id, lastKnownRootPath: root } = await rendererCreate({ name: "F", payload: { cut: 0 } });
    const other = await rendererCreate({ name: "Other" });
    const table = JSON.parse(fs.readFileSync(baseline, "utf8"));
    table.projects[other.id] = { revision: -1, opaque: "preserve" };
    const mixed = Buffer.from(JSON.stringify(table));
    fs.writeFileSync(baseline, mixed);
    publishRevisionInChild({ settingsRoot: path.dirname(baseline), defaultProjectsRoot: path.dirname(root) }, [{ id, root }]);
    const { click } = libraryChecks();
    await expect(click(id)).resolves.toMatchObject({ status: "ready", observedRevision: 1 });

    const manifest = workspaceProjectFile(root);
    const own = fs.readFileSync(manifest);
    const foreign = Buffer.from(own.toString().replace(/"cut"\s*:\s*1\b/, part => part.slice(0, -1) + "9"));
    expect(foreign.length).toBe(own.length);
    expect(JSON.parse(foreign.toString())).toMatchObject({ id, revision: 1, payload: { cut: 9 } });
    const location = fs.readFileSync(registry);
    const read = fsp.readFile.bind(fsp);
    let reads = 0;
    vi.spyOn(fsp, "readFile").mockImplementation(async (...args) => {
      const bytes = await read(...args);
      if (args[0] === registry && ++reads === 2) {
        // Hold the actual location result until a same-revision delivery has replaced the manifest.
        await withWorkspaceManifestStagedTransaction(root, tx => { tx.writeFile(tx.manifestPath, foreign); });
      }
      return bytes;
    });

    const beforeOpen = await click(id);
    expect(reads).toBe(2);
    expect(fs.readFileSync(registry)).toEqual(location);
    expect(fs.readFileSync(baseline)).toEqual(mixed);
    expect(fs.readFileSync(manifest)).toEqual(foreign);
    expect(beforeOpen).toMatchObject({ status: "external-change" });
  });

  it("recognizes a finished local save after its writer exits, but only for the exact mixed-table project and bytes", async () => {
    const { baseline } = fixture();
    const settingsRoot = path.dirname(baseline);
    const { id, lastKnownRootPath: root } = await rendererCreate({ name: "A", payload: { cut: 0 } });
    const b = await rendererCreate({ name: "B", payload: { cut: 7 } });
    const c = await rendererCreate({ name: "C", payload: { cut: 0 } });
    const d = await rendererCreate({ name: "D", payload: { cut: 0 } });
    const e = await rendererCreate({ name: "E", payload: { cut: 0 } });
    const deps = { settingsRoot, defaultProjectsRoot: path.dirname(root) };
    const intact = fs.readFileSync(baseline);
    const table = JSON.parse(intact.toString("utf8"));
    expect(table.projects[id]).toMatchObject({ revision: 0, nativeInstance: expect.any(String) });
    expect(table.projects[id].pending).toBeUndefined();
    table.projects[b.id] = { revision: -1, opaque: "preserve" };
    const mixed = Buffer.from(JSON.stringify(table));
    fs.writeFileSync(baseline, mixed);
    const manifest = workspaceProjectFile(root);
    const bManifest = workspaceProjectFile(b.lastKnownRootPath);
    const bBytes = fs.readFileSync(bManifest);
    const { click, batch } = libraryChecks();
    await expect(click(id)).resolves.toMatchObject({ status: "ready" });

    // Only the child publishes. The project library cannot see the child's unrecorded map.
    const targets = [{ id, root }, ...[d, e].map(row => ({ id: row.id, root: row.lastKnownRootPath }))];
    publishRevisionInChild(deps, targets);
    const bytes = fs.readFileSync(manifest);
    const first = await click(id);
    const cards = await batch({} as IpcMainInvokeEvent, [id, b.id]);
    const saved = await readWorkspaceProjectAsync(id, deps);
    expect(saved).toMatchObject({ id, revision: 1, payload: { cut: 1 } });
    expect(fs.readFileSync(baseline)).toEqual(mixed);

    // C's attempt never publishes. Even a later outside write of those exact planned bytes is not ours.
    const otherRoot = c.lastKnownRootPath;
    const cFile = workspaceProjectFile(otherRoot);
    const old = fs.readFileSync(cFile);
    const candidate = Buffer.from(JSON.stringify({ ...JSON.parse(old.toString()), revision: 1, payload: { cut: 9 } }));
    const failure = new Error("publication failed");
    await expect(writeWorkspaceSyncBaselineAsync(settingsRoot, c.id, {
      rootPath: otherRoot, revision: 1, contentHash: createHash("sha256").update(candidate).digest("hex"),
    }, {
      kind: "content", beforeRevision: 0, beforeHash: createHash("sha256").update(old).digest("hex"),
      verifyOwnership: async () => {}, preserve: async () => {},
      publish: async () => { throw failure; },
    })).rejects.toBe(failure);
    expect(fs.readFileSync(cFile)).toEqual(old);
    await withWorkspaceManifestStagedTransaction(otherRoot, tx => { tx.writeFile(tx.manifestPath, candidate); });
    await expect(click(c.id)).resolves.toMatchObject({ status: "external-change" });
    await expect(click(b.id)).resolves.toMatchObject({ status: "registration-unknown", registrationUnavailable: true });
    const another = path.join(path.dirname(settingsRoot), "other-installation");
    fs.cpSync(settingsRoot, another, { recursive: true });
    vi.stubEnv("NOMI_SETTINGS_DIR", another);
    await expect(click(id)).resolves.toMatchObject({ status: "external-change" });
    vi.stubEnv("NOMI_SETTINGS_DIR", settingsRoot);
    const reselect = await inspectProjectsSyncBatch(settingsRoot, [id], { rootPathOf: () => root, readOnly: true });
    expect(reselect[id]?.status).toBe("external-change");
    expect(fs.readFileSync(manifest)).toEqual(bytes);

    // The next edit must survive a cold open without manufacturing a conflict against our own r1.
    const resumed = await saveWorkspaceProject(id, { kind: "content", baseRevision: 1, expectedRootPath: root, payload: { cut: 2 } }, deps);
    const second = await click(id);
    expect(readWorkspaceSyncBaseline(settingsRoot, id, root)?.revision).toBe(0);
    const savedAgain = fs.readFileSync(manifest);
    expect(JSON.parse(savedAgain.toString())).toMatchObject({ id, revision: 2, payload: { cut: 2 } });
    const foreign = Buffer.from(savedAgain.toString().replace(/"cut"\s*:\s*2\b/, token => token.slice(0, -1) + "9"));
    expect(foreign.length).toBe(savedAgain.length);
    expect(JSON.parse(foreign.toString())).toMatchObject({ id, revision: 2, payload: { cut: 9 } });
    await withWorkspaceManifestStagedTransaction(root, tx => { tx.writeFile(tx.manifestPath, foreign); });
    await expect(click(id)).resolves.toMatchObject({ status: "external-change" });
    expect(fs.readFileSync(manifest)).toEqual(foreign);
    const key = createHash("sha256").update(foreign).digest("hex");
    const edited = await saveWorkspaceProject(id, { kind: "content", baseRevision: 2, expectedRootPath: root, payload: { cut: 3 } }, deps);
    expect(edited.syncConflictIds).toContain(key);
    expect(fs.readFileSync(workspaceProjectOriginalFile(root, "sync", key))).toEqual(foreign);
    await expect(click(id)).resolves.toMatchObject({ status: "external-change" });
    expect(fs.readFileSync(bManifest)).toEqual(bBytes);
    expect(fs.readFileSync(baseline)).toEqual(mixed);

    // A cold read does not grant a view-only update permission to claim another version.
    const viewRoot = e.lastKnownRootPath;
    const viewKey = createHash("sha256").update(fs.readFileSync(workspaceProjectFile(viewRoot))).digest("hex");
    const view = await saveWorkspaceProject(e.id, {
      kind: "viewports", expectedRootPath: viewRoot,
      payload: { categoryViewports: { cast: { zoom: 0.5, offset: { x: 1, y: 2 } } } },
    }, deps);
    expect(view.syncConflictIds).toContain(viewKey);
    await expect(click(e.id)).resolves.toMatchObject({ status: "external-change" });

    // The valid D row never changed. Changing B or restoring a clean table must invalidate D's old receipt.
    const witness = await click(d.id);
    table.projects[b.id].opaque = "changed";
    for (const next of [Buffer.from(JSON.stringify(table)), intact]) {
      fs.writeFileSync(baseline, next);
      await expect(click(d.id)).resolves.toMatchObject({ status: "external-change" });
      expect(fs.readFileSync(baseline)).toEqual(next);
    }
    expect({ first, cards, second, witness, conflicts: resumed.syncConflictIds ?? [] }).toMatchObject({
      witness: { status: "ready", observedRevision: 1 },
      first: { status: "ready", observedRevision: 1, contentHash: createHash("sha256").update(bytes).digest("hex") },
      cards: { [id]: { status: "ready" }, [b.id]: null },
      second: { status: "ready", observedRevision: 2, contentHash: createHash("sha256").update(savedAgain).digest("hex") },
      conflicts: [],
    });
  });

  it("preflights a ready card without synchronous registration reads or loading the project", async () => {
    const { registry, baseline } = fixture();
    const { id } = await rendererCreate({ name: "Film" });
    const handle = vi.spyOn(ipcMain, "handle").mockImplementation(() => undefined);
    vi.spyOn(senderGuard, "assertTrustedSender").mockImplementation(() => undefined);
    const readProject = vi.fn();
    registerWorkspaceSyncIpc({ readProject });
    const inspect = handle.mock.calls.find(([name]) => name === "nomi:workspace:sync-inspect")![1];
    const expectNoSyncReads = observeSyncReads(registry);
    await expect(inspect({} as IpcMainInvokeEvent, { projectId: id, adopt: false })).resolves.toMatchObject({ status: "ready" });
    expect(readProject).not.toHaveBeenCalled();
    expectNoSyncReads(registry, baseline);
  });

  it("opens the registered manifest without synchronous registry reads or target existsSync", async () => {
    const { registry } = fixture();
    const { id, lastKnownRootPath: root } = await rendererCreate({ name: "Film", payload: { cut: 7 } });
    const location = path.join(path.dirname(registry), "project-location.json");
    // 已登记项目只依赖登记的绝对路径，默认目录未配置也应能开。
    vi.stubEnv("NOMI_PROJECTS_DIR", undefined);
    // 只截住返回后排入下一轮的清理，避免临时库销毁后再查目录。
    vi.useFakeTimers({ toFake: ["setImmediate"] });
    try {
      const expectNoSyncReads = observeSyncReads(registry);
      const probes = vi.spyOn(fs, "existsSync");
      await expect(readProjectForOpening(id)).resolves.toMatchObject({ id, lastKnownRootPath: root, payload: { cut: 7 } });
      expectNoSyncReads(registry, location, path.join(root, ".nomi", "project.json"));
      expect(probes).not.toHaveBeenCalledWith(root);
      expect(probes).not.toHaveBeenCalledWith(location);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("library after manifest replacement but before local sync acknowledgement", () => {
  it.each([
    ["garbage", "{ not json"], ["empty", ""], ["zeroes", "\0".repeat(200)], ["truncated", '{"schemaVersion":1,'],
    ["future", '{"schemaVersion":2,"projects":{"other":{"keep":true}}}'], ["array", '{"schemaVersion":1,"projects":[]}'],
    ["missing-projects", '{"schemaVersion":1,"future":{"keep":"raw"}}\n'],
    ["directory", null],
  ])("preserves an unavailable table through saving and creation (%s)", async (_name, bytes) => {
    const f = setup();
    if (bytes === null) {
      fs.unlinkSync(f.baseline);
      fs.mkdirSync(f.baseline);
    } else fs.writeFileSync(f.baseline, bytes);
    for (const cut of [1, 2]) {
      await saveWorkspaceProject(f.id, { kind: "content", baseRevision: cut - 1, payload: { cut } }, f.deps);
      expect(f.read().payload.cut).toBe(cut);
      expect(await f.inspect()).toBeNull();
    }
    const y = await createWorkspaceProjectAsync({ rootPath: path.join(f.base, "y"), record: {} }, f.deps);
    expect(await readWorkspaceProjectAsync(y.id, f.deps)).toMatchObject({ id: y.id });
    if (bytes === null) expect(fs.readdirSync(f.baseline)).toEqual([]);
    else expect(fs.readFileSync(f.baseline)).toEqual(Buffer.from(bytes));
  });

  it("preserves an unavailable table on denied reads and verifies the predecessor on recovery", async () => {
    const f = setup();
    const original = fs.readFileSync(f.baseline);
    const denied = Object.assign(new Error("denied"), { code: "EACCES" });
    const read = fs.readFile.bind(fs) as (...args: unknown[]) => void;
    const readSync = fs.readFileSync.bind(fs);
    const reads = vi.spyOn(fs, "readFile").mockImplementation(((...args: unknown[]) => {
      if (args[0] !== f.baseline) return read(...args);
      process.nextTick(args.at(-1) as (error: Error) => void, denied);
    }) as typeof fs.readFile);
    const sync = vi.spyOn(fs, "readFileSync").mockImplementation(((target: string, encoding?: BufferEncoding) => {
      if (target === f.baseline) throw denied;
      return readSync(target, encoding);
    }) as typeof fs.readFileSync);
    await saveWorkspaceProject(f.id, { kind: "content", baseRevision: 0, payload: { cut: 1 } }, f.deps);
    expect(f.read().payload.cut).toBe(1);
    expect(await f.inspect()).toBeNull();
    const y = await createWorkspaceProjectAsync({ rootPath: path.join(f.base, "y"), record: {} }, f.deps);
    expect(await readWorkspaceProjectAsync(y.id, f.deps)).toMatchObject({ id: y.id });
    sync.mockRestore();
    reads.mockRestore();
    expect(fs.readFileSync(f.baseline)).toEqual(original);
    expect((await f.inspect()).status).toBe("ready");
    const table = JSON.parse(original.toString());
    table.projects[f.id].contentHash = "f".repeat(64);
    fs.writeFileSync(f.baseline, JSON.stringify(table));
    expect((await f.inspect()).status).toBe("external-change");
  });

  it("preserves an unavailable table introduced between preparation and confirmation", async () => {
    const f = setup();
    const future = '{"schemaVersion":3,"projects":{"other":{"keep":1}}}';
    beforeStage(f.manifest, () => fs.writeFileSync(f.baseline, future));
    await saveWorkspaceProject(f.id, { kind: "content", baseRevision: 0, payload: { cut: 1 } }, f.deps);
    expect(f.read().payload.cut).toBe(1);
    expect(fs.readFileSync(f.baseline, "utf8")).toBe(future);
    expect(await f.inspect()).toBeNull();
  });

  it("keeps mixed v1 intact across creation, known saves and real divergence", async () => {
    const f = setup();
    const table = JSON.parse(fs.readFileSync(f.baseline, "utf8"));
    table.projects.broken = { revision: -1, opaque: "preserve" };
    const original = Buffer.from(JSON.stringify(table));
    fs.writeFileSync(f.baseline, original);
    expect((await f.inspect()).status).toBe("ready");
    const y = await createWorkspaceProjectAsync({ rootPath: path.join(f.base, "y"), record: {} }, f.deps);
    expect(fs.readFileSync(f.baseline)).toEqual(original);
    expect(await readWorkspaceProjectAsync(y.id, f.deps)).toMatchObject({ id: y.id });
    for (const cut of [1, 2]) {
      await saveWorkspaceProject(f.id, { kind: "content", baseRevision: cut - 1, payload: { cut } }, f.deps);
      expect(f.read().payload.cut).toBe(cut);
      expect((await f.inspect()).status).toBe("ready");
    }
    await f.replace({ ...f.read(), payload: { cut: 99 } });
    expect((await f.inspect()).status).toBe("external-change");
    await saveWorkspaceProject(f.id, { kind: "content", baseRevision: 2, payload: { cut: 3 } }, f.deps);
    expect((await f.inspect()).status).toBe("external-change");
    expect(fs.readFileSync(f.baseline)).toEqual(original);
  });

  it("keeps a mixed v1 preparation readable without replacing unknown data during repair", async () => {
    const f = setup();
    const entry = JSON.parse(fs.readFileSync(f.baseline, "utf8")).projects[f.id];
    await f.replace({ ...f.read(), revision: 1, payload: { cut: 1 } });
    entry.pending = { revision: 1, contentHash: createHash("sha256").update(fs.readFileSync(f.manifest)).digest("hex") };
    const original = JSON.stringify({ schemaVersion: 1, projects: { [f.id]: entry, future: { ...entry, extra: 1 } } });
    fs.writeFileSync(f.baseline, original);
    expect((await f.inspect()).status).toBe("ready");
    expect(fs.readFileSync(f.baseline, "utf8")).toBe(original);
    createWorkspaceProject({ rootPath: path.join(f.base, "z"), record: {} }, f.deps);
    expect(fs.readFileSync(f.baseline, "utf8")).toBe(original);
    await f.replace({ ...f.read(), payload: { cut: 9 } });
    expect((await f.inspect()).status).toBe("external-change");
  });

  it("does not mask a real manifest write failure when the table is unknown", async () => {
    const f = setup();
    const original = fs.readFileSync(f.manifest);
    fs.writeFileSync(f.baseline, "{}");
    const failure = Object.assign(new Error("manifest full"), { code: "ENOSPC" });
    let attempts = 0;
    beforeStage(f.manifest, () => { attempts++; throw failure; });
    await expect(saveWorkspaceProject(f.id, { kind: "content", baseRevision: 0, payload: { cut: 1 } }, f.deps)).rejects.toBe(failure);
    expect(attempts).toBe(1);
    expect(fs.readFileSync(f.manifest)).toEqual(original);
    expect(fs.readFileSync(f.baseline, "utf8")).toBe("{}");
  });

  it("distinguishes local saves from an actual rollback when preparation runs out of space", async () => {
    const f = setup();
    const old = f.read();
    const original = fs.readFileSync(f.baseline);
    const failure = Object.assign(new Error("table full"), { code: "ENOSPC" });
    beforeStage(f.baseline, () => { throw failure; });
    const y = await createWorkspaceProjectAsync({ rootPath: path.join(f.base, "y"), record: {} }, f.deps);
    expect(await readWorkspaceProjectAsync(y.id, f.deps)).toMatchObject({ id: y.id });
    for (const cut of [1, 2]) {
      await saveWorkspaceProject(f.id, { kind: "content", baseRevision: cut - 1, payload: { cut } }, f.deps);
      expect(f.read().payload.cut).toBe(cut);
      expect((await f.inspect()).status).toBe("ready");
    }
    await f.replace(old);
    expect((await f.inspect()).status).toBe("external-change");
    expect(fs.readFileSync(f.baseline)).toEqual(original);
  });

  it.each([false, true])("repairs the local baseline once, preserving the last edit (view only: %s)", async viewportsOnly => {
    const f = setup();
    const fields = Object.keys(f.read());
    const cast = { zoom: 0.5, offset: { x: 10, y: 20 } };
    const command = viewportsOnly
      ? { kind: "viewports", payload: { categoryViewports: { cast } } } as const
      : { kind: "content", baseRevision: 0, payload: { cut: 1 } } as const;
    await f.interrupt(command);
    expect(Object.keys(f.read())).toEqual(fields);
    const saved = fs.readFileSync(f.manifest);
    const first = await f.inspect();
    expect(first.status).toBe("ready");
    const committed = readWorkspaceSyncBaseline(f.deps.settingsRoot, f.id, f.root);
    expect(committed?.contentHash).toBe(first.contentHash);
    expect(committed).not.toHaveProperty("pending");
    expect((await f.inspect()).status).toBe("ready");
    expect((await readWorkspaceProjectAsync(f.id, f.deps))?.payload).toMatchObject(command.payload);
    expect(fs.readFileSync(f.manifest)).toEqual(saved);
  });

  it.each([false, true])("accepts a second local save after a missed acknowledgement without reopening (view only: %s)", async viewportsOnly => {
    const f = setup();
    const cast = { zoom: 0.5, offset: { x: 1, y: 2 } };
    await f.interrupt(viewportsOnly
      ? { kind: "viewports", payload: { categoryViewports: { cast } } }
      : { kind: "content", baseRevision: 0, payload: { cut: 1 } });
    const first = f.read();
    await saveWorkspaceProject(f.id, { kind: "content", baseRevision: first.revision, payload: { cut: 2 } }, f.deps);
    const final = f.read();
    expect(final.revision).toBe(first.revision + 1);
    expect(final.payload).toMatchObject({ cut: 2 });
    const beforeInspection = readWorkspaceSyncBaseline(f.deps.settingsRoot, f.id, f.root);
    expect(beforeInspection).not.toHaveProperty("pending");
    const inspection = await f.inspect();
    expect(inspection.status).toBe("ready");
    expect(beforeInspection).toMatchObject({ revision: final.revision, contentHash: inspection.contentHash });
  });

  it("can recover the later write after two interrupted acknowledgements without inspecting in between", async () => {
    const f = setup();
    await f.interrupt({ kind: "content", baseRevision: 0, payload: { cut: 1 } });
    const previous = f.read();
    await f.interrupt({ kind: "content", baseRevision: 1, payload: { cut: 2 } });
    expect((await f.inspect()).status).toBe("ready");
    expect(f.read().payload).toMatchObject({ cut: 2 });
    await f.replace(previous);
    expect((await f.inspect()).status).toBe("external-change");
  });

  it("keeps the next preparation when the library repairs its predecessor before the rename", async () => {
    const f = setup();
    await f.interrupt({ kind: "content", baseRevision: 0, payload: { cut: 1 } });
    let observed: Awaited<ReturnType<typeof f.inspect>> | undefined;
    beforeStage(f.baseline, async () => {
      observed ??= await f.inspect();
    });
    await saveWorkspaceProject(f.id, { kind: "content", baseRevision: 1, payload: { cut: 2 } }, f.deps);
    expect(observed).toMatchObject({ status: "ready", observedRevision: 1 });
    expect(f.read().payload).toMatchObject({ cut: 2 });
    const inspection = await f.inspect();
    expect(inspection).toMatchObject({ status: "ready", observedRevision: 2 });
    expect(readWorkspaceSyncBaseline(f.deps.settingsRoot, f.id, f.root)).toEqual({
      rootPath: f.root, revision: 2, contentHash: inspection.contentHash,
    });
  });

  it("publishes only the prepared final manifest when saving an embedded-media project", async () => {
    const f = setup();
    await f.replace({ ...f.read(), extra: "data:image/png;base64,aGVsbG8=" });
    fs.unlinkSync(f.baseline);
    expect((await f.inspect()).status).toBe("ready");
    const prepared: unknown[] = [];
    const published: unknown[] = [];
    const snapshot = () => ({
      revision: f.read().revision,
      contentHash: createHash("sha256").update(fs.readFileSync(f.manifest)).digest("hex"),
    });
    beforeStage(f.manifest, () => {
      if (prepared.length) published.push(snapshot());
      prepared.push(readWorkspaceSyncBaseline(f.deps.settingsRoot, f.id, f.root)?.pending);
    });
    await saveWorkspaceProject(f.id, { kind: "content", baseRevision: 0, payload: { cut: 1 } }, f.deps);
    published.push(snapshot());
    expect(published).toEqual(prepared);
    expect(published).toHaveLength(1);
    expect(f.read().extra).toMatch(/^nomi-local:\/\/asset\//);
    expect(await f.inspect()).toMatchObject({ status: "ready", referencedAssetCount: 1, missingAssetCount: 0 });
  });

  it("accepts a prepared legacy viewport save with an omitted revision as revision zero", async () => {
    const f = setup();
    await f.replace({ ...f.read(), revision: undefined });
    fs.unlinkSync(f.baseline);
    expect((await f.inspect()).observedRevision).toBe(0);
    await f.interrupt({ kind: "viewports", payload: { categoryViewports: { cast: { zoom: 0.5, offset: { x: 1, y: 2 } } } } });
    expect(f.read()).not.toHaveProperty("revision");
    await saveWorkspaceProject(f.id, { kind: "content", baseRevision: 0, payload: { cut: 2 } }, f.deps);
    expect(await f.inspect()).toMatchObject({ status: "ready", observedRevision: 1 });
    expect(f.read().payload).toMatchObject({ cut: 2 });
  });

  it("acknowledges the same manifest through an in-workspace metadata directory alias", async () => {
    const f = setup();
    const dir = path.dirname(f.manifest);
    const actual = path.join(f.root, "metadata");
    fs.renameSync(dir, actual);
    fs.symlinkSync(actual, dir, "junction");
    await saveWorkspaceProject(f.id, { kind: "content", baseRevision: 0, payload: { cut: 1 } }, f.deps);
    expect(f.read().payload).toMatchObject({ cut: 1 });
    expect(await f.inspect()).toMatchObject({ status: "ready", observedRevision: 1 });
  });

  it.each(["ready", "missing-assets", "external-change"])("reconciles a repair reread crossing the next publication (%s)", async expected => {
    const f = setup();
    await f.interrupt({ kind: "content", baseRevision: 0, payload: { cut: 1 } });
    let first = true;
    const paused = new Promise<() => void>(resolve => {
      beforeStage(f.baseline, () => {
        if (!first) return;
        first = false;
        return new Promise<void>(resume => resolve(resume));
      });
    });
    const asset = expected === "missing-assets" ? `nomi-local://asset/${f.id}/lost.png` : undefined;
    const saving = saveWorkspaceProject(f.id, { kind: "content", baseRevision: 1, payload: { cut: 2, asset } }, f.deps);
    const release = await Promise.race([paused, saving.then(() => { throw new Error("Missing preparation"); })]);
    let reads = 0;
    try {
      const result = await inspectProjectsSyncBatch(f.deps.settingsRoot, [f.id], {
        rootPathOf: () => f.root,
        inspect: async (...args) => {
          if (++reads === 2) {
            release();
            await saving;
            if (expected === "external-change") await f.replace({ ...f.read(), payload: { cut: 3 } });
          }
          return inspectWorkspaceSync(...args);
        },
      });
      expect(reads).toBe(2);
      expect(result[f.id]).toMatchObject({ status: expected, observedRevision: 2 });
      const confirmed = readWorkspaceSyncBaseline(f.deps.settingsRoot, f.id, f.root);
      expect(confirmed?.contentHash === result[f.id]?.contentHash).toBe(expected !== "external-change");
    } finally {
      release();
      await saving;
    }
  });

  it.each(["ready", "missing-assets", "rollback"])("binds a repair reread to the bytes before asset probing (%s)", async scenario => {
    const f = setup();
    const assetPath = path.join(f.root, "probe.png");
    if (scenario !== "missing-assets") fs.writeFileSync(assetPath, "present");
    await f.interrupt({ kind: "content", baseRevision: 0, payload: { cut: 1, asset: `nomi-local://asset/${f.id}/probe.png` } });
    const previous = fs.readFileSync(f.manifest);
    const previousHash = createHash("sha256").update(previous).digest("hex");
    const stages: number[] = [];
    const paused = new Promise<() => void>(resolve => {
      beforeStage(f.baseline, () => {
        stages.push(f.read().revision);
        if (stages.length === 1) return new Promise<void>(resume => resolve(resume));
      });
    });
    const saving = saveWorkspaceProject(f.id, { kind: "content", baseRevision: 1, payload: { cut: 2 } }, f.deps);
    const release = await Promise.race([paused, saving.then(() => { throw new Error("Missing preparation"); })]);
    let reads = 0;
    let probes = 0;
    try {
      const realpath = fsp.realpath.bind(fsp);
      vi.spyOn(fsp, "realpath").mockImplementation((async (target: string) => {
        if (reads === 2 && target === assetPath) {
          probes++;
          release();
          await saving;
        }
        return realpath(target);
      }) as typeof fsp.realpath);
      const result = await inspectProjectsSyncBatch(f.deps.settingsRoot, [f.id], {
        rootPathOf: () => f.root,
        inspect: async (...args) => {
          if (++reads === 2 && scenario === "rollback") {
            release();
            await saving;
            await withWorkspaceManifestStagedTransaction(f.root, tx => tx.writeFile(tx.manifestPath, previous));
          }
          return inspectWorkspaceSync(...args);
        },
      });
      expect({ reads, probes, stages }).toEqual({ reads: 2, probes: 1, stages: [1, 2] });
      const confirmed = readWorkspaceSyncBaseline(f.deps.settingsRoot, f.id, f.root);
      expect(confirmed?.revision).toBe(2);
      expect(confirmed).not.toHaveProperty("pending");
      expect(result[f.id]).toMatchObject({
        status: scenario === "rollback" ? "external-change" : scenario,
        observedRevision: 1, contentHash: previousHash, referencedAssetCount: 1,
        missingAssetCount: scenario === "missing-assets" ? 1 : 0,
      });
    } finally {
      release();
      await saving;
    }
  });

  it.each([false, true])("uses the successful first registration on a failed reread of the table (external: %s)", async external => {
    const f = setup();
    fs.unlinkSync(f.baseline);
    const original = createHash("sha256").update(fs.readFileSync(f.manifest)).digest("hex");
    const read = fs.readFileSync.bind(fs);
    let reads = 0;
    let failures = 0;
    const result = await inspectProjectsSyncBatch(f.deps.settingsRoot, [f.id], {
      rootPathOf: () => f.root,
      inspect: async (...args) => {
        if (++reads === 2) {
          if (external) await f.replace({ ...f.read(), payload: { cut: 99 } });
          vi.spyOn(fs, "readFileSync").mockImplementation(((target: string, encoding?: BufferEncoding) => {
            if (target === f.baseline) {
              failures++;
              throw Object.assign(new Error("table unavailable"), { code: "EIO" });
            }
            return read(target, encoding);
          }) as typeof fs.readFileSync);
        }
        return inspectWorkspaceSync(...args);
      },
    });
    expect({ reads, failures }).toEqual({ reads: 2, failures: 1 });
    expect(JSON.parse(read(f.baseline, "utf8")).projects[f.id].contentHash).toBe(original);
    expect(result[f.id]?.contentHash === original).toBe(!external);
    expect(result[f.id]?.status).toBe(external ? "external-change" : "ready");
  });

  it.each(["ready", "missing-assets", "other-id", "external-change"])(
    "checks the fresh preparation during a reread before acknowledgement (%s)", async scenario => {
      const f = setup();
      let reads = 0;
      let saving: Promise<unknown> | undefined;
      let confirm: (() => void) | undefined;
      let prepared: Buffer | undefined;
      try {
        const result = await inspectProjectsSyncBatch(f.deps.settingsRoot, [f.id], {
          rootPathOf: () => f.root,
          inspect: async (...args) => {
            if (++reads === 1) await f.interrupt({ kind: "content", baseRevision: 0, payload: { cut: 1 } });
            if (reads === 2) {
              const published = new Promise<void>(resolve => {
                beforeStage(f.baseline, () => {
                  if (f.read().revision !== 2) return;
                  return new Promise<void>(resume => { confirm = resume; resolve(); });
                });
              });
              if (scenario === "other-id" || scenario === "external-change") {
                // Publish a matching hash for the wrong project, or different bytes for the right project.
                const next = { ...f.read(), revision: 2, id: scenario === "other-id" ? "other" : f.id };
                const expected = JSON.stringify(next);
                const contentHash = createHash("sha256").update(expected).digest("hex");
                const bytes = Buffer.from(scenario === "other-id" ? expected : JSON.stringify({ ...next, payload: { cut: 3 } }));
                saving = writeWorkspaceSyncBaselineAsync(f.deps.settingsRoot, f.id, { rootPath: f.root, revision: 2, contentHash }, {
                  beforeHash: createHash("sha256").update(fs.readFileSync(f.manifest)).digest("hex"),
                  beforeRevision: 1,
                  publish: () => withWorkspaceManifestStagedTransaction(f.root, tx => tx.writeFile(tx.manifestPath, bytes)),
                });
              } else {
                const asset = scenario === "missing-assets" ? `nomi-local://asset/${f.id}/lost.png` : undefined;
                saving = saveWorkspaceProject(f.id, { kind: "content", baseRevision: 1, payload: { cut: 2, asset } }, f.deps);
              }
              await Promise.race([published, saving.then(() => { throw new Error("Missing acknowledgement"); })]);
              prepared = fs.readFileSync(f.baseline);
            }
            return inspectWorkspaceSync(...args);
          },
        });
        expect(reads).toBe(2);
        expect(confirm).toBeDefined();
        expect(fs.readFileSync(f.baseline)).toEqual(prepared);
        const pending = readWorkspaceSyncBaseline(f.deps.settingsRoot, f.id, f.root);
        expect(pending).toMatchObject({ revision: 1, pending: { revision: 2 } });
        expect(pending?.pending?.contentHash === result[f.id]?.contentHash).toBe(scenario !== "external-change");
        expect(result[f.id]).toMatchObject({
          status: scenario === "other-id" ? "external-change" : scenario,
          observedRevision: 2,
          missingAssetCount: scenario === "missing-assets" ? 1 : 0,
        });
      } finally {
        confirm?.();
        await saving;
      }
    },
  );

  it("types unknown registration only for single checks that can send adopt: false", () => {
    type Workspace = DesktopBridge["workspace"];
    type Inspect = NonNullable<Workspace["syncInspect"]>;
    const projectId = "x";
    // 只检查推断，不调用桥。动态参数有可能传 false，不能承诺一定有徽标。
    expectTypeOf((check: Inspect) => check(projectId)).returns.toEqualTypeOf<Promise<WorkspaceSyncInspection>>();
    expectTypeOf((check: Inspect) => check({ projectId })).returns.toEqualTypeOf<Promise<WorkspaceSyncInspection>>();
    expectTypeOf((check: Inspect) => check({ projectId, adopt: true })).returns.toEqualTypeOf<Promise<WorkspaceSyncInspection>>();
    expectTypeOf((check: Inspect) => check({ projectId, adopt: false })).returns.toEqualTypeOf<Promise<WorkspaceOpenInspection>>();
    expectTypeOf((check: Inspect, adopt: boolean) => check({ projectId, adopt }))
      .returns.toEqualTypeOf<Promise<WorkspaceOpenInspection>>();
    expectTypeOf((check: Inspect, request: { projectId: string; adopt?: boolean }) => check(request))
      .returns.toEqualTypeOf<Promise<WorkspaceOpenInspection>>();
    expectTypeOf<ReturnType<NonNullable<Workspace["syncInspectMany"]>>>()
      .toEqualTypeOf<Promise<Record<string, WorkspaceSyncInspection | null>>>();
    expectTypeOf<Extract<WorkspaceOpenInspection, { status: "registration-unknown" }>>()
      .toEqualTypeOf<{ status: "registration-unknown"; projectId: string; rootPath: string; registrationUnavailable?: true }>();
    expectTypeOf<"registration-unknown">().not.toExtend<WorkspaceSyncInspection["status"]>();
  });

  it("card preflight keeps an unknown registration separate from a verified external edit", async () => {
    const f = setup();
    vi.stubEnv("NOMI_SETTINGS_DIR", f.deps.settingsRoot);
    const handle = vi.spyOn(ipcMain, "handle").mockImplementation(() => undefined);
    vi.spyOn(senderGuard, "assertTrustedSender").mockImplementation(() => undefined);
    const readProject = vi.fn(() => readWorkspaceProjectAsync(f.id, f.deps));
    registerWorkspaceSyncIpc({ readProject });
    const inspect = handle.mock.calls.find(([name]) => name === "nomi:workspace:sync-inspect")![1];
    const check = () => inspect({} as IpcMainInvokeEvent, { projectId: f.id, adopt: false });
    const write = vi.spyOn(syncBaseline, "writeWorkspaceSyncBaselineAsync");
    const original = fs.readFileSync(f.baseline);
    const manifest = fs.readFileSync(f.manifest);
    const unrecognized = '{"schemaVersion":1,"future":{"keep":"raw"}}\n';
    fs.writeFileSync(f.baseline, unrecognized);
    expect(await f.inspect()).toBeNull();
    await expect(check()).resolves.toEqual({
      status: "registration-unknown", projectId: f.id, rootPath: f.root, registrationUnavailable: true,
    });
    expect(fs.readFileSync(f.baseline)).toEqual(Buffer.from(unrecognized));
    fs.writeFileSync(f.baseline, "{ not json");
    expect(await f.inspect()).toBeNull();
    await expect(check()).resolves.toEqual({
      status: "registration-unknown", projectId: f.id, rootPath: f.root, registrationUnavailable: true,
    });
    expect(readProject).not.toHaveBeenCalled();
    expect(write).not.toHaveBeenCalled();
    await expect(inspect({} as IpcMainInvokeEvent, { projectId: "not-registered", adopt: false }))
      .rejects.toThrow("Project folder is unavailable");
    expect(fs.readFileSync(f.manifest)).toEqual(manifest);
    expect(fs.readFileSync(f.baseline, "utf8")).toBe("{ not json");

    await f.replace({ ...f.read(), payload: { cut: 99 } });
    fs.writeFileSync(f.baseline, original);
    vi.spyOn(syncBaseline, "readWorkspaceSyncBaselineAsync").mockResolvedValueOnce(undefined);
    await expect(check()).resolves.toMatchObject({ status: "external-change" });
    expect(fs.readFileSync(f.baseline)).toEqual(original);

    await expect(check()).resolves.toMatchObject({ status: "external-change" });
    fs.writeFileSync(f.baseline, '{"schemaVersion":1,"projects":{}}');
    await expect(check()).resolves.toEqual({ status: "registration-unknown", projectId: f.id, rootPath: f.root });
    expect(write).not.toHaveBeenCalled();
    fs.writeFileSync(f.baseline, "{ not json");
    await f.replace({ ...f.read(), id: "another-project" });
    await expect(check()).rejects.toThrow();
    expect(fs.readFileSync(f.baseline, "utf8")).toBe("{ not json");
  });

  it("does not adopt an external edit when the second registration read becomes unknown", async () => {
    const f = setup();
    await f.replace({ ...f.read(), payload: { cut: 99 } });
    vi.stubEnv("NOMI_SETTINGS_DIR", f.deps.settingsRoot);
    const handle = vi.spyOn(ipcMain, "handle").mockImplementation(() => undefined);
    vi.spyOn(senderGuard, "assertTrustedSender").mockImplementation(() => undefined);
    registerWorkspaceSyncIpc({ readProject: () => ({ lastKnownRootPath: f.root }) });
    const inspect = handle.mock.calls.find(([name]) => name === "nomi:workspace:sync-inspect")![1];
    const original = fs.readFileSync(f.baseline);
    const read = fs.readFileSync.bind(fs);
    let reads = 0;
    vi.spyOn(fs, "readFileSync").mockImplementation(((target: string, encoding?: BufferEncoding) => {
      if (target === f.baseline && ++reads === 2) throw Object.assign(new Error("unavailable"), { code: "EIO" });
      return read(target, encoding);
    }) as typeof fs.readFileSync);
    const result = await inspect({} as IpcMainInvokeEvent, { projectId: f.id, adopt: true }).catch((e: unknown) => e);
    expect(reads).toBeGreaterThanOrEqual(2);
    expect(read(f.baseline)).toEqual(original);
    expect(result).toBeInstanceOf(Error);
    expect((await f.inspect()).status).toBe("external-change");
  });

  it("does not infer an external edit from an unknown final registration after skipped repair", async () => {
    const f = setup();
    await f.interrupt({ kind: "content", baseRevision: 0, payload: { cut: 1 } });
    const table = JSON.parse(fs.readFileSync(f.baseline, "utf8"));
    table.projects.opaque = { future: 1 };
    const original = JSON.stringify(table);
    fs.writeFileSync(f.baseline, original);
    let checks = 0;
    const result = await inspectProjectsSyncBatch(f.deps.settingsRoot, [f.id], {
      rootPathOf: () => f.root,
      inspect: async (...args) => {
        if (++checks === 2) vi.spyOn(syncBaseline, "readWorkspaceSyncBaseline").mockReturnValueOnce(undefined);
        return inspectWorkspaceSync(...args);
      },
    });
    expect(checks).toBe(2);
    expect(result[f.id]).toBeNull();
    expect(fs.readFileSync(f.baseline, "utf8")).toBe(original);
  });

  it("keeps synchronous creation usable when the registration rename fails", async () => {
    const f = setup();
    const original = fs.readFileSync(f.baseline);
    const open = fs.openSync.bind(fs);
    let faults = 0;
    vi.spyOn(fs, "openSync").mockImplementation((file, flags, mode) => {
      if (!faults && String(file).startsWith(path.join(f.deps.settingsRoot, ".workspace-sync-baseline.json."))) {
        vi.spyOn(fs, "renameSync").mockImplementation((_from, to) => {
          expect(to).toBe(f.baseline);
          faults++;
          throw Object.assign(new Error("not permitted"), { code: "EACCES" });
        });
      }
      return open(file, flags, mode);
    });
    const y = createWorkspaceProject({ rootPath: path.join(f.base, "y"), record: {} }, f.deps);
    expect(faults).toBeGreaterThan(0);
    expect(fs.readFileSync(f.baseline)).toEqual(original);
    expect(await readWorkspaceProjectAsync(y.id, f.deps)).toMatchObject({ id: y.id });
  });

  it("propagates a location write failure before any attempted registration", async () => {
    const f = setup();
    const original = fs.readFileSync(f.baseline);
    const failure = Object.assign(new Error("location full"), { code: "ENOSPC" });
    beforeStage(path.join(f.deps.settingsRoot, "recent-workspaces.json"), () => { throw failure; });
    await expect(createWorkspaceProjectAsync({ rootPath: path.join(f.base, "y"), record: {} }, f.deps)).rejects.toBe(failure);
    expect(fs.readFileSync(f.baseline)).toEqual(original);
  });

  it.each(["ENOENT", "EISDIR", "EPERM"])("keeps desktop creation usable when the registration rename fails (%s)", async code => {
    const base = fs.mkdtempSync(path.join(os.tmpdir(), "nomi-create-rename-"));
    dirs.push(base);
    const settings = path.join(base, "settings");
    vi.stubEnv("NOMI_SETTINGS_DIR", settings);
    vi.stubEnv("NOMI_PROJECTS_DIR", path.join(base, "projects"));
    const file = path.join(settings, "workspace-sync-baseline.json");
    expect(fs.existsSync(file)).toBe(false);
    const x = await rendererCreate({ name: "first" });
    const original = fs.readFileSync(file, "utf8");
    expect(Object.keys(JSON.parse(original).projects)).toEqual([x.id]);
    const failure = Object.assign(new Error("registration rename failed"), { code, syscall: "rename" });
    const attempts: string[][] = [];
    beforeStage(file, () => {
      vi.spyOn(fs, "rename").mockImplementation((from, to, done) => {
        if (to === file && String(from).startsWith(path.join(settings, ".workspace-sync-baseline.json."))) {
          attempts.push(Object.keys(JSON.parse(fs.readFileSync(from, "utf8")).projects).sort());
        }
        process.nextTick(done, failure);
      });
    });
    const result = await rendererCreate({ id: "second", name: "second" });
    expect(attempts.length).toBeGreaterThan(0);
    expect(attempts[0]).toEqual([x.id, "second"].sort());
    expect(fs.readFileSync(file, "utf8")).toBe(original);
    expect(result.id).toBe("second");
    expect(JSON.parse(fs.readFileSync(workspaceProjectFile(result.lastKnownRootPath), "utf8")).id).toBe(result.id);
    expect(readWorkspaceSyncBaseline(settings, result.id, result.lastKnownRootPath)).toBeNull();
  });

  it("queues desktop project creation during another project's preparation without rewriting it", async () => {
    const base = fs.mkdtempSync(path.join(os.tmpdir(), "nomi-create-overlap-"));
    dirs.push(base);
    const settings = path.join(base, "settings");
    vi.stubEnv("NOMI_SETTINGS_DIR", settings);
    vi.stubEnv("NOMI_PROJECTS_DIR", path.join(base, "projects"));
    const x = await rendererCreate({ name: "first" });
    const stages: number[] = [];
    const write = syncBaseline.writeWorkspaceSyncBaselineAsync;
    let enqueued!: () => void;
    const queued = new Promise<void>(resolve => { enqueued = resolve; });
    vi.spyOn(syncBaseline, "writeWorkspaceSyncBaselineAsync").mockImplementation((...args) => {
      const pending = write(...args);
      if (args[1] !== x.id) enqueued();
      return pending;
    });
    let creating: ReturnType<typeof rendererCreate> | undefined;
    beforeStage(path.join(settings, "workspace-sync-baseline.json"), async () => {
      stages.push(JSON.parse(fs.readFileSync(workspaceProjectFile(x.lastKnownRootPath), "utf8")).revision);
      if (creating) return;
      creating = rendererCreate({ name: "second" });
      // Y waits for X. Resume X as soon as Y joins the queue.
      await Promise.race([creating, queued]);
    });
    await saveProject(x.id, { kind: "content", baseRevision: 0, payload: { cut: 1 } });
    const y = await creating;
    expect(y).toBeDefined();
    for (const project of [x, y!]) {
      const root = project.lastKnownRootPath;
      const entry = readWorkspaceSyncBaseline(settings, project.id, root);
      const seen = await inspectWorkspaceSync(root, project.id, entry ?? undefined);
      expect(seen.status).toBe("ready");
      expect(entry).toEqual({ rootPath: root, revision: project === x ? 1 : 0, contentHash: seen.contentHash });
    }
    expect(stages).toEqual([0, 1, 1]); // X prepares and confirms once, then Y registers once.
  });

  it("queues another project's first inspection without rewriting this preparation", async () => {
    const f = setup();
    const other = setup();
    let preparations = 0;
    let registration: ReturnType<typeof inspectProjectsSyncBatch> | undefined;
    beforeStage(f.baseline, async () => {
      if (f.read().revision || ++preparations !== 1) return;
      await new Promise<void>(resolve => {
        registration = inspectProjectsSyncBatch(f.deps.settingsRoot, [other.id], {
          rootPathOf: () => other.root,
          inspect: async (...args) => {
            const seen = await inspectWorkspaceSync(...args);
            setImmediate(resolve);
            return seen;
          },
        });
      });
    });
    await saveWorkspaceProject(f.id, { kind: "content", baseRevision: 0, payload: { cut: 1 } }, f.deps);
    const otherResult = (await registration)?.[other.id];
    expect(otherResult?.status).toBe("ready");
    expect(readWorkspaceSyncBaseline(f.deps.settingsRoot, other.id, other.root)?.contentHash).toBe(otherResult?.contentHash);
    expect(await f.inspect()).toMatchObject({ status: "ready", observedRevision: 1 });
    expect(preparations).toBe(1);
  });

  it.each([false, true])("keeps one inspection consistent during continuous local saves (missing asset: %s)", async missing => {
    const f = setup();
    let calls = 0;
    const result = await inspectProjectsSyncBatch(f.deps.settingsRoot, [f.id], {
      rootPathOf: () => f.root,
      inspect: async (...args) => {
        const asset = missing ? `nomi-local://asset/${f.id}/lost.png` : undefined;
        const baseRevision = calls++;
        await saveWorkspaceProject(f.id, { kind: "content", baseRevision, payload: { cut: calls, asset } }, f.deps);
        return inspectWorkspaceSync(...args);
      },
    });
    expect(result[f.id]).toMatchObject({
      status: missing ? "missing-assets" : "ready",
      observedRevision: 1,
      missingAssetCount: missing ? 1 : 0,
    });
    expect(calls).toBe(1);
  });

  it("keeps the newest registration if an initial inspection comes back late", async () => {
    const f = setup();
    const other = path.join(f.base, "other");
    let calls = 0;
    const result = await inspectProjectsSyncBatch(other, [f.id], {
      rootPathOf: () => f.root,
      inspect: async (...args) => {
        const info = await inspectWorkspaceSync(...args);
        if (++calls === 1) {
          await saveWorkspaceProject(f.id, { kind: "content", baseRevision: 0, payload: { cut: 1 } }, f.deps);
          await f.inspect(other);
        }
        return info;
      },
    });
    expect(result[f.id]).toMatchObject({ status: "ready", observedRevision: 1 });
    expect(readWorkspaceSyncBaseline(other, f.id, f.root)).toMatchObject({ revision: 1, contentHash: result[f.id]?.contentHash });
  });

  it("rejects a stored pending revision that does not match the locked manifest", async () => {
    const f = setup();
    await f.interrupt({ kind: "content", baseRevision: 0, payload: { cut: 1 } });
    const store = JSON.parse(fs.readFileSync(f.baseline, "utf8"));
    store.projects[f.id].pending.revision = 0;
    fs.writeFileSync(f.baseline, JSON.stringify(store));
    await saveWorkspaceProject(f.id, { kind: "content", baseRevision: 1, payload: { cut: 2 } }, f.deps);
    expect((await f.inspect()).status).toBe("external-change");
  });

  it("preserves a prepared predecessor if the second publication fails", async () => {
    const f = setup();
    await f.interrupt({ kind: "content", baseRevision: 0, payload: { cut: 1 } });
    const pending = readWorkspaceSyncBaseline(f.deps.settingsRoot, f.id, f.root)!.pending!;
    await expect(writeWorkspaceSyncBaselineAsync(f.deps.settingsRoot, f.id,
      { rootPath: f.root, revision: 2, contentHash: "a".repeat(64) }, {
        beforeHash: pending.contentHash, beforeRevision: 1,
        publish: async () => { throw new Error("publication failed"); },
      })).rejects.toThrow("publication failed");
    expect(readWorkspaceSyncBaseline(f.deps.settingsRoot, f.id, f.root)).toEqual({ rootPath: f.root, ...pending });
    expect((await f.inspect()).status).toBe("ready");
  });

  it("keeps other installations, a missing preparation and old content external", async () => {
    const f = setup();
    const other = path.join(f.base, "other");
    expect((await f.inspect(other)).status).toBe("ready");
    const before = fs.readFileSync(f.baseline);
    await saveWorkspaceProject(f.id, { kind: "content", baseRevision: 0, payload: { cut: 1 } }, f.deps);
    const previous = f.read();
    expect((await f.inspect(other)).status).toBe("external-change");
    const local = fs.readFileSync(f.baseline);
    fs.writeFileSync(f.baseline, before);
    expect((await f.inspect()).status).toBe("external-change");
    await f.replace({ ...previous, payload: { cut: 99 } });
    expect((await f.inspect()).status).toBe("external-change");
    fs.writeFileSync(f.baseline, local);
    await f.replace(previous);
    await saveWorkspaceProject(f.id, { kind: "content", baseRevision: previous.revision, payload: { cut: 2 } }, f.deps);
    await f.replace(previous);
    expect((await f.inspect()).status).toBe("external-change");
  });

  it("keeps a legacy manifest readable but never adopts an unmarked edit", async () => {
    const f = setup();
    expect((await f.inspect()).status).toBe("ready");
    await f.replace({ ...f.read(), revision: 1, payload: { cut: 9 } });
    expect((await f.inspect()).status).toBe("external-change");
  });

  it("rejects a rewrite that kept every field but changed the prepared bytes", async () => {
    const f = setup();
    await f.interrupt({ kind: "content", baseRevision: 0, payload: { cut: 2 } });
    const before = fs.readFileSync(f.baseline);
    const saved = f.read();
    await withWorkspaceManifestStagedTransaction(f.root, (tx) => {
      tx.writeFile(tx.manifestPath, Buffer.from(JSON.stringify(saved) + "\n"));
    });
    expect(f.read()).toEqual(saved);
    expect((await f.inspect()).status).toBe("external-change");
    expect(fs.readFileSync(f.baseline)).toEqual(before);
  });

  it("does not let a delayed inspection roll the baseline back across a later save", async () => {
    const f = setup();
    await f.interrupt({ kind: "content", baseRevision: 0, payload: { cut: 1 } });
    let raced = false;
    const delayed = await inspectProjectsSyncBatch(f.deps.settingsRoot, [f.id], {
      rootPathOf: () => f.root,
      inspect: async (...args) => {
        const result = await inspectWorkspaceSync(...args);
        if (!raced) {
          raced = true;
          expect((await f.inspect()).status).toBe("ready");
          await saveWorkspaceProject(f.id, { kind: "content", baseRevision: 1, payload: { cut: 2 } }, f.deps);
        }
        return result;
      },
    });
    expect(delayed[f.id]).toMatchObject({ status: "ready", observedRevision: 2 });
    expect(readWorkspaceSyncBaseline(f.deps.settingsRoot, f.id, f.root)?.contentHash).toBe(delayed[f.id]?.contentHash);
    expect(f.read().payload).toMatchObject({ cut: 2 });
  });

  it("keeps the old version usable and leaves the preparation intact until publication", async () => {
    const f = setup();
    const prior = readWorkspaceSyncBaseline(f.deps.settingsRoot, f.id, f.root)!;
    const next = { rootPath: f.root, revision: 1, contentHash: "a".repeat(64) };
    await expect(writeWorkspaceSyncBaselineAsync(f.deps.settingsRoot, f.id, next, {
      beforeHash: prior.contentHash,
      publish: async () => {
        expect(await f.inspect()).toMatchObject({ status: "ready", observedRevision: 0 });
        expect(readWorkspaceSyncBaseline(f.deps.settingsRoot, f.id, f.root)?.pending?.revision).toBe(1);
        throw new Error("publication failed");
      },
    })).rejects.toThrow("publication failed");
    expect(readWorkspaceSyncBaseline(f.deps.settingsRoot, f.id, f.root)).toEqual(prior);
    expect((await f.inspect()).status).toBe("ready");
  });
});
