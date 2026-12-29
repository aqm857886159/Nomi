import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  discoverLegacyProjects,
  discoverLegacyProjectsOnce,
  legacyProjectFile,
  migrateLegacyProjectFolder,
  migrateLegacyProjectFolderAsync,
  resetLegacyDiscoveryGuard,
  suppressLegacyProjectRediscovery,
} from "./legacyProjectMigration";
import {
  WorkspaceManifestLockBusyError,
  releaseWorkspaceManifestLock,
  tryAcquireWorkspaceManifestLock,
} from "./workspaceManifestLock";
import { initializeWorkspace, readWorkspaceManifest, withWorkspaceManifestMutationSync } from "./workspaceManifest";
import { workspaceAssetsGeneratedDir, workspaceProjectFile } from "./workspacePaths";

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

function makeTempDir(name = "nomi-legacy-migration-test-"): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), name));
  tempRoots.push(dir);
  return dir;
}

function writeLegacyProject(projectRoot: string, overrides: Record<string, unknown> = {}): void {
  fs.mkdirSync(projectRoot, { recursive: true });
  fs.writeFileSync(
    path.join(projectRoot, "project.json"),
    JSON.stringify(
      {
        id: "legacy-id",
        name: "Legacy Project",
        version: 1,
        createdAt: 100,
        updatedAt: 200,
        savedAt: 300,
        revision: 2,
        payload: { old: true },
        ...overrides,
      },
      null,
      2,
    ),
  );
}

describe("migrateLegacyProjectFolder", () => {
  it("migrates legacy project.json into .nomi/project.json", () => {
    const projectRoot = makeTempDir();
    writeLegacyProject(projectRoot);

    const migrated = migrateLegacyProjectFolder(projectRoot);
    const raw = JSON.parse(fs.readFileSync(workspaceProjectFile(projectRoot), "utf8"));

    expect(migrated).toMatchObject({
      id: "legacy-id",
      name: "Legacy Project",
      version: 2,
      createdAt: 100,
      updatedAt: 200,
      savedAt: 300,
      revision: 2,
      payload: { old: true },
      lastKnownRootPath: path.resolve(projectRoot),
    });
    expect(raw.rootPath).toBeUndefined();
    expect(fs.existsSync(path.join(projectRoot, "project.json"))).toBe(true);
  });

  it("does not duplicate already migrated projects", () => {
    const projectRoot = makeTempDir();
    writeLegacyProject(projectRoot, { id: "legacy-id" });
    const first = migrateLegacyProjectFolder(projectRoot);
    fs.writeFileSync(
      path.join(projectRoot, "project.json"),
      JSON.stringify({ id: "changed", name: "Changed", version: 1 }),
    );

    const second = migrateLegacyProjectFolder(projectRoot);

    expect(second).toEqual(first);
    expect(JSON.parse(fs.readFileSync(workspaceProjectFile(projectRoot), "utf8")).id).toBe("legacy-id");
  });

  it.each([
    { mode: "sync", migrate: migrateLegacyProjectFolder },
    { mode: "async", migrate: migrateLegacyProjectFolderAsync },
  ])("preserves an external manifest arriving before $mode legacy migration", async ({ migrate }) => {
    const root = makeTempDir();
    writeLegacyProject(root);
    const legacy = fs.readFileSync(legacyProjectFile(root));
    expect(readWorkspaceManifest(root, { localizeEmbeddedMedia: false })).toBeNull();

    // External sync publishes after the empty read, before the fallback takes the lock.
    const current = initializeWorkspace(root, { id: "legacy-id", name: "Synced" });
    const payload = { image: "data:image/png;base64,aGVsbG8=" };
    withWorkspaceManifestMutationSync(root, (context) =>
      context.replace({ ...current, revision: 3, payload }), {}, { localizeEmbeddedMedia: false });
    const manifest = workspaceProjectFile(root);
    const before = fs.readFileSync(manifest);

    const result = await migrate(root);

    expect(fs.readFileSync(manifest)).toEqual(before);
    expect(fs.readFileSync(legacyProjectFile(root))).toEqual(legacy);
    expect(fs.readdirSync(workspaceAssetsGeneratedDir(root))).toEqual([]);
    expect(result).toMatchObject({ id: current.id, name: current.name, revision: 3, payload });
  });

  it("keeps existing assets and exports directories", () => {
    const projectRoot = makeTempDir();
    writeLegacyProject(projectRoot);
    fs.mkdirSync(path.join(projectRoot, "assets", "custom"), { recursive: true });
    fs.writeFileSync(path.join(projectRoot, "assets", "custom", "ref.png"), "png");
    fs.mkdirSync(path.join(projectRoot, "exports"), { recursive: true });
    fs.writeFileSync(path.join(projectRoot, "exports", "old.mp4"), "mp4");

    migrateLegacyProjectFolder(projectRoot);

    expect(fs.existsSync(path.join(projectRoot, "assets", "custom", "ref.png"))).toBe(true);
    expect(fs.existsSync(path.join(projectRoot, "exports", "old.mp4"))).toBe(true);
  });

  it("does not slim or migrate a legacy file outside the shared manifest transaction", () => {
    const projectRoot = makeTempDir();
    writeLegacyProject(projectRoot, {
      payload: { image: "data:image/png;base64,aGVsbG8=" },
    });
    const legacyPath = path.join(projectRoot, "project.json");
    const before = fs.readFileSync(legacyPath, "utf8");
    const held = tryAcquireWorkspaceManifestLock(projectRoot, {
      ownerId: "other-writer",
      randomId: () => "other-writer-nonce",
    });

    expect(() => migrateLegacyProjectFolder(projectRoot)).toThrow(WorkspaceManifestLockBusyError);
    expect(fs.readFileSync(legacyPath, "utf8")).toBe(before);
    expect(fs.existsSync(workspaceProjectFile(projectRoot))).toBe(false);

    releaseWorkspaceManifestLock(held);
  });
});

describe("discoverLegacyProjects", () => {
  it("reads direct child legacy project summaries without migrating payloads", () => {
    const defaultRoot = makeTempDir();
    writeLegacyProject(path.join(defaultRoot, "Old Project"), { id: "old-project" });
    fs.mkdirSync(path.join(defaultRoot, "Not Project"));

    const projects = discoverLegacyProjects(defaultRoot);

    expect(projects.map((project) => project.id)).toEqual(["old-project"]);
    expect(projects[0]).toEqual(expect.not.objectContaining({ payload: expect.anything() }));
    expect(fs.existsSync(workspaceProjectFile(path.join(defaultRoot, "Old Project")))).toBe(false);
  });

  it("does not scan huge legacy payloads while reading summaries", () => {
    const defaultRoot = makeTempDir();
    const legacyRoot = path.join(defaultRoot, "Huge Project");
    const dataUrl = `data:image/png;base64,${"a".repeat(96 * 1024)}`;
    writeLegacyProject(legacyRoot, {
      id: "huge-project",
      name: "Huge Project",
      payload: { image: dataUrl },
    });

    const projects = discoverLegacyProjects(defaultRoot);

    expect(projects).toEqual([expect.objectContaining({ id: "huge-project", name: "Huge Project" })]);
    expect(fs.existsSync(workspaceProjectFile(legacyRoot))).toBe(false);
    expect(fs.existsSync(path.join(legacyRoot, "assets", "generated"))).toBe(false);
  });

  it("skips malformed legacy project files instead of failing the whole discovery", () => {
    const defaultRoot = makeTempDir();
    writeLegacyProject(path.join(defaultRoot, "Good Project"), { id: "good-project" });
    fs.mkdirSync(path.join(defaultRoot, "Broken Project"), { recursive: true });
    fs.writeFileSync(path.join(defaultRoot, "Broken Project", "project.json"), "{bad json");

    const projects = discoverLegacyProjects(defaultRoot);

    expect(projects.map((project) => project.id)).toEqual(["good-project"]);
  });
});

describe("discoverLegacyProjectsOnce（列举热路径解耦：一次性发现 guard）", () => {
  beforeEach(() => {
    resetLegacyDiscoveryGuard();
  });

  it("第一次发现真正扫盘并返回结果，后续同根调用不再扫盘（O(N) fs 读只跑一次）", async () => {
    const defaultRoot = makeTempDir();
    writeLegacyProject(path.join(defaultRoot, "Old Project"), { id: "old-project" });
    const readdirSpy = vi.spyOn(fs, "readdirSync");

    const first = await discoverLegacyProjectsOnce(defaultRoot);
    const firstReaddirCalls = readdirSpy.mock.calls.length;
    const second = await discoverLegacyProjectsOnce(defaultRoot);
    const secondReaddirCalls = readdirSpy.mock.calls.length;

    expect(first.map((project) => project.id)).toEqual(["old-project"]);
    expect(firstReaddirCalls).toBeGreaterThan(0);
    // 第二次调用不应再触发根目录扫描（解耦后列举不再每次 O(N) fs 读）。
    expect(second).toEqual([]);
    expect(secondReaddirCalls).toBe(firstReaddirCalls);
    readdirSpy.mockRestore();
  });

  it("已 suppress（removed-from-library）的项目不会被一次性发现复活", async () => {
    const defaultRoot = makeTempDir();
    const projectRoot = path.join(defaultRoot, "Suppressed Project");
    writeLegacyProject(projectRoot, { id: "suppressed-id" });
    // 用户把它从库里移除：写抑制标记，且把它迁成 workspace（顶层 json 仍在）。
    suppressLegacyProjectRediscovery(projectRoot);

    const discovered = await discoverLegacyProjectsOnce(defaultRoot);

    expect(discovered.map((project) => project.id)).not.toContain("suppressed-id");
  });

  it("resetLegacyDiscoveryGuard 后允许显式重新发现（首次启动/显式同步）", async () => {
    const defaultRoot = makeTempDir();
    writeLegacyProject(path.join(defaultRoot, "Resync Project"), { id: "resync-id" });

    expect((await discoverLegacyProjectsOnce(defaultRoot)).map((p) => p.id)).toEqual(["resync-id"]);
    // 不重置：同根再调返回空（已发现过）。
    expect(await discoverLegacyProjectsOnce(defaultRoot)).toEqual([]);
    // 显式重置后：再次真正发现。
    resetLegacyDiscoveryGuard();
    expect((await discoverLegacyProjectsOnce(defaultRoot)).map((p) => p.id)).toEqual(["resync-id"]);
  });
});
