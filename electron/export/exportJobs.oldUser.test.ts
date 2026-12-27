import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { buildWorld } from "../../tests/world";
import { ensureWorkspaceProjectIdentity } from "../workspace/workspaceProjectIdentity";
import type { ExportJobProjectIdentity } from "./exportJobManager";
import { cancelExportJob, getExportJobStatus, listExportJobs, startExportJob, verifyExportJob, waitForExportJob } from "./exportJobs";
import { resolveFfmpegPath } from "./ffmpegRunner";

// 0.25.1 用它自己的真函数落下的两条录屏导出：一条做完了，一条正在收录屏时 App 没了。见 old-user-data/README.md「导出任务」。
const fixture = path.resolve("tests/fixtures/old-user-data/export-jobs/v0.25.1-screen-recorded");
const old = JSON.parse(fs.readFileSync(path.join(fixture, "manifest.json"), "utf8")) as {
  projectRoot: string; projectId: string; finishedJobId: string; interruptedJobId: string;
};

let root: string;
let identity: ExportJobProjectIdentity;
beforeEach(async () => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "nomi-old-export-")));
  vi.stubEnv("NOMI_PROJECTS_DIR", root);
  vi.stubEnv("NOMI_SETTINGS_DIR", path.join(root, ".settings"));
  buildWorld({ rootDir: root, projectsDir: root, settingsDir: path.join(root, ".settings"), builtinSeeds: false,
    projects: [{ id: old.projectId, rootPath: root, name: "老项目", version: 1 }] });
  identity = await ensureWorkspaceProjectIdentity(root);
  fs.cpSync(path.join(fixture, "exports"), path.join(root, "exports"), { recursive: true });
  fs.cpSync(path.join(fixture, "jobs"), path.join(root, ".nomi", "jobs"), { recursive: true });
  // 只换「这个项目在哪、是哪一个、成片几点写的」：同一个项目搬到了测试的临时目录。其余字节是 0.25.1 写的。
  for (const id of [old.finishedJobId, old.interruptedJobId]) for (const name of fs.readdirSync(path.join(root, ".nomi", "jobs", id))) {
    if (!name.endsWith(".json")) continue;
    const file = path.join(root, ".nomi", "jobs", id, name);
    // 先解码再搬路径。把 Windows 的反斜杠写进 JSON 源文本会变成转义符。
    const data = JSON.parse(fs.readFileSync(file, "utf8"), (_key, value: unknown) => {
      if (typeof value !== "string") return value;
      const source = value.startsWith("/private/") ? value.slice("/private".length) : value;
      if (source === old.projectRoot) return root;
      return source.startsWith(`${old.projectRoot}/`) ? path.join(root, source.slice(old.projectRoot.length + 1)) : value;
    });
    if (data.projectIdentity) data.projectIdentity = identity;
    if (data.result?.outputPath) data.result.outputMtimeMs = fs.statSync(data.result.outputPath).mtimeMs;
    fs.writeFileSync(file, JSON.stringify(data, null, 2));
  }
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

it("升级后打开项目：没做完的录屏导出有明确结局，做完的照样在，还能再导一次", async () => {
  const interruptedDir = path.join(root, ".nomi", "jobs", old.interruptedJobId);
  // 现在这一版渲染到一半被强行结束，留下的是这个目录；和老版本留下的录屏一起清。
  fs.mkdirSync(path.join(interruptedDir, "work"));
  fs.writeFileSync(path.join(interruptedDir, "work", "film.mp4"), "half");
  const jobs = Object.fromEntries(listExportJobs(identity).map((job) => [job.id, job]));

  expect(jobs[old.interruptedJobId]).toMatchObject({ status: "failed", error: { name: "ExportFailedError", code: "interrupted" } });
  expect(jobs[old.interruptedJobId].error?.message).toMatch(/重新导出一次|Export again/);
  await vi.waitFor(() => expect(fs.readdirSync(interruptedDir)).not.toEqual(expect.arrayContaining([expect.stringMatching(/^(work|input\.webm)$/)])));
  // 结局写回了盘上，不是只在这次运行里看着像结束了。
  expect(JSON.parse(fs.readFileSync(path.join(interruptedDir, "job.json"), "utf8")).status).toBe("failed");
  await expect(cancelExportJob(identity, old.interruptedJobId)).rejects.toThrow("not cancellable");
  await expect(waitForExportJob(identity, old.interruptedJobId)).rejects.toThrow("did not start in this session");

  expect(jobs[old.finishedJobId]).toMatchObject({ status: "succeeded" });
  expect(verifyExportJob(identity, old.finishedJobId)).toMatchObject({ verified: true });

  const assets = path.join(root, "assets", "imported");
  fs.mkdirSync(assets, { recursive: true });
  execFileSync(resolveFfmpegPath(), ["-v", "error", "-f", "lavfi", "-i", "color=c=red:s=64x64", "-frames:v", "1", path.join(assets, "a.png")]);
  const { jobId } = await startExportJob({ projectId: old.projectId, outputName: "again", manifest: {
    version: 1, projectId: old.projectId, createdAt: "2026-12-23T00:00:00.000Z",
    timeline: { fps: 24, durationFrames: 6, range: { startFrame: 0, endFrame: 6 }, tracks: [{ id: "t", kind: "image", clips: [{ id: "c", assetId: "a", startFrame: 0, endFrame: 6 }] }] },
    profile: { preset: "publish", container: "mp4", videoCodec: "h264", audioCodec: "none", audioMode: "mute", width: 64, height: 64, fps: 24, pixelFormat: "yuv420p", quality: "small" },
    assets: { a: { id: "a", kind: "image", url: `nomi-local://asset/${old.projectId}/assets/imported/a.png` } },
    diagnostics: { warnings: [] },
  } }, identity);
  const film = await waitForExportJob(identity, jobId);
  expect(fs.statSync(film.absolutePath).size).toBeGreaterThan(0);
  expect(getExportJobStatus(identity, jobId).status).toBe("succeeded");
});
