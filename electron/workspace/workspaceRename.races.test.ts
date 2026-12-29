import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { restoreProjectBackup } from "../../tests/world/replicateProject";
import { withSavedViewports } from "../shared/canvas/canvasViewports";
import type { ProjectRenameCommand, ProjectRenameReceipt } from "../shared/contracts/projectSave";
import { ProjectNameConflictError } from "../shared/contracts/projectSaveFailure";
import { withWorkspaceManifestStagedMutation } from "./workspaceManifest";
import { withWorkspaceManifestStagedTransaction } from "./workspaceManifestTransaction";
import { readWorkspaceProjectSummary } from "./workspaceProjectSummary";
import { workspaceProjectBackupFile, workspaceProjectFile } from "./workspacePaths";
import { findRecentWorkspace, recentWorkspacesPath } from "./workspaceRegistry";
import {
  createWorkspaceProject, drainWorkspacePersistenceWrites, listWorkspaceProjects,
  readWorkspaceProjectAsync, saveWorkspaceProject, updateWorkspaceProject,
} from "./workspaceRepository";
import { inspectWorkspaceSync, workspaceFingerprint } from "./workspaceSync";
import { nativeDirectoryInstance, readWorkspaceSyncBaseline, writeWorkspaceSyncBaseline } from "./workspaceSyncBaseline";

// Same disk boundary as workspaceSaveLock and workspaceSyncInterrupted. Never open a user's registry.
const temps: string[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  await drainWorkspacePersistenceWrites();
  for (const dir of temps.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

const shots = { zoom: 1, offset: { x: 2, y: 4 } };
const cast = { zoom: 0.5, offset: { x: 20, y: 30 } };

function fixture(draft = false) {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "nomi-rename-")));
  temps.push(base);
  const root = path.join(base, "film");
  const deps = { settingsRoot: path.join(base, "settings"), defaultProjectsRoot: base };
  const payload = { cut: 0, categoryViewports: { shots }, generationCanvasLastSeq: 7 };
  const created = createWorkspaceProject({ rootPath: root, record: { name: "A", payload, ...(draft ? { draft: true, autoName: true } : {}) } }, deps);
  const { id } = created;
  const target = {
    expectedRootPath: root,
    expectedBinding: { projectId: id, immutableProjectUuid: created.immutableProjectUuid!, projectGeneration: created.projectGeneration! },
  };
  const main = workspaceProjectFile(root);
  const backup = workspaceProjectBackupFile(root);
  const table = path.join(deps.settingsRoot, "workspace-sync-baseline.json");
  const registry = recentWorkspacesPath(deps.settingsRoot);
  const hash = () => workspaceFingerprint(fs.readFileSync(main));
  const read = () => JSON.parse(fs.readFileSync(main, "utf8"));
  const baseline = () => readWorkspaceSyncBaseline(deps.settingsRoot, id, root);
  // Check inode and timestamp too: rotating the backup to identical bytes is still a write.
  const snapshot = () => [main, backup, table, registry].map(file => {
    if (!fs.existsSync(file)) return null;
    const { ino, mtimeNs } = fs.statSync(file, { bigint: true });
    return { ino, mtimeNs, bytes: fs.readFileSync(file) };
  });
  const command = (expectedName = "A", nextName = "B"): ProjectRenameCommand =>
    ({ kind: "rename", ...target, expectedName, nextName, operationId: randomUUID() });
  const rename = (input: ProjectRenameCommand) => saveWorkspaceProject(id, input, deps);
  const commit = async (input: ProjectRenameCommand): Promise<ProjectRenameReceipt> => {
    const result = await rename(input);
    if (!result || result.kind !== "rename") throw new Error("Missing rename receipt");
    const disk = read();
    expect(result).toMatchObject({
      id, operationId: input.operationId, previousName: input.expectedName, name: input.nextName,
      parentRevision: disk.revision - 1, revision: disk.revision, fingerprint: hash(),
      savedAt: disk.savedAt, updatedAt: disk.updatedAt, lastKnownRootPath: root,
      ...(input.expectedBinding ? { expectedBinding: input.expectedBinding } : { expectedInstance: input.expectedInstance }),
    });
    expect(result).not.toHaveProperty("payload");
    expect(disk.name).toBe(input.nextName);
    return result;
  };
  const rejected = async (write: () => Promise<unknown>, reason: object = { message: "project_binding_stale" }) => {
    const prior = snapshot();
    await expect(write()).rejects.toMatchObject(reason);
    expect(snapshot()).toEqual(prior);
  };
  const content = (baseRevision: number, cut: number) =>
    saveWorkspaceProject(id, { kind: "content", ...target, baseRevision, payload: { ...payload, cut } }, deps);
  return { id, root, deps, main, backup, table, registry, target, read, hash, baseline, snapshot, command, rename, commit, rejected, content };
}

function reverse(receipt: ProjectRenameReceipt): ProjectRenameCommand {
  const { operationId, revision, fingerprint, name, previousName, lastKnownRootPath, expectedBinding } = receipt;
  if (!expectedBinding) throw new Error("This test reverses a bound rename");
  return {
    kind: "rename", expectedBinding, expectedRootPath: lastKnownRootPath, expectedName: name, nextName: previousName,
    operationId: randomUUID(), undoOf: { operationId, revision, fingerprint },
  };
}

describe("workspace rename under the project queue and manifest lock", () => {
  it.each(["A", " A ", "   "])("returns null and publishes nothing for a direct no-op %j", async next => {
    const f = fixture();
    const prior = f.snapshot();
    await expect(f.rename(f.command("A", next))).resolves.toBeNull();
    expect(f.snapshot()).toEqual(prior);
  });

  it("promotes a draft on a real rename and pins the chosen name through the next content save", async () => {
    const f = fixture(true);
    expect(f.read()).toMatchObject({ draft: true, autoName: true, name: "A" });
    await f.commit(f.command());
    expect(f.read().draft).toBeUndefined();
    expect(f.read().autoName).toBeUndefined();
    await f.content(1, 1);
    expect(f.read()).toMatchObject({ name: "B", revision: 2 });
  });

  it.each(["B", "C"])("two editors start at A; the second cannot claim the first publication (target %s)", async next => {
    const f = fixture();
    const first = f.command();
    const second = f.command("A", next);
    const moves = vi.spyOn(fs.promises, "rename");
    const [winner, loser] = await Promise.allSettled([f.rename(first), f.rename(second)]);
    expect(winner).toMatchObject({ status: "fulfilled", value: { operationId: first.operationId, revision: 1, name: "B" } });
    if (loser.status !== "rejected") throw new Error("Expected a name conflict");
    expect(loser.reason).toBeInstanceOf(ProjectNameConflictError);
    expect(loser.reason.reason).toMatchObject({ kind: "name-conflict", currentName: "B" });
    expect(moves.mock.calls.filter(([, to]) => to === f.main)).toHaveLength(1);
    expect(f.read()).toMatchObject({ name: "B", revision: 1 });
    expect(findRecentWorkspace(f.deps.settingsRoot, f.id)?.name).toBe("B");
    expect(f.baseline()).toMatchObject({ revision: 1, contentHash: f.hash() });
  });

  it("keeps a delivery queued between intent and rename; a stale body cannot borrow the rename revision", async () => {
    const f = fixture();
    await f.content(0, 1);
    const intent = f.command();
    const image = { id: "shot", kind: "image", result: { url: "Y" } };
    const delivered = { ...f.read().payload, generationCanvas: { nodes: [image], edges: [], groups: [] }, generationCanvasLastSeq: 8 };
    const delivery = updateWorkspaceProject(f.id, current => ({ ...current, payload: delivered }), f.deps);
    const [, saved] = await Promise.all([delivery, f.commit(intent)]);
    expect(saved).toMatchObject({ parentRevision: 2, revision: 3 });
    expect(saved.registrationPending).toBeUndefined();
    await f.rejected(() => f.content(1, 9));
    await f.rejected(() => f.content(2, 9));
    expect(await readWorkspaceProjectAsync(f.id, f.deps)).toMatchObject({ name: "B", revision: 3, payload: delivered });
    await saveWorkspaceProject(f.id, { kind: "content", ...f.target, baseRevision: 3, payload: { ...delivered, cut: 2 } }, f.deps);
    expect(f.read()).toMatchObject({ name: "B", revision: 4, payload: { ...delivered, cut: 2 } });
  });

  it("uses the locked name when a background edit runs second", async () => {
    const f = fixture();
    const rename = f.rename(f.command());
    const edit = updateWorkspaceProject(f.id, current => ({ ...current, payload: { cut: 2 } }), f.deps);
    await Promise.all([rename, edit]);
    expect(f.read()).toMatchObject({ name: "B", revision: 2, payload: { cut: 2 } });
  });
});


describe("a rename receipt authorizes only its own reversal", () => {
  it("undo is a new narrow publication; replaying the same command must not write", async () => {
    const f = fixture();
    const original = f.read();
    const undo = reverse(await f.commit(f.command()));
    const saved = await f.commit(undo);
    expect(saved).toMatchObject({ parentRevision: 1, revision: 2, previousName: "B", name: "A" });
    expect(f.read().payload).toEqual(original.payload);
    await f.rejected(() => f.rename(undo), { reason: { kind: "name-conflict", currentName: "A" } });
  });

  it("requires the original operation and its exact inverse even with the right version and bytes", async () => {
    const f = fixture();
    const undo = reverse(await f.commit(f.command()));
    await f.rejected(() => f.rename({ ...undo, nextName: "C" }));
    await f.rejected(() => f.rename({ ...undo, undoOf: { ...undo.undoOf!, operationId: randomUUID() } }));
    await f.commit(undo);
  });

  it("does not treat B → C → B as the same B", async () => {
    const f = fixture();
    const stale = reverse(await f.commit(f.command()));
    await f.commit(f.command("B", "C"));
    const latest = await f.commit(f.command("C", "B"));
    await f.rejected(() => f.rename(stale));
    expect(await f.commit(reverse(latest))).toMatchObject({ name: "C", revision: 4 });
  });

  it.each(["queue", "manifest"])("a same-revision viewport save invalidates the ticket via %s", async source => {
    const f = fixture();
    const prior = await f.commit(f.command());
    const payload = { categoryViewports: { cast } };
    if (source === "queue") {
      await saveWorkspaceProject(f.id, { kind: "viewports", ...f.target, payload }, f.deps);
    } else {
      // Leave the process-local receipt intact, like a different writer. Only the locked bytes can disqualify it.
      await withWorkspaceManifestStagedMutation<void>(f.root, context => {
        if (!context.current) throw new Error("Missing manifest");
        context.replace({ payload: withSavedViewports(context.current, payload).payload });
      }, {}, { localizeEmbeddedMedia: false, sync: { settingsRoot: f.deps.settingsRoot, rootPath: f.root, kind: "viewports" } });
    }
    expect(f.read()).toMatchObject({ name: "B", revision: prior.revision, payload: { categoryViewports: { cast, shots } } });
    expect(f.hash()).not.toBe(prior.fingerprint);
    expect(f.baseline()).toMatchObject({ revision: prior.revision, contentHash: f.hash() });
    await f.rejected(() => f.rename(reverse(prior)));
    await f.commit(f.command("B", "A"));
    expect(f.read().payload.categoryViewports).toEqual({ cast, shots });
  });
});

describe("a rename cannot adopt an external manifest or bind a replacement directory", () => {
  it.each(["same revision", "damaged table", "missing table", "wrong pending", "byte change", "rollback"])("refuses before rotating the backup: %s", async scenario => {
    const f = fixture();
    const intent = f.command();
    const original = fs.readFileSync(f.main);
    if (scenario === "rollback") await f.content(0, 1);
    const current = f.read();
    // Deliver another writer's bytes under the manifest lock, without adopting them into this profile.
    await withWorkspaceManifestStagedTransaction(f.root, tx => {
      // At revision zero a normal commit rotates. A sentinel distinguishes replacement from no write.
      tx.replaceJson(workspaceProjectBackupFile(tx.canonicalRootPath), { ...current, payload: { recovery: "keep" } });
      if (scenario === "rollback") tx.writeFile(tx.manifestPath, original);
      if (scenario === "byte change") tx.writeFile(tx.manifestPath, Buffer.concat([original, Buffer.from("\n")]));
      if (scenario === "same revision" || scenario === "wrong pending") {
        tx.replaceJson(tx.manifestPath, { ...current, payload: { cut: 42 } });
      }
    });
    expect(JSON.parse(fs.readFileSync(f.backup, "utf8")).payload).toEqual({ recovery: "keep" });
    if (scenario === "damaged table") {
      const table = JSON.parse(fs.readFileSync(f.table, "utf8"));
      table.projects.broken = { revision: -1 };
      fs.writeFileSync(f.table, JSON.stringify(table));
    } else if (scenario === "missing table") {
      fs.unlinkSync(f.table);
    } else {
      if (scenario === "rollback") expect(fs.readFileSync(f.main)).toEqual(original);
      if (scenario === "byte change") {
        expect(f.read()).toEqual(current);
        expect(f.hash()).not.toBe(workspaceFingerprint(original));
      }
      if (scenario === "wrong pending") {
        const table = JSON.parse(fs.readFileSync(f.table, "utf8"));
        table.projects[f.id].pending = { contentHash: f.hash(), revision: 1 };
        fs.writeFileSync(f.table, JSON.stringify(table));
      }
      expect((await inspectWorkspaceSync(f.root, f.id, () => f.baseline() ?? null)).status).toBe("external-change");
    }
    await f.rejected(() => f.rename(intent));
  });

  it("preserves raw unrecognised content and the cursor without localizing embedded media", async () => {
    const f = fixture();
    const raw = f.read();
    raw.future = { track: "preserve" };
    raw.payload.legacy = { poster: "data:image/png;base64,aGVsbG8=", opaque: [1, null] };
    await withWorkspaceManifestStagedTransaction(f.root, tx => {
      tx.replaceJson(tx.manifestPath, raw);
    });
    expect(writeWorkspaceSyncBaseline(f.deps.settingsRoot, f.id, {
      rootPath: f.root, revision: raw.revision, contentHash: f.hash(),
    })).toBe(true);
    const saved = await f.commit(f.command());
    expect(f.read()).toEqual({ ...raw, name: "B", revision: 1, updatedAt: saved.updatedAt, savedAt: saved.savedAt });
    expect(JSON.parse(fs.readFileSync(f.backup, "utf8"))).toEqual(raw);
  });

  it("requires the displayed root and generation; a modern project cannot downgrade to a directory ticket", async () => {
    const f = fixture();
    const intent = f.command();
    await f.rejected(() => f.rename({ ...intent, expectedRootPath: f.root + "-moved" }));
    const binding = f.target.expectedBinding;
    await f.rejected(() => f.rename({
      kind: "rename", expectedName: "A", nextName: "B", expectedRootPath: f.root, operationId: randomUUID(),
      expectedBinding: { ...binding, projectGeneration: binding.projectGeneration + 1 },
    }));
    const instance = nativeDirectoryInstance(f.root);
    if (!instance) throw new Error("Missing directory identity");
    await f.rejected(() => f.rename({
      kind: "rename", expectedName: "A", nextName: "B", expectedRootPath: f.root,
      expectedInstance: instance, operationId: randomUUID(),
    }));
    await f.commit(intent);
  });

  it("pins an old v2 directory even if its replacement has the same path, id and bytes", async () => {
    const f = fixture();
    const old = f.read();
    delete old.immutableProjectUuid;
    delete old.projectGeneration;
    await withWorkspaceManifestStagedTransaction(f.root, tx => {
      tx.replaceJson(workspaceProjectBackupFile(tx.canonicalRootPath), old);
      tx.replaceJson(tx.manifestPath, old);
    });
    expect(writeWorkspaceSyncBaseline(f.deps.settingsRoot, f.id, {
      rootPath: f.root, revision: old.revision, contentHash: f.hash(),
    })).toBe(true);
    const [card] = await listWorkspaceProjects(f.deps);
    const instance = card?.nativeDirectoryInstance;
    if (!instance) throw new Error("Old project summary did not identify its directory");
    expect(instance).toBe(nativeDirectoryInstance(f.root));
    const intent: ProjectRenameCommand = {
      kind: "rename", expectedName: "A", nextName: "B", expectedRootPath: f.root,
      expectedInstance: instance, operationId: randomUUID(),
    };
    const parked = f.root + "-original";
    fs.renameSync(f.root, parked);
    restoreProjectBackup(parked, f.root);
    const duplicate = nativeDirectoryInstance(f.root);
    expect(duplicate).toBeTruthy();
    expect(duplicate).not.toBe(instance);
    expect(f.hash()).toBe(workspaceFingerprint(fs.readFileSync(workspaceProjectFile(parked))));
    await f.rejected(() => f.rename(intent));
    fs.renameSync(f.root, f.root + "-copy");
    fs.renameSync(parked, f.root);
    expect(await f.commit(intent)).toMatchObject({ revision: 1, expectedInstance: instance });
    expect(f.read()).not.toHaveProperty("immutableProjectUuid");
  });
});

// Same fault boundary as workspaceSyncInterrupted. Leave the lock, writer, registry and fsync real.
function failStage(target: string, when: () => boolean) {
  const prefix = path.join(path.dirname(target), "." + path.basename(target) + ".");
  const open = fs.open.bind(fs) as (...args: unknown[]) => void;
  let hits = 0;
  const fault = vi.spyOn(fs, "open").mockImplementation(((...args: unknown[]) => {
    if (!String(args[0]).startsWith(prefix) || !when()) return open(...args);
    hits++;
    const callback = args.at(-1) as (error: Error) => void;
    return process.nextTick(callback, Object.assign(new Error("disk full"), { code: "ENOSPC" }));
  }) as typeof fs.open);
  return () => {
    fault.mockRestore();
    expect(hits).toBeGreaterThan(0);
  };
}

describe("rename publication and local registration are different outcomes", () => {
  it("a full disk preparing the pending entry cannot publish or roll the backup", async () => {
    const f = fixture();
    const restore = failStage(f.table, () => true);
    try {
      await f.rejected(() => f.rename(f.command()), { code: "ENOSPC" });
    } finally {
      restore();
    }
    expect(await f.commit(f.command())).toMatchObject({ revision: 1 });
  });

  it("a full disk staging the main file leaves A confirmed with no receipt", async () => {
    const f = fixture();
    const old = fs.readFileSync(f.main);
    const restore = failStage(f.main, () => true);
    try {
      await expect(f.rename(f.command())).rejects.toMatchObject({ code: "ENOSPC" });
    } finally {
      restore();
    }
    expect(fs.readFileSync(f.main)).toEqual(old);
    expect(f.baseline()).toMatchObject({ revision: 0, contentHash: f.hash() });
    expect(f.baseline()?.pending).toBeUndefined();
    expect(findRecentWorkspace(f.deps.settingsRoot, f.id)?.name).toBe("A");
    await f.commit(f.command());
  });

  it.each(["table", "registry"] as const)("post-publication failure in %s still reports B exactly once", async failed => {
    const f = fixture();
    const old = fs.readFileSync(f.main);
    const recent = fs.readFileSync(f.registry);
    const moves = vi.spyOn(fs.promises, "rename");
    const restore = failStage(f[failed], () => !fs.readFileSync(f.main).equals(old));
    const saved = await f.commit(f.command()).finally(restore);
    expect(saved).toMatchObject({ registrationPending: true, revision: 1, name: "B" });
    expect(moves.mock.calls.filter(([, to]) => to === f.main)).toHaveLength(1);
    const entry = JSON.parse(fs.readFileSync(f.table, "utf8")).projects[f.id];
    if (failed === "table") {
      expect(entry).toMatchObject({ revision: 0, contentHash: workspaceFingerprint(old) });
      expect(entry.pending).toEqual({ revision: 1, contentHash: f.hash() });
    } else {
      expect(entry).toMatchObject({ revision: 1, contentHash: f.hash() });
      expect(entry.pending).toBeUndefined();
    }
    // An unconfirmed publication skips the location refresh. A failed refresh also leaves the old row intact.
    expect(fs.readFileSync(f.registry)).toEqual(recent);
    const row = findRecentWorkspace(f.deps.settingsRoot, f.id);
    if (!row) throw new Error("Missing location after rename");
    expect(row).toMatchObject({ name: "A", rootPath: f.root });
    const pending = f.snapshot();
    expect(await readWorkspaceProjectSummary(row, f.deps.settingsRoot)).toMatchObject({
      id: f.id, rootPath: f.root, name: "B", revision: 1, missing: false,
    });
    expect(f.snapshot()).toEqual(pending);
    // No project-library scan or adoption between the two saves. An exact pending tuple is sufficient.
    const next = await f.commit(f.command("B", "C"));
    expect(next).toMatchObject({ parentRevision: 1, revision: 2 });
    expect(next.registrationPending).toBeUndefined();
    expect(f.baseline()).toMatchObject({ revision: 2, contentHash: f.hash() });
    expect(f.baseline()?.pending).toBeUndefined();
    expect(findRecentWorkspace(f.deps.settingsRoot, f.id)?.name).toBe("C");
  });
});
