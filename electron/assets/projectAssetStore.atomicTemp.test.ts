import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildWorld, type World } from "../../tests/world";
import { projectDirById } from "../projects/repository";
import { listProjectAssets } from "./projectAssetStore";

vi.mock("electron", () => ({
  app: { getPath: () => world.userDataDir, getAppPath: () => process.cwd() },
}));

let world: World;
let leave = () => {};
let projectId = "";
let projectDir = "";

beforeEach(() => {
  world = buildWorld({ builtinSeeds: false, projects: [{ name: "atomic-temp-filter" }] });
  leave = world.activate();
  projectId = String((world.projects[0] as { id: string }).id);
  projectDir = projectDirById(projectId)!;
});

afterEach(() => {
  leave();
  world.cleanup();
});

describe("素材列表跳过 jsonFile 原子写残留临时文件，但保留用户自己的点开头文件", () => {
  it("跳过 .<原名>.<uuid>.tmp，保留 .开头.png", () => {
    const importedDir = path.join(projectDir, "assets", "imported");
    fs.mkdirSync(importedDir, { recursive: true });
    const atomicTemp = ".clip.png.meta.550e8400-e29b-41d4-a716-446655440000.tmp";
    const userDotFile = ".开头.png";
    fs.writeFileSync(path.join(importedDir, atomicTemp), '{"partial":true', "utf8");
    fs.writeFileSync(path.join(importedDir, userDotFile), "png-bytes");

    const { items } = listProjectAssets({ projectId });
    const relativePaths = items.map((item) => item.data.relativePath);

    expect(relativePaths).toContain(`assets/imported/${userDotFile}`);
    expect(relativePaths).not.toContain(`assets/imported/${atomicTemp}`);
  });
});
