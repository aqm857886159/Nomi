import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, expect, it } from "vitest";
import { readWorkspaceManifest, readWorkspaceManifestSnapshot } from "./workspaceManifest";
import { withWorkspaceManifestTransactionSync } from "./workspaceManifestTransaction";
import { workspaceProjectFile } from "./workspacePaths";
import { createWorkspaceProject, readWorkspaceProjectAsync, saveWorkspaceProject } from "./workspaceRepository";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

const framing = { fit: "contain", scale: 1.2, offsetX: 0.08, offsetY: 0.02 };
const framingIn = {
  "9:16": { fit: "cover", scale: 1.7, offsetX: -0.18, offsetY: 0.13 },
  "1:1": { fit: "contain", scale: 1.35, offsetX: 0.1, offsetY: -0.1 },
};
const shot = (id: string) => ({
  id, type: "video", sourceNodeId: "same-card", url: "nomi-local://asset/probe/assets/video.mp4",
  label: id, startFrame: 0, endFrame: 90, frameCount: 90, offsetStartFrame: 0, offsetEndFrame: 0, framing,
});
const one = { version: 1, aspect: "16:9", fps: 30, aspectAuthority: "explicit", textClips: [] };
const alternate = { otherAspects: ["9:16", "1:1"], viewAspect: "1:1" };
const tracks = (clips: object[]) => [{ type: "video", id: "videoTrack", clips }];
const single = { ...one, tracks: tracks([shot("a")]) };
const multi = { ...one, ...alternate, tracks: tracks([{ ...shot("a"), framingIn }]) };
const payload = (timeline: unknown, title: string) => ({ timeline, workbenchDocuments: [{ id: "draft", title }] });

function project(timeline: unknown) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "nomi-aspects-"));
  roots.push(root);
  const deps = { settingsRoot: path.join(root, "settings"), defaultProjectsRoot: path.join(root, "projects") };
  const rootPath = path.join(root, "film");
  const { id } = createWorkspaceProject({ rootPath, record: { name: "film", payload: payload(timeline, "before") } }, deps);
  const bytes = () => fs.readFileSync(workspaceProjectFile(rootPath), "utf8");
  const saved = () => JSON.parse(bytes());
  // v0.25.1 的 workspaceManifest.replace 保留外层，payload 整份替换。这里直接给出旧版能写回的那份。
  const oldWrite = (timeline: unknown, title: string, extra: object = {}) => withWorkspaceManifestTransactionSync(rootPath, (tx) => {
    const record = saved();
    tx.replaceJson(tx.manifestPath, { ...record, revision: record.revision + 1, payload: payload(timeline, title), ...extra });
  });
  const save = (timeline: unknown) => saveWorkspaceProject(id, { kind: "content", baseRevision: saved().revision, payload: payload(timeline, "new") }, deps);
  const saveViewport = () => saveWorkspaceProject(id, { kind: "viewports", payload: { categoryViewports: { shots: { zoom: 1, offset: { x: 2, y: 4 } } } } }, deps);
  return { rootPath, bytes, saved, oldWrite, save, saveViewport, open: async () => (await readWorkspaceProjectAsync(id, deps))?.payload };
}

it("旧版只认主画幅，连续保存后新版读回另外两份取景，保留旧版新写的文稿、时间和主画幅", async () => {
  const p = project(single);
  expect(p.saved()).not.toHaveProperty("timelineAspectsV1");
  await p.save(multi);
  const revision = p.saved().revision;
  p.oldWrite(single, "draft-1");
  const edited = { ...shot("a"), startFrame: 6, endFrame: 96, framing: { ...framing, scale: 1.6 } };
  p.oldWrite({ ...one, tracks: tracks([edited]) }, "draft-2");
  const before = p.bytes();
  const expected = payload({ ...one, ...alternate, tracks: tracks([{ ...edited, framingIn }]) }, "draft-2");
  expect(await p.open()).toEqual(expected);
  expect(readWorkspaceManifest(p.rootPath)?.payload).toEqual(expected);
  expect(readWorkspaceManifestSnapshot(p.rootPath)?.payload).toEqual(expected);
  expect(p.bytes()).toBe(before);
  expect(p.saved().revision).toBe(revision + 2);
  expect(JSON.stringify(p.saved().timelineAspectsV1)).not.toContain("video.mp4");
  await p.saveViewport();
  expect(p.saved().payload.timeline).toEqual(JSON.parse(before).payload.timeline);
  expect(await p.open()).toMatchObject(expected);
  await p.save(single);
  expect(p.saved()).not.toHaveProperty("timelineAspectsV1");
  p.oldWrite(single, "intentional");
  expect(await p.open()).toEqual(payload(single, "intentional"));
});

it("旧版改成另一种主画幅后，原来的每种取景仍各归各位。换素材和删镜头都不借用旧取景", async () => {
  const p = project(multi);
  const oldPrimary = { ...single, aspect: "4:5" };
  p.oldWrite(oldPrimary, "changed");
  expect(await p.open()).toEqual(payload({
    ...oldPrimary, otherAspects: ["16:9", "9:16", "1:1"],
    tracks: tracks([{ ...shot("a"), framingIn: { "16:9": framing, ...framingIn } }]),
  }, "changed"));
  p.oldWrite({ ...single, aspect: "9:16" }, "selected");
  expect(await p.open()).toMatchObject({ timeline: { tracks: tracks([{ framing: framingIn["9:16"] }]) } });
  const edited = { ...framing, scale: 2.2 };
  p.oldWrite({ ...one, aspect: "9:16", tracks: tracks([{ ...shot("a"), framing: edited }]) }, "reframed");
  expect(await p.open()).toMatchObject({ timeline: { tracks: tracks([{ framing: edited }]) } });
  const replaced = { ...shot("a"), url: "nomi-local://asset/probe/assets/take2.mp4" };
  p.oldWrite({ ...one, tracks: tracks([replaced]) }, "replaced");
  expect(await p.open()).toEqual(payload({ ...one, ...alternate, tracks: tracks([replaced]) }, "replaced"));
  p.oldWrite({ ...one, tracks: tracks([]) }, "deleted");
  expect(await p.open()).toEqual(payload({ ...one, ...alternate, tracks: tracks([]) }, "deleted"));
  // 0.25.1 在 60 帧处拆开，删掉右段，再从第 30 帧拆。右段又叫 a-split，但素材区间从 [60,90) 变成 [30,60)。
  const left = { ...shot("a"), endFrame: 60, offsetEndFrame: 30 };
  const right = { ...shot("a-split"), startFrame: 60, offsetStartFrame: 60 };
  await p.save({ ...multi, tracks: tracks([{ ...left, framingIn }, { ...right, framingIn }]) });
  const trimmed = { ...left, endFrame: 30, offsetEndFrame: 60 };
  const recycled = { ...right, startFrame: 30, endFrame: 60, offsetStartFrame: 30, offsetEndFrame: 30 };
  p.oldWrite({ ...one, tracks: tracks([trimmed, recycled]) }, "recut");
  expect(await p.open()).toEqual(payload({ ...multi, tracks: tracks([{ ...trimmed, framingIn }, recycled]) }, "recut"));
});

it("0.25.1 又追加一次同一素材，重号的第二镜不接走第一镜的取景", async () => {
  const image = { ...shot("clip-asset:same-image-0"), type: "image", sourceNodeId: "asset:same", url: "nomi-local://asset/probe/assets/image.jpg" };
  const images = (clips: object[]) => [{ type: "image", id: "imageTrack", clips }];
  const first = { ...image, framingIn };
  const second = { ...image, startFrame: 90, endFrame: 180 };
  const p = project({ ...one, ...alternate, tracks: images([first]) });
  p.oldWrite({ ...one, tracks: images([image, second]) }, "again");
  const before = p.bytes();
  const expected = payload({ ...one, ...alternate, tracks: images([first, second]) }, "again");
  expect(await p.open()).toEqual(expected);
  expect(await p.open()).toEqual(expected);
  expect(p.bytes()).toEqual(before);
});

it("保护数据损坏、串项目或时间轴已有新取景时绝不回填，也不从坏输入生成副本", async () => {
  const a = project(multi);
  const b = project(single);
  const copy = a.saved().timelineAspectsV1;
  b.oldWrite(single, "other", { timelineAspectsV1: copy });
  expect(await b.open()).toEqual(payload(single, "other"));
  a.oldWrite(single, "corrupt", { timelineAspectsV1: { ...copy, otherAspects: ["invalid"] } });
  expect(await a.open()).toEqual(payload(single, "corrupt"));
  const changed = { ...single, otherAspects: ["3:4"] };
  a.oldWrite(changed, "newer", { timelineAspectsV1: copy });
  expect(await a.open()).toEqual(payload(changed, "newer"));
  const malformed = project({ ...single, otherAspects: ["bad"] });
  expect(malformed.saved()).not.toHaveProperty("timelineAspectsV1");
});
