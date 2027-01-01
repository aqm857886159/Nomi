import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({
  app: {
    getPath: (name: string) => {
      const dir = path.join(os.tmpdir(), `electron-${name}`);
      fs.mkdirSync(dir, { recursive: true });
      return dir;
    },
    getAppPath: () => process.cwd(),
  },
}));

import { createProject, projectDirById, readProject, saveProjectCopy } from "./repository";
import { workspaceProjectFile } from "../workspace/workspacePaths";
import { localAssetUrl } from "../assets/assetPaths";

describe("saveProjectCopy（另存一份）", () => {
  const roots: string[] = [];
  beforeEach(() => {
    for (const name of ["NOMI_PROJECTS_DIR", "NOMI_SETTINGS_DIR"]) {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nomi-copy-"));
      roots.push(dir);
      vi.stubEnv(name, dir);
    }
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    for (const dir of roots.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
  });

  it("把没存上的内容连同素材另立一个项目，原项目的清单一个字节不动", async () => {
    const original = createProject({ name: "片子" });
    const root = projectDirById(original.id)!;
    fs.mkdirSync(path.join(root, "assets"), { recursive: true });
    fs.writeFileSync(path.join(root, "assets", "ref.png"), "picture");
    const before = fs.readFileSync(workspaceProjectFile(root));

    const url = localAssetUrl(original.id, "assets/ref.png");
    const copy = await saveProjectCopy(original.id, original.name, { note: "never reached disk", url });

    expect(copy.id).not.toBe(original.id);
    expect(readProject(copy.id)).toMatchObject({ payload: { note: "never reached disk", url: localAssetUrl(copy.id, "assets/ref.png") } });
    expect(fs.readFileSync(path.join(projectDirById(copy.id)!, "assets", "ref.png"), "utf8")).toBe("picture");
    expect(fs.readFileSync(workspaceProjectFile(root))).toEqual(before);
  });

  it("盘放不下整个素材库时只带用到的，并说清落下几个；原项目不动", async () => {
    const original = createProject({ name: "片子" });
    const root = projectDirById(original.id)!;
    fs.mkdirSync(path.join(root, "assets"), { recursive: true });
    fs.writeFileSync(path.join(root, "assets", "used.png"), "picture");
    fs.writeFileSync(path.join(root, "assets", "unused.png"), Buffer.alloc(1_000_000));
    const before = fs.readFileSync(workspaceProjectFile(root));
    const disk = await fs.promises.statfs(root);
    vi.spyOn(fs.promises, "statfs").mockResolvedValue({ ...disk, bsize: 1, bavail: 500_000 });

    const copy = await saveProjectCopy(original.id, "片子 副本", { url: localAssetUrl(original.id, "assets/used.png") });

    expect(copy).toMatchObject({ name: "片子 副本", omitted: 1 });
    expect(fs.readdirSync(path.join(projectDirById(copy.id)!, "assets")).filter((name) => name.endsWith(".png"))).toEqual(["used.png"]);
    expect(fs.existsSync(path.join(root, "assets", "unused.png"))).toBe(true);
    expect(fs.readFileSync(workspaceProjectFile(root))).toEqual(before);
    vi.restoreAllMocks();
  });
});
