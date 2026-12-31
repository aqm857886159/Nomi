import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildWorld, type World } from "../../tests/world";
import { findSavedLink } from "./projectAssetSavedLinks";
import { projectDirById } from "../projects/repository";
import { projectCacheFile } from "./projectCacheFile";

let world: World;
let restore: () => void;
let projectId = "";

beforeEach(() => {
  world = buildWorld({ builtinSeeds: false, projects: [{ name: "cache", payload: {} }] });
  restore = world.activate();
  projectId = (world.projects[0] as { id: string }).id;
});
afterEach(() => {
  restore();
  world.cleanup();
});

const make = (sourceUrl: string, recipe: string[], text: string | null = "bytes") =>
  projectCacheFile({ projectId, bucket: "filmstrip", sourceUrl, recipe, produce: async () => (text === null ? null : Buffer.from(text)) });

// 回归锁：缓存（可重建的中间产物）绝不能落进 assets/ ——
// listProjectAssets 递归扫 assets/ 整棵树，落那里就会污染用户素材库
// （胶片条曾以 26:1 长条身份涌进素材库，把真素材挤成细线，看着像空的）。
describe("projectCacheFile", () => {
  it("落在 .nomi/cache/<bucket>/，返回 nomi-local 地址，不碰 assets/", async () => {
    const file = (await make("https://cdn.example/a.mp4", ["r"]))!;
    expect(file.url.startsWith(`nomi-local://asset/${projectId}/.nomi/cache/filmstrip/`)).toBe(true);
    expect(fs.readFileSync(file.absolutePath, "utf8")).toBe("bytes");
    expect(file.absolutePath.split(path.sep)).not.toContain("assets");
  });

  it("做法变了是另一份，同一素材的旧份清掉；别的素材不动", async () => {
    const other = (await make("https://cdn.example/b.mp4", ["r"]))!;
    const old = (await make("https://cdn.example/a.mp4", ["16 格"]))!;
    const next = (await make("https://cdn.example/a.mp4", ["20 格"]))!;
    expect(next.absolutePath).not.toBe(old.absolutePath);
    expect(fs.existsSync(old.absolutePath)).toBe(false);
    expect(fs.existsSync(other.absolutePath)).toBe(true);
  });

  it("做不出来就什么都不写，旧的那份也不删", async () => {
    const old = (await make("https://cdn.example/a.mp4", ["1"]))!;
    expect(await make("https://cdn.example/a.mp4", ["2"], null)).toBeNull();
    expect(fs.readdirSync(path.dirname(old.absolutePath))).toEqual([path.basename(old.absolutePath)]);
  });
});

it("versions a saved HTTP source using the actual local file", async () => {
  const url = "https://cdn.example/remote.mp4";
  const file = path.join(projectDirById(projectId)!, "assets", "generated", "local.mp4");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, "first");
  fs.writeFileSync(file + ".meta", JSON.stringify({ kind: "generated", originalUrl: url }));
  const first = await make(url, ["poster"]);
  fs.appendFileSync(file, "changed");
  expect((await make(url, ["poster"]))?.url).not.toBe(first?.url);
});

it("shares a scan within a project without blocking unrelated projects", async () => {
  const scan = (root: string) => findSavedLink(root, "url", "video", { root } as Parameters<typeof findSavedLink>[3]);
  let release!: () => void;
  const blocked = new Promise<never[]>(resolve => { release = () => resolve([]); });
  const read = vi.spyOn(fs.promises, "readdir").mockImplementationOnce(() => blocked).mockResolvedValue([]);
  const first = scan("slow");
  try {
    await vi.waitFor(() => expect(read).toHaveBeenCalledOnce());
    const same = scan("slow");
    const queued = scan("slow");
    const other = scan("fast");
    await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(2));
    expect(read.mock.calls[1][0]).toContain("fast");
    release();
    await Promise.all([first, same, queued, other]);
    expect(read).toHaveBeenCalledTimes(3);
  } finally { release(); read.mockRestore(); }
});
