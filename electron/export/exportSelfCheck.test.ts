import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanupTestTemp, makeTempDir } from "../../scripts/_test-temp.mjs";
import { buildWorld } from "../../tests/world";
import { runTechnicalCheck } from "../review/technicalCheck";
import { ensureWorkspaceProjectIdentity } from "../workspace/workspaceProjectIdentity";
import { cancelExportJob, getExportJobStatus, listExportJobs, startExportJob, subscribeExportJobEvents, verifyExportJob, waitForExportJob } from "./exportJobs";
import { FILM_WORK_DIR } from "./exportPaths";
import { resolveFfmpegPath } from "./ffmpegRunner";

let root: string;
beforeEach(() => {
  root = makeTempDir("nomi-export-check-");
  vi.stubEnv("NOMI_PROJECTS_DIR", root);
  vi.stubEnv("NOMI_SETTINGS_DIR", path.join(root, ".settings"));
});
afterEach(() => cleanupTestTemp(root));

function fixture(color = "red", audio = "sine=frequency=440") {
  const dir = path.join(root, "assets", "imported");
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, "clip.mp4");
  execFileSync(resolveFfmpegPath(), [
    "-v", "error", "-f", "lavfi", "-i", `color=c=${color}:s=90x160:r=24`,
    ...(audio ? ["-f", "lavfi", "-i", audio, "-c:a", "aac"] : []), "-t", "1", "-c:v", "libx264",
    "-movflags", "+faststart", file,
  ]);
  return file;
}

it("keeps each measured interval, including a middle section, in the finished MP4 clock", async () => {
  const file = path.join(root, "two-spans.mp4");
  execFileSync(resolveFfmpegPath(), [
    "-v", "error", "-f", "lavfi", "-i", "color=c=red:s=90x160:r=24:d=4",
    "-vf", "drawbox=color=black:t=fill:enable='between(n,24,47)+gte(n,72)'",
    "-c:v", "libx264", file,
  ]);
  const { video } = await runTechnicalCheck(file, "video");
  expect(video?.black).toBe("some");
  expect(video?.blackRanges).toEqual([
    { startSeconds: 1, endSeconds: 2 },
    { startSeconds: 3, endSeconds: expect.closeTo(4, 1) },
  ]);
});

it("rejects a truncated MP4 even when its fast-start header still probes successfully", async () => {
  const file = fixture();
  fs.truncateSync(file, Math.floor(fs.statSync(file).size * 0.65));
  const verdict = await runTechnicalCheck(file, "video");
  expect(verdict.checks).toContainEqual(expect.objectContaining({ id: "zero-duration", suspect: false }));
  expect(verdict.checks).toContainEqual(expect.objectContaining({ id: "undecodable", suspect: true }));
  expect(verdict.video).toBeUndefined();
});

it.each([
  ["red", "anullsrc=r=48000:cl=mono", "silent-audio"],
  ["black", "sine=frequency=440", "black-frames"],
])("flags %s video with %s", async (color, audio, issue) => {
  const verdict = await runTechnicalCheck(fixture(color, audio), "video");
  expect(verdict.checks.filter((item) => item.suspect).map((item) => item.id)).toEqual([issue]);
  expect(verdict.video).toMatchObject(issue === "silent-audio" ? { audio: "silent" } : { black: "mostly" });
});

it("distinguishes a video without an audio stream from a silent audio track", async () => {
  const verdict = await runTechnicalCheck(fixture("red", ""), "video");
  expect(verdict.suspect).toBe(false);
  expect(verdict.video?.audio).toBe("none");
});

it("decodes the whole good clip without warnings and reports measured facts", async () => {
  const file = fixture();
  const start = performance.now();
  const verdict = await runTechnicalCheck(file, "video");
  console.info(`A4 self-check (90×160, 24 fps, 1 s, AAC): ${(performance.now() - start).toFixed(1)} ms`);
  expect(verdict.suspect).toBe(false);
  expect(verdict.video).toEqual({ width: 90, height: 160, durationSeconds: 1, audio: "present", black: "none" });
});

it.each([
  { muted: false, corrupt: false }, { muted: true, corrupt: false }, { muted: false, corrupt: true },
])("checks the final MP4 (muted=$muted, corrupt=$corrupt)", async ({ muted, corrupt }) => {
  const projectId = "export-check";
  buildWorld({ rootDir: root, projectsDir: root, settingsDir: path.join(root, ".settings"), builtinSeeds: false,
    projects: [{ id: projectId, rootPath: root, name: "A4", version: 1 }] });
  const identity = await ensureWorkspaceProjectIdentity(root);
  fixture();
  const manifest = {
    version: 1, projectId, createdAt: "2026-12-20T00:00:00.000Z",
    timeline: {
      fps: 24, durationFrames: 24, range: { startFrame: 0, endFrame: 24 },
      tracks: [{ id: "track", kind: "video", clips: [{
        id: "clip", assetId: "video", startFrame: 0, endFrame: 24,
        audio: { muted, gainDb: 0, fadeInFrames: 0, fadeOutFrames: 0 },
      }] }],
    },
    profile: { preset: "publish", container: "mp4", videoCodec: "h264", audioCodec: "none", audioMode: "mute",
      width: 90, height: 160, fps: 24, pixelFormat: "yuv420p", quality: "standard" },
    assets: { video: { id: "video", kind: "video", url: `nomi-local://asset/${projectId}/assets/imported/clip.mp4` } },
    diagnostics: { warnings: [] },
  };
  const { jobId } = await startExportJob({ projectId, manifest }, identity);
  // Damage only the job-private staged MP4 before commit, keeping its size unchanged so a byte receipt would still pass.
  const stop = subscribeExportJobEvents((event) => {
    if (!corrupt || event.jobId !== jobId || event.type !== "progress" || event.snapshot.progress.stage !== "finalizing") return;
    const staged = path.join(event.snapshot.jobDir, FILM_WORK_DIR, "film.mp4");
    fs.writeFileSync(staged, Buffer.alloc(fs.statSync(staged).size));
  });
  const result = await waitForExportJob(identity, jobId).finally(stop);
  const snapshot = getExportJobStatus(identity, jobId);
  expect(snapshot).toMatchObject({ status: "succeeded", cancelled: false });
  expect(snapshot.result?.selfCheck).toEqual(result.selfCheck);
  if (corrupt) {
    expect(result.selfCheck).toEqual({ contentDecoded: false });
    expect(verifyExportJob(identity, jobId)).toMatchObject({ verified: false, contentDecoded: false, selfCheck: result.selfCheck });
    return;
  }
  expect(result.selfCheck).toMatchObject({
    contentDecoded: true, audioExpected: !muted, audio: muted ? "silent" : "present", black: "none",
  });
  expect(verifyExportJob(identity, jobId)).toMatchObject({ verified: true, contentDecoded: true, selfCheck: result.selfCheck });
  fs.truncateSync(result.absolutePath, 3);
  expect(verifyExportJob(identity, jobId)).toMatchObject({ verified: false, contentDecoded: false });
});

// 改前实测：坏 PNG 带着「循环」交给 FFmpeg，永远不结束，导出一直停在进行中。
it("两张坏图：开始前就一次点名，不建任务，也不卡住；换掉以后同一条时间轴能导出", async () => {
  const projectId = "bad-images";
  buildWorld({ rootDir: root, projectsDir: root, settingsDir: path.join(root, ".settings"), builtinSeeds: false,
    projects: [{ id: projectId, rootPath: root, name: "坏图", version: 1 }] });
  const identity = await ensureWorkspaceProjectIdentity(root);
  const dir = path.join(root, "assets", "imported");
  fs.mkdirSync(dir, { recursive: true });
  const picture = (name: string) => execFileSync(resolveFfmpegPath(), ["-v", "error", "-y", "-f", "lavfi", "-i", "testsrc=s=320x180", "-frames:v", "1", path.join(dir, name)]);
  for (const name of ["good.png", "half.png"]) picture(name);
  fs.truncateSync(path.join(dir, "half.png"), 200);
  fs.writeFileSync(path.join(dir, "page.png"), "<html>404</html>");
  const names = ["good", "half", "page"];
  const start = () => startExportJob({ projectId, manifest: {
    version: 1, projectId, createdAt: "2026-12-23T00:00:00.000Z",
    timeline: { fps: 24, durationFrames: 72, range: { startFrame: 0, endFrame: 72 }, tracks: [{ id: "t", kind: "image",
      clips: names.map((name, index) => ({ id: name, assetId: name, startFrame: index * 24, endFrame: (index + 1) * 24 })) }] },
    profile: { preset: "publish", container: "mp4", videoCodec: "h264", audioCodec: "none", audioMode: "mute", width: 160, height: 90, fps: 24, pixelFormat: "yuv420p", quality: "small" },
    assets: Object.fromEntries(names.map((name) => [name, { id: name, kind: "image", url: `nomi-local://asset/${projectId}/assets/imported/${name}.png` }])),
    clipNames: Object.fromEntries(names.map((name) => [name, `「镜头 ${name}」`])),
    diagnostics: { warnings: [] },
  } }, identity);

  const refused = await start().then(() => null, (error: Error) => error);
  expect(refused).toMatchObject({ name: "ExportClipError", code: "asset_unreadable" });
  expect(refused?.message).toContain("「镜头 half」");
  expect(refused?.message).toContain("「镜头 page」");
  expect(refused?.message).not.toContain("镜头 good");
  expect(listExportJobs(identity)).toEqual([]);

  for (const name of ["half.png", "page.png"]) picture(name);
  const { jobId } = await start();
  expect((await waitForExportJob(identity, jobId)).selfCheck).toMatchObject({ contentDecoded: true, durationSeconds: 3 });
});

it("cancelling during staged verification cleans the newly created output and keeps any pre-existing MP4 untouched", async () => {
  const projectId = "cancel-finalizing";
  buildWorld({ rootDir: root, projectsDir: root, settingsDir: path.join(root, ".settings"), builtinSeeds: false,
    projects: [{ id: projectId, rootPath: root, name: "CancelSafe", version: 1 }] });
  const identity = await ensureWorkspaceProjectIdentity(root);
  fixture();
  const exportsDir = path.join(root, "exports");
  fs.mkdirSync(exportsDir, { recursive: true });
  const oldExport = path.join(exportsDir, "old-master.mp4");
  const oldBytes = Buffer.from("OLD-MASTER-MP4-INTACT");
  fs.writeFileSync(oldExport, oldBytes);

  const manifest = {
    version: 1, projectId, createdAt: "2026-12-27T00:00:00.000Z",
    timeline: {
      fps: 24, durationFrames: 24, range: { startFrame: 0, endFrame: 24 },
      tracks: [{ id: "track", kind: "video", clips: [{ id: "clip", assetId: "video", startFrame: 0, endFrame: 24 }] }],
    },
    profile: { preset: "publish", container: "mp4", videoCodec: "h264", audioCodec: "none", audioMode: "mute",
      width: 90, height: 160, fps: 24, pixelFormat: "yuv420p", quality: "small" },
    assets: { video: { id: "video", kind: "video", url: `nomi-local://asset/${projectId}/assets/imported/clip.mp4` } },
    diagnostics: { warnings: [] },
  };
  const { jobId } = await startExportJob({ projectId, manifest, outputName: "new-cut" }, identity);
  const stop = subscribeExportJobEvents((event) => {
    if (event.jobId === jobId && event.type === "progress" && event.snapshot.progress.stage === "finalizing") {
      void cancelExportJob(identity, jobId);
    }
  });
  await expect(waitForExportJob(identity, jobId).finally(stop)).rejects.toMatchObject({ name: "ExportCancelledError" });
  expect(fs.readdirSync(exportsDir)).toEqual(["old-master.mp4"]);
  expect(fs.readFileSync(oldExport).equals(oldBytes)).toBe(true);
});

it("cancelling during staged verification never deletes a same-name replacement MP4 in exports/", async () => {
  const projectId = "cancel-same-name-replacement";
  buildWorld({ rootDir: root, projectsDir: root, settingsDir: path.join(root, ".settings"), builtinSeeds: false,
    projects: [{ id: projectId, rootPath: root, name: "SameNameSafe", version: 1 }] });
  const identity = await ensureWorkspaceProjectIdentity(root);
  fixture();
  const exportsDir = path.join(root, "exports");
  fs.mkdirSync(exportsDir, { recursive: true });
  const targetPath = path.join(exportsDir, "target-cut.mp4");
  const replacementBytes = fs.readFileSync(path.join(root, "assets", "imported", "clip.mp4"));

  const manifest = {
    version: 1, projectId, createdAt: "2026-12-28T00:00:00.000Z",
    timeline: {
      fps: 24, durationFrames: 24, range: { startFrame: 0, endFrame: 24 },
      tracks: [{ id: "track", kind: "video", clips: [{ id: "clip", assetId: "video", startFrame: 0, endFrame: 24 }] }],
    },
    profile: { preset: "publish", container: "mp4", videoCodec: "h264", audioCodec: "none", audioMode: "mute",
      width: 90, height: 160, fps: 24, pixelFormat: "yuv420p", quality: "small" },
    assets: { video: { id: "video", kind: "video", url: `nomi-local://asset/${projectId}/assets/imported/clip.mp4` } },
    diagnostics: { warnings: [] },
  };
  const { jobId } = await startExportJob({ projectId, manifest, outputName: "target-cut" }, identity);
  let replacementIno: number | null = null;
  let stagedWorkDir = "";
  const stop = subscribeExportJobEvents((event) => {
    if (event.jobId !== jobId || event.type !== "progress" || event.snapshot.progress.stage !== "finalizing") return;
    stagedWorkDir = path.join(event.snapshot.jobDir, FILM_WORK_DIR);
    // 验收仍在任务私有暂存目录里进行，exports/ 下尚无本次产物；放入另一条同名替换片再取消。
    expect(fs.existsSync(targetPath)).toBe(false);
    fs.writeFileSync(targetPath, replacementBytes);
    replacementIno = fs.statSync(targetPath).ino;
    void cancelExportJob(identity, jobId);
  });
  await expect(waitForExportJob(identity, jobId).finally(stop)).rejects.toMatchObject({ name: "ExportCancelledError" });
  expect(getExportJobStatus(identity, jobId).status).toBe("cancelled");
  expect(replacementIno).not.toBeNull();
  expect(fs.existsSync(targetPath)).toBe(true);
  expect(fs.statSync(targetPath).ino).toBe(replacementIno);
  expect(fs.readFileSync(targetPath).equals(replacementBytes)).toBe(true);
  expect(fs.existsSync(stagedWorkDir)).toBe(false);
});
