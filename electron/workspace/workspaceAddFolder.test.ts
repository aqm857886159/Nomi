/**
 * 「选文件夹」加一个工程：只看所选的这个，和库里别的工程好不好、在不在盘上无关。
 * 老工程取自 0.18.0 自己写下的真实数据：只有 project.json，没有备份，也没有后来才有的身份。
 */
import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { MessageBoxOptions } from "electron";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { makeTempDir } from "../../scripts/_test-temp.mjs";
import { restoreProjectBackup } from "../../tests/world/replicateProject";
import { copyOldUserData, resolveOldUserData } from "../../tests/world/oldUserData.mjs";
import { desktopT } from "../desktopStrings";
import { deleteProject, listProjects } from "../projects/repository";
import { readProjectForOpening } from "../projects/projectOpenRead";
import { resetLegacyDiscoveryGuard } from "./legacyProjectMigration";
import { registerOnboardingDemoAssetSourceDir } from "../onboarding/demoAssetSource";
import { legacyDraftInstance, legacyProjectFile, removedFromLibraryMarkerPath } from "./legacyProjectSnapshot";
import { createWorkspacePicker } from "./workspaceIpc";
import { inspectProjectsSyncBatch } from "./workspaceSyncIpc";
import { readWorkspaceSyncBaselineAsync } from "./workspaceSyncBaseline";
import * as workspaceSyncBaseline from "./workspaceSyncBaseline";
import { withWorkspaceManifestStagedTransaction } from "./workspaceManifestTransaction";
import { workspaceNomiDir, workspaceProjectBackupFile, workspaceProjectFile } from "./workspacePaths";
import { prepareOpenedWorkspaceIdentity } from "./workspaceProjectIdentity";
import { bindWorkspaceLocation, listRecentWorkspaces, listRegisteredWorkspaceRoots, recentWorkspacesPath } from "./workspaceRegistry";
import { inspectWorkspaceRecovery, prepareWorkspaceRegistration, type RegistrationRefusal } from "./workspaceRegistryRecovery";
import { createWorkspaceProjectAsync, listWorkspaceProjects, readWorkspaceProject, readWorkspaceProjectAsync, resolveWorkspaceProjectDir } from "./workspaceRepository";

const OLD_ID = "workspace-28b80026-eb11-4e70-bacc-7965fa2cee0a";
const OLD_NAME = "示例：修好一个小机器人";

let base = "";
let deps = { settingsRoot: "", defaultProjectsRoot: "" };
beforeEach(() => {
  base = fs.realpathSync(makeTempDir("nomi-add-folder-"));
  deps = { settingsRoot: path.join(base, "settings"), defaultProjectsRoot: path.join(base, "projects") };
  fs.mkdirSync(deps.settingsRoot);
  fs.mkdirSync(deps.defaultProjectsRoot);
  vi.stubEnv("NOMI_SETTINGS_DIR", deps.settingsRoot);
  vi.stubEnv("NOMI_PROJECTS_DIR", deps.defaultProjectsRoot);
});

/** 0.18.0 写下的工程，原样放到 folder。 */
function oldProject(folder: string): string {
  const from = path.join(resolveOldUserData("projects/v0.18.0-robot-example").dir, "userData/Nomi Projects/robot-example");
  copyOldUserData(from, folder);
  return folder;
}
const register = (rootPath: string, id: string, name: string) =>
  bindWorkspaceLocation(deps.settingsRoot, { id, name, rootPath, origin: { source: "folder" } });
/** 在另一台电脑上建好的正常工程：文件齐全，这台电脑的登记里没有它。 */
async function goodProject(folder: string, id?: string) {
  const { id: created } = await createWorkspaceProjectAsync(
    { rootPath: folder, record: { ...(id ? { id } : {}), name: "正常工程", payload: { cut: 1 } }, origin: { source: "folder" } },
    { ...deps, settingsRoot: path.join(base, "another-computer") });
  return created;
}
/** 文件夹里有哪些文件、每个文件的字节指纹和改动时间。 */
function fingerprint(root: string): Record<string, string> {
  return Object.fromEntries((fs.readdirSync(root, { recursive: true }) as string[]).sort().flatMap(rel => {
    const full = path.join(root, rel);
    const stat = fs.lstatSync(full, { bigint: true });
    return stat.isFile() ? [[rel, `${stat.mtimeNs}:${crypto.createHash("sha256").update(fs.readFileSync(full)).digest("hex")}`]] : [];
  }));
}
const library = () => listRecentWorkspaces(deps.settingsRoot).map(row => row.id).sort();
const select = (folder: string) => prepareWorkspaceRegistration(deps, folder);
/** 换位置才问的那一道。纯新增不该走到这里。 */
const busy = vi.fn(() => false);
/** 真的从「选文件夹」走一遍；answer 是他在每个提示框里点的那个按钮。 */
async function pick(folder: string, answer = 1, whileAsking?: () => void) {
  const shown: MessageBoxOptions[] = [];
  const folders: string[] = [];
  const picker = createWorkspacePicker({
    dialog: {
      showOpenDialog: async () => ({ canceled: false, filePaths: [folder] }),
      showMessageBox: async options => {
        shown.push(options);
        if (options.type === "question") whileAsking?.();
        return { response: answer };
      },
    },
    prepare: select, isSafe: busy, openPath: async opened => folders.push(opened),
    createProject: () => { throw new Error("加进来不该新建工程"); },
  });
  const owner = { mainFrame: {}, isDestroyed: () => false };
  await picker.select(owner);
  const result = await picker.open(owner, { rootPath: folder, initialize: false });
  return { result, shown, folders };
}
async function add(folder: string) {
  busy.mockClear();
  const { result, shown } = await pick(folder);
  expect(result, JSON.stringify(shown)).toEqual({ registeredOnly: true });
  expect(shown).toHaveLength(1);
  expect(shown[0]!.detail).toContain(folder);
  expect(busy, "只多写一行，不问别的工程忙不忙").not.toHaveBeenCalled();
}
/** 没加进来，提示里说清是哪一个、在哪。 */
async function refused(folder: string, reason: RegistrationRefusal["reason"], where = { name: "", rootPath: folder }) {
  const table = recentWorkspacesPath(deps.settingsRoot);
  const before = fs.existsSync(table) ? fs.readFileSync(table) : null;
  const { result, shown, folders } = await pick(folder);
  expect(result).toEqual({ canceled: true });
  expect(shown.map(({ detail }) => detail)).toEqual([desktopT(`workspace.recovery.${reason}`, { name: where.name, path: where.rootPath })]);
  expect(shown[0]!.detail).toContain(where.rootPath);
  expect(fs.existsSync(table) ? fs.readFileSync(table) : null).toEqual(before);
  return { message: shown[0]!.message, folders };
}
/** 用工程文件自己的写口弄坏它。 */
const overwrite = (root: string, file: (root: string) => string, bytes: Buffer | string) =>
  withWorkspaceManifestStagedTransaction(root, tx => tx.writeFile(file(tx.canonicalRootPath), Buffer.from(bytes)));

describe("库里别的工程不挡住加一个正常的", () => {
  const neighbours: Array<[string, () => Promise<string>]> = [
    ["老工程登记在外部文件夹", async () => {
      const root = oldProject(path.join(base, "client", "robot"));
      register(root, OLD_ID, OLD_NAME);
      return root;
    }],
    ["老工程躺在默认项目目录、没登记", async () => oldProject(path.join(deps.defaultProjectsRoot, "robot"))],
    ["现在的工程被删掉备份", async () => {
      const root = path.join(base, "client", "no-backup");
      register(root, await goodProject(root), "缺备份");
      fs.unlinkSync(workspaceProjectBackupFile(root));
      return root;
    }],
    ["另一个正常工程躺在默认项目目录、没登记", async () => {
      const root = path.join(deps.defaultProjectsRoot, "neighbour");
      await goodProject(root);
      return root;
    }],
    ["库里的工程正被别处保存", async () => {
      const root = path.join(base, "client", "saving");
      register(root, await goodProject(root), "正在保存");
      fs.mkdirSync(path.join(root, ".nomi", "manifest-transaction.lock"));
      return root;
    }],
    ["库里的工程文件夹还在、内容没了", async () => {
      const root = path.join(base, "client", "emptied");
      register(root, await goodProject(root), "空了");
      fs.renameSync(path.join(root, ".nomi"), path.join(base, "moved-away"));
      return root;
    }],
    ["库里工程的移动硬盘没接上", async () => {
      const root = path.join(base, "drive", "offline");
      register(root, await goodProject(root), "在移动硬盘上");
      fs.renameSync(path.join(base, "drive"), path.join(base, "drive-unplugged"));
      return path.join(base, "drive-unplugged", "offline");
    }],
  ];

  it.each(neighbours)("%s", async (_name, place) => {
    const neighbour = await place();
    const rows = library();
    const before = fingerprint(neighbour);
    const folder = path.join(base, "work", "good");
    const id = await goodProject(folder);
    const chosen = fingerprint(folder);

    await add(folder);

    expect(library()).toEqual([...rows, id].sort());
    expect(fingerprint(neighbour), "看别人的时候一个字节都不写").toEqual(before);
    expect(fingerprint(folder), "加进来只登记位置，不改所选文件夹").toEqual(chosen);
  });

  it("确认框开着时，别的工程保存了一次，不影响这次加入", async () => {
    const other = path.join(base, "client", "other");
    register(other, await goodProject(other), "别的工程");
    const folder = path.join(base, "work", "good");
    await goodProject(folder);
    const { result } = await pick(folder, 1, () => fs.utimesSync(workspaceProjectFile(other), new Date(), new Date()));
    expect(result).toEqual({ registeredOnly: true });
  });

  it("确认框开着时，另一个进程往库里登记了一个：那一行还在，再选一次两个都在", async () => {
    const folder = path.join(base, "work", "good");
    const id = await goodProject(folder);
    const other = path.join(base, "client", "other");
    const otherId = await goodProject(other);
    const script = path.join(base, "writer.ts");
    fs.writeFileSync(script, `import { bindWorkspaceLocation } from ${JSON.stringify(path.resolve(__dirname, "workspaceRegistry.ts"))};
      bindWorkspaceLocation(${JSON.stringify(deps.settingsRoot)}, { id: ${JSON.stringify(otherId)}, name: "另一个进程", rootPath: ${JSON.stringify(other)}, origin: { source: "folder" } });`);
    const { result, shown } = await pick(folder, 1, () => {
      const writer = spawnSync(process.execPath, [path.resolve(__dirname, "../../node_modules/tsx/dist/cli.mjs"), script], { encoding: "utf8" });
      expect(writer.status, writer.stderr).toBe(0);
    });
    expect(result).toEqual({ canceled: true });
    expect(shown.at(-1)!.message).toBe(desktopT("workspace.recovery.changed"));
    expect(library()).toEqual([otherId]);
    await add(folder);
    expect(library()).toEqual([id, otherId].sort());
  });
});

describe("老工程本身选得进来", () => {
  it("仅加入后刷新项目库，显示随包示例封面，但直到打开才迁移图片", async () => {
    const folder = oldProject(path.join(base, "robot"));
    const before = fingerprint(folder);
    registerOnboardingDemoAssetSourceDir(() => path.resolve("resources/onboarding-demo"));
    try {
      await add(folder);
      const [card] = await listWorkspaceProjects(deps);
      const other = path.join(base, "other");
      await goodProject(other);
      await add(other);
      expect(await listWorkspaceProjects(deps)).toHaveLength(2);
      expect(fingerprint(folder)).toEqual(before);
      expect(card).toMatchObject({ id: OLD_ID, name: OLD_NAME, thumbnail: expect.stringMatching(/^data:image\/jpeg;base64,/) });
      expect(await readWorkspaceProjectAsync(OLD_ID, deps)).toMatchObject({ id: OLD_ID });
      expect(fs.readFileSync(workspaceProjectFile(folder), "utf8")).toContain("nomi-local://asset/");
    } finally {
      registerOnboardingDemoAssetSourceDir(null);
    }
  });

  it("只有根目录旧稿也能加入和重选，打开才迁移，升级后丢了正本不能拿旧稿顶替", async () => {
    const folder = path.join(base, "first-cut");
    const copy = path.join(base, "other-copy");
    const draft = { id: "first-cut", name: "初剪", version: 1, createdAt: 100, updatedAt: 200, payload: { cut: 1 } };
    for (const root of [folder, copy]) {
      fs.mkdirSync(root);
      await overwrite(root, legacyProjectFile, JSON.stringify(draft));
      fs.rmdirSync(workspaceNomiDir(root));
    }
    const before = fingerprint(folder);
    await add(folder);
    expect(await listWorkspaceProjects(deps)).toMatchObject([{ id: draft.id, name: draft.name, missing: false }]);
    expect(await pick(folder)).toMatchObject({ result: { id: draft.id }, shown: [] });
    expect(fingerprint(folder)).toEqual(before);
    const opened = await readWorkspaceProjectAsync(draft.id, deps);
    expect(opened).toMatchObject({ id: draft.id, payload: draft.payload });
    const identity = await prepareOpenedWorkspaceIdentity(draft.id, opened)();
    expect(JSON.parse(fs.readFileSync(workspaceProjectBackupFile(folder), "utf8"))).toMatchObject({
      id: draft.id, immutableProjectUuid: identity.immutableProjectUuid, payload: draft.payload,
    });
    await refused(copy, "same-project", { name: draft.name, rootPath: folder });
    fs.unlinkSync(workspaceProjectFile(folder));
    await refused(folder, "main-missing");
    fs.unlinkSync(workspaceProjectBackupFile(folder));
    const remaining = fingerprint(folder);
    expect(await readWorkspaceProjectAsync(draft.id, deps)).toBeNull();
    expect(readWorkspaceProject(draft.id, deps)).toBeNull();
    expect(fingerprint(folder)).toEqual(remaining);
  });

  const rootDraft = async (folder: string, marker = false) => {
    const draft = { id: "root-only-cut", name: "初剪", version: 1, createdAt: 100, updatedAt: 200, payload: { cut: 1 } };
    fs.mkdirSync(folder, { recursive: true });
    await overwrite(folder, legacyProjectFile, JSON.stringify(draft));
    if (marker) {
      await overwrite(folder, removedFromLibraryMarkerPath, "removed");
    } else fs.rmdirSync(workspaceNomiDir(folder));
    return draft;
  };

  it("整个旧项目目录通过链接登记过，查路径不写盘，第一次打开才迁移目标目录", async () => {
    const actual = path.join(base, "original");
    const alias = path.join(base, "linked-project");
    const draft = await rootDraft(actual);
    const before = fingerprint(actual);
    fs.symlinkSync(actual, alias, "junction");
    register(alias, draft.id, draft.name);
    expect(resolveWorkspaceProjectDir(draft.id, deps)).toBe(alias);
    expect(fingerprint(actual)).toEqual(before);
    const stat = fs.promises.stat.bind(fs.promises);
    let denied = false;
    const refuseMetadata = vi.spyOn(fs.promises, "stat").mockImplementation(async (...args) => {
      if (String(args[0]) === alias) {
        denied = true;
        throw Object.assign(new Error("permission denied"), { code: "EACCES" });
      }
      return stat(...args);
    });
    try { expect(await readWorkspaceProjectAsync(draft.id, deps)).toBeNull(); }
    finally { refuseMetadata.mockRestore(); }
    expect(denied).toBe(true);
    expect(fingerprint(actual)).toEqual(before);
    const missing = path.join(base, "missing-target");
    fs.unlinkSync(alias);
    fs.symlinkSync(missing, alias, "junction");
    expect(legacyDraftInstance(alias)).toBeUndefined();
    expect(await readWorkspaceProjectAsync(draft.id, deps)).toBeNull();
    expect(fs.existsSync(missing)).toBe(false);
    fs.unlinkSync(alias);
    fs.symlinkSync(actual, alias, "junction");
    const opened = await readProjectForOpening(draft.id);
    expect(opened).toMatchObject({ id: draft.id, payload: draft.payload, nativeDirectoryInstance: expect.any(String) });
    const identity = await prepareOpenedWorkspaceIdentity(draft.id, opened)();
    for (const file of [workspaceProjectFile(actual), workspaceProjectBackupFile(actual)]) {
      expect(JSON.parse(fs.readFileSync(file, "utf8"))).toMatchObject({
        id: draft.id, payload: draft.payload, immutableProjectUuid: identity.immutableProjectUuid,
      });
    }
    const rootDraftPath = path.relative(actual, legacyProjectFile(actual));
    expect(fingerprint(actual)[rootDraftPath]).toBe(before[rootDraftPath]);
    expect(fs.lstatSync(alias).isSymbolicLink()).toBe(true);
  });

  it.each(["missing", "empty", "invalid", "different-id", "different-uuid", "different-generation"])(
    "opens the primary only when backup damage carries no conflicting identity (%s)", async (kind) => {
      const folder = path.join(base, "modern");
      const id = await goodProject(folder);
      await add(folder);
      const main = fs.readFileSync(workspaceProjectFile(folder));
      const primary = JSON.parse(main.toString("utf8"));
      const backup = workspaceProjectBackupFile(folder);
      const foreign = {
        ...primary,
        ...(kind === "different-id" && { id: "other-project" }),
        ...(kind === "different-uuid" && { immutableProjectUuid: "12345678-1234-4234-8234-123456789abc" }),
        ...(kind === "different-generation" && { projectGeneration: primary.projectGeneration + 1 }),
      };
      if (kind === "missing") fs.unlinkSync(backup);
      else fs.writeFileSync(backup, kind === "empty" ? "" : kind === "invalid" ? "{truncated" : JSON.stringify(foreign));
      const originalBackup = fs.existsSync(backup) ? fs.readFileSync(backup) : undefined;
      if (kind.startsWith("different")) {
        await expect(readProjectForOpening(id)).rejects.toMatchObject({ name: "WorkspaceProjectIdentityUnavailableError" });
      } else {
        const opened = await readProjectForOpening(id);
        expect(opened).toMatchObject({ id, payload: { cut: 1 } });
        await expect(prepareOpenedWorkspaceIdentity(id, opened)()).resolves.toMatchObject({ projectId: id });
      }
      expect(fs.readFileSync(workspaceProjectFile(folder))).toEqual(main);
      if (originalBackup) expect(fs.readFileSync(backup)).toEqual(originalBackup);
    },
  );

  it("recognizes the exact moved version on the first check and still exposes a later side copy", async () => {
    const folder = path.join(base, "before-the-move");
    const moved = path.join(base, "after-the-move");
    const { id } = await createWorkspaceProjectAsync(
      { rootPath: folder, record: { name: "剪辑", payload: { cut: 1 } }, origin: { source: "folder" } }, deps);
    await deleteProject(id, "unbind");
    fs.renameSync(folder, moved);
    const file = workspaceProjectFile(moved);
    const prior = JSON.parse(fs.readFileSync(file, "utf8"));
    await overwrite(moved, workspaceProjectFile, JSON.stringify({ ...prior, revision: prior.revision + 1, payload: { cut: 2 } }));
    expect((await pick(moved)).result).toEqual({ registeredOnly: true });
    const inspect = async () => (await inspectProjectsSyncBatch(deps.settingsRoot, [id], {
      rootPathOf: () => moved, readOnly: true, libraryView: true,
    }))[id];
    expect(await inspect()).toMatchObject({ status: "ready" });
    expect(await readProjectForOpening(id)).toMatchObject({ id, payload: { cut: 2 } });

    fs.writeFileSync(path.join(path.dirname(file), "project (other copy).json"), JSON.stringify({ ...prior, payload: { cut: 3 } }));
    expect(await inspect()).toMatchObject({ status: "ready", syncConflictIds: [expect.stringMatching(/^[a-f0-9]{64}$/)] });
  });

  it("把「仅加入」的第二笔写卡住时，后台同步检查绝不能在两笔之间看到「有新版本」", async () => {
    const folder = path.join(base, "before-race-move");
    const moved = path.join(base, "after-race-move");
    const { id } = await createWorkspaceProjectAsync(
      { rootPath: folder, record: { name: "剪辑", payload: { cut: 1 } }, origin: { source: "folder" } }, deps);
    await deleteProject(id, "unbind");
    fs.renameSync(folder, moved);
    const file = workspaceProjectFile(moved);
    const prior = JSON.parse(fs.readFileSync(file, "utf8"));
    await overwrite(moved, workspaceProjectFile, JSON.stringify({ ...prior, revision: prior.revision + 1, payload: { cut: 2 } }));

    const realWrite = workspaceSyncBaseline.writeWorkspaceSyncBaselineAsync;
    let reachedBaseline!: () => void;
    let releaseBaseline!: () => void;
    const baselineEntered = new Promise<void>(resolve => { reachedBaseline = resolve; });
    const baselineHold = new Promise<void>(resolve => { releaseBaseline = resolve; });
    const spy = vi.spyOn(workspaceSyncBaseline, "writeWorkspaceSyncBaselineAsync").mockImplementation(async (...args) => {
      if (args[1] === id) {
        reachedBaseline();
        await baselineHold;
      }
      return realWrite(...args);
    });
    const registryFile = recentWorkspacesPath(deps.settingsRoot);
    const realRenameSync = fs.renameSync;
    let inspectedBeforeRegistry = false;
    let registeredBeforeRegistryWrite: string | undefined;
    const renameSpy = vi.spyOn(fs, "renameSync").mockImplementation((from, to) => {
      if (String(to) === registryFile && !inspectedBeforeRegistry) {
        inspectedBeforeRegistry = true;
        registeredBeforeRegistryWrite = listRegisteredWorkspaceRoots(deps.settingsRoot).get(id);
      }
      return realRenameSync(from, to);
    });

    try {
      const picking = pick(moved);
      await baselineEntered;
      const midBatch = await inspectProjectsSyncBatch(deps.settingsRoot, [id], {
        rootPathOf: pid => listRegisteredWorkspaceRoots(deps.settingsRoot).get(pid) ?? null,
        libraryView: true,
      });
      expect(midBatch[id]?.status).not.toBe("external-change");
      expect(listRegisteredWorkspaceRoots(deps.settingsRoot).get(id)).toBeUndefined();
      releaseBaseline();
      expect((await picking).result).toEqual({ registeredOnly: true });
      expect(inspectedBeforeRegistry).toBe(true);
      expect(registeredBeforeRegistryWrite).toBeUndefined();
    } finally {
      releaseBaseline();
      spy.mockRestore();
      renameSpy.mockRestore();
    }

    const afterBatch = await inspectProjectsSyncBatch(deps.settingsRoot, [id], {
      rootPathOf: pid => listRegisteredWorkspaceRoots(deps.settingsRoot).get(pid) ?? null,
      libraryView: true,
    });
    expect(afterBatch[id]).toMatchObject({ status: "ready" });
  });

  it("异步新建把基线写卡住时，后台查新项目也不会误报「有新版本」", async () => {
    const folder = path.join(base, "fresh-order");
    const id = "fresh-order-project";
    const realWrite = workspaceSyncBaseline.writeWorkspaceSyncBaselineAsync;
    let reached!: () => void;
    let release!: () => void;
    const entered = new Promise<void>(resolve => { reached = resolve; });
    const hold = new Promise<void>(resolve => { release = resolve; });
    const spy = vi.spyOn(workspaceSyncBaseline, "writeWorkspaceSyncBaselineAsync").mockImplementation(async (...args) => {
      if (args[1] === id) {
        reached();
        await hold;
      }
      return realWrite(...args);
    });
    try {
      const creating = createWorkspaceProjectAsync(
        { rootPath: folder, record: { id, name: "新片", payload: { cut: 1 } }, origin: { source: "folder" } },
        deps,
      );
      await entered;
      const midBatch = await inspectProjectsSyncBatch(deps.settingsRoot, [id], {
        rootPathOf: pid => listRegisteredWorkspaceRoots(deps.settingsRoot).get(pid) ?? null,
        readOnly: true,
        libraryView: true,
      });
      expect(midBatch[id]?.status).not.toBe("external-change");
      release();
      await creating;
    } finally {
      release();
      spy.mockRestore();
    }
    expect(listRegisteredWorkspaceRoots(deps.settingsRoot).get(id)).toBe(folder);
    expect(await readWorkspaceSyncBaselineAsync(deps.settingsRoot, id, folder)).toMatchObject({ rootPath: folder, revision: 0 });
  });

  it("does not treat an empty modern manifest as a first-migration claim in another settings directory", async () => {
    const folder = path.join(base, "upgraded-on-other-computer");
    const draft = await rootDraft(folder);
    await add(folder);
    expect(await readProjectForOpening(draft.id)).toMatchObject({ id: draft.id, payload: draft.payload });
    const secondSettings = path.join(base, "second-settings");
    bindWorkspaceLocation(secondSettings, { id: draft.id, name: draft.name, rootPath: folder, origin: { source: "folder" } });
    vi.stubEnv("NOMI_SETTINGS_DIR", secondSettings);
    const backup = workspaceProjectBackupFile(folder);
    await overwrite(folder, workspaceProjectFile, "");
    fs.unlinkSync(backup);
    for (const backupBytes of [undefined, ""]) {
      if (backupBytes !== undefined) await overwrite(folder, workspaceProjectBackupFile, backupBytes);
      const before = fingerprint(folder);
      const outcome = await readProjectForOpening(draft.id);
      expect(outcome).toBeNull();
      expect(fingerprint(folder)).toEqual(before);
    }
    expect(fs.existsSync(path.join(secondSettings, "workspace-sync-baseline.json"))).toBe(false);
  });

  it("整目录链接重定向，即便两个目录指向同一份旧稿文件也要认出换了目标", async () => {
    const [first, second, alias] = ["first", "second", "alias"].map(name => path.join(base, name));
    await rootDraft(first);
    fs.mkdirSync(second);
    fs.linkSync(legacyProjectFile(first), legacyProjectFile(second));
    fs.symlinkSync(first, alias, "junction");
    const original = legacyDraftInstance(alias);
    expect(original).toBeDefined();
    fs.unlinkSync(alias);
    fs.symlinkSync(second, alias, "junction");
    expect(legacyDraftInstance(alias)).not.toBe(original);
  });

  it.skipIf(process.platform === "win32")("只链接旧稿文件时拒绝通过旧稿文件链接读取目录外内容", async () => {
    const [outside, folder] = ["outside", "folder"].map(name => path.join(base, name));
    const draft = await rootDraft(outside);
    fs.mkdirSync(folder);
    fs.symlinkSync(legacyProjectFile(outside), legacyProjectFile(folder), "file");
    register(folder, draft.id, draft.name);
    expect(resolveWorkspaceProjectDir(draft.id, deps)).toBeNull();
    expect(await readWorkspaceProjectAsync(draft.id, deps)).toBeNull();
    expect(fs.existsSync(workspaceProjectFile(folder))).toBe(false);
  });

  it("没打开过的根目录旧稿只解除登记、留下 marker，重启不回来，手选后直到打开才迁移", async () => {
    const folder = path.join(deps.defaultProjectsRoot, "draft");
    const draft = await rootDraft(folder);
    const before = fingerprint(folder);
    await add(folder);
    await listProjects();
    await deleteProject(draft.id, "unbind");
    const { [path.relative(folder, removedFromLibraryMarkerPath(folder))]: marker, ...files } = fingerprint(folder);
    expect(marker).toBeDefined();
    expect(files).toEqual(before);
    resetLegacyDiscoveryGuard();
    expect((await listProjects()).map(project => project.id)).toEqual([]);
    await add(folder);
    expect(fingerprint(folder)).toEqual({ ...files, [path.relative(folder, removedFromLibraryMarkerPath(folder))]: marker });
    expect(await readWorkspaceProjectAsync(draft.id, deps)).toMatchObject({ id: draft.id, payload: draft.payload });
    expect(fs.existsSync(workspaceProjectBackupFile(folder))).toBe(true);
  });

  it("仅有移出标记的旧稿可手选搬过来的位置，后台发现仍跳过它", async () => {
    const folder = path.join(deps.defaultProjectsRoot, "moved-draft");
    const draft = await rootDraft(folder, true);
    const before = fingerprint(folder);
    resetLegacyDiscoveryGuard();
    expect((await listProjects()).map(project => project.id)).toEqual([]);
    await add(folder);
    expect(await listWorkspaceProjects(deps)).toMatchObject([{ id: draft.id, name: draft.name }]);
    expect(fingerprint(folder)).toEqual(before);
    expect(await readWorkspaceProjectAsync(draft.id, deps)).toMatchObject({ id: draft.id, payload: draft.payload });
  });

  it("在首次打开前被换入另一个编号的根目录旧稿，原件和素材一个字节都不写", async () => {
    const folder = path.join(base, "draft");
    const draft = await rootDraft(folder);
    await add(folder);
    await overwrite(folder, legacyProjectFile, JSON.stringify({ ...draft, id: "another-cut", payload: { cut: 2, image: "data:image/png;base64,aGVsbG8=" } }));
    const before = fingerprint(folder);
    expect(resolveWorkspaceProjectDir(draft.id, deps)).toBeNull();
    expect(readWorkspaceProject(draft.id, deps)).toBeNull();
    await expect(readWorkspaceProjectAsync(draft.id, deps)).resolves.toBeNull();
    expect(fingerprint(folder)).toEqual(before);
  });

  /** 模拟旧客户端/同步盘，不借本次 Nomi 清单锁送达另一份真实文件。 */
  const deliver = (files: [string, string][]) => {
    const child = spawnSync(process.execPath, ["-e", "const fs=require('node:fs'); for(const [file, bytes] of JSON.parse(process.argv[1])) fs.writeFileSync(file, bytes);", JSON.stringify(files)], { encoding: "utf8" });
    expect(child.status, child.stderr).toBe(0);
  };

  it("首次打开旧稿迁入媒体时外部送达同编号新稿，不能写旧主备或确认基线", async () => {
    const folder = path.join(base, "draft-race");
    const draft = { ...await rootDraft(folder), revision: 2, payload: { cut: 1, image: "data:image/png;base64,aGVsbG8=" } };
    await overwrite(folder, legacyProjectFile, JSON.stringify(draft));
    await add(folder);
    const newer = JSON.stringify({ ...draft, revision: 3, payload: { cut: 2 } });
    const openFile = fs.promises.open.bind(fs.promises);
    let delivered = false;
    const hook = vi.spyOn(fs.promises, "open").mockImplementation(async (...args) => {
      if (!delivered && String(args[0]).startsWith(path.join(folder, "assets") + path.sep)) {
        expect(fs.existsSync(workspaceProjectFile(folder))).toBe(false);
        delivered = true;
        deliver([[legacyProjectFile(folder), newer]]);
      }
      return openFile(...args);
    });
    const opened = readWorkspaceProjectAsync(draft.id, deps);
    const outcome = await opened.then(record => ({ record }), error => ({ error })).finally(() => hook.mockRestore());
    expect(delivered).toBe(true);
    expect(fs.readFileSync(legacyProjectFile(folder), "utf8")).toBe(newer);
    expect(outcome).toMatchObject({ error: expect.objectContaining({ message: "project_binding_stale" }) });
    expect(fs.existsSync(workspaceProjectFile(folder))).toBe(false);
    expect(fs.existsSync(workspaceProjectBackupFile(folder))).toBe(false);
    expect(await readWorkspaceSyncBaselineAsync(deps.settingsRoot, draft.id, folder)).toBeNull();
  });

  it("加进来时一个字节不动，点开以后才补上备份和身份", async () => {
    const folder = oldProject(path.join(base, "from-old-computer", "robot"));
    const before = fingerprint(folder);
    await add(folder);
    expect(library()).toEqual([OLD_ID]);
    expect(fingerprint(folder)).toEqual(before);
    expect(fs.existsSync(workspaceProjectBackupFile(folder))).toBe(false);

    const opened = await readWorkspaceProjectAsync(OLD_ID, deps);
    expect(opened).toMatchObject({ id: OLD_ID, name: OLD_NAME });
    const identity = await prepareOpenedWorkspaceIdentity(OLD_ID, opened)();
    for (const file of [workspaceProjectFile(folder), workspaceProjectBackupFile(folder)]) {
      expect(JSON.parse(fs.readFileSync(file, "utf8"))).toMatchObject({ id: OLD_ID, immutableProjectUuid: identity.immutableProjectUuid });
    }
  });

  it("库里已有两个认不出新身份的老工程，也不会互相当成同一个", async () => {
    register(oldProject(path.join(base, "client", "robot")), OLD_ID, OLD_NAME);
    const release = resolveOldUserData("projects/v0.20.0-library").dir;
    const folder = path.join(base, "from-old-computer", "External Project");
    copyOldUserData(path.join(release, "home/Elsewhere/External Project"), folder);
    await add(folder);
    expect(library()).toHaveLength(2);
  });

  it("已经在库里的老工程，再选它自己的文件夹：直接打开", async () => {
    const folder = oldProject(path.join(base, "client", "robot"));
    register(folder, OLD_ID, OLD_NAME);
    const before = fingerprint(folder);
    expect(await pick(folder)).toMatchObject({ result: { id: OLD_ID }, shown: [] });
    expect(fingerprint(folder)).toEqual(before);
  });
});

describe("所选文件夹自己有问题：说是哪个、缺什么坏了什么，带他去看", () => {
  const good = async () => {
    const folder = path.join(base, "work", "good");
    await goodProject(folder);
    return folder;
  };

  it("项目文件没了", async () => {
    const folder = await good();
    fs.unlinkSync(workspaceProjectFile(folder));
    const { message, folders } = await refused(folder, "main-missing");
    expect(message).toBe(desktopT("workspace.recovery.notAdded"));
    expect(folders).toEqual([path.join(folder, ".nomi")]);
  });

  it.each(["{", "{}", "[]"])("项目文件坏了（%s）", async bytes => {
    const folder = await good();
    await overwrite(folder, workspaceProjectFile, bytes);
    await refused(folder, "main-damaged");
  });

  it("只有备份坏了：照提示移走备份再选，就加得进、打得开", async () => {
    const folder = await good();
    await overwrite(folder, workspaceProjectBackupFile, "{");
    await refused(folder, "backup-damaged");
    fs.renameSync(workspaceProjectBackupFile(folder), path.join(base, "moved-out.json"));
    await add(folder);
    expect(await readWorkspaceProjectAsync(library()[0]!, deps)).toMatchObject({ name: "正常工程" });
  });

  it("正本和备份不是同一个工程：照提示移走备份再选，就加得进", async () => {
    const folder = await good();
    const other = path.join(base, "work", "other");
    await goodProject(other);
    await overwrite(folder, workspaceProjectBackupFile, fs.readFileSync(workspaceProjectFile(other)));
    await refused(folder, "backup-differs");
    fs.renameSync(workspaceProjectBackupFile(folder), path.join(base, "moved-out.json"));
    await add(folder);
  });

  it("选完以后盘被拔了：说读不了这个文件夹，不说读不到项目位置列表", async () => {
    const { folders } = await refused(path.join(base, "drive", "film"), "folder-unreadable");
    expect(folders).toEqual([]);
  });
});

describe("同一个工程仍然只登记一份，说清和哪个撞、它在哪", () => {
  it("老工程升级到一半，只有备份带着原件身份，仍能认出另一份", async () => {
    const rootPath = path.join(base, "original");
    register(rootPath, await goodProject(rootPath), "原件");
    const folder = oldProject(path.join(base, "robot"));
    const backup = JSON.parse(fs.readFileSync(workspaceProjectBackupFile(rootPath), "utf8"));
    await overwrite(folder, workspaceProjectBackupFile, JSON.stringify({ ...backup, id: OLD_ID }));
    const before = fingerprint(folder);
    await refused(folder, "same-project", { name: "原件", rootPath });
    expect(fingerprint(folder)).toEqual(before);
  });

  it("老工程已在库里，再选它的另一份", async () => {
    const rootPath = oldProject(path.join(base, "client", "robot"));
    register(rootPath, OLD_ID, OLD_NAME);
    const { message, folders } = await refused(oldProject(path.join(base, "backup", "robot")), "same-project", { name: OLD_NAME, rootPath });
    expect(message).toBe(desktopT("workspace.recovery.inLibrary", { name: OLD_NAME }));
    expect(folders).toEqual([]);
  });

  it("库里的老工程和选的这个编号相同、内容不同", async () => {
    const rootPath = oldProject(path.join(base, "client", "robot"));
    register(rootPath, OLD_ID, OLD_NAME);
    const folder = path.join(base, "work", "same-id");
    await goodProject(folder, OLD_ID);
    await refused(folder, "same-project", { name: OLD_NAME, rootPath });
  });

  it("登记里的编号对不上、文件夹里其实是同一个工程：按文件夹里的认", async () => {
    const rootPath = path.join(base, "client", "original");
    await goodProject(rootPath);
    register(rootPath, "stale-id", "登记写错了编号");
    const copy = path.join(base, "work", "copy");
    fs.mkdirSync(path.dirname(copy));
    restoreProjectBackup(rootPath, copy);
    await refused(copy, "same-project", { name: "登记写错了编号", rootPath });
  });

  it("同一个文件夹换一条路径选", async () => {
    const rootPath = path.join(base, "client", "same");
    register(rootPath, await goodProject(rootPath), "同一个");
    fs.symlinkSync(path.join(base, "client"), path.join(base, "alias"), "junction");
    await refused(path.join(base, "alias", "same"), "same-project", { name: "同一个", rootPath });
  });

  it("库里那个的移动硬盘没接上：不当成已经搬走", async () => {
    const rootPath = path.join(base, "drive", "film");
    register(rootPath, await goodProject(rootPath), "在移动硬盘上");
    const copy = path.join(base, "work", "copy");
    fs.mkdirSync(path.dirname(copy));
    restoreProjectBackup(rootPath, copy);
    fs.renameSync(path.join(base, "drive"), path.join(base, "unplugged"));
    await refused(copy, "same-project-offline", { name: "在移动硬盘上", rootPath });
  });

  it("确认框开着时库里加进了同一个工程：作废，只留先加的那一份", async () => {
    const folder = path.join(base, "work", "good");
    const id = await goodProject(folder);
    const copy = path.join(base, "client", "copy");
    fs.mkdirSync(path.dirname(copy));
    restoreProjectBackup(folder, copy);
    const { result } = await pick(folder, 1, () => register(copy, id, "先加的那一份"));
    expect(result).toEqual({ canceled: true });
    expect(listRecentWorkspaces(deps.settingsRoot)).toMatchObject([{ id, rootPath: copy }]);
  });
});

describe("登记表坏了，整份重建仍然逐个核清", () => {
  it.each(["老工程", "缺备份的工程"])("默认项目目录里有%s：不许替换整张表", async kind => {
    const root = path.join(deps.defaultProjectsRoot, "one");
    if (kind === "老工程") oldProject(root);
    else {
      await goodProject(root);
      fs.unlinkSync(workspaceProjectBackupFile(root));
    }
    await goodProject(path.join(deps.defaultProjectsRoot, "two"));
    fs.writeFileSync(recentWorkspacesPath(deps.settingsRoot), "{}");
    const state = await inspectWorkspaceRecovery(deps);
    if (state.status !== "damaged") throw new Error(state.status);
    const preview = await state.preview([]);
    expect(preview.canCommit).toBe(false);
    expect(preview.items).toContainEqual(expect.objectContaining({ rootPath: root, state: "blocked" }));
  });
});
