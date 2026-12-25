import fs from "node:fs";
import path from "node:path";
import { afterEach, expect, it, vi } from "vitest";
vi.mock("electron", () => ({ app: { isPackaged: false, getPath: () => "/nonexistent", getAppPath: () => process.cwd(), getName: () => "Nomi", getVersion: () => "0.25.1", on: () => undefined } }));
import { seedOldUserData, type World } from "../../tests/world";
import { absolutePathFromLocalAssetUrl } from "../assets/localAssetFile";
import { listProjects, readProject } from "../projects/repository";
import { bindWorkspaceLocation } from "./workspaceRegistry";

// 0.25.1 真窗口弄坏的项目，经真的读取一路打开。第一份：导入的图和卡上的两张参考成了 <path>，图片卡的电话邮箱成了 «redacted»。
// 第二份（-edits）：在 Nomi 里改出来的图和画板，备份还停在做这些之前。
let world: World, restore: () => void, folder: string, projectId: string;

function seed(project = "canvas-log-damage"): void {
  world = seedOldUserData(`projects/v0.25.1-${project}`);
  restore = world.activate();
  folder = path.join(world.projectsDir, project);
  const { id, name } = JSON.parse(fs.readFileSync(path.join(folder, ".nomi/project.json"), "utf8")) as { id: string; name: string };
  projectId = id;
  bindWorkspaceLocation(world.settingsDir, { id, name, rootPath: folder });
}
afterEach(() => {
  restore();
  world.cleanup();
});

type Node = { title: string; prompt: string; kind: string; result?: { url: string; thumbnailUrl?: string }; history?: { url: string }[]; meta?: { referenceImageUrls?: string[] } };
function openCanvas(): Node[] {
  const file = path.join(folder, ".nomi/project.json");
  const before = fs.readFileSync(file);
  const nodes = (readProject(projectId)!.payload as { generationCanvas: { nodes: Node[] } }).generationCanvas.nodes;
  expect(fs.readFileSync(file).equals(before)).toBe(true);
  return nodes;
}
const fileOf = (url: string): string => {
  const file = absolutePathFromLocalAssetUrl(url, projectId);
  return file && fs.existsSync(file) ? path.basename(file) : LOST;
};
const LOST = "没有这个文件";
const card = (nodes: Node[], title: string): Node => nodes.find((node) => node.title === title)!;
/** 四张导入的图各自指到自己那个还在盘上的文件；最后一次改的名字留着；卡上直接放的两张参考不猜，各占一格、如实显示丢失。 */
function expectImagesBack(nodes: Node[]): void {
  const shown = nodes.filter((node) => node.result).map((node) => [node.title, fileOf(node.result!.url)]);
  expect(shown).toHaveLength(4);
  expect(shown).toEqual(expect.arrayContaining(["red-sun.png", "green-hill.png", "blue-door.png", "ref-16.png"].map((name) => [name, name])));
  expect(card(nodes, "片尾字幕")).toBeDefined();
  const references = card(nodes, "开场海报").meta!.referenceImageUrls!;
  expect(references.map(fileOf)).toEqual([LOST, LOST]);
  expect(new Set(references).size).toBe(2);
  expect(references.every((url) => url.includes("/lost-by-0.25/"))).toBe(true);
}

it("有备份：图和备份里有的电话、邮箱都回来，备份以后才加的卡原样留着等补，只打开不写盘", () => {
  seed();
  const nodes = openCanvas();
  expectImagesBack(nodes);
  expect(card(nodes, "开场海报").prompt).toBe("海报底部写 联系电话 13800138000 邮箱 hello@example.com");
  expect(card(nodes, "片尾字幕").prompt).toBe("片尾字幕 商务合作 «redacted»");
  expect(JSON.stringify(nodes)).not.toContain("<path>");
});

it("备份没了：图照样按素材编号回来，字找不回就原样留着等创作者补", () => {
  seed();
  fs.rmSync(path.join(folder, ".nomi/project.backup.json"));
  const nodes = openCanvas();
  expectImagesBack(nodes);
  expect(card(nodes, "开场海报").prompt).toBe("海报底部写 联系电话 «redacted» 邮箱 «redacted»");
});

it("项目库的封面也是找回来的那张", async () => {
  seed();
  const cover = JSON.stringify((await listProjects()).find((project) => project.id === projectId));
  expect(cover).toContain("red-sun.png");
  expect(cover).not.toContain("<path>");
});

it("改出来的图没有素材编号，备份里也没有：裁剪、旋转、翻转、切四格、总览图各回到自己那个文件", () => {
  seed("canvas-log-damage-edits");
  const nodes = openCanvas();
  const shown = nodes.filter((node) => node.result && node.kind !== "whiteboard").map((node) => [node.title, fileOf(node.result!.url).replace(/gen-v2-asset-\w+-\w+-\d+/, "*")]);
  expect(shown).toEqual([
    ["强退前改名", "crop-*.png"],
    ["再改两次", "edit-*-flip-h.png"],
    ["blue-door.png", "blue-door.png"],
    ["blue-door.png 切片 1", "split-*-0.png"],
    ["blue-door.png 切片 2", "split-*-1.png"],
    ["blue-door.png 切片 3", "split-*-2.png"],
    ["blue-door.png 切片 4", "split-*-3.png"],
    ["总览图 · 7 张", expect.stringMatching(/^contact-sheet-\d+\.png$/)],
  ]);
  const earlier = nodes.filter((node) => node.kind !== "whiteboard").flatMap((node) => node.history ?? []).map(({ url }) => fileOf(url));
  expect(earlier).toHaveLength(11);
  expect(earlier).toEqual(expect.arrayContaining(["red-sun.png", "green-hill.png", expect.stringMatching(/-rotate-right\.png$/)]));
  expect(earlier).not.toContain(LOST);
});

it("画板备份里没有：成图显示丢失，不留 <path>；画好的成图和放进去的图都还在素材文件夹里", () => {
  seed("canvas-log-damage-edits");
  const board = openCanvas().find((node) => node.kind === "whiteboard")!;
  expect(fileOf(board.result!.url)).toBe(LOST);
  expect(board.result!.url).toContain("/lost-by-0.25/");
  const files = fs.readdirSync(path.join(folder, "assets"), { recursive: true }).map((file) => path.basename(String(file)));
  expect(files).toEqual(expect.arrayContaining(["extra.png", expect.stringMatching(/^nomi-whiteboard-.+\.png$/)]));
});
