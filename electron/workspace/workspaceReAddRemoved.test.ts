/**
 * 他把工程移出项目库，又亲手选回来（多半是文件夹搬过家）：加进来的就是他选的那一份，内容一个不少。
 * 移出、列库、打开、取回都走软件自己的那几个函数；只替换 electron 的目录接口和供应商那一头。
 */
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import type { MessageBoxOptions } from "electron";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { makeTempDir } from "../../scripts/_test-temp.mjs";
import { restoreProjectBackup } from "../../tests/world/replicateProject";
import { copyOldUserData, resolveOldUserData } from "../../tests/world/oldUserData.mjs";

let base = "";
vi.mock("electron", () => ({
  app: { getPath: (name: string) => path.join(base, "electron", name), getAppPath: () => process.cwd(), getName: () => "Nomi", getVersion: () => "0.26.0", on: () => undefined },
  ipcMain: { handle: () => undefined, on: () => undefined }, shell: {},
  safeStorage: { isEncryptionAvailable: () => false }, webContents: { getAllWebContents: () => [], fromId: () => null },
  BrowserWindow: class { static getAllWindows() { return []; } },
}));
const { buildWorld } = await import("../../tests/world");
const { hasInFlightProductionWork } = await import("../backgroundLaunch");
const { setupCanvasShots, CANVAS_TEST_PROJECT } = await import("../capabilityCore/canvasShotTestUtils");
const { desktopT } = await import("../desktopStrings");
const { deleteProject, listProjects, projectDirById, readProjectAsync, saveProject } = await import("../projects/repository");
const { createProductionRunRepository } = await import("../productionRun/productionRunRepository");
const { fetchTaskResult } = await import("../tasks/taskResultQuery");
const { canvasReadSurfaceRuntime } = await import("../capabilityCore/canvasReadSurfaceRuntime");
const { openAndCommit } = await import("../capabilityCore/canvasReadSurfaceTestSupport");
const { createRunObservationDrivers } = await import("../capabilityCore/appIntegrationRunObservation");
const { newapiTransportFor } = await import("../catalog/newapiTransport");
const { resetLegacyDiscoveryGuard } = await import("./legacyProjectMigration");
const { createWorkspacePicker, openWorkspaceFolder } = await import("./workspaceIpc");
const { withWorkspaceManifestStagedTransaction } = await import("./workspaceManifestTransaction");
const { workspaceProjectBackupFile, workspaceProjectFile } = await import("./workspacePaths");
const { listRecentWorkspaces } = await import("./workspaceRegistry");
const { prepareWorkspaceRegistration } = await import("./workspaceRegistryRecovery");
const { createWorkspaceProjectAsync } = await import("./workspaceRepository");
const { inspectProjectsSyncBatch } = await import("./workspaceSyncIpc");

const OLD_ID = "workspace-28b80026-eb11-4e70-bacc-7965fa2cee0a";
let deps = { settingsRoot: "", defaultProjectsRoot: "" };
let server: http.Server | undefined;
beforeEach(() => {
  base = fs.realpathSync(makeTempDir("nomi-re-add-"));
  deps = { settingsRoot: path.join(base, "settings"), defaultProjectsRoot: path.join(base, "projects") };
  fs.mkdirSync(deps.settingsRoot);
  fs.mkdirSync(deps.defaultProjectsRoot);
  vi.stubEnv("NOMI_SETTINGS_DIR", deps.settingsRoot);
  vi.stubEnv("NOMI_PROJECTS_DIR", deps.defaultProjectsRoot);
  resetLegacyDiscoveryGuard();
});
afterEach(() => { server?.close(); server = undefined; resetLegacyDiscoveryGuard(); });

function fingerprint(root: string): Record<string, string> {
  return Object.fromEntries((fs.readdirSync(root, { recursive: true }) as string[]).sort().flatMap(rel => {
    const full = path.join(root, rel);
    return fs.lstatSync(full).isFile() ? [[rel, crypto.createHash("sha256").update(fs.readFileSync(full)).digest("hex")]] : [];
  }));
}
const create = (rootPath: string, record: Record<string, unknown> = {}) => createWorkspaceProjectAsync(
  { rootPath, record: { name: "短片", payload: { cut: 1 }, ...record }, origin: path.dirname(rootPath) === deps.defaultProjectsRoot
    ? { source: "native", nativeRootPath: deps.defaultProjectsRoot } : { source: "folder" } }, deps);
/** 一次运行：「选文件夹」从启动装到退出，忙不忙问的是软件自己那两道（开过项目没有、有没有活在跑）。 */
function run() {
  let folder = "";
  let shown: MessageBoxOptions[] = [];
  let hadProject = false;
  canvasReadSurfaceRuntime.subscribeCommittedProject(project => { if (project) hadProject = true; });
  const picker = createWorkspacePicker({
    dialog: {
      showOpenDialog: async () => ({ canceled: false, filePaths: [folder] }),
      showMessageBox: async options => { shown.push(options); return { response: options.type === "question" ? 1 : 0 }; },
    },
    prepare: root => prepareWorkspaceRegistration(deps, root), isSafe: move => !hadProject && !hasInFlightProductionWork(move),
    createProject: () => { throw new Error("加进来不该新建工程"); },
  });
  return async (selected: string, owner = { mainFrame: {}, isDestroyed: () => false }) => {
    [folder, shown] = [selected, []];
    await picker.select(owner);
    return { result: await picker.open(owner, { rootPath: selected, initialize: false }), shown };
  };
}
const pick = (folder: string) => run()(folder);
/** 下次启动：列库会先把默认项目目录扫一遍。 */
const restartAndList = async () => { resetLegacyDiscoveryGuard(); return await listProjects(); };
const rows = () => listRecentWorkspaces(deps.settingsRoot).map(({ id, rootPath }) => ({ id, rootPath }));

describe("移出项目库以后，选新位置的那一份", () => {
  it.each(["老工程改了名", "老工程的盘不在了", "现在的工程搬走后在别处改过", "原来的文件夹还在"] as const)("%s：移出前拦下并说怎么做，移出后加得进、打得开", async scene => {
    const old = scene.startsWith("老工程");
    const was = path.join(base, "drive", "film");
    const now = path.join(base, "new-drive", "film");
    if (old) copyOldUserData(path.join(resolveOldUserData("projects/v0.18.0-robot-example").dir, "userData/Nomi Projects/robot-example"), was);
    const id = old ? OLD_ID : (await create(was)).id;
    if (old) expect((await pick(was)).result).toEqual({ registeredOnly: true });
    await inspectProjectsSyncBatch(deps.settingsRoot, [id], { libraryView: true, rootPathOf: () => was });
    const { name } = (await listProjects())[0]!;

    fs.mkdirSync(path.dirname(now));
    if (scene === "原来的文件夹还在") restoreProjectBackup(was, now);
    else fs.renameSync(was, now);
    if (scene === "老工程的盘不在了") fs.renameSync(path.dirname(was), path.join(base, "unplugged"));
    if (scene === "现在的工程搬走后在别处改过" || scene === "原来的文件夹还在") {
      const raw = JSON.parse(fs.readFileSync(workspaceProjectFile(now), "utf8"));
      await withWorkspaceManifestStagedTransaction(now, tx => { tx.replaceJson(tx.manifestPath, { ...raw, revision: raw.revision + 1, payload: { cut: 2 } }); });
    }
    const chosen = fingerprint(now);
    const stays = fs.existsSync(was) ? fingerprint(was) : null;

    const reason = scene === "原来的文件夹还在" ? "same-project" : scene === "老工程的盘不在了" ? "same-project-offline" : "same-project-gone";
    const before = await pick(now);
    expect(before.result).toEqual({ canceled: true });
    expect(before.shown.map(({ detail }) => detail)).toEqual([desktopT(`workspace.recovery.${reason}`, { name, path: was })]);

    await deleteProject(id, "unbind");
    const added = await pick(now);
    expect(added.result, JSON.stringify(added.shown)).toEqual({ registeredOnly: true });
    expect(rows()).toEqual([{ id, rootPath: now }]);
    expect(added.shown[0]!.detail).toContain(now);
    const differs = desktopT("workspace.recovery.differs");
    if (old) expect(added.shown[0]!.detail).not.toContain(differs);
    else expect(added.shown[0]!.detail, "和上次打开的不一样，在这一步就说").toContain(differs);
    expect(fingerprint(now), "加进来不改所选文件夹").toEqual(chosen);
    if (stays) expect(fingerprint(was), "老文件夹里除了移出时留的记号，一个字节不动").toMatchObject(stays);

    if (!old) {
      const click = await inspectProjectsSyncBatch(deps.settingsRoot, [id], { rootPathOf: () => now, readOnly: true, libraryView: true });
      expect(click[id]?.status, "只认加入时确认的那一份，点卡即开").toBe("ready");
      expect((await readProjectAsync(id))?.payload).toEqual({ cut: 2 });
      const raw = JSON.parse(fs.readFileSync(workspaceProjectFile(now), "utf8"));
      await withWorkspaceManifestStagedTransaction(now, tx => { tx.replaceJson(tx.manifestPath, { ...raw, payload: { cut: 3 } }); });
    }
    const sync = await inspectProjectsSyncBatch(deps.settingsRoot, [id], { rootPathOf: () => now });
    expect(sync[id]?.status).toBe(old ? "ready" : "external-change");
    expect((await readProjectAsync(id))?.payload).toEqual(JSON.parse(fs.readFileSync(workspaceProjectFile(now), "utf8")).payload);
  });

  it.each(["登记落盘后正文又变了", "另有两份冲突副本"])("%s：不能代替用户确认", async scene => {
    const was = path.join(base, "drive", "film");
    const now = path.join(base, "new-drive", "film");
    const { id } = await create(was);
    fs.mkdirSync(path.dirname(now));
    fs.renameSync(was, now);
    await deleteProject(id, "unbind");
    const raw = JSON.parse(fs.readFileSync(workspaceProjectFile(now), "utf8"));
    const version = (cut: number) => ({ ...raw, payload: { cut } });
    const change = (cut: number) => withWorkspaceManifestStagedTransaction(now, tx => { tx.replaceJson(tx.manifestPath, version(cut)); });
    await change(2);
    const copies = scene === "另有两份冲突副本" ? [3, 4] : [];
    const side = (cut: number) => path.join(path.dirname(workspaceProjectFile(now)), `project-${cut}.json`);
    for (const cut of copies) fs.writeFileSync(side(cut), JSON.stringify(version(cut)));
    const choice = await prepareWorkspaceRegistration(deps, now);
    if (choice.status !== "candidate") throw new Error(choice.status);
    const result = await openWorkspaceFolder({ rootPath: now, initialize: false }, {
      createProject: () => { throw new Error("不该新建"); },
      registration: {
        prepare: async () => ({ ...choice, commit: async options => {
          const added = await choice.commit(options);
          if (scene === "登记落盘后正文又变了") await change(3);
          return added;
        } }),
        isSafe: () => true, confirm: async () => true,
      },
    });
    expect(result).toEqual({ registeredOnly: true });
    const click = async () => (await inspectProjectsSyncBatch(deps.settingsRoot, [id], { rootPathOf: () => now, readOnly: true, libraryView: true }))[id];
    const blocked = await click();
    expect(blocked?.status).toBe("external-change");
    if (copies.length) expect(blocked?.syncConflictIds).toHaveLength(2);
    await deleteProject(id, "unbind");
    for (const cut of copies) fs.unlinkSync(side(cut));
    expect((await pick(now)).result).toEqual({ registeredOnly: true });
    expect((await click())?.status, "重新确认这一份后才放行").toBe("ready");
  });

  it.each(["移出时老文件夹在原处", "移出时盘没接上、后来又接回来"])("%s：库里只有他选的那一份，下次启动也不把老的加回来", async scene => {
    const was = path.join(deps.defaultProjectsRoot, "film");
    const { id } = await create(was);
    await listProjects();
    const now = path.join(base, "elsewhere", "film");
    fs.mkdirSync(path.dirname(now));
    restoreProjectBackup(was, now);
    const chosen = fingerprint(now);
    const away = path.join(base, "unplugged");
    if (scene.includes("没接上")) fs.renameSync(deps.defaultProjectsRoot, away);
    await deleteProject(id, "unbind");
    if (scene.includes("没接上")) fs.renameSync(away, deps.defaultProjectsRoot);
    const stays = fingerprint(was);

    expect((await pick(now)).result).toEqual({ registeredOnly: true });
    for (const list of [await restartAndList(), await restartAndList()]) expect(list.map(project => project.id)).toEqual([id]);
    expect(rows()).toEqual([{ id, rootPath: now }]);
    const sync = await inspectProjectsSyncBatch(deps.settingsRoot, [id], { rootPathOf: () => now });
    expect(sync[id]?.status).toBe("ready");
    expect(await readProjectAsync(id)).toMatchObject({ id, payload: { cut: 1 } });
    expect(fingerprint(was)).toEqual(stays);
    expect(fingerprint(now)).toEqual(chosen);
  });

  it("库里别的工程的盘没接上，也不挡住这一次", async () => {
    const was = path.join(base, "drive", "film");
    const now = path.join(base, "new-drive", "film");
    const { id } = await create(was);
    const other = path.join(base, "drive", "other");
    const { id: otherId } = await create(other, { name: "另一部" });
    await listProjects();
    fs.mkdirSync(path.dirname(now));
    fs.renameSync(was, now);
    fs.renameSync(path.join(base, "drive"), path.join(base, "unplugged"));
    await deleteProject(id, "unbind");
    const { result, shown } = await pick(now);
    expect(result, JSON.stringify(shown)).toEqual({ registeredOnly: true });
    expect(rows()).toEqual(expect.arrayContaining([{ id, rootPath: now }, { id: otherId, rootPath: other }]));
  });
});

it("里面有一条还没取回来的片子：换了位置照样取得回来，落在新位置，不重发", async () => {
  const MP4 = fs.readFileSync(path.join(__dirname, "../providerAdapter/__fixtures__/certification-media/valid.mp4"));
  const requests: string[] = [];
  let origin = "";
  server = http.createServer((req, res) => {
    requests.push(`${req.method} ${req.url}`);
    if (req.url === "/files/out.mp4") return void res.writeHead(200, { "Content-Type": "video/mp4", "Content-Length": String(MP4.length) }).end(MP4);
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ code: "success", message: "", data: { task_id: "task-paid", status: "SUCCESS", progress: "100%", result_url: `${origin}/files/out.mp4` } }));
  });
  await new Promise<void>(resolve => server!.listen(0, "127.0.0.1", resolve));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const video = newapiTransportFor("video");
  buildWorld({ rootDir: base, settingsDir: deps.settingsRoot, projectsDir: deps.defaultProjectsRoot, builtinSeeds: false, projects: [], catalog: {
    vendors: [{ key: "relay", name: "relay", enabled: true, baseUrlHint: `${origin}/v1`, authType: "none" }],
    models: [{ modelKey: "video-model", vendorKey: "relay", labelZh: "视频", kind: "video", enabled: true }],
    mappings: [{ id: "video", vendorKey: "relay", modelKey: "video-model", taskKind: "text_to_video", name: "video", enabled: true,
      create: video.create, query: video.query, statusMapping: video.statusMapping }],
  } });

  const was = path.join(base, "drive", "film");
  const now = path.join(base, "new-drive", "film");
  const id = CANVAS_TEST_PROJECT;
  await create(was, { id });
  await listProjects();
  let sent = 0;
  // 制作记录、任务、取回都按工程编号现查位置，和软件里一样。
  const shots = () => setupCanvasShots({
    root: projectDirById(id)!, vendorKey: "relay", repository: createProductionRunRepository({ projectDirResolver: projectDirById }),
    transport: {
      execute: async (_payload, options) => { await options.beforeSend?.(); sent += 1; return { id: "task-paid", kind: "text_to_video", status: "queued", assets: [], raw: {} }; },
      fetchResult: payload => fetchTaskResult({ ...payload, vendor: "relay", taskKind: "text_to_video", modelKey: "video-model", projectId: id }) as never,
    },
  });
  await shots().submit("node-1", "rr-1");
  expect(sent).toBe(1);

  fs.mkdirSync(path.dirname(now));
  fs.renameSync(was, now);
  await deleteProject(id, "unbind");
  expect((await pick(now)).result).toEqual({ registeredOnly: true });

  const result = await shots().runs.poll({ projectId: id, runRecordId: "rr-1", senderId: 7 });
  expect(result).toMatchObject({ status: "succeeded", assets: [{ type: "video" }] });
  const landed = (fs.readdirSync(path.join(now, "assets"), { recursive: true }) as string[]).filter(name => name.endsWith(".mp4"));
  expect(landed.map(name => fs.readFileSync(path.join(now, "assets", name)).equals(MP4))).toEqual([true]);
  expect(fs.existsSync(was), "不在老位置重新长出文件夹").toBe(false);
  expect(sent, "只交过那一次").toBe(1);
  expect(requests.filter(line => !line.startsWith("GET"))).toEqual([]);
});

const mainWindow = canvasReadSurfaceRuntime.ownerAuthority.capture({
  contents: {}, frame: {}, webContentsId: 1, processId: 2, frameRoutingId: 3, origin: "file://", isLive: () => true,
});
/** 在窗口里点开它，再回到项目库。 */
async function openThenLeave(id: string) {
  const { registry } = canvasReadSurfaceRuntime;
  const suspension = registry.suspend(mainWindow, { surfaceInstanceId: "surface-1" });
  await openAndCommit(registry, mainWindow, { projectId: id, suspension }, readProjectAsync);
  registry.suspend(mainWindow, { surfaceInstanceId: "surface-1" });
}

it("刚点开过一个老工程、它补齐了：不退出就加得进下一个，老工程照常能改能存", async () => {
  const old = path.join(base, "from-old-mac", "film");
  copyOldUserData(path.join(resolveOldUserData("projects/v0.18.0-robot-example").dir, "userData/Nomi Projects/robot-example"), old);
  expect(fs.existsSync(workspaceProjectBackupFile(old))).toBe(false);
  const session = run();
  expect((await session(old)).result).toEqual({ registeredOnly: true });
  await listProjects();
  await openThenLeave(OLD_ID);
  expect(fs.existsSync(workspaceProjectBackupFile(old)), "打开那一步补上备份").toBe(true);

  const healthy = path.join(base, "clients", "new-film");
  const { id } = await create(healthy);
  await deleteProject(id, "unbind");
  const { result, shown } = await session(healthy);
  expect(result, JSON.stringify(shown)).toEqual({ registeredOnly: true });
  expect(rows()).toEqual(expect.arrayContaining([{ id: OLD_ID, rootPath: old }, { id, rootPath: healthy }]));

  const project = await readProjectAsync(OLD_ID);
  const payload = { ...(project!.payload as Record<string, unknown>), note: "接着改" };
  await saveProject(OLD_ID, { kind: "content", baseRevision: project!.revision ?? 0, payload });
  expect((await readProjectAsync(OLD_ID))?.payload).toMatchObject({ note: "接着改" });
});

describe("同一块盘上两个工程，盘换了新的，这次运行里点开过其中一个", () => {
  it.each([
    ["要移除的那个", "内容没变"], ["要移除的那个", "在别的电脑上改过"],
    ["另一个", "内容没变"], ["另一个", "在别的电脑上改过"],
  ])("点开过%s，%s：移除以后选新位置，加得进、打得开", async (openedFirst, content) => {
    const drive = path.join(base, "drive");
    const moved = path.join(base, "new-drive");
    const { id } = await create(path.join(drive, "film"));
    const { id: otherId } = await create(path.join(drive, "other"), { name: "另一部" });
    await listProjects();
    const session = run();
    await openThenLeave(openedFirst === "要移除的那个" ? id : otherId);

    fs.renameSync(drive, moved);
    const now = path.join(moved, "film");
    if (content === "在别的电脑上改过") {
      const raw = JSON.parse(fs.readFileSync(workspaceProjectFile(now), "utf8"));
      await withWorkspaceManifestStagedTransaction(now, tx => { tx.replaceJson(tx.manifestPath, { ...raw, revision: raw.revision + 1, name: "短片 新版" }); });
    }
    const chosen = fingerprint(moved);
    await deleteProject(id, "unbind");
    const { result, shown } = await session(now);
    expect(result, JSON.stringify(shown)).toEqual({ registeredOnly: true });
    expect(rows()).toEqual(expect.arrayContaining([{ id, rootPath: now }, { id: otherId, rootPath: path.join(drive, "other") }]));
    expect(fingerprint(moved), "加进来不改盘上任何一个文件").toEqual(chosen);
    expect(fs.existsSync(drive), "不在老位置重新长出文件夹").toBe(false);
    expect((await readProjectAsync(id))?.name).toBe(content === "内容没变" ? "短片" : "短片 新版");
  });
});

describe("盘很慢，还在读的时候他又做了别的", () => {
  /** 这次运行里打开过 film，盘换了新的，film 已移出库；接下来看文件夹还在不在的，先不答。 */
  async function waiting() {
    const drive = path.join(base, "drive");
    const { id } = await create(path.join(drive, "film"));
    const { id: otherId } = await create(path.join(base, "clients", "other"), { name: "另一部" });
    await listProjects();
    const session = run();
    await openThenLeave(id);
    fs.renameSync(drive, path.join(base, "new-drive"));
    await deleteProject(id, "unbind");
    const now = path.join(base, "new-drive", "film");
    const access = fs.promises.access.bind(fs.promises);
    const held: Array<() => void> = [];
    const slow = vi.spyOn(fs.promises, "access").mockImplementation(async (...args) => {
      await new Promise<void>(resolve => held.push(resolve));
      await access(...args);
    });
    const answer = () => { slow.mockRestore(); for (const go of held.splice(0)) go(); };
    const other = { id: otherId, rootPath: path.join(base, "clients", "other") };
    return { id, now, session, held, answer, other };
  }

  it("同一个文件夹连选两次：只问一次、只加一份", async () => {
    const { id, now, session, held, answer, other } = await waiting();
    const owner = { mainFrame: {}, isDestroyed: () => false };
    const first = session(now, owner);
    await vi.waitFor(() => expect(held).toHaveLength(1));
    const second = session(now, owner);
    await vi.waitFor(() => expect(held).toHaveLength(2));
    answer();
    expect((await first).result).toEqual({ canceled: true });
    const { result, shown } = await second;
    expect(result).toEqual({ registeredOnly: true });
    expect(shown.map(({ message }) => message)).toEqual([desktopT("workspace.recovery.register")]);
    expect(rows()).toHaveLength(2);
    expect(rows()).toEqual(expect.arrayContaining([other, { id, rootPath: now }]));
  });

  it.each([
    ["关了窗口", "好的"], ["关了窗口", "坏了的"], ["换去打开另一个项目", "好的"],
  ])("%s，选的是%s", async (then, picked) => {
    const { id, now, session, held, answer, other } = await waiting();
    if (picked === "坏了的") fs.unlinkSync(workspaceProjectFile(now));
    let closed = false;
    const reading = session(now, { mainFrame: {}, isDestroyed: () => closed });
    await vi.waitFor(() => expect(held).toHaveLength(1));
    if (then === "关了窗口") closed = true;
    else await openThenLeave(other.id);
    answer();
    const { result, shown } = await reading;
    expect(result).toEqual(closed ? { canceled: true } : { registeredOnly: true });
    expect(shown, "窗口关了就不再弹任何提示").toHaveLength(closed ? 0 : 1);
    expect(rows()).toHaveLength(closed ? 1 : 2);
    expect(rows()).toEqual(expect.arrayContaining([other, ...(closed ? [] : [{ id, rootPath: now }])]));
  });

  it("他点头的时候老文件夹又接回来了：这次不加", async () => {
    const { now, session, held, answer, other } = await waiting();
    const reading = session(now);
    await vi.waitFor(() => expect(held).toHaveLength(1));
    held[0]!();
    await vi.waitFor(() => expect(held, "点头以后再看一次").toHaveLength(2));
    fs.mkdirSync(path.join(base, "drive", "film"), { recursive: true });
    answer();
    const { result, shown } = await reading;
    expect(result).toEqual({ canceled: true });
    expect(shown.map(({ message }) => message)).toEqual([desktopT("workspace.recovery.register"), desktopT("workspace.recovery.changed")]);
    expect(rows()).toEqual([other]);
  });
});

describe("这次运行里打开过的就是这一个，还有一条片子在取", () => {
  const id = CANVAS_TEST_PROJECT;
  const image = { type: "image", url: `nomi-local://asset/${id}/assets/out.png` };
  /** 打开、出一条、供应商还没答，就回项目库。取片子的是真的提交、真的后台观察者。 */
  async function openWithOnePending() {
    const was = path.join(base, "drive", "film");
    const now = path.join(base, "new-drive", "film");
    await create(was, { id });
    await listProjects();
    const session = run();
    await openThenLeave(id);
    const seen = { sent: 0, answers: [] as Array<() => void> };
    const repository = createProductionRunRepository({ projectDirResolver: projectDirById });
    const shots = () => {
      const observers = createRunObservationDrivers({ repository, buildSchedulerForRun: () => null });
      const { submit, runs } = setupCanvasShots({
        root: projectDirById(id)!, repository, observe: (submission, ...rest) => observers.observeSingleShotRun(submission as never, ...rest),
        transport: {
          execute: async (_payload, options) => { await options.beforeSend?.(); seen.sent += 1; return { id: "task-paid", kind: "text_to_image", status: "queued", assets: [], raw: {} }; },
          fetchResult: () => new Promise(resolve => seen.answers.push(() => resolve({ result: { id: "task-paid", kind: "text_to_image", status: "succeeded", assets: [image], raw: {} } }))),
        },
      });
      return { submit, runs, observers };
    };
    const first = shots();
    await first.submit("node-1", "rr-1");
    await first.runs.release({ projectId: id, runRecordId: "rr-1" });
    await vi.waitFor(() => expect(seen.answers).toHaveLength(1));
    const status = () => repository.read(id, "canvas-rr-1")?.jobs[0]?.status;
    /** 从库里点开新位置那一份：画布接着取它。 */
    const fetchAgain = async () => {
      const polled = shots().runs.poll({ projectId: id, runRecordId: "rr-1", senderId: 7 });
      await vi.waitFor(() => expect(seen.answers).toHaveLength(2));
      seen.answers[1]!();
      expect(await polled).toMatchObject({ status: "succeeded", assets: [image] });
      expect(status()).toBe("ready");
      expect(seen.sent, "只交过那一次").toBe(1);
    };
    return { was, now, session, seen, first, status, fetchAgain };
  }

  it("老文件夹还在：这次不换；重开以后加得进，片子只落进新文件夹，老文件夹一个字节不动", async () => {
    const { was, now, session, seen, first, fetchAgain } = await openWithOnePending();
    copyOldUserData(was, now);
    await deleteProject(id, "unbind");
    const stays = fingerprint(was);
    const chosen = fingerprint(now);
    const refused = await session(now);
    expect(refused.result).toEqual({ canceled: true });
    expect(refused.shown.at(-1)!.message).toBe(desktopT("workspace.recovery.busy"));
    expect(rows()).toEqual([]);
    // 同一个文件夹再加回来，没有别处可写错，不拦。
    expect((await session(was)).result).toEqual({ registeredOnly: true });
    await deleteProject(id, "unbind");
    seen.answers[0]!();
    await vi.waitFor(() => expect(fingerprint(was)).toEqual(stays));

    // 重开 Nomi。
    first.observers.stop();
    expect((await run()(now)).result).toEqual({ registeredOnly: true });
    expect(fingerprint(now)).toEqual(chosen);
    await fetchAgain();
    expect(fingerprint(now)).not.toEqual(chosen);
    expect(fingerprint(was), "老文件夹一个字节不动").toEqual(stays);
  });

  it("老文件夹已经搬走：当场加得进，老位置不重新长出文件夹，片子照样取回来、不重发", async () => {
    const { was, now, session, seen, status, fetchAgain } = await openWithOnePending();
    fs.renameSync(path.dirname(was), path.dirname(now));
    await deleteProject(id, "unbind");
    expect((await session(now)).result).toEqual({ registeredOnly: true });
    seen.answers[0]!();
    await vi.waitFor(() => expect(status(), "旧的那次取不到，先停在待处理").toBe("needs_attention"));
    await fetchAgain();
    expect(fs.existsSync(path.dirname(was))).toBe(false);
  });
});
