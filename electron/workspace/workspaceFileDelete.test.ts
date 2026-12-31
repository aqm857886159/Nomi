import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  handlers: new Map<string, (event: unknown, payload: unknown) => Promise<unknown>>(),
  trashed: [] as string[],
  broadcast: vi.fn(),
  relay: vi.fn(),
  mainOnly: vi.fn(),
  afterTrash: vi.fn(),
}));

vi.mock("electron", () => ({
  ipcMain: { handle: (channel: string, handler: (event: unknown, payload: unknown) => Promise<unknown>) => mocks.handlers.set(channel, handler) },
  shell: {
    trashItem: async (target: string) => {
      mocks.trashed.push(target);
      fs.rmSync(target, { force: true });
      mocks.afterTrash();
    },
  },
}));
vi.mock("../ipcSenderGuard", () => ({ assertTrustedUiSender: () => undefined, assertTrustedSender: mocks.mainOnly }));
vi.mock("../capabilityCore/rendererBridge", () => ({ requestRenderer: mocks.relay }));
vi.mock("../assets/assetEvents", () => ({ broadcastAssetsUpdated: mocks.broadcast }));

import { registerWorkspaceFileDeleteIpc } from "./workspaceFileDelete";
import { projectDirById, readProjectAsync } from "../projects/repository";
import { createWorkspaceProjectAsync } from "./workspaceRepository";
import { restoreProjectBackup } from "../../tests/world/replicateProject";

const roots: string[] = [];

function projectRoot(files: string[]): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "nomi-workspace-file-delete-test-"));
  roots.push(root);
  for (const relativePath of files) {
    fs.mkdirSync(path.dirname(path.join(root, relativePath)), { recursive: true });
    fs.writeFileSync(path.join(root, relativePath), "x");
  }
  return root;
}

function deleteFiles(root: string, relativePaths: string[]): Promise<unknown> {
  registerWorkspaceFileDeleteIpc({ resolveProjectDir: () => root, childWindowProject: () => undefined });
  const handler = mocks.handlers.get("nomi:workspace:delete-files");
  if (!handler) throw new Error("delete-files handler was not registered");
  return handler({ sender: {} }, { projectId: "p1", relativePaths });
}

beforeEach(() => {
  mocks.handlers.clear();
  mocks.trashed.length = 0;
  mocks.broadcast.mockReset();
  mocks.relay.mockReset();
  mocks.mainOnly.mockReset();
  mocks.afterTrash.mockReset();
  vi.stubEnv("NOMI_SETTINGS_DIR", projectRoot([]));
});

afterEach(() => {
  vi.unstubAllEnvs();
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

async function nativePicture() {
  const base = fs.realpathSync(projectRoot([]));
  const settingsRoot = path.join(base, "settings");
  const defaultProjectsRoot = path.join(base, "native");
  vi.stubEnv("NOMI_SETTINGS_DIR", settingsRoot);
  vi.stubEnv("NOMI_PROJECTS_DIR", defaultProjectsRoot);
  const rootPath = path.join(defaultProjectsRoot, "春天");
  const { id } = await createWorkspaceProjectAsync({
    rootPath, origin: { source: "native", nativeRootPath: defaultProjectsRoot },
    record: { name: "春天", payload: { cut: 1 } },
  }, { settingsRoot, defaultProjectsRoot });
  const relative = "assets/imported/frame.png";
  const image = path.join(rootPath, relative);
  const sidecar = image + ".meta";
  const write = (label: string) => {
    fs.mkdirSync(path.dirname(image), { recursive: true });
    fs.writeFileSync(image, label);
    fs.writeFileSync(sidecar, label + "-meta");
  };
  write("original");
  const restore = () => {
    const moved = path.join(base, "移走的原件");
    fs.renameSync(rootPath, moved);
    restoreProjectBackup(moved, rootPath);
    write("restored");
  };
  registerWorkspaceFileDeleteIpc({ resolveProjectDir: projectDirById, childWindowProject: () => undefined });
  const remove = () => mocks.handlers.get("nomi:workspace:delete-files")!({ sender: {} }, { projectId: id, relativePaths: [relative] });
  const contents = () => [image, sidecar].map(file => fs.readFileSync(file, "utf8"));
  return { id, rootPath, image, sidecar, restore, remove, contents };
}

describe("workspace delete-files", () => {
  it("trashes a registered original image and sidecar through the project reader", async () => {
    const f = await nativePicture();
    await expect(f.remove()).resolves.toEqual({ ok: true, deletedCount: 1, failedCount: 0 });
    expect(mocks.trashed).toEqual([f.image, f.sidecar]);
  });

  it("does not trash a restored preview even when its project and relative path still match", async () => {
    const f = await nativePicture();
    f.restore();
    await expect(readProjectAsync(f.id)).resolves.toMatchObject({ id: f.id, lastKnownRootPath: f.rootPath });
    await expect(f.remove()).resolves.toEqual({ ok: false, deletedCount: 0, failedCount: 1 });
    expect(mocks.trashed).toEqual([]);
    expect(mocks.broadcast).not.toHaveBeenCalled();
    expect(f.contents()).toEqual(["restored", "restored-meta"]);
  });

  it("does not trash a restored preview's sidecar if the folder changes during trash", async () => {
    const f = await nativePicture();
    mocks.afterTrash.mockImplementationOnce(f.restore);
    await f.remove();
    expect(mocks.trashed).toEqual([f.image]);
    expect(f.contents()).toEqual(["restored", "restored-meta"]);
  });

  it("keeps a restored sidecar if the trash call for the original sidecar fails", async () => {
    const f = await nativePicture();
    mocks.afterTrash.mockImplementationOnce(() => undefined).mockImplementationOnce(() => {
      f.restore();
      throw new Error("Lost trash receipt");
    });
    await f.remove();
    expect(mocks.trashed).toEqual([f.image, f.sidecar]);
    expect(f.contents()).toEqual(["restored", "restored-meta"]);
  });

  it("trashes the file with its sidecar and tells every list the project's assets changed", async () => {
    const root = projectRoot(["assets/imported/a.png", "assets/imported/a.png.meta"]);

    await expect(deleteFiles(root, ["assets/imported/a.png"])).resolves.toEqual({ ok: true, deletedCount: 1, failedCount: 0 });

    expect(mocks.trashed).toEqual([
      path.join(root, "assets", "imported", "a.png"),
      path.join(root, "assets", "imported", "a.png.meta"),
    ]);
    // 删除和写入走同一个信号：素材库两个页签与「所有项目」清单都靠它刷新，调用方不必各自手动重拉。
    expect(mocks.broadcast).toHaveBeenCalledTimes(1);
    expect(mocks.broadcast).toHaveBeenCalledWith("p1");
  });

  it("does not announce a change when nothing was deleted", async () => {
    const root = projectRoot([]);

    await expect(deleteFiles(root, ["assets/imported/missing.png"])).resolves.toEqual({ ok: false, deletedCount: 0, failedCount: 1 });

    expect(mocks.broadcast).not.toHaveBeenCalled();
  });
});


describe('child UI deletion command', () => {
  const binding = { projectId: 'p1' } as never
  it('relays to the main renderer command and preserves its reference-protection receipt', async () => {
    const assertCurrent = vi.fn()
    const kept = [{ removedResultCount: 0, deletedFileCount: 0, failedFileCount: 0, deferredFileCount: 0, keptInUseCount: 1 }]
    mocks.relay.mockResolvedValue(kept)
    registerWorkspaceFileDeleteIpc({ resolveProjectDir: () => null, childWindowProject: () => ({ binding, assertCurrent, surfaceBinding: {} as never }) })
    const command = mocks.handlers.get('nomi:workspace:delete-assets')!
    await expect(command({ sender: {} }, { projectId: 'p1', relativePaths: ['assets/a.jpg'] })).resolves.toEqual(kept)
    expect(assertCurrent).toHaveBeenCalledOnce()
    expect(mocks.relay).toHaveBeenCalledWith('assets.delete-files', { projectId: 'p1', relativePaths: ['assets/a.jpg'], projectBinding: binding }, 30_000)
    expect(mocks.trashed).toEqual([])
  })
  it('refuses a child naming a different project before any relay or disk action', async () => {
    registerWorkspaceFileDeleteIpc({ resolveProjectDir: () => null, childWindowProject: () => ({ binding, assertCurrent: vi.fn(), surfaceBinding: {} as never }) })
    await expect(mocks.handlers.get('nomi:workspace:delete-assets')!({ sender: {} }, { projectId: 'other', relativePaths: ['assets/a.jpg'] })).rejects.toThrow('project_binding_stale')
    expect(mocks.relay).not.toHaveBeenCalled()
  })
  it('refuses a child whose parent project epoch has expired', async () => {
    registerWorkspaceFileDeleteIpc({ resolveProjectDir: () => null, childWindowProject: () => ({ binding, assertCurrent: () => { throw new Error('project_binding_stale') }, surfaceBinding: {} as never }) })
    await expect(mocks.handlers.get('nomi:workspace:delete-assets')!({ sender: {} }, { projectId: 'p1', relativePaths: ['assets/a.jpg'] })).rejects.toThrow('project_binding_stale')
    expect(mocks.relay).not.toHaveBeenCalled()
  })
  it('the raw trash endpoint enforces main-window trust', async () => {
    mocks.mainOnly.mockImplementation(() => { throw new Error('untrusted child') })
    await expect(deleteFiles(projectRoot(['assets/a.jpg']), ['assets/a.jpg'])).rejects.toThrow('untrusted child')
    expect(mocks.trashed).toEqual([])
  })
})
