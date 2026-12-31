import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { resolveFfmpegPath } from "../export/ffmpegRunner";
import { probeMediaMetadata, resolveFfprobePath } from "../export/mediaProbe";
import {
  MAX_CUTS,
  buildFrameSelectExpr,
  buildSheetFilter,
  buildThumbDecodeArgs,
  detectShotCutsFromFile,
} from "./detectShotCuts";
import { createFrameTrackBuilder, planShotTrack, scaledThumbSize } from "./shotTrack";
import { analyzeShotBoundaries } from "./shotBoundaryThread";

const FFMPEG_PATH = resolveFfmpegPath();

function runFfmpeg(args: string[]): void {
  if (!FFMPEG_PATH) throw new Error("ffmpeg binary not found");
  execFileSync(FFMPEG_PATH, ["-y", "-hide_banner", "-loglevel", "error", ...args], { stdio: "pipe" });
}

it("切点计算接管灰度小图，撤回后不交付切点", async () => {
  const builder = createFrameTrackBuilder(96, 54, 30, 1);
  builder.pushRgbFrame(new Uint8Array(96 * 54 * 3));
  const track = builder.finish();
  const controller = new AbortController();
  const pending = analyzeShotBoundaries(track, controller.signal);
  const transferredBytes = track.thumbs[0]!.byteLength;
  controller.abort();
  await expect(pending).rejects.toMatchObject({ name: "AbortError" });
  expect(transferredBytes).toBe(0);
});

describe("thumbnail geometry & filtergraph", () => {
  it("scaledThumbSize 保持偶数宽高并尊重原始比例", () => {
    expect(scaledThumbSize(1920, 1080)).toEqual({ width: 96, height: 54 });
    expect(scaledThumbSize(720, 1280)).toEqual({ width: 96, height: 170 });
    expect(scaledThumbSize(undefined, undefined)).toEqual({ width: 96, height: 54 });
  });

  it("短片不减细节，长竖片缩小分析小图，帧号不抽稀", () => {
    const short = planShotTrack(1080, 1920, 11_000);
    expect(short).toMatchObject({ width: 96, height: 170 });
    expect(short.maxFrames).toBeGreaterThanOrEqual(11_000);
    const long = planShotTrack(1080, 1920, 36_000);
    expect(long.width).toBeLessThan(short.width);
    expect(long.width % 2).toBe(0);
    expect(long.height % 2).toBe(0);
    expect(long.maxFrames).toBeGreaterThanOrEqual(36_000);
    expect(planShotTrack(1920, 1080, 0).width).toBe(96);
  });

  it("Pass 1 解码参数固定 0:V:0 + passthrough + noautorotate + rgb24", () => {
    const args = buildThumbDecodeArgs("/clip.mp4", 96, 54);
    expect(args).toContain("-noautorotate");
    expect(args).toContain("scale=96:54:flags=area,showinfo=checksum=0");
    expect(args).toContain("-fps_mode");
    expect(args).toContain("passthrough");
    expect(args).toContain("rgb24");
  });

  it("联系表按整数帧号 n 平衡树点名选帧，逗号转义为 \\,", () => {
    expect(buildFrameSelectExpr([10])).toBe("eq(n\\,10)");
    expect(buildSheetFilter([10, 20, 30], 8, 1, 90)).toBe(
      "select='(eq(n\\,10)+(eq(n\\,20)+eq(n\\,30)))',scale=-2:90,tile=8x1",
    );
  });

  it("MAX_CUTS=120 时平衡树嵌套深度远低于 ffmpeg 100 层上限", () => {
    const expr = buildFrameSelectExpr(Array.from({ length: MAX_CUTS }, (_, i) => i * 10));
    let depth = 0;
    let maxDepth = 0;
    for (const ch of expr) {
      if (ch === "(") { depth += 1; maxDepth = Math.max(maxDepth, depth); }
      else if (ch === ")") depth -= 1;
    }
    expect(maxDepth).toBeLessThanOrEqual(8);
    expect(expr.length).toBeLessThan(2048);
  });
});

describe("ffmpeg 合成小片端到端切点验证（快摇 / 闪光 / 叠化 / 硬切）", () => {
  let workDir = "";
  const clips: Record<"hardCut" | "fastPan" | "flash" | "dissolve", string> = {
    hardCut: "",
    fastPan: "",
    flash: "",
    dissolve: "",
  };

  const encode = ["-c:v", "libx264", "-preset", "ultrafast", "-crf", "23", "-pix_fmt", "yuv420p", "-an"];

  beforeAll(() => {
    workDir = fs.mkdtempSync(path.join(os.tmpdir(), "nomi-shotcut-synth-"));

    // 1) 硬切：1.5s testsrc2 硬切到 1.5s smptebars（真切点 = 1 刀，在 1.5s）
    clips.hardCut = path.join(workDir, "hard-cut.mp4");
    runFfmpeg([
      "-f", "lavfi", "-i", "testsrc2=size=320x180:rate=30:duration=1.5",
      "-f", "lavfi", "-i", "smptebars=size=320x180:rate=30:duration=1.5",
      "-filter_complex", "[0:v][1:v]concat=n=2:v=1:a=0[v]",
      "-map", "[v]", ...encode, clips.hardCut,
    ]);

    // 2) 快摇：高对比纹理画面上持续高速横摇（旧 scene 滤镜在每帧都会报高分误切，不是换镜头 → 0 刀）
    clips.fastPan = path.join(workDir, "fast-pan.mp4");
    runFfmpeg([
      "-f", "lavfi", "-i", "color=c=black:s=320x180:r=30:d=3",
      "-vf", "geq=r='128+120*sin((X+N*28)*0.18)*cos((Y+N*6)*0.12)':g='128+120*sin((X+N*28)*0.09+1)':b='128+120*cos((X+N*28)*0.14-Y*0.08)'",
      ...encode, clips.fastPan,
    ]);

    // 3) 闪光：同一画面在 1.5s 处插入 2 帧纯白闪光后立刻回原画面（旧 scene 滤镜会连报 2 刀 → 应为 0 刀）
    clips.flash = path.join(workDir, "flash.mp4");
    runFfmpeg([
      "-f", "lavfi", "-i", "testsrc2=size=320x180:rate=30:duration=3",
      "-vf", "drawbox=x=0:y=0:w=iw:h=ih:color=white:t=fill:enable='between(n,45,46)'",
      ...encode, clips.flash,
    ]);

    // 4) 慢叠化：两段不同纹理画面用 1.0s 慢叠化过渡（旧 scene 滤镜整段漏掉 → 应检出 1 刀）
    clips.dissolve = path.join(workDir, "dissolve.mp4");
    runFfmpeg([
      "-f", "lavfi", "-i", "testsrc2=size=320x180:rate=30:duration=2.5",
      "-f", "lavfi", "-i", "smptebars=size=320x180:rate=30:duration=2.5",
      "-filter_complex", "[0:v][1:v]xfade=transition=fade:duration=1.0:offset=1.5[v]",
      "-map", "[v]", ...encode, clips.dissolve,
    ]);
  }, 60_000);

  afterAll(() => {
    if (workDir) fs.rmSync(workDir, { recursive: true, force: true });
  });

  it("硬切：精确检出 1 刀，位置落在 1.5s 附近", async () => {
    const meta = await probeMediaMetadata(clips.hardCut);
    const cuts = await detectShotCutsFromFile(clips.hardCut, meta, FFMPEG_PATH!);
    expect(cuts).toHaveLength(1);
    expect(cuts[0]!.seconds).toBeGreaterThanOrEqual(1.4);
    expect(cuts[0]!.seconds).toBeLessThanOrEqual(1.65);
    expect(cuts[0]!.score).toBeGreaterThan(0.3);
  });

  it.each([
    { color: "red", seconds: [2, 4, 6] },
    { color: "blue", seconds: [2, 4, 6] },
    { color: "black", seconds: [4, 6] },
    { color: "white", seconds: [4, 6] },
  ])("两秒 $color 画面：保留纯色镜头，过黑或过白只算一刀", async ({ color, seconds }) => {
    const clip = path.join(workDir, `flat-${color}.mp4`);
    const size = "size=640x360:rate=12:duration=2";
    runFfmpeg([
      "-f", "lavfi", "-i", `testsrc=${size}`,
      "-f", "lavfi", "-i", `color=c=${color}:${size}`,
      "-f", "lavfi", "-i", `smptebars=${size}`,
      "-f", "lavfi", "-i", `color=c=blue:${size}`,
      "-filter_complex", "[0:v][1:v][2:v][3:v]concat=n=4:v=1:a=0[out]",
      "-map", "[out]", "-pix_fmt", "yuv420p", clip,
    ]);
    const meta = await probeMediaMetadata(clip);
    const cuts = await detectShotCutsFromFile(clip, meta, FFMPEG_PATH!);
    expect(cuts.map((cut) => cut.seconds)).toEqual(seconds);
  });

  it("变帧率 12→48 fps：联系表的首个蓝帧与切点秒数在同一时刻", async () => {
    const clip = path.join(workDir, "vfr-cut.mp4");
    // 保留输入时间戳。前一秒每四帧留一帧，后一秒全留，第一张蓝帧的下标是 12。
    runFfmpeg([
      "-f", "lavfi", "-i", "color=c=red:s=320x180:r=48:d=2",
      "-vf", "drawbox=x=0:y=0:w=iw:h=ih:color=blue:t=fill:enable='gte(n,48)',select='if(lt(n,48),not(mod(n,4)),1)'",
      "-fps_mode", "passthrough", "-enc_time_base", "1:48", ...encode, clip,
    ]);
    const probe = execFileSync(resolveFfprobePath(undefined, FFMPEG_PATH), [
      "-v", "error", "-select_streams", "V:0", "-show_entries", "frame=best_effort_timestamp_time",
      "-of", "json", clip,
    ], { encoding: "utf8" });
    const { frames } = JSON.parse(probe) as { frames: { best_effort_timestamp_time: string }[] };
    const pts = frames.map((f) => Number(f.best_effort_timestamp_time));
    expect(pts).toHaveLength(60);
    expect(pts[1]! - pts[0]!).toBeCloseTo(1 / 12, 5);
    expect(pts[12]).toBeCloseTo(1, 5);
    expect(pts[13]! - pts[12]!).toBeCloseTo(1 / 48, 5);

    const meta = await probeMediaMetadata(clip);
    const cuts = await detectShotCutsFromFile(clip, meta, FFMPEG_PATH);
    expect(cuts).toHaveLength(1);
    expect(cuts[0]!.frame).toBe(12);
    expect(cuts[0]!.seconds).toBeCloseTo(pts[cuts[0]!.frame]!, 3);
  });

  it("快摇：高速横移不被误数成多刀（0 刀）", async () => {
    const meta = await probeMediaMetadata(clips.fastPan);
    const cuts = await detectShotCutsFromFile(clips.fastPan, meta, FFMPEG_PATH!);
    expect(cuts).toEqual([]);
  });

  it("闪光：2 帧纯白闪光回到原画面不被数成切镜（0 刀）", async () => {
    const meta = await probeMediaMetadata(clips.flash);
    const cuts = await detectShotCutsFromFile(clips.flash, meta, FFMPEG_PATH!);
    expect(cuts).toEqual([]);
  });

  it("慢叠化：1 秒交叉淡化不整段漏掉，检出 1 刀落在叠化区间内", async () => {
    const meta = await probeMediaMetadata(clips.dissolve);
    const cuts = await detectShotCutsFromFile(clips.dissolve, meta, FFMPEG_PATH!);
    expect(cuts).toHaveLength(1);
    expect(cuts[0]!.seconds).toBeGreaterThanOrEqual(1.4);
    expect(cuts[0]!.seconds).toBeLessThanOrEqual(2.6);
  });

  it("联系表按平衡树 eq(n\\,frame) 能真实渲染出图片", async () => {
    const meta = await probeMediaMetadata(clips.hardCut);
    const cuts = await detectShotCutsFromFile(clips.hardCut, meta, FFMPEG_PATH!);
    const sheetPath = path.join(workDir, "sheet.jpg");
    runFfmpeg([
      "-i", clips.hardCut,
      "-map", "0:V:0",
      "-vf", buildSheetFilter(cuts.map((c) => c.frame), 8, 1, 90),
      "-fps_mode", "passthrough",
      "-frames:v", "1", "-q:v", "4", "-an",
      sheetPath,
    ]);
    expect(fs.existsSync(sheetPath)).toBe(true);
    expect(fs.statSync(sheetPath).size).toBeGreaterThan(500);
  });
});
