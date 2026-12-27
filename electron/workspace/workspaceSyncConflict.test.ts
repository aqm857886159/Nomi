import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ipcMain, type IpcMainInvokeEvent } from "electron";
import { afterEach, expect, it, vi } from "vitest";
import * as senderGuard from "../ipcSenderGuard";
import { createWorkspaceProject, readWorkspaceProject, saveWorkspaceProject } from "./workspaceRepository";
import { workspaceProjectFile, workspaceProjectOriginalFile } from "./workspacePaths";
import { inspectProjectsSyncBatch, registerWorkspaceSyncIpc } from "./workspaceSyncIpc";

import { withWorkspaceManifestStagedTransaction } from "./workspaceManifestTransaction";
import { stableAssetId } from "../assets/assetPaths";
import { writeAssetSidecarMeta, readAssetSidecarMeta } from "../assets/assetSidecar";

const dirs: string[] = [];
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

async function pair() {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "nomi-two-editors-")));
  dirs.push(base);
  const machine = (key: string) => ({
    settingsRoot: path.join(base, key, "settings"), defaultProjectsRoot: path.join(base, key, "projects"),
  });
  const a = machine("a"), b = machine("b");
  vi.stubEnv("NOMI_SETTINGS_DIR", a.settingsRoot);
  vi.stubEnv("NOMI_PROJECTS_DIR", a.defaultProjectsRoot);
  const da = path.join(a.defaultProjectsRoot, "cut"), db = path.join(b.defaultProjectsRoot, "cut");
  const { id } = createWorkspaceProject({ rootPath: da, record: { name: "cut", payload: { shots: [1] } } }, a);
  const deliver = (from: string, to: string) => withWorkspaceManifestStagedTransaction(to,
    (tx) => tx.writeFile(tx.manifestPath, fs.readFileSync(workspaceProjectFile(from))));
  fs.mkdirSync(db, { recursive: true });
  await deliver(da, db);
  createWorkspaceProject({ rootPath: db, record: {} }, b);
  const file = workspaceProjectFile(da);
  const sync = () => deliver(db, da);
  const inspect = async () => (await inspectProjectsSyncBatch(a.settingsRoot, [id], { rootPathOf: () => da }))[id]!;
  const handle = vi.spyOn(ipcMain, "handle").mockImplementation(() => undefined);
  vi.spyOn(senderGuard, "assertTrustedSender").mockImplementation(() => undefined);
  registerWorkspaceSyncIpc({ readProject: () => readWorkspaceProject(id, a) });
  const invoke = (name: string, payload: unknown) =>
    handle.mock.calls.find(([channel]) => channel === "nomi:workspace:sync-" + name)![1]({} as IpcMainInvokeEvent, payload);
  const open = (conflictId: string) => invoke("open-conflict", { projectId: id, conflictId }) as Promise<{ id: string }>;
  return { a, b, da, db, id, file, sync, inspect, open, adopt: () => invoke("inspect", { projectId: id, adopt: true }) };
}

const hash = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");

it("retains the unseen bytes before saving, survives backup rotation and reopens as an independent editable project", async () => {
  const { a, b, da, id, file, sync, inspect, open } = await pair();
  const media = "assets/imported/image.png";
  const video = "nomi-local://asset/" + id + "/" + media;
  fs.mkdirSync(path.dirname(path.join(da, media)), { recursive: true });
  fs.writeFileSync(path.join(da, media), "own media");
  writeAssetSidecarMeta(path.join(da, media), { width: 640 });
  const picture = (projectId: string) => ({
    assetId: stableAssetId(projectId, media), raw: { asset: { projectId, data: { relativePath: media } } },
  });
  await saveWorkspaceProject(id, { payload: { shots: [1, 2, 3], video, picture: picture(id),
    generationCanvasLastSeq: 91, generationCanvasScopeStamp: { epoch: "original", seq: 4 } } }, b);
  await sync();
  const bytes = fs.readFileSync(file);
  const key = hash(bytes);
  const saved = await saveWorkspaceProject(id, { payload: { shots: [4] } }, a);
  expect(saved.syncConflictIds).toEqual([key]);
  const copy = workspaceProjectOriginalFile(da, "sync", key);
  expect(fs.readFileSync(copy)).toEqual(bytes);
  const now = Date.now();
  vi.spyOn(Date, "now").mockReturnValue(now + 360_000);
  expect((await saveWorkspaceProject(id, { payload: { shots: [5] } }, a)).syncConflictIds).toBeUndefined();
  expect(await inspect()).toMatchObject({ status: "ready", syncConflictIds: [key] });
  await sync();
  expect((await saveWorkspaceProject(id, { payload: { shots: [6] } }, a)).syncConflictIds).toBeUndefined();
  expect(fs.readFileSync(copy)).toEqual(bytes);
  const { id: other } = await open(key);
  const restored = readWorkspaceProject(other, a)!;
  expect(other).not.toBe(id);
  expect(restored.immutableProjectUuid).not.toBe(saved.immutableProjectUuid);
  expect(restored.payload).toEqual({ shots: [1, 2, 3], video: "nomi-local://asset/" + other + "/" + media, picture: picture(other) });
  expect(readAssetSidecarMeta(path.join(restored.lastKnownRootPath!, media))).toEqual({ width: 640 });
  expect(fs.readFileSync(path.join(restored.lastKnownRootPath!, media), "utf8")).toBe("own media");
  await saveWorkspaceProject(other, { payload: { shots: [7] } }, a);
  expect(await open(key)).toEqual({ id: other });
  expect((await inspect()).syncConflictIds).toEqual([key]);
  expect(readWorkspaceProject(other, a)?.payload).toEqual({ shots: [7] });
  expect(readWorkspaceProject(id, a)?.payload).toEqual({ shots: [6] });
});

it("keeps the normal hand-off check and exposes only real same-project side copies, once per version", async () => {
  const { a, b, id, file, sync, inspect, open, adopt } = await pair();
  await saveWorkspaceProject(id, { payload: { shots: ["office"] } }, a);
  const office = fs.readFileSync(file);
  await saveWorkspaceProject(id, { payload: { shots: ["home"] } }, b);
  await sync();
  expect((await inspect()).status).toBe("external-change");
  expect((await inspect()).syncConflictIds).toBeUndefined();
  const side = (name: string) => path.join(path.dirname(file), name);
  const extra = Buffer.from(JSON.stringify({ ...JSON.parse(office.toString()), payload: { shots: ["offline"] } }));
  fs.writeFileSync(side("project (PC conflicted copy 2026-12-27).json"), office);
  fs.writeFileSync(side("project.sync-conflict-20261227-094101-ABCDEF2.json"), extra);
  fs.writeFileSync(side("project-OTHER.json"), extra);
  fs.writeFileSync(side("project (bad conflicted copy).json"), "{");
  fs.writeFileSync(side("project (foreign conflicted copy).json"), JSON.stringify({ ...JSON.parse(office.toString()), id: "foreign" }));
  fs.writeFileSync(side("project (same conflicted copy).json"), fs.readFileSync(file));
  expect((await inspect()).syncConflictIds?.sort()).toEqual([hash(office), hash(extra)].sort());
  const opened = await open(hash(office));
  fs.unlinkSync(side("project (PC conflicted copy 2026-12-27).json"));
  expect(await open(hash(office))).toEqual(opened);
  expect((await inspect()).status).toBe("external-change");
  expect(await adopt()).toMatchObject({ status: "ready" });
  expect((await saveWorkspaceProject(id, { payload: { shots: ["home again"] } }, a)).syncConflictIds)
    .toEqual([hash(extra)]);
  for (const f of ["project.sync-conflict-20261227-094101-ABCDEF2.json", "project-OTHER.json", "project (same conflicted copy).json"]) {
    fs.unlinkSync(side(f));
  }
  for (const [key, text] of [[hash(office), "office"], [hash(extra), "offline"]]) {
    const other = await open(key);
    expect(readWorkspaceProject(other.id, a)?.payload).toEqual({ shots: [text] });
  }
  await expect(open("../project")).rejects.toThrow();
  expect(readWorkspaceProject(id, a)?.payload).toEqual({ shots: ["home again"] });
});

it("accepts a locally prepared save, but cannot overwrite an unseen version if preservation fails", async () => {
  const { a, b, da, id, file, sync, inspect } = await pair();
  const table = path.join(a.settingsRoot, "workspace-sync-baseline.json");
  const before = JSON.parse(fs.readFileSync(table, "utf8"));
  const own = await saveWorkspaceProject(id, { payload: { shots: ["local"] } }, a);
  before.projects[id].pending = { contentHash: hash(fs.readFileSync(file)), revision: own.revision };
  fs.writeFileSync(table, JSON.stringify(before));
  expect((await saveWorkspaceProject(id, { payload: { shots: ["local again"] } }, a)).syncConflictIds).toBeUndefined();
  expect((await inspect()).syncConflictIds).toBeUndefined();
  await saveWorkspaceProject(id, { payload: { shots: ["foreign"] } }, b);
  await sync();
  const bytes = fs.readFileSync(file);
  fs.mkdirSync(workspaceProjectOriginalFile(da, "sync", hash(bytes)));
  await expect(saveWorkspaceProject(id, { payload: { shots: ["not published"] } }, a)).rejects.toThrow();
  expect(fs.readFileSync(file)).toEqual(bytes);
});
