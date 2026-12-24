import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
vi.mock("electron", () => ({ app: { isPackaged: false, getPath: () => "/nonexistent", getAppPath: () => process.cwd(), getName: () => "Nomi", getVersion: () => "0.25.1", on: () => undefined } }));
import { seedOldUserData, type World } from "../../tests/world";
import { absolutePathFromLocalAssetUrl } from "../assets/localAssetFile";
import { listProjects, readProject } from "../projects/repository";
import { bindWorkspaceLocation } from "./workspaceRegistry";

// 0.25.1 真窗口弄坏的项目（三张图成了 <path>、一张图片卡的电话邮箱成了 «redacted»），经真的读取一路打开。
let world: World, restore: () => void, folder: string, projectId: string;

beforeEach(() => {
  world = seedOldUserData("projects/v0.25.1-canvas-log-damage");
  restore = world.activate();
  folder = path.join(world.projectsDir, "canvas-log-damage");
  const { id, name } = JSON.parse(fs.readFileSync(path.join(folder, ".nomi/project.json"), "utf8")) as { id: string; name: string };
  projectId = id;
  bindWorkspaceLocation(world.settingsDir, { id, name, rootPath: folder });
});
afterEach(() => {
  restore();
  world.cleanup();
});

type Node = { title: string; prompt: string; result?: { url: string } };
function openCanvas(): Node[] {
  const file = path.join(folder, ".nomi/project.json");
  const before = fs.readFileSync(file);
  const nodes = (readProject(projectId)!.payload as { generationCanvas: { nodes: Node[] } }).generationCanvas.nodes;
  expect(fs.readFileSync(file).equals(before)).toBe(true);
  return nodes;
}
/** 三张图各自指到自己那个还在盘上的文件；最后一次改的名字留着，不被备份里的旧名字盖回去。 */
function expectImagesBack(nodes: Node[]): void {
  const shown = nodes.filter((node) => node.result).map((node) => {
    const file = absolutePathFromLocalAssetUrl(node.result!.url, projectId)!;
    expect(fs.statSync(file).isFile()).toBe(true);
    return [node.title, path.basename(file)];
  });
  expect(shown).toEqual([["改了名-红太阳", "red-sun.png"], ["再改一次", "green-hill.png"], ["blue-door.png", "blue-door.png"]]);
}
const poster = (nodes: Node[]) => nodes.find((node) => node.title === "图片")!.prompt;

it("有备份：图和电话、邮箱都回来，后来改的名字不变，只打开不写盘", () => {
  const nodes = openCanvas();
  expectImagesBack(nodes);
  expect(poster(nodes)).toBe("海报底部写 联系电话 13800138000 邮箱 poster@example.com 官网 https://example.com/a?id=1");
  expect(JSON.stringify(nodes)).not.toMatch(/<path>|«redacted»/);
});

it("备份没了：图照样按素材编号回来，字找不回就原样留着等创作者补", () => {
  fs.rmSync(path.join(folder, ".nomi/project.backup.json"));
  const nodes = openCanvas();
  expectImagesBack(nodes);
  expect(poster(nodes)).toBe("海报底部写 联系电话 «redacted» 邮箱 «redacted» 官网 https://example.com/a?id=1");
});

it("项目库的封面也是找回来的那张", async () => {
  const cover = JSON.stringify((await listProjects()).find((project) => project.id === projectId));
  expect(cover).toContain("red-sun.png");
  expect(cover).not.toContain("<path>");
});
