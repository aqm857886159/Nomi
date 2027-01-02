import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  discoverLegacyProjects,
  discoverLegacyProjectsOnce,
  legacyProjectFile,
  migrateLegacyProjectFolderAsync,
  resetLegacyDiscoveryGuard,
  suppressLegacyProjectRediscovery,
} from "./legacyProjectMigration";
import {
  WorkspaceManifestLockBusyError,
  releaseWorkspaceManifestLock,
  tryAcquireWorkspaceManifestLock,
} from "./workspaceManifestLock";
import { bindWorkspaceLocation } from "./workspaceRegistry";
import { diagnoseWorkspaceProject, readWorkspaceProjectAsync, recoverWorkspaceProject } from "./workspaceRepository";
import { ensureWorkspaceProjectIdentity } from "./workspaceProjectIdentity";
import { readWorkspaceSyncBaselineAsync } from "./workspaceSyncBaseline";
import { initializeWorkspace, readWorkspaceManifest, withWorkspaceManifestMutationSync } from "./workspaceManifest";
import { workspaceAssetsGeneratedDir, workspaceProjectBackupFile, workspaceProjectFile } from "./workspacePaths";

const tempRoots: string[] = [];

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-05-31T12:00:00Z"));
});

afterEach(() => {
  vi.useRealTimers();
  for (const root of tempRoots.splice(0)) {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

function makeTempDir(name = "nomi-legacy-migration-test-"): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), name));
  tempRoots.push(dir);
  return dir;
}

function writeLegacyProject(projectRoot: string, overrides: Record<string, unknown> = {}): void {
  fs.mkdirSync(projectRoot, { recursive: true });
  fs.writeFileSync(
    path.join(projectRoot, "project.json"),
    JSON.stringify(
      {
        id: "legacy-id",
        name: "Legacy Project",
        version: 1,
        createdAt: 100,
        updatedAt: 200,
        savedAt: 300,
        revision: 2,
        payload: { old: true },
        ...overrides,
      },
      null,
      2,
    ),
  );
}

describe("migrateLegacyProjectFolderAsync", () => {
  it("migrates legacy project.json into .nomi/project.json", async () => {
    const projectRoot = makeTempDir();
    writeLegacyProject(projectRoot);

    const migrated = await migrateLegacyProjectFolderAsync(projectRoot);
    const raw = JSON.parse(fs.readFileSync(workspaceProjectFile(projectRoot), "utf8"));

    expect(migrated).toMatchObject({
      id: "legacy-id",
      name: "Legacy Project",
      version: 2,
      createdAt: 100,
      updatedAt: 200,
      savedAt: 300,
      revision: 2,
      payload: { old: true },
      lastKnownRootPath: path.resolve(projectRoot),
    });
    expect(raw.rootPath).toBeUndefined();
    expect(fs.existsSync(path.join(projectRoot, "project.json"))).toBe(true);
  });

  it("does not duplicate already migrated projects", async () => {
    const projectRoot = makeTempDir();
    writeLegacyProject(projectRoot, { id: "legacy-id" });
    const first = await migrateLegacyProjectFolderAsync(projectRoot);
    fs.writeFileSync(
      path.join(projectRoot, "project.json"),
      JSON.stringify({ id: "changed", name: "Changed", version: 1 }),
    );

    const second = await migrateLegacyProjectFolderAsync(projectRoot);

    expect(second).toMatchObject({ id: first?.id, revision: first?.revision, payload: first?.payload });
    expect(JSON.parse(fs.readFileSync(workspaceProjectFile(projectRoot), "utf8")).id).toBe("legacy-id");
  });

  it("preserves an external manifest arriving before legacy migration", async () => {
    const root = makeTempDir();
    writeLegacyProject(root);
    const legacy = fs.readFileSync(legacyProjectFile(root));
    expect(readWorkspaceManifest(root, { localizeEmbeddedMedia: false })).toBeNull();

    // External sync publishes after the empty read, before the fallback takes the lock.
    const current = initializeWorkspace(root, { id: "legacy-id", name: "Synced" });
    const payload = { image: "data:image/png;base64,aGVsbG8=" };
    withWorkspaceManifestMutationSync(root, (context) =>
      context.replace({ ...current, revision: 3, payload }), {}, { localizeEmbeddedMedia: false });
    const manifest = workspaceProjectFile(root);
    const before = fs.readFileSync(manifest);

    const result = await migrateLegacyProjectFolderAsync(root);

    expect(fs.readFileSync(manifest)).toEqual(before);
    expect(fs.readFileSync(legacyProjectFile(root))).toEqual(legacy);
    expect(fs.readdirSync(workspaceAssetsGeneratedDir(root))).toEqual([]);
    expect(result).toMatchObject({ id: current.id, name: current.name, revision: 3, payload });
  });

  it("首次迁移正本暂存期间换入新版，拒绝本次后重开直接取得最新旧稿", async () => {
    const root = makeTempDir();
    const settingsRoot = makeTempDir();
    const deps = { settingsRoot, defaultProjectsRoot: makeTempDir() };
    writeLegacyProject(root, { payload: { image: "data:image/png;base64,aGVsbG8=" } });
    const original = fs.readFileSync(legacyProjectFile(root));
    const draft = JSON.parse(original.toString());
    bindWorkspaceLocation(settingsRoot, { id: draft.id, name: draft.name, rootPath: root, origin: { source: "folder" } });
    const newer = JSON.stringify({ ...draft, revision: 3, payload: { cut: 2 } });
    const backup = workspaceProjectBackupFile(root);
    const main = workspaceProjectFile(root);
    const rename = fs.rename.bind(fs);
    const renameAsync = fs.promises.rename.bind(fs.promises);
    let delivered = false;
    let keptSource = false;
    const afterStage = (to: fs.PathLike) => {
      // 真正的暂存文件写好，尚未进入正式正本的独占发表。
      if (path.basename(String(to)).startsWith(".project.json.") && String(to).endsWith(".tmp") && !delivered) {
        keptSource = fs.readFileSync(legacyProjectFile(root)).equals(original);
        expect(fs.existsSync(main)).toBe(false);
        delivered = true;
        fs.writeFileSync(legacyProjectFile(root), newer);
      }
    };
    const hook = vi.spyOn(fs, "rename").mockImplementation((from, to, done) =>
      rename(from, to, error => { if (!error) afterStage(to); done(error); }));
    const asyncHook = vi.spyOn(fs.promises, "rename").mockImplementation(async (from, to) => {
      await renameAsync(from, to);
      afterStage(to);
    });
    let failure: unknown;
    try { await migrateLegacyProjectFolderAsync(root); } catch (error) { failure = error; }
    finally { hook.mockRestore(); asyncHook.mockRestore(); }
    expect(delivered).toBe(true);
    expect(keptSource).toBe(true);
    expect(failure).toMatchObject({ message: "project_binding_stale" });
    expect(fs.readFileSync(legacyProjectFile(root), "utf8")).toBe(newer);
    expect(fs.existsSync(main)).toBe(false);
    const leftoverBackup = fs.existsSync(backup);
    expect(await readWorkspaceSyncBaselineAsync(settingsRoot, draft.id, root)).toBeNull();

    // 从真实打开和诊断入口重试。如果它给出唯一显式恢复，模拟创作者按下确认。
    let reopened = await readWorkspaceProjectAsync(draft.id, deps).catch(() => null);
    if (!reopened && diagnoseWorkspaceProject(draft.id, deps).recoverable) reopened = recoverWorkspaceProject(draft.id, deps);
    expect(reopened).toMatchObject({ revision: 3, payload: { cut: 2 } });
    expect(leftoverBackup).toBe(false);
    expect(fs.readFileSync(legacyProjectFile(root), "utf8")).toBe(newer);
    expect(JSON.parse(fs.readFileSync(main, "utf8")).revision).toBe(3);
    expect(JSON.parse(fs.readFileSync(backup, "utf8")).revision).toBe(3);
  });

  it("首次迁移正本已提交但备份失败，重开可读完整正本并补齐备份", async () => {
    const root = makeTempDir();
    const settingsRoot = makeTempDir();
    const deps = { settingsRoot, defaultProjectsRoot: makeTempDir() };
    writeLegacyProject(root);
    const original = fs.readFileSync(legacyProjectFile(root));
    const draft = JSON.parse(original.toString());
    bindWorkspaceLocation(settingsRoot, { id: draft.id, name: draft.name, rootPath: root, origin: { source: "folder" } });
    const main = workspaceProjectFile(root);
    const backup = workspaceProjectBackupFile(root);
    const rename = fs.promises.rename.bind(fs.promises);
    let failed = false;
    const hook = vi.spyOn(fs.promises, "rename").mockImplementation(async (from, to) => {
      if (String(to) === backup) {
        failed = true;
        throw Object.assign(new Error("backup disk write interrupted"), { code: "EIO" });
      }
      await rename(from, to);
    });
    try { await expect(migrateLegacyProjectFolderAsync(root)).rejects.toThrow("backup disk write interrupted"); }
    finally { hook.mockRestore(); }
    expect(failed).toBe(true);
    expect(fs.readFileSync(legacyProjectFile(root))).toEqual(original);
    expect(fs.existsSync(backup)).toBe(false);
    expect(await readWorkspaceSyncBaselineAsync(settingsRoot, draft.id, root)).toBeNull();
    expect(JSON.parse(fs.readFileSync(main, "utf8"))).toMatchObject({ revision: 2, payload: draft.payload });
    expect(await readWorkspaceProjectAsync(draft.id, deps)).toMatchObject({ revision: 2, payload: draft.payload });
    await ensureWorkspaceProjectIdentity(root, { settingsRoot });
    expect(JSON.parse(fs.readFileSync(backup, "utf8"))).toEqual(JSON.parse(fs.readFileSync(main, "utf8")));
  });

  it("首次迁移发布正本后，外部正本与备份到达，保留外来主备且不登记旧稿", async () => {
    const folder = makeTempDir();
    const settingsRoot = makeTempDir();
    const deps = { settingsRoot, defaultProjectsRoot: makeTempDir() };
    writeLegacyProject(folder);
    const draft = JSON.parse(fs.readFileSync(legacyProjectFile(folder), "utf8"));
    const original = fs.readFileSync(legacyProjectFile(folder));
    bindWorkspaceLocation(settingsRoot, { id: draft.id, name: draft.name, rootPath: folder, origin: { source: "folder" } });
    const newer = JSON.stringify({ ...draft, version: 2, revision: 3, payload: { cut: 2 } });
    const backup = workspaceProjectBackupFile(folder);
    const main = workspaceProjectFile(folder);
    let delivered = false;
    const afterMain = (target: fs.PathLike) => {
      if (String(target) !== main || delivered) return;
      delivered = true;
      fs.writeFileSync(main, newer);
      fs.writeFileSync(backup, newer);
    };
    const rename = fs.rename.bind(fs);
    const renameAsync = fs.promises.rename.bind(fs.promises);
    const unchecked = vi.spyOn(fs, "rename").mockImplementation((from, to, done) =>
      rename(from, to, error => { if (!error) afterMain(to); done(error); }));
    const checked = vi.spyOn(fs.promises, "rename").mockImplementation(async (from, to) => {
      await renameAsync(from, to);
      afterMain(to);
    });
    const outcome = await readWorkspaceProjectAsync(draft.id, deps)
      .then(record => ({ record }), error => ({ error })).finally(() => { checked.mockRestore(); unchecked.mockRestore(); });
    expect(delivered).toBe(true);
    expect(fs.readFileSync(legacyProjectFile(folder))).toEqual(original);
    expect(fs.readFileSync(main, "utf8")).toBe(newer);
    expect(fs.readFileSync(backup, "utf8")).toBe(newer);
    expect(await readWorkspaceSyncBaselineAsync(deps.settingsRoot, draft.id, folder)).toBeNull();
    expect(outcome).toMatchObject({ error: expect.objectContaining({ message: "project_binding_stale" }) });
  });

  it.each(["before claim", "after claim"] as const)("异步首迁在 %s 外部送达新版，保留外来正本并拒绝发表", async (phase) => {
    const folder = makeTempDir();
    const settingsRoot = makeTempDir();
    const deps = { settingsRoot, defaultProjectsRoot: makeTempDir() };
    writeLegacyProject(folder);
    const original = fs.readFileSync(legacyProjectFile(folder));
    const draft = JSON.parse(original.toString());
    bindWorkspaceLocation(settingsRoot, { id: draft.id, name: draft.name, rootPath: folder, origin: { source: "folder" } });
    const main = workspaceProjectFile(folder);
    const external = JSON.stringify({ ...draft, version: 2, revision: 3, payload: { cut: 2 } });
    let delivered = false;
    let observedClaim = false;
    const sendExternal = (target: fs.PathLike, occupied: boolean) => {
      if (String(target) !== main || delivered) return;
      if (occupied) {
        expect(fs.readFileSync(main)).toHaveLength(0);
        fs.renameSync(main, path.join(folder, "interrupted-claim"));
        observedClaim = true;
      }
      delivered = true;
      fs.writeFileSync(main, external, { flag: "wx" });
      expect(fs.readFileSync(main, "utf8")).toBe(external);
    };
    const open = fs.promises.open.bind(fs.promises);
    const lstat = fs.promises.lstat.bind(fs.promises);
    const rename = fs.promises.rename.bind(fs.promises);
    const openHook = vi.spyOn(fs.promises, "open").mockImplementation(async (...args) => {
      if (phase === "before claim" && args[1] === "wx") sendExternal(String(args[0]), false);
      return open(...args);
    });
    const statHook = vi.spyOn(fs.promises, "lstat").mockImplementation(async (...args) => {
      if (phase === "after claim" && String(args[0]) === main && fs.existsSync(main) && !delivered) {
        sendExternal(main, true);
      }
      return lstat(...args);
    });
    // 修复前没有独占身份，外来写者只能在普通原子替换调用这一点送入；用于同一条真实 I/O 红测。
    const renameHook = vi.spyOn(fs.promises, "rename").mockImplementation(async (from, to) => {
      if (!fs.existsSync(main)) sendExternal(to, false);
      await rename(from, to);
    });
    const outcome = await readWorkspaceProjectAsync(draft.id, deps).then(record => ({ record }), error => ({ error }))
      .finally(() => { openHook.mockRestore(); statHook.mockRestore(); renameHook.mockRestore(); });
    expect(delivered).toBe(true);
    expect(fs.readFileSync(main, "utf8")).toBe(external);
    expect(observedClaim).toBe(phase === "after claim");
    expect(fs.readFileSync(legacyProjectFile(folder))).toEqual(original);
    expect(fs.existsSync(workspaceProjectBackupFile(folder))).toBe(false);
    expect(await readWorkspaceSyncBaselineAsync(settingsRoot, draft.id, folder)).toBeNull();
    expect(outcome).toMatchObject({ error: expect.objectContaining({ message: "project_binding_stale" }) });
  });

  it("keeps existing assets and exports directories", async () => {
    const projectRoot = makeTempDir();
    writeLegacyProject(projectRoot, { payload: { image: "data:image/png;base64,aGVsbG8=" } });
    const source = fs.readFileSync(legacyProjectFile(projectRoot));
    fs.mkdirSync(path.join(projectRoot, "assets", "custom"), { recursive: true });
    fs.writeFileSync(path.join(projectRoot, "assets", "custom", "ref.png"), "png");
    fs.mkdirSync(path.join(projectRoot, "exports"), { recursive: true });
    fs.writeFileSync(path.join(projectRoot, "exports", "old.mp4"), "mp4");

    const migrated = await migrateLegacyProjectFolderAsync(projectRoot);

    expect(fs.readFileSync(legacyProjectFile(projectRoot))).toEqual(source);
    expect(migrated?.payload).toMatchObject({ image: expect.stringMatching(/^nomi-local:\/\/asset\//) });
    expect(JSON.parse(fs.readFileSync(workspaceProjectBackupFile(projectRoot), "utf8")).payload).toEqual(migrated?.payload);
    expect(fs.existsSync(path.join(projectRoot, "assets", "custom", "ref.png"))).toBe(true);
    expect(fs.existsSync(path.join(projectRoot, "exports", "old.mp4"))).toBe(true);
  });

  it("does not slim or migrate a legacy file outside the shared manifest transaction", async () => {
    vi.useRealTimers();
    const projectRoot = makeTempDir();
    writeLegacyProject(projectRoot, {
      payload: { image: "data:image/png;base64,aGVsbG8=" },
    });
    const legacyPath = path.join(projectRoot, "project.json");
    const before = fs.readFileSync(legacyPath, "utf8");
    const held = tryAcquireWorkspaceManifestLock(projectRoot, {
      ownerId: "other-writer",
      randomId: () => "other-writer-nonce",
    });

    try {
      await expect(migrateLegacyProjectFolderAsync(projectRoot)).rejects.toBeInstanceOf(WorkspaceManifestLockBusyError);
      expect(fs.readFileSync(legacyPath, "utf8")).toBe(before);
      expect(fs.existsSync(workspaceProjectFile(projectRoot))).toBe(false);
    } finally { releaseWorkspaceManifestLock(held); }
  });
});

describe("discoverLegacyProjects", () => {
  it("reads direct child legacy project summaries without migrating payloads", () => {
    const defaultRoot = makeTempDir();
    writeLegacyProject(path.join(defaultRoot, "Old Project"), { id: "old-project" });
    fs.mkdirSync(path.join(defaultRoot, "Not Project"));

    const projects = discoverLegacyProjects(defaultRoot);

    expect(projects.map((project) => project.id)).toEqual(["old-project"]);
    expect(projects[0]).toEqual(expect.not.objectContaining({ payload: expect.anything() }));
    expect(fs.existsSync(workspaceProjectFile(path.join(defaultRoot, "Old Project")))).toBe(false);
  });

  it("does not scan huge legacy payloads while reading summaries", () => {
    const defaultRoot = makeTempDir();
    const legacyRoot = path.join(defaultRoot, "Huge Project");
    const dataUrl = `data:image/png;base64,${"a".repeat(96 * 1024)}`;
    writeLegacyProject(legacyRoot, {
      id: "huge-project",
      name: "Huge Project",
      payload: { image: dataUrl },
    });

    const projects = discoverLegacyProjects(defaultRoot);

    expect(projects).toEqual([expect.objectContaining({ id: "huge-project", name: "Huge Project" })]);
    expect(fs.existsSync(workspaceProjectFile(legacyRoot))).toBe(false);
    expect(fs.existsSync(path.join(legacyRoot, "assets", "generated"))).toBe(false);
  });

  it("skips malformed legacy project files instead of failing the whole discovery", () => {
    const defaultRoot = makeTempDir();
    writeLegacyProject(path.join(defaultRoot, "Good Project"), { id: "good-project" });
    fs.mkdirSync(path.join(defaultRoot, "Broken Project"), { recursive: true });
    fs.writeFileSync(path.join(defaultRoot, "Broken Project", "project.json"), "{bad json");

    const projects = discoverLegacyProjects(defaultRoot);

    expect(projects.map((project) => project.id)).toEqual(["good-project"]);
  });
});

describe("discoverLegacyProjectsOnce（列举热路径解耦：一次性发现 guard）", () => {
  beforeEach(() => {
    resetLegacyDiscoveryGuard();
  });

  it("第一次发现真正扫盘并返回结果，后续同根调用不再扫盘（O(N) fs 读只跑一次）", async () => {
    const defaultRoot = makeTempDir();
    writeLegacyProject(path.join(defaultRoot, "Old Project"), { id: "old-project" });
    const readdirSpy = vi.spyOn(fs, "readdirSync");

    const first = await discoverLegacyProjectsOnce(defaultRoot);
    const firstReaddirCalls = readdirSpy.mock.calls.length;
    const second = await discoverLegacyProjectsOnce(defaultRoot);
    const secondReaddirCalls = readdirSpy.mock.calls.length;

    expect(first.map((project) => project.id)).toEqual(["old-project"]);
    expect(firstReaddirCalls).toBeGreaterThan(0);
    // 第二次调用不应再触发根目录扫描（解耦后列举不再每次 O(N) fs 读）。
    expect(second).toEqual([]);
    expect(secondReaddirCalls).toBe(firstReaddirCalls);
    readdirSpy.mockRestore();
  });

  it("已 suppress（removed-from-library）的项目不会被一次性发现复活", async () => {
    const defaultRoot = makeTempDir();
    const projectRoot = path.join(defaultRoot, "Suppressed Project");
    writeLegacyProject(projectRoot, { id: "suppressed-id" });
    // 用户把它从库里移除：写抑制标记（顶层 json 仍在）。
    await suppressLegacyProjectRediscovery(projectRoot);

    const discovered = await discoverLegacyProjectsOnce(defaultRoot);

    expect(discovered.map((project) => project.id)).not.toContain("suppressed-id");
  });

  it("resetLegacyDiscoveryGuard 后允许显式重新发现（首次启动/显式同步）", async () => {
    const defaultRoot = makeTempDir();
    writeLegacyProject(path.join(defaultRoot, "Resync Project"), { id: "resync-id" });

    expect((await discoverLegacyProjectsOnce(defaultRoot)).map((p) => p.id)).toEqual(["resync-id"]);
    // 不重置：同根再调返回空（已发现过）。
    expect(await discoverLegacyProjectsOnce(defaultRoot)).toEqual([]);
    // 显式重置后：再次真正发现。
    resetLegacyDiscoveryGuard();
    expect((await discoverLegacyProjectsOnce(defaultRoot)).map((p) => p.id)).toEqual(["resync-id"]);
  });
});
