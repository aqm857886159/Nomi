import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { makeTempDir } from "../../scripts/_test-temp.mjs";
import { renameCommand } from "../../src/workbench/project/projectRename";
import { inspectWorkspaceSync } from "./workspaceSync";
import { legacyProjectFile } from "./legacyProjectMigration";
import { withWorkspaceManifestStagedTransaction } from "./workspaceManifestTransaction";
import { workspaceNomiDir, workspaceProjectBackupFile, workspaceProjectFile } from "./workspacePaths";
import { ensureWorkspaceProjectIdentity, prepareOpenedWorkspaceIdentity } from "./workspaceProjectIdentity";
import { WorkspaceFolderChangedError } from "./workspaceSyncBaseline";
import { WORKSPACE_BACKUP_ROTATE_INTERVAL_MS } from "./workspaceProjectWrite";
import { bindWorkspaceLocation } from "./workspaceRegistry";
import {
  diagnoseWorkspaceProject, listWorkspaceProjects, readWorkspaceProject, readWorkspaceProjectAsync, recoverWorkspaceProject,
  resolveWorkspaceProjectDir, saveWorkspaceProject, updateWorkspaceProject, type WorkspaceRepositoryDeps,
} from "./workspaceRepository";

/**
 * 老版本升上来的项目，根目录一直留着升级前的 project.json。.nomi/project.json 丢了（网盘同步、清理工具、手动删）时，
 * 那份旧稿不是答案：创作者最后的稿子在备份里，要由他点头恢复。
 */
const id = "old-film";
// 0.24.1 自己落的一份真分镜稿，去掉新版外壳就是更早版本放在根目录的那种文件。
const SAMPLE = path.resolve("tests/fixtures/old-user-data/projects/v0.24.1-storyboard/project/.nomi/project.json");
const { payload: oldPayload } = JSON.parse(fs.readFileSync(SAMPLE, "utf8"));
const draft = { id, name: "Old film", version: 1, createdAt: 100, updatedAt: 200, savedAt: 300, revision: 2, payload: oldPayload };

let deps: WorkspaceRepositoryDeps;
let root: string;

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-31T08:00:00Z") });
  deps = { settingsRoot: makeTempDir("nomi-missing-manifest-settings-"), defaultProjectsRoot: makeTempDir("nomi-missing-manifest-default-") };
  vi.stubEnv("NOMI_SETTINGS_DIR", deps.settingsRoot);
  root = path.join(deps.defaultProjectsRoot, "Old film");
  await writeDraft();
  bindWorkspaceLocation(deps.settingsRoot, { id, name: "Old film", rootPath: root, origin: { source: "folder" } });
});

async function writeDraft(overrides: Record<string, unknown> = {}) {
  fs.mkdirSync(root);
  await withWorkspaceManifestStagedTransaction(root, (tx) => {
    tx.replaceJson(path.join(tx.canonicalRootPath, path.basename(legacyProjectFile(root))), { ...draft, ...overrides });
  });
  fs.rmSync(workspaceNomiDir(root), { recursive: true });
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

const filesIn = (dir: string) => Object.fromEntries(fs.readdirSync(dir, { recursive: true, encoding: "utf8" }).sort().map((name) => {
  const file = path.join(dir, name);
  return [name, fs.statSync(file).isFile() ? fs.readFileSync(file).toString("base64") : "folder"];
}));
const files = () => filesIn(root);
const payloadIn = (file: string) => JSON.parse(fs.readFileSync(file, "utf8")).payload;

const save = (step: string) => {
  const opened = readWorkspaceProject(id, deps)!;
  return saveWorkspaceProject(id, { kind: "content", baseRevision: opened.revision, expectedRootPath: root, payload: { step } }, deps);
};

/** 升级、打开、改了两次：正本是最后一版，备份是它的上一版，根目录还是升级前那份。 */
async function upgradedAndEdited(): Promise<void> {
  await readWorkspaceProjectAsync(id, deps);
  await ensureWorkspaceProjectIdentity(root, { settingsRoot: deps.settingsRoot });
  await save("kept in backup");
  vi.setSystemTime(Date.now() + WORKSPACE_BACKUP_ROTATE_INTERVAL_MS);
  await save("latest");
  expect(payloadIn(workspaceProjectBackupFile(root))).toEqual({ step: "kept in backup" });
  expect(payloadIn(legacyProjectFile(root))).toEqual(oldPayload);
}

const STALE = "project_binding_stale";
// 读不出就是读不出；写不进要说出来，不能当成「没什么要写」。
const entrances: Array<[name: string, enter: () => unknown, answer: unknown]> = [
  ["打开", () => readWorkspaceProjectAsync(id, deps), null],
  ["同步读取", () => readWorkspaceProject(id, deps), null],
  ["认目录", () => resolveWorkspaceProjectDir(id, deps), null],
  ["自动存盘", () => saveWorkspaceProject(id, { kind: "content", baseRevision: 4, expectedRootPath: root, payload: { step: "next" } }, deps), STALE],
  ["存视角", () => saveWorkspaceProject(id, { kind: "viewports", expectedRootPath: root, payload: { categoryViewports: { cast: { offset: { x: 1, y: 1 }, zoom: 1 } } } }, deps), STALE],
  ["后台写", () => updateWorkspaceProject(id, (current) => ({ ...current, payload: { step: "background" } }), deps), STALE],
];

describe.each(["不见了", "内容是 null"])("升级过的项目，清单%s", (lost) => {
  // 根目录有没有旧稿，答案必须一模一样。
  it.each(entrances.flatMap(([name, enter, answer]) => [true, false].map((hasDraft) => ({ name, enter, answer, hasDraft }))))(
    "$name：不拿旧稿当答案，备份一个字节不动（根目录有旧稿：$hasDraft）", async ({ enter, answer, hasDraft }) => {
      await upgradedAndEdited();
      if (!hasDraft) fs.rmSync(legacyProjectFile(root));
      if (lost === "不见了") fs.rmSync(workspaceProjectFile(root));
      else await withWorkspaceManifestStagedTransaction(root, (tx) => { tx.replaceJson(tx.manifestPath, null); });
      const before = files();

      expect.soft((await listWorkspaceProjects(deps)).map((card) => [card.id, card.name, card.missing])).toEqual([[id, "Old film", false]]);
      const outcome = await Promise.resolve().then(enter).catch((error: Error) => error.message);

      expect.soft(outcome).toEqual(answer);
      expect.soft(files()).toEqual(before);
      expect.soft(diagnoseWorkspaceProject(id, deps)).toMatchObject({ recoverable: true, backupAvailable: true });
      expect.soft(recoverWorkspaceProject(id, deps).payload).toEqual({ step: "kept in backup" });
      expect.soft((await readWorkspaceProjectAsync(id, deps))?.payload).toEqual({ step: "kept in backup" });
    });
});

// 移除标记、事件日志、锁都会先在没升级过的项目里建出 .nomi，所以「有没有这个文件夹」说明不了升没升级过。
it.each(["没有 .nomi", ".nomi 里只有日志和锁留下的东西"])("第一次从老版本升上来（%s）：内容完整，升级那一刻就有备份", async (state) => {
  if (state !== "没有 .nomi") {
    fs.mkdirSync(path.join(workspaceNomiDir(root), "logs"), { recursive: true });
    fs.writeFileSync(path.join(workspaceNomiDir(root), "logs", "events.jsonl"), "{}\n");
    await withWorkspaceManifestStagedTransaction(root, () => undefined);
  }

  const opened = await readWorkspaceProjectAsync(id, deps);

  expect(opened).toMatchObject({ id, name: "Old film", revision: 2, createdAt: 100, updatedAt: 200, savedAt: 300 });
  expect(payloadIn(workspaceProjectFile(root))).toEqual(oldPayload);
  expect(payloadIn(workspaceProjectBackupFile(root))).toEqual(oldPayload);
  expect(payloadIn(legacyProjectFile(root))).toEqual(oldPayload);

  // 照真实的先后走下去：补身份、存一次、重开。
  await ensureWorkspaceProjectIdentity(root, { settingsRoot: deps.settingsRoot });
  await save("first edit");
  expect((await readWorkspaceProjectAsync(id, deps))?.payload).toEqual({ step: "first edit" });
  expect(payloadIn(workspaceProjectBackupFile(root))).toEqual(oldPayload);
  expect(diagnoseWorkspaceProject(id, deps)).toMatchObject({ status: "ok", backupAvailable: true });
});

it.skipIf(process.platform === "win32" || process.getuid?.() === 0)("没有权限读清单：如实说没有权限，不恢复、不拿旧稿顶上", async () => {
  await upgradedAndEdited();
  const before = files();
  fs.chmodSync(workspaceProjectFile(root), 0o000);
  try {
    const outcome = await readWorkspaceProjectAsync(id, deps).catch((error: NodeJS.ErrnoException) => error.code);
    expect.soft([null, "EACCES"]).toContain(outcome);
    expect.soft(diagnoseWorkspaceProject(id, deps)).toMatchObject({ status: "no-permission", recoverable: false, backupAvailable: true });
    expect.soft(() => recoverWorkspaceProject(id, deps)).toThrow("not recoverable");
  } finally {
    fs.chmodSync(workspaceProjectFile(root), 0o644);
  }
  expect(files()).toEqual(before);
  expect((await readWorkspaceProjectAsync(id, deps))?.payload).toEqual({ step: "latest" });
});

it.each([false, true])("从未打开的老稿：看卡不动盘，第一次改名按打开路径升级（已有日志目录：%s）", async (hasLogs) => {
  if (hasLogs) fs.mkdirSync(path.join(workspaceNomiDir(root), "logs"), { recursive: true });
  const before = files();
  const [card] = await listWorkspaceProjects(deps);
  expect.soft(await inspectWorkspaceSync(root, id)).toMatchObject({ status: "ready", manifestExists: false, contentHash: null });
  expect.soft(files()).toEqual(before);
  expect.soft(card).toMatchObject({ id, name: draft.name, revision: draft.revision, nativeDirectoryInstance: expect.any(String) });

  const receipt = await saveWorkspaceProject(id, renameCommand(card, "New film", undefined, true), deps);
  expect(receipt).toMatchObject({ id, name: "New film", previousName: draft.name, parentRevision: 2, revision: 3 });
  expect(receipt?.registrationPending).toBeUndefined();
  expect(files()["project.json"]).toBe(before["project.json"]);
  for (const file of [workspaceProjectFile(root), workspaceProjectBackupFile(root)]) expect(payloadIn(file)).toEqual(oldPayload);
  const [renamed] = await listWorkspaceProjects(deps);
  expect(renamed).toMatchObject({ id, name: "New film", revision: 3 });
  expect(await readWorkspaceProjectAsync(id, deps)).toMatchObject({ id, name: "New film", revision: 3 });
  expect(await saveWorkspaceProject(id, renameCommand(renamed, "Next film", undefined, true), deps)).toMatchObject({ name: "Next film" });
});

it("根目录旧稿被截断仍报文件异常，不升级", async () => {
  fs.truncateSync(legacyProjectFile(root), 128);
  const before = files();
  await listWorkspaceProjects(deps);
  expect((await inspectWorkspaceSync(root, id)).status).toBe("corrupt-manifest");
  expect(files()).toEqual(before);
});

it("列卡后同名同号的旧稿被换掉，不为替换件升级或改名", async () => {
  const [card] = await listWorkspaceProjects(deps);
  const command = renameCommand(card, "New film", undefined, true);
  fs.renameSync(root, root + "-old");
  await writeDraft();
  const before = files();
  await expect(saveWorkspaceProject(id, command, deps)).rejects.toThrow(STALE);
  expect(files()).toEqual(before);
});

it("列出来后第一次点开即成功，再开一次也成功，老内容一字不差（异步打开升级，同步读不写盘）", async () => {
  const before = files();
  const [card] = await listWorkspaceProjects(deps);
  expect(card).toMatchObject({ id, name: draft.name, revision: draft.revision, missing: false });
  expect(files()).toEqual(before);

  // 同步查询只读内存底稿，不创建 .nomi、不触发首次迁移，也不授予打开身份。
  const syncBeforeOpen = readWorkspaceProject(id, deps);
  expect(syncBeforeOpen).toMatchObject({ id, name: draft.name, revision: draft.revision, payload: oldPayload });
  expect(files()).toEqual(before);
  await expect(prepareOpenedWorkspaceIdentity(id, syncBeforeOpen)()).rejects.toMatchObject({ code: "project_identity_unavailable" });
  expect(files()).toEqual(before);

  // 真实打开走异步读取：事务内升级、认目录并登记基线，首开与重开拿到同一身份。
  const opened = await readWorkspaceProjectAsync(id, deps);
  expect(opened).toMatchObject({ id, name: draft.name, revision: draft.revision, payload: oldPayload });
  const firstIdentity = await prepareOpenedWorkspaceIdentity(id, opened)();
  expect(firstIdentity.projectId).toBe(id);

  const reopened = await readWorkspaceProjectAsync(id, deps);
  expect(reopened).toMatchObject({ id, name: draft.name, revision: draft.revision, payload: oldPayload });
  const secondIdentity = await prepareOpenedWorkspaceIdentity(id, reopened)();
  expect(secondIdentity).toEqual(firstIdentity);

  const syncAfterOpen = readWorkspaceProject(id, deps);
  expect(syncAfterOpen).toMatchObject({ id, name: draft.name, revision: draft.revision, payload: oldPayload });
  expect(await prepareOpenedWorkspaceIdentity(id, syncAfterOpen)()).toEqual(firstIdentity);

  expect(files()["project.json"]).toBe(before["project.json"]);
  for (const file of [workspaceProjectFile(root), workspaceProjectBackupFile(root)]) {
    expect(JSON.parse(fs.readFileSync(file, "utf8"))).toMatchObject({
      id,
      name: draft.name,
      revision: draft.revision,
      immutableProjectUuid: firstIdentity.immutableProjectUuid,
      projectGeneration: firstIdentity.projectGeneration,
      payload: oldPayload,
    });
  }
});

it("列出来以后旧稿被换掉或文件夹被换成同号副本，照旧拒绝、原件不动", async () => {
  const [card] = await listWorkspaceProjects(deps);
  const rename = renameCommand(card, "New film", undefined, true);
  // 1) 列卡后只换掉根目录旧稿：改名拒绝，原件不动。
  await withWorkspaceManifestStagedTransaction(root, (tx) => {
    tx.replaceJson(path.join(tx.canonicalRootPath, path.basename(legacyProjectFile(root))), { ...draft, payload: { replaced: true } });
  });
  fs.rmSync(workspaceNomiDir(root), { recursive: true });
  const afterDraftSwap = files();
  await expect(saveWorkspaceProject(id, rename, deps)).rejects.toThrow(STALE);
  expect(files()).toEqual(afterDraftSwap);

  // 2) 首次打开读出后、提交身份前文件夹被换成同号副本：拒绝补身份，原件与替换件均不动。
  const opened = await readWorkspaceProjectAsync(id, deps);
  const resolveIdentity = prepareOpenedWorkspaceIdentity(id, opened);
  const parked = root + "-original";
  fs.renameSync(root, parked);
  await writeDraft({ payload: { intruder: true } });
  const copyBefore = files();
  const originalBefore = filesIn(parked);
  await expect(resolveIdentity()).rejects.toMatchObject({ code: "project_identity_unavailable" });
  expect(files()).toEqual(copyBefore);
  expect(filesIn(parked)).toEqual(originalBefore);

  // 3) 首次打开完成后文件夹被换成同号副本：再次打开照旧拒绝，原件与替换件均不动。
  fs.rmSync(root, { recursive: true, force: true });
  fs.renameSync(parked, root);
  await prepareOpenedWorkspaceIdentity(id, await readWorkspaceProjectAsync(id, deps))();
  fs.renameSync(root, parked);
  await writeDraft({ payload: { intruder: 2 } });
  const secondCopyBefore = files();
  const secondOriginalBefore = filesIn(parked);
  await expect(readWorkspaceProjectAsync(id, deps)).rejects.toBeInstanceOf(WorkspaceFolderChangedError);
  expect(() => readWorkspaceProject(id, deps)).toThrow(WorkspaceFolderChangedError);
  expect(files()).toEqual(secondCopyBefore);
  expect(filesIn(parked)).toEqual(secondOriginalBefore);
});

it("只列不点不多出任何文件", async () => {
  const beforeRoot = files();
  const beforeSettings = filesIn(deps.settingsRoot);

  const [card] = await listWorkspaceProjects(deps);
  const sync = await inspectWorkspaceSync(root, id);

  expect(card).toMatchObject({ id, name: draft.name, revision: draft.revision, missing: false });
  expect(sync).toMatchObject({ status: "ready", manifestExists: false, backupExists: false, contentHash: null });
  expect(files()).toEqual(beforeRoot);
  expect(filesIn(deps.settingsRoot)).toEqual(beforeSettings);
});
