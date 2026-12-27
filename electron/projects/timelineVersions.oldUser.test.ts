import fs from "node:fs";
import path from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { makeTempDir } from "../../scripts/_test-temp.mjs";
import { loadTimeline } from "../../src/workbench/timeline/kernel/timelineSavedForm";
import { seedOldUserData } from "../../tests/world";
import { keepTimelineVersion, listTimelineVersions, readTimelineVersion } from "./timelineVersions";

vi.mock("../logging/logger", () => ({ logError: vi.fn() }));

/** 老版本真存出来的项目：打开看一眼历史版本什么都不写；留了版，它自己的文件一个字节不变；退回来的片子和它那时候一样。 */
let home = "";
let restore = () => {};
afterEach(() => {
  restore();
  fs.rmSync(home, { recursive: true, force: true });
});
const snapshot = (folder: string) => Object.fromEntries(fs.readdirSync(folder, { recursive: true }).flatMap((name) => {
  const relative = String(name), file = path.join(folder, relative);
  return fs.statSync(file).isFile() && !relative.includes("timeline-versions")
    ? [[relative, { bytes: fs.readFileSync(file).toString("base64"), mtime: fs.statSync(file, { bigint: true }).mtimeNs.toString() }]] : [];
}));

it.each(["v0.24.1-storyboard", "v0.25.0-timeline", "v0.25.1-timeline", "v0.25.1-multipage"])("%s keeps its own files byte for byte, and its cut comes back whole", async (name) => {
  home = makeTempDir("nomi-timeline-versions-old-");
  fs.mkdirSync(path.join(home, "old-user", "userData"), { recursive: true }); // 单份项目不带设置目录
  restore = seedOldUserData(`projects/${name}`, { rootDir: home }).activate();
  const root = path.join(home, "old-user", "project");
  const before = snapshot(root);
  const saved = JSON.parse(fs.readFileSync(path.join(root, ".nomi", "project.json"), "utf8")).payload.timeline as unknown;

  expect(await listTimelineVersions(root)).toEqual({ rows: [], files: [] });
  expect(fs.existsSync(path.join(root, ".nomi", "timeline-versions"))).toBe(false);

  for (let index = 0; index < 3; index += 1) {
    await keepTimelineVersion(root, { at: `2026-12-27T0${index}:00:00.000Z`, content: `000000000000000${index}`, by: "you", done: [], seconds: 1, files: [], timeline: saved });
  }
  const [newest] = (await listTimelineVersions(root)).rows;
  const back = await readTimelineVersion(root, newest.id);
  expect(back.timeline).toEqual(saved);
  expect(loadTimeline(back.timeline)).toEqual(loadTimeline(saved));
  expect(snapshot(root)).toEqual(before);
});
