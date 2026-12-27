import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  backfillWorkspaceOrigins,
  findRecentWorkspace,
  listRecentWorkspaces,
  recentWorkspacesPath,
  bindWorkspaceLocation,
  bindWorkspaceLocationAsync,
  listRegisteredWorkspaceRoots,
  bindWorkspaceLocations,
  removeWorkspaceReference,
  type WorkspaceLocationBinding,
} from "./workspaceRegistry";
import {
  createWorkspaceProject, createWorkspaceProjectAsync, listWorkspaceProjects, readWorkspaceProject,
  type WorkspaceRepositoryDeps,
} from "./workspaceRepository";
import { workspaceProjectFile, workspaceProjectBackupFile } from "./workspacePaths";

const tempRoots: string[] = [];

afterEach(() => {
  vi.restoreAllMocks();
  for (const root of tempRoots.splice(0)) {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

function makeTempDir(name = "nomi-workspace-registry-test-"): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), name));
  tempRoots.push(dir);
  return dir;
}

function binding(id: string, rootPath: string, name = id): WorkspaceLocationBinding {
  return { id, name, rootPath };
}

function deps(): WorkspaceRepositoryDeps {
  return {
    settingsRoot: makeTempDir("nomi-workspace-repository-settings-"),
    defaultProjectsRoot: makeTempDir("nomi-workspace-repository-default-projects-"),
  };
}

describe("registry damage and creation", () => {
  it("rejects unreadable or lossy arrays before both point and batch lookups or rewrites", async () => {
    const settings = makeTempDir();
    const file = recentWorkspacesPath(settings);
    const x = { ...binding("x", makeTempDir()), lastOpenedAt: 1 };
    const y = binding("y", makeTempDir());
    const invalid = [
      Buffer.from("{}"),
      Buffer.from("[{"),
      Buffer.alloc(0),
      Buffer.alloc(80),
      Buffer.from(JSON.stringify({ version: 2, entries: [x] })),
      Buffer.from(JSON.stringify([x, { id: "bad" }])),
      Buffer.from(JSON.stringify([x, { ...x, rootPath: y.rootPath }])),
      Buffer.from(JSON.stringify([{ ...x, source: "native" }])),
      Buffer.from(JSON.stringify([{ ...x, futureField: 1 }])),
      Buffer.from(JSON.stringify([{ ...x, rootPath: "./relative" }])),
    ];
    const tornName = Buffer.from(JSON.stringify([{ ...x, name: "invalidByte" }]));
    tornName[tornName.indexOf("invalidByte")] = 0xff;
    invalid.push(tornName);
    for (const original of invalid) {
      fs.writeFileSync(file, original);
      expect(() => findRecentWorkspace(settings, x.id)).toThrow("Invalid workspace registry");
      expect(() => listRegisteredWorkspaceRoots(settings)).toThrow("Invalid workspace registry");
      await expect(bindWorkspaceLocations(settings, [y])).rejects.toThrow("Invalid workspace registry");
      await expect(removeWorkspaceReference(settings, x.id)).rejects.toThrow("Invalid workspace registry");
      expect(() => backfillWorkspaceOrigins(settings, x.rootPath)).toThrow("Invalid workspace registry");
      await expect(bindWorkspaceLocationAsync(settings, y)).rejects.toThrow("Invalid workspace registry");
      expect(fs.readFileSync(file)).toEqual(original);
    }
  });

  it("propagates a read failure even if existsSync cannot establish presence", () => {
    const settings = makeTempDir();
    const file = recentWorkspacesPath(settings);
    const original = Buffer.from("[]");
    fs.writeFileSync(file, original);
    const exists = fs.existsSync;
    const check = vi.spyOn(fs, "existsSync").mockImplementation((item) => item === file ? false : exists(item));
    const read = vi.spyOn(fs, "readFileSync").mockImplementationOnce((item) => {
      if (item !== file) throw new Error("Unexpected read");
      throw Object.assign(new Error("Registry read failed"), { code: "EIO" });
    });
    try {
      expect(() => findRecentWorkspace(settings, "x")).toThrow("Registry read failed");
    } finally {
      read.mockRestore();
      check.mockRestore();
    }
    expect(fs.readFileSync(file)).toEqual(original);
  });

  it("keeps absent, explicit empty and older source-less arrays usable without a format change", async () => {
    const settings = makeTempDir();
    const file = recentWorkspacesPath(settings);
    const root = makeTempDir();
    const x = { ...binding("x", root), lastOpenedAt: 1 };
    expect(listRecentWorkspaces(settings)).toEqual([]);
    expect(fs.existsSync(file)).toBe(false);
    fs.writeFileSync(file, "[]");
    expect(listRecentWorkspaces(settings)).toEqual([]);
    fs.writeFileSync(file, JSON.stringify([x]));
    expect(findRecentWorkspace(settings, "x")).toMatchObject(x);
    await bindWorkspaceLocationAsync(settings, { ...binding("y", makeTempDir()), origin: { source: "folder" } });
    const rows = JSON.parse(fs.readFileSync(file, "utf8"));
    expect(rows).toEqual([expect.objectContaining({ id: "y", source: "folder" }), expect.objectContaining(x)]);
    expect(rows[1]).not.toHaveProperty("source");
  });

  it("leaves no initial files in either create path while the registry is damaged", async () => {
    const d = deps();
    const file = recentWorkspacesPath(d.settingsRoot);
    const first = { rootPath: path.join(d.defaultProjectsRoot, "first"), record: { id: "x", name: "Film" } };
    const second = { rootPath: path.join(d.defaultProjectsRoot, "second"), record: { id: "y", name: "Film" } };
    for (const damaged of ["[{", "{}"]) {
      fs.writeFileSync(file, damaged);
      expect(() => createWorkspaceProject(first, d)).toThrow("Invalid workspace registry");
      await expect(createWorkspaceProjectAsync(second, d)).rejects.toThrow("Invalid workspace registry");
      expect(fs.readdirSync(d.defaultProjectsRoot)).toEqual([]);
      expect(fs.readFileSync(file, "utf8")).toBe(damaged);
      expect(fs.readdirSync(d.settingsRoot)).toEqual(["recent-workspaces.json"]);
    }
    // 模拟外部放回原件，只检查同进程可再新建，不主张自动恢复。
    fs.writeFileSync(file, "[]");
    expect(createWorkspaceProject(first, d)).toMatchObject({ id: "x" });
    await expect(createWorkspaceProjectAsync(second, d)).resolves.toMatchObject({ id: "y" });
    expect(fs.readdirSync(d.defaultProjectsRoot).sort()).toEqual(["first", "second"]);
  });

  it("reads both locations again after damaged registry bytes are put back without touching the projects", async () => {
    const d = deps();
    const roots = [path.join(d.defaultProjectsRoot, "x"), path.join(makeTempDir(), "y")];
    for (const rootPath of roots) {
      const id = path.basename(rootPath);
      await createWorkspaceProjectAsync({ rootPath, record: { id, name: id, payload: { text: id } } }, d);
    }
    const snapshot = () => roots.flatMap(root => [workspaceProjectFile(root), workspaceProjectBackupFile(root)])
      .map(file => fs.readFileSync(file));
    const before = snapshot();
    const file = recentWorkspacesPath(d.settingsRoot);
    const original = fs.readFileSync(file);
    fs.writeFileSync(file, "{}");
    await expect(async () => { await listWorkspaceProjects(d); }).rejects.toThrow("Invalid workspace registry");
    expect(fs.readFileSync(file, "utf8")).toBe("{}");
    fs.writeFileSync(file, original);
    await createWorkspaceProjectAsync({ rootPath: path.join(d.defaultProjectsRoot, "z"), record: { id: "z", name: "z" } }, d);
    expect((await listWorkspaceProjects(d)).map(e => e.id).sort()).toEqual(["x", "y", "z"]);
    expect(readWorkspaceProject("y", d)?.payload).toMatchObject({ text: "y" });
    expect(snapshot()).toEqual(before);
  });

  it("will not allocate a second empty root for a registered id while the original is unavailable", async () => {
    const d = deps();
    const original = path.join(d.defaultProjectsRoot, "original");
    const copy = path.join(d.defaultProjectsRoot, "copy");
    const record = { id: "x", name: "Film" };
    createWorkspaceProject({ rootPath: original, record }, d);
    const registry = recentWorkspacesPath(d.settingsRoot);
    const bytes = fs.readFileSync(registry);
    fs.renameSync(original, path.join(d.defaultProjectsRoot, "moved"));
    await expect(createWorkspaceProjectAsync({ rootPath: copy, record }, d)).rejects.toThrow("Workspace id is already registered");
    expect(fs.existsSync(copy)).toBe(false);
    expect(fs.readFileSync(registry)).toEqual(bytes);
  });
});

describe("registry exclusive access", () => {
  function seeded() {
    const root = makeTempDir();
    const file = recentWorkspacesPath(root);
    bindWorkspaceLocation(root, binding("kept", root));
    return { root, file, lock: file + ".lock", before: fs.readFileSync(file) };
  }

  it("does not treat a vanished registry on retry as a first launch", async () => {
    const { root, file, before } = seeded();
    fs.writeFileSync(file, "{}");
    expect(() => listRegisteredWorkspaceRoots(root)).toThrow();
    fs.unlinkSync(file);
    expect(() => bindWorkspaceLocation(root, binding("new", root))).toThrow();
    await expect(bindWorkspaceLocationAsync(root, binding("new", root))).rejects.toThrow();
    expect(fs.existsSync(file)).toBe(false);
    fs.writeFileSync(file, before);
    await bindWorkspaceLocationAsync(root, binding("new", root));
    expect([...listRegisteredWorkspaceRoots(root).keys()].sort()).toEqual(["kept", "new"]);
  });

  it.each(["sync", "async"])("never writes after a failed lock acquisition (%s)", async mode => {
    const { root, lock, file, before } = seeded();
    const failure = Object.assign(new Error("lock unavailable"), { code: "EIO" });
    const next = binding("new", root);
    if (mode === "sync") {
      const mkdir = fs.mkdirSync.bind(fs);
      vi.spyOn(fs, "mkdirSync").mockImplementation(((target, options) => {
        if (target === lock) throw failure;
        return mkdir(target, options);
      }) as typeof fs.mkdirSync);
      expect(() => bindWorkspaceLocation(root, next)).toThrow(failure);
    } else {
      const mkdir = fsp.mkdir.bind(fsp);
      vi.spyOn(fsp, "mkdir").mockImplementation((async (target, options) => {
        if (target === lock) throw failure;
        return mkdir(target, options);
      }) as typeof fsp.mkdir);
      await expect(bindWorkspaceLocationAsync(root, next)).rejects.toBe(failure);
    }
    expect(fs.readFileSync(file)).toEqual(before);
    expect(fs.existsSync(lock)).toBe(false);
  });

  it.each(["sync", "async"])("never steals a slow or legacy directory lock (%s)", async mode => {
    const { root, lock, file, before } = seeded();
    fs.mkdirSync(lock);
    const held = fs.statSync(lock, { bigint: true });
    const next = binding("new", root);
    if (mode === "sync") expect(() => bindWorkspaceLocation(root, next)).toThrow(/busy/i);
    else await expect(bindWorkspaceLocationAsync(root, next)).rejects.toThrow(/busy/i);
    expect(fs.statSync(lock, { bigint: true }).ino).toBe(held.ino);
    expect(fs.readFileSync(file)).toEqual(before);
    fs.rmdirSync(lock);
    await bindWorkspaceLocationAsync(root, next);
    expect(listRegisteredWorkspaceRoots(root).size).toBe(2);
  });

  it.each(["sync", "async"])("reports the original failure when releasing also fails, or the release failure alone (%s)", async mode => {
    for (const failRead of [true, false]) {
      const { root, file, lock, before } = seeded();
      const readFailure = Object.assign(new Error("registry read failed"), { code: "EIO" });
      const releaseFailure = Object.assign(new Error("registry release failed"), { code: "EIO" });
      const target = binding("published", root);
      const expected = failRead ? readFailure : releaseFailure;
      if (mode === "sync") {
        if (failRead) vi.spyOn(fs, "readFileSync").mockImplementationOnce(() => { throw readFailure; });
        const release = vi.spyOn(fs, "rmdirSync").mockImplementationOnce(() => { throw releaseFailure; });
        let caught: unknown;
        try { bindWorkspaceLocation(root, target); } catch (error) { caught = error; }
        expect(caught).toBe(expected);
        expect(release).toHaveBeenCalledExactlyOnceWith(lock);
      } else {
        if (failRead) vi.spyOn(fsp, "readFile").mockRejectedValueOnce(readFailure);
        const release = vi.spyOn(fsp, "rmdir").mockRejectedValueOnce(releaseFailure);
        await expect(bindWorkspaceLocationAsync(root, target)).rejects.toBe(expected);
        expect(release).toHaveBeenCalledExactlyOnceWith(lock);
      }
      vi.restoreAllMocks();
      expect(fs.existsSync(lock)).toBe(true);
      if (failRead) expect(fs.readFileSync(file)).toEqual(before);
      else expect(listRegisteredWorkspaceRoots(root).has("published")).toBe(true);
      fs.rmdirSync(lock);
      await bindWorkspaceLocationAsync(root, binding("after", root));
      expect(listRegisteredWorkspaceRoots(root).has("after")).toBe(true);
    }
  });

  it("does not remove a successor's directory on a sharing retry", () => {
    const { root, lock } = seeded();
    vi.spyOn(fs, "rmdirSync").mockImplementationOnce(target => {
      expect(target).toBe(lock);
      fs.renameSync(lock, lock + ".previous");
      fs.mkdirSync(lock);
      throw Object.assign(new Error("sharing conflict"), { code: "EPERM" });
    });
    expect(() => bindWorkspaceLocation(root, binding("published", root))).toThrow(/lock changed/i);
    expect(fs.readdirSync(lock)).toEqual([]);
    expect([...listRegisteredWorkspaceRoots(root).keys()].sort()).toEqual(["kept", "published"]);
  });

  it("does not borrow an already released asynchronous lock", async () => {
    const { root, lock } = seeded();
    const remove = fsp.rmdir.bind(fsp);
    let outcome: unknown;
    vi.spyOn(fsp, "rmdir").mockImplementationOnce(async target => {
      await remove(target);
      fs.mkdirSync(lock);
      try { bindWorkspaceLocation(root, binding("unlocked", root)); }
      catch (error) { outcome = error; }
    });
    await bindWorkspaceLocationAsync(root, binding("async", root));
    expect(outcome).toMatchObject({ message: expect.stringMatching(/busy/i) });
    expect(fs.existsSync(lock)).toBe(true);
    expect([...listRegisteredWorkspaceRoots(root).keys()].sort()).toEqual(["async", "kept"]);
  });
});
