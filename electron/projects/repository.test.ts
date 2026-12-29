import os from "node:os";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({
  // 和真 Electron 一样每个 name 一个目录（都在系统临时目录下）：全指向同一个目录时 userData 就把用户的项目文件夹都罩住了，入口会拒绝。
  app: {
    getPath: (name: string) => {
      const dir = path.join(os.tmpdir(), `electron-${name}`);
      fs.mkdirSync(dir, { recursive: true });
      return dir;
    },
    getAppPath: () => process.cwd(),
  },
}));

import {
  createProject,
  legacyProjectDirById,
  listProjects,
  normalizeProjectRecord,
  projectDirById,
  readProject,
  readProjectAsync,
  sanitizeName,
  saveProject,
} from "./repository";
import { findRecentWorkspace, recentWorkspacesPath } from "../workspace/workspaceRegistry";
import { workspaceProjectBackupFile, workspaceProjectFile } from "../workspace/workspacePaths";
import { nativeDirectoryInstance, WorkspaceFolderChangedError } from "../workspace/workspaceSyncBaseline";

describe("sanitizeName", () => {
  it("replaces filesystem-unsafe characters with underscore", () => {
    expect(sanitizeName('a/b:c*d?e"f')).toBe("a_b_c_d_e_f");
    expect(sanitizeName("a\\b|c<d>e")).toBe("a_b_c_d_e");
  });
  it("collapses whitespace and trims", () => {
    expect(sanitizeName("  hello   world  ")).toBe("hello world");
  });
  it("falls back when empty/blank", () => {
    expect(sanitizeName("")).toBe("Untitled");
    expect(sanitizeName("   ")).toBe("Untitled");
    expect(sanitizeName("", "Project")).toBe("Project");
  });
  it("caps length at 90 chars", () => {
    expect(sanitizeName("x".repeat(200)).length).toBe(90);
  });
});

describe("normalizeProjectRecord", () => {
  it("throws on non-object input", () => {
    expect(() => normalizeProjectRecord(null)).toThrow();
    expect(() => normalizeProjectRecord([])).toThrow();
    expect(() => normalizeProjectRecord("x")).toThrow();
  });
  it("fills defaults and sanitizes the name", () => {
    const rec = normalizeProjectRecord({ name: "My/Film" });
    expect(rec.id).toMatch(/^project-/);
    expect(rec.name).toBe("My_Film");
    expect(rec.revision).toBe(0);
    expect(rec.version).toBe(1);
    expect(typeof rec.createdAt).toBe("number");
    expect(typeof rec.updatedAt).toBe("number");
    expect(typeof rec.savedAt).toBe("number");
  });
  it("preserves a provided id and numeric timestamps", () => {
    const rec = normalizeProjectRecord({ id: " p1 ", name: "n", createdAt: 100, updatedAt: 200, revision: 5, version: 3 });
    expect(rec.id).toBe("p1");
    expect(rec.createdAt).toBe(100);
    expect(rec.updatedAt).toBe(200);
    expect(rec.revision).toBe(5);
    expect(rec.version).toBe(3);
  });
});

// 修「文件夹改名后 nomi-local 图全部 404 消失」：legacyProjectDirById 按内容（manifest id）
// 找回项目目录，必须同时认根 project.json（legacy）和 .nomi/project.json（workspace 清单）。
describe("legacyProjectDirById（folder rename 自愈）", () => {
  let root = "";
  let prevEnv: string | undefined;
  beforeEach(() => {
    prevEnv = process.env.NOMI_PROJECTS_DIR;
    root = fs.mkdtempSync(path.join(os.tmpdir(), "nomi-projroot-"));
    vi.stubEnv("NOMI_PROJECTS_DIR", root);
  });
  afterEach(() => {
    if (prevEnv === undefined) vi.stubEnv("NOMI_PROJECTS_DIR", undefined);
    else vi.stubEnv("NOMI_PROJECTS_DIR", prevEnv);
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("merges a view into the raw legacy record without filling timestamps or sanitizing names", async () => {
    const dir = path.join(root, "legacy");
    fs.mkdirSync(dir);
    const file = path.join(dir, "project.json");
    const shots = { zoom: 1, offset: { x: 1, y: 2 } };
    const cast = { zoom: 0.5, offset: { x: -3, y: 4 } };
    const raw = { id: "legacy-views", name: "My/Film", version: 1, payload: { categoryViewports: { shots } } };
    fs.writeFileSync(file, JSON.stringify(raw));
    await saveProject(raw.id, { kind: "viewports", payload: { categoryViewports: { cast } } });
    expect(JSON.parse(fs.readFileSync(file, "utf8"))).toEqual({ ...raw, payload: { categoryViewports: { shots, cast } } });
  });

  it("按根 project.json 找到 legacy 项目目录", () => {
    const dir = path.join(root, "any-renamed-folder");
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "project.json"), JSON.stringify({ id: "id-legacy", name: "L", version: 1 }));
    expect(legacyProjectDirById("id-legacy")).toBe(dir);
  });

  it("按 .nomi/project.json 找到被改名的 workspace 项目（核心修复）", () => {
    const dir = path.join(root, "renamed-after-move");
    fs.mkdirSync(path.join(dir, ".nomi"), { recursive: true });
    fs.writeFileSync(path.join(dir, ".nomi", "project.json"), JSON.stringify({ id: "id-nomi", name: "W", version: 1 }));
    expect(legacyProjectDirById("id-nomi")).toBe(dir);
  });

  it("找不到匹配 id 时返回 null", () => {
    expect(legacyProjectDirById("nope")).toBeNull();
  });
});

// 列表只读（2026-10-22，V-plibrary N1）：listProjects 不删任何项目。空白草稿回收曾挂在首次列举上，
// 列举是异步的，期间排队等锁的保存会被它删掉。读面也不做展示上的取舍（V-plibrary2 r3，用户拍板 B）：
// 刚新建、还没保存的空白项目照常在列表里——MCP、全部项目素材、走查都靠它找刚建的项目。
describe("listProjects 只读：所有登记过的项目都在、不删", () => {
  let projectsRoot = "";
  let settingsRoot = "";
  beforeEach(() => {
    projectsRoot = fs.mkdtempSync(path.join(os.tmpdir(), "nomi-gc-proj-"));
    settingsRoot = fs.mkdtempSync(path.join(os.tmpdir(), "nomi-gc-settings-"));
    vi.stubEnv("NOMI_PROJECTS_DIR", projectsRoot);
    vi.stubEnv("NOMI_SETTINGS_DIR", settingsRoot);
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    fs.rmSync(projectsRoot, { recursive: true, force: true });
    fs.rmSync(settingsRoot, { recursive: true, force: true });
  });

  it("keeps unregistered workspace media discoverable without opening a different root draft", async () => {
    const current = createProject({ name: "Current" });
    const fresh = path.join(settingsRoot, "fresh");
    vi.stubEnv("NOMI_SETTINGS_DIR", fresh);
    expect(findRecentWorkspace(fresh, current.id)).toBeNull();
    const folder = projectDirById(current.id)!;
    expect(JSON.parse(fs.readFileSync(workspaceProjectFile(folder), "utf8")).id).toBe(current.id);

    const legacy = { id: "old-draft", name: "Original", version: 1 };
    const oldFolder = path.join(projectsRoot, "legacy");
    fs.mkdirSync(oldFolder);
    const file = path.join(oldFolder, "project.json");
    fs.writeFileSync(file, JSON.stringify(legacy));
    expect(projectDirById(legacy.id)).toBe(oldFolder);
    expect(readProject(legacy.id)).toMatchObject(legacy);
    await expect(readProjectAsync(legacy.id)).resolves.toMatchObject(legacy);

    // Move only the old draft into the workspace. Neither project has been registered here.
    fs.renameSync(file, path.join(folder, "project.json"));
    for (const id of [legacy.id, current.id]) {
      expect(findRecentWorkspace(fresh, id)).toBeNull();
      expect.soft(projectDirById(id), id).toBe(id === current.id ? folder : null);
      expect.soft(readProject(id), id).toBeNull();
      expect.soft(await readProjectAsync(id), id).toBeNull();
    }
  });

  describe.each(["sync", "async"])("default project folder reused (%s)", (mode) => {
    const open = async (id: string) => mode === "sync" ? readProject(id) : readProjectAsync(id);

    it.each(["conflicting backup", "legacy shadow", "other project"])("protects the registered project against %s", async (scenario) => {
      const a = createProject({ name: "Original" });
      const b = createProject({ name: "Replacement" });
      const registered = findRecentWorkspace(settingsRoot, a.id)!;
      const root = registered.rootPath;
      expect(registered).toMatchObject({ source: "native", nativeRootPath: path.resolve(projectsRoot) });
      const instance = nativeDirectoryInstance(root);
      expect(instance).toMatch(/^[a-f0-9]{64}$/);
      const baseline = path.join(settingsRoot, "workspace-sync-baseline.json");
      expect(JSON.parse(fs.readFileSync(baseline, "utf8")).projects[a.id].nativeInstance).toBe(instance);

      // Keep A outside the legacy scan. Move a different real directory to the registered path.
      const original = path.join(settingsRoot, "parked");
      fs.renameSync(root, original);
      fs.renameSync(findRecentWorkspace(settingsRoot, b.id)!.rootPath, root);
      const replacement = nativeDirectoryInstance(root);
      expect(replacement).toMatch(/^[a-f0-9]{64}$/);
      expect(replacement).not.toBe(instance);
      const main = workspaceProjectFile(root);
      const backup = workspaceProjectBackupFile(root);
      const legacy = path.join(root, "project.json");
      const record = JSON.parse(fs.readFileSync(main, "utf8"));
      expect(record).toMatchObject({ id: b.id, immutableProjectUuid: expect.any(String), projectGeneration: 1 });
      expect(record.id).not.toBe(a.id);
      if (scenario === "conflicting backup") {
        // Same UUID and generation. Only the backup's project id disagrees.
        fs.writeFileSync(backup, JSON.stringify({ ...record, id: a.id }));
      } else if (scenario === "legacy shadow") {
        fs.writeFileSync(legacy, JSON.stringify({ id: a.id, name: "Untrusted draft", version: 1 }), { flag: "wx" });
      }
      const files = [workspaceProjectFile(original), workspaceProjectBackupFile(original), main, backup,
        recentWorkspacesPath(settingsRoot), baseline, ...(scenario === "legacy shadow" ? [legacy] : [])];
      const snapshot = () => files.map(file => fs.readFileSync(file));
      const before = snapshot();
      try {
        if (scenario === "conflicting backup") await expect(open(a.id)).rejects.toBeInstanceOf(WorkspaceFolderChangedError);
        else await expect(open(a.id)).resolves.toBeNull();
      } finally {
        expect(snapshot()).toEqual(before);
      }
    });
  });

  it("刚新建、零编辑的空白草稿就在列表里（带 rootPath）；列多少次都不删", async () => {
    const draft = createProject({ name: "刚建的空白", draft: true });
    const root = (findRecentWorkspace(settingsRoot, draft.id) as { rootPath: string }).rootPath;
    for (let round = 0; round < 2; round += 1) {
      expect((await listProjects()).find((p) => p.id === draft.id)).toMatchObject({ rootPath: root, draft: true, revision: 0 });
      expect(fs.existsSync(root)).toBe(true);
    }
  });

  it("非草稿项目照常显示", async () => {
    const keep = createProject({ name: "正常项目" });
    expect((await listProjects()).some((p) => p.id === keep.id)).toBe(true);
  });

  it("在创建入口冻结默认项目与打开文件夹的来源", () => {
    const native = createProject({ name: "默认位置项目" });
    const externalRoot = path.join(projectsRoot, "用户显式打开的文件夹");
    const external = createProject({ name: "外部文件夹", rootPath: externalRoot });

    expect(findRecentWorkspace(settingsRoot, native.id)).toMatchObject({
      source: "native",
      nativeRootPath: path.resolve(projectsRoot),
    });
    expect(findRecentWorkspace(settingsRoot, external.id)).toMatchObject({ source: "folder" });
  });

  it("打开已登记的项目只检查自己的目录，不同步探测无关项目所在的盘", async () => {
    const target = createProject({ name: "正在打开" });
    const otherRoot = path.join(projectsRoot, "另一个盘");
    createProject({ name: "无关项目", rootPath: otherRoot });
    fs.renameSync(otherRoot, path.join(projectsRoot, "暂时离线"));
    const probe = vi.spyOn(fs, "existsSync");
    try {
      await expect(readProjectAsync(target.id)).resolves.toMatchObject({ id: target.id });
      expect(probe.mock.calls.filter(([file]) => file === otherRoot)).toHaveLength(0);
    } finally {
      probe.mockRestore();
    }
  });

  it("登记位置离线时，异步打开不借用默认位置里的同号旧项目", async () => {
    const drive = path.join(projectsRoot, "外接盘");
    const rootPath = path.join(drive, "原项目");
    const target = createProject({ name: "原项目", rootPath });
    fs.renameSync(drive, path.join(projectsRoot, "暂时离线"));
    const copy = path.join(projectsRoot, "同号旧项目");
    fs.mkdirSync(copy);
    fs.writeFileSync(path.join(copy, "project.json"), JSON.stringify({ id: target.id, name: "同号旧项目" }));

    await expect(readProjectAsync(target.id)).resolves.toBeNull();
    expect(findRecentWorkspace(settingsRoot, target.id)).toMatchObject({ rootPath, missing: true });
  });

  // 「启动时对全库做一遍工作」的成本正比于库大小（2026-09-03-startup-library-discovery-rescan 同一 class）：
  // 一次 listProjects 里，每个项目的 manifest 只被快照读一次。判据取跨模块 spy 观测到的读次数，不用耗时断言（R18）。
  it("一次列举里每个项目的 manifest 只被快照读一次", async () => {
    createProject({ name: "上个进程的空白", draft: true });
    const keep = createProject({ name: "正常项目" });

    // 在文件系统这一层数清单读，不换掉主人的读函数：快照读走 fs.promises.readFile 读 <项目>/.nomi/project.json。
    const keepDir = path.resolve((findRecentWorkspace(settingsRoot, keep.id) as { rootPath: string }).rootPath);
    const keepManifest = path.join(keepDir, ".nomi", "project.json");
    const originalReadFile = fs.promises.readFile.bind(fs.promises);
    let keepReads = 0;
    const spy = vi.spyOn(fs.promises, "readFile").mockImplementation((async (...args: Parameters<typeof fs.promises.readFile>) => {
      if (path.resolve(String(args[0])) === keepManifest) keepReads += 1;
      return originalReadFile(...args);
    }) as typeof fs.promises.readFile);
    try {
      await listProjects();
      expect(keepReads).toBe(1);
    } finally {
      spy.mockRestore();
    }
  });
});
