import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import ffprobeInstaller from "@ffprobe-installer/ffprobe";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { buildWorld } from "../../tests/world";
import { desktopT } from "../desktopStrings";
import { ensureWorkspaceProjectIdentity } from "../workspace/workspaceProjectIdentity";
import { getExportJobStatus, startExportJob, waitForExportJob } from "./exportJobs";
import { resolveFfmpegPath } from "./ffmpegRunner";
import { runBoundedProcess } from "./mediaProbe";

// 真的视频、真的 FFmpeg、真的导出任务。没下完的视频文件头写着完整长度，FFmpeg 多半照样渲完：
// 画面定在断掉的那一帧，后面没有声音，退出码是 0。这里钉两头：这种片子不许说「已导出」；照常能用的不许拦下。
vi.mock("./mediaProbe", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./mediaProbe")>();
  return { ...actual, runBoundedProcess: vi.fn(actual.runBoundedProcess) };
});

const FPS = 24;
const PROJECT_ID = "unfinished-video";
const root = fs.mkdtempSync(path.join(os.tmpdir(), "nomi-unfinished-video-"));
const media = path.join(root, "assets", "imported");
const ffmpeg = (...args: string[]) => execFileSync(resolveFfmpegPath(), ["-v", "error", "-y", ...args]);

/** 断在第 `seconds` 秒那一帧的半当中，和真的断线一样：前面的字节一个不改。0 = 文件头刚下完，一帧画面都没有。 */
function downloadStopsAt(seconds: number, from: string, to: string) {
  const { packets } = JSON.parse(execFileSync(ffprobeInstaller.path, ["-v", "error", "-select_streams", "v:0", "-show_entries", "packet=pts_time,pos,size", "-of", "json", path.join(media, from)], { encoding: "utf8" })) as { packets: Array<{ pts_time: string; pos: string; size: string }> };
  fs.copyFileSync(path.join(media, from), path.join(media, to));
  const { pos, size } = packets.find(({ pts_time }) => Number(pts_time) >= seconds)!;
  fs.truncateSync(path.join(media, to), Number(pos) + (seconds && Math.floor(Number(size) / 2)));
}

beforeAll(() => {
  fs.mkdirSync(media, { recursive: true });
  buildWorld({ rootDir: root, projectsDir: root, settingsDir: path.join(root, ".settings"), builtinSeeds: false, projects: [{ id: PROJECT_ID, rootPath: root, name: "没下完", version: 1 }] });
  const picture = ["-f", "lavfi", "-i", `testsrc2=s=160x90:r=${FPS}`];
  const sound = ["-f", "lavfi", "-i", "sine=frequency=440"];
  ffmpeg(...picture, ...sound, "-t", "6", "-c:v", "libx264", "-c:a", "aac", "-movflags", "+faststart", path.join(media, "whole.mp4"));
  ffmpeg(...picture, ...sound, "-t", "6", "-c:v", "libvpx", "-c:a", "libopus", path.join(media, "whole.webm"));
  ffmpeg("-t", "3.7", ...picture, "-t", "4", ...sound, "-c:v", "libx264", "-c:a", "aac", path.join(media, "sound-is-longer.mp4"));
  // 录屏：动了一秒，然后同一张停到第 5 秒。不带 B 帧，文件头才写满 5 秒；带着就只写 1 秒，和真录屏不一样，冤枉了它也看不出来。
  ffmpeg("-t", "6", ...picture, "-vf", "select='lt(n,24)+eq(n,120)'", "-fps_mode", "vfr", "-c:v", "libx264", "-bf", "0", path.join(media, "screen-stays-still.mp4"));
  downloadStopsAt(0, "whole.mp4", "only-the-header.mp4");
  downloadStopsAt(1, "whole.mp4", "first-second.mp4");
  downloadStopsAt(3, "whole.mp4", "first-half.mp4");
  downloadStopsAt(3, "whole.webm", "first-half.webm");
}, 60_000);
afterAll(() => { fs.rmSync(root, { recursive: true, force: true }); });
beforeEach(() => {
  vi.stubEnv("NOMI_PROJECTS_DIR", root);
  vi.stubEnv("NOMI_SETTINGS_DIR", path.join(root, ".settings"));
  vi.mocked(runBoundedProcess).mockClear();
});

/** 一段：哪份文件，从素材第几秒用起，用几秒。按顺序接着放。 */
type Use = [file: string, from: number, seconds: number];

async function exportFilm(...uses: Use[]) {
  const identity = await ensureWorkspaceProjectIdentity(root);
  let at = 0;
  const clips = uses.map(([assetId, from, seconds], index) => ({ id: `clip-${index}`, assetId, startFrame: at, endFrame: at += seconds * FPS, sourceStartFrame: from * FPS }));
  const { jobId } = await startExportJob({ projectId: PROJECT_ID, manifest: {
    version: 1, projectId: PROJECT_ID, createdAt: "2026-12-24T00:00:00.000Z",
    timeline: { fps: FPS, durationFrames: at, range: { startFrame: 0, endFrame: at }, tracks: [{ id: "video", kind: "video", clips }] },
    profile: { preset: "publish", container: "mp4", videoCodec: "h264", audioCodec: "none", audioMode: "mute", width: 160, height: 90, fps: FPS, pixelFormat: "yuv420p", quality: "small" },
    assets: Object.fromEntries(uses.map(([file]) => [file, { id: file, kind: "video", url: `nomi-local://asset/${PROJECT_ID}/assets/imported/${file}` }])),
    clipNames: Object.fromEntries(clips.map(({ id }) => [id, `<${id}>`])),
    diagnostics: { warnings: [] },
  } }, identity);
  await waitForExportJob(identity, jobId).catch(() => undefined);
  const { status, error, result } = getExportJobStatus(identity, jobId);
  const check = result?.selfCheck;
  return { status, error, seconds: check?.contentDecoded ? check.durationSeconds : undefined };
}
/** 为了查没下完，把素材真解了几遍。 */
const decodes = () => vi.mocked(runBoundedProcess).mock.calls.filter(([, args]) => args.includes("null") && args[args.indexOf("-i") + 1].startsWith(media)).length;
const films = () => (fs.existsSync(path.join(root, "exports")) ? fs.readdirSync(path.join(root, "exports")) : []);

it.each<[string, Use[], string]>([
  ["nothing but the header arrived", [["only-the-header.mp4", 0, 5]], "<clip-0>"],
  ["only the first second arrived", [["first-second.mp4", 0, 5]], "<clip-0>"],
  ["the clip starts after the point where the download stopped", [["whole.mp4", 0, 1], ["first-half.mp4", 4, 2]], "<clip-1>"],
  ["one clip of the file is fine and a later one is not", [["first-half.mp4", 0, 2], ["first-half.mp4", 2, 3]], "<clip-1>"],
  ["it is a webm", [["first-half.webm", 0, 5]], "<clip-0>"],
])("names the clip and exports nothing when %s", async (_case, uses, clip) => {
  const before = films();
  expect(await exportFilm(...uses)).toMatchObject({
    status: "failed",
    error: { name: "ExportClipError", code: "asset_unreadable", message: desktopT("export.assetUnreadable", { clips: clip, formats: "" }) },
  });
  expect(films()).toEqual(before);
}, 60_000);

it("exports a good film without decoding its videos an extra time, even when a clip outlasts its file", async () => {
  expect(await exportFilm(["whole.mp4", 1, 3], ["whole.mp4", 4, 4], ["sound-is-longer.mp4", 0, 4], ["screen-stays-still.mp4", 0, 5])).toMatchObject({ status: "succeeded", seconds: 16 });
  expect(decodes()).toBe(0);
}, 60_000);

it("exports once the clip is trimmed to the part that arrived, and blames none of the good videos next to it", async () => {
  expect(await exportFilm(["first-half.mp4", 0, 2.5], ["whole.mp4", 4, 4], ["sound-is-longer.mp4", 0, 4], ["screen-stays-still.mp4", 0, 5])).toMatchObject({ status: "succeeded", seconds: 15.5 });
  // FFmpeg 为没下完的那份抱怨过，所以每份都真解过一遍，一份也没冤枉。
  expect(decodes()).toBe(4);
}, 60_000);
