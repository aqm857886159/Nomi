import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { projectSaveCommandSchema } from "../shared/contracts/projectSave";
import { renameCommand } from "../testSupport/workspaceRename.testkit";
import { createWorkspaceProject, readWorkspaceProject, saveWorkspaceProject, type WorkspaceRepositoryDeps } from "./workspaceRepository";

const tempRoots: string[] = [];
afterEach(() => { for (const root of tempRoots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });
function makeTempDir(prefix = "nomi-content-save-"): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempRoots.push(dir);
  return dir;
}
function deps(): WorkspaceRepositoryDeps {
  return { settingsRoot: makeTempDir("nomi-content-save-settings-"), defaultProjectsRoot: makeTempDir("nomi-content-save-projects-") };
}

// 旧快照夹带的字段在命令入口必须被拒绝。合法正文只拥有 payload。
// 每个不归它管的字段都必须以盘上现值为准，不被旧快照盖回去。
describe("content saves never overwrite fields the renderer does not own", () => {
  const staleFieldMatrix: Array<[string, unknown]> = [
    ["name", "Original"],
    ["createdAt", 1],
    ["immutableProjectUuid", "00000000-0000-4000-8000-000000000000"],
    ["projectGeneration", 99],
    ["thumbStyle", "stale-style"],
    ["seedKey", "stale-seed"],
    ["lastKnownRootPath", "/stale/root"],
    ["draft", true],
  ];

  it.each(staleFieldMatrix)("keeps the on-disk %s", async (field, staleValue) => {
    const selectedRoot = makeTempDir();
    const repoDeps = deps();
    const created = createWorkspaceProject({ rootPath: selectedRoot, record: { name: "Original", payload: { draft: 1 } } }, repoDeps);
    const edited = await saveWorkspaceProject(created.id, { kind: "content", baseRevision: created.revision, payload: { draft: 2 } }, repoDeps);
    const renamed = await saveWorkspaceProject(created.id, renameCommand(edited, "Renamed elsewhere"), repoDeps);
    expect(renamed).toMatchObject({ kind: "rename", previousName: "Original", parentRevision: edited.revision });
    const onDisk = readWorkspaceProject(created.id, repoDeps) as unknown as Record<string, unknown>;

    const command = { kind: "content", baseRevision: renamed!.revision, payload: { draft: 3 } } as const;
    const stale = { ...command, [field]: staleValue };
    await expect(saveWorkspaceProject(created.id, stale, repoDeps)).rejects.toThrow();
    expect(readWorkspaceProject(created.id, repoDeps)).toEqual(onDisk);
    const saved = await saveWorkspaceProject(created.id, command, repoDeps) as unknown as Record<string, unknown>;

    expect(saved[field]).toEqual(onDisk[field]);
    expect(saved.name).toBe("Renamed elsewhere");
    expect(saved.payload).toEqual({ draft: 3 });
  });
});

describe("generated project names", () => {
  it("numbers collisions from the registry and consumes the first title after draft promotion", async () => {
    const repo = deps();
    const record = { name: "Untitled project 10:00", draft: true, autoName: true, payload: {} };
    const create = () => createWorkspaceProject({ rootPath: makeTempDir(), record }, repo);
    const first = create();
    expect(create().name).toBe(record.name + " (2)");
    expect(create().name).toBe(record.name + " (3)");
    const promoted = await saveWorkspaceProject(first.id, { kind: "content", baseRevision: first.revision, payload: {} }, repo);
    const save = (title: string, baseRevision: number) => saveWorkspaceProject(first.id, { kind: "content", baseRevision, payload: { workbenchDocuments: [{ id: "a", title }] } }, repo);
    const named = await save("  Sky  ", promoted.revision);
    expect(named.name).toBe("Sky");
    expect((await save("Cloud", named.revision)).name).toBe("Sky");
    expect(readWorkspaceProject(first.id, repo)?.name).toBe("Sky");
  });

  it("ignores stale eligibility after a manual rename even to another default-looking name", async () => {
    const repo = deps();
    const record = { name: "Untitled project 10:00", autoName: true, payload: {} };
    const created = createWorkspaceProject({ rootPath: makeTempDir(), record }, repo);
    const name = "未命名项目 10:01";
    const renamed = await saveWorkspaceProject(created.id, renameCommand(created, name), repo);
    expect(renamed).toMatchObject({ name, previousName: record.name });
    const payload = { workbenchDocuments: [{ title: "Sky" }] };
    const command = { kind: "content", baseRevision: renamed!.revision, payload } as const;
    expect(projectSaveCommandSchema.safeParse({ ...command, autoName: true }).success).toBe(false);
    expect((await saveWorkspaceProject(created.id, command, repo)).name).toBe(name);
  });
});
