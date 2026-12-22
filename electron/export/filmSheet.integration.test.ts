import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { NomiRenderClip, NomiRenderManifestV1 } from "./exportManifest";
import { buildWebmToMp4Args } from "./ffmpegCommandBuilder";
import { compileFfmpegFiltergraph } from "./ffmpegFiltergraph";
import { resolveFfmpegPath } from "./ffmpegRunner";

// 设计卡 docs/plan/2026-12-22-agent-sees-film.md ★9。
// 停点 1：取联系表的入口还没有，这份测试整份是红的。入口落地后把下面的动态取入口换成普通 import，断言不动。
type Range = { startFrame: number; endFrame: number };
type Row = Range & { clipId?: string; verdict: "usable" | "broken" | "unchecked"; why?: string };
type Overlay = Range & { clipId: string; path: string; title: boolean; box: { left: number; top: number; width: number; height: number } };
type Sheet = { image?: { data: Buffer; width: number; height: number }; cells: Array<{ frame: number; clipId?: string }>; findings: Row[] };
type MakeSheet = (input: { manifest: NomiRenderManifestV1; textOverlays: Overlay[]; range?: Range; measureBudgetMs?: number }) => Promise<Sheet>;

const root = fs.mkdtempSync(path.join(os.tmpdir(), "nomi-film-sheet-test-"));
const [W, H, FPS] = [320, 180, 30];
let makeFilmSheet: MakeSheet;

const ffmpeg = (args: string[]): Buffer => {
  const result = spawnSync(resolveFfmpegPath(), ["-hide_banner", "-loglevel", "error", "-y", ...args], { maxBuffer: 256 * 1024 * 1024 });
  expect(result.status, String(result.stderr)).toBe(0);
  return result.stdout;
};

/** 造一段素材：每张画面都写着自己是第几张，差一张整幅就差很多。`lum` 换掉画法。 */
const numbered = "40+50*mod(floor(N/pow(4,floor(X*4/W)+4*floor(Y*2/H))),4)";
function source(name: string, options: { lum?: string; size?: string; frames?: number; base?: number; after?: string[] } = {}): string {
  const file = path.join(root, `${name}.mp4`);
  if (fs.existsSync(file)) return file;
  const drawn = options.after ? path.join(root, `${name}-raw.mp4`) : file;
  ffmpeg(["-f", "lavfi", "-i", `color=black:size=${options.size ?? `${W}x${H}`}:rate=${FPS},format=gray,geq=lum='${options.lum ?? `${numbered}+${options.base ?? 0}`}'`,
    "-frames:v", String(options.frames ?? 240), "-c:v", "libx264", "-crf", "10", "-g", "60", "-pix_fmt", "yuv420p", drawn]);
  if (options.after) ffmpeg([...options.after, "-i", drawn, "-c", "copy", file]);
  return file;
}

type Piece = Range & { id: string; file: string; from?: number; transform?: NomiRenderClip["transform"] };
function film(pieces: Piece[], options: { transitions?: NomiRenderManifestV1["timeline"]["transitions"]; endFrame?: number } = {}): NomiRenderManifestV1 {
  const durationFrames = options.endFrame ?? Math.max(...pieces.map((piece) => piece.endFrame));
  return {
    version: 1, projectId: "film-sheet", createdAt: "2026-12-22T00:00:00.000Z",
    timeline: {
      fps: FPS, durationFrames, range: { startFrame: 0, endFrame: durationFrames }, transitions: options.transitions ?? [],
      tracks: [{ id: "visual", kind: "visual", clips: pieces.map(({ id, startFrame, endFrame, from = 0, transform }) => ({
        id, assetId: `asset-${id}`, startFrame, endFrame, sourceStartFrame: from, sourceEndFrame: from + endFrame - startFrame, ...(transform ? { transform } : {}),
      })) }],
    },
    profile: { preset: "publish", container: "mp4", videoCodec: "h264", audioCodec: "none", audioMode: "mute", width: W, height: H, fps: FPS, pixelFormat: "yuv420p", quality: "high" },
    assets: Object.fromEntries(pieces.map(({ id, file }) => [`asset-${id}`, { id: `asset-${id}`, kind: "video" as const, absolutePath: file }])),
  };
}

/** 一条字幕：框画成实心，位置就是报给检查的那个框。 */
function caption(clipId: string, range: Range, box: Overlay["box"], title = false): Overlay {
  const file = path.join(root, `${clipId}.png`);
  const left = Math.max(0, box.left), right = Math.min(W, box.left + box.width);
  ffmpeg(["-f", "lavfi", "-i", `color=black@0:size=${W}x${H},format=rgba,drawbox=x=${left}:y=${box.top}:w=${right - left}:h=${box.height}:color=white:t=fill:replace=1`, "-frames:v", "1", file]);
  return { clipId, ...range, path: file, title, box };
}
const inside = { left: 29, top: 145, width: 262, height: 20 };

const span = (row: Row) => [row.clipId ?? "缺口", row.startFrame, row.endFrame];
const broken = (sheet: Sheet) => sheet.findings.filter((row) => row.verdict === "broken");
const whyOf = (sheet: Sheet, clipId: string | undefined) => broken(sheet).filter((row) => row.clipId === clipId).map((row) => row.why).join(" ");

beforeAll(async () => {
  const entry = path.join(__dirname, "filmSheet.ts");
  expect(fs.existsSync(entry), "还没有取联系表的入口 electron/export/filmSheet.ts").toBe(true);
  ({ makeFilmSheet } = await import(/* @vite-ignore */ entry) as { makeFilmSheet: MakeSheet });
});
afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

describe("联系表和导出文件是同一张画面", () => {
  const seams: Array<[string, Range]> = [
    ["开头", { startFrame: 0, endFrame: 6 }],
    ["硬切前后，字幕在切点上换", { startFrame: 57, endFrame: 63 }],
    // 溶解的第 0 格进度是 0，和前一帧本来就是同一张，所以从第 1 格看起。
    ["溶解从第 1 格到结束后一格", { startFrame: 121, endFrame: 127 }],
    ["只有一帧的空隙", { startFrame: 177, endFrame: 183 }],
    ["最后几帧", { startFrame: 204, endFrame: 210 }],
  ];
  it("切点、转场、字幕起止、空隙、收尾：每一格都是导出文件里的那一帧", async () => {
    const manifest = film([
      { id: "a", file: source("one"), startFrame: 0, endFrame: 60, from: 31 },
      { id: "b", file: source("two", { base: 25 }), startFrame: 60, endFrame: 120, from: 7 },
      { id: "c", file: source("one"), startFrame: 120, endFrame: 180, from: 150 },
      { id: "d", file: source("two", { base: 25 }), startFrame: 181, endFrame: 210, from: 66 },
    ], { transitions: [{ fromClipId: "b", toClipId: "c", type: "dissolve", durationFrames: 5 }] });
    const textOverlays = [caption("t1", { startFrame: 20, endFrame: 60 }, inside), caption("t2", { startFrame: 60, endFrame: 90 }, { ...inside, top: 20 })];

    const mp4 = path.join(root, "truth.mp4");
    ffmpeg(buildWebmToMp4Args({ inputPath: "", outputPath: mp4, profile: manifest.profile, noAudio: true, filtergraph: compileFfmpegFiltergraph({ manifest, textOverlays }) }));
    const [cw, ch] = [80, 45];
    const gray = (args: string[], filter: string) => ffmpeg([...args, "-vf", `${filter}format=gray`, "-fps_mode", "passthrough", "-f", "rawvideo", "-"]);
    const truth = gray(["-i", mp4], `scale=${cw}:${ch}:flags=area,`);
    const difference = (left: Buffer, right: Buffer) => left.reduce((sum, value, index) => sum + Math.abs(value - right[index]), 0) / left.length;
    const exported = (frame: number) => truth.subarray(frame * cw * ch, (frame + 1) * cw * ch);

    for (const [where, range] of seams) {
      const sheet = await makeFilmSheet({ manifest, textOverlays, range });
      expect(sheet.cells.map((cell) => cell.frame), where).toEqual(Array.from({ length: 6 }, (_, index) => range.startFrame + index));
      expect(sheet.image, where).toBeDefined();
      const { data, width, height } = sheet.image!;
      const jpeg = path.join(root, "sheet.jpg");
      fs.writeFileSync(jpeg, data);
      sheet.cells.forEach(({ frame }, index) => {
        // 横屏 6 格 = 3 列 2 行，格间留 8 像素。
        const [cellWidth, cellHeight] = [(width - 32) / 3, (height - 24) / 2];
        const at = `crop=${cellWidth}:${cellHeight}:${8 + (index % 3) * (cellWidth + 8)}:${8 + Math.floor(index / 3) * (cellHeight + 8)},scale=${cw}:${ch}:flags=area,`;
        const cell = gray(["-i", jpeg], at);
        expect(difference(cell, exported(frame)), `${where}：第 ${frame} 帧`).toBeLessThan(1);
        // 拿旁边一帧来比一定过不了：错一帧就会红。
        for (const neighbour of [frame - 1, frame + 1].filter((other) => other >= 0 && other < 210)) {
          expect(difference(cell, exported(neighbour)), `${where}：第 ${frame} 帧不是第 ${neighbour} 帧`).toBeGreaterThan(3);
        }
      });
    }
  }, 120_000);
});

describe("坏在哪里", () => {
  const tail = () => source("black-tail", { lum: `if(gte(N,120),16,${numbered})`, frames: 150 });

  it("种进去的每一处坏都报出来，位置一帧不差；好的那几秒照样说能用", async () => {
    const garbage = path.join(root, "garbage.mp4");
    fs.writeFileSync(garbage, Buffer.alloc(4096, 7));
    const manifest = film([
      { id: "good", file: source("one"), startFrame: 0, endFrame: 60 },
      { id: "lost", file: path.join(root, "never-downloaded.mp4"), startFrame: 90, endFrame: 120 },
      { id: "tail", file: tail(), startFrame: 120, endFrame: 180, from: 90 },
      { id: "tall", file: source("tall", { size: "180x320" }), startFrame: 180, endFrame: 210 },
      { id: "garbage", file: garbage, startFrame: 210, endFrame: 240 },
      { id: "short", file: source("sixty", { frames: 60 }), startFrame: 240, endFrame: 300, from: 30 },
    ], { endFrame: 330 });
    const sheet = await makeFilmSheet({ manifest, textOverlays: [
      caption("inside", { startFrame: 0, endFrame: 30 }, inside),
      caption("outside", { startFrame: 30, endFrame: 60 }, { ...inside, left: 120 }),
    ] });

    expect(broken(sheet).map(span).sort()).toEqual([
      ["缺口", 60, 90], ["缺口", 300, 330], ["garbage", 210, 240], ["lost", 90, 120],
      ["outside", 30, 60], ["short", 270, 300], ["tail", 150, 180], ["tall", 180, 210],
    ].sort());
    expect(whyOf(sheet, undefined)).toMatch(/no picture for 1\.0s.*good.*lost/);
    expect(whyOf(sheet, "lost")).toMatch(/missing/);
    expect(whyOf(sheet, "tail")).toMatch(/black.*1\.0s/);
    expect(whyOf(sheet, "tall")).toMatch(/32%/);
    expect(whyOf(sheet, "garbage")).toMatch(/decode/);
    expect(whyOf(sheet, "short")).toMatch(/1\.0s/);
    expect(whyOf(sheet, "outside")).toMatch(/62px.*right/);
    expect(sheet.findings.filter((row) => row.verdict === "usable").map(span)).toEqual([["good", 0, 60], ["tail", 120, 150], ["short", 240, 270]]);
    // 画不出来的那几段不许把整张图拖没。
    expect(sheet.image).toBeDefined();
  }, 60_000);

  it("只有末尾 1 秒坏的镜头：坏的那 1 秒和前面能用的 4 秒分成两行，末尾看得到", async () => {
    const sheet = await makeFilmSheet({ manifest: film([{ id: "shot", file: tail(), startFrame: 0, endFrame: 150 }]), textOverlays: [] });
    expect(sheet.findings.map((row) => [...span(row), row.verdict])).toEqual([["shot", 0, 120, "usable"], ["shot", 120, 150, "broken"]]);
    expect(sheet.cells.at(-1)).toEqual({ frame: 149, clipId: "shot" });
    expect(sheet.cells.filter((cell) => cell.frame < 120).length).toBeGreaterThanOrEqual(3);
  }, 60_000);

  it("素材里有黑，剪掉了就不算", async () => {
    const sheet = await makeFilmSheet({ manifest: film([{ id: "shot", file: tail(), startFrame: 0, endFrame: 110, from: 8 }]), textOverlays: [] });
    expect(sheet.findings.map((row) => [...span(row), row.verdict])).toEqual([["shot", 0, 110, "usable"]]);
  }, 60_000);

  it("干净的片子一处都不许报坏：夜景、淡入、转场、定格、标题卡、长字幕、手动取景、手机竖拍", async () => {
    const manifest = film([
      // 夜景：画面几乎全黑，只有几扇窗亮着。
      { id: "night", file: source("night", { lum: "if(lt(mod(X,40),10)*lt(mod(Y,45),10),150,20)" }), startFrame: 0, endFrame: 60 },
      { id: "fade-in", file: source("fade-in", { lum: `16+min(1,N/30)*(${numbered}-16)` }), startFrame: 60, endFrame: 120 },
      { id: "after-fade", file: source("one"), startFrame: 120, endFrame: 180, from: 20 },
      { id: "still", file: source("still", { lum: "60+X/3" }), startFrame: 180, endFrame: 240 },
      { id: "wide", file: source("wide", { size: "320x172" }), startFrame: 270, endFrame: 300 },
      { id: "cropped", file: source("tall", { size: "180x320" }), startFrame: 300, endFrame: 330, transform: { fit: "cover", scale: 1, offsetX: 0, offsetY: 0 } },
      { id: "smaller", file: source("one"), startFrame: 330, endFrame: 360, transform: { fit: "contain", scale: 0.6, offsetX: 0.1, offsetY: 0 } },
      { id: "phone", file: source("phone", { size: "180x320", after: ["-display_rotation", "90"] }), startFrame: 360, endFrame: 390 },
    ], { transitions: [{ fromClipId: "fade-in", toClipId: "after-fade", type: "fade", durationFrames: 15 }] });
    const sheet = await makeFilmSheet({ manifest, textOverlays: [
      caption("long-caption", { startFrame: 0, endFrame: 90 }, inside),
      caption("title", { startFrame: 235, endFrame: 275 }, { left: 40, top: 70, width: 240, height: 40 }, true),
    ] });
    expect(broken(sheet)).toEqual([]);
    expect(sheet.findings.filter((row) => row.verdict === "unchecked")).toEqual([]);
    // 查过没事也要说：每一段都有一行。
    expect(new Set(sheet.findings.map((row) => row.clipId))).toEqual(new Set([undefined, ...manifest.timeline.tracks[0].clips.map((clip) => clip.id)]));
  }, 60_000);

  it("没来得及查的写「没看过」，不许写「能用」", async () => {
    const sheet = await makeFilmSheet({ manifest: film([{ id: "shot", file: tail(), startFrame: 0, endFrame: 150 }]), textOverlays: [], measureBudgetMs: 0 });
    expect(sheet.findings.map((row) => row.verdict)).toEqual(["unchecked"]);
    expect(sheet.image).toBeDefined();
  }, 60_000);
});
