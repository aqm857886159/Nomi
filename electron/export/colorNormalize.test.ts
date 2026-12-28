import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import ffprobeInstaller from "@ffprobe-installer/ffprobe";
import { afterAll, describe, expect, it } from "vitest";
import {
  BT709_SETPARAMS,
  buildBlackFrameSource,
  buildColorNormalizeScaleFilter,
  buildTextOverlayColorFilter,
  classifyInputColor,
} from "./colorNormalize";
import type { NomiRenderManifestV1 } from "./exportManifest";
import { compileFfmpegFiltergraph } from "./ffmpegFiltergraph";
import { resolveFfmpegPath } from "./ffmpegRunner";
import { parseFfprobeJson } from "./mediaProbe";
import { buildFilmMp4Args } from "./renderFilm";

describe("classifyInputColor & filter builders", () => {
  it("classifies standard BT.709 tv H.264 as already target BT.709 tv", () => {
    expect(classifyInputColor({
      kind: "video", width: 1920, height: 1080, pixelFormat: "yuv420p",
      colorRange: "tv", colorSpace: "bt709", colorPrimaries: "bt709", colorTransfer: "bt709",
    })).toEqual({
      inRange: "tv",
      inMatrix: "bt709",
      isHdr: false,
      isAlreadyTargetBt709Tv: true,
    });
  });

  it("matches Chromium GuessColorSpace for untagged HD (>=720p -> bt709) vs untagged SD (<720p -> bt601)", () => {
    expect(classifyInputColor({ kind: "video", width: 1920, height: 1080 })).toMatchObject({
      inRange: "tv", inMatrix: "bt709", isHdr: false, isAlreadyTargetBt709Tv: false,
    });
    expect(classifyInputColor({ kind: "video", width: 640, height: 480 })).toMatchObject({
      inRange: "tv", inMatrix: "bt601", isHdr: false, isAlreadyTargetBt709Tv: false,
    });
  });

  it("classifies full-range phone / AI inputs (pc / yuvj420p) and images as inRange=pc", () => {
    expect(classifyInputColor({ kind: "video", width: 1920, height: 1080, pixelFormat: "yuvj420p", colorSpace: "bt709" })).toMatchObject({
      inRange: "pc", inMatrix: "bt709", isAlreadyTargetBt709Tv: false,
    });
    expect(classifyInputColor({ kind: "video", width: 1920, height: 1080, colorRange: "pc" })).toMatchObject({
      inRange: "pc", inMatrix: "bt709", isAlreadyTargetBt709Tv: false,
    });
    expect(classifyInputColor({ kind: "image", width: 1024, height: 1024 })).toEqual({
      inRange: "pc", inMatrix: null, isHdr: false, isAlreadyTargetBt709Tv: false,
    });
  });

  it("detects HDR HLG / PQ / BT.2020 inputs and inserts zscale+tonemap before BT.709 scale", () => {
    const hdr = classifyInputColor({
      kind: "video", width: 1920, height: 1080, pixelFormat: "yuv420p10le",
      colorPrimaries: "bt2020", colorTransfer: "arib-std-b67", colorSpace: "bt2020nc", colorRange: "tv",
    });
    expect(hdr.isHdr).toBe(true);
    expect(hdr.isAlreadyTargetBt709Tv).toBe(false);
    const filter = buildColorNormalizeScaleFilter({
      asset: { kind: "video", width: 1920, height: 1080, pixelFormat: "yuv420p10le", colorPrimaries: "bt2020", colorTransfer: "arib-std-b67", colorSpace: "bt2020nc" },
      width: 1920, height: 1080, forceAspectRatio: "decrease",
    });
    expect(filter).toContain("tonemap=hable");
    expect(filter).toContain("out_color_matrix=bt709:in_range=tv:out_range=tv");
  });

  it("pre-normalizes RGBA text overlays to BT.709 yuva420p and tags black source without double pc->tv shift", () => {
    expect(buildTextOverlayColorFilter()).toBe(
      `scale=in_range=pc:out_range=tv:out_color_matrix=bt709:flags=accurate_rnd+full_chroma_int,format=yuva420p,${BT709_SETPARAMS}`,
    );
    const black = buildBlackFrameSource(1920, 1080, 24, "1", "bg");
    expect(black).toContain("format=yuv420p");
    expect(black).toContain(BT709_SETPARAMS);
    expect(black).not.toContain("in_range=pc");
  });
});

describe("BT.709 color parity real FFmpeg integration", () => {
  const ffmpegPath = resolveFfmpegPath();
  const ffprobePath = ffprobeInstaller.path;
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "nomi-bt709-parity-"));

  afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

  const runFfmpeg = (args: string[]): Buffer => {
    const res = spawnSync(ffmpegPath, ["-y", "-hide_banner", "-loglevel", "error", ...args], {
      cwd: root, maxBuffer: 64 * 1024 * 1024,
    });
    expect(res.status, String(res.stderr)).toBe(0);
    return res.stdout;
  };

  const probe = (file: string) => {
    const res = spawnSync(ffprobePath, ["-v", "error", "-print_format", "json", "-show_format", "-show_streams", file], {
      encoding: "utf8",
    });
    expect(res.status, res.stderr).toBe(0);
    return parseFfprobeJson(res.stdout);
  };

  it("converts full-range (pc / yuvj420p) 6-bar video to accurate BT.709 tv pixels and tags without washout or clipping", () => {
    // 6 vertical bars in full range (0..255): Y = [0, 64, 128, 192, 255] neutral + chromatic bar (128, 96, 192).
    const W = 192;
    const H = 96;
    const fullPath = path.join(root, "phone-full.mp4");
    const yExpr = "if(lt(X,32),0,if(lt(X,64),64,if(lt(X,96),128,if(lt(X,128),192,if(lt(X,160),255,128)))))";
    const uExpr = "if(lt(X,W*5/6),128,96)";
    const vExpr = "if(lt(X,W*5/6),128,192)";
    runFfmpeg([
      "-f", "lavfi", "-i",
      `color=black:size=${W}x${H}:rate=24,format=yuvj420p,geq=lum='${yExpr}':cb='${uExpr}':cr='${vExpr}',`
      + "setparams=color_primaries=bt709:color_trc=bt709:colorspace=bt709:range=pc",
      "-frames:v", "12",
      "-c:v", "libx264", "-qp", "0", "-pix_fmt", "yuvj420p",
      "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "-color_range", "pc",
      fullPath,
    ]);

    const inputMeta = probe(fullPath);
    expect(inputMeta).toMatchObject({ colorRange: "pc", colorSpace: "bt709", pixelFormat: "yuvj420p" });
    const rawIn = runFfmpeg(["-i", fullPath, "-frames:v", "1", "-f", "rawvideo", "-"]);
    expect(rawIn[(H / 2) * W + 16]).toBe(0);
    expect(rawIn[(H / 2) * W + 48]).toBe(64);
    expect(rawIn[(H / 2) * W + 144]).toBe(255);

    const manifest: NomiRenderManifestV1 = {
      version: 1, projectId: "bt709-full-range", createdAt: "2026-12-27T00:00:00.000Z",
      profile: {
        preset: "publish", container: "mp4", videoCodec: "h264", audioCodec: "none", audioMode: "mute",
        width: W, height: H, fps: 24, pixelFormat: "yuv420p", quality: "high",
      },
      timeline: {
        fps: 24, durationFrames: 12, range: { startFrame: 0, endFrame: 12 },
        tracks: [{ id: "v", kind: "visual", clips: [{ id: "c1", assetId: "full", startFrame: 0, endFrame: 12 }] }],
      },
      assets: {
        full: {
          id: "full", kind: "video", absolutePath: fullPath, width: W, height: H, fps: 24,
          pixelFormat: inputMeta.pixelFormat, colorRange: inputMeta.colorRange,
          colorSpace: inputMeta.colorSpace, colorPrimaries: inputMeta.colorPrimaries, colorTransfer: inputMeta.colorTransfer,
        },
      },
    };
    const plan = compileFfmpegFiltergraph({ manifest });
    fs.writeFileSync(path.join(root, "filtergraph.txt"), plan.filterComplex);
    const outPath = path.join(root, "full-converted.mp4");
    runFfmpeg(buildFilmMp4Args({ plan, profile: manifest.profile, outputPath: outPath }));

    const outMeta = probe(outPath);
    expect(outMeta).toMatchObject({
      pixelFormat: "yuv420p",
      colorSpace: "bt709",
      colorPrimaries: "bt709",
      colorTransfer: "bt709",
      colorRange: "tv",
    });

    // Decode native YUV420p bytes and verify all 6 bars compressed accurately from [0..255] to [16..235] (<=3/255 tolerance).
    const raw = runFfmpeg(["-i", outPath, "-frames:v", "1", "-f", "rawvideo", "-"]);
    const yPlane = W * H;
    const uvPlane = (W / 2) * (H / 2);
    const sampleBar = (bar: number) => {
      const cx = bar * 32 + 16;
      const cy = H / 2;
      return [
        raw[cy * W + cx],
        raw[yPlane + (cy / 2) * (W / 2) + cx / 2],
        raw[yPlane + uvPlane + (cy / 2) * (W / 2) + cx / 2],
      ];
    };
    const expected = [[16, 128, 128], [71, 128, 128], [126, 128, 128], [181, 128, 128], [235, 128, 128], [126, 100, 184]];
    expected.forEach((exp, i) => {
      const actual = sampleBar(i);
      exp.forEach((val, ch) => expect(Math.abs(actual[ch] - val), `bar ${i} ch ${ch}`).toBeLessThanOrEqual(3));
    });
  }, 30_000);

  it("renders fade (dip-to-black) transition midpoint at legal BT.709 limited black (Y=16, U=128, V=128) with zero green flash", () => {
    const W = 128;
    const H = 72;
    const clipA = path.join(root, "a.mp4");
    const clipB = path.join(root, "b.mp4");
    runFfmpeg(["-f", "lavfi", "-i", `color=c=0xD04040:s=${W}x${H}:r=24`, "-frames:v", "24", "-c:v", "libx264", "-pix_fmt", "yuv420p", clipA]);
    runFfmpeg(["-f", "lavfi", "-i", `color=c=0x4040D0:s=${W}x${H}:r=24`, "-frames:v", "24", "-c:v", "libx264", "-pix_fmt", "yuv420p", clipB]);

    const manifest: NomiRenderManifestV1 = {
      version: 1, projectId: "fade-black-check", createdAt: "2026-12-27T00:00:00.000Z",
      profile: {
        preset: "publish", container: "mp4", videoCodec: "h264", audioCodec: "none", audioMode: "mute",
        width: W, height: H, fps: 24, pixelFormat: "yuv420p", quality: "high",
      },
      timeline: {
        fps: 24, durationFrames: 48, range: { startFrame: 0, endFrame: 48 },
        tracks: [{
          id: "v", kind: "visual",
          clips: [
            { id: "c1", assetId: "a", startFrame: 0, endFrame: 24 },
            { id: "c2", assetId: "b", startFrame: 24, endFrame: 48 },
          ],
        }],
        transitions: [{ fromClipId: "c1", toClipId: "c2", type: "fade", durationFrames: 12 }],
      },
      assets: {
        a: { id: "a", kind: "video", absolutePath: clipA, width: W, height: H, fps: 24 },
        b: { id: "b", kind: "video", absolutePath: clipB, width: W, height: H, fps: 24 },
      },
    };
    const plan = compileFfmpegFiltergraph({ manifest });
    fs.writeFileSync(path.join(root, "filtergraph.txt"), plan.filterComplex);
    const outPath = path.join(root, "fade-out.mp4");
    runFfmpeg(buildFilmMp4Args({ plan, profile: manifest.profile, outputPath: outPath }));

    const outMeta = probe(outPath);
    expect(outMeta).toMatchObject({ colorSpace: "bt709", colorPrimaries: "bt709", colorTransfer: "bt709", colorRange: "tv" });

    // Frame 30 = seam start (24) + half (6) = exact black midpoint.
    const raw = runFfmpeg(["-i", outPath, "-vf", "select='eq(n,30)'", "-fps_mode", "passthrough", "-f", "rawvideo", "-"]);
    const yPlane = W * H;
    const uvPlane = (W / 2) * (H / 2);
    const y = raw[(H / 2) * W + W / 2];
    const u = raw[yPlane + (H / 4) * (W / 2) + W / 4];
    const v = raw[yPlane + uvPlane + (H / 4) * (W / 2) + W / 4];
    expect(y).toBeGreaterThanOrEqual(15);
    expect(y).toBeLessThanOrEqual(17);
    expect(u).toBeGreaterThanOrEqual(126);
    expect(u).toBeLessThanOrEqual(130);
    expect(v).toBeGreaterThanOrEqual(126);
    expect(v).toBeLessThanOrEqual(130);
  }, 30_000);
});
