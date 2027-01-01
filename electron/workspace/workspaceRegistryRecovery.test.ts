import fs from "node:fs";
import { restoreProjectBackup } from "../../tests/world/replicateProject";
import fsp from "node:fs/promises";
import { spawnSync } from "node:child_process";
import path from "node:path";
import os from "node:os";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createWorkspaceProject, listWorkspaceProjects, readWorkspaceProject } from "./workspaceRepository";
import { bindWorkspaceLocation, recentWorkspacesPath } from "./workspaceRegistry";
import { legacyProjectDirById, listProjects, projectDirById } from "../projects/repository";
import { localAssetUrl } from "../assets/assetPaths";
import { workspaceFolderCopy } from "../shared/contracts/projectLocation";
import { inspectWorkspaceRecovery, prepareWorkspaceRegistration } from "./workspaceRegistryRecovery";
import { inspectProjectsSyncBatch } from "./workspaceSyncIpc";
import { releaseWorkspaceManifestLock, tryAcquireWorkspaceManifestLock } from "./workspaceManifestLock";
import { withWorkspaceManifestStagedTransaction } from "./workspaceManifestTransaction";
import { suppressLegacyProjectRediscovery } from "./legacyProjectMigration";
import { getWorkspaceRepositoryDeps } from "../runtimePaths";
import { workspaceProjectBackupFile, workspaceProjectFile } from "./workspacePaths";

const dirs: string[] = [];
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

function fixture() {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "nomi-recover-locations-"));
  dirs.push(base);
  const deps = { settingsRoot: path.join(base, "settings"), defaultProjectsRoot: path.join(base, "default") };
  const x = path.join(deps.defaultProjectsRoot, "X");
  const y = path.join(base, "elsewhere", "Y");
  const archive = path.join(base, "original.json");
  const file = recentWorkspacesPath(deps.settingsRoot);
  const sync = path.join(deps.settingsRoot, "workspace-sync-baseline.json");
  const asset = (root: string) => path.join(root, "assets", "imported", "frame.png");
  function create(rootPath: string, id: string) {
    const payload = { text: id, image: localAssetUrl(id, "assets/imported/frame.png") };
    const created = createWorkspaceProject({ rootPath, record: { id, name: id, payload } }, deps);
    fs.mkdirSync(path.dirname(asset(rootPath)), { recursive: true });
    fs.writeFileSync(asset(rootPath), "image-" + id);
    return created;
  }
  create(x, "x");
  create(y, "y");
  const files = () => [sync, ...[x, y].flatMap(root => [workspaceProjectFile(root), workspaceProjectBackupFile(root)])]
    .map(file => fs.readFileSync(file));
  return { base, x, y, deps, archive, file, sync, create, files, asset };
}

describe("explicit location recovery", () => {
  it("R185-F reuses each folder entry within one preview and rechecks a later preview", async () => {
    const f = fixture();
    const entries = JSON.parse(fs.readFileSync(f.file, "utf8"));
    fs.writeFileSync(f.file, JSON.stringify([...entries, { id: "broken" }]));
    const state = await inspectWorkspaceRecovery(f.deps);
    if (state.status !== "damaged") throw new Error(state.status);
    const stats = vi.spyOn(fsp, "lstat");
    const preview = await state.preview([]);
    expect(preview.canCommit).toBe(true);
    for (const target of [f.x, f.y, f.deps.defaultProjectsRoot]) {
      expect(stats.mock.calls.filter(([file]) => file === target)).toHaveLength(1);
    }
    fs.renameSync(f.y, f.y + "-moved");
    const next = await state.preview([]);
    expect(next.items).toContainEqual(expect.objectContaining({ id: "y", state: "missing" }));
  });

  it("allows retry, both projects retain their locations when an offline id appears under the default root", async () => {
    const f = fixture();
    vi.stubEnv("NOMI_SETTINGS_DIR", f.deps.settingsRoot);
    vi.stubEnv("NOMI_PROJECTS_DIR", f.deps.defaultProjectsRoot);
    expect(getWorkspaceRepositoryDeps()).toEqual(f.deps);
    fs.renameSync(f.y, path.join(f.deps.defaultProjectsRoot, "other-instance"));
    const original = fs.readFileSync(f.file);
    await listProjects();
    expect(fs.readFileSync(f.file)).toEqual(original);
    expect(legacyProjectDirById("y")).toBeNull();
  });
  it.each(["read", "publish"])("allows retry, both projects are discovered after a failed first %s", async failure => {
    const f = fixture();
    vi.stubEnv("NOMI_SETTINGS_DIR", f.deps.settingsRoot);
    vi.stubEnv("NOMI_PROJECTS_DIR", f.deps.defaultProjectsRoot);
    expect(getWorkspaceRepositoryDeps()).toEqual(f.deps);
    const previous = fs.readFileSync(f.file);
    const before = JSON.parse(previous.toString()).filter((row: { id: string }) => row.id !== "x");
    const table = JSON.stringify(before);
    fs.writeFileSync(f.file, failure === "read" ? "{}" : table);
    const link = fsp.link.bind(fsp);
    const fault = vi.spyOn(fsp, "link").mockImplementation(async (source, target) => {
      if (target === f.file + ".lock") throw Object.assign(new Error("cannot register"), { code: "EIO" });
      return link(source, target);
    });
    try {
      await expect(async () => { await listProjects(); }).rejects.toThrow(failure === "publish" ? "cannot register" : undefined);
      expect(fs.readFileSync(f.file, "utf8")).toBe(failure === "read" ? "{}" : table);
    } finally {
      fault.mockRestore();
    }
    if (failure === "read") fs.writeFileSync(f.file, table);
    expect((await listProjects()).map(project => project.id).sort()).toEqual(["x", "y"]);
  });
  it.each(process.platform === "win32" ? ["local", "mixed"] : ["local"])(
    "requires the original folder and confirmation to recover a missing registration name (%s)", async format => {
    const f = fixture();
    const rows: { id: string; name?: string; rootPath: string }[] = JSON.parse(fs.readFileSync(f.file, "utf8"));
    const external = rows.find(row => row.id === "y");
    if (!external) throw new Error("Missing fixture registration");
    if (format === "mixed") external.rootPath = path.dirname(f.y) + "/" + path.basename(f.y);
    const original = { ...external };
    delete external.name;
    const damaged = Buffer.from(JSON.stringify(rows));
    const before = f.files();
    fs.writeFileSync(f.file, damaged);
    await expect(async () => { await listWorkspaceProjects(f.deps); }).rejects.toThrow();
    const state = await inspectWorkspaceRecovery(f.deps);
    if (state.status !== "damaged") throw new Error(state.status);
    const confirm = { confirmed: true, backupPath: f.archive, isSafe: () => true } as const;
    const stats = vi.spyOn(fsp, "lstat");
    const skipped = await state.preview([]);
    expect(stats.mock.calls.some(([file]) => file === f.y || String(file).startsWith(f.y + path.sep))).toBe(false);
    stats.mockRestore();
    expect(skipped.canCommit).toBe(false);
    expect((await skipped.commit(confirm)).status).toBe("blocked");
    fs.renameSync(f.y, f.y + "-moved");
    expect((await state.preview([f.y + "-moved"])).canCommit).toBe(false);
    fs.renameSync(f.y + "-moved", f.y);
    const selected = await state.preview([f.y]);
    expect(selected.canCommit).toBe(true);
    expect(selected.items).toContainEqual({ id: "y", name: "y", rootPath: f.y, source: "folder", state: "add" });
    expect((await selected.commit({ ...confirm, isSafe: () => false })).status).toBe("blocked");
    expect(fs.readFileSync(f.file)).toEqual(damaged);
    expect(fs.existsSync(f.archive)).toBe(false);
    const plan = await state.preview([f.y]);
    expect((await plan.commit(confirm)).status).toBe("committed");
    expect(fs.readFileSync(f.archive)).toEqual(damaged);
    expect(JSON.parse(fs.readFileSync(f.file, "utf8"))).toContainEqual(original);
    expect((await listWorkspaceProjects(f.deps)).map(row => row.id).sort()).toEqual(["x", "y"]);
    expect(f.files()).toEqual(before);
    expect(fs.readFileSync(f.asset(f.y), "utf8")).toBe("image-y");
    expect(readWorkspaceProject("y", f.deps)?.payload).toMatchObject({ text: "y" });
  });

  it.each(["truncated", "object"])("allows retry, both projects and a new creation after confirmation (%s)", async damage => {
    const f = fixture();
    const original = damage === "truncated" ? fs.readFileSync(f.file).subarray(0, -4) : Buffer.from("{}");
    const before = f.files();
    fs.writeFileSync(f.file, original);
    await expect(async () => { await listWorkspaceProjects(f.deps); }).rejects.toThrow();
    expect(fs.readFileSync(f.file)).toEqual(original);
    const state = await inspectWorkspaceRecovery(f.deps);
    if (state.status !== "damaged") throw new Error(state.status);
    const review = await state.preview([f.y]);
    expect(review.canCommit).toBe(true);
    expect(fs.existsSync(f.archive)).toBe(false);
    expect(fs.readFileSync(f.file)).toEqual(original);
    expect((await review.commit({ backupPath: f.archive, confirmed: true, isSafe: () => true })).status).toBe("committed");
    expect((await listWorkspaceProjects(f.deps)).map(e => e.id).sort()).toEqual(["x", "y"]);
    expect(fs.readFileSync(f.archive)).toEqual(original);
    expect(f.files()).toEqual(before);
    expect(fs.readFileSync(f.asset(f.x), "utf8")).toBe("image-x");
    expect(fs.readFileSync(f.asset(f.y), "utf8")).toBe("image-y");
    expect(readWorkspaceProject("y", f.deps)?.payload).toMatchObject({ text: "y" });
    f.create(path.join(f.deps.defaultProjectsRoot, "Z"), "z");
    expect((await listWorkspaceProjects(f.deps)).map(e => e.id).sort()).toEqual(["x", "y", "z"]);
  });
  it("honors revoked consent while recovery is waiting on local storage", async () => {
    const f = fixture();
    fs.writeFileSync(f.file, "{}");
    const check = await inspectWorkspaceRecovery(f.deps);
    if (check.status !== "damaged") throw new Error(check.status);
    const plan = await check.preview([f.y]);
    let allowed = true;
    const confirm = { confirmed: true, backupPath: f.archive, isSafe: () => allowed } as const;
    const pending = plan.commit(confirm);
    allowed = false;
    expect((await pending).status).toBe("changed");
    expect(fs.readFileSync(f.file, "utf8")).toBe("{}");
    expect(fs.existsSync(f.archive)).toBe(false);
    allowed = true;
    expect((await plan.commit(confirm)).status).toBe("blocked");
    const renewed = await check.preview([f.y]);
    expect(await renewed.commit(confirm)).toEqual({ status: "committed", ids: ["y", "x"] });
    expect(fs.readFileSync(f.archive, "utf8")).toBe("{}");
  });

  it("keeps a synchronous writer out while preserving the damaged registry, then rechecks its backup", async () => {
    const f = fixture();
    fs.writeFileSync(f.file, "{}");
    const check = await inspectWorkspaceRecovery(f.deps);
    if (check.status !== "damaged") throw new Error(check.status);
    const plan = await check.preview([f.y]);
    const open = fsp.open.bind(fsp);
    let competitor: unknown;
    const intercepted = vi.spyOn(fsp, "open").mockImplementation(async (...args) => {
      const handle = await open(...args);
      if (args[0] === f.archive) {
        try { bindWorkspaceLocation(f.deps.settingsRoot, { id: "z", name: "Z", rootPath: f.base }); }
        catch (error) { competitor = error; }
        fs.writeFileSync(workspaceProjectBackupFile(f.y), "{}");
      }
      return handle;
    });
    const result = await plan.commit({ confirmed: true, backupPath: f.archive, isSafe: () => true });
    intercepted.mockRestore();
    expect(competitor).toMatchObject({ code: "workspace_registry_busy" });
    expect(result.status).toBe("changed");
    expect(fs.readFileSync(f.file, "utf8")).toBe("{}");
    expect(fs.readFileSync(f.archive, "utf8")).toBe("{}");
    expect(fs.existsSync(f.file + ".lock")).toBe(false);
    expect((await check.preview([f.y])).canCommit).toBe(false);
  });

  it("requires a complete valid backup even when its identity fields still match", async () => {
    const f = fixture();
    fs.writeFileSync(f.file, "{}");
    const check = await inspectWorkspaceRecovery(f.deps);
    if (check.status !== "damaged") throw new Error(check.status);
    const backup = workspaceProjectBackupFile(f.y);
    const damaged = JSON.parse(fs.readFileSync(backup, "utf8"));
    damaged.name = { invalid: true };
    fs.writeFileSync(backup, JSON.stringify(damaged));
    const before = f.files();
    const plan = await check.preview([f.y]);
    expect(plan.canCommit).toBe(false);
    expect(plan.items).toContainEqual(expect.objectContaining({ rootPath: f.y, state: "blocked" }));
    expect(f.files()).toEqual(before);
    expect(fs.readFileSync(f.file, "utf8")).toBe("{}");
  });

  it("requires fresh consent, an unused archive and an unchanged preview", async () => {
    const f = fixture();
    fs.mkdirSync(path.join(f.base, ".nomi", "capability-core"), { recursive: true });
    fs.writeFileSync(f.file, "{}");
    const snapshot = await inspectWorkspaceRecovery(f.deps);
    if (snapshot.status !== "damaged") throw new Error(snapshot.status);
    const review = () => snapshot.preview([f.y]);
    const options = { backupPath: f.archive, confirmed: true, isSafe: () => true } as const;
    expect((await (await review()).commit({ ...options, isSafe: () => false })).status).toBe("blocked");
    expect(fs.existsSync(f.archive)).toBe(false);
    expect((await (await review()).commit({ ...options, backupPath: path.join(f.x, "copy.json") })).status).toBe("backup-failed");
    const open = fsp.open.bind(fsp);
    const failed = vi.spyOn(fsp, "open").mockImplementation(async (...args) => {
      const handle = await open(...args);
      if (args[0] === f.archive + ".full") {
        vi.spyOn(handle, "sync").mockRejectedValueOnce(Object.assign(new Error("disk full"), { code: "ENOSPC" }));
      }
      return handle;
    });
    expect((await (await review()).commit({ ...options, backupPath: f.archive + ".full" })).status).toBe("backup-failed");
    failed.mockRestore();
    expect(fs.readFileSync(f.file, "utf8")).toBe("{}");
    fs.writeFileSync(f.archive, "earlier");
    expect((await (await review()).commit(options)).status).toBe("backup-failed");
    expect(fs.readFileSync(f.archive, "utf8")).toBe("earlier");
    const stale = await review();
    fs.writeFileSync(f.file, "[]");
    expect((await stale.commit({ ...options, backupPath: f.archive + ".new" })).status).toBe("changed");
    expect(fs.readFileSync(f.file, "utf8")).toBe("[]");
    expect(fs.existsSync(f.archive + ".new")).toBe(false);
  });

  it("leaves unknown versions, opaque rows and unreadable registries alone", async () => {
    const f = fixture();
    const [row] = JSON.parse(fs.readFileSync(f.file, "utf8"));
    for (const raw of [{ schemaVersion: 2 }, [{ ...row, extra: 1 }], [{ ...row, source: "cloud" }], [row, row]]) {
      fs.writeFileSync(f.file, JSON.stringify(raw));
      expect((await inspectWorkspaceRecovery(f.deps)).status).toBe("unknown");
      expect(fs.readFileSync(f.file, "utf8")).toBe(JSON.stringify(raw));
    }
    fs.writeFileSync(f.file, '{"version":4,');
    expect((await inspectWorkspaceRecovery(f.deps)).status).toBe("unknown");
    fs.mkdirSync(f.file + ".lock");
    expect((await inspectWorkspaceRecovery(f.deps)).status).toBe("unavailable");
    fs.rmdirSync(f.file + ".lock");
    vi.spyOn(fsp, "readFile").mockRejectedValueOnce(Object.assign(new Error("read error"), { code: "EIO" }));
    expect((await inspectWorkspaceRecovery(f.deps)).status).toBe("unavailable");
    expect(fs.readFileSync(f.file, "utf8")).toBe('{"version":4,');
  });

  it("does not name an unverified original for an external folder without local identity", async () => {
    const f = fixture();
    const copy = path.join(f.base, "copy");
    restoreProjectBackup(f.y, copy);
    const before = [f.file, workspaceProjectFile(copy), workspaceProjectBackupFile(copy)].map(file => fs.readFileSync(file));
    const originals = f.files();
    const choice = await prepareWorkspaceRegistration(f.deps, copy);
    if (choice.status !== "blocked") throw new Error(choice.status);
    expect(choice).not.toHaveProperty("copyError");
    expect([f.file, workspaceProjectFile(copy), workspaceProjectBackupFile(copy)].map(file => fs.readFileSync(file))).toEqual(before);
    expect(f.files()).toEqual(originals);
  });

  it("names the original only after confirming its moved folder and preserves both copies", async () => {
    const f = fixture();
    const moved = path.join(path.dirname(f.y), "Y-renamed");
    fs.renameSync(f.y, moved);
    const registration = await prepareWorkspaceRegistration(f.deps, moved);
    if (registration.status !== "candidate") throw new Error(registration.status);
    expect(registration.item.previousRoot).toBe(f.y);
    const result = await registration.commit({ confirmed: true, isSafe: () => true });
    if (result.status !== "committed") throw new Error(result.status);
    expect([...result.ids].sort()).toEqual(["x", "y"]);

    const copy = path.join(f.base, "copy");
    restoreProjectBackup(moved, copy);
    const paths = [f.file, f.sync, ...[f.x, moved, copy].flatMap(root => [
      workspaceProjectFile(root), workspaceProjectBackupFile(root),
    ])];
    const files = () => paths.map(file => fs.readFileSync(file));
    const before = files();
    const choice = await prepareWorkspaceRegistration(f.deps, copy);
    if (choice.status !== "blocked") throw new Error(choice.status);
    expect(workspaceFolderCopy(choice.copyError)).toEqual({ projectName: "y", originalRootPath: moved });
    expect(files()).toEqual(before);
    expect(fs.existsSync(f.y)).toBe(false);
  });

  it("retains a healthy offline record but never replaces it with a same-id copy", async () => {
    const f = fixture();
    const entries = JSON.parse(fs.readFileSync(f.file, "utf8"));
    const bytes = JSON.stringify([...entries, { id: "broken" }]);
    fs.writeFileSync(f.file, bytes);
    const moved = path.join(f.base, "moved");
    fs.renameSync(f.y, moved);
    const snapshot = await inspectWorkspaceRecovery(f.deps);
    if (snapshot.status !== "damaged") throw new Error(snapshot.status);
    expect((await snapshot.preview([moved])).canCommit).toBe(false);
    expect((await snapshot.preview([f.y])).canCommit).toBe(false);
    expect((await (await snapshot.preview([])).commit({ confirmed: true, isSafe: () => true, backupPath: f.y })).status).toBe("backup-failed");
    expect(fs.existsSync(f.y)).toBe(false);
    const valid = await snapshot.preview([]);
    expect(valid.items).toContainEqual(expect.objectContaining({ id: "y", state: "missing" }));
    expect((await valid.commit({ confirmed: true, isSafe: () => true, backupPath: f.archive })).status).toBe("committed");
    expect(fs.readFileSync(f.archive, "utf8")).toBe(bytes);
    expect(JSON.parse(fs.readFileSync(f.file, "utf8"))).toContainEqual(entries.find((item: {id: string}) => item.id === "y"));
    const after = fs.readFileSync(f.file);
    const candidate = await prepareWorkspaceRegistration(f.deps, moved);
    if (candidate.status !== "candidate") throw new Error(candidate.status);
    expect(candidate.item.previousRoot).toBe(f.y);
    expect(fs.readFileSync(f.file)).toEqual(after);
    // A moved original may be proposed for explicit confirmation. Bringing a copy
    // back to the registered address invalidates that proposal without publishing.
    restoreProjectBackup(moved, f.y);
    expect((await candidate.commit({ confirmed: true, isSafe: () => true })).status).toBe("changed");
    const blocked = await prepareWorkspaceRegistration(f.deps, moved);
    expect(blocked.status).toBe("blocked");
    expect(blocked).not.toHaveProperty("copyError");
    expect(fs.readFileSync(f.file)).toEqual(after);
  });

  it("detects an exchanged instance and a competing default folder before publication", async () => {
    const f = fixture();
    fs.writeFileSync(f.file, "{}");
    const snapshot = await inspectWorkspaceRecovery(f.deps);
    if (snapshot.status !== "damaged") throw new Error(snapshot.status);
    const plan = await snapshot.preview([f.y]);
    const moved = path.join(f.base, "old-y");
    fs.renameSync(f.y, moved);
    createWorkspaceProject({ rootPath: f.y, record: { id: "y", name: "other" } },
      { ...f.deps, settingsRoot: path.join(f.base, "different-owner") });
    expect((await plan.commit({ confirmed: true, isSafe: () => true, backupPath: f.archive })).status).toBe("changed");
    fs.renameSync(moved, path.join(f.deps.defaultProjectsRoot, "copy"));
    expect((await snapshot.preview([f.y])).canCommit).toBe(false);
    expect(fs.readFileSync(f.file, "utf8")).toBe("{}");
    expect(fs.existsSync(f.archive)).toBe(false);
  });

  it("only adds the selected folder after recovery without confirming or initializing its contents", async () => {
    const f = fixture();
    const before = f.files();
    fs.writeFileSync(f.file, Buffer.alloc(64));
    const snapshot = await inspectWorkspaceRecovery(f.deps);
    if (snapshot.status !== "damaged") throw new Error(snapshot.status);
    const confirm = { confirmed: true, isSafe: () => true } as const;
    const first = await snapshot.preview([]);
    expect(await first.commit({ ...confirm, backupPath: f.archive })).toEqual({ status: "committed", ids: ["x"] });
    const registration = await prepareWorkspaceRegistration(f.deps, f.y);
    if (registration.status !== "candidate") throw new Error(registration.status);
    expect((await registration.commit(confirm)).status).toBe("committed");
    expect((await registration.commit(confirm)).status).toBe("blocked");
    expect((await prepareWorkspaceRegistration(f.deps, f.y)).status).toBe("existing");
    expect((await inspectWorkspaceRecovery(f.deps)).status).toBe("healthy");
    expect(f.files()).toEqual(before);
    expect(fs.readFileSync(f.archive)).toEqual(Buffer.alloc(64));
  });


  it("requires a separate confirmation to publish an empty list", async () => {
    const f = fixture();
    fs.renameSync(f.x, path.join(f.base, "outside"));
    fs.writeFileSync(f.file, "");
    const check = await inspectWorkspaceRecovery(f.deps);
    if (check.status !== "damaged") throw new Error(check.status);
    const confirm = { confirmed: true, backupPath: f.archive, isSafe: () => true } as const;
    expect((await (await check.preview([])).commit(confirm)).status).toBe("blocked");
    expect(fs.existsSync(f.archive)).toBe(false);
    expect(await (await check.preview([])).commit({ ...confirm, startEmpty: true })).toEqual({ status: "committed", ids: [] });
    expect(fs.readFileSync(f.archive)).toHaveLength(0);
    expect(JSON.parse(fs.readFileSync(f.file, "utf8"))).toEqual([]);
  });

  it("rechecks ownership after a copy was written and leaves earlier bytes intact", async () => {
    const f = fixture();
    fs.writeFileSync(f.file, "{}");
    const check = await inspectWorkspaceRecovery(f.deps);
    if (check.status !== "damaged") throw new Error(check.status);
    const plan = await check.preview([f.y]);
    const result = await plan.commit({ confirmed: true, backupPath: f.archive, isSafe: () => !fs.existsSync(f.archive) });
    expect(result.status).toBe("changed");
    expect(fs.readFileSync(f.archive, "utf8")).toBe("{}");
    expect(fs.readFileSync(f.file, "utf8")).toBe("{}");
  });

  it("distinguishes a failed verification after replacing the registry from an uncommitted repair", async () => {
    const f = fixture();
    fs.writeFileSync(f.file, "{}");
    const check = await inspectWorkspaceRecovery(f.deps);
    if (check.status !== "damaged") throw new Error(check.status);
    const plan = await check.preview([f.y]);
    const read = fsp.readFile.bind(fsp);
    const probe = vi.spyOn(fsp, "readFile").mockImplementation((async (file: string, encoding?: BufferEncoding) => {
      if (file === f.file && fs.existsSync(f.archive) && !fs.existsSync(f.file + ".lock")) {
        throw Object.assign(new Error("verify failed"), { code: "EIO" });
      }
      return read(file, encoding);
    }) as typeof fsp.readFile);
    const confirm = { backupPath: f.archive, confirmed: true, isSafe: () => true } as const;
    expect((await plan.commit(confirm)).status).toBe("unverified");
    probe.mockRestore();
    expect((await plan.commit(confirm)).status).toBe("blocked");
    expect((await inspectWorkspaceRecovery(f.deps)).status).toBe("healthy");
    expect(JSON.parse(fs.readFileSync(f.file, "utf8"))).toHaveLength(2);
    expect(fs.readFileSync(f.archive, "utf8")).toBe("{}");
  });


  it("preserves external changes, missing media and removed items through the real discovery path", async () => {
    const f = fixture();
    vi.stubEnv("NOMI_SETTINGS_DIR", f.deps.settingsRoot);
    vi.stubEnv("NOMI_PROJECTS_DIR", f.deps.defaultProjectsRoot);
    expect(getWorkspaceRepositoryDeps()).toEqual(f.deps);
    const removed = path.join(f.deps.defaultProjectsRoot, "removed");
    f.create(removed, "removed");
    await suppressLegacyProjectRediscovery(removed);
    const current = JSON.parse(fs.readFileSync(workspaceProjectFile(f.y), "utf8"));
    await withWorkspaceManifestStagedTransaction(f.y, tx => {
      tx.replaceJson(tx.manifestPath, { ...current, name: "external" });
    });
    fs.renameSync(f.asset(f.x), path.join(f.base, "detached"));
    const before = f.files();
    fs.writeFileSync(f.file, "{}");
    const check = await inspectWorkspaceRecovery(f.deps);
    if (check.status !== "damaged") throw new Error(check.status);
    expect((await check.preview([removed])).canCommit).toBe(false);
    const review = await check.preview([f.y]);
    expect(review.items.map(row => row.id).sort()).toEqual(["x", "y"]);
    expect((await review.commit({ backupPath: f.archive, confirmed: true, isSafe: () => true })).status).toBe("committed");
    expect((await listProjects()).map(project => project.id).sort()).toEqual(["x", "y"]);
    const statuses = await inspectProjectsSyncBatch(f.deps.settingsRoot, ["x", "y"], { rootPathOf: projectDirById });
    expect(statuses.x).toMatchObject({ status: "missing-assets", missingAssetCount: 1 });
    expect(statuses.y).toMatchObject({ status: "external-change" });
    expect(f.files()).toEqual(before);
  });

  it("does not publish when a different owner has replaced the location lock", async () => {
    const f = fixture();
    fs.writeFileSync(f.file, "{}");
    const check = await inspectWorkspaceRecovery(f.deps);
    if (check.status !== "damaged") throw new Error(check.status);
    const plan = await check.preview([f.y]);
    const lock = f.file + ".lock";
    const result = await plan.commit({
      confirmed: true, backupPath: f.archive,
      isSafe() {
        if (fs.existsSync(f.archive)) {
          fs.renameSync(lock, lock + ".first");
          fs.mkdirSync(lock);
        }
        return true;
      },
    });
    expect(result.status).not.toBe("committed");
    expect(fs.existsSync(lock)).toBe(true);
    expect(fs.readFileSync(f.file, "utf8")).toBe("{}");
    expect(fs.readFileSync(f.archive, "utf8")).toBe("{}");
    expect((await inspectWorkspaceRecovery(f.deps)).status).toBe("unavailable");
  });

  it("refuses a busy manifest or an inconsistent backup without normalizing either", async () => {
    const f = fixture();
    fs.writeFileSync(f.file, "{}");
    const check = await inspectWorkspaceRecovery(f.deps);
    if (check.status !== "damaged") throw new Error(check.status);
    const other = JSON.parse(fs.readFileSync(workspaceProjectFile(f.y), "utf8"));
    const lease = tryAcquireWorkspaceManifestLock(f.x);
    try {
      expect((await check.preview([])).canCommit).toBe(false);
    } finally {
      releaseWorkspaceManifestLock(lease);
    }
    await withWorkspaceManifestStagedTransaction(f.x, tx => tx.replaceJson(tx.manifestPath, other));
    const before = f.files();
    expect((await check.preview([])).canCommit).toBe(false);
    expect(f.files()).toEqual(before);
    expect(fs.existsSync(f.archive)).toBe(false);
  });

  it("uses the repaired old array from a fresh process and can create again", async () => {
    const f = fixture();
    fs.writeFileSync(f.file, "{}");
    const check = await inspectWorkspaceRecovery(f.deps);
    if (check.status !== "damaged") throw new Error(check.status);
    expect((await (await check.preview([f.y])).commit({ backupPath: f.archive, confirmed: true, isSafe: () => true })).status).toBe("committed");
    f.create(path.join(f.deps.defaultProjectsRoot, "Z"), "z");
    const worker = path.join(f.base, "cold.ts");
    const repository = JSON.stringify(path.resolve(__dirname, "workspaceRepository.ts"));
    fs.writeFileSync(worker, [
      "import { listWorkspaceProjects, createWorkspaceProject } from " + repository + ";",
      "const deps = " + JSON.stringify(f.deps) + ";",
      "listWorkspaceProjects(deps).then(rows => {",
      "  const w = createWorkspaceProject({ rootPath: " + JSON.stringify(path.join(f.deps.defaultProjectsRoot, "W")) + ", record: { id: 'w', name: 'W' } }, deps);",
      "  console.log(JSON.stringify([rows.map(row => row.id).sort(), w.id]));",
      "});",
    ].join("\n"));
    const result = spawnSync(process.execPath, [path.resolve(__dirname, "../../node_modules/tsx/dist/cli.mjs"), worker], {
      env: { ...process.env, HOME: f.base, USERPROFILE: f.base, APPDATA: f.base, LOCALAPPDATA: f.base, TMP: f.base, TEMP: f.base,
        NOMI_SETTINGS_DIR: f.deps.settingsRoot, NOMI_PROJECTS_DIR: f.deps.defaultProjectsRoot, TSX_DISABLE_CACHE: "1" },
      encoding: "utf8", timeout: 60000,
    });
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toContain(JSON.stringify([["x", "y", "z"], "w"]));
    expect(JSON.parse(fs.readFileSync(f.file, "utf8"))).toHaveLength(4);
    expect(fs.readFileSync(f.archive, "utf8")).toBe("{}");
  });
});
