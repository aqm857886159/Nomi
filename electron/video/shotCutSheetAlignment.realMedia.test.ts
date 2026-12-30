import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { resolveFfmpegPath } from "../export/ffmpegRunner";
import { probeMediaMetadata, resolveFfprobePath } from "../export/mediaProbe";
// 真实素材的执行层（R13「四件真实」第④件）。登记表：tests/ux/real-media-fixtures.json。
import { requireRealMediaAssets } from "../../tests/ux/fixtures/realMedia.mjs";
import {
  MAX_CUTS,
  SHOT_CUT_DEFAULT_THRESHOLD,
  SHOT_SHEET_COLUMNS,
  SHOT_SHEET_TILE_HEIGHT,
  buildSheetFilter,
  capShotCutsByScore,
  detectShotCutsFromFile,
  shotSheetRowsFor,
} from "./detectShotCuts";

const FFMPEG_PATH = resolveFfmpegPath();
const FFPROBE_PATH = resolveFfprobePath(undefined, FFMPEG_PATH);

if (!FFMPEG_PATH || !FFPROBE_PATH) {
  throw new Error("随附 ffmpeg/ffprobe 未解析到：真实素材测试必须与生产使用同一 resolver");
}

/**
 * 联系表逐格核对 —— 这一条只有**真 ffmpeg + 真素材**才证得了。
 * 不看中间量，只看最终事实：**联系表第 i 格里的画面，是不是第 i 刀那一帧**。
 */

const TILE_W = 16;
const TILE_H = 12;
const FRAME_BYTES = TILE_W * TILE_H;
const SAME_FRAME_MAD = 12;

function ffmpeg(args: string[]): Buffer {
  return execFileSync(FFMPEG_PATH, ["-v", "error", ...args], { maxBuffer: 1 << 28 });
}

function deriveFastCutClip(source: string): string {
  const stat = fs.statSync(source);
  const binary = fs.statSync(FFMPEG_PATH);
  const id = crypto.createHash("sha1")
    .update(`${source}:${stat.size}:${stat.mtimeMs}:${FFMPEG_PATH}:${binary.size}:${binary.mtimeMs}:v2`)
    .digest("hex").slice(0, 12);
  const out = path.join(os.tmpdir(), `nomi-fastcut-derived-${id}.mp4`);
  if (fs.existsSync(out) && fs.statSync(out).size > 0) return out;

  const duration = Number(
    execFileSync(FFPROBE_PATH, ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", source], { encoding: "utf8" }).trim(),
  );
  const segments = 175;
  const segSeconds = 0.4;
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), "nomi-fastcut-"));
  try {
    const list: string[] = [];
    for (let i = 0; i < segments; i += 1) {
      const start = 2 + (i * (duration - 6 - segSeconds)) / (segments - 1);
      const file = path.join(workDir, `${String(i).padStart(3, "0")}.mp4`);
      ffmpeg(["-y", "-ss", start.toFixed(3), "-i", source, "-t", String(segSeconds), "-an",
        "-vf", "scale=480:-2,fps=30,setpts=PTS-STARTPTS", "-c:v", "libx264", "-preset", "ultrafast", "-crf", "26", file]);
      list.push(`file '${file}'`);
    }
    const concat = path.join(workDir, "concat.txt");
    fs.writeFileSync(concat, list.join("\n"));
    ffmpeg(["-y", "-f", "concat", "-safe", "0", "-i", concat, "-c:v", "libx264", "-preset", "veryfast", "-crf", "24", "-an", out]);
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
  return out;
}

describe("联系表逐格对得上原片（真实素材）", () => {
  const { assets } = requireRealMediaAssets(["speech-zh-only-hevc", "shot-cut-aug12-hevc"]) as { assets: Map<string, { file: string }> };
  const cases = [
    {
      name: "派生快剪片（>120 刀走压上限路径）",
      source: assets.get("speech-zh-only-hevc")!.file,
      prepare: deriveFastCutClip,
      expectCapped: true,
    },
    {
      name: "8月12日原片",
      source: assets.get("shot-cut-aug12-hevc")!.file,
      prepare: (source: string) => source,
      expectCapped: false,
    },
  ];

  it.each(cases)(
    "$name：每一格都是它所标的那一刀那一帧",
    { timeout: 20 * 60_000 },
    async ({ source, prepare, expectCapped }) => {
      const clip = prepare(source);
      const meta = await probeMediaMetadata(clip);
      expect(meta.fps ?? 0).toBeGreaterThan(0);

      // ① 真检测：生产同款小图流式切点检测。
      const detected = await detectShotCutsFromFile(clip, meta, FFMPEG_PATH);
      const { kept, capped } = capShotCutsByScore(detected, MAX_CUTS, SHOT_CUT_DEFAULT_THRESHOLD);

      expect(kept.length).toBeGreaterThan(0);
      if (expectCapped) {
        expect(capped).toBe(true);
        expect(kept).toHaveLength(MAX_CUTS);
      }

      // ② 真拼联系表：按整数帧号 n 点名。
      const rows = shotSheetRowsFor(kept.length, SHOT_SHEET_COLUMNS);
      const sheet = path.join(os.tmpdir(), `nomi-sheet-test-${crypto.randomUUID()}.jpg`);
      try {
        ffmpeg(["-y", "-i", clip, "-map", "0:V:0",
          "-vf", buildSheetFilter(kept.map((cut) => cut.frame), SHOT_SHEET_COLUMNS, rows, SHOT_SHEET_TILE_HEIGHT),
          "-fps_mode", "passthrough", "-frames:v", "1", "-q:v", "4", "-an", sheet]);

        const [sheetW, sheetH] = execFileSync(FFPROBE_PATH,
          ["-v", "error", "-show_entries", "stream=width,height", "-of", "csv=p=0", sheet], { encoding: "utf8" })
          .trim().split(",").map(Number);
        const tileW = Math.floor(sheetW / SHOT_SHEET_COLUMNS);
        const tileH = Math.floor(sheetH / rows);
        expect(rows * SHOT_SHEET_COLUMNS).toBeGreaterThanOrEqual(kept.length);

        // ③ 参考帧：整片一次解码成灰度序列后按帧号索引。
        const allFrames = ffmpeg([
          "-i", clip, "-map", "0:V:0", "-vf", `scale=${TILE_W}:${TILE_H},format=gray`,
          "-fps_mode", "passthrough", "-f", "rawvideo", "-",
        ]);
        const frameCount = Math.floor(allFrames.length / FRAME_BYTES);
        const referenceAtFrame = (frameIndex: number) => {
          const index = Math.min(frameCount - 1, Math.max(0, frameIndex));
          return allFrames.subarray(index * FRAME_BYTES, (index + 1) * FRAME_BYTES);
        };

        const mismatches: { index: number; frame: number; diff: number }[] = [];
        for (let i = 0; i < kept.length; i += 1) {
          const column = i % SHOT_SHEET_COLUMNS;
          const row = Math.floor(i / SHOT_SHEET_COLUMNS);
          const tile = ffmpeg(["-i", sheet,
            "-vf", `crop=${tileW}:${tileH}:${column * tileW}:${row * tileH},scale=${TILE_W}:${TILE_H},format=gray`,
            "-frames:v", "1", "-f", "rawvideo", "-"]);
          const reference = referenceAtFrame(kept[i].frame);
          let sum = 0;
          for (let k = 0; k < FRAME_BYTES; k += 1) sum += Math.abs(tile[k] - reference[k]);
          const diff = sum / FRAME_BYTES;
          if (diff > SAME_FRAME_MAD) mismatches.push({ index: i, frame: kept[i].frame, diff: Number(diff.toFixed(1)) });
        }

        expect(mismatches).toEqual([]);
      } finally {
        fs.rmSync(sheet, { force: true });
      }
    },
  );
});
