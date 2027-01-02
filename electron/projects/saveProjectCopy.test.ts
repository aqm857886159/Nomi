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

/** 临时盘分不分大小写：分的话两个名字撞不到一起。 */
const caseSensitiveDisk = (() => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nomi-case-"));
  fs.writeFileSync(path.join(dir, "a"), "");
  const sensitive = !fs.existsSync(path.join(dir, "A"));
  fs.rmSync(dir, { recursive: true, force: true });
  return sensitive;
})();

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

  // 读不了的素材（被占用、没权限）不能把最后一条出路堵死。chmod 在 Windows 和 root 下拦不住读。
  it.skipIf(process.platform === "win32" || process.getuid?.() === 0)("坏一个素材照样另存：用到的仍指原位置，没带上几个照实报", async () => {
    const original = createProject({ name: "片子" });
    const root = projectDirById(original.id)!;
    fs.mkdirSync(path.join(root, "assets"), { recursive: true });
    for (const name of ["good.png", "used-locked.png", "spare-locked.png"]) fs.writeFileSync(path.join(root, "assets", name), name);
    for (const name of ["used-locked.png", "spare-locked.png"]) fs.chmodSync(path.join(root, "assets", name), 0o000);
    const good = localAssetUrl(original.id, "assets/good.png"), locked = localAssetUrl(original.id, "assets/used-locked.png");

    const copy = await saveProjectCopy(original.id, "片子 副本", { good, locked });

    expect(copy.omitted).toBe(2);
    expect(readProject(copy.id)).toMatchObject({ payload: { good: localAssetUrl(copy.id, "assets/good.png"), locked } });
    expect(fs.readdirSync(path.join(projectDirById(copy.id)!, "assets")).filter((name) => name.endsWith(".png"))).toEqual(["good.png"]);
  });


  // 原盘分大小写、新盘不分时两个名字落成一个文件；不分大小写的盘上用两种写法引用同一个文件就能走到。
  it.skipIf(caseSensitiveDisk)("两个名字在新盘上撞成一个：先复制好的那张不许删", async () => {
    const original = createProject({ name: "片子" });
    const root = projectDirById(original.id)!;
    fs.mkdirSync(path.join(root, "assets"), { recursive: true });
    fs.writeFileSync(path.join(root, "assets", "a.png"), "picture");

    const copy = await saveProjectCopy(original.id, "片子 副本", {
      lower: localAssetUrl(original.id, "assets/a.png"), upper: localAssetUrl(original.id, "assets/A.png"),
    });

    expect(copy.omitted).toBe(1);
    expect(fs.readFileSync(path.join(projectDirById(copy.id)!, "assets", "a.png"), "utf8")).toBe("picture");
  });

  // 探不出在不在（没权限、盘出错）不等于没了：没带上要数进去。这里用自己指向自己的链接造。
  it.skipIf(process.platform === "win32")("说不准的素材算进没带上", async () => {
    const original = createProject({ name: "片子" });
    const root = projectDirById(original.id)!;
    fs.mkdirSync(path.join(root, "assets"), { recursive: true });
    fs.symlinkSync("loop.png", path.join(root, "assets", "loop.png"));

    const copy = await saveProjectCopy(original.id, "片子 副本", { url: localAssetUrl(original.id, "assets/loop.png") });

    expect(copy.omitted).toBe(1);
  });
});
