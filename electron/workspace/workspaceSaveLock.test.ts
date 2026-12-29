import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createWorkspaceProject,
  createWorkspaceProjectAsync,
  drainWorkspacePersistenceWrites,
  listWorkspaceProjects,
  readWorkspaceProject,
  readWorkspaceProjectAsync,
  resolveWorkspaceProjectDir,
  saveWorkspaceProject,
  updateWorkspaceProject,
} from "./workspaceRepository";
import { renameCommand } from "../testSupport/workspaceRename.testkit";
import { releaseWorkspaceManifestLock, tryAcquireWorkspaceManifestLock } from "./workspaceManifestLock";
import { workspaceProjectBackupFile, workspaceProjectFile } from "./workspacePaths";
import { recentWorkspacesPath } from "./workspaceRegistry";
import { readWorkspaceSyncBaseline } from "./workspaceSyncBaseline";
import { inspectWorkspaceSync, workspaceFingerprint } from "./workspaceSync";
import { withWorkspaceManifestStagedTransaction } from "./workspaceManifestTransaction";

const realSetTimeout = globalThis.setTimeout;
const realDateNow = Date.now.bind(Date);
const roots: string[] = [];
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});
async function waitWithFakeTimers<T>(promise: Promise<T>, tickMs = 10, maxRealMs = 15_000): Promise<T> {
  let settled = false;
  const tracked = promise.then(
    (value) => { settled = true; return value; },
    (error: unknown) => { settled = true; throw error; },
  );
  tracked.catch(() => undefined);
  const deadline = realDateNow() + maxRealMs;
  while (!settled && realDateNow() < deadline) {
    await new Promise<void>((resolve) => setImmediate(resolve));
    await new Promise<void>((resolve) => setImmediate(resolve));
    if (settled) break;
    if (vi.getTimerCount() > 0) await vi.advanceTimersByTimeAsync(tickMs);
    else await new Promise<void>((resolve) => realSetTimeout(resolve, 1)); // waiting on real libuv I/O: yield real wall-clock
  }
  if (!settled) throw new Error(`waitWithFakeTimers: promise unsettled after ${maxRealMs}ms real time (fake timers pending: ${vi.getTimerCount()})`);
  return tracked;
}
async function pumpTimers(ms: number): Promise<void> {
  const step = 10;
  let remaining = ms;
  await new Promise<void>((resolve) => setImmediate(resolve));
  while (remaining > 0) {
    const delta = Math.min(step, remaining);
    await vi.advanceTimersByTimeAsync(delta);
    await new Promise<void>((resolve) => setImmediate(resolve));
    remaining -= delta;
  }
}
function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "nomi-save-lock-")); roots.push(root);
  const deps = { settingsRoot: path.join(root, "settings"), defaultProjectsRoot: path.join(root, "projects") };
  const projectRoot = path.join(root, "project");
  const created = createWorkspaceProject({ rootPath: projectRoot, record: { name: "saved", payload: { version: 0 } } }, deps);
  const bytes = () => [workspaceProjectBackupFile(projectRoot), workspaceProjectFile(projectRoot)].map(file => fs.readFileSync(file, "utf8"));
  return { projectRoot, deps, created, bytes };
}
const isPublish = (from: fs.PathLike, to: fs.PathLike) => String(from).includes("manifest-transaction.candidate-") && String(to).endsWith("manifest-transaction.lock");

describe("project save on view-only close", () => {
  it.each([false, true])("follows only an unchanged sync baseline on view-only close (external edit: %s)", async external => {
    const { projectRoot, created, deps } = fixture();
    const baseline = () => readWorkspaceSyncBaseline(deps.settingsRoot, created.id, projectRoot)!;
    const before = baseline();
    const shots = { zoom: 1, offset: { x: 11, y: 22 } };
    if (external) {
      const updated = { ...created, payload: { categoryViewports: { shots } } };
      fs.writeFileSync(workspaceProjectFile(projectRoot), JSON.stringify(updated));
    }
    const cast = { zoom: 0.5, offset: { x: 33, y: 44 } };
    const saved = await saveWorkspaceProject(created.id, { kind: "viewports", payload: { categoryViewports: { cast } } }, deps);
    if (external) expect(baseline()).toEqual(before);
    expect(saved.payload).toMatchObject({ categoryViewports: external ? { shots, cast } : { cast } });
    const sync = await inspectWorkspaceSync(projectRoot, created.id, baseline());
    expect(sync.status).toBe(external ? "external-change" : "ready");
  });

  it("merges a queued viewport close into the preceding outside edit without another revision", async () => {
    const { created, deps, bytes } = fixture();
    const shots = { zoom: 1, offset: { x: 11, y: 22 } };
    const cast = { zoom: 0.5, offset: { x: 33, y: 44 } };
    const renamed = await saveWorkspaceProject(created.id, renameCommand(created, "outside edit"), deps);
    expect(renamed).toMatchObject({ revision: created.revision + 1, name: "outside edit" });
    const edit = updateWorkspaceProject(created.id, () => ({
      payload: { version: 1, categoryViewports: { shots } },
    }), deps);
    const close = saveWorkspaceProject(created.id, { kind: "viewports", payload: { categoryViewports: { cast } } }, deps);
    await drainWorkspacePersistenceWrites();
    const [edited, saved] = await Promise.all([edit, close]);
    expect(edited).toMatchObject({ name: "outside edit", revision: renamed!.revision + 1 });
    expect(saved).toEqual({ ...edited, payload: { version: 1, categoryViewports: { shots, cast } } });
    expect(JSON.parse(bytes()[1])).toMatchObject(saved);
  });
});

describe("project save ownership", () => {
  beforeEach(() => vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout", "setInterval", "clearInterval"] }));

  it("keeps alias requests in order, allows another root to proceed, and releases a failed queue tail", async () => {
    const f = fixture(), other = fixture();
    const held = tryAcquireWorkspaceManifestLock(f.projectRoot);
    const order: string[] = [];
    const failure = new Error("rejected staged payload");
    const first = withWorkspaceManifestStagedTransaction(f.projectRoot, () => { order.push("first"); throw failure; }).catch(error => error);
    const second = withWorkspaceManifestStagedTransaction(`${f.projectRoot}${path.sep}.`, () => { order.push("second"); return 2; });
    await expect(saveWorkspaceProject(other.created.id, { kind: "content", baseRevision: other.created.revision, payload: { version: 9 } }, other.deps)).resolves.toMatchObject({ payload: { version: 9 } });
    expect(order).toEqual([]);
    releaseWorkspaceManifestLock(held);
    await pumpTimers(10);
    expect(await first).toBe(failure);
    expect(await second).toBe(2);
    expect(order).toEqual(["first", "second"]);
    await expect(withWorkspaceManifestStagedTransaction(f.projectRoot, () => "after")).resolves.toBe("after");
  });

  it("reads the latest revision only after acquiring ownership and rejects a mismatched project id", async () => {
    const f = fixture();
    const held = tryAcquireWorkspaceManifestLock(f.projectRoot);
    // This request is based on the owner's pending r41. It cannot validate until that writer releases.
    const saving = saveWorkspaceProject(f.created.id, { kind: "content", baseRevision: 41, payload: { version: 1 } }, f.deps);
    await pumpTimers(5);
    const file = workspaceProjectFile(f.projectRoot);
    const updated = { ...JSON.parse(fs.readFileSync(file, "utf8")), revision: 41 };
    fs.writeFileSync(file, JSON.stringify(updated));
    releaseWorkspaceManifestLock(held);
    await pumpTimers(10);
    await expect(saving).resolves.toMatchObject({ revision: 42, immutableProjectUuid: f.created.immutableProjectUuid });
    fs.writeFileSync(file, JSON.stringify({ ...updated, id: "different-project" }));
    const before = f.bytes();
    await expect(saveWorkspaceProject(f.created.id, { kind: "content", baseRevision: updated.revision, payload: {} }, f.deps)).rejects.toThrow();
    expect(f.bytes()).toEqual(before);
  });

  it("waits for a legitimate owner before reading, backing up, and acknowledging the saved manifest", async () => {
    const f = fixture();
    const held = tryAcquireWorkspaceManifestLock(f.projectRoot);
    const before = f.bytes();
    let acknowledged = false;
    const saving = Promise.resolve().then(() => saveWorkspaceProject(f.created.id, { kind: "content", baseRevision: f.created.revision, payload: { version: 1 } }, f.deps)).then(record => { acknowledged = true; return record; });
    await pumpTimers(20);
    expect(acknowledged).toBe(false);
    expect(f.bytes()).toEqual(before);
    releaseWorkspaceManifestLock(held);
    await pumpTimers(10);
    const saved = await saving;
    expect(saved).toMatchObject({ revision: f.created.revision + 1, immutableProjectUuid: f.created.immutableProjectUuid, projectGeneration: f.created.projectGeneration, payload: { version: 1 } });
    expect(JSON.parse(f.bytes()[0]).payload).toEqual({ version: 0 });
    expect(JSON.parse(f.bytes()[1]).payload).toEqual({ version: 1 });
    const nextOwner = tryAcquireWorkspaceManifestLock(f.projectRoot); releaseWorkspaceManifestLock(nextOwner);
  });

  it("preserves request order when newer saves arrive after an external owner releases", async () => {
    const f = fixture();
    const held = tryAcquireWorkspaceManifestLock(f.projectRoot);
    const save = (version: number) => saveWorkspaceProject(f.created.id, { kind: "content", baseRevision: f.created.revision + version - 1, payload: { version } }, f.deps);
    const first = Promise.resolve().then(() => save(1));
    const second = Promise.resolve().then(() => save(2));
    await pumpTimers(5);
    releaseWorkspaceManifestLock(held);
    const third = Promise.resolve().then(() => save(3));
    await pumpTimers(30);
    const saved = await Promise.all([first, second, third]);
    expect(saved.map(record => record.revision)).toEqual([1, 2, 3].map(delta => f.created.revision + delta));
    expect(JSON.parse(f.bytes()[1]).payload).toEqual({ version: 3 });
  });

  it("retries a transient publish failure but retains a permanent failure cause and the old files", async () => {
    const f = fixture();
    const rename = fs.promises.rename.bind(fs.promises);
    const denied = Object.assign(new Error("publish denied without competing owner"), { code: "EPERM" });
    let attempts = 0;
    const spy = vi.spyOn(fs.promises, "rename").mockImplementation(async (from, to) => {
      if (isPublish(from, to) && ++attempts === 1) throw denied;
      return rename(from, to);
    });
    const saving = waitWithFakeTimers(
      Promise.resolve().then(() => saveWorkspaceProject(f.created.id, { kind: "content", baseRevision: f.created.revision, payload: { version: 1 } }, f.deps)),
      10,
    );
    await expect(saving).resolves.toMatchObject({ payload: { version: 1 } });
    expect(attempts).toBe(2);
    const before = f.bytes();
    spy.mockImplementation(async (from, to) => { if (isPublish(from, to)) throw denied; return rename(from, to); });
    const failure = waitWithFakeTimers(
      Promise.resolve().then(() => saveWorkspaceProject(f.created.id, { kind: "content", baseRevision: f.created.revision + 1, payload: { version: 2 } }, f.deps)),
      5_010,
    ).catch((error: unknown) => error);
    expect(await failure).toMatchObject({ code: "workspace_manifest_publish_failed", cause: denied });
    expect(f.bytes()).toEqual(before);
  });

  it("survives real I/O delay before transient publish failure without exhausting fake timer loop", async () => {
    const f = fixture();
    const rename = fs.promises.rename.bind(fs.promises);
    const denied = Object.assign(new Error("publish denied with simulated real disk latency"), { code: "EPERM" });
    let attempts = 0;
    vi.spyOn(fs.promises, "rename").mockImplementation(async (from, to) => {
      if (isPublish(from, to) && ++attempts === 1) {
        await new Promise<void>((resolve) => realSetTimeout(resolve, 20));
        throw denied;
      }
      return rename(from, to);
    });
    const saving = waitWithFakeTimers(
      Promise.resolve().then(() => saveWorkspaceProject(f.created.id, { kind: "content", baseRevision: f.created.revision, payload: { version: 1 } }, f.deps)),
      10,
    );
    await expect(saving).resolves.toMatchObject({ payload: { version: 1 } });
    expect(attempts).toBe(2);
  });
});

// Only the group above advances the retry clock. Real disk contention during a
// paused rename needs a running clock, or the unfinished write also stalls drain.
describe("project save I/O", () => {
  it("validates all staged content before replacing either previous file", async () => {
    const f = fixture();
    const before = f.bytes();
    const cyclic: { nested?: unknown } = {}; cyclic.nested = cyclic;
    await expect(Promise.resolve().then(() => saveWorkspaceProject(f.created.id, { kind: "content", baseRevision: f.created.revision, payload: cyclic }, f.deps))).rejects.toThrow();
    expect(f.bytes()).toEqual(before);
  });

  it.each(["direct", "busy once"])("allows snapshot and async project reads while saveWorkspaceProject holds manifest-transaction.lock (%s)", async (mode) => {
    const f = fixture();
    const manifest = workspaceProjectFile(f.projectRoot);
    // Pause the staged write before the final sync check. The checked publish
    // uses fs.promises.rename and must recheck after a sharing violation.
    const stagePrefix = path.join(path.dirname(manifest), "." + path.basename(manifest) + ".");
    const realRename = fs.rename.bind(fs);
    const paused = new Promise<() => void>((resolve) => {
      let intercepted = false;
      vi.spyOn(fs, "rename").mockImplementation(((from: fs.PathLike, to: fs.PathLike, cb: fs.NoParamCallback) => {
        if (intercepted || !String(to).startsWith(stagePrefix) || !String(to).endsWith(".tmp")) return realRename(from, to, cb);
        intercepted = true;
        resolve(() => realRename(from, to, cb));
      }) as typeof fs.rename);
    });
    const publish = fs.promises.rename.bind(fs.promises);
    let attempts = 0;
    vi.spyOn(fs.promises, "rename").mockImplementation(async (from, to) => {
      if (String(to) === manifest && ++attempts === 1 && mode === "busy once") {
        throw Object.assign(new Error("manifest briefly in use"), { code: "EBUSY" });
      }
      return publish(from, to);
    });

    const saving = saveWorkspaceProject(f.created.id, { kind: "content", baseRevision: f.created.revision, payload: { version: 2 } }, f.deps);
    const release = await Promise.race([
      paused,
      saving.then(() => { throw new Error("Save finished without publishing the manifest"); }),
    ]);
    let queuedAsyncRead: ReturnType<typeof readWorkspaceProjectAsync>;
    let external: Buffer;
    try {
      expect(fs.existsSync(path.join(path.dirname(manifest), "manifest-transaction.lock"))).toBe(true);
      const previous = { id: f.created.id, revision: 0, payload: { version: 0 } };
      expect(readWorkspaceProject(f.created.id, f.deps)).toMatchObject(previous);
      await expect(readWorkspaceProjectAsync(f.created.id, f.deps)).resolves.toMatchObject(previous);

      // Embedded media makes the snapshot ineligible, so this read needs the queued manifest transaction.
      const rawOnDisk = JSON.parse(fs.readFileSync(manifest, "utf8"));
      external = Buffer.from(JSON.stringify({ ...rawOnDisk, payload: { image: "data:image/png;base64,aGVsbG8=" } }));
      fs.writeFileSync(manifest, external);
      queuedAsyncRead = readWorkspaceProjectAsync(f.created.id, f.deps);
    } finally {
      release();
    }
    const latest = { id: f.created.id, revision: 1, payload: { version: 2 } };
    await expect(saving).resolves.toMatchObject(latest);
    await expect(queuedAsyncRead).resolves.toMatchObject(latest);
    expect(attempts).toBe(mode === "busy once" ? 2 : 1);
    expect((await inspectWorkspaceSync(f.projectRoot, f.created.id)).syncConflictIds).toContain(workspaceFingerprint(external));
    expect(readWorkspaceSyncBaseline(f.deps.settingsRoot, f.created.id, f.projectRoot)?.revision).toBe(latest.revision);
  });

  it("does not self-deadlock or drop entries when sync/async project creation races an in-flight save registry update", async () => {
    const f = fixture();
    const waitSpy = vi.spyOn(Atomics, "wait");
    const realRename = fs.rename.bind(fs);
    const registryFile = recentWorkspacesPath(f.deps.settingsRoot);
    let releaseRegistryRename: (() => void) | undefined;
    const registryRenamePaused = new Promise<void>((resolve) => {
      vi.spyOn(fs, "rename").mockImplementation(((from: fs.PathLike, to: fs.PathLike, cb: fs.NoParamCallback) => {
        if (String(to) === registryFile && !releaseRegistryRename) {
          releaseRegistryRename = () => realRename(from, to, cb);
          resolve();
          return;
        }
        realRename(from, to, cb);
      }) as typeof fs.rename);
    });

    const saving = saveWorkspaceProject(f.created.id, renameCommand(f.created, "saved-updated"), f.deps);
    await Promise.race([registryRenamePaused, saving.then(() => { throw new Error("Missing registry update"); })]);

    const syncRoot = path.join(f.deps.defaultProjectsRoot, "sync-created");
    const asyncRoot = path.join(f.deps.defaultProjectsRoot, "async-created");
    const syncCreated = createWorkspaceProject({ rootPath: syncRoot, record: { name: "sync-new", draft: true, payload: {} } }, f.deps);
    const asyncCreating = createWorkspaceProjectAsync({ rootPath: asyncRoot, record: { name: "async-new", draft: true, payload: {} } }, f.deps);
    const listingWhileLocked = listWorkspaceProjects(f.deps); // promise-held

    // Sync creation while async registry lock is held in-process must never block in Atomics.wait and is immediately readable.
    expect(waitSpy).not.toHaveBeenCalled();
    expect(resolveWorkspaceProjectDir(syncCreated.id, f.deps)).toBe(path.resolve(syncRoot));
    await expect(readWorkspaceProjectAsync(syncCreated.id, f.deps)).resolves.toMatchObject({ id: syncCreated.id, name: "sync-new" });

    releaseRegistryRename?.();
    const [saved, asyncCreated, listedDuring] = await Promise.all([saving, asyncCreating, listingWhileLocked]);
    expect(waitSpy).not.toHaveBeenCalled();
    expect(saved).toMatchObject({ kind: "rename", name: "saved-updated", parentRevision: f.created.revision });
    expect(listedDuring.map((item) => item.id)).toEqual(expect.arrayContaining([f.created.id, syncCreated.id]));

    const finalListed = await listWorkspaceProjects(f.deps);
    expect(finalListed.map((item) => item.id).sort()).toEqual([f.created.id, syncCreated.id, asyncCreated.id].sort());
    const persistedRegistry = JSON.parse(fs.readFileSync(registryFile, "utf8")) as Array<{ id: string }>;
    expect(persistedRegistry.map((item) => item.id).sort()).toEqual([f.created.id, syncCreated.id, asyncCreated.id].sort());
    expect(readWorkspaceSyncBaseline(f.deps.settingsRoot, f.created.id, f.projectRoot)?.revision).toBe(saved!.revision);
    expect(readWorkspaceSyncBaseline(f.deps.settingsRoot, syncCreated.id, syncRoot)?.revision).toBe(0);
    expect(readWorkspaceSyncBaseline(f.deps.settingsRoot, asyncCreated.id, asyncRoot)?.revision).toBe(0);
  });

  it("keeps sync baseline consistent across concurrent saves and drainWorkspacePersistenceWrites on shutdown", async () => {
    const f = fixture();
    const baselineFile = path.join(f.deps.settingsRoot, "workspace-sync-baseline.json");
    const realRename = fs.rename.bind(fs);
    let releaseBaselineRename: (() => void) | undefined;
    const baselinePaused = new Promise<void>((resolve) => {
      vi.spyOn(fs, "rename").mockImplementation(((from: fs.PathLike, to: fs.PathLike, cb: fs.NoParamCallback) => {
        if (String(to) === baselineFile && !releaseBaselineRename) {
          releaseBaselineRename = () => realRename(from, to, cb);
          resolve();
          return;
        }
        realRename(from, to, cb);
      }) as typeof fs.rename);
    });

    const first = saveWorkspaceProject(f.created.id, { kind: "content", baseRevision: f.created.revision, payload: { version: 1 } }, f.deps);
    const second = saveWorkspaceProject(f.created.id, { kind: "content", baseRevision: f.created.revision + 1, payload: { version: 2 } }, f.deps);

    await baselinePaused;

    let drained = false;
    const draining = drainWorkspacePersistenceWrites().then(() => {
      drained = true;
    });
    await new Promise<void>((resolve) => realSetTimeout(resolve, 20));
    expect(drained).toBe(false);

    releaseBaselineRename?.();
    const [saved1, saved2] = await Promise.all([first, second]);
    await draining;
    expect(drained).toBe(true);
    expect([saved1.revision, saved2.revision]).toEqual([f.created.revision + 1, f.created.revision + 2]);

    const baseline = readWorkspaceSyncBaseline(f.deps.settingsRoot, f.created.id, f.projectRoot);
    expect(baseline?.revision).toBe(saved2.revision);
    const inspection = await inspectWorkspaceSync(f.projectRoot, f.created.id, baseline ?? undefined);
    expect(inspection.status).toBe("ready");
    expect(inspection.observedRevision).toBe(saved2.revision);
  });
});
