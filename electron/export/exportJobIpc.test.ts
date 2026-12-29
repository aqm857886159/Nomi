import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { desktopT } from "../desktopStrings";
import { ExportCancelledError, ExportFailedError } from "../shared/contracts/exportTypes";
import type { ExportJobProjectIdentity } from "./exportJobManager";
import { renderFilm, type RenderFilmOptions } from "./renderFilm";
// 静态导入（vi.mock 会提升到它们前面）：runtime 的导入图很重，负载下冷导入可达十几秒。放在用例体里 await import 时，
// 第一个用例要替整个文件付这笔账，超时被放弃后它仍在后台把导出任务建出来、留在单例里，后面的用例全被拖红
// （2026-10-10 负载下复现：第一个用例 15 秒超时，后面 9 个报「已有导出在进行」）。静态导入发生在收集阶段，不计入任何用例的超时。
import * as projectRepository from "../projects/repository";
import * as runtime from "../runtime";
import * as workspaceProjectIdentity from "../workspace/workspaceProjectIdentity";

// 导出任务从建出来到有结局（2026-12-23 起建任务和开始渲染是同一步）。走真入口、真项目目录，只替换编码那一段。
vi.mock("./renderFilm", async (importOriginal) => ({ ...(await importOriginal<typeof import("./renderFilm")>()), renderFilm: vi.fn() }));

vi.mock("electron", () => ({
  app: {
    getPath: (name: string) => path.join(os.tmpdir(), "nomi-electron-mock", name),
    getAppPath: () => process.cwd(),
  },
}));

const PROJECT_ID = "project-1";
let tempRoot = "";

/** 只有一张标题卡：不带素材，测的是任务，不是素材检查。 */
function makeManifest(more: Record<string, unknown> = {}) {
  return {
    version: 1,
    projectId: PROJECT_ID,
    createdAt: "2026-05-24T00:00:00.000Z",
    timeline: { fps: 30, durationFrames: 30, range: { startFrame: 0, endFrame: 30 }, tracks: [] },
    profile: {
      preset: "publish", container: "mp4", videoCodec: "h264", audioCodec: "none", audioMode: "mute",
      width: 1920, height: 1080, fps: 30, pixelFormat: "yuv420p", quality: "standard",
    },
    assets: {},
    textOverlays: [{ id: "title", startFrame: 0, endFrame: 30, pngBase64: "AAAA" }],
    ...more,
  };
}

function manifestWithClip(kind: "video" | "audio", asset: Record<string, unknown>, audio?: Record<string, unknown>) {
  return makeManifest({
    timeline: {
      fps: 30, durationFrames: 30, range: { startFrame: 0, endFrame: 30 },
      tracks: [{ id: "track", kind, clips: [{ id: "clip-1", assetId: "asset1", startFrame: 0, endFrame: 30, ...(audio ? { audio } : {}) }] }],
    },
    assets: { asset1: { id: "asset1", kind, ...asset } },
    clipNames: { "clip-1": "0:00 处的「雨夜」" },
  });
}

async function exportProjectIdentity(): Promise<ExportJobProjectIdentity> {
  const projectDir = projectRepository.projectDirById(PROJECT_ID);
  if (!projectDir) throw new Error(`Project ${PROJECT_ID} was not found`);
  const { projectId, immutableProjectUuid, projectGeneration, canonicalRootDigest } = await workspaceProjectIdentity.ensureWorkspaceProjectIdentity(projectDir);
  return { projectId, immutableProjectUuid, projectGeneration, canonicalRootDigest };
}

function writeOutput(projectDir: string) {
  const absolutePath = path.join(projectDir, "exports", "mock.mp4");
  fs.mkdirSync(path.dirname(absolutePath), { recursive: true });
  fs.writeFileSync(absolutePath, "mp4");
  return { absolutePath, relativePath: "exports/mock.mp4", size: 3 };
}

/** 渲染停在半路，等用例放行；取消照真的那样以 ExportCancelledError 收场。 */
function holdRender() {
  let finish!: () => void;
  let fail!: (error: Error) => void;
  vi.mocked(renderFilm).mockImplementationOnce(({ projectDir, signal }) => new Promise((resolve, reject) => {
    finish = () => resolve(writeOutput(projectDir));
    fail = reject;
    signal?.addEventListener("abort", () => reject(new ExportCancelledError()));
  }));
  return { finish: () => finish(), fail: (error: Error) => fail(error) };
}

const start = (manifest: unknown = makeManifest()) => runtime.startExportJob({ projectId: PROJECT_ID, manifest, outputName: "demo" });

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(renderFilm).mockImplementation(async ({ projectDir, onProgress, beforeCommit }: RenderFilmOptions) => {
    onProgress?.(0.4);
    const out = writeOutput(projectDir);
    await beforeCommit?.(out.absolutePath);
    return out;
  });
  tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "nomi-export-job-ipc-test-"));
  vi.stubEnv("NOMI_PROJECTS_DIR", tempRoot);
  vi.stubEnv("NOMI_SETTINGS_DIR", path.join(tempRoot, ".settings"));
  runtime.createProject({ id: PROJECT_ID, rootPath: tempRoot, name: "Project One", version: 1 });
});

afterEach(() => {
  vi.unstubAllEnvs();
  fs.rmSync(tempRoot, { recursive: true, force: true });
});

describe("an export job is rendering from the moment it exists", () => {
  it("renders to the end with nobody waiting (window closed or reloaded), and the reopened page finds the film", async () => {
    const render = holdRender();
    const { jobId } = await start();
    const identity = await exportProjectIdentity();
    expect(renderFilm).toHaveBeenCalledTimes(1);
    expect(runtime.getExportJobStatus(identity, jobId)).toMatchObject({ id: jobId, projectId: PROJECT_ID, projectDir: tempRoot, outputName: "demo", status: "encoding" });

    render.finish();
    await vi.waitFor(() => expect(runtime.listExportJobs(identity)).toMatchObject([{ id: jobId, status: "succeeded", result: { relativeOutputPath: "exports/mock.mp4", bytes: 3, durationMs: 1000 } }]));
  });

  it("hands the film to a wait that arrives long after the render finished, and to every later one", async () => {
    const { jobId } = await start();
    const identity = await exportProjectIdentity();
    await vi.waitFor(() => expect(runtime.getExportJobStatus(identity, jobId).status).toBe("succeeded"));

    await expect(runtime.waitForExportJob(identity, jobId)).resolves.toMatchObject({ relativePath: "exports/mock.mp4", size: 3 });
    await expect(runtime.waitForExportJob(identity, jobId)).resolves.toMatchObject({ relativePath: "exports/mock.mp4" });
    expect(renderFilm).toHaveBeenCalledTimes(1);
  });

  it("ends as cancelled when cancel lands right after start, and cancelling twice is harmless", async () => {
    holdRender();
    const { jobId } = await start();
    const identity = await exportProjectIdentity();

    await expect(runtime.cancelExportJob(identity, jobId)).resolves.toEqual({ ok: true });

    expect(vi.mocked(renderFilm).mock.calls[0][0].signal?.aborted).toBe(true);
    await expect(runtime.waitForExportJob(identity, jobId)).rejects.toBeInstanceOf(ExportCancelledError);
    await expect(runtime.cancelExportJob(identity, jobId)).resolves.toEqual({ ok: true });
    const snapshot = runtime.getExportJobStatus(identity, jobId);
    expect(snapshot).toMatchObject({ status: "cancelled", cancelled: true });
    expect(snapshot.result).toBeUndefined();
    expect(snapshot.error).toBeUndefined();
  });

  it("records a failure nobody was waiting for, in words for the creator, and lets them export again", async () => {
    const render = holdRender();
    const { jobId } = await start();
    const identity = await exportProjectIdentity();

    render.fail(new Error("ffmpeg exited with code 1: /Users/someone/secret.mp4"));
    await vi.waitFor(() => expect(runtime.getExportJobStatus(identity, jobId).status).toBe("failed"));

    expect(runtime.getExportJobStatus(identity, jobId).error).toMatchObject({ name: "ExportFailedError", code: "render_failed", message: desktopT("export.renderFailed") });
    await expect(runtime.waitForExportJob(identity, jobId)).rejects.toBeInstanceOf(ExportFailedError);
    const again = await start();
    await expect(runtime.waitForExportJob(identity, again.jobId)).resolves.toMatchObject({ size: 3 });
  });

  it("gives a second project identity nothing: no list, no wait, no cancel", async () => {
    const render = holdRender();
    const { jobId } = await start();
    const identity = await exportProjectIdentity();
    const replacement = { ...identity, projectGeneration: identity.projectGeneration + 1 };

    expect(runtime.listExportJobs(identity).map((job) => job.id)).toEqual([jobId]);
    expect(runtime.listExportJobs(replacement)).toEqual([]);
    await expect(runtime.waitForExportJob(replacement, jobId)).rejects.toThrow(/project.*identity|does not belong/i);
    await expect(runtime.cancelExportJob(replacement, jobId)).rejects.toThrow(/project.*identity|does not belong/i);

    render.finish();
    await expect(runtime.waitForExportJob(identity, jobId)).resolves.toMatchObject({ size: 3 });
  });
});

describe("an export that cannot be made says so before any job exists", () => {
  afterEach(async () => {
    expect(renderFilm).not.toHaveBeenCalled();
    expect(runtime.listExportJobs(await exportProjectIdentity())).toEqual([]);
  });

  it("rejects missing and unknown projectId", async () => {
    await expect(runtime.startExportJob({ manifest: makeManifest() })).rejects.toThrow(/projectId is required/i);
    await expect(runtime.startExportJob({ projectId: "missing", manifest: makeManifest() })).rejects.toThrow(/Project not found/i);
  });

  it("refuses an empty timeline in words", async () => {
    await expect(start(makeManifest({ textOverlays: [] }))).rejects.toMatchObject({ code: "empty_timeline", message: desktopT("export.emptyTimeline") });
  });

  it.each([
    ["a file that is not in the project", { url: "nomi-local://project-1/assets/video.webm" }],
    ["a renderer-supplied absolutePath next to it", { url: "nomi-local://project-1/assets/video.webm", absolutePath: __filename }],
  ])("names the clip for %s", async (_case, asset) => {
    await expect(start(manifestWithClip("video", asset))).rejects.toMatchObject({
      name: "ExportClipError", code: "asset_unreadable", message: desktopT("export.assetUnreadable", { clips: "0:00 处的「雨夜」", formats: "" }),
    });
  });

  it.each([
    ["an absolutePath without a URL", () => manifestWithClip("video", { absolutePath: __filename })],
    ["a clip volume outside the contract", () => {
      fs.mkdirSync(path.join(tempRoot, "assets"), { recursive: true });
      fs.writeFileSync(path.join(tempRoot, "assets", "tone.wav"), "not-a-real-wave");
      return manifestWithClip("audio", { url: "nomi-local://asset/project-1/assets/tone.wav" }, { gainDb: 1, muted: false, fadeInFrames: 0, fadeOutFrames: 0 });
    }],
    ["no manifest at all", () => null],
  ])("keeps the English contract error out of the creator's sentence for %s", async (_case, manifest) => {
    await expect(start(manifest())).rejects.toMatchObject({ name: "ExportFailedError", code: "timeline_invalid", message: desktopT("export.timelineInvalid"), cause: expect.any(Error) });
  });
});

describe("export job table inflight probe (tests/setup/inflightWork.ts)", () => {
  it("counts a job left active and settles it so the next job on the same project can start", async () => {
    const probe = (globalThis as Record<symbol, Map<string, { count: () => number; settle: () => Promise<void> }> | undefined>)[Symbol.for("nomi.inflightProbes")]?.get("export-jobs");
    expect(probe).toBeDefined();
    holdRender();
    await start();
    expect(probe!.count()).toBe(1);
    await expect(start()).rejects.toMatchObject({ code: "export_running", message: desktopT("export.alreadyRunning") });
    await probe!.settle();
    expect(probe!.count()).toBe(0);
    const { jobId } = await start();
    await runtime.cancelExportJob(await exportProjectIdentity(), jobId);
    expect(probe!.count()).toBe(0);
  });
});
