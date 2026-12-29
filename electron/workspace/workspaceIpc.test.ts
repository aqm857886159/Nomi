import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  assessWorkspaceFolderSafety,
  createWorkspacePicker,
  openWorkspaceFolder,
  selectWorkspaceFolder,
  type WorkspaceFolderDialog,
} from "./workspaceIpc";
import { createProjectAsync, listProjects } from "../projects/repository";
import { withWorkspaceManifestStagedTransaction } from "./workspaceManifestTransaction";
import { workspaceProjectBackupFile, workspaceProjectFile } from "./workspacePaths";
import { bindWorkspaceLocations, listRegisteredWorkspaceRoots, recentWorkspacesPath } from "./workspaceRegistry";
import { hasInFlightProductionWork } from "../backgroundLaunch";
import { productionRunPaths } from "../productionRun/productionRunPaths";
import { createProductionRunRepository } from "../productionRun/productionRunRepository";
import { prepareWorkspaceRegistration } from "./workspaceRegistryRecovery";
import { createWorkspaceProject, saveWorkspaceProject } from "./workspaceRepository";
import { readWorkspaceSyncBaseline } from "./workspaceSyncBaseline";
import { inspectProjectsSyncBatch } from "./workspaceSyncIpc";

const tempRoots: string[] = [];

afterEach(() => {
  vi.unstubAllEnvs();
  for (const root of tempRoots.splice(0)) {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

function makeTempDir(name = "nomi-workspace-ipc-test-"): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), name));
  tempRoots.push(dir);
  return dir;
}

describe("workspace folder IPC helpers", () => {
  it.each([false, true])("keeps library-only recovery separate from initialization (confirmed=%s)", async (confirmed) => {
    const rootPath = makeTempDir();
    const item = { id: "y", name: "Y", rootPath, source: "folder", state: "add" } as const;
    createWorkspaceProject({ rootPath, record: { id: item.id, name: item.name } },
      { settingsRoot: makeTempDir(), defaultProjectsRoot: makeTempDir() });
    const commit = vi.fn(async () => ({ status: "committed" as const, ids: [item.id] }));
    const deps = {
      createProject: vi.fn(() => ({ id: item.id })),
      selectedRootPaths: new Set([rootPath]),
      registration: {
        prepare: async () => ({ status: "candidate" as const, item, commit }),
        confirm: vi.fn(async () => confirmed),
        isSafe: () => true,
      },
    };
    const result = await openWorkspaceFolder({ rootPath, initialize: false }, deps);
    expect(result).toEqual(confirmed ? { registeredOnly: true } : { canceled: true });
    expect(commit).toHaveBeenCalledTimes(confirmed ? 1 : 0);
    expect(deps.createProject).not.toHaveBeenCalled();
  });

  it.each(["D", "A", "B"])("reselects the registered folder with confirmed A, pending B and disk %s", async (disk) => {
    const rootPath = makeTempDir();
    const deps = { settingsRoot: makeTempDir(), defaultProjectsRoot: makeTempDir() };
    vi.stubEnv("NOMI_SETTINGS_DIR", deps.settingsRoot);
    vi.stubEnv("NOMI_PROJECTS_DIR", deps.defaultProjectsRoot);
    const { id } = createWorkspaceProject({ rootPath, record: { payload: { cut: "A" } } }, deps);
    const manifest = workspaceProjectFile(rootPath);
    const baseline = path.join(deps.settingsRoot, "workspace-sync-baseline.json");
    const a = JSON.parse(fs.readFileSync(manifest, "utf8"));
    const confirmed = readWorkspaceSyncBaseline(deps.settingsRoot, id, rootPath);
    if (!confirmed) throw new Error("Missing confirmed project");
    await saveWorkspaceProject(id, { kind: "content", baseRevision: confirmed.revision, payload: { cut: "B" } }, deps);
    const saved = readWorkspaceSyncBaseline(deps.settingsRoot, id, rootPath);
    if (!saved) throw new Error("Missing saved project");
    const { revision, contentHash } = saved;
    expect(revision).toBe(confirmed.revision + 1);
    const prepared = { ...confirmed, pending: { revision, contentHash } };
    fs.writeFileSync(baseline, JSON.stringify({ schemaVersion: 1, projects: { [id]: prepared } }));
    if (disk !== "B") {
      const b = JSON.parse(fs.readFileSync(manifest, "utf8"));
      await withWorkspaceManifestStagedTransaction(rootPath, (tx) => {
        tx.replaceJson(tx.manifestPath, disk === "A" ? a : { ...b, payload: { cut: "D" } });
      });
    }
    expect(readWorkspaceSyncBaseline(deps.settingsRoot, id, rootPath)).toEqual(prepared);
    const files = () => [manifest, workspaceProjectBackupFile(rootPath), recentWorkspacesPath(deps.settingsRoot)]
      .map(file => fs.readFileSync(file));
    const before = files();
    const evidence = fs.readFileSync(baseline);
    const createProject = vi.fn(createProjectAsync);
    const prepare = (root: string) => prepareWorkspaceRegistration(deps, root);
    expect((await prepare(rootPath)).status).toBe("existing");
    const picker = createWorkspacePicker({
      dialog: {
        showOpenDialog: async () => ({ canceled: false, filePaths: [rootPath] }),
        showMessageBox: vi.fn(async () => ({ response: 0 })),
      },
      prepare, isSafe: () => true, createProject,
    });
    const owner = { mainFrame: {}, isDestroyed: () => false };
    await picker.select(owner);
    const opened = await picker.open(owner, { rootPath, initialize: false });
    if (disk === "B") {
      expect.soft(readWorkspaceSyncBaseline(deps.settingsRoot, id, rootPath)).toEqual({ rootPath, revision, contentHash });
    } else {
      expect.soft(fs.readFileSync(baseline)).toEqual(evidence);
    }
    if (disk === "D") {
      const batch = await inspectProjectsSyncBatch(deps.settingsRoot, [id], { rootPathOf: () => rootPath });
      expect.soft(batch[id]?.status).toBe("external-change");
    }
    expect.soft(opened).toEqual(disk === "D" ? { registeredOnly: true } : { id });
    expect.soft(createProject).not.toHaveBeenCalled();
    expect(files()).toEqual(before);
  });

  function renameCase() {
    const base = makeTempDir();
    const deps = { settingsRoot: path.join(base, "settings"), defaultProjectsRoot: path.join(base, "default") };
    vi.stubEnv("NOMI_SETTINGS_DIR", deps.settingsRoot);
    vi.stubEnv("NOMI_PROJECTS_DIR", deps.defaultProjectsRoot);
    const original = path.join(base, "external", "Film");
    const { id, revision } = createWorkspaceProject({ rootPath: original, record: { name: "Film", payload: { cut: 1 } } }, deps);
    const evidence = () => [recentWorkspacesPath(deps.settingsRoot), path.join(deps.settingsRoot, "workspace-sync-baseline.json")]
      .map(file => fs.readFileSync(file));
    const manifests = (root: string) => [workspaceProjectFile(root), workspaceProjectBackupFile(root)].map(file => fs.readFileSync(file));
    async function copyTo(root: string) {
      const [main, backup] = manifests(original);
      fs.mkdirSync(root, { recursive: true });
      await withWorkspaceManifestStagedTransaction(root, tx => {
        tx.writeFile(tx.manifestPath, main!);
        tx.writeFile(workspaceProjectBackupFile(tx.canonicalRootPath), backup!);
      });
      expect(manifests(root)).toEqual(manifests(original));
    }
    async function choose(rootPath: string, between?: () => void) {
      let checks = 0;
      const picker = createWorkspacePicker({
        dialog: {
          showOpenDialog: async () => ({ canceled: false, filePaths: [rootPath] }),
          showMessageBox: async () => ({ response: 0 }),
        },
        prepare: async root => {
          if (++checks === 2) between?.();
          return prepareWorkspaceRegistration(deps, root);
        },
        isSafe: () => true,
        createProject: () => { throw new Error("must not initialize an existing project"); },
      });
      const owner = { mainFrame: {}, isDestroyed: () => false };
      await picker.select(owner);
      return picker.open(owner, { rootPath, initialize: false });
    }
    return { base, deps, original, id, revision, choose, evidence, manifests, copyTo };
  }

  it.each(["idle", "busy", "other busy", "started during confirmation", "old returned", "cancel",
    "linked run", "linked events", "linked snapshot"] as const)(
    "checks the selected folder for production work without relaxing the global guard (%s)", async (scenario) => {
      const f = renameCase();
      const moved = f.original + "-moved";
      const body = f.manifests(f.original);
      fs.renameSync(f.original, moved);
      function startRun(projectId: string, dir: string) {
        const repo = createProductionRunRepository({ projectDirResolver: key => key === projectId ? dir : null });
        repo.create({ projectId, runId: "run-1", playbook: { name: "brand.promo", version: "1.0.0" },
          origin: { host: "codex" }, brief: { goal: "Check relocation while busy" } });
        repo.execute(projectId, "run-1", { commandId: "start", type: "run.status", expectedRevision: 0,
          payload: { status: "running" }, issuedAt: "2026-08-08T08:00:00.000Z" });
        expect(repo.list(projectId)).toMatchObject([{ status: "running" }]);
      }
      const linked = scenario.startsWith("linked ");
      const paths = productionRunPaths(moved, "run-1");
      if (linked) {
        // Same fixture, still idle. None of these links are a trusted registration input.
        const repo = createProductionRunRepository({ projectDirResolver: () => moved });
        repo.create({ projectId: f.id, runId: "run-1", playbook: { name: "brand.promo", version: "1.0.0" },
          origin: { host: "codex" }, brief: { goal: "Idle project" } });
        const entry = scenario === "linked run" ? paths.dir : scenario === "linked events" ? paths.events : paths.snapshot;
        const other = path.join(f.base, "outside");
        fs.renameSync(entry, other);
        if (entry === paths.dir) fs.symlinkSync(other, entry, "junction");
        else if (process.platform === "win32") fs.linkSync(other, entry);
        else fs.symlinkSync(other, entry, "file");
      }
      if (scenario === "busy") startRun(f.id, moved);
      if (scenario === "other busy") {
        const rootPath = path.join(f.base, "other");
        const other = createWorkspaceProject({ rootPath, record: { name: "Other" } }, f.deps);
        startRun(other.id, rootPath);
      }
      const before = f.evidence();
      expect(hasInFlightProductionWork(), "global quit / upgrade still sees an unreadable old location").toBe(true);
      let questions = 0;
      const picker = createWorkspacePicker({
        dialog: {
          showOpenDialog: async () => ({ canceled: false, filePaths: [moved] }),
          showMessageBox: async options => {
            if (options.type === "info") return { response: 0 };
            expect(options.type).toBe("question");
            expect(options.detail?.split("\n").slice(-2)).toEqual([f.original + " →", moved]);
            questions += 1;
            if (scenario === "started during confirmation") startRun(f.id, moved);
            if (scenario === "old returned") fs.mkdirSync(f.original);
            return { response: scenario === "cancel" ? 0 : 1 };
          },
        },
        prepare: root => prepareWorkspaceRegistration(f.deps, root),
        isSafe: (...args) => !hasInFlightProductionWork(...args),
        createProject: () => { throw new Error("must not initialize"); },
      });
      const owner = { mainFrame: {}, isDestroyed: () => false };
      await picker.select(owner);
      const reads = vi.spyOn(fs, "readFileSync");
      const result = await picker.open(owner, { rootPath: moved, initialize: false });
      const names = reads.mock.calls.map(([file]) => file);
      reads.mockRestore();
      if (linked) expect(names).not.toContain(scenario === "linked snapshot" ? paths.snapshot : paths.events);
      const ok = scenario === "idle";
      expect(result).toEqual(ok ? { registeredOnly: true } : { canceled: true });
      expect(questions).toBe(linked || scenario === "busy" || scenario === "other busy" ? 0 : 1);
      expect(listRegisteredWorkspaceRoots(f.deps.settingsRoot).get(f.id)).toBe(ok ? moved : f.original);
      if (!ok) expect(f.evidence()).toEqual(before);
      expect(f.manifests(moved)).toEqual(body);
      expect(fs.existsSync(f.original)).toBe(scenario === "old returned");
    },
  );

  it("spelling-only rename keeps the registered key and uses live directory evidence", async () => {
    const f = renameCase();
    const selected = path.join(path.dirname(f.original), "film");
    const before = f.evidence();
    const bytes = f.manifests(f.original);
    fs.renameSync(f.original, selected);
    const oldStillResolves = fs.existsSync(f.original);
    const stat = fs.lstatSync(selected, { bigint: true });
    const provable = oldStillResolves && Boolean(stat.dev && stat.ino && stat.birthtimeNs);
    // Discovery must not silently switch the path-keyed sync baseline, even on Windows.
    await bindWorkspaceLocations(f.deps.settingsRoot, [{ id: f.id, name: "scanned", rootPath: selected }]);
    expect(f.evidence()).toEqual(before);
    expect(await f.choose(selected)).toEqual(provable ? { id: f.id } : { canceled: true });
    if (provable) {
      await withWorkspaceManifestStagedTransaction(selected, tx => {
        tx.replaceJson(tx.manifestPath, { ...JSON.parse(bytes[0]!.toString()), payload: { cut: "external" } });
      });
      expect(await f.choose(selected)).toEqual({ registeredOnly: true });
    } else if (!oldStillResolves) {
      // Case-sensitive volume: a second directory of the old spelling with identical bytes is still distinct.
      fs.mkdirSync(f.original);
      await withWorkspaceManifestStagedTransaction(f.original, tx => {
        tx.writeFile(tx.manifestPath, bytes[0]!);
        tx.writeFile(workspaceProjectBackupFile(tx.canonicalRootPath), bytes[1]!);
      });
      expect(await f.choose(selected)).toEqual({ canceled: true });
    }
    expect(f.evidence()).toEqual(before);
  });

  it("an older default copy cannot take an offline external registration, then the original returns", async () => {
    const f = renameCase();
    const copy = path.join(f.deps.defaultProjectsRoot, "Film");
    await f.copyTo(copy);
    const previous = f.manifests(copy);
    await saveWorkspaceProject(f.id, { kind: "content", baseRevision: f.revision, payload: { cut: 2 } }, f.deps);
    const current = f.manifests(f.original);
    expect(current[0]).not.toEqual(previous[0]);
    const before = f.evidence();
    const offline = path.join(f.base, "away");
    fs.renameSync(f.original, offline);
    expect((await listProjects()).filter(row => row.id === f.id)).toEqual([
      expect.objectContaining({ rootPath: f.original, missing: true, source: "folder" }),
    ]);
    expect(await f.choose(copy)).toEqual({ canceled: true });
    expect(await f.choose(offline)).toEqual({ canceled: true });
    expect(f.evidence()).toEqual(before);
    fs.renameSync(offline, f.original);
    expect(await f.choose(f.original)).toEqual({ id: f.id });
    expect(f.manifests(copy)).toEqual(previous);
    expect(f.manifests(f.original)).toEqual(current);
    expect(f.evidence()).toEqual(before);
  });

  it("rejects an identical replacement between the two picker inspections", async () => {
    const f = renameCase();
    const copy = path.join(f.base, "copy");
    await f.copyTo(copy);
    const before = f.evidence();
    const swap = vi.fn(() => {
      fs.renameSync(f.original, path.join(f.base, "away"));
      fs.renameSync(copy, f.original);
    });
    expect(await f.choose(f.original, swap)).toEqual({ canceled: true });
    expect(swap).toHaveBeenCalledOnce();
    expect(f.evidence()).toEqual(before);
  });

  it("returns canceled=true when user cancels folder selection", async () => {
    const dialog: WorkspaceFolderDialog = {
      showOpenDialog: vi.fn(async () => ({ canceled: true, filePaths: [] })),
    };

    await expect(selectWorkspaceFolder(dialog)).resolves.toEqual({ canceled: true });
  });

  it("returns selected rootPath when user chooses one directory", async () => {
    const rootPath = makeTempDir();
    const dialog: WorkspaceFolderDialog = {
      showOpenDialog: vi.fn(async () => ({ canceled: false, filePaths: [rootPath] })),
    };

    await expect(selectWorkspaceFolder(dialog)).resolves.toEqual({ canceled: false, rootPath: path.resolve(rootPath) });
    expect(dialog.showOpenDialog).toHaveBeenCalledWith(expect.objectContaining({ properties: expect.arrayContaining(["openDirectory"]) }));
  });

  it("opens existing workspace without reinitializing", async () => {
    const rootPath = makeTempDir();
    const existing = {
      id: "existing-id",
      name: "Existing Workspace",
      version: 2,
      createdAt: 100,
      updatedAt: 200,
      savedAt: 300,
      revision: 1,
      payload: { keep: true },
    };
    fs.mkdirSync(path.dirname(workspaceProjectFile(rootPath)), { recursive: true });
    fs.writeFileSync(workspaceProjectFile(rootPath), JSON.stringify(existing, null, 2));
    const createProject = vi.fn((payload: unknown) => ({ ...existing, ...(payload as object), id: existing.id, version: 2 }));

    await expect(openWorkspaceFolder({ rootPath }, { createProject })).resolves.toMatchObject({ id: "existing-id", name: "Existing Workspace", payload: { keep: true } });
    expect(createProject).toHaveBeenCalledWith({ rootPath: path.resolve(rootPath) });
  });

  it("initializes a workspace when requested and main process confirms", async () => {
    const rootPath = makeTempDir();
    const createProject = vi.fn((payload: unknown) => ({ id: "new-id", version: 2, name: "New Workspace", ...(payload as object) }));
    const confirmInitialize = vi.fn(async () => true);

    const opened = await openWorkspaceFolder({ rootPath, initialize: true, name: "New Workspace" }, { createProject, confirmInitialize });

    // 空目录初始化：确认回调收到 isEmpty=true（非空才需要额外提示）。
    expect(confirmInitialize).toHaveBeenCalledWith(path.resolve(rootPath), { isEmpty: true });
    expect(opened).toMatchObject({ id: "new-id", name: "New Workspace", rootPath: path.resolve(rootPath) });
    expect(createProject).toHaveBeenCalledWith({ rootPath: path.resolve(rootPath), name: "New Workspace" });
  });

  it("rejects initialization when main-process confirmation is canceled", async () => {
    const rootPath = makeTempDir();
    const createProject = vi.fn();
    const confirmInitialize = vi.fn(async () => false);

    await expect(openWorkspaceFolder({ rootPath, initialize: true }, { createProject, confirmInitialize })).rejects.toThrow(/canceled/i);
    expect(createProject).not.toHaveBeenCalled();
  });

  it("rejects rootPath values that were not selected by the native picker", async () => {
    const rootPath = makeTempDir();
    const createProject = vi.fn();
    const selectedRootPaths = new Set<string>();

    await expect(openWorkspaceFolder({ rootPath, initialize: true }, { createProject, selectedRootPaths, confirmInitialize: vi.fn(async () => true) })).rejects.toThrow(/native picker/i);
    expect(createProject).not.toHaveBeenCalled();
  });

  it("rejects empty rootPath instead of resolving to cwd", async () => {
    const createProject = vi.fn();

    await expect(openWorkspaceFolder({ rootPath: "", initialize: true }, { createProject, confirmInitialize: vi.fn(async () => true) })).rejects.toThrow(/rootPath is required/i);
    expect(createProject).not.toHaveBeenCalled();
  });

  it("throws when opening an uninitialized folder without initialize=true", async () => {
    const rootPath = makeTempDir();
    const createProject = vi.fn();

    await expect(openWorkspaceFolder({ rootPath }, { createProject })).rejects.toThrow(/not initialized/i);
    expect(createProject).not.toHaveBeenCalled();
  });
});

describe("assessWorkspaceFolderSafety（危险目录 denylist + 非空二次确认信号）", () => {
  it("拒绝 home 根目录本身并给出可读原因", () => {
    const home = makeTempDir("nomi-home-");
    const result = assessWorkspaceFolderSafety(home, { homedir: home });
    expect(result.ok).toBe(false);
    expect(result.ok ? "" : result.reason).toMatch(/主目录|home|系统/i);
  });

  it.each(["Pictures", "Music", "Desktop", "Documents", "Downloads", "Movies"])(
    "拒绝 home 下的系统关键目录 ~/%s（避免污染照片/音乐库）",
    (sub) => {
      const home = makeTempDir("nomi-home-");
      const target = path.join(home, sub);
      fs.mkdirSync(target, { recursive: true });
      const result = assessWorkspaceFolderSafety(target, { homedir: home });
      expect(result.ok).toBe(false);
    },
  );

  it("拒绝文件系统根 / 与 darwin 系统目录", () => {
    const home = makeTempDir("nomi-home-");
    expect(assessWorkspaceFolderSafety(path.parse(home).root, { homedir: home, platform: "darwin" }).ok).toBe(false);
    expect(assessWorkspaceFolderSafety("/System", { homedir: home, platform: "darwin" }).ok).toBe(false);
    expect(assessWorkspaceFolderSafety("/Applications", { homedir: home, platform: "darwin" }).ok).toBe(false);
    expect(assessWorkspaceFolderSafety("/Library", { homedir: home, platform: "darwin" }).ok).toBe(false);
  });

  it("允许 home 下的普通子目录（默认根之外的正常项目文件夹）且标记 isEmpty", () => {
    const home = makeTempDir("nomi-home-");
    const target = path.join(home, "My Nomi Projects", "Film One");
    fs.mkdirSync(target, { recursive: true });
    const result = assessWorkspaceFolderSafety(target, { homedir: home });
    expect(result).toEqual({ ok: true, isEmpty: true });
  });

  it("非空且无 Nomi 清单的目录返回 isEmpty=false（IPC 层据此要求二次确认）", () => {
    const home = makeTempDir("nomi-home-");
    const target = path.join(home, "Has Stuff");
    fs.mkdirSync(target, { recursive: true });
    fs.writeFileSync(path.join(target, "photo-1.jpg"), "x");
    fs.writeFileSync(path.join(target, "photo-2.jpg"), "x");
    const result = assessWorkspaceFolderSafety(target, { homedir: home });
    expect(result).toEqual({ ok: true, isEmpty: false });
  });

  it("已是 Nomi 工作区（含 .nomi/project.json）视为安全且不要求确认（isEmpty 语义=可直接打开）", () => {
    const home = makeTempDir("nomi-home-");
    const target = path.join(home, "Existing Nomi");
    fs.mkdirSync(path.dirname(workspaceProjectFile(target)), { recursive: true });
    fs.writeFileSync(workspaceProjectFile(target), JSON.stringify({ id: "x", version: 2 }));
    const result = assessWorkspaceFolderSafety(target, { homedir: home });
    expect(result).toEqual({ ok: true, isEmpty: true });
  });
});

describe("selectWorkspaceFolder 危险目录拦截", () => {
  it("用户选中危险目录时返回 rejected + 可读原因（不直接放行）", async () => {
    const home = makeTempDir("nomi-home-");
    const dialog: WorkspaceFolderDialog = {
      showOpenDialog: vi.fn(async () => ({ canceled: false, filePaths: [home] })),
    };

    const selection = await selectWorkspaceFolder(dialog, { homedir: home });
    expect(selection).toMatchObject({ canceled: false, rejected: true });
    expect("reason" in selection ? selection.reason : "").toMatch(/.+/);
  });
});

describe("openWorkspaceFolder 危险目录拦截 + 非空确认", () => {
  it("拒绝把外部危险目录初始化为工作区（即便已通过 picker 选中）", async () => {
    const home = makeTempDir("nomi-home-");
    const target = path.join(home, "Pictures");
    fs.mkdirSync(target, { recursive: true });
    const createProject = vi.fn();

    await expect(
      openWorkspaceFolder(
        { rootPath: target, initialize: true },
        { createProject, selectedRootPaths: new Set([path.resolve(target)]), homedir: home, confirmInitialize: vi.fn(async () => true) },
      ),
    ).rejects.toThrow();
    expect(createProject).not.toHaveBeenCalled();
  });

  it("初始化到非空非 Nomi 目录时，把 isEmpty=false 透传给确认回调", async () => {
    const home = makeTempDir("nomi-home-");
    const target = path.join(home, "Busy Folder");
    fs.mkdirSync(target, { recursive: true });
    fs.writeFileSync(path.join(target, "a.txt"), "x");
    const createProject = vi.fn((payload: unknown) => ({ id: "n", version: 2, ...(payload as object) }));
    const confirmInitialize = vi.fn(async () => true);

    await openWorkspaceFolder(
      { rootPath: target, initialize: true },
      { createProject, selectedRootPaths: new Set([path.resolve(target)]), homedir: home, confirmInitialize },
    );

    expect(confirmInitialize).toHaveBeenCalledWith(path.resolve(target), { isEmpty: false });
    expect(createProject).toHaveBeenCalled();
  });

  it("用户在确认回调中拒绝非空目录初始化时不创建项目", async () => {
    const home = makeTempDir("nomi-home-");
    const target = path.join(home, "Busy Folder 2");
    fs.mkdirSync(target, { recursive: true });
    fs.writeFileSync(path.join(target, "a.txt"), "x");
    const createProject = vi.fn();
    const confirmInitialize = vi.fn(async () => false);

    await expect(
      openWorkspaceFolder(
        { rootPath: target, initialize: true },
        { createProject, selectedRootPaths: new Set([path.resolve(target)]), homedir: home, confirmInitialize },
      ),
    ).rejects.toThrow(/canceled/i);
    expect(createProject).not.toHaveBeenCalled();
  });
});
