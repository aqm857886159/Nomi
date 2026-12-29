import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { desktopT } from "../desktopStrings";
import { ExportCancelledError, ExportClipError } from "../shared/contracts/exportTypes";
import type { ExportProfile } from "./exportTypes";
import { BT709_H264_VUI_BSF, BT709_OUTPUT_ARGS } from "./colorNormalize";
import { findUnfinishedVideo } from "./exportAssetProbe";
import { compileFfmpegFiltergraph, type FfmpegFiltergraphPlan } from "./ffmpegFiltergraph";
import { runBoundedProcess, type BoundedProcessOptions } from "./mediaProbe";
import { buildFilmMp4Args, renderFilm, type PreparedFilm } from "./renderFilm";
import { markHardwareEncoderFailed, resolveVideoEncoder, SOFTWARE_ENCODER } from "./videoEncoderPolicy";

// 进程运行器是真的（没进度超时、取消、只留日志尾巴都由它做），只把 ffmpeg 换成一段 node 脚本。
vi.mock("./mediaProbe", async (importOriginal) => ({ ...(await importOriginal<typeof import("./mediaProbe")>()), runBoundedProcess: vi.fn() }));
// 「是不是哪份视频没下完」由真 FFmpeg 的 unfinishedVideo.integration.test.ts 量；这里钉什么时候问、问完怎么收场。
vi.mock("./exportAssetProbe", async (importOriginal) => ({ ...(await importOriginal<typeof import("./exportAssetProbe")>()), findUnfinishedVideo: vi.fn(async () => null) }));
vi.mock("./videoEncoderPolicy", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./videoEncoderPolicy")>()),
  resolveVideoEncoder: vi.fn(async () => ({ kind: "libx264", hardware: false })),
  markHardwareEncoderFailed: vi.fn(),
}));
const { runBoundedProcess: runForReal } = await vi.importActual<typeof import("./mediaProbe")>("./mediaProbe");

const profile: ExportProfile = {
  preset: "publish", container: "mp4", videoCodec: "h264", audioCodec: "aac", audioMode: "mixdown", audioBitrateKbps: 192,
  width: 1920, height: 1080, fps: 30, pixelFormat: "yuv420p", quality: "standard",
};
const silent = { audioCodec: "none", audioMode: "mute" } as const;
const plan: FfmpegFiltergraphPlan = {
  inputs: [
    { assetId: "still", path: "/media/still.png", kind: "image", inputArgs: [] },
    { assetId: "voice", path: "/media/voice.wav", kind: "audio", inputArgs: [] },
  ],
  filterComplex: "[0:v]format=yuv420p[vout];[1:a]anull[aout]",
  videoOutputLabel: "[vout]",
  audioOutputLabel: "[aout]",
  warnings: [],
};

const build = (more: Partial<ExportProfile> = {}, audioOutputLabel: string | undefined = "[aout]") =>
  buildFilmMp4Args({ plan: { ...plan, audioOutputLabel }, profile: { ...profile, ...more }, outputPath: "/out/film.mp4" });

describe("buildFilmMp4Args", () => {
  it("reads the original files once each, takes the graph from a file, writes BT.709 tags, and maps picture and sound", () => {
    expect(build()).toEqual([
      "-y", "-hide_banner", "-loglevel", "error", "-progress", "pipe:2", "-nostats",
      "-i", "/media/still.png", "-i", "/media/voice.wav",
      "-filter_complex_script", "filtergraph.txt", "-map", "[vout]", "-map", "[aout]",
      "-r", "30", "-fps_mode", "cfr", "-c:v", "libx264", "-profile:v", "high", "-preset", "veryfast", "-crf", "23",
      ...BT709_OUTPUT_ARGS, "-bsf:v", BT709_H264_VUI_BSF,
      "-c:a", "aac", "-ar", "48000", "-ac", "2", "-b:a", "192k",
      "-movflags", "+faststart+write_colr", "/out/film.mp4",
    ]);
  });

  it("locks high quality to libx264 medium crf 18 (D-1214 #3) while small/standard use veryfast", () => {
    const highArgs = build({ quality: "high" });
    expect(highArgs[highArgs.indexOf("-preset") + 1]).toBe("medium");
    expect(highArgs[highArgs.indexOf("-crf") + 1]).toBe("18");
    expect(build({ quality: "small" })[build({ quality: "small" }).indexOf("-preset") + 1]).toBe("veryfast");
  });

  it("emits VideoToolbox hardware args with BT.709 VUI + colr when hardware encoder is selected", () => {
    const args = buildFilmMp4Args({
      plan,
      profile,
      outputPath: "/out/film.mp4",
      encoder: { kind: "h264_videotoolbox", hardware: true },
      arch: "arm64",
    });
    expect(args).toContain("h264_videotoolbox");
    expect(args).toContain("-allow_sw");
    expect(args).toContain("-q:v");
    expect(args).toContain("-colorspace");
    expect(args).toContain("bt709");
    expect(args).toContain("+faststart+write_colr");
  });

  it("writes no sound track for a silent film", () => {
    for (const args of [build(silent, undefined), build(silent)]) {
      expect(args).toContain("-an");
      expect(args).not.toContain("[aout]");
      expect(args).not.toContain("-c:a");
    }
  });

  it("follows the profile's frame rate and quality", () => {
    expect(build({ fps: 24 }).join(" ")).toContain("-r 24 ");
    expect([build({ quality: "small" }), build({ quality: "high" })].map((args) => args[args.indexOf("-crf") + 1])).toEqual(["28", "18"]);
  });

  it("refuses to drop the sound silently when the graph has none", () => {
    expect(() => buildFilmMp4Args({ plan: { ...plan, audioOutputLabel: undefined }, profile, outputPath: "/out/film.mp4" })).toThrow(/mixdown.*audio/i);
  });

  // Windows 一条命令（程序 + 全部参数）最多 32767 字；滤镜图写进文件以后，剩下的长度几乎全是素材路径。
  it("fits 90 clips with 200-character paths and 40 captions into one Windows command", () => {
    const assets = Object.fromEntries(Array.from({ length: 90 }, (_, index) => {
      const id = `shot-${index}`;
      return [id, { id, kind: "video" as const, absolutePath: `C:\\${id}\\`.padEnd(196, "长 a") + ".mp4", durationSeconds: 3, hasAudio: true }];
    }));
    const clips = Object.keys(assets).map((assetId, index) => ({ id: assetId, assetId, startFrame: index * 90, endFrame: index * 90 + 90 }));
    const film = compileFfmpegFiltergraph({
      manifest: {
        version: 1, projectId: "p", createdAt: "2026-12-23T00:00:00.000Z", profile, assets,
        timeline: { fps: 30, durationFrames: 8_100, range: { startFrame: 0, endFrame: 8_100 }, tracks: [{ id: "video", kind: "video", clips }] },
      },
      textOverlays: Array.from({ length: 40 }, (_, index) => ({ path: `text-overlay-${index}.png`, startFrame: index * 90, endFrame: index * 90 + 90 })),
    });
    const program = "C:\\".padEnd(200, "x");
    const args = buildFilmMp4Args({ plan: film, profile, outputPath: "C:\\".padEnd(200, "长 a") });
    const command = [program, ...args].map((part) => `"${part}"`).join(" ");

    expect(Object.values(assets).every(({ absolutePath }) => absolutePath.length === 200)).toBe(true);
    expect(film.filterComplex.length).toBeGreaterThan(32_767);
    expect(command.length).toBeLessThan(32_767);
  });
});

describe("renderFilm", () => {
  let projectDir = "";
  let workDir = "";
  let logPath = "";
  let film: PreparedFilm;
  /** 开始渲染时工作目录里有什么。 */
  let handedOver: Record<string, string>;

  beforeEach(() => {
    projectDir = fs.mkdtempSync(path.join(os.tmpdir(), "nomi-render-film-"));
    workDir = path.join(projectDir, ".nomi", "work");
    logPath = path.join(projectDir, "ffmpeg.log");
    const still = path.join(projectDir, "海边.png");
    fs.writeFileSync(still, "png");
    film = {
      manifest: {
        version: 1, projectId: "p", createdAt: "2026-12-23T00:00:00.000Z", profile: { ...profile, ...silent },
        timeline: { fps: 30, durationFrames: 60, range: { startFrame: 0, endFrame: 60 }, tracks: [{ id: "t", kind: "image", clips: [{ id: "c", assetId: "still", startFrame: 0, endFrame: 60 }] }] },
        assets: { still: { id: "still", kind: "image", absolutePath: still } },
      },
      clipNames: { c: "0:00 处的「镜 03」" },
      plan: { ...plan, inputs: [{ assetId: "still", path: still, kind: "image", inputArgs: [] }], audioOutputLabel: undefined },
      textImages: [{ path: "text-overlay-0.png", png: Buffer.from("caption") }],
    };
    handedOver = {};
    vi.mocked(findUnfinishedVideo).mockReset().mockResolvedValue(null);
    vi.mocked(resolveVideoEncoder).mockReset().mockResolvedValue(SOFTWARE_ENCODER);
    vi.mocked(markHardwareEncoderFailed).mockReset();
  });
  afterEach(() => {
    vi.restoreAllMocks();
    fs.rmSync(projectDir, { recursive: true, force: true });
  });

  /** 换成脚本跑的 ffmpeg。`out` 是要写的文件；时限按 `scale` 缩小，用真的时限规则跑得完。 */
  function ffmpegIs(script: string, scale = 1) {
    vi.mocked(runBoundedProcess).mockImplementation((_command, args, options: BoundedProcessOptions) => {
      handedOver = Object.fromEntries(fs.readdirSync(options.cwd!).map((name) => [name, fs.readFileSync(path.join(options.cwd!, name), "utf8")]));
      const prelude = `const fs = require("fs"); const out = process.argv[1]; const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
        const report = (seconds, state = "continue") => process.stderr.write("frame=1\\nout_time_ms=" + seconds * 1e6 + "\\nprogress=" + state + "\\n");
        (async () => { ${script} })();`;
      return runForReal(process.execPath, ["-e", prelude, args.at(-1)!], { ...options, timeoutMs: options.timeoutMs * scale });
    });
  }
  const render = (more: { signal?: AbortSignal; onProgress?: (ratio: number) => void } = {}) => renderFilm({ film, projectDir, workDir, outputName: "我的片子", logPath, ...more });
  const leftovers = () => (fs.existsSync(path.join(projectDir, "exports")) ? fs.readdirSync(path.join(projectDir, "exports")) : []);

  it("hands over the graph and the caption images, reports progress, and leaves only the film", async () => {
    ffmpegIs(`fs.writeFileSync(out, "film"); report(1); process.stderr.write("[mp4] odd timestamp\\n"); report(2, "end");`);
    const progress: Array<[number, string[]]> = [];

    const result = await render({ onProgress: (ratio) => progress.push([ratio, leftovers()]) });

    expect(handedOver).toEqual({ "filtergraph.txt": plan.filterComplex, "text-overlay-0.png": "caption" });
    expect(fs.readFileSync(result.absolutePath, "utf8")).toBe("film");
    expect(result).toMatchObject({ relativePath: expect.stringMatching(/^exports\/.*\.mp4$/), size: 4 });
    // 途中 exports 里没有半个文件：就算这时被强行结束，也不用谁来清。
    expect(progress).toEqual([[0.5, []], [1, []]]);
    expect(leftovers()).toEqual([path.basename(result.absolutePath)]);
    expect(fs.existsSync(workDir)).toBe(false);
    expect(fs.readFileSync(logPath, "utf8")).toBe("[mp4] odd timestamp\n");
  });

  describe("failures end in one sentence for the creator, with nothing half-made left behind", () => {
    afterEach(() => {
      expect(leftovers()).toEqual([]);
      expect(fs.existsSync(workDir)).toBe(false);
    });
    const half = `fs.writeFileSync(out, "half"); report(1);`;

    it("stops half-way: the raw reason stays in the log", async () => {
      ffmpegIs(`${half} process.stderr.write("Unknown encoder /Users/someone\\n"); process.exitCode = 1;`);
      await expect(render()).rejects.toMatchObject({ name: "ExportFailedError", code: "render_failed", message: desktopT("export.renderFailed"), cause: expect.objectContaining({ message: expect.stringContaining("Unknown encoder") }) });
      expect(fs.readFileSync(logPath, "utf8")).toBe("Unknown encoder /Users/someone\n");
    });

    it("says it ends well but writes nothing", async () => {
      ffmpegIs(`fs.writeFileSync(out, "");`);
      await expect(render()).rejects.toMatchObject({ code: "render_failed" });
    });

    it("names the clip whose file was deleted while rendering", async () => {
      ffmpegIs(`${half} fs.rmSync(${JSON.stringify(film.manifest.assets.still.absolutePath)}); process.exitCode = 1;`);
      await expect(render()).rejects.toMatchObject({ name: "ExportClipError", code: "missing_file", message: desktopT("export.assetGone", { clips: "0:00 处的「镜 03」" }) });
    });

    it("says the disk is full, whether ffmpeg or Nomi hits it first", async () => {
      ffmpegIs(`${half} process.stderr.write("av_interleaved_write_frame(): No space left on device\\n"); process.exitCode = 1;`);
      await expect(render()).rejects.toMatchObject({ code: "ENOSPC", message: desktopT("export.diskFull") });

      // FFmpeg 这回能出片：字幕图写不下要是被咽掉，就会交出一部少字幕的成片。
      ffmpegIs(`fs.writeFileSync(out, "film");`);
      const write = fs.promises.writeFile;
      vi.spyOn(fs.promises, "writeFile").mockImplementation(async (file, ...rest) => {
        if (String(file).endsWith("text-overlay-0.png")) throw Object.assign(new Error("ENOSPC: no space left on device, write"), { code: "ENOSPC" });
        return write(file, ...rest);
      });
      await expect(render()).rejects.toMatchObject({ code: "ENOSPC", message: desktopT("export.diskFull") });
    });

    it("says the encoder is missing when it cannot start", async () => {
      vi.mocked(runBoundedProcess).mockImplementation((_command, args, options) => runForReal(path.join(projectDir, "no-ffmpeg"), args, options));
      await expect(render()).rejects.toMatchObject({ code: "encoder_missing", message: desktopT("export.codecMissing") });
    });

    it("ends as a cancel, not as a failure", async () => {
      ffmpegIs(`${half} setInterval(() => {}, 1000);`);
      const controller = new AbortController();
      await expect(render({ signal: controller.signal, onProgress: () => controller.abort() })).rejects.toBeInstanceOf(ExportCancelledError);
    });

    // 时限 10 分钟按 1/400 缩成 1.5 秒：开头就没有进度、做到一半停住，都到点停。
    it.each([["before the first frame", ""], ["half-way", half]])("stops a render that makes no progress %s", async (_when, start) => {
      ffmpegIs(`${start} setInterval(() => report(${start ? 1 : 0}), 100);`, 1 / 400);
      await expect(render()).rejects.toMatchObject({ code: "render_failed", message: desktopT("export.stalled") });
    });
  });

  describe("asks whether a video is unfinished only when something looks wrong", () => {
    const cut = new ExportClipError("asset_unreadable", "0:00 处的「镜 03」读不出来");
    const complains = `process.stderr.write("[mov,mp4] stream 0, partial file\\n");`;
    const done = `fs.writeFileSync(out, "film"); report(2, "end");`;

    it("never asks about a film that rendered without a word", async () => {
      ffmpegIs(done);
      await expect(render()).resolves.toMatchObject({ size: 4 });
      expect(findUnfinishedVideo).not.toHaveBeenCalled();
    });

    it("asks once when ffmpeg finished but complained, even if minutes of progress followed", async () => {
      ffmpegIs(`${complains} process.stderr.write("frame=1\\nout_time_ms=1000\\nprogress=continue\\n".repeat(5000)); ${done}`);
      await expect(render()).resolves.toMatchObject({ size: 4 });
      expect(findUnfinishedVideo).toHaveBeenCalledExactlyOnceWith(film, undefined);
    });

    it.each([["finished with exit 0", done], ["stopped half-way", "process.exitCode = 69;"]])("hands over no film and names the clip when ffmpeg %s", async (_when, end) => {
      vi.mocked(findUnfinishedVideo).mockResolvedValue(cut);
      ffmpegIs(`${complains} ${end}`);
      await expect(render()).rejects.toBe(cut);
      expect(findUnfinishedVideo).toHaveBeenCalledTimes(1);
      expect(leftovers()).toEqual([]);
      expect(fs.existsSync(workDir)).toBe(false);
    });

    it("does not ask when the reason is already known", async () => {
      ffmpegIs(`process.stderr.write("No space left on device\\n"); process.exitCode = 1;`);
      await expect(render()).rejects.toMatchObject({ code: "ENOSPC" });
      expect(findUnfinishedVideo).not.toHaveBeenCalled();
    });

    it.each([["finished", done], ["stopped half-way", "process.exitCode = 69;"]])("a cancel while asking is a cancel, after ffmpeg %s", async (_when, end) => {
      const controller = new AbortController();
      vi.mocked(findUnfinishedVideo).mockImplementation(async (_film, signal) => {
        expect(signal).toBe(controller.signal);
        controller.abort();
        return null;
      });
      ffmpegIs(`${complains} ${end}`);
      await expect(render({ signal: controller.signal })).rejects.toBeInstanceOf(ExportCancelledError);
      expect(leftovers()).toEqual([]);
    });
  });

  // 同一把尺子（10 分钟 → 3 秒）。每条的总时长都超过时限：按总时长停、或者不给这一段宽限，都会红。
  describe("a render that is only slow is never stopped", () => {
    const minutes = (value: number) => `await sleep(${value * 300});`;

    it("creeps forward for longer than the limit", async () => {
      ffmpegIs(`for (let step = 1; step <= 5; step += 1) { ${minutes(3)} report(step / 5); } fs.writeFileSync(out, "film");`, 1 / 200);
      await expect(render()).resolves.toMatchObject({ size: 4 });
    });

    it("takes minutes before the first frame and minutes more to move the header to the front at the end", async () => {
      ffmpegIs(`${minutes(7)} report(2); fs.writeFileSync(out, "film"); ${minutes(7)} report(2, "end");`, 1 / 200);
      await expect(render()).resolves.toMatchObject({ size: 4 });
    });

    it("waits longer for the first frame when the source to decode through is long", async () => {
      film.manifest.assets.still = { ...film.manifest.assets.still, kind: "video", durationSeconds: 10 * 60 };
      ffmpegIs(`${minutes(15)} report(2, "end"); fs.writeFileSync(out, "film");`, 1 / 200);
      await expect(render()).resolves.toMatchObject({ size: 4 });
    });
  });

  it("lets a noisy render finish and keeps the last part of what it said", async () => {
    ffmpegIs(`for (let line = 0; line < 4000; line += 1) process.stderr.write("[h264] error while decoding MB " + line + "\\n"); fs.writeFileSync(out, "film");`);
    await expect(render()).resolves.toMatchObject({ size: 4 });
    const log = fs.readFileSync(logPath, "utf8");
    expect(log.length).toBeLessThanOrEqual(64 * 1024);
    expect(log).toMatch(/MB 3999\n$/);
  });

  it("keeps the finished film when its scratch folder cannot be removed", async () => {
    ffmpegIs(`fs.writeFileSync(out, "film");`);
    vi.spyOn(fs.promises, "rm").mockRejectedValue(Object.assign(new Error("injected EBUSY"), { code: "EBUSY" }));
    await expect(render()).resolves.toMatchObject({ size: 4 });
  });

  // Windows：播放器 / 资源管理器预览开着旧成品时改名会 EPERM。
  it("keeps trying while something else holds the finished file, on the long table, then reports", async () => {
    ffmpegIs(`fs.writeFileSync(out, "film");`);
    const rename = fs.promises.rename.bind(fs.promises);
    let attempts = 0;
    let heldFor = 2;
    vi.spyOn(fs.promises, "rename").mockImplementation(async (from, to) => {
      if (path.dirname(String(from)) !== workDir) return rename(from, to);
      attempts += 1;
      if (attempts <= heldFor) throw Object.assign(new Error("injected EPERM"), { code: "EPERM" });
      return rename(from, to);
    });

    await expect(render()).resolves.toMatchObject({ size: 4 });
    expect(attempts).toBe(3);

    [attempts, heldFor] = [0, Infinity];
    await expect(render()).rejects.toMatchObject({ code: "render_failed", cause: expect.objectContaining({ code: "EPERM" }) });
    expect(attempts).toBe(9);
    expect(leftovers()).toHaveLength(1);
  });

  describe("hardware encoder fallback and atomic cancellation safety", () => {
    it("falls back transparently to libx264 once when hardware encoder fails mid-render", async () => {
      vi.mocked(resolveVideoEncoder).mockResolvedValue({ kind: "h264_videotoolbox", hardware: true });
      const encodersSeen: string[] = [];
      vi.mocked(runBoundedProcess).mockImplementation((_command, args, options: BoundedProcessOptions) => {
        const encoder = args[args.indexOf("-c:v") + 1]!;
        encodersSeen.push(encoder);
        const script = encoder === "h264_videotoolbox"
          ? `fs.writeFileSync(out, "corrupt-hw"); process.stderr.write("VideoToolbox session failed\\n"); process.exitCode = 1;`
          : `fs.writeFileSync(out, "good-sw-mp4"); report(2, "end");`;
        const prelude = `const fs = require("fs"); const out = process.argv[1];
          const report = (s, st = "continue") => process.stderr.write("frame=1\\nout_time_ms=" + s * 1e6 + "\\nprogress=" + st + "\\n");
          (async () => { ${script} })();`;
        return runForReal(process.execPath, ["-e", prelude, args.at(-1)!], options);
      });

      const result = await render();
      expect(encodersSeen).toEqual(["h264_videotoolbox", "libx264"]);
      expect(markHardwareEncoderFailed).toHaveBeenCalledExactlyOnceWith("h264_videotoolbox");
      expect(fs.readFileSync(result.absolutePath, "utf8")).toBe("good-sw-mp4");
      expect(fs.existsSync(workDir)).toBe(false);
    });

    it("cancelling mid-hardware-render aborts immediately without falling back and preserves pre-existing exports byte-for-byte", async () => {
      const exportsDir = path.join(projectDir, "exports");
      fs.mkdirSync(exportsDir, { recursive: true });
      const existingFile = path.join(exportsDir, "previous-film.mp4");
      const existingBytes = Buffer.from("PREVIOUS-EXPORTED-MP4-BYTES");
      fs.writeFileSync(existingFile, existingBytes);

      vi.mocked(resolveVideoEncoder).mockResolvedValue({ kind: "h264_videotoolbox", hardware: true });
      const encodersSeen: string[] = [];
      vi.mocked(runBoundedProcess).mockImplementation((_command, args, options: BoundedProcessOptions) => {
        encodersSeen.push(args[args.indexOf("-c:v") + 1]!);
        const prelude = `const fs = require("fs"); const out = process.argv[1];
          fs.writeFileSync(out, "half-new");
          process.stderr.write("frame=1\\nout_time_ms=1000000\\nprogress=continue\\n");
          setInterval(() => {}, 1000);`;
        return runForReal(process.execPath, ["-e", prelude, args.at(-1)!], options);
      });

      const controller = new AbortController();
      await expect(render({ signal: controller.signal, onProgress: () => controller.abort() })).rejects.toBeInstanceOf(ExportCancelledError);

      expect(encodersSeen).toEqual(["h264_videotoolbox"]);
      expect(markHardwareEncoderFailed).not.toHaveBeenCalled();
      expect(leftovers()).toEqual(["previous-film.mp4"]);
      expect(fs.readFileSync(existingFile).equals(existingBytes)).toBe(true);
      expect(fs.existsSync(workDir)).toBe(false);
    });

    it("cancelling inside beforeCommit hook never moves the staged file into exports and preserves previous MP4", async () => {
      const exportsDir = path.join(projectDir, "exports");
      fs.mkdirSync(exportsDir, { recursive: true });
      const existingFile = path.join(exportsDir, "previous-film.mp4");
      fs.writeFileSync(existingFile, "OLD-GOOD-MP4");

      ffmpegIs(`fs.writeFileSync(out, "new-film"); report(2, "end");`);
      const controller = new AbortController();
      await expect(renderFilm({
        film, projectDir, workDir, outputName: "我的片子", logPath, signal: controller.signal,
        beforeCommit: async (stagedPath) => {
          expect(fs.existsSync(stagedPath)).toBe(true);
          expect(leftovers()).toEqual(["previous-film.mp4"]);
          controller.abort();
        },
      })).rejects.toBeInstanceOf(ExportCancelledError);

      expect(leftovers()).toEqual(["previous-film.mp4"]);
      expect(fs.readFileSync(existingFile, "utf8")).toBe("OLD-GOOD-MP4");
      expect(fs.existsSync(workDir)).toBe(false);
    });
  });
});
