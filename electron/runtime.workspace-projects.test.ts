import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, assert, beforeEach, describe, expect, it, vi } from "vitest";
import { restoreProjectBackup } from "../tests/world/replicateProject";
import { createProjectAsync, readProjectAsync, updateProject } from "./projects/repository";
import { getSettingsRoot } from "./runtimePaths";
import { initializeWorkspace } from "./workspace/workspaceManifest";
import { withWorkspaceManifestStagedTransaction } from "./workspace/workspaceManifestTransaction";
import { bindWorkspaceLocation } from "./workspace/workspaceRegistry";
import { readWorkspaceProject } from "./workspace/workspaceRepository";
import { inspectWorkspaceSync } from "./workspace/workspaceSync";
import { nativeDirectoryInstance, readWorkspaceSyncBaseline, writeWorkspaceSyncBaselineAsync } from "./workspace/workspaceSyncBaseline";
import { fixtureRename } from "./projects/__tests__/fixtureRename";
import { createProject, deleteProject, listProjects, readProject, resolveProjectRelativePath, saveProject } from "./runtime";
import { canCreateSymlink } from "./testSupport/canCreateSymlink";
import { workspaceProjectFile } from "./workspace/workspacePaths";

const tempRoots: string[] = [];
const canCreateDirSymlink = canCreateSymlink("dir");
let mockedDocumentsRoot = "";
let mockedUserDataRoot = "";

vi.mock("electron", () => ({
  app: {
    getPath: (name: string) => {
      if (name === "documents") return mockedDocumentsRoot;
      if (name === "userData") return mockedUserDataRoot;
      return mockedUserDataRoot;
    },
    getAppPath: () => process.cwd(),
  },
  // 系统回收站用临时目录假扮：删项目文件夹进回收站（⑭），原路径不在了、文件还能还原。
  shell: {
    trashItem: async (target: string) => {
      const bin = fs.mkdtempSync(path.join(os.tmpdir(), "nomi-runtime-trash-"));
      fs.renameSync(target, path.join(bin, path.basename(target)));
    },
  },
}));

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-05-31T12:00:00Z"));
  mockedDocumentsRoot = makeTempDir("nomi-runtime-documents-");
  mockedUserDataRoot = makeTempDir("nomi-runtime-user-data-");
  vi.stubEnv("NOMI_PROJECTS_DIR", undefined);
});

afterEach(() => {
  vi.useRealTimers();
  vi.stubEnv("NOMI_PROJECTS_DIR", undefined);
  for (const root of tempRoots.splice(0)) {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

function makeTempDir(name = "nomi-runtime-workspace-test-"): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), name));
  tempRoots.push(dir);
  return dir;
}

async function stageExternalPayload(root: string, payload: object) {
  await withWorkspaceManifestStagedTransaction(root, tx => {
    const original = tx.readJson(tx.manifestPath) as object;
    tx.replaceJson(tx.manifestPath, { ...original, payload });
  });
}

describe("runtime workspace project APIs", () => {
  it("createProject accepts rootPath and writes .nomi/project.json", async () => {
    const workspaceRoot = makeTempDir();

    const created = createProject({ rootPath: workspaceRoot, name: "Runtime Workspace", payload: { scenes: [] } });

    expect(created).toMatchObject({
      name: "Runtime Workspace",
      version: 2,
      payload: { scenes: [] },
    });
    expect(fs.existsSync(workspaceProjectFile(workspaceRoot))).toBe(true);
    expect((await listProjects())[0]).toMatchObject({ id: created.id, name: "Runtime Workspace", missing: false });
  });

  it.each(["folder", "native"])("returns the directory identity on the first async %s receipt without saving it in the project", async kind => {
    const created = await createProjectAsync({ ...(kind === "folder" ? { rootPath: makeTempDir() } : {}), name: "First open", payload: {} });
    const root = "lastKnownRootPath" in created ? String(created.lastKnownRootPath) : "";
    expect(path.isAbsolute(root)).toBe(true);
    expect(created.nativeDirectoryInstance).toBe(nativeDirectoryInstance(root));
    expect(await readProjectAsync(created.id)).toEqual(created);
    expect(JSON.parse(fs.readFileSync(workspaceProjectFile(root), "utf8"))).not.toHaveProperty("nativeDirectoryInstance");
  });

  it("readProject finds a workspace project outside the default projects root", () => {
    const defaultRoot = path.join(mockedDocumentsRoot, "Nomi Projects");
    const workspaceRoot = makeTempDir();

    const created = createProject({ rootPath: workspaceRoot, name: "Outside Default", payload: { script: "hello" } });

    expect(workspaceRoot.startsWith(defaultRoot)).toBe(false);
    expect(readProject(created.id)).toEqual(created);
  });

  it.each(["sync", "async"])("binds an existing folder on first %s registration before a same-id replacement", async mode => {
    const rootPath = path.join(makeTempDir(), "film");
    const { id } = initializeWorkspace(rootPath, { name: "Existing", payload: {} });
    const settings = getSettingsRoot();
    expect(readWorkspaceSyncBaseline(settings, id, rootPath)).toBeNull();
    const instance = nativeDirectoryInstance(rootPath);
    expect(instance).toBeTruthy();

    const opened = mode === "sync" ? createProject({ rootPath }) : await createProjectAsync({ rootPath });
    expect(opened).toMatchObject({ id, nativeDirectoryInstance: instance });
    const verified = vi.fn();
    expect(readWorkspaceSyncBaseline(settings, id, rootPath, "registered", verified)).toMatchObject({ rootPath });
    expect.soft(verified).toHaveBeenCalledWith(instance);

    const parked = rootPath + "-original";
    fs.renameSync(rootPath, parked);
    restoreProjectBackup(parked, rootPath);
    const replacement = nativeDirectoryInstance(rootPath);
    expect(replacement).toBeTruthy();
    expect(replacement).not.toBe(instance);
    expect(() => readProject(id)).toThrow("Workspace folder changed");
  });

  it.each(["folder", "native"])("rejects a same-id %s replacement before a synchronous read can rewrite its media", async kind => {
    const selected = kind === "folder" ? { rootPath: path.join(makeTempDir(), "film") } : {};
    const created = createProject({ ...selected, name: "Original", payload: {} });
    const root = "lastKnownRootPath" in created ? String(created.lastKnownRootPath) : "";
    expect(path.isAbsolute(root)).toBe(true);
    const instance = created.nativeDirectoryInstance;
    expect(instance).toBeTruthy();
    const file = workspaceProjectFile(root);
    await stageExternalPayload(root, { image: "data:image/png;base64,aGVsbG8=" });
    const before = fs.readFileSync(file);
    const parked = root + "-original";
    fs.renameSync(root, parked);
    restoreProjectBackup(parked, root);
    expect(nativeDirectoryInstance(root)).not.toBe(instance);
    expect(fs.readFileSync(file)).toEqual(before);
    expect.soft(() => readProject(created.id)).toThrow("Workspace folder changed");
    expect.soft(fs.readFileSync(file).equals(before)).toBe(true);
    expect.soft(fs.existsSync(path.join(root, "assets"))).toBe(false);
    fs.renameSync(root, root + "-copy");
    fs.renameSync(parked, root);
    expect(readProject(created.id)).toMatchObject({ id: created.id, nativeDirectoryInstance: instance });
    expect(fs.readFileSync(file)).toEqual(before);
  });

  it("leaves external embedded media intact until an accepted project opens for migration", async () => {
    const workspaceRoot = makeTempDir();
    const created = createProject({ rootPath: workspaceRoot, name: "Slim Embedded", payload: {} });
    const manifestPath = workspaceProjectFile(workspaceRoot);
    const dataUrl = "data:image/png;base64,aGVsbG8=";
    const bloated = {
      ...created,
      payload: {
        generationCanvas: {
          nodes: [
            {
              id: "node-1",
              result: {
                id: "result-1",
                type: "image",
                url: dataUrl,
                createdAt: 1,
              },
            },
          ],
          edges: [],
          selectedNodeIds: [],
          groups: [],
        },
      },
    };
    await stageExternalPayload(workspaceRoot, bloated.payload);
    const external = fs.readFileSync(manifestPath);
    expect(readProject(created.id)?.payload).toEqual(bloated.payload);
    expect(fs.readFileSync(manifestPath)).toEqual(external);
    // 另一份本机项目库只知道路径，尚无同步登记。查内容也不代表可以改写。
    const fresh = { settingsRoot: makeTempDir(), defaultProjectsRoot: makeTempDir() };
    bindWorkspaceLocation(fresh.settingsRoot, {
      id: created.id, name: created.name, rootPath: workspaceRoot, origin: { source: "folder" },
    });
    expect(readWorkspaceSyncBaseline(fresh.settingsRoot, created.id, workspaceRoot)).toBeNull();
    expect(readWorkspaceProject(created.id, fresh)?.payload).toEqual(bloated.payload);
    expect(fs.readFileSync(manifestPath)).toEqual(external);

    const settings = getSettingsRoot();
    const prior = readWorkspaceSyncBaseline(settings, created.id, workspaceRoot);
    if (!prior) throw new Error("Missing initial registration");
    const inspection = await inspectWorkspaceSync(workspaceRoot, created.id, prior);
    expect(inspection.status).toBe("external-change");
    const { observedRevision, contentHash } = inspection;
    if (observedRevision === null || !contentHash) throw new Error("Missing manifest");
    expect(await writeWorkspaceSyncBaselineAsync(settings, created.id, {
      rootPath: workspaceRoot, revision: observedRevision, contentHash,
    }, { inspected: prior })).toBe(true);

    const read = await readProjectAsync(created.id) as typeof bloated;
    const rawAfterRead = fs.readFileSync(manifestPath, "utf8");
    const localizedUrl = read.payload.generationCanvas.nodes[0].result.url;

    expect(localizedUrl).toMatch(/^nomi-local:\/\/asset\//);
    expect(rawAfterRead).not.toContain(dataUrl);
    expect(rawAfterRead).toContain("nomi-local://asset/");
    expect(fs.readdirSync(path.join(workspaceRoot, "assets", "generated", "2026-05-31"))).toHaveLength(1);
  });

  it("saveProject updates workspace manifest payload", async () => {
    const workspaceRoot = makeTempDir();
    const created = createProject({ rootPath: workspaceRoot, name: "Save Runtime", payload: { draft: 1 } });
    const rename = fixtureRename(created.id, "Saved Runtime");
    vi.setSystemTime(new Date("2026-05-31T12:30:00Z"));

    const receipt = await saveProject(created.id, rename);
    expect(receipt).toMatchObject({
      kind: "rename", name: "Saved Runtime", previousName: created.name,
      parentRevision: created.revision, revision: (created.revision ?? 0) + 1,
    });
    expect(readProject(created.id)?.payload).toEqual({ draft: 1 });
    const saved = await saveProject(created.id, { kind: "content", baseRevision: receipt!.revision, payload: { draft: 2 } });
    const raw = JSON.parse(fs.readFileSync(workspaceProjectFile(workspaceRoot), "utf8"));

    expect(saved).toMatchObject({
      id: created.id,
      name: "Saved Runtime",
      updatedAt: Date.parse("2026-05-31T12:30:00Z"),
      savedAt: Date.parse("2026-05-31T12:30:00Z"),
      revision: (created.revision ?? 0) + 2,
      payload: { draft: 2 },
    });
    expect(raw.name).toBe("Saved Runtime");
    expect(raw.payload).toEqual({ draft: 2 });
  });

  it("deleteProject 对外部「打开文件夹」项目只解绑,绝不删用户目录", async () => {
    // makeTempDir() 在默认根之外 = 外部文件夹(folder source):真删盘绝不碰用户内容。
    const workspaceRoot = makeTempDir();
    const created = createProject({ rootPath: workspaceRoot, name: "Remove Reference", payload: {} });

    const result = await deleteProject(created.id, "delete-files");

    expect(result).toEqual({ id: created.id, deleted: false });
    expect(readProject(created.id)).toBeNull();
    expect(fs.existsSync(workspaceProjectFile(workspaceRoot))).toBe(true);
  });

  it("deleteProject 对 native(默认根内)项目：整个文件夹进系统回收站，原路径不在了", async () => {
    // 不传 rootPath 才是产品里的“新建项目”；显式 rootPath 永远代表用户“打开文件夹”。
    const created = createProject({ name: "Native Proj", payload: {} });
    const nativeRoot = String((created as { lastKnownRootPath?: string }).lastKnownRootPath || "");
    expect(nativeRoot.startsWith(path.join(mockedDocumentsRoot, "Nomi Projects"))).toBe(true);

    const result = await deleteProject(created.id, "delete-files");

    expect(result).toEqual({ id: created.id, deleted: true });
    expect(readProject(created.id)).toBeNull();
    expect(fs.existsSync(nativeRoot)).toBe(false); // 进了回收站：原路径不再存在
  });

  it("listProjects migrates legacy projects from the default projects root into the workspace registry", async () => {
    const defaultRoot = path.join(mockedDocumentsRoot, "Nomi Projects");
    const legacyRoot = path.join(defaultRoot, "Legacy Project");
    fs.mkdirSync(legacyRoot, { recursive: true });
    fs.writeFileSync(
      path.join(legacyRoot, "project.json"),
      JSON.stringify({
        id: "legacy-id",
        name: "Legacy Project",
        version: 1,
        createdAt: 100,
        updatedAt: 200,
        savedAt: 300,
        revision: 2,
        payload: { old: true },
      }),
    );

    const projects = (await listProjects());

    expect(projects).toEqual([expect.objectContaining({ id: "legacy-id", name: "Legacy Project", version: 2 })]);
    expect(fs.existsSync(workspaceProjectFile(legacyRoot))).toBe(false);
    expect(readProject("legacy-id")?.payload).toEqual({ old: true });
    expect(fs.existsSync(workspaceProjectFile(legacyRoot))).toBe(false);
    expect((await readProjectAsync("legacy-id"))?.payload).toEqual({ old: true });
    expect(fs.existsSync(workspaceProjectFile(legacyRoot))).toBe(true);
  });

  it("只列项目与同步读旧稿的文件清单和字节不变；异步打开才迁移内嵌媒体", async () => {
    const defaultRoot = path.join(mockedDocumentsRoot, "Nomi Projects");
    const legacyRoot = path.join(defaultRoot, "Bloated Legacy");
    const dataUrl = "data:image/png;base64,aGVsbG8=";
    fs.mkdirSync(legacyRoot, { recursive: true });
    fs.writeFileSync(
      path.join(legacyRoot, "project.json"),
      JSON.stringify({
        id: "bloated-legacy-id",
        name: "Bloated Legacy",
        version: 1,
        createdAt: 100,
        updatedAt: 200,
        savedAt: 300,
        revision: 2,
        payload: { image: dataUrl },
      }),
    );

    const snapshot = () => (fs.readdirSync(legacyRoot, { recursive: true }) as string[]).sort().map(relative => {
      const full = path.join(legacyRoot, relative);
      return [relative, fs.lstatSync(full).isDirectory() ? null : fs.readFileSync(full)];
    });
    const before = snapshot();
    const original = fs.readFileSync(path.join(legacyRoot, "project.json"));

    expect((await listProjects())).toEqual([expect.objectContaining({ id: "bloated-legacy-id", name: "Bloated Legacy" })]);
    expect(snapshot()).toEqual(before);

    const read = readProject("bloated-legacy-id");
    expect(snapshot()).toEqual(before);
    assert(read && read.payload && typeof read.payload === "object" && "image" in read.payload);
    expect(read.payload.image).toBe(dataUrl);
    // 同步旧稿是内存底稿，任何通常的整份内容、视角或未授权后台更新都不能借它创建现代正本。
    await expect(saveProject("bloated-legacy-id", { kind: "content", baseRevision: 2, payload: read.payload })).rejects.toThrow("project_binding_stale");
    await expect(saveProject("bloated-legacy-id", { kind: "viewports", payload: { categoryViewports: {} } })).rejects.toThrow("project_binding_stale");
    const change = vi.fn((current) => current);
    await expect(updateProject("bloated-legacy-id", change)).rejects.toThrow("project_binding_stale");
    expect(change).not.toHaveBeenCalled();
    expect(snapshot()).toEqual(before);

    const opened = await readProjectAsync("bloated-legacy-id") as { payload: { image: string } } | null;
    const rawManifestAfterRead = fs.readFileSync(workspaceProjectFile(legacyRoot), "utf8");
    expect(opened?.payload.image).toMatch(/^nomi-local:\/\/asset\//);
    expect(fs.readFileSync(path.join(legacyRoot, "project.json"))).toEqual(original);
    expect(rawManifestAfterRead).not.toContain(dataUrl);
    expect(rawManifestAfterRead).toContain("nomi-local://asset/");
    expect(fs.readdirSync(path.join(legacyRoot, "assets", "generated", "2026-05-31"))).toHaveLength(1);
  });

  (canCreateDirSymlink ? it : it.skip)("resolveProjectRelativePath rejects symlink escapes from a workspace project", () => {
    const workspaceRoot = makeTempDir();
    const outsideRoot = makeTempDir("nomi-runtime-outside-");
    const created = createProject({ rootPath: workspaceRoot, name: "Symlink Runtime", payload: {} });
    fs.writeFileSync(path.join(outsideRoot, "secret.txt"), "secret");
    fs.symlinkSync(outsideRoot, path.join(workspaceRoot, "linked-outside"), "dir");

    expect(() => resolveProjectRelativePath(created.id, "linked-outside/secret.txt")).toThrow(/inside the selected workspace|escapes project root/i);
  });

  it("deleteProject does not make migrated legacy projects reappear on the next list", async () => {
    const defaultRoot = path.join(mockedDocumentsRoot, "Nomi Projects");
    const legacyRoot = path.join(defaultRoot, "Deleted Legacy");
    fs.mkdirSync(legacyRoot, { recursive: true });
    fs.writeFileSync(
      path.join(legacyRoot, "project.json"),
      JSON.stringify({ id: "delete-legacy-id", name: "Deleted Legacy", version: 1, payload: {} }),
    );
    expect((await listProjects())).toEqual([expect.objectContaining({ id: "delete-legacy-id" })]);

    // 迁移后该 legacy 项目位于默认根内 = native：整个文件夹进回收站，原路径不在了，自然不会再被 list 重发现。
    await expect(deleteProject("delete-legacy-id", "delete-files")).resolves.toEqual({ id: "delete-legacy-id", deleted: true });

    expect(fs.existsSync(legacyRoot)).toBe(false);
    expect((await listProjects())).toEqual([]);
    expect(readProject("delete-legacy-id")).toBeNull();
  });

  it("createProject without a rootPath auto-creates a folder under the default projects root", async () => {
    // 「新建项目」入口：不带 rootPath 时不再报错，而是在默认根下自动建项目文件夹，
    // 复用 workspace 的初始化/注册/资源落盘（这样用户不必每次选文件夹）。
    const defaultRoot = path.join(mockedDocumentsRoot, "Nomi Projects");

    const created = createProject({ name: "No Folder", payload: { scenes: [] } });

    expect(created).toMatchObject({ name: "No Folder", version: 2, payload: { scenes: [] } });
    expect(fs.existsSync(defaultRoot)).toBe(true);
    const summary = (await listProjects()).find((item) => item.id === created.id);
    expect(summary).toMatchObject({ id: created.id, name: "No Folder", missing: false });
    const rootPath = summary?.rootPath ?? "";
    expect(rootPath.startsWith(defaultRoot)).toBe(true);
    expect(fs.existsSync(workspaceProjectFile(rootPath))).toBe(true);
    expect(readProject(created.id)).toEqual(created);
  });

  it("does not create new fixed-root projects when saving an unknown project id", async () => {
    await expect(saveProject("missing-id", { kind: "content", baseRevision: 0, payload: {} })).rejects.toThrow(/workspace project/i);
    expect((await listProjects())).toEqual([]);
  });

  it("listProjects derives source: native for default-root projects, folder for external ones", async () => {
    // 「新建项目」→ 落默认根 → native；「打开文件夹」绑外部目录 → folder。
    // 靠目录位置派生，无需 schema 迁移（项目卡来源徽标 #B 的数据来源）。
    const defaultRoot = path.join(mockedDocumentsRoot, "Nomi Projects");
    const externalRoot = makeTempDir("nomi-runtime-external-");

    const nativeProject = createProject({ name: "Native One", payload: { scenes: [] } });
    const folderProject = createProject({ rootPath: externalRoot, name: "Folder One", payload: { scenes: [] } });

    expect(externalRoot.startsWith(defaultRoot)).toBe(false);

    const projects = (await listProjects());
    const native = projects.find((item) => item.id === nativeProject.id);
    const folder = projects.find((item) => item.id === folderProject.id);

    expect(native).toMatchObject({ id: nativeProject.id, source: "native" });
    expect(folder).toMatchObject({ id: folderProject.id, source: "folder" });
  });

  it("listProjects keeps a native project whose folder vanished outside the app: card marked missing, registry untouched", async () => {
    // 「项目在哪」收敛单第 1 条（用户 2026-10-29 批准）：以前这里「native 文件夹没了 = 真删」就摘登记（06-14 的自愈）。
    // 文件夹不在 ≠ 用户删了：改名、挪走、升级清掉安装目录、同步盘晚挂载都是「不在」。卡片一直标「找不到」，
    // 直到用户自己移除或重新打开那个文件夹；列表读面不摘登记。
    const nativeProject = createProject({ name: "Native Ghost", payload: { scenes: [] } });
    const rootPath = (await listProjects()).find((item) => item.id === nativeProject.id)?.rootPath ?? "";
    expect(rootPath).not.toBe("");

    // 模拟「文件夹被外部删掉 / 挪走」。
    fs.rmSync(rootPath, { recursive: true, force: true });

    expect((await listProjects()).find((item) => item.id === nativeProject.id)).toMatchObject({ source: "native", missing: true, rootPath });
    // 再列举仍在（登记没被摘）：不是每次现算出来的幽灵。
    expect((await listProjects()).map((item) => item.id)).toEqual([nativeProject.id]);
    expect(readProject(nativeProject.id)).toBeNull();
    expect(fs.existsSync(rootPath)).toBe(false);
  });

  it("listProjects keeps external folder projects when their root is temporarily unavailable", async () => {
    // 外部「打开文件夹」绑定的盘可能临时卸载(U盘/外置盘/网络盘)→ missing 是临时态,
    // 回来即恢复,绝不自动摘除(否则盘回来用户的项目就找不回了)。
    const externalRoot = makeTempDir("nomi-runtime-external-missing-");
    const folderProject = createProject({ rootPath: externalRoot, name: "Folder Detached", payload: { scenes: [] } });

    fs.rmSync(externalRoot, { recursive: true, force: true });

    const summary = (await listProjects()).find((item) => item.id === folderProject.id);
    expect(summary).toMatchObject({ id: folderProject.id, source: "folder", missing: true });
  });

  it("listProjects does not avalanche-prune native projects when the default root itself is gone", async () => {
    // 防雪崩:默认根整体不可访问(被移走/同步中)时,native 项目都会 missing,
    // 但此时不能清——可能只是根临时不在,清了等于把整库误删。
    const defaultRoot = path.join(mockedDocumentsRoot, "Nomi Projects");
    const a = createProject({ name: "Native A", payload: { scenes: [] } });
    const b = createProject({ name: "Native B", payload: { scenes: [] } });

    // 整个默认根消失(模拟根目录被移走/同步未就绪)。
    fs.rmSync(defaultRoot, { recursive: true, force: true });

    const projects = (await listProjects());
    expect(projects.find((item) => item.id === a.id)).toMatchObject({ missing: true });
    expect(projects.find((item) => item.id === b.id)).toMatchObject({ missing: true });
  });
});
