import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { inspectProjectsSyncBatch } from "./workspaceSyncIpc";
import { withWorkspaceManifestStagedTransaction } from "./workspaceManifestTransaction";
import { createWorkspaceProjectAsync, listWorkspaceProjects, readWorkspaceProjectAsync, saveWorkspaceProject } from "./workspaceRepository";
import { prepareWorkspaceRegistration } from "./workspaceRegistryRecovery";
import { findRecentWorkspace, recentWorkspacesPath, removeWorkspaceReference } from "./workspaceRegistry";
import { restoreProjectBackup } from "../../tests/world/replicateProject";
import { workspaceProjectFile } from "./workspacePaths";
import { suppressLegacyProjectRediscovery } from "./legacyProjectMigration";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

async function fixture(external = false) {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "nomi-reselect-")));
  dirs.push(base);
  const settingsRoot = path.join(base, "settings");
  const defaultProjectsRoot = path.join(base, "native");
  const deps = { settingsRoot, defaultProjectsRoot };
  const root = path.join(external ? path.join(base, "client") : defaultProjectsRoot, "春天");
  const next = path.join(base, "new", "春天-终版");
  fs.mkdirSync(path.dirname(next));
  const origin = external ? { source: "folder" as const } : { source: "native" as const, nativeRootPath: defaultProjectsRoot };
  const { id, revision } = await createWorkspaceProjectAsync({ rootPath: root, origin, record: { name: "春天", payload: { cut: 1 } } }, deps);
  const baseline = path.join(settingsRoot, "workspace-sync-baseline.json");
  const files = () => [recentWorkspacesPath(settingsRoot), baseline].map(file => fs.readFileSync(file));
  const select = (folder: string) => prepareWorkspaceRegistration(deps, folder);
  return { id, revision, deps, root, next, files, select, baseline };
}

const confirm = { confirmed: true as const, isSafe: () => true };
describe("reselect a project through the desktop registration gate", () => {
  it.each([true, false])("only changes the location after consent, and can be selected after unbinding (external=%s)", async external => {
    const f = await fixture(external);
    const manifest = fs.readFileSync(workspaceProjectFile(f.root));
    const before = f.files();
    fs.renameSync(f.root, f.next);
    const first = await f.select(f.next);
    expect(first.status).toBe("candidate");
    if (first.status !== "candidate") return;
    expect((await first.commit({ ...confirm, isSafe: () => false })).status).toBe("blocked");
    expect(f.files()).toEqual(before);
    const choice = await f.select(f.next);
    if (choice.status !== "candidate") throw new Error(choice.status);
    expect(await choice.commit(confirm)).toMatchObject({ status: "committed" });
    expect(findRecentWorkspace(f.deps.settingsRoot, f.id)).toMatchObject({ rootPath: f.next, source: "folder" });
    expect(fs.readFileSync(workspaceProjectFile(f.next))).toEqual(manifest);
    await removeWorkspaceReference(f.deps.settingsRoot, f.id);
    const again = await f.select(f.next);
    if (again.status !== "candidate") throw new Error(again.status);
    expect(await again.commit(confirm)).toMatchObject({ status: "committed" });
    await expect(readWorkspaceProjectAsync(f.id, f.deps)).resolves.toMatchObject({ id: f.id, payload: { cut: 1 } });
  });

  it("same bytes after a restore allow a snapshot, never old authorization to write or delete", async () => {
    const f = await fixture();
    const before = f.files();
    fs.renameSync(f.root, f.next);
    restoreProjectBackup(f.next, f.root);
    expect(await listWorkspaceProjects(f.deps)).toContainEqual(expect.objectContaining({ id: f.id, missing: false }));
    await expect(readWorkspaceProjectAsync(f.id, f.deps)).resolves.toMatchObject({ id: f.id });
    await expect(saveWorkspaceProject(f.id, { kind: "content", baseRevision: f.revision, payload: { cut: 0 } }, f.deps)).rejects.toThrow();
    expect(f.files()).toEqual(before);
    const choice = await f.select(f.root);
    if (choice.status !== "candidate") throw new Error(choice.status);
    expect(await choice.commit(confirm)).toMatchObject({ status: "committed" });
    await saveWorkspaceProject(f.id, { kind: "content", baseRevision: f.revision, payload: { cut: 2 } }, f.deps);
    expect(JSON.parse(fs.readFileSync(workspaceProjectFile(f.next), "utf8")).payload).toMatchObject({ cut: 1 });
    await removeWorkspaceReference(f.deps.settingsRoot, f.id);
    suppressLegacyProjectRediscovery(f.root);
    const reopened = await f.select(f.root);
    if (reopened.status !== "candidate") throw new Error(reopened.status);
    expect(await reopened.commit(confirm)).toMatchObject({ status: "committed" });
    await expect(readWorkspaceProjectAsync(f.id, f.deps)).resolves.toMatchObject({ payload: { cut: 2 } });
  });

  it("blocks offline originals, existing copies and an original reappearing during confirmation", async () => {
    const f = await fixture(true);
    restoreProjectBackup(f.root, f.next);
    const before = f.files();
    expect((await f.select(f.next)).status).toBe("blocked");
    fs.renameSync(path.dirname(f.root), path.dirname(f.root) + "-offline");
    expect((await f.select(f.next)).status).toBe("blocked");
    fs.mkdirSync(path.dirname(f.root));
    const choice = await f.select(f.next);
    if (choice.status !== "candidate") throw new Error(choice.status);
    fs.mkdirSync(f.root);
    expect((await choice.commit(confirm)).status).toBe("changed");
    expect(f.files()).toEqual(before);
  });


  it.each([false, true])("a half-published move cannot adopt unconfirmed content (edited=%s)", async edited => {
    const f = await fixture(true);
    fs.renameSync(f.root, f.next);
    const baseline = fs.readFileSync(f.baseline);
    const move = await f.select(f.next);
    if (move.status !== "candidate") throw new Error(move.status);
    const rename = fs.renameSync;
    const failing = vi.spyOn(fs, "renameSync").mockImplementation((from, to) => {
      if (to === f.baseline) throw Object.assign(new Error("Volume full"), { code: "ENOSPC" });
      return rename(from, to);
    });
    try {
      expect((await move.commit(confirm)).status).toBe("unverified");
    } finally {
      failing.mockRestore();
    }
    expect(findRecentWorkspace(f.deps.settingsRoot, f.id)?.rootPath).toBe(f.next);
    if (edited) {
      const current = JSON.parse(fs.readFileSync(workspaceProjectFile(f.next), "utf8"));
      await withWorkspaceManifestStagedTransaction(f.next, tx => {
        tx.replaceJson(tx.manifestPath, { ...current, name: "尚未确认的外部修订" });
      });
    }
    const result = await inspectProjectsSyncBatch(f.deps.settingsRoot, [f.id], { rootPathOf: () => f.next });
    expect(result[f.id]).toBeNull();
    expect(fs.readFileSync(f.baseline)).toEqual(baseline);
    const retry = await f.select(f.next);
    if (edited) {
      expect(retry.status).toBe("blocked");
      return;
    }
    if (retry.status !== "candidate") throw new Error(retry.status);
    expect((await retry.commit(confirm)).status).toBe("committed");
    await expect(readWorkspaceProjectAsync(f.id, f.deps)).resolves.toMatchObject({ payload: { cut: 1 } });
  });

  it("never adopts a replacement merely because both manifests give it the original id", async () => {
    const f = await fixture();
    fs.renameSync(f.root, f.root + "-original");
    const before = f.files();
    const replacement = await createWorkspaceProjectAsync({
      rootPath: f.next, record: { id: f.id, name: "别人的同号项目" }, origin: { source: "folder" },
    }, { ...f.deps, settingsRoot: f.deps.settingsRoot + "-elsewhere" });
    expect(replacement.id).toBe(f.id);
    expect((await f.select(f.next)).status).toBe("blocked");
    expect(f.files()).toEqual(before);
  });

  it("a residual location lock does not authorize a change or shut out a verified existing folder", async () => {
    const f = await fixture();
    const before = f.files();
    const lock = recentWorkspacesPath(f.deps.settingsRoot) + ".lock";
    fs.mkdirSync(lock);
    expect((await f.select(f.root)).status).toBe("existing");
    fs.renameSync(f.root, f.next);
    expect((await f.select(f.next)).status).toBe("unavailable");
    expect(fs.statSync(lock).isDirectory()).toBe(true);
    expect(f.files()).toEqual(before);
  });
});
