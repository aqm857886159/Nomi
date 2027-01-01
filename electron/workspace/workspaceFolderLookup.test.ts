import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { IpcMainInvokeEvent } from "electron";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanupTestTemp, makeTempDir } from "../../scripts/_test-temp.mjs";

const mocks = vi.hoisted(() => ({
  handlers: new Map<string, (event: IpcMainInvokeEvent, payload?: unknown) => Promise<unknown>>(),
  openedPaths: [] as string[],
  openFolderFailure: null as string | Error | null,
  shownItems: [] as string[],
  trashed: [] as string[],
  issuedWindowProject: null as null | { binding: { projectId: string }; assertCurrent: () => void },
}));

vi.mock("electron", () => ({
  ipcMain: {
    handle: (channel: string, handler: (event: IpcMainInvokeEvent, payload?: unknown) => Promise<unknown>) => {
      mocks.handlers.set(channel, handler);
    },
  },
  shell: {
    openPath: (target: string) => {
      mocks.openedPaths.push(target);
      if (mocks.openFolderFailure instanceof Error) {
        const failed = Promise.reject(mocks.openFolderFailure);
        void failed.catch(() => undefined);
        return failed;
      }
      return Promise.resolve(mocks.openFolderFailure ?? "");
    },
    showItemInFolder: (target: string) => {
      mocks.shownItems.push(target);
    },
    trashItem: async (target: string) => {
      mocks.trashed.push(target);
      fs.rmSync(target, { force: true });
    },
  },
}));
vi.mock("../ipcSenderGuard", () => ({
  assertTrustedSender: () => undefined,
  assertTrustedUiSender: () => undefined,
}));
vi.mock("../capabilityCore/rendererBridge", () => ({ requestRenderer: vi.fn() }));
vi.mock("../assets/assetEvents", () => ({ broadcastAssetsUpdated: vi.fn() }));
vi.mock("../browser/overlay/browserViewOverlay", () => ({ getOwnerWindowForSender: () => ({}) }));
vi.mock("../assets/windowProjectCapture", () => ({ issueWindowProject: () => mocks.issuedWindowProject }));

import { projectDirById } from "../projects/repository";
import { registerBrowserPromptExtractionSettingsIpc } from "../browser/settings/browserPromptExtractionSettings";
import { legacyProjectFile } from "./legacyProjectMigration";
import { registerWorkspaceFileDeleteIpc } from "./workspaceFileDelete";
import { registerWorkspaceFolderIpc } from "./workspaceFolderIpc";
import { withWorkspaceManifestStagedTransaction } from "./workspaceManifestTransaction";
import { workspaceNomiDir } from "./workspacePaths";
import { createWorkspaceProject } from "./workspaceRepository";
import { registerWorkspaceSyncIpc } from "./workspaceSyncIpc";

const event = { sender: {} } as IpcMainInvokeEvent;
const tempDirs: string[] = [];
const SAMPLE = path.resolve("tests/fixtures/old-user-data/projects/v0.24.1-storyboard/project/.nomi/project.json");
const { payload: samplePayload } = JSON.parse(fs.readFileSync(SAMPLE, "utf8")) as { payload: unknown };

function fingerprintTree(root: string): Array<[string, string]> {
  const rows: Array<[string, string]> = [];
  const walk = (dir: string): void => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (entry.isFile()) {
        const rel = path.relative(root, full).split(path.sep).join("/");
        const sha = crypto.createHash("sha256").update(fs.readFileSync(full)).digest("hex");
        rows.push([rel, sha]);
      }
    }
  };
  walk(root);
  return rows.sort(([a], [b]) => a.localeCompare(b));
}

function setupEnv(): { base: string; settingsRoot: string; defaultProjectsRoot: string } {
  const base = makeTempDir("nomi-folder-lookup-");
  tempDirs.push(base);
  const settingsRoot = path.join(base, "settings");
  const defaultProjectsRoot = path.join(base, "projects");
  fs.mkdirSync(settingsRoot, { recursive: true });
  fs.mkdirSync(defaultProjectsRoot, { recursive: true });
  vi.stubEnv("NOMI_SETTINGS_DIR", settingsRoot);
  vi.stubEnv("NOMI_PROJECTS_DIR", defaultProjectsRoot);
  return { base, settingsRoot, defaultProjectsRoot };
}

beforeEach(() => {
  mocks.handlers.clear();
  mocks.openedPaths.length = 0;
  mocks.openFolderFailure = null;
  mocks.shownItems.length = 0;
  mocks.trashed.length = 0;
  mocks.issuedWindowProject = null;
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  for (const dir of tempDirs.splice(0)) cleanupTestTemp(dir);
});

describe("存 2：坏项目、未登记老项目与缺失目录的目录定位", () => {
  it("坏项目（.nomi/project.json 损坏）：打开项目文件夹与重新检查均可用，且目录内每个文件字节指纹不变", async () => {
    const { settingsRoot, defaultProjectsRoot } = setupEnv();
    const rootPath = path.join(defaultProjectsRoot, "broken-film");
    const created = createWorkspaceProject(
      { rootPath, origin: { source: "native", nativeRootPath: defaultProjectsRoot }, record: { name: "坏片测试", payload: { shots: [] } } },
      { settingsRoot, defaultProjectsRoot },
    );
    await withWorkspaceManifestStagedTransaction(rootPath, (tx) => tx.writeFile(tx.manifestPath, Buffer.from("{ broken json")));
    const before = fingerprintTree(rootPath);

    registerWorkspaceFolderIpc();
    registerWorkspaceSyncIpc();

    const revealFolder = mocks.handlers.get("nomi:workspace:reveal-project-folder")!;
    await expect(revealFolder(event, { projectId: created.id })).resolves.toEqual({ ok: true });
    expect(mocks.openedPaths).toEqual([path.resolve(rootPath)]);

    const syncInspect = mocks.handlers.get("nomi:workspace:sync-inspect")!;
    const inspection = await syncInspect(event, { projectId: created.id, adopt: true });
    expect(inspection).toMatchObject({ status: "corrupt-manifest", manifestExists: true });
    expect(fingerprintTree(rootPath)).toEqual(before);
  });

  it.each(["resolved error", "rejected promise"])("propagates shell failure for a registered project folder (%s)", async (failure) => {
    const { settingsRoot, defaultProjectsRoot } = setupEnv();
    const rootPath = path.join(defaultProjectsRoot, "broken-film");
    const created = createWorkspaceProject(
      { rootPath, origin: { source: "native", nativeRootPath: defaultProjectsRoot }, record: { name: "Broken film", payload: {} } },
      { settingsRoot, defaultProjectsRoot },
    );
    await withWorkspaceManifestStagedTransaction(rootPath, (tx) => tx.writeFile(tx.manifestPath, Buffer.from("{ broken json")));
    const systemError = `Unable to open ${rootPath}`;
    mocks.openFolderFailure = failure === "resolved error" ? systemError : new Error(systemError);
    registerWorkspaceFolderIpc();

    const revealFolder = mocks.handlers.get("nomi:workspace:reveal-project-folder")!;
    await expect(revealFolder(event, { projectId: created.id })).rejects.toThrow(/^Unable to open project folder$/);
    expect(mocks.openedPaths).toEqual([path.resolve(rootPath)]);
  });

  it("没登记的老项目（根目录只有旧 project.json）：列文件、定位文件、打开目录、读设置与删素材都能用，只读操作不改一字节", async () => {
    const { defaultProjectsRoot } = setupEnv();
    const legacyId = "legacy-project-unregistered-1";
    const legacyDir = path.join(defaultProjectsRoot, "old-film");
    fs.mkdirSync(path.join(legacyDir, "assets", "imported"), { recursive: true });
    await withWorkspaceManifestStagedTransaction(legacyDir, (tx) => {
      tx.replaceJson(path.join(tx.canonicalRootPath, path.basename(legacyProjectFile(legacyDir))), {
        id: legacyId,
        name: "老项目",
        version: 1,
        createdAt: 1000,
        updatedAt: 1000,
        savedAt: 1000,
        revision: 1,
        payload: samplePayload,
      });
    });
    fs.rmSync(workspaceNomiDir(legacyDir), { recursive: true });
    fs.writeFileSync(path.join(legacyDir, "assets", "imported", "clip.png"), "png-bytes");
    const before = fingerprintTree(legacyDir);

    registerWorkspaceFolderIpc();
    const listFiles = mocks.handlers.get("nomi:workspace:list-files")!;
    const listed = await listFiles(event, { projectId: legacyId }) as { items: Array<{ name: string }> };
    expect(listed.items.some((item) => item.name === "assets")).toBe(true);

    const revealFile = mocks.handlers.get("nomi:workspace:reveal-file")!;
    await expect(revealFile(event, { projectId: legacyId, relativePath: "assets/imported/clip.png" })).resolves.toEqual({ ok: true });
    expect(mocks.shownItems).toEqual([path.join(legacyDir, "assets", "imported", "clip.png")]);

    const revealFolder = mocks.handlers.get("nomi:workspace:reveal-project-folder")!;
    await expect(revealFolder(event, { projectId: legacyId })).resolves.toEqual({ ok: true });
    expect(mocks.openedPaths).toEqual([path.resolve(legacyDir)]);

    // 列文件、定位文件、打开目录后，老项目目录内每个文件一个字节不变。
    expect(fingerprintTree(legacyDir)).toEqual(before);

    mocks.issuedWindowProject = { binding: { projectId: legacyId }, assertCurrent: () => undefined };
    registerBrowserPromptExtractionSettingsIpc();
    const readSettings = mocks.handlers.get("browser:prompt-extraction-settings:read")!;
    await expect(readSettings(event)).resolves.toEqual({ ok: true, settings: null });

    registerWorkspaceFileDeleteIpc({ resolveProjectDir: projectDirById, childWindowProject: () => undefined });
    const deleteFiles = mocks.handlers.get("nomi:workspace:delete-files")!;
    await expect(deleteFiles(event, { projectId: legacyId, relativePaths: ["assets/imported/clip.png"] })).resolves.toEqual({
      ok: true,
      deletedCount: 1,
      failedCount: 0,
    });
    expect(mocks.trashed).toEqual([path.join(legacyDir, "assets", "imported", "clip.png")]);
  });

  it("文件夹已经没了的已登记项目：打开目录与重新检查均报 Project folder is unavailable", async () => {
    const { settingsRoot, defaultProjectsRoot } = setupEnv();
    const rootPath = path.join(defaultProjectsRoot, "gone-film");
    const created = createWorkspaceProject(
      { rootPath, origin: { source: "native", nativeRootPath: defaultProjectsRoot }, record: { name: "消失的片", payload: {} } },
      { settingsRoot, defaultProjectsRoot },
    );
    fs.rmSync(rootPath, { recursive: true, force: true });

    registerWorkspaceFolderIpc();
    registerWorkspaceSyncIpc();

    const revealFolder = mocks.handlers.get("nomi:workspace:reveal-project-folder")!;
    await expect(revealFolder(event, { projectId: created.id })).rejects.toThrow("Project folder is unavailable");
    expect(mocks.openedPaths).toEqual([]);

    const syncInspect = mocks.handlers.get("nomi:workspace:sync-inspect")!;
    await expect(syncInspect(event, { projectId: created.id, adopt: true })).rejects.toThrow("Project folder is unavailable");
  });
});
