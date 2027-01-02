import { replicateProject } from "../../tests/world/replicateProject";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ipcMain, type IpcMainInvokeEvent } from "electron";
import { afterEach, expect, it, vi } from "vitest";
import { z } from "zod";
import * as senderGuard from "../ipcSenderGuard";
import { createWorkspaceProject, readWorkspaceProject, readWorkspaceProjectAsync, recoverWorkspaceProject, saveWorkspaceProject } from "./workspaceRepository";
import { workspaceProjectBackupFile, workspaceProjectFile, workspaceProjectOriginalFile } from "./workspacePaths";
import { inspectProjectsSyncBatch, registerWorkspaceSyncIpc } from "./workspaceSyncIpc";

import { withWorkspaceManifestStagedTransaction } from "./workspaceManifestTransaction";
import { localAssetUrl, readLocalAssetAddress, stableAssetId } from "../assets/assetPaths";
import * as paths from "./workspacePaths";
import { writeAssetSidecarMeta, readAssetSidecarMeta } from "../assets/assetSidecar";

const dirs: string[] = [];
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

async function pair(native = false) {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "nomi-two-editors-")));
  dirs.push(base);
  const machine = (key: string) => ({
    settingsRoot: path.join(base, key, "settings"), defaultProjectsRoot: path.join(base, key, "projects"),
  });
  const a = machine("a"), b = machine("b");
  vi.stubEnv("NOMI_SETTINGS_DIR", a.settingsRoot);
  vi.stubEnv("NOMI_PROJECTS_DIR", a.defaultProjectsRoot);
  const da = path.join(a.defaultProjectsRoot, "cut"), db = path.join(b.defaultProjectsRoot, "cut");
  const origin = native ? { source: "native" as const, nativeRootPath: a.defaultProjectsRoot } : undefined;
  const { id } = createWorkspaceProject({ rootPath: da, record: { name: "cut", payload: { shots: [1] } }, origin }, a);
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
  registerWorkspaceSyncIpc();
  const invoke = (name: string, payload: unknown) =>
    handle.mock.calls.find(([channel]) => channel === "nomi:workspace:sync-" + name)![1]({} as IpcMainInvokeEvent, payload);
  const open = (conflictId: string) => invoke("open-conflict", { projectId: id, conflictId }) as Promise<{ id: string; omitted?: number }>;
  return { a, b, da, db, id, file, sync, inspect, open, adopt: () => invoke("inspect", { projectId: id, adopt: true }) };
}

const hash = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
const manifestRevision = (bytes: Buffer) =>
  z.object({ revision: z.number().int().nonnegative() }).parse(JSON.parse(bytes.toString("utf8"))).revision;

function beforeStage(target: string, observe: () => void | Promise<void>) {
  const prefix = path.join(path.dirname(target), `.${path.basename(target)}.`);
  const open = fs.open.bind(fs) as (...args: unknown[]) => void;
  vi.spyOn(fs, "open").mockImplementation(((...args: unknown[]) => {
    if (!String(args[0]).startsWith(prefix)) return open(...args);
    void Promise.resolve().then(observe).then(() => open(...args), args.at(-1) as (error: Error) => void);
  }) as typeof fs.open);
}

const mediaPath = "assets/imported/aspect-probe.png";
function framedStory(id: string, title: string, portrait: number) {
  const framing = { fit: "contain", scale: 1.1, offsetX: 0.1, offsetY: 0 };
  const clip = {
    id: "same-clip", sourceNodeId: "same-card", type: "image", label: "cut",
    url: "nomi-local://asset/" + id + "/" + mediaPath,
    startFrame: 6, endFrame: 96, frameCount: 90, offsetStartFrame: 0, offsetEndFrame: 0, framing,
    framingIn: {
      "9:16": { ...framing, fit: "cover", scale: portrait, offsetX: -0.15 },
      "1:1": { ...framing, scale: 1.35, offsetY: 0.07 },
    },
  };
  return {
    workbenchDocuments: [{ id: "draft", title }],
    timeline: {
      version: 1, fps: 30, aspect: "16:9", aspectAuthority: "explicit", otherAspects: ["9:16", "1:1"],
      viewAspect: "1:1", textClips: [], tracks: [{ id: "imageTrack", type: "image", clips: [clip] }],
    },
  };
}

// Emulate the 0.25.1 payload rewrite on an actual test manifest. Do not synthesize the envelope.
async function legacyDraftEdit(root: string, title: string) {
  await withWorkspaceManifestStagedTransaction(root, (tx) => {
    const raw = JSON.parse(fs.readFileSync(tx.manifestPath, "utf8"));
    expect(raw.timelineAspectsV1).toBeDefined();
    const timeline = raw.payload.timeline;
    delete timeline.otherAspects;
    delete timeline.viewAspect;
    delete timeline.tracks[0].clips[0].framingIn;
    raw.payload.workbenchDocuments[0].title = title;
    tx.replaceJson(tx.manifestPath, { ...raw, revision: raw.revision + 1 });
  });
}

it("restores the remote framing before assigning a conflict copy its own project and media identities", async () => {
  const { a, b, da, db, id, file, sync, open } = await pair();
  fs.mkdirSync(path.dirname(path.join(da, mediaPath)), { recursive: true });
  fs.writeFileSync(path.join(da, mediaPath), "isolated asset");
  await saveWorkspaceProject(id, { kind: "content", baseRevision: 0, payload: framedStory(id, "B", 1.75) }, b);
  await legacyDraftEdit(db, "B-old");
  const remote = fs.readFileSync(workspaceProjectFile(db));
  const key = hash(remote);
  expect((await readWorkspaceProjectAsync(id, b))?.payload).toEqual(framedStory(id, "B-old", 1.75));
  await sync();
  const local = framedStory(id, "A", 1.25);
  const saved = await saveWorkspaceProject(id, { kind: "content", baseRevision: manifestRevision(remote), payload: local }, a);
  expect(saved.syncConflictIds).toContain(key);
  const original = workspaceProjectOriginalFile(da, "sync", key);
  expect(fs.readFileSync(original)).toEqual(remote);
  const current = fs.readFileSync(file);
  const other = await open(key);
  const copy = (await readWorkspaceProjectAsync(other.id, a))!;
  expect(copy.immutableProjectUuid).not.toBe(saved.immutableProjectUuid);
  expect(copy.payload).toEqual(framedStory(other.id, "B-old", 1.75));
  // A second downgrade proves the new envelope belongs to this copy and its rewritten media URL.
  await legacyDraftEdit(copy.lastKnownRootPath!, "copy-old");
  const edited = (await readWorkspaceProjectAsync(other.id, a))!;
  expect(edited.payload).toEqual(framedStory(other.id, "copy-old", 1.75));
  await saveWorkspaceProject(other.id, { kind: "content", baseRevision: edited.revision, payload: z.record(z.string(), z.unknown()).parse(edited.payload) }, a);
  expect(await open(key)).toEqual(other);
  expect(readWorkspaceProject(other.id, a)?.payload).toEqual(edited.payload);
  expect(readWorkspaceProject(id, a)?.payload).toEqual(local);
  expect(fs.readFileSync(file)).toEqual(current);
  expect(fs.readFileSync(original)).toEqual(remote);
});

it("rejects a late viewport overwrite, then retries against the old writer's raw timeline without acknowledging it", async () => {
  const { a, b, da, db, id, file, inspect } = await pair();
  await saveWorkspaceProject(id, { kind: "content", baseRevision: 0, payload: framedStory(id, "A", 1.25) }, a);
  await saveWorkspaceProject(id, { kind: "content", baseRevision: 0, payload: framedStory(id, "B", 1.75) }, b);
  await legacyDraftEdit(db, "B-old");
  const remote = fs.readFileSync(workspaceProjectFile(db));
  const baseline = path.join(a.settingsRoot, "workspace-sync-baseline.json");
  const prior = JSON.parse(fs.readFileSync(baseline, "utf8")).projects[id];
  const cast = { zoom: 1, offset: { x: 11, y: 20 } };
  const close = () => saveWorkspaceProject(id, { kind: "viewports", payload: { categoryViewports: { cast } } }, a);
  let delivered = false;
  beforeStage(file, () => {
    if (delivered) return;
    replicateProject(db, da);
    delivered = true;
  });
  await expect(close()).rejects.toThrow("project_binding_stale");
  expect(delivered).toBe(true);
  expect(fs.readFileSync(file)).toEqual(remote);
  expect(JSON.parse(fs.readFileSync(baseline, "utf8")).projects[id]).toEqual(prior);
  await close();
  const old = JSON.parse(remote.toString("utf8"));
  expect(JSON.parse(fs.readFileSync(file, "utf8"))).toEqual({
    ...old, payload: { ...old.payload, categoryViewports: { cast } },
  });
  expect((await readWorkspaceProjectAsync(id, a))?.payload).toEqual({
    ...framedStory(id, "B-old", 1.75), categoryViewports: { cast },
  });
  expect(fs.readFileSync(workspaceProjectOriginalFile(da, "sync", hash(remote)))).toEqual(remote);
  expect(JSON.parse(fs.readFileSync(baseline, "utf8")).projects[id]).toEqual(prior);
  expect((await inspect()).status).toBe("external-change");
});

it("rotates the old raw manifest, recovers its own framing and saves the recovered projection a second time", async () => {
  const { a, da, id, file } = await pair();
  await saveWorkspaceProject(id, { kind: "content", baseRevision: 0, payload: framedStory(id, "first", 1.75) }, a);
  await legacyDraftEdit(da, "old-edit");
  const old = JSON.parse(fs.readFileSync(file, "utf8"));
  const later = Date.now() + 360_000;
  const clock = vi.spyOn(Date, "now").mockReturnValue(later);
  try {
    await saveWorkspaceProject(id, { kind: "content", baseRevision: old.revision, payload: framedStory(id, "replacement", 1.25) }, a);
  } finally {
    clock.mockRestore();
  }
  expect(JSON.parse(fs.readFileSync(workspaceProjectBackupFile(da), "utf8"))).toEqual(old);
  expect(readWorkspaceProject(id, a)?.payload).toEqual(framedStory(id, "replacement", 1.25));
  await withWorkspaceManifestStagedTransaction(da, (tx) => tx.writeFile(tx.manifestPath, Buffer.from("{")));
  const recovered = recoverWorkspaceProject(id, a);
  expect(recovered.payload).toEqual(framedStory(id, "old-edit", 1.75));
  expect(JSON.parse(fs.readFileSync(file, "utf8")).payload.timeline).toEqual(old.payload.timeline);
  const saved = await saveWorkspaceProject(id, { kind: "content", baseRevision: recovered.revision, payload: z.record(z.string(), z.unknown()).parse(recovered.payload) }, a);
  expect(saved.revision).toBe(old.revision + 1);
  await legacyDraftEdit(da, "old-again");
  expect((await readWorkspaceProjectAsync(id, a))?.payload).toEqual(framedStory(id, "old-again", 1.75));
});

it("closing a view on an external edit neither prepares nor acknowledges that edit", async () => {
  const { a, b, da, id, file, sync, inspect } = await pair();
  const baseline = path.join(a.settingsRoot, "workspace-sync-baseline.json");
  const prior = fs.readFileSync(baseline);
  const remote = await saveWorkspaceProject(id, { kind: "content", baseRevision: 0, payload: { shots: ["home"] } }, b);
  await sync();
  const unseen = fs.readFileSync(file);
  const key = hash(unseen);
  const cast = { zoom: 1, offset: { x: 11, y: 20 } };
  let atPublish: Buffer | undefined;
  beforeStage(file, () => { atPublish = fs.readFileSync(baseline); });
  await saveWorkspaceProject(id, { kind: "viewports", payload: { categoryViewports: { cast } } }, a);
  expect(JSON.parse(fs.readFileSync(file, "utf8"))).toMatchObject({
    revision: remote.revision, payload: { shots: ["home"], categoryViewports: { cast } },
  });
  expect(fs.readFileSync(workspaceProjectOriginalFile(da, "sync", key))).toEqual(unseen);
  expect(atPublish).toEqual(prior);
  expect(fs.readFileSync(baseline)).toEqual(prior);
  expect(await inspect()).toMatchObject({ status: "external-change", syncConflictIds: [key] });
});

it("preserves a synced manifest arriving during the final temporary write", async () => {
  const { a, b, da, db, id, file } = await pair();
  await saveWorkspaceProject(id, { kind: "content", baseRevision: 0, payload: { shots: ["late"] } }, b);
  const incoming = fs.readFileSync(workspaceProjectFile(db));
  const key = hash(incoming);
  let delivered = false;
  beforeStage(file, () => {
    if (delivered) return;
    replicateProject(db, da);
    delivered = true;
  });
  const saved = await saveWorkspaceProject(id, { kind: "content", baseRevision: 0, payload: { shots: ["local"] } }, a);
  expect(delivered).toBe(true);
  expect(JSON.parse(fs.readFileSync(file, "utf8")).payload.shots).toEqual(["local"]);
  expect(saved.syncConflictIds).toContain(key);
  expect(fs.readFileSync(workspaceProjectOriginalFile(da, "sync", key))).toEqual(incoming);
});

it("preserves both remote drafts and the original receipt when sync and an image replacement overlap", async () => {
  const { a, b, da, db, id, file, inspect } = await pair();
  const jpeg = (i: number) => fs.readFileSync(path.resolve("resources/onboarding-demo", `shot-${i}.jpg`));
  const original = jpeg(4), replacement = jpeg(3);
  const relative = "assets/generated/first.jpg";
  const image = path.join(da, relative);
  fs.mkdirSync(path.dirname(image), { recursive: true });
  fs.writeFileSync(image, original);
  const result = {
    type: "image", taskId: "take-1", assetId: stableAssetId(id, relative), url: localAssetUrl(id, relative),
    raw: { image: `data:image/jpeg;base64,${original.toString("base64")}` },
  };
  const edit = (baseRevision: number) => saveWorkspaceProject(id, { kind: "content", baseRevision, payload: { shots: ["local"], result } }, a);
  let remoteRevision = 0;
  const remote = async (text: string) => {
    const saved = await saveWorkspaceProject(id, { kind: "content", baseRevision: remoteRevision, payload: { shots: [text] } }, b);
    remoteRevision = saved.revision;
    return fs.readFileSync(workspaceProjectFile(db));
  };
  const first = await remote("first draft");
  let phase: "deliver" | "recheck" | "done" = "deliver";
  let duringCheck = false;
  beforeStage(file, () => {
    if (phase === "recheck") { duringCheck = true; return; }
    if (phase !== "deliver") return;
    phase = "done";
    replicateProject(db, da);
    fs.writeFileSync(image + ".new", replacement);
    fs.renameSync(image + ".new", image);
  });
  await expect(edit(0)).rejects.toThrow("Image source changed during project save");
  expect(fs.readFileSync(file)).toEqual(first);
  expect(fs.readFileSync(workspaceProjectOriginalFile(da, "sync", hash(first)))).toEqual(first);
  expect(fs.readFileSync(image)).toEqual(replacement);

  // 第二版在正本检查完成、准备复核本次图片的间隙到达。不能拿第一次的检查结果覆盖它。
  const second = await remote("another remote draft");
  const create = paths.createAssetProbe;
  vi.spyOn(paths, "createAssetProbe").mockImplementation(async root => {
    const probe = await create(root);
    return async name => {
      if (duringCheck && root === da) {
        duringCheck = false;
        replicateProject(db, da);
      }
      return probe(name);
    };
  });
  phase = "recheck";
  await expect(edit(manifestRevision(first))).rejects.toThrow("project_binding_stale");
  expect(fs.readFileSync(file)).toEqual(second);

  phase = "done";
  await edit(manifestRevision(second));
  const saved = (await readWorkspaceProjectAsync(id, a))!.payload as { shots: string[]; result: typeof result };
  expect(saved.shots).toEqual(["local"]);
  const receipt = readLocalAssetAddress(saved.result.raw.image)!;
  expect(receipt.projectId).toBe(id);
  expect(fs.readFileSync(paths.resolveWorkspaceRelativePath(da, receipt.relativePath))).toEqual(original);
  expect(fs.readFileSync(image)).toEqual(replacement);
  for (const bytes of [first, second]) {
    expect(fs.readFileSync(workspaceProjectOriginalFile(da, "sync", hash(bytes)))).toEqual(bytes);
  }
  expect((await inspect()).syncConflictIds).toEqual(expect.arrayContaining([hash(first), hash(second)]));
});

it("rechecks the destination on a sharing retry without staging the body again", async () => {
  const { a, b, da, db, id, file } = await pair();
  await saveWorkspaceProject(id, { kind: "content", baseRevision: 0, payload: { shots: ["between-attempts"] } }, b);
  const incoming = fs.readFileSync(workspaceProjectFile(db));
  const key = hash(incoming);
  let staged = 0;
  beforeStage(file, () => { staged += 1; });
  let candidate = "";
  const rename = fs.promises.rename.bind(fs.promises);
  const hook = vi.spyOn(fs.promises, "rename").mockImplementation(async (from, to) => {
    if (String(to) !== file) return rename(from, to);
    candidate = String(from);
    hook.mockRestore();
    replicateProject(db, da);
    throw Object.assign(new Error("busy destination"), { code: "EBUSY" });
  });
  const saved = await saveWorkspaceProject(id, { kind: "content", baseRevision: 0, payload: { shots: ["local"] } }, a);
  expect(staged).toBe(1);
  expect(candidate).not.toBe("");
  expect(fs.existsSync(candidate)).toBe(false);
  expect(JSON.parse(fs.readFileSync(file, "utf8")).payload.shots).toEqual(["local"]);
  expect(saved.syncConflictIds).toEqual([key]);
  expect(fs.readFileSync(workspaceProjectOriginalFile(da, "sync", key))).toEqual(incoming);
});

it("reports a retained version on the first successful save after publication failed", async () => {
  const { a, b, da, db, id, file, inspect } = await pair();
  await saveWorkspaceProject(id, { kind: "content", baseRevision: 0, payload: { shots: ["previously-unseen"] } }, b);
  const incoming = fs.readFileSync(workspaceProjectFile(db));
  const key = hash(incoming);
  const copy = workspaceProjectOriginalFile(da, "sync", key);
  let delivered = false;
  beforeStage(file, () => {
    if (delivered) return;
    replicateProject(db, da);
    delivered = true;
  });
  const rename = fs.promises.rename.bind(fs.promises);
  let blocked = "";
  const hook = vi.spyOn(fs.promises, "rename").mockImplementation(async (from, to) => {
    if (String(to) === file) {
      blocked = String(from);
      throw Object.assign(new Error("publication denied"), { code: "EIO" });
    }
    return rename(from, to);
  });
  const edit = (baseRevision: number) => saveWorkspaceProject(id, { kind: "content", baseRevision, payload: { shots: ["local"] } }, a);
  await expect(edit(0)).rejects.toThrow("publication denied");
  hook.mockRestore();
  expect(delivered).toBe(true);
  expect(blocked).not.toBe("");
  expect(fs.existsSync(blocked)).toBe(false);
  expect(fs.readFileSync(file)).toEqual(incoming);
  expect(fs.readFileSync(copy)).toEqual(incoming);
  const saved = await edit(manifestRevision(incoming));
  expect(JSON.parse(fs.readFileSync(file, "utf8")).payload.shots).toEqual(["local"]);
  expect(await inspect()).toMatchObject({ status: "ready", syncConflictIds: [key] });
  expect(saved.syncConflictIds).toEqual([key]);
  expect((await edit(saved.revision)).syncConflictIds).toBeUndefined();
});

it("does not populate an identical replacement folder from a stale conflict action", async () => {
  const { a, id, da, file, inspect, open } = await pair(true);
  const side = Buffer.from(JSON.stringify({ ...JSON.parse(fs.readFileSync(file, "utf8")), payload: { shots: ["away"] } }));
  fs.writeFileSync(path.join(path.dirname(file), "project-OTHER.json"), side);
  const key = hash(side);
  expect((await inspect()).syncConflictIds).toEqual([key]);
  const original = da + "-original";
  fs.renameSync(da, original);
  fs.mkdirSync(da);
  fs.renameSync(path.join(original, ".nomi"), path.join(da, ".nomi"));
  const target = workspaceProjectOriginalFile(da, "sync", key);
  expect(fs.existsSync(target)).toBe(false);
  await expect(saveWorkspaceProject(id, { kind: "content", baseRevision: 0, payload: { shots: ["stale"] } }, a)).rejects.toThrow("Workspace folder changed");
  await expect(open(key)).rejects.toThrow("Workspace folder changed");
  expect(fs.existsSync(target)).toBe(false);
});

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
  await saveWorkspaceProject(id, { kind: "content", baseRevision: 0, payload: { shots: [1, 2, 3], video, picture: picture(id),
    generationCanvasLastSeq: 91, generationCanvasScopeStamp: { epoch: "original", seq: 4 } } }, b);
  await sync();
  const bytes = fs.readFileSync(file);
  const key = hash(bytes);
  const saved = await saveWorkspaceProject(id, { kind: "content", baseRevision: manifestRevision(bytes), payload: { shots: [4] } }, a);
  expect(saved.syncConflictIds).toEqual([key]);
  const copy = workspaceProjectOriginalFile(da, "sync", key);
  expect(fs.readFileSync(copy)).toEqual(bytes);
  const now = Date.now();
  vi.spyOn(Date, "now").mockReturnValue(now + 360_000);
  expect((await saveWorkspaceProject(id, { kind: "content", baseRevision: saved.revision, payload: { shots: [5] } }, a)).syncConflictIds).toBeUndefined();
  expect(await inspect()).toMatchObject({ status: "ready", syncConflictIds: [key] });
  await sync();
  expect((await saveWorkspaceProject(id, { kind: "content", baseRevision: manifestRevision(bytes), payload: { shots: [6] } }, a)).syncConflictIds).toBeUndefined();
  expect(fs.readFileSync(copy)).toEqual(bytes);
  const { id: other } = await open(key);
  const restored = readWorkspaceProject(other, a)!;
  expect(other).not.toBe(id);
  expect(restored.immutableProjectUuid).not.toBe(saved.immutableProjectUuid);
  expect(restored.payload).toEqual({ shots: [1, 2, 3], video: "nomi-local://asset/" + other + "/" + media, picture: picture(other) });
  expect(readAssetSidecarMeta(path.join(restored.lastKnownRootPath!, media))).toEqual({ width: 640 });
  expect(fs.readFileSync(path.join(restored.lastKnownRootPath!, media), "utf8")).toBe("own media");
  await saveWorkspaceProject(other, { kind: "content", baseRevision: restored.revision, payload: { shots: [7] } }, a);
  expect(await open(key)).toMatchObject({ id: other });
  expect((await inspect()).syncConflictIds).toEqual([key]);
  expect(readWorkspaceProject(other, a)?.payload).toEqual({ shots: [7] });
  expect(readWorkspaceProject(id, a)?.payload).toEqual({ shots: [6] });
});

it("keeps the normal hand-off check and exposes only real same-project side copies, once per version", async () => {
  const { a, b, id, file, sync, inspect, open, adopt } = await pair();
  await saveWorkspaceProject(id, { kind: "content", baseRevision: 0, payload: { shots: ["office"] } }, a);
  const office = fs.readFileSync(file);
  const home = await saveWorkspaceProject(id, { kind: "content", baseRevision: 0, payload: { shots: ["home"] } }, b);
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
  expect((await saveWorkspaceProject(id, { kind: "content", baseRevision: home.revision, payload: { shots: ["home again"] } }, a)).syncConflictIds)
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
  const own = await saveWorkspaceProject(id, { kind: "content", baseRevision: 0, payload: { shots: ["local"] } }, a);
  before.projects[id].pending = { contentHash: hash(fs.readFileSync(file)), revision: own.revision };
  fs.writeFileSync(table, JSON.stringify(before));
  expect((await saveWorkspaceProject(id, { kind: "content", baseRevision: own.revision, payload: { shots: ["local again"] } }, a)).syncConflictIds).toBeUndefined();
  expect((await inspect()).syncConflictIds).toBeUndefined();
  await saveWorkspaceProject(id, { kind: "content", baseRevision: 0, payload: { shots: ["foreign"] } }, b);
  await sync();
  const bytes = fs.readFileSync(file);
  fs.mkdirSync(workspaceProjectOriginalFile(da, "sync", hash(bytes)));
  await expect(saveWorkspaceProject(id, { kind: "content", baseRevision: manifestRevision(bytes), payload: { shots: ["not published"] } }, a)).rejects.toThrow();
  expect(fs.readFileSync(file)).toEqual(bytes);
});

// 冲突原件另立副本走的是「另存一份」同一段拷贝；这两条只经修之前就有的入口。
async function conflictWithAssets() {
  const world = await pair();
  const { a, b, da, db, id, sync, open } = world;
  fs.mkdirSync(path.dirname(path.join(da, mediaPath)), { recursive: true });
  fs.writeFileSync(path.join(da, mediaPath), "used asset");
  fs.writeFileSync(path.join(da, "assets/imported/not-used-yet.png"), "unused asset");
  await saveWorkspaceProject(id, { kind: "content", baseRevision: 0, payload: framedStory(id, "B", 1.75) }, b);
  await legacyDraftEdit(db, "B-old");
  const remote = fs.readFileSync(workspaceProjectFile(db));
  await sync();
  await saveWorkspaceProject(id, { kind: "content", baseRevision: manifestRevision(remote), payload: framedStory(id, "A", 1.25) }, a);
  return { ...world, openCopy: () => open(hash(remote)) };
}

it("leaves no half-written folder behind when making the copy fails, and does not touch the original", async () => {
  const { a, file, openCopy } = await conflictWithAssets();
  const folders = fs.readdirSync(a.defaultProjectsRoot);
  const original = fs.readFileSync(file);
  vi.spyOn(fs.promises, "copyFile").mockRejectedValue(Object.assign(new Error("disk full"), { code: "ENOSPC" }));
  await expect(openCopy()).rejects.toThrow("disk full");
  expect(fs.readdirSync(a.defaultProjectsRoot)).toEqual(folders);
  expect(fs.readFileSync(file)).toEqual(original);
});

it("carries the whole asset library into the copy, including what the canvas does not use yet", async () => {
  const { a, openCopy } = await conflictWithAssets();
  const other = await openCopy();
  const root = (await readWorkspaceProjectAsync(other.id, a))!.lastKnownRootPath!;
  expect(fs.readdirSync(path.join(root, "assets/imported"))).toEqual(expect.arrayContaining(["aspect-probe.png", "not-used-yet.png"]));
});

it("says how many assets did not fit when the disk only holds what the conflict copy uses", async () => {
  const { a, da, openCopy } = await conflictWithAssets();
  fs.writeFileSync(path.join(da, "assets/imported/not-used-yet.png"), Buffer.alloc(1_000_000));
  const disk = await fs.promises.statfs(da);
  vi.spyOn(fs.promises, "statfs").mockResolvedValue({ ...disk, bsize: 1, bavail: 500_000 });
  const other = await openCopy();
  expect(other).toMatchObject({ omitted: 1 });
  const root = (await readWorkspaceProjectAsync(other.id, a))!.lastKnownRootPath!;
  expect(fs.existsSync(path.join(root, mediaPath))).toBe(true);
  expect(fs.existsSync(path.join(root, "assets/imported/not-used-yet.png"))).toBe(false);
});
