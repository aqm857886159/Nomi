import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { resolveFfmpegPath } from "./ffmpegRunner";
import ffprobeInstaller from "@ffprobe-installer/ffprobe";
import { buildFilmMp4Args } from "./renderFilm";
import { compileFfmpegFiltergraph } from "./ffmpegFiltergraph";
import type { NomiRenderManifestV1 } from "./exportManifest";
import type { FfmpegTextOverlayInput } from "./ffmpegTextOverlayGraph";
import { resolveActiveTextClipsAtFrame } from "../../src/workbench/timeline/timelineMath";
import type { TimelineState } from "../../src/workbench/timeline/timelineTypes";
import { loadTimeline } from "../../src/workbench/timeline/kernel/timelineSavedForm";
import { buildRenderManifestRequest } from "../../src/workbench/export/renderManifest";
import type { LocalTimeline } from "../../src/workbench/export/timelineMedia";
import { createPreviewVideoStagePlanner } from "../../src/workbench/preview/previewVideoStagePlan";

const ffmpegPath = resolveFfmpegPath();
const ffprobePath = ffprobeInstaller.path;
const nullDevice = process.platform === "win32" ? "NUL" : "/dev/null";

describe("FFmpeg clip audio integration", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "nomi-clip-audio-"));
  const sourcePath = path.join(root, "source.wav");
  const outputPath = path.join(root, "rendered.mp4");

  beforeAll(() => {
    const generated = spawnSync(ffmpegPath, [
      "-y",
      "-hide_banner",
      "-loglevel", "error",
      "-f", "lavfi",
      "-i", "sine=frequency=1000:sample_rate=48000:duration=2",
      "-c:a", "pcm_s16le",
      sourcePath,
    ], { encoding: "utf8" });
    expect(generated.status, generated.stderr).toBe(0);
  });

  afterAll(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("renders gain and fades to a playable AAC MP4", () => {
    const manifest: NomiRenderManifestV1 = {
      version: 1,
      projectId: "audio-integration",
      createdAt: "2026-08-28T00:00:00.000Z",
      timeline: {
        fps: 30,
        durationFrames: 60,
        range: { startFrame: 0, endFrame: 60 },
        tracks: [{
          id: "audio",
          kind: "audio",
          clips: [{
            id: "tone",
            assetId: "tone",
            startFrame: 0,
            endFrame: 60,
            sourceStartFrame: 0,
            sourceEndFrame: 60,
            audio: { gainDb: -6, muted: false, fadeInFrames: 15, fadeOutFrames: 15 },
          }],
        }],
      },
      profile: {
        preset: "publish",
        container: "mp4",
        videoCodec: "h264",
        audioCodec: "aac",
        audioMode: "mixdown",
        audioBitrateKbps: 128,
        width: 64,
        height: 64,
        fps: 30,
        pixelFormat: "yuv420p",
        quality: "small",
      },
      assets: {
        tone: { id: "tone", kind: "audio", absolutePath: sourcePath, durationSeconds: 2 },
      },
    };
    const plan = compileFfmpegFiltergraph({ manifest });
    fs.writeFileSync(path.join(root, "filtergraph.txt"), plan.filterComplex);

    const rendered = spawnSync(ffmpegPath, buildFilmMp4Args({ plan, profile: manifest.profile, outputPath }), { cwd: root, encoding: "utf8", maxBuffer: 10 * 1024 * 1024 });
    expect(rendered.status, rendered.stderr).toBe(0);
    expect(fs.statSync(outputPath).size).toBeGreaterThan(0);

    const probed = spawnSync(ffprobePath, [
      "-v", "error",
      "-select_streams", "a:0",
      "-show_entries", "stream=codec_name",
      "-of", "json",
      outputPath,
    ], { encoding: "utf8" });
    expect(probed.status, probed.stderr).toBe(0);
    expect(JSON.parse(probed.stdout)).toMatchObject({ streams: [{ codec_name: "aac" }] });

    const meanVolume = (mediaPath: string): number => {
      const measured = spawnSync(ffmpegPath, [
        "-hide_banner",
        "-i", mediaPath,
        "-vn",
        "-af", "atrim=start=0.75:end=1.25,volumedetect",
        "-f", "null",
        nullDevice,
      ], { encoding: "utf8", maxBuffer: 10 * 1024 * 1024 });
      expect(measured.status, measured.stderr).toBe(0);
      const match = measured.stderr.match(/mean_volume:\s*(-?\d+(?:\.\d+)?) dB/);
      expect(match, measured.stderr).not.toBeNull();
      return Number(match?.[1]);
    };

    const attenuation = meanVolume(outputPath) - meanVolume(sourcePath);
    expect(attenuation).toBeGreaterThan(-7);
    expect(attenuation).toBeLessThan(-5);
  }, 30_000);
});

// 每张素材帧的像素里写着「哪段素材、第几帧」，导出后逐帧读回来，和按帧号算出的答案比。
// 黑底亮度在 20 以下，素材只用 40–190，所以露底板认得出来，也不会和画面混。
describe("每一帧显示哪张画面", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "nomi-frame-identity-"));
  const SIZE = 64;
  const BLACK_BASE = "底板";
  const FPS = [24, 25, 29.97, 30, 60];
  const TITLE = 64;
  type Piece = { source: number; startFrame: number; endFrame: number; sourceStart: number; still?: boolean };

  const ffmpeg = (args: string[]): Buffer => {
    const result = spawnSync(ffmpegPath, ["-hide_banner", "-loglevel", "error", "-y", ...args], { cwd: root, maxBuffer: 64 * 1024 * 1024 });
    expect(result.status, String(result.stderr)).toBe(0);
    return result.stdout;
  };

  // 画面分上下两排共八格：前七格是帧号的四进制七位，最后一格是素材编号。
  const CELL = "(floor(X*4/W)+4*floor(Y*2/H))";
  const sourceFrames = (rate: number): number => Math.max(128, rate * 1.6);
  const makeSource = (source: number, rate: number, extension: string, frames = extension === "png" ? 1 : sourceFrames(rate)): string => {
    const file = path.join(root, `${source}-${rate}-${frames}.${extension}`);
    if (fs.existsSync(file)) return file;
    const pattern = `geq=lum='40+50*if(eq(${CELL},7),${source},mod(floor(N/pow(4,${CELL})),4))'`;
    ffmpeg([
      "-f", "lavfi", "-i", `color=black:size=${SIZE}x${SIZE}:rate=${rate},format=gray,${pattern}`, "-frames:v", String(frames),
      ...(extension === "png" ? [] : ["-c:v", "libx264", "-qp", "0", "-pix_fmt", "yuv420p"]), file,
    ]);
    return file;
  };

  const lumaCells = (frame: Buffer): number[] =>
    [16, 48].flatMap((y) => [8, 24, 40, 56].map((x) => frame[y * SIZE + x]));
  const sourceCells = (source: number, frame: number): number[] =>
    [...[0, 1, 2, 3, 4, 5, 6].map((digit) => 40 + 50 * (Math.floor(frame / 4 ** digit) % 4)), 40 + 50 * source];
  const describeCells = (cells: number[]): string => {
    if (cells.every((value) => value < 20)) return BLACK_BASE;
    const digits = cells.map((value) => Math.round((value - 40) / 50));
    return `素材${digits[7]} 第${digits.slice(0, 7).reduce((sum, digit, index) => sum + digit * 4 ** index, 0)}帧`;
  };

  /** 按真实导出命令编码，再逐帧读回全部像素。 */
  const exportPixels = (manifest: NomiRenderManifestV1, textOverlays: FfmpegTextOverlayInput[] = []): Buffer => {
    const plan = compileFfmpegFiltergraph({ manifest, textOverlays });
    // 画面显示哪一张只由整数帧决定：图里不许再出现按秒开关画面的写法。
    expect(plan.filterComplex).not.toMatch(/enable=|\/TB/);
    const outputPath = path.join(root, "out.mp4");
    fs.writeFileSync(path.join(root, "filtergraph.txt"), plan.filterComplex);
    ffmpeg(buildFilmMp4Args({ plan, profile: manifest.profile, outputPath }));
    return ffmpeg(["-i", outputPath, "-fps_mode", "passthrough", "-vf", "format=gray", "-f", "rawvideo", "-"]);
  };
  const exportCells = (...film: Parameters<typeof exportPixels>): number[][] => {
    const pixels = exportPixels(...film);
    return Array.from({ length: pixels.length / SIZE ** 2 }, (_, frame) =>
      lumaCells(pixels.subarray(frame * SIZE ** 2, (frame + 1) * SIZE ** 2)));
  };
  const sheetCells = (manifest: NomiRenderManifestV1, frames: number[]): number[][] => {
    const graph = compileFfmpegFiltergraph({ manifest, frames });
    const pixels = ffmpeg(["-copyts", "-start_at_zero", ...graph.inputs.flatMap((each) => [...each.inputArgs, "-i", each.path]),
      "-filter_complex", graph.filterComplex, "-map", graph.videoOutputLabel, "-fps_mode", "passthrough", "-pix_fmt", "gray", "-f", "rawvideo", "-"]);
    expect(pixels.length).toBe(frames.length * SIZE ** 2);
    return frames.map((_, index) => lumaCells(pixels.subarray(index * SIZE ** 2)));
  };
  const profileAt = (fps: number): NomiRenderManifestV1["profile"] => ({
    preset: "publish", container: "mp4", videoCodec: "h264", audioCodec: "none", audioMode: "mute",
    width: SIZE, height: SIZE, fps, pixelFormat: "yuv420p", quality: "high",
  });

  const cutPieces = (firstStart: number): Piece[] => {
    const pieces: Piece[] = [];
    let startFrame = firstStart;
    // 长短不一的 16 段首尾相接：切点落到各种余数上，素材起点也各不相同。
    for (const [index, length] of [7, 8, 5, 11, 6, 13, 1, 9, 10, 7, 12, 5, 8, 14, 6, 11].entries()) {
      pieces.push({ source: 1 + (index % 2), startFrame, endFrame: startFrame + length, sourceStart: (index * 5) % 23 });
      startFrame += length;
    }
    return pieces;
  };

  const layouts = {
    "图片开头、硬切、留空隙、素材不够长的视频收尾": (sourceLength: number) => {
      const cuts = cutPieces(4);
      const gapEnd = cuts.at(-1)!.endFrame + 3;
      return {
        pieces: [
          { source: 0, startFrame: 0, endFrame: 4, sourceStart: 0, still: true },
          ...cuts,
          { source: 2, startFrame: gapEnd, endFrame: gapEnd + 17, sourceStart: Math.floor(sourceLength) - 12 },
        ],
      };
    },
    "视频开头、留空隙、溶解、图片收尾": () => {
      const cuts = cutPieces(0);
      const from = cuts.at(-1)!.endFrame + 2;
      const seam = from + 13;
      return {
        pieces: [
          ...cuts,
          { source: 1, startFrame: from, endFrame: seam, sourceStart: 6 },
          { source: 2, startFrame: seam, endFrame: seam + 15, sourceStart: 2 },
          { source: 0, startFrame: seam + 15, endFrame: seam + 16, sourceStart: 0, still: true },
        ],
        dissolve: { seam, frames: 6 },
      };
    },
  } satisfies Record<string, (sourceLength: number) => { pieces: Piece[]; dissolve?: { seam: number; frames: number } }>;

  afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

  it("5.04 秒的一镜换成 5.06 秒，30 帧时间轴保留同样的 151 格", () => {
    const fps = 30, durationFrames = Math.round(5.04 * fps);
    const clip = { id: "take", assetId: "take", startFrame: 0, endFrame: durationFrames, sourceStartFrame: 0, sourceEndFrame: durationFrames };
    const cells = exportCells({
      version: 1, projectId: "fractional-seconds", createdAt: "2026-12-30T00:00:00.000Z",
      timeline: { fps, durationFrames, range: { startFrame: 0, endFrame: durationFrames }, tracks: [{ id: "visual", kind: "visual", clips: [clip] }] },
      profile: profileAt(fps),
      assets: { take: { id: "take", kind: "video", absolutePath: makeSource(1, 50, "mp4", 253), durationSeconds: 5.06 } },
    });
    expect(cells.map(describeCells)).toEqual(Array.from({ length: 151 }, (_, index) => describeCells(sourceCells(1, Math.floor(index * 50 / fps)))));
  });

  it.each([59, 54, 30])("重拍窗口 %i 帧填满 60 帧，逐帧核对成片和联系表", (available) => {
    const fps = 30, from = 3, durationFrames = 60;
    // 源文件在窗口外还有画面，慢放要按时间取到半帧，定格不能越过裁点。
    const clip = { id: "take", assetId: "take", startFrame: 0, endFrame: durationFrames, sourceStartFrame: from, sourceEndFrame: from + available };
    const manifest: NomiRenderManifestV1 = {
      version: 1, projectId: "take", createdAt: "2026-12-30T00:00:00.000Z",
      timeline: { fps, durationFrames, range: { startFrame: 0, endFrame: durationFrames }, tracks: [{ id: "visual", kind: "visual", clips: [clip] }] },
      profile: profileAt(fps),
      assets: { take: { id: "take", kind: "video", absolutePath: makeSource(1, 60, "mp4"), hasAudio: false } },
    };
    const expected = Array.from({ length: durationFrames }, (_, frame) => {
      const source = available === 30 ? 2 * Math.min(frame, available - 1) : Math.floor(2 * frame * available / durationFrames);
      return describeCells(sourceCells(1, 2 * from + source));
    });
    expect(exportCells(manifest).map(describeCells)).toEqual(expected);

    const frames = [0, 1, 17, 32, 59];
    expect(sheetCells(manifest, frames).map(describeCells)).toEqual(frames.map((frame) => expected[frame]));
  });

  it("叠层上定格接慢放，整片和联系表都从停住的最后一格开始叠化", () => {
    const fps = 30;
    const manifest: NomiRenderManifestV1 = {
      version: 1, projectId: "overlay-takes", createdAt: "2026-12-30T00:00:00.000Z", profile: profileAt(fps),
      timeline: {
        fps, durationFrames: 150, range: { startFrame: 0, endFrame: 150 },
        tracks: [
          { id: "base", kind: "visual", clips: [{ id: "bg", assetId: "bg", startFrame: 0, endFrame: 150 }] },
          { id: "over", kind: "visual", clips: [
            { id: "held", assetId: "held", startFrame: 0, endFrame: 90, sourceStartFrame: 3, sourceEndFrame: 33 },
            { id: "slow", assetId: "slow", startFrame: 90, endFrame: 150, sourceStartFrame: 0, sourceEndFrame: 54 },
          ] },
        ],
        transitions: [{ fromClipId: "held", toClipId: "slow", type: "dissolve", durationFrames: 6 }],
      },
      assets: {
        bg: { id: "bg", kind: "image", absolutePath: makeSource(0, 1, "png") },
        held: { id: "held", kind: "video", absolutePath: makeSource(1, fps, "mp4") },
        slow: { id: "slow", kind: "video", absolutePath: makeSource(2, fps, "mp4") },
      },
    };
    const frames = [29, 89, 90, 96, 149];
    const expected = [[1, 32], [1, 32], [1, 32], [2, 5], [2, 53]].map(([id, n]) => describeCells(sourceCells(id, n)));
    const film = exportCells(manifest);
    expect(frames.map((n) => describeCells(film[n]))).toEqual(expected);
    expect(sheetCells(manifest, frames).map(describeCells)).toEqual(expected);
  });

  const cases = Object.keys(layouts).flatMap((layout) => [
    // 120 / 240 帧的素材，下一张常常只晚不到 1 毫秒：取帧时的容差不许把它提前拿来。
    ...FPS.flatMap((fps) => [24, 30, 60, 120, 240].map((rate) => ({ layout, fps, rate, extension: "mp4" }))),
    // mkv 只存整毫秒：同帧率的素材也带取整抖动，不许因此重帧或丢帧。
    ...[24, 30].map((fps) => ({ layout, fps, rate: fps, extension: "mkv" })),
  ]);

  it.each(cases)("$layout：时间轴 $fps，素材 $rate $extension", ({ layout, fps, rate, extension }) => {
    const sourceLength = (sourceFrames(rate) * fps) / rate;
    const { pieces, dissolve } = layouts[layout as keyof typeof layouts](sourceLength) as { pieces: Piece[]; dissolve?: { seam: number; frames: number } };
    const durationFrames = pieces.at(-1)!.endFrame;
    const manifest: NomiRenderManifestV1 = {
      version: 1,
      projectId: "frame-identity",
      createdAt: "2026-12-22T00:00:00.000Z",
      timeline: {
        fps,
        durationFrames,
        range: { startFrame: 0, endFrame: durationFrames },
        tracks: [{
          id: "visual",
          kind: "visual",
          clips: pieces.map((piece, index) => ({
            id: `piece${index}`,
            assetId: `source${piece.source}`,
            startFrame: piece.startFrame,
            endFrame: piece.endFrame,
            sourceStartFrame: piece.sourceStart,
            sourceEndFrame: piece.sourceStart + piece.endFrame - piece.startFrame,
          })),
        }],
        transitions: pieces.flatMap((piece, index) => piece.startFrame === dissolve?.seam
          ? [{ fromClipId: `piece${index - 1}`, toClipId: `piece${index}`, type: "dissolve" as const, durationFrames: dissolve.frames }]
          : []),
      },
      profile: profileAt(fps),
      assets: Object.fromEntries([0, 1, 2].map((source) => [`source${source}`, {
        id: `source${source}`,
        kind: source === 0 ? "image" as const : "video" as const,
        absolutePath: makeSource(source, source === 0 ? 1 : rate, source === 0 ? "png" : extension),
      }])),
    };

    // 不晚于这一刻的最近一张；素材放完了就停在它的最后一格。
    const cellsAt = (piece: Piece, frame: number): number[] => {
      const sourceSlot = Math.min(Math.ceil(sourceLength) - 1, piece.sourceStart + frame - piece.startFrame);
      return sourceCells(piece.source, piece.still ? 0 : Math.floor((sourceSlot * rate) / fps + 1e-6));
    };
    const expected = Array.from({ length: durationFrames }, (_, frame) => {
      const index = pieces.findIndex((piece) => frame >= piece.startFrame && frame < piece.endFrame);
      if (index < 0) return BLACK_BASE;
      const own = cellsAt(pieces[index], frame);
      const progress = dissolve && pieces[index].startFrame === dissolve.seam ? (frame - dissolve.seam) / dissolve.frames : 1;
      if (progress >= 1) return describeCells(own);
      // 溶解段：前一段停在末帧，按进度混进后一段。混出来的亮度也逐帧核，转场长短差一帧就对不上。
      const held = cellsAt(pieces[index - 1], dissolve!.seam - 1);
      return held.map((value, cell) => value * (1 - progress) + own[cell] * progress);
    });

    const shown = exportCells(manifest).map((cells, frame) => {
      const wanted = expected[frame];
      return Array.isArray(wanted) && wanted.every((value, cell) => Math.abs(value - cells[cell]) < 8) ? wanted : describeCells(cells);
    });
    expect(shown).toEqual(expected);
  }, 120_000);

  // 从存盘文件走到成片：转场只有 type 不同，别的全一样。
  it.each([
    [480, 832, 1080, 1920], [832, 480, 1920, 1080], [768, 1376, 1080, 1920], [1376, 768, 1920, 1080], [720, 1280, 1080, 1920],
  ])("%i×%i 填满 %i×%i：四条边都是画面，不露黑线", (sourceWidth, sourceHeight, width, height) => {
    const file = path.join(root, `solid-${sourceWidth}x${sourceHeight}.png`);
    ffmpeg(["-f", "lavfi", "-i", `color=gray:size=${sourceWidth}x${sourceHeight}`, "-frames:v", "1", file]);
    const pixels = exportPixels({
      version: 1, projectId: "fill-edges", createdAt: "2026-12-26T00:00:00.000Z",
      timeline: {
        fps: 30, durationFrames: 1, range: { startFrame: 0, endFrame: 1 },
        tracks: [{ id: "video", kind: "visual", clips: [{ id: "solid", assetId: "solid", startFrame: 0, endFrame: 1, transform: { fit: "cover" } }] }],
      },
      profile: { ...profileAt(30), width, height },
      assets: { solid: { id: "solid", kind: "image", absolutePath: file } },
    });
    const row = (y: number) => pixels[y * width + width / 2];
    const column = (x: number) => pixels[(height / 2) * width + x];
    expect([row(0), row(height - 1), column(0), column(width - 1)].filter((luma) => luma < 100)).toEqual([]);
  });

  it("新版的转场读成硬切：清单里多这一条，成片每一帧的像素都不变", () => {
    const film = (transitions: object[]) => {
      const clips = [1, 2, 1].map((source, index) => ({
        id: `piece${index}`, type: "video", sourceNodeId: `node${index}`, label: "", url: `nomi-local://asset/project/${source}`,
        startFrame: index * 20, endFrame: index * 20 + 20, frameCount: 60, offsetStartFrame: 7 * index, offsetEndFrame: 40 - 7 * index,
      }));
      const { timeline } = loadTimeline({ version: 2, fps: 30, scale: 1, playheadFrame: 0, tracks: [{ id: "videoTrack", type: "video", clips }], textClips: [], transitions });
      const request = buildRenderManifestRequest({ projectId: "unseen-transition", timeline: timeline as TimelineState as LocalTimeline, aspectRatio: "16:9", resolution: "720p", quality: "high", preset: "publish" });
      const assets = Object.fromEntries(Object.entries(request.assets).map(([id, asset]) => [id, { id, kind: "video" as const, absolutePath: makeSource(Number(asset.url?.at(-1)), 30, "mp4") }]));
      const pixels = exportPixels({ ...request, profile: profileAt(30), assets } as NomiRenderManifestV1);
      return { transitions: request.timeline.transitions, pixels, frames: pixels.length / SIZE ** 2 };
    };
    const seam = { fromClipId: "piece0", toClipId: "piece1", durationFrames: 8 };
    const [without, unseen, dissolve] = [film([]), film([{ ...seam, type: "glitch", seed: 7 }]), film([{ ...seam, type: "dissolve" }])];
    expect([without.transitions, unseen.transitions]).toEqual([undefined, [{ ...seam, type: "cut" }]]);
    expect([without.frames, unseen.frames]).toEqual([60, 60]);
    expect(unseen.pixels.equals(without.pixels)).toBe(true);
    expect(dissolve.pixels.equals(without.pixels)).toBe(false); // 比得出差别，上一行才算数
  }, 120_000);

  // 画面叠着几行：预览按行排出来的那一叠，自己照份量叠一遍，和成片逐帧比。最下面垫着老项目的图片，最上面是一张图片。
  it.each(["dissolve", "fade"] as const)("上面那行盖住下面：预览和成片每一帧同一张，上面那行转场（%s）时不闪黑", (type) => {
    const piece = (id: string, source: number, startFrame: number, endFrame: number) => ({
      id, type: source ? "video" : "image", sourceNodeId: `node-${id}`, label: "", url: `nomi-local://asset/project/${source}`,
      startFrame, endFrame, frameCount: source ? 60 : endFrame - startFrame, offsetStartFrame: 0, offsetEndFrame: source ? 60 - (endFrame - startFrame) : 0,
    });
    const { timeline } = loadTimeline({ version: 1, fps: 30, scale: 1, playheadFrame: 0, textClips: [], transitions: [{ fromClipId: "over-a", toClipId: "over-b", type, durationFrames: 8 }], tracks: [
      { id: "imageTrack", type: "image", clips: [piece("under", 0, 0, 60)] },
      { id: "videoTrack", type: "video", clips: [piece("main-a", 1, 0, 20), piece("main-b", 2, 20, 40)] },
      { id: "videoTrack-2", type: "video", clips: [piece("over-a", 2, 10, 25), piece("over-b", 1, 25, 50)] },
      { id: "videoTrack-3", type: "video", clips: [piece("top", 0, 36, 44)] },
    ] });
    const request = buildRenderManifestRequest({ projectId: "stacked", timeline: timeline as TimelineState as LocalTimeline, aspectRatio: "16:9", resolution: "720p", quality: "high", preset: "publish" });
    const assets = Object.fromEntries(Object.entries(request.assets).map(([id, { kind, url }]) => [id, { id, kind, absolutePath: makeSource(Number(url?.at(-1)), kind === "image" ? 1 : 30, kind === "image" ? "png" : "mp4") }]));
    const film = exportCells({ ...request, profile: profileAt(30), assets } as NomiRenderManifestV1);

    const plan = createPreviewVideoStagePlanner(timeline);
    const cellsOf = (clip: { url?: string; type: string; startFrame: number }, frame: number) => sourceCells(Number(clip.url?.at(-1)), clip.type === "image" ? 0 : frame - clip.startFrame);
    const preview = Array.from({ length: 60 }, (_, frame) => {
      const { backdrops, rows } = plan(frame, false);
      const stack = [...backdrops.map(({ clip }) => [{ clip, opacity: 1 }]), ...rows.map((row) => row.slots.filter((slot) => slot.opacity > 0))];
      return stack.reduce((below, shown) => below.map((value, cell) => shown.reduce((sum, { clip, opacity }) =>
        sum + opacity * (cellsOf(clip, Math.min(frame, clip.endFrame - 1))[cell] - value), value)), Array<number>(8).fill(0));
    });
    expect(film.map((cells, frame) => cells.every((value, cell) => Math.abs(value - preview[frame][cell]) < 8) ? preview[frame] : cells)).toEqual(preview);
    // 比得出差别，上一行才算数：四行各有自己露面的时候。
    expect([5, 15, 38, 55].map((frame) => describeCells(film[frame]))).toEqual(["素材1 第5帧", "素材2 第5帧", "素材0 第0帧", "素材0 第0帧"]);
  }, 120_000);

  // 每条字幕只涂自己的格子：单数条在上排、双数条在下排、标题在上排最后一格，谁和谁同屏都读得出来。
  it.each(FPS)("字幕起止和预览同一批帧：时间轴 %s", (fps) => {
    const captions: Array<{ id: number; startFrame: number; endFrame: number }> = [];
    let startFrame = 3;
    for (const [id, length] of [7, 8, 5, 11, 6, 13, 1, 9, 10, 7, 12, 5, 8, 14, 6, 11, 9, 4, 13, 7, 10, 12].entries()) {
      captions.push({ id, startFrame, endFrame: startFrame + length });
      // 其余 20 处首尾相接，只有这一处隔开 1 帧。
      startFrame += length + (id === 11 ? 1 : 0);
    }
    const durationFrames = captions.at(-1)!.endFrame;
    const texts = [...captions, { id: TITLE, startFrame: 25, endFrame: 91 }];
    const timeline = { textClips: texts.map((text) => ({ ...text, id: String(text.id) })) } as TimelineState;
    const manifest: NomiRenderManifestV1 = {
      version: 1,
      projectId: "text-identity",
      createdAt: "2026-12-22T00:00:00.000Z",
      timeline: { fps, durationFrames, range: { startFrame: 0, endFrame: durationFrames }, tracks: [] },
      profile: profileAt(fps),
      assets: {},
    };
    const cellsOf = (id: number): number[] => id === TITLE ? [3] : id % 2 === 0 ? [0, 1, 2] : [4, 5, 6];
    const overlays = texts.map(({ id, ...range }) => {
      const file = path.join(root, `text-${id}.png`);
      const [first, ...rest] = cellsOf(id);
      const value = `40+50*mod(floor(${id}/pow(4,${CELL}-${first})),4)`;
      if (!fs.existsSync(file)) {
        ffmpeg(["-f", "lavfi", "-i", `color=black:size=${SIZE}x${SIZE},format=rgba,geq=r='${value}':g='${value}':b='${value}':a='255*between(${CELL},${first},${first + rest.length})'`, "-frames:v", "1", file]);
      }
      return { path: file, ...range };
    });
    const shown = exportCells(manifest, overlays).map((cells) => texts.filter(({ id }) =>
      cellsOf(id).every((cell, digit) => Math.abs(cells[cell] - sourceCells(0, id)[digit]) < 8),
    ).map(({ id }) => String(id)));
    const preview = Array.from({ length: durationFrames }, (_, frame) => resolveActiveTextClipsAtFrame(timeline, frame).map(({ id }) => id));
    expect(shown).toEqual(preview);
  }, 120_000);
});
