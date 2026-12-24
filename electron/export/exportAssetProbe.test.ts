import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { getDesktopLocale, setDesktopLocale, type DesktopLocale } from "../desktopLocale";
import { desktopT } from "../desktopStrings";
import { ExportCancelledError, ExportFailedError } from "../shared/contracts/exportTypes";
import { findUnfinishedVideo, probeExportAssets } from "./exportAssetProbe";
import type { NomiRenderAsset } from "./exportManifest";
import { BoundedProcessError, decodeMediaFile, MediaDecodeError, MediaProbeError, probeMediaMetadata, runBoundedProcess, type BoundedProcessOptions, type MediaProbeMetadata } from "./mediaProbe";

// 概念 export.asset-probe 的边界测试（docs/fixes/2026-10-24-export-probe-failure-silent-audio.root-cause.json）：
// 入口 = probeExportAssets；形状 = 视频 / 音频 / 图片；失败 = ffprobe 不可用 / 单个文件读不出（每一种探测错误码）；
// 边界 = 读不出的一次全点名、几个几个一起查、取消不报失败、导出目录里不许有第二个探测入口。
vi.mock("./mediaProbe", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./mediaProbe")>()),
  probeMediaMetadata: vi.fn(),
  decodeMediaFile: vi.fn(async () => undefined),
  runBoundedProcess: vi.fn(),
}));

const LOCALES: readonly DesktopLocale[] = ["zh-CN", "en"];
const NEXT_STEP: Record<DesktopLocale, string> = { "zh-CN": "下一步：", en: "Next:" };

function asset(id: string, kind: NomiRenderAsset["kind"], fileName: string): NomiRenderAsset {
  return { id, kind, absolutePath: path.join(path.sep, "project", "assets", "imported", `gen-1735-${fileName}`) };
}

function probeResult(hasAudio: boolean): MediaProbeMetadata {
  return hasAudio
    ? { kind: "video", hasAudio: true, durationSeconds: 4.5, audioCodec: "aac", streamCount: 2 }
    : { kind: "video", hasAudio: false, durationSeconds: 4.5, streamCount: 1 };
}

/** 每个素材在时间轴上各占一段，第 N 个从第 3N 秒开始。叫法由界面交来：盘上的文件名不是它，不许拿来点名。 */
function onTimeline(...assets: NomiRenderAsset[]) {
  const clips = assets.map((item, index) => ({ id: `clip-${item.id}`, assetId: item.id, startFrame: index * 90, endFrame: index * 90 + 90 }));
  return {
    manifest: {
      timeline: { fps: 30, durationFrames: assets.length * 90, range: { startFrame: 0, endFrame: assets.length * 90 }, tracks: [{ id: "track", kind: "video" as const, clips }] },
      assets: Object.fromEntries(assets.map((item) => [item.id, item])),
    },
    clipNames: Object.fromEntries(clips.map((clip) => [clip.id, calledOnTimeline(clip.assetId)])),
  };
}

const calledOnTimeline = (assetId: string) => `<${assetId}>`;

async function probeFailure(assets: NomiRenderAsset[], options?: { signal?: AbortSignal }): Promise<Error> {
  return probeExportAssets(onTimeline(...assets), options).then(
    () => { throw new Error("expected probeExportAssets to reject"); },
    (error: Error) => error,
  );
}

let initialLocale: DesktopLocale;
beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(decodeMediaFile).mockResolvedValue();
  initialLocale = getDesktopLocale();
});
afterEach(() => setDesktopLocale(initialLocale));

describe("probeExportAssets: a successful probe gives every sound-capable asset a definite verdict", () => {
  it("keeps sound when the probe finds an audio stream (regression: same plan as before)", async () => {
    vi.mocked(probeMediaMetadata).mockResolvedValue(probeResult(true));

    const result = await probeExportAssets(onTimeline(asset("clip", "video", "voice.mp4")));

    expect(result.anyHasAudio).toBe(true);
    expect(result.assets.clip).toMatchObject({ hasAudio: true, durationSeconds: 4.5, audioCodec: "aac" });
    // 只读文件头：没下完的视频等出了问题再查，好片子开导前不为它多等。
    expect(decodeMediaFile).not.toHaveBeenCalled();
    expect(runBoundedProcess).not.toHaveBeenCalled();
  });

  it("records an explicit false when the media truly has no audio (regression: still silent, still exports)", async () => {
    vi.mocked(probeMediaMetadata).mockResolvedValue(probeResult(false));

    const result = await probeExportAssets(onTimeline(asset("clip", "video", "broll.mp4")));

    expect(result.anyHasAudio).toBe(false);
    expect(result.assets.clip.hasAudio).toBe(false);
    expect(result.assets.clip).toMatchObject({ durationSeconds: 4.5 });
  });

  it("reads one frame of an image, as leniently as the render does and with a deadline, and passes it through", async () => {
    const still = asset("still", "image", "poster.png");

    const result = await probeExportAssets(onTimeline(still));

    expect(probeMediaMetadata).not.toHaveBeenCalled();
    expect(decodeMediaFile).toHaveBeenCalledExactlyOnceWith(still.absolutePath, "video", { lenient: true, lowPriority: true, timeoutMs: 15_000, signal: undefined });
    expect(result.assets.still).toEqual(still);
    expect(result.anyHasAudio).toBe(false);
  });

  it("lets an image through when reading it only ran out of time: slow is not broken", async () => {
    vi.mocked(decodeMediaFile).mockRejectedValue(new MediaDecodeError(true));
    const still = asset("still", "image", "poster.png");
    await expect(probeExportAssets(onTimeline(still))).resolves.toMatchObject({ assets: { still } });
  });

  it("probes audio assets with the same rule as video assets", async () => {
    vi.mocked(probeMediaMetadata).mockResolvedValue({ kind: "audio", hasAudio: true, durationSeconds: 9, audioCodec: "mp3", streamCount: 1 });

    const result = await probeExportAssets(onTimeline(asset("music", "audio", "bgm.mp3")));

    expect(result.anyHasAudio).toBe(true);
    expect(result.assets.music).toMatchObject({ hasAudio: true, audioCodec: "mp3" });
  });
});

describe.each(["video", "audio"] as const)("probeExportAssets: a %s file that cannot be read", (kind) => {
  const fileName = kind === "video" ? "interview-take2.mp4" : "score.m4a";

  it.each(["probe_failed", "missing_file", "unsupported_media", "invalid_probe_output"] as const)(
    "%s → the export fails naming the file, with a next step",
    async (code) => {
      vi.mocked(probeMediaMetadata).mockRejectedValue(new MediaProbeError(code, "ffprobe said no"));

      const error = await probeFailure([asset("a", kind, fileName)]);

      expect(error).toBeInstanceOf(ExportFailedError);
      expect(error).toMatchObject({ name: "ExportClipError", code: "asset_unreadable", message: expect.stringContaining("<a>"), cause: expect.any(MediaProbeError) });
    },
  );

  it("treats an unexpected error from the probe as this file being unreadable, not as silence", async () => {
    vi.mocked(probeMediaMetadata).mockRejectedValue(new Error("EACCES: permission denied, stat"));

    const error = await probeFailure([asset("a", kind, fileName)]);

    expect(error).toMatchObject({ code: "asset_unreadable", message: expect.stringContaining("<a>") });
  });

  it.each(LOCALES)("says which clip, when, and what to do next in %s", async (locale) => {
    setDesktopLocale(locale);
    vi.mocked(probeMediaMetadata).mockRejectedValue(new MediaProbeError("probe_failed", "moov atom not found"));

    const error = await probeFailure([asset("a", kind, fileName)]);

    expect(error.message).toBe(desktopT("export.assetUnreadable", { clips: "<a>", formats: "" }, locale));
    expect(error.message).not.toContain(fileName);
  });
});

describe("probeExportAssets: the media check is unavailable", () => {
  it.each(LOCALES)("reports the capability as unavailable with the reinstall step in %s, without blaming the file", async (locale) => {
    setDesktopLocale(locale);
    vi.mocked(probeMediaMetadata).mockRejectedValue(new MediaProbeError("probe_unavailable", "ffprobe executable could not be resolved"));

    const error = await probeFailure([asset("a", "video", "perfectly-fine.mp4"), asset("b", "image", "fine.png")]);

    expect(error).toBeInstanceOf(ExportFailedError);
    expect(error).toMatchObject({ code: "probe_unavailable" });
    expect((error as Error).message).toBe(desktopT("export.probeUnavailable", {}, locale));
    expect((error as Error).message).toContain(NEXT_STEP[locale]);
    expect((error as Error).message).not.toContain("perfectly-fine.mp4");
  });

  it.each([
    ["zh-CN", "导出没有开始：读取素材的组件不可用，没法检查片段。下一步：重新安装 Nomi（不需要单独安装 FFmpeg）。"],
    ["en", "The export did not start: the component that reads your media is unavailable, so Nomi can't check your clips. Next: reinstall Nomi (you don't need to install FFmpeg separately)."],
  ] as const)("reports an unavailable media check on an image-only timeline in %s", async (locale, message) => {
    setDesktopLocale(locale);
    vi.mocked(decodeMediaFile).mockRejectedValueOnce(new MediaProbeError("probe_unavailable", "media reader unavailable"));

    const error = await probeFailure([asset("still", "image", "poster.png")]);

    expect(error).toBeInstanceOf(ExportFailedError);
    expect(error).toMatchObject({ code: "probe_unavailable", message });
    expect(error.message).not.toMatch(/声音|音频|sound|audio/i);
  });

  it("uses a different message from a single unreadable file (two failures, two next steps)", () => {
    for (const locale of LOCALES) {
      expect(desktopT("export.probeUnavailable", {}, locale)).not.toBe(desktopT("export.assetUnreadable", { clips: "x.mp4" }, locale));
    }
  });
});

describe("probeExportAssets: boundaries", () => {
  it("names every clip it cannot read in one go, and says when a video file only has sound", async () => {
    vi.mocked(probeMediaMetadata).mockImplementation(async (inputPath) => {
      if (inputPath.endsWith("broken.wav")) throw new MediaProbeError("probe_failed", "truncated");
      if (inputPath.endsWith("voice-only.mp4")) return { kind: "audio", hasAudio: true, durationSeconds: 9, streamCount: 1 };
      return probeResult(true);
    });
    vi.mocked(decodeMediaFile).mockImplementation(async (inputPath) => {
      if (inputPath.endsWith("half.png")) throw new MediaDecodeError();
    });

    const error = await probeFailure([
      asset("good", "video", "good.mp4"), asset("broken", "audio", "broken.wav"), asset("half", "image", "half.png"),
      asset("fine", "image", "fine.png"), asset("voice", "video", "voice-only.mp4"),
    ]);

    const named = ["<broken>", "<half>", desktopT("export.clipWithoutPicture", { clip: "<voice>" })];
    expect(error).toMatchObject({ code: "asset_unreadable", message: desktopT("export.assetUnreadable", { clips: named.join("、"), formats: desktopT("export.imageFormats") }) });
  });

  it.each(LOCALES)("says which image formats work, in %s", async (locale) => {
    setDesktopLocale(locale);
    vi.mocked(decodeMediaFile).mockRejectedValue(new MediaDecodeError());

    const error = await probeFailure([asset("still", "image", "a.png")]);

    expect(error.message).toBe(desktopT("export.assetUnreadable", { clips: "<still>", formats: desktopT("export.imageFormats", {}, locale) }, locale));
    expect(error.message).not.toMatch(/a\.png|\{\{/);
  });

  it("names at most five and counts the rest", async () => {
    vi.mocked(decodeMediaFile).mockRejectedValue(new MediaDecodeError());

    const error = await probeFailure(Array.from({ length: 90 }, (_, index) => asset(`i${index}`, "image", `shot-${index}.png`)));

    expect(error.message).toContain("<i4>");
    expect(error.message).not.toContain("<i5>");
    expect(error.message).toContain("90");
  });

  it("reads several at once, but never more than eight", async () => {
    let running = 0;
    let most = 0;
    vi.mocked(decodeMediaFile).mockImplementation(async () => {
      most = Math.max(most, running += 1);
      await new Promise((resolve) => setTimeout(resolve, 5));
      running -= 1;
    });

    await probeExportAssets(onTimeline(...Array.from({ length: 40 }, (_, index) => asset(`i${index}`, "image", `${index}.png`))));

    expect(decodeMediaFile).toHaveBeenCalledTimes(40);
    expect(most).toBe(Math.min(8, os.cpus().length));
  });

  it("does not start probing once the export was cancelled", async () => {
    const controller = new AbortController();
    controller.abort();

    const error = await probeFailure([asset("a", "video", "a.mp4")], { signal: controller.signal });

    expect(error).toBeInstanceOf(ExportCancelledError);
    expect(probeMediaMetadata).not.toHaveBeenCalled();
  });

  it("reports a cancel during probing as a cancel even though ffprobe was killed with a failure", async () => {
    const controller = new AbortController();
    vi.mocked(probeMediaMetadata).mockImplementation((_path, options) => new Promise((_resolve, reject) => {
      options?.signal?.addEventListener("abort", () => reject(new MediaProbeError("probe_failed", "ffprobe process cancelled")), { once: true });
    }));

    const pending = probeFailure([asset("a", "video", "a.mp4")], { signal: controller.signal });
    await vi.waitFor(() => expect(probeMediaMetadata).toHaveBeenCalledTimes(1));
    controller.abort();
    const error = await pending;

    expect(error).toBeInstanceOf(ExportCancelledError);
    expect(vi.mocked(probeMediaMetadata).mock.calls[0]?.[1]).toMatchObject({ signal: controller.signal });
  });

  it("reports a cancel that lands right after a successful probe as a cancel, not as a finished probe", async () => {
    const controller = new AbortController();
    vi.mocked(probeMediaMetadata).mockImplementation(async () => {
      controller.abort();
      return probeResult(true);
    });

    const error = await probeFailure([asset("a", "video", "a.mp4")], { signal: controller.signal });

    expect(error).toBeInstanceOf(ExportCancelledError);
  });
});

// 真的视频、真的 FFmpeg 在 unfinishedVideo.integration.test.ts。这里只钉「判不出来一律不算坏」和花了几次解码。
describe("findUnfinishedVideo: only a picture that really ends early counts", () => {
  const video = (id: string) => asset(id, "video", `${id}.mp4`);
  const said = (pictureSeconds: number | undefined) => vi.mocked(probeMediaMetadata).mockResolvedValue({ kind: "video", hasAudio: true, durationSeconds: 9, streamCount: 2, ...(pictureSeconds === undefined ? {} : { pictureSeconds }) });
  /** 解码走到第几秒；`stage` 是 FFmpeg 自己收尾时才报的那一行。 */
  const decodesTo = (seconds: number, stage: "end" | "continue" = "end") => vi.mocked(runBoundedProcess).mockImplementation(async (_command, _args, options: BoundedProcessOptions) => {
    options.onProgress?.({ outTimeMs: seconds * 1000, stage });
    return { code: 0, stdout: "", stderr: "whatever it says" };
  });

  it("names the clip, as an error the timeline can recognise, and stops at the first broken file", async () => {
    said(3);
    decodesTo(1);
    await expect(findUnfinishedVideo(onTimeline(video("a"), video("b")))).resolves.toMatchObject({ name: "ExportClipError", code: "asset_unreadable", message: desktopT("export.assetUnreadable", { clips: "<a>", formats: "" }) });
    expect(runBoundedProcess).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["the picture ends 0.4 s early", () => { said(3); decodesTo(2.6); }],
    ["the file is shorter than the clip: its last frame is held", () => { said(2); decodesTo(2); }],
    ["nothing says how long the picture is", () => { said(undefined); decodesTo(0); }],
    ["the check was killed before it finished", () => { said(3); decodesTo(1, "continue"); }],
    ["the check cannot start", () => { said(3); vi.mocked(runBoundedProcess).mockRejectedValue(new BoundedProcessError("spawn_failed")); }],
    ["the check hangs", () => { said(3); vi.mocked(runBoundedProcess).mockRejectedValue(new BoundedProcessError("timeout")); }],
    ["the file cannot be probed any more", () => { vi.mocked(probeMediaMetadata).mockRejectedValue(new MediaProbeError("probe_failed", "gone")); }],
  ])("does not blame a video when %s", async (_case, arrange) => {
    arrange();
    await expect(findUnfinishedVideo(onTimeline(video("a")))).resolves.toBeNull();
  });

  it("goes on to the next file when one cannot be judged", async () => {
    said(3);
    decodesTo(1);
    vi.mocked(runBoundedProcess).mockRejectedValueOnce(new BoundedProcessError("timeout"));
    await expect(findUnfinishedVideo(onTimeline(video("a"), video("b")))).resolves.toMatchObject({ message: expect.stringContaining("<b>") });
  });

  it("stops, without blaming anything, when the export is cancelled", async () => {
    const controller = new AbortController();
    said(3);
    vi.mocked(runBoundedProcess).mockImplementation(async (_command, _args, { signal }) => {
      expect(signal).toBe(controller.signal);
      controller.abort();
      throw new BoundedProcessError("cancelled");
    });
    await expect(findUnfinishedVideo(onTimeline(video("a"), video("b")), controller.signal)).resolves.toBeNull();
    expect(runBoundedProcess).toHaveBeenCalledTimes(1);
  });

  it("has nothing to decode in a film of pictures and sound", async () => {
    await expect(findUnfinishedVideo(onTimeline(asset("still", "image", "a.png"), asset("song", "audio", "a.mp3")))).resolves.toBeNull();
    expect(probeMediaMetadata).not.toHaveBeenCalled();
    expect(runBoundedProcess).not.toHaveBeenCalled();
  });
});

describe("export.asset-probe has a single door inside electron/export", () => {
  it("only exportAssetProbe.ts probes media in the export directory (no caller can try/catch its own probe again)", () => {
    const exportDir = path.join(process.cwd(), "electron", "export");
    const callers = fs.readdirSync(exportDir)
      .filter((name) => name.endsWith(".ts") && !name.endsWith(".test.ts") && name !== "mediaProbe.ts")
      .filter((name) => /\b(?:probeMedia(?:Metadata|Bytes)|decodeMediaFile)\s*\(/.test(fs.readFileSync(path.join(exportDir, name), "utf8")));

    expect(callers).toEqual(["exportAssetProbe.ts"]);
  });
});
