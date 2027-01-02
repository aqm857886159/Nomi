import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WORKSPACE_BACKUP_ROTATE_INTERVAL_MS, WORKSPACE_BACKUP_ROTATE_REVISIONS } from "./workspaceProjectWrite";
import {
  createWorkspaceProject,
  deleteWorkspaceProject,
  diagnoseWorkspaceProject,
  listWorkspaceProjects,
  readWorkspaceProject,
  readWorkspaceProjectAsync,
  recoverWorkspaceProject,
  resolveWorkspaceProjectDir,
  saveWorkspaceProject,
  updateWorkspaceProject,
  type WorkspaceRepositoryDeps,
} from "./workspaceRepository";
import { renameCommand } from "../testSupport/workspaceRename.testkit";
import { workspaceProjectBackupFile, workspaceProjectFile, workspaceProjectQuarantineFile } from "./workspacePaths";
import { bindWorkspaceLocation, bindWorkspaceLocations, findRecentWorkspace, recentWorkspacesPath, removeWorkspaceReference } from "./workspaceRegistry";
import { WorkspaceProjectIdentityUnavailableError } from "./workspaceTypes";
import { recoverWorkspaceManifest } from "./workspaceManifest";
import { ensureWorkspaceProjectIdentity } from "./workspaceProjectIdentity";
import { nativeDirectoryInstance } from "./workspaceSyncBaseline";
import {
  releaseWorkspaceManifestLock,
  tryAcquireWorkspaceManifestLock,
} from "./workspaceManifestLock";

const tempRoots: string[] = [];

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-05-31T12:00:00Z"));
});

afterEach(() => {
  vi.useRealTimers();
  for (const root of tempRoots.splice(0)) {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

function makeTempDir(name = "nomi-workspace-repository-test-"): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), name));
  tempRoots.push(dir);
  return dir;
}

function deps(): WorkspaceRepositoryDeps {
  return {
    settingsRoot: makeTempDir("nomi-workspace-repository-settings-"),
    defaultProjectsRoot: makeTempDir("nomi-workspace-repository-default-projects-"),
  };
}

describe("workspace repository", () => {
  it("rechecks the actual project before trash when an identical directory replaces it during receipt lookup", async () => {
    const config = deps();
    const rootPath = path.join(config.defaultProjectsRoot, "selected");
    const origin = { source: "native" as const, nativeRootPath: config.defaultProjectsRoot };
    const { id } = createWorkspaceProject({ rootPath, record: { name: "Selected" }, origin }, config);
    const original = path.join(makeTempDir(), "original");
    const transfer = vi.fn(async () => undefined);
    const removing = deleteWorkspaceProject(id, config, transfer);
    // nativeTrashReceipt is awaited before any system trash operation, even for the current default.
    fs.renameSync(rootPath, original);
    fs.cpSync(original, rootPath, { recursive: true });
    await expect(removing).rejects.toThrow(/ProjectDeleteStateChangedError:/);
    expect(transfer).not.toHaveBeenCalled();
    expect(fs.readFileSync(workspaceProjectFile(rootPath))).toEqual(fs.readFileSync(workspaceProjectFile(original)));
    expect(findRecentWorkspace(config.settingsRoot, id)?.rootPath).toBe(rootPath);
    expect(() => readWorkspaceProject(id, config)).toThrow("Workspace folder changed");
    fs.renameSync(rootPath, path.join(makeTempDir(), "copy"));
    fs.renameSync(original, rootPath);
    expect(readWorkspaceProject(id, config)?.id).toBe(id);
  });

  it.each(["directory", "draft", "registration"])("rechecks a registered legacy draft before trash when its %s changes", async (change) => {
    const config = deps();
    const rootPath = path.join(config.defaultProjectsRoot, "original");
    const parked = path.join(config.defaultProjectsRoot, "other");
    const id = "legacy-trash";
    const origin = { source: "native" as const, nativeRootPath: config.defaultProjectsRoot };
    const draft = JSON.stringify({ id, name: "Old", version: 1, revision: 2, payload: { cut: 1 } });
    fs.mkdirSync(rootPath);
    fs.writeFileSync(path.join(rootPath, "project.json"), draft);
    bindWorkspaceLocation(config.settingsRoot, { id, name: "Old", rootPath, origin });
    const move = vi.fn(async () => undefined);
    const removing = deleteWorkspaceProject(id, config, move);
    // 真回收之前有一个异步的收据查询，另一写者可以在此时更换源稿或登记。
    if (change === "draft") {
      fs.writeFileSync(path.join(rootPath, "project.json"), draft.replace('"revision":2', '"revision":3'));
    } else if (change === "directory") {
      fs.renameSync(rootPath, parked);
      fs.cpSync(parked, rootPath, { recursive: true });
    } else {
      fs.cpSync(rootPath, parked, { recursive: true });
      const registry = recentWorkspacesPath(config.settingsRoot);
      const [entry] = JSON.parse(fs.readFileSync(registry, "utf8"));
      fs.writeFileSync(registry, JSON.stringify([{ ...entry, rootPath: parked }]));
    }
    await expect(removing).rejects.toThrow(/ProjectDeleteStateChangedError:/);
    expect(move).not.toHaveBeenCalled();
    expect(fs.readdirSync(rootPath)).toEqual(["project.json"]);
    expect(findRecentWorkspace(config.settingsRoot, id)?.rootPath).toBe(change === "registration" ? parked : rootPath);
  });

  it("keeps projects under a previous default root native after the default location changes", async () => {
    const settingsRoot = makeTempDir("nomi-workspace-repository-settings-");
    const oldDefaultRoot = makeTempDir("nomi-workspace-old-default-");
    const newDefaultRoot = makeTempDir("nomi-workspace-new-default-");
    const oldProjectRoot = path.join(oldDefaultRoot, "old-project");
    const originalDeps: WorkspaceRepositoryDeps = {
      settingsRoot,
      defaultProjectsRoot: oldDefaultRoot,
    };
    const changedDeps: WorkspaceRepositoryDeps = {
      settingsRoot,
      defaultProjectsRoot: newDefaultRoot,
    };
    const created = createWorkspaceProject(
      {
        rootPath: oldProjectRoot,
        record: { name: "Old native project" },
        origin: { source: "native", nativeRootPath: oldDefaultRoot },
      },
      originalDeps,
    );

    expect((await listWorkspaceProjects(changedDeps))[0]).toMatchObject({ id: created.id, source: "native" });
    const trashed: string[] = [];
    // 回收站由调用方注入（主进程传 shell.trashItem 那一份）；这里只记下交给回收站的是哪个目录，再把它挪走。
    const moveToTrash = async (folder: string) => { trashed.push(folder); fs.renameSync(folder, `${folder}.trashed`); };
    await expect(deleteWorkspaceProject(created.id, changedDeps, moveToTrash)).resolves.toEqual({ id: created.id, deleted: true });
    expect(trashed).toEqual([path.resolve(oldProjectRoot)]);
    expect(fs.existsSync(oldProjectRoot)).toBe(false);
  });

  it("never reclassifies an external project when its ancestor becomes the new default root", async () => {
    const settingsRoot = makeTempDir("nomi-workspace-repository-settings-");
    const oldDefaultRoot = makeTempDir("nomi-workspace-old-default-");
    const newDefaultRoot = makeTempDir("nomi-workspace-new-default-");
    const externalRoot = path.join(newDefaultRoot, "existing-external-project");
    const marker = path.join(externalRoot, "keep-me.txt");
    const originalDeps: WorkspaceRepositoryDeps = { settingsRoot, defaultProjectsRoot: oldDefaultRoot };
    const changedDeps: WorkspaceRepositoryDeps = { settingsRoot, defaultProjectsRoot: newDefaultRoot };
    const created = createWorkspaceProject(
      {
        rootPath: externalRoot,
        record: { name: "External project" },
        origin: { source: "folder" },
      },
      originalDeps,
    );
    fs.writeFileSync(marker, "must survive", "utf8");

    expect((await listWorkspaceProjects(changedDeps))[0]).toMatchObject({ id: created.id, source: "folder" });
    const moveToTrash = async () => { throw new Error("external folders must never reach the trash"); };
    await expect(deleteWorkspaceProject(created.id, changedDeps, moveToTrash)).resolves.toEqual({ id: created.id, deleted: false });
    expect(fs.readFileSync(marker, "utf8")).toBe("must survive");
  });

  it("creates a project in the selected root path", async () => {
    const selectedRoot = makeTempDir();
    const repoDeps = deps();

    const created = createWorkspaceProject(
      { rootPath: selectedRoot, record: { name: "Selected Folder Project", payload: { scenes: [] } } },
      repoDeps,
    );

    expect(created).toMatchObject({
      name: "Selected Folder Project",
      version: 2,
      payload: { scenes: [] },
      lastKnownRootPath: path.resolve(selectedRoot),
    });
    expect(fs.existsSync(workspaceProjectFile(selectedRoot))).toBe(true);
    expect(fs.existsSync(path.join(repoDeps.defaultProjectsRoot, created.id))).toBe(false);
    expect((await listWorkspaceProjects(repoDeps))[0]).toMatchObject({
      id: created.id,
      rootPath: path.resolve(selectedRoot),
      missing: false,
    });
  });

  it("reads a project by id through the recent registry", () => {
    const selectedRoot = makeTempDir();
    const repoDeps = deps();
    const created = createWorkspaceProject(
      { rootPath: selectedRoot, record: { name: "Read Me", payload: { script: "hello" } } },
      repoDeps,
    );

    const read = readWorkspaceProject(created.id, repoDeps);

    const instance = nativeDirectoryInstance(selectedRoot);
    expect(instance).toBeTruthy();
    expect(read).toEqual({ ...created, nativeDirectoryInstance: instance });
    expect(JSON.parse(fs.readFileSync(workspaceProjectFile(selectedRoot), "utf8"))).not.toHaveProperty("nativeDirectoryInstance");
  });

  it("saves payload into .nomi/project.json", async () => {
    const selectedRoot = makeTempDir();
    const repoDeps = deps();
    const created = createWorkspaceProject(
      { rootPath: selectedRoot, record: { name: "Save Me", payload: { draft: 1 } } },
      repoDeps,
    );
    vi.setSystemTime(new Date("2026-05-31T12:30:00Z"));

    const renamed = await saveWorkspaceProject(created.id, renameCommand(created, "Saved Name"), repoDeps);
    expect(renamed).toMatchObject({ previousName: created.name, name: "Saved Name", revision: created.revision + 1 });
    const saved = await saveWorkspaceProject(created.id, { kind: "content", baseRevision: renamed!.revision, payload: { draft: 2 } }, repoDeps);
    const raw = JSON.parse(fs.readFileSync(workspaceProjectFile(selectedRoot), "utf8"));

    expect(saved).toMatchObject({
      id: created.id,
      name: "Saved Name",
      createdAt: created.createdAt,
      updatedAt: Date.parse("2026-05-31T12:30:00Z"),
      savedAt: Date.parse("2026-05-31T12:30:00Z"),
      revision: renamed!.revision + 1,
      payload: { draft: 2 },
    });
    expect(raw.payload).toEqual({ draft: 2 });
    const backup = JSON.parse(fs.readFileSync(workspaceProjectBackupFile(selectedRoot), "utf8"));
    expect(backup.payload).toEqual({ draft: 1 });
    expect(raw).toMatchObject({
      immutableProjectUuid: created.immutableProjectUuid,
      projectGeneration: created.projectGeneration,
    });
    expect(backup).toMatchObject({
      immutableProjectUuid: created.immutableProjectUuid,
      projectGeneration: created.projectGeneration,
    });
  });

  it("keeps save read-backup-write behind the shared transaction owner", async () => {
    const selectedRoot = makeTempDir();
    const repoDeps = deps();
    const created = createWorkspaceProject(
      { rootPath: selectedRoot, record: { name: "Busy Save", payload: { draft: 1 } } },
      repoDeps,
    );
    const manifestPath = workspaceProjectFile(selectedRoot);
    const backupPath = workspaceProjectBackupFile(selectedRoot);
    const manifestBefore = fs.readFileSync(manifestPath, "utf8");
    const backupBefore = fs.readFileSync(backupPath, "utf8");
    const held = tryAcquireWorkspaceManifestLock(selectedRoot, {
      ownerId: "other-writer",
      randomId: () => "other-writer-nonce",
    });

    const saving = saveWorkspaceProject(created.id, { kind: "content", baseRevision: created.revision, payload: { draft: 2 } }, repoDeps);
    await vi.advanceTimersByTimeAsync(10);
    expect(fs.readFileSync(manifestPath, "utf8")).toBe(manifestBefore);
    expect(fs.readFileSync(backupPath, "utf8")).toBe(backupBefore);

    releaseWorkspaceManifestLock(held);
    await vi.advanceTimersByTimeAsync(10);
    await expect(saving).resolves.toMatchObject({ payload: { draft: 2 } });
  });

  it("backs up the raw manifest so future fields survive a repository save", async () => {
    const selectedRoot = makeTempDir();
    const repoDeps = deps();
    const created = createWorkspaceProject(
      { rootPath: selectedRoot, record: { name: "Raw Backup", payload: { step: 0 } } },
      repoDeps,
    );
    const manifestPath = workspaceProjectFile(selectedRoot);
    const current = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
    fs.writeFileSync(manifestPath, `${JSON.stringify({ ...current, futureField: { keep: [1, 2, 3] } }, null, 2)}\n`);

    await saveWorkspaceProject(created.id, { kind: "content", baseRevision: created.revision, payload: { step: 1 } }, repoDeps);

    expect(JSON.parse(fs.readFileSync(workspaceProjectBackupFile(selectedRoot), "utf8"))).toMatchObject({
      immutableProjectUuid: created.immutableProjectUuid,
      projectGeneration: created.projectGeneration,
      futureField: { keep: [1, 2, 3] },
      payload: { step: 0 },
    });
  });

  it("backfills identity after an identityless legacy save without losing the saved payload", async () => {
    const selectedRoot = makeTempDir();
    const repoDeps = deps();
    const created = createWorkspaceProject(
      { rootPath: selectedRoot, record: { name: "Save Then Identity", payload: { step: 0 } } },
      repoDeps,
    );
    const manifestPath = workspaceProjectFile(selectedRoot);
    const current = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
    const { immutableProjectUuid: _uuid, projectGeneration: _generation, ...legacy } = current;
    fs.writeFileSync(manifestPath, `${JSON.stringify(legacy, null, 2)}\n`);

    const saved = await saveWorkspaceProject(created.id, { kind: "content", baseRevision: created.revision, payload: { step: 1 } }, repoDeps);
    const identity = await ensureWorkspaceProjectIdentity(selectedRoot, {
      randomUuid: () => "11111111-1111-4111-8111-111111111111",
    });
    const persisted = JSON.parse(fs.readFileSync(manifestPath, "utf8"));

    expect(saved).toMatchObject({ revision: 1, payload: { step: 1 } });
    expect(persisted).toMatchObject({
      revision: 1,
      payload: { step: 1 },
      immutableProjectUuid: identity.immutableProjectUuid,
      projectGeneration: 1,
    });
  });

  it("preserves a backfilled identity through the next repository save", async () => {
    const selectedRoot = makeTempDir();
    const repoDeps = deps();
    const created = createWorkspaceProject(
      { rootPath: selectedRoot, record: { name: "Identity Then Save", payload: { step: 0 } } },
      repoDeps,
    );
    const manifestPath = workspaceProjectFile(selectedRoot);
    const current = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
    const { immutableProjectUuid: _uuid, projectGeneration: _generation, ...legacy } = current;
    fs.writeFileSync(manifestPath, `${JSON.stringify(legacy, null, 2)}\n`);

    const identity = await ensureWorkspaceProjectIdentity(selectedRoot, {
      randomUuid: () => "11111111-1111-4111-8111-111111111111",
    });
    const saved = await saveWorkspaceProject(created.id, { kind: "content", baseRevision: created.revision, payload: { step: 1 } }, repoDeps);
    const backup = JSON.parse(fs.readFileSync(workspaceProjectBackupFile(selectedRoot), "utf8"));

    expect(saved).toMatchObject({
      revision: 1,
      payload: { step: 1 },
      immutableProjectUuid: identity.immutableProjectUuid,
      projectGeneration: 1,
    });
    expect(backup).toMatchObject({
      immutableProjectUuid: identity.immutableProjectUuid,
      projectGeneration: 1,
    });
  });

  it("diagnoses and recovers a corrupt manifest from the last valid backup", async () => {
    const selectedRoot = makeTempDir();
    const repoDeps = deps();
    const created = createWorkspaceProject(
      { rootPath: selectedRoot, record: { name: "Recover Me", payload: { draft: 1 } } },
      repoDeps,
    );
    await saveWorkspaceProject(created.id, { kind: "content", baseRevision: created.revision, payload: { draft: 2 } }, repoDeps);
    fs.writeFileSync(workspaceProjectFile(selectedRoot), "{bad json");

    expect(diagnoseWorkspaceProject(created.id, repoDeps)).toMatchObject({
      status: "corrupt-manifest",
      recoverable: true,
      backupAvailable: true,
    });
    const recovered = recoverWorkspaceProject(created.id, repoDeps);
    expect(recovered.payload).toEqual({ draft: 1 });
    expect(readWorkspaceProject(created.id, repoDeps)?.payload).toEqual({ draft: 1 });
    expect(fs.existsSync(workspaceProjectQuarantineFile(selectedRoot, Date.now()))).toBe(true);
  });

  it.each(["valid", "missing-name"])("does not replace another project's %s manifest with an old backup", (state) => {
    const config = deps();
    const rootPath = makeTempDir();
    const other = makeTempDir();
    const a = createWorkspaceProject({ rootPath, record: { name: "A", payload: { story: "old" } } }, config);
    const b = createWorkspaceProject({ rootPath: other, record: { name: "B", payload: { story: "new" } } }, deps());
    expect(b.id).not.toBe(a.id);
    const main = workspaceProjectFile(rootPath);
    const backup = workspaceProjectBackupFile(rootPath);
    const { immutableProjectUuid: _uuid, projectGeneration: _generation, ...legacy } = JSON.parse(fs.readFileSync(main, "utf8"));
    fs.writeFileSync(backup, JSON.stringify(legacy));
    fs.writeFileSync(main, "{");
    expect(diagnoseWorkspaceProject(a.id, config)).toMatchObject({ status: "corrupt-manifest", recoverable: true });

    // 同步盘在诊断后送到了另一份主文件。即使名称坏了，编号仍清楚，不能拿 A 的备份覆盖 B。
    const incoming = fs.readFileSync(workspaceProjectFile(other), "utf8");
    fs.writeFileSync(main, state === "valid" ? incoming : JSON.stringify({ ...JSON.parse(incoming), name: "" }));
    const snapshot = () => [main, backup, recentWorkspacesPath(config.settingsRoot)].map((file) => fs.readFileSync(file));
    const before = snapshot();
    const diagnostic = diagnoseWorkspaceProject(a.id, config);
    expect.soft(diagnostic).toMatchObject({ status: "id-mismatch", recoverable: false, backupAvailable: true });
    expect.soft(() => recoverWorkspaceManifest(rootPath, a.id, Date.now())).toThrow(WorkspaceProjectIdentityUnavailableError);
    expect.soft(fs.existsSync(workspaceProjectQuarantineFile(rootPath, Date.now()))).toBe(false);
    expect(snapshot()).toEqual(before);
  });

  it("preserves a structurally complete current identity when recovering an old identityless backup", () => {
    const selectedRoot = makeTempDir();
    const repoDeps = deps();
    const created = createWorkspaceProject(
      { rootPath: selectedRoot, record: { name: "Identity Recovery", payload: { draft: 1 } } },
      repoDeps,
    );
    const manifestPath = workspaceProjectFile(selectedRoot);
    const backupPath = workspaceProjectBackupFile(selectedRoot);
    const current = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
    const { immutableProjectUuid: _uuid, projectGeneration: _generation, ...identityless } = current;
    fs.writeFileSync(
      backupPath,
      `${JSON.stringify({ ...identityless, futureBackupField: { keep: true } }, null, 2)}\n`,
    );
    fs.writeFileSync(manifestPath, `${JSON.stringify({ ...current, name: "" }, null, 2)}\n`);

    const recovered = recoverWorkspaceProject(created.id, repoDeps);
    const recoveredRaw = JSON.parse(fs.readFileSync(manifestPath, "utf8"));

    expect(recovered).toMatchObject({
      immutableProjectUuid: created.immutableProjectUuid,
      projectGeneration: created.projectGeneration,
    });
    expect(recoveredRaw).toMatchObject({
      immutableProjectUuid: created.immutableProjectUuid,
      projectGeneration: created.projectGeneration,
      futureBackupField: { keep: true },
    });
  });

  it("fails recovery closed when backup identity conflicts with the current manifest", () => {
    const selectedRoot = makeTempDir();
    const repoDeps = deps();
    const created = createWorkspaceProject(
      { rootPath: selectedRoot, record: { name: "Identity Conflict", payload: {} } },
      repoDeps,
    );
    const manifestPath = workspaceProjectFile(selectedRoot);
    const backupPath = workspaceProjectBackupFile(selectedRoot);
    const current = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
    fs.writeFileSync(
      backupPath,
      `${JSON.stringify(
        {
          ...current,
          immutableProjectUuid: "22222222-2222-4222-8222-222222222222",
        },
        null,
        2,
      )}\n`,
    );
    const corrupt = `${JSON.stringify({ ...current, name: "" }, null, 2)}\n`;
    fs.writeFileSync(manifestPath, corrupt);

    expect(() => recoverWorkspaceProject(created.id, repoDeps)).toThrow(WorkspaceProjectIdentityUnavailableError);
    expect(fs.readFileSync(manifestPath, "utf8")).toBe(corrupt);
  });

  it("R185-V2 keeps the registered path after a 0.25.1-shaped rewrite but cannot infer a later rename", async () => {
    const config = deps();
    const rootPath = path.join(config.defaultProjectsRoot, "film");
    const origin = { source: "native" as const, nativeRootPath: config.defaultProjectsRoot };
    const { id } = createWorkspaceProject({ rootPath, record: { name: "Film" }, origin }, config);
    const file = path.join(config.settingsRoot, "workspace-sync-baseline.json");
    const state = JSON.parse(fs.readFileSync(file, "utf8"));
    const { revision, contentHash } = state.projects[id];
    // v0.25.1 normalizeStore retains exactly these three fields, including on an unrelated save.
    state.projects[id] = { rootPath, revision, contentHash };
    fs.writeFileSync(file, JSON.stringify(state));
    const current = readWorkspaceProject(id, config)!;
    expect(current.name).toBe("Film");
    await saveWorkspaceProject(id, renameCommand(current, "After"), config);
    expect(readWorkspaceProject(id, config)?.name).toBe("After");
    expect(JSON.parse(fs.readFileSync(file, "utf8")).projects[id]).not.toHaveProperty("nativeInstance");
    const old = findRecentWorkspace(config.settingsRoot, id)!;
    const moved = rootPath + "-renamed";
    fs.renameSync(rootPath, moved);
    await bindWorkspaceLocations(config.settingsRoot, [{ id, name: "After", rootPath: moved, origin }], [], new Map([[id, old]]));
    expect(findRecentWorkspace(config.settingsRoot, id)).toMatchObject({ rootPath, missing: true });
  });

  it("R185-V2 drops a rename seen before an unbind while still adding an unrelated neighbour", async () => {
    const config = deps();
    const rootPath = path.join(config.defaultProjectsRoot, "film");
    const origin = { source: "native" as const, nativeRootPath: config.defaultProjectsRoot };
    const { id } = createWorkspaceProject({ rootPath, record: { name: "Film" }, origin }, config);
    const old = findRecentWorkspace(config.settingsRoot, id)!;
    const moved = rootPath + "-renamed";
    fs.renameSync(rootPath, moved);
    await removeWorkspaceReference(config.settingsRoot, id, undefined, { observed: old });
    const other = makeTempDir();
    fs.writeFileSync(path.join(other, "project.json"), JSON.stringify({ id: "next", name: "Next" }));
    await bindWorkspaceLocations(config.settingsRoot, [
      { id, rootPath: moved, name: "Scan", origin }, { id: "next", name: "Next", rootPath: other },
    ], [], new Map([[id, old]]));
    expect(findRecentWorkspace(config.settingsRoot, id)).toBeNull();
    expect(findRecentWorkspace(config.settingsRoot, "next")?.rootPath).toBe(other);
  });

  it("stale discovery can add a new neighbour without overwriting a save made after the scan", async () => {
    const config = deps();
    const rootPath = makeTempDir();
    const created = createWorkspaceProject({ rootPath, record: { name: "Before" } }, config);
    const { id } = created;
    const seen = { id, rootPath, name: created.name };
    await saveWorkspaceProject(id, renameCommand(created, "Saved"), config);
    const saved = findRecentWorkspace(config.settingsRoot, id);
    expect(saved?.name).toBe("Saved");
    const other = makeTempDir();
    fs.writeFileSync(path.join(other, "project.json"), JSON.stringify({ id: "next", name: "Next" }));

    await bindWorkspaceLocations(config.settingsRoot, [seen, { id: "next", rootPath: other, name: "Next" }]);
    expect(findRecentWorkspace(config.settingsRoot, id)).toEqual(saved);
    expect(findRecentWorkspace(config.settingsRoot, "next")?.rootPath).toBe(path.resolve(other));
  });

  it("a save already in progress cannot re-register the project after explicit unbinding", async () => {
    const config = deps();
    const rootPath = makeTempDir();
    const { id } = createWorkspaceProject({ rootPath, record: { name: "Before", autoName: true } }, config);
    // A first script title updates the registry without smuggling a name through a content edit.
    const written = await updateWorkspaceProject(id, () => ({ payload: { cut: 2, workbenchDocuments: [{ id: "draft", title: "Saved" }] } }),
      config, "content", async () => {
        const observed = findRecentWorkspace(config.settingsRoot, id);
        await removeWorkspaceReference(config.settingsRoot, id, undefined, { observed });
        expect(findRecentWorkspace(config.settingsRoot, id)).toBeNull();
      });
    expect(written?.name).toBe("Saved");
    expect(JSON.parse(fs.readFileSync(workspaceProjectFile(rootPath), "utf8"))).toMatchObject({ id, payload: { cut: 2 } });
    expect(findRecentWorkspace(config.settingsRoot, id)).toBeNull();
  });

  it.each(["same", "different"])("trash completion cannot remove a reopened project with the same id (%s directory)", async kind => {
    const config = deps();
    const rootPath = path.join(config.defaultProjectsRoot, "original");
    const origin = { source: "native" as const, nativeRootPath: config.defaultProjectsRoot };
    const { id } = createWorkspaceProject({ rootPath, record: { name: "Old" }, origin }, config);
    const binned = path.join(makeTempDir(), "binned");
    const reopened = kind === "same" ? rootPath : path.join(config.defaultProjectsRoot, "reopened");
    const moved = await deleteWorkspaceProject(id, config, async folder => {
      fs.renameSync(folder, binned);
      fs.cpSync(binned, reopened, { recursive: true });
      // Same id, same name, same clock tick. In the same-path case even the registration bytes can be identical.
      bindWorkspaceLocation(config.settingsRoot, { id, name: "Old", rootPath: reopened, origin });
    });
    expect(moved).toEqual({ id, deleted: true });
    expect(fs.existsSync(workspaceProjectFile(binned))).toBe(true);
    expect(findRecentWorkspace(config.settingsRoot, id)?.rootPath).toBe(path.resolve(reopened));
    expect(fs.readFileSync(workspaceProjectFile(reopened))).toEqual(fs.readFileSync(workspaceProjectFile(binned)));
    expect(() => readWorkspaceProject(id, config)).toThrow("Workspace folder changed");
    fs.renameSync(reopened, path.join(makeTempDir(), "copy"));
    fs.renameSync(binned, reopened);
    expect(readWorkspaceProject(id, config)?.id).toBe(id);
  });

  it("removes a project reference without deleting rootPath", async () => {
    const selectedRoot = makeTempDir();
    const repoDeps = deps();
    const created = createWorkspaceProject(
      { rootPath: selectedRoot, record: { name: "Remove Reference", payload: {} } },
      repoDeps,
    );

    const result = await deleteWorkspaceProject(created.id, repoDeps, async () => { throw new Error("external folders must never reach the trash"); });

    expect(result).toEqual({ id: created.id, deleted: false });
    expect(readWorkspaceProject(created.id, repoDeps)).toBeNull();
    expect(fs.existsSync(workspaceProjectFile(selectedRoot))).toBe(true);
  });

  it("returns missing=true when the folder no longer exists", async () => {
    const selectedRoot = makeTempDir();
    const repoDeps = deps();
    const created = createWorkspaceProject(
      { rootPath: selectedRoot, record: { name: "Missing Folder", payload: {} } },
      repoDeps,
    );
    fs.rmSync(selectedRoot, { recursive: true, force: true });

    expect((await listWorkspaceProjects(repoDeps))).toEqual([
      expect.objectContaining({
        id: created.id,
        name: "Missing Folder",
        missing: true,
        rootPath: path.resolve(selectedRoot),
      }),
    ]);
    expect(readWorkspaceProject(created.id, repoDeps)).toBeNull();
    expect(resolveWorkspaceProjectDir(created.id, repoDeps)).toBeNull();
  });

  it("keeps readable projects available when one workspace manifest is broken", async () => {
    const brokenRoot = makeTempDir();
    const healthyRoot = makeTempDir();
    const repoDeps = deps();
    const broken = createWorkspaceProject(
      { rootPath: brokenRoot, record: { name: "Broken Manifest", payload: {} } },
      repoDeps,
    );
    const healthy = createWorkspaceProject(
      { rootPath: healthyRoot, record: { name: "Healthy", payload: { script: "ok" } } },
      repoDeps,
    );
    fs.writeFileSync(workspaceProjectFile(brokenRoot), "{bad json");
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => undefined);

    const projects = (await listWorkspaceProjects(repoDeps));

    expect(projects.find((project) => project.id === healthy.id)).toMatchObject({
      id: healthy.id,
      missing: false,
    });
    // 文件夹仍在时不能把「清单损坏」伪装成 missing；上层会把 native missing 当真删并摘掉 registry，
    // 从而连恢复入口都消失。保留卡片，打开时再走 diagnose/recover。
    expect(projects.find((project) => project.id === broken.id)).toMatchObject({ id: broken.id, missing: false });
    expect(readWorkspaceProject(healthy.id, repoDeps)).toMatchObject({ id: healthy.id });
    expect(readWorkspaceProject(broken.id, repoDeps)).toBeNull();
    warnSpy.mockRestore();
  });

  it("returns null for stale registry entries whose manifest id does not match", async () => {
    const staleRoot = makeTempDir();
    const actualRoot = makeTempDir();
    const repoDeps = deps();
    const stale = createWorkspaceProject({ rootPath: staleRoot, record: { name: "Stale", payload: {} } }, repoDeps);
    const actual = createWorkspaceProject({ rootPath: actualRoot, record: { name: "Actual", payload: {} } }, repoDeps);
    const registry = JSON.parse(fs.readFileSync(recentWorkspacesPath(repoDeps.settingsRoot), "utf8"));
    fs.writeFileSync(
      recentWorkspacesPath(repoDeps.settingsRoot),
      JSON.stringify(
        registry.map((entry: { id: string; rootPath: string }) =>
          entry.id === stale.id ? { ...entry, rootPath: path.resolve(actualRoot) } : entry,
        ),
        null,
        2,
      ),
    );

    const files = [workspaceProjectFile(staleRoot), workspaceProjectFile(actualRoot), recentWorkspacesPath(repoDeps.settingsRoot)];
    const contents = () => files.map(file => fs.readFileSync(file));
    const before = contents();
    await expect(readWorkspaceProjectAsync(stale.id, repoDeps)).resolves.toBeNull();
    expect(readWorkspaceProject(stale.id, repoDeps)).toBeNull();
    expect(resolveWorkspaceProjectDir(stale.id, repoDeps)).toBeNull();
    expect(resolveWorkspaceProjectDir(actual.id, repoDeps)).toBe(path.resolve(actualRoot));
    expect(contents()).toEqual(before);
    // 同编号副本不能被当成另一个项目而吞掉目录变更。
    fs.copyFileSync(workspaceProjectFile(staleRoot), workspaceProjectFile(actualRoot));
    const copied = contents();
    expect(() => readWorkspaceProject(stale.id, repoDeps)).toThrow("Workspace folder changed");
    await expect(readWorkspaceProjectAsync(stale.id, repoDeps)).rejects.toThrow("Workspace folder changed");
    expect(contents()).toEqual(copied);
  });
});

describe("draft lifecycle + the list returns every registered project", () => {
  // native 项目 = rootPath 落在默认根之下（Nomi 自管目录）。
  function nativeRoot(deps: WorkspaceRepositoryDeps, name: string): string {
    return path.join(deps.defaultProjectsRoot, name);
  }
  function writeAsset(rootPath: string): void {
    const dir = path.join(rootPath, "assets", "generated", "2026-05-31");
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "shot.png"), "binary");
  }

  it("persists draft:true onto a freshly created blank project, and clears it on first save (promote)", async () => {
    const repoDeps = deps();
    const created = createWorkspaceProject(
      { rootPath: nativeRoot(repoDeps, "blank-a"), record: { name: "空白", draft: true, payload: { scenes: [] } } },
      repoDeps,
    );
    expect(created.draft).toBe(true);
    expect(created.revision).toBe(0);
    expect(readWorkspaceProject(created.id, repoDeps)?.draft).toBe(true);

    const saved = await saveWorkspaceProject(created.id, { kind: "content", baseRevision: created.revision, payload: { scenes: [{ id: "s1" }] } }, repoDeps);
    expect(saved.revision).toBe(1);
    expect(saved.draft).toBeUndefined();
    expect(readWorkspaceProject(created.id, repoDeps)?.draft).toBeUndefined();
  });

  // 读面合同（V-plibrary2 r3，用户 2026-10-22 拍板 B）：列表 = 所有登记过的项目，读面不做展示上的取舍、也不删。
  // 项目库页面、全部项目素材、MCP 项目列表、工作流来源名、走查都按这个含义读；曾经在这里藏「零编辑空白草稿」，
  // 刚新建、还没保存的项目就从 MCP 与走查的列表里消失了（CI golden path / real-user-journeys 红）。
  it("lists every registered project — blank never-edited draft, draft with assets, edited draft, external folder draft — and deletes nothing", async () => {
    const repoDeps = deps();
    const blank = createWorkspaceProject({ rootPath: nativeRoot(repoDeps, "blank"), record: { name: "空白", draft: true } }, repoDeps);
    const withAsset = createWorkspaceProject({ rootPath: nativeRoot(repoDeps, "blank-with-asset"), record: { name: "空白带素材", draft: true } }, repoDeps);
    writeAsset(resolveWorkspaceProjectDir(withAsset.id, repoDeps) as string);
    const edited = createWorkspaceProject({ rootPath: nativeRoot(repoDeps, "blank-edited"), record: { name: "空白", draft: true } }, repoDeps);
    await saveWorkspaceProject(edited.id, { kind: "content", baseRevision: edited.revision, payload: { scenes: [{ id: "s1" }] } }, repoDeps);
    const externalRoot = makeTempDir("nomi-external-folder-"); // 不在默认根下 = folder
    const external = createWorkspaceProject({ rootPath: externalRoot, record: { name: "外部", draft: true } }, repoDeps);
    const normal = createWorkspaceProject({ rootPath: nativeRoot(repoDeps, "normal"), record: { name: "普通" } }, repoDeps);

    const registered = [blank, withAsset, edited, external, normal].map((project) => project.id).sort();
    for (let round = 0; round < 2; round += 1) {
      const listed = (await listWorkspaceProjects(repoDeps)).map((project) => project.id).sort();
      expect(listed).toEqual(registered);
    }
    expect(fs.existsSync(resolveWorkspaceProjectDir(blank.id, repoDeps) as string)).toBe(true);
    expect((await listWorkspaceProjects(repoDeps)).find((project) => project.id === blank.id)).toMatchObject({ draft: true, revision: 0 });
  });
});


it.each(['immutableProjectUuid', 'projectGeneration'] as const)('rejects a background outcome after persistent %s changes between read and save', async field => {
  const repoDeps = deps()
  const root = makeTempDir()
  const created = createWorkspaceProject({ rootPath: root, record: { name: 'Original', payload: { value: 'original' } } }, repoDeps)
  const identity = await ensureWorkspaceProjectIdentity(root)
  const original = readWorkspaceProject(created.id, repoDeps)!
  const manifestPath = workspaceProjectFile(root)
  const replaced = { ...original, [field]: field === 'projectGeneration' ? identity.projectGeneration + 1 : '22222222-2222-4222-8222-222222222222' }
  fs.writeFileSync(manifestPath, JSON.stringify(replaced))
  fs.writeFileSync(workspaceProjectBackupFile(root), JSON.stringify(replaced))
  const before = fs.readFileSync(manifestPath, 'utf8')
  await expect(saveWorkspaceProject(created.id, { kind: "content", baseRevision: original.revision, payload: { value: 'late result' }, expectedBinding: {
    projectId: created.id, immutableProjectUuid: identity.immutableProjectUuid, projectGeneration: identity.projectGeneration,
  } }, repoDeps)).rejects.toThrow('project_binding_stale')
  expect(fs.readFileSync(manifestPath, 'utf8')).toBe(before)
})

describe("autosave write amplification elimination", () => {
  it("skips backup rotation, recent-workspaces rewrite, and post-rename manifest readback on routine autosaves, then rotates on interval or rename", async () => {
    const selectedRoot = makeTempDir();
    const repoDeps = deps();
    const created = createWorkspaceProject(
      { rootPath: selectedRoot, record: { name: "Hot Save", payload: { step: 0 } } },
      repoDeps,
    );
    // Initial rev 0 -> rev 1 save promotes draft & rotates rev 0 into backup.
    let latest = await saveWorkspaceProject(created.id, { kind: "content", baseRevision: created.revision, payload: { step: 1 } }, repoDeps);

    const renameTargets: string[] = [];
    const postRenameReads: string[] = [];
    const realRename = fs.rename.bind(fs);
    const realPromisesRename = fs.promises.rename.bind(fs.promises);
    const realReadFile = fs.readFile.bind(fs);
    const realPromisesReadFile = fs.promises.readFile.bind(fs.promises);
    let projectJsonRenamed = false;
    const renameSpy = vi.spyOn(fs, "rename").mockImplementation(((from: fs.PathLike, to: fs.PathLike, cb: fs.NoParamCallback) => {
      const base = path.basename(String(to));
      renameTargets.push(base);
      if (base === "project.json") projectJsonRenamed = true;
      return realRename(from, to, cb);
    }) as typeof fs.rename);
    const promisesRenameSpy = vi.spyOn(fs.promises, "rename").mockImplementation(async (from, to) => {
      renameTargets.push(path.basename(String(to)));
      return realPromisesRename(from, to);
    });
    const readSpy = vi.spyOn(fs, "readFile").mockImplementation(((...args: unknown[]) => {
      if (projectJsonRenamed) postRenameReads.push(path.basename(String(args[0])));
      return (realReadFile as (...inner: unknown[]) => unknown)(...args);
    }) as typeof fs.readFile);
    const promisesReadSpy = vi.spyOn(fs.promises, "readFile").mockImplementation(async (...args) => {
      if (projectJsonRenamed) postRenameReads.push(path.basename(String(args[0])));
      return realPromisesReadFile(...args);
    });

    // Routine autosave 700ms later (rev 1 -> rev 2): only project.json + workspace-sync-baseline.json rename;
    // no project.backup.json write, no recent-workspaces.json write, and no post-rename project.json readback.
    vi.advanceTimersByTime(700);
    latest = await saveWorkspaceProject(created.id, { kind: "content", baseRevision: latest.revision, payload: { step: 2 } }, repoDeps);

    expect(renameTargets).not.toContain("project.backup.json");
    expect(renameTargets).not.toContain("recent-workspaces.json");
    expect(renameTargets).toContain("project.json");
    expect(renameTargets).toContain("workspace-sync-baseline.json");
    expect(postRenameReads.filter((name) => name === "project.json")).toHaveLength(0);
    expect(JSON.parse(fs.readFileSync(workspaceProjectBackupFile(selectedRoot), "utf8")).payload).toEqual({ step: 0 });

    // Advance past WORKSPACE_BACKUP_ROTATE_INTERVAL_MS -> backup rotates cleanly.
    renameTargets.length = 0;
    vi.advanceTimersByTime(WORKSPACE_BACKUP_ROTATE_INTERVAL_MS);
    latest = await saveWorkspaceProject(created.id, { kind: "content", baseRevision: latest.revision, payload: { step: 3 } }, repoDeps);
    expect(renameTargets).toContain("project.backup.json");
    expect(JSON.parse(fs.readFileSync(workspaceProjectBackupFile(selectedRoot), "utf8")).payload).toEqual({ step: 2 });

    // Rename project -> recent-workspaces.json updates.
    renameTargets.length = 0;
    const renamed = await saveWorkspaceProject(created.id, renameCommand(latest, "Renamed Hot Save"), repoDeps);
    expect(renamed).toMatchObject({ name: "Renamed Hot Save", revision: latest.revision + 1 });
    let revision = renamed!.revision;
    expect(renameTargets).toContain("recent-workspaces.json");

    // Advance WORKSPACE_BACKUP_ROTATE_REVISIONS saves -> backup rotates by revision interval too.
    for (let i = 0; i < WORKSPACE_BACKUP_ROTATE_REVISIONS - 1; i += 1) {
      renameTargets.length = 0;
      vi.advanceTimersByTime(700);
      revision = (await saveWorkspaceProject(created.id, { kind: "content", baseRevision: revision, payload: { step: 5 + i } }, repoDeps)).revision;
    }
    renameTargets.length = 0;
    vi.advanceTimersByTime(700);
    await saveWorkspaceProject(created.id, { kind: "content", baseRevision: revision, payload: { step: 99 } }, repoDeps);
    expect(renameTargets).toContain("project.backup.json");

    renameSpy.mockRestore();
    promisesRenameSpy.mockRestore();
    readSpy.mockRestore();
    promisesReadSpy.mockRestore();
  });
});
