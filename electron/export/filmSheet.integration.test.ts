import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { afterAll, describe, expect, it, onTestFinished, vi } from "vitest";
import type { NomiRenderClip, NomiRenderManifestV1 } from "./exportManifest";
import { compileFfmpegFiltergraph } from "./ffmpegFiltergraph";
import { resolveFfmpegPath } from "./ffmpegRunner";
import { filmSheetLayout, pickFilmCells, type FilmFinding, type FilmTextBox, type FrameRange } from "../shared/agentCapabilities/filmSheet";
import { makeFilmSheet } from "./filmSheet";
import { buildFilmMp4Args } from "./renderFilm";

// 设计卡 docs/plan/2026-12-22-agent-sees-film.md ★9。
type Row = FilmFinding;
type Overlay = FilmTextBox & { path: string };

const root = fs.mkdtempSync(path.join(os.tmpdir(), "nomi-film-sheet-test-"));
const [W, H, FPS] = [320, 180, 30];

const ffmpeg = (args: string[]): Buffer => {
  const result = spawnSync(resolveFfmpegPath(), ["-hide_banner", "-loglevel", "error", "-y", ...args], { cwd: root, maxBuffer: 256 * 1024 * 1024 });
  expect(result.status, String(result.stderr)).toBe(0);
  return result.stdout;
};

/** 真导出：同一份滤镜图、同一条命令。返回成片文件。 */
function exportFilm(name: string, manifest: NomiRenderManifestV1, textOverlays: Overlay[] = []): string {
  const plan = compileFfmpegFiltergraph({ manifest, textOverlays });
  fs.writeFileSync(path.join(root, "filtergraph.txt"), plan.filterComplex);
  const outputPath = path.join(root, `${name}.mp4`);
  ffmpeg(buildFilmMp4Args({ plan, profile: manifest.profile, outputPath }));
  return outputPath;
}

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

type Piece = FrameRange & { id: string; file: string; from?: number; transform?: NomiRenderClip["transform"] };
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
function caption(clipId: string, range: FrameRange, box: Overlay["box"], title = false): Overlay {
  const file = path.join(root, `${clipId}.png`);
  const left = Math.max(0, box.left), right = Math.min(W, box.left + box.width);
  ffmpeg(["-f", "lavfi", "-i", `color=black@0:size=${W}x${H},format=rgba,drawbox=x=${left}:y=${box.top}:w=${right - left}:h=${box.height}:color=white:t=fill:replace=1`, "-frames:v", "1", file]);
  return { clipId, ...range, path: file, title, box };
}
const inside = { left: 29, top: 145, width: 262, height: 20 };

const span = (row: Row) => [row.clipId ?? "缺口", row.startFrame, row.endFrame];
const broken = (sheet: Sheet) => sheet.findings.filter((row) => row.verdict === "broken");
const whyOf = (sheet: Sheet, clipId: string | undefined) => broken(sheet).filter((row) => row.clipId === clipId).map((row) => row.why).join(" ");

/** 渲染层会备好的那几样：挑哪几格、字幕框、帧号层。 */
async function look(input: { manifest: NomiRenderManifestV1; textOverlays?: Overlay[]; range?: FrameRange; webLinks?: Set<string>; measureBudgetMs?: number; drawBudgetMs?: number; signal?: AbortSignal }) {
  const { manifest, textOverlays = [], range = { startFrame: 0, endFrame: manifest.timeline.durationFrames }, ...rest } = input;
  const cells = pickFilmCells(manifest.timeline.tracks, range);
  const layout = filmSheetLayout(manifest.profile, cells.length);
  const labelsPath = path.join(root, `labels-${layout.width}x${layout.height}.png`);
  if (!fs.existsSync(labelsPath)) ffmpeg(["-f", "lavfi", "-i", `color=black@0:size=${layout.width}x${layout.height},format=rgba`, "-frames:v", "1", labelsPath]);
  return { cells, layout, ...await makeFilmSheet({ manifest, range, cells, textOverlays, textBoxes: textOverlays, labelsPath, ...rest }) };
}
type Sheet = Awaited<ReturnType<typeof look>>;
const picture = ({ picture: shown }: Sheet) => { if (!shown.given) throw new Error(shown.why); return shown; };
const jpegOf = (sheet: Sheet) => { const file = path.join(root, "sheet.jpg"); fs.writeFileSync(file, Buffer.from(picture(sheet).image.data, "base64")); return file; };

afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

describe("联系表和导出文件是同一张画面", () => {
  const seams: Array<[string, FrameRange]> = [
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

    const mp4 = exportFilm("truth", manifest, textOverlays);
    const [cw, ch] = [80, 45];
    const gray = (args: string[], filter: string) => ffmpeg([...args, "-vf", `${filter}format=gray`, "-fps_mode", "passthrough", "-f", "rawvideo", "-"]);
    const truth = gray(["-i", mp4], `scale=${cw}:${ch}:flags=area,`);
    const difference = (left: Buffer, right: Buffer) => left.reduce((sum, value, index) => sum + Math.abs(value - right[index]), 0) / left.length;
    const exported = (frame: number) => truth.subarray(frame * cw * ch, (frame + 1) * cw * ch);

    for (const [where, range] of seams) {
      const sheet = await look({ manifest, textOverlays, range });
      expect(sheet.cells.map((cell) => cell.frame), where).toEqual(Array.from({ length: 6 }, (_, index) => range.startFrame + index));
      const { width, height } = picture(sheet);
      expect([width, height], where).toEqual([sheet.layout.width, sheet.layout.height]);
      const jpeg = jpegOf(sheet);
      sheet.cells.forEach(({ frame }, index) => {
        const { left, top } = sheet.layout.at(index);
        const at = `crop=${sheet.layout.cellWidth}:${sheet.layout.cellHeight}:${left}:${top},scale=${cw}:${ch}:flags=area,`;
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

describe("跳到素材中间取画面", () => {
  // 手机和录屏的 HEVC 常见：关键帧后面跟着几张显示时间比它更早的画面，直接跳过去会拿到晚几帧的。
  it.each([["libx265", ["-x265-params", "log-level=error:open-gop=1:keyint=30:min-keyint=30:bframes=4:b-adapt=0:scenecut=0", "-tag:v", "hvc1"]], ["libx264", ["-x264-params", "open-gop=1:keyint=30:min-keyint=30:bframes=4:b-adapt=0:scenecut=0"]]])("%s 关键帧前面那几张：每一格都是导出文件里的那一帧", async (codec, params) => {
    const file = path.join(root, `open-${codec}.mp4`);
    ffmpeg(["-i", source("one"), "-c:v", codec, "-crf", "10", ...params, file]);
    const manifest = film([{ id: "shot", file, startFrame: 0, endFrame: 200 }]);
    const mp4 = exportFilm(`open-${codec}-truth`, manifest);
    const small = ["-pix_fmt", "gray", "-f", "rawvideo", "-"];
    const truth = ffmpeg(["-i", mp4, "-vf", "scale=80:45:flags=area", ...small]);
    const sheet = await look({ manifest, range: { startFrame: 54, endFrame: 60 } });
    const jpeg = jpegOf(sheet);
    const { cellWidth, cellHeight, at } = sheet.layout;
    sheet.cells.forEach(({ frame }, index) => {
      const cell = ffmpeg(["-i", jpeg, "-vf", `crop=${cellWidth}:${cellHeight}:${at(index).left}:${at(index).top},scale=80:45:flags=area`, ...small]);
      const nearest = Array.from({ length: 200 }, (_, other) => cell.reduce((sum, value, pixel) => sum + Math.abs(value - truth[other * 3600 + pixel]), 0)).reduce((best, sum, other, all) => sum < all[best] ? other : best, 0);
      expect(nearest).toBe(frame);
    });
  }, 60_000);
});

describe("坏在哪里", () => {
  const tail = () => source("black-tail", { lum: `if(gte(N,120),0,${numbered})`, frames: 150 });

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
      { id: "white", file: source("white", { lum: "253", frames: 60 }), startFrame: 330, endFrame: 360 },
    ], { endFrame: 390 });
    const sheet = await look({ manifest, textOverlays: [
      caption("inside", { startFrame: 0, endFrame: 30 }, inside),
      caption("outside", { startFrame: 30, endFrame: 60 }, { ...inside, left: 120 }),
    ] });

    expect(broken(sheet).map(span).sort()).toEqual([
      ["缺口", 60, 90], ["缺口", 300, 330], ["缺口", 360, 390], ["garbage", 210, 240], ["lost", 90, 120],
      ["outside", 30, 60], ["short", 270, 300], ["tail", 150, 180], ["white", 330, 360],
    ].sort());
    expect(whyOf(sheet, undefined)).toMatch(/no picture for 1\.0s.*good.*lost/);
    expect(whyOf(sheet, "lost")).toMatch(/missing/);
    expect(whyOf(sheet, "tail")).toMatch(/black.*1\.0s/);
    expect(whyOf(sheet, "white")).toMatch(/white.*1\.0s/);
    expect(whyOf(sheet, "garbage")).toMatch(/decode/);
    expect(whyOf(sheet, "short")).toMatch(/1\.0s/);
    expect(whyOf(sheet, "outside")).toMatch(/62px.*right/);
    expect(sheet.findings.filter((row) => row.verdict === "usable").map(span)).toEqual([["good", 0, 60], ["tail", 120, 150], ["tall", 180, 210], ["short", 240, 270]]);
    // 竖屏放进横屏：能用，但要说出留了多少边。
    expect(sheet.findings.find((row) => row.clipId === "tall")?.why).toMatch(/180x320.*32%.*320x180/);
    // 画不出来的那几段不许把整张图拖没。
    expect(sheet.picture.given).toBe(true);
  }, 60_000);

  it("只有末尾 1 秒坏的镜头：坏的那 1 秒和前面能用的 4 秒分成两行，末尾看得到", async () => {
    const sheet = await look({ manifest: film([{ id: "shot", file: tail(), startFrame: 0, endFrame: 150 }]) });
    expect(sheet.findings.map((row) => [...span(row), row.verdict])).toEqual([["shot", 0, 120, "usable"], ["shot", 120, 150, "broken"]]);
    expect(sheet.cells.at(-1)).toEqual({ frame: 149, clipId: "shot" });
    expect(sheet.cells.filter((cell) => cell.frame < 120).length).toBeGreaterThanOrEqual(3);
  }, 60_000);

  it("素材里有黑，剪掉了就不算", async () => {
    const sheet = await look({ manifest: film([{ id: "shot", file: tail(), startFrame: 0, endFrame: 110, from: 8 }]) });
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
    const sheet = await look({ manifest, textOverlays: [
      caption("long-caption", { startFrame: 0, endFrame: 90 }, inside),
      caption("title", { startFrame: 235, endFrame: 275 }, { left: 40, top: 70, width: 240, height: 40 }, true),
    ] });
    expect(broken(sheet)).toEqual([]);
    expect(sheet.findings.filter((row) => row.verdict === "unchecked")).toEqual([]);
    // 能用的也不许乱说话：只有缩小过的那段提留边；竖拍转正以后正好铺满，一个字都不提。
    expect(sheet.findings.filter((row) => row.why).map((row) => [row.clipId, row.why])).toEqual([[undefined, "title card on an empty picture"], ["smaller", "320x180 picture fills 36% of the 320x180 frame, the rest is empty border"]]);
    // 查过没事也要说：每一段都有一行。
    expect(new Set(sheet.findings.map((row) => row.clipId))).toEqual(new Set([undefined, ...manifest.timeline.tracks[0].clips.map((clip) => clip.id)]));
  }, 60_000);

  const realShot = (file: string, name: string, filter: string, seconds: number) => {
    const out = path.join(root, `${name}.mp4`);
    ffmpeg(["-stream_loop", "-1", "-t", String(seconds), "-i", path.resolve("tests/ux/fixtures", file), "-an", "-vf", `scale=1280:-2,${filter}`, "-t", String(seconds), "-c:v", "libx264", "-preset", "veryfast", "-r", String(FPS), out]);
    return out;
  };
  const drawn = (name: string, color: string, filter: string, output: string[], size = "1280x720") => {
    const out = path.join(root, name);
    ffmpeg(["-f", "lavfi", "-t", "1", "-i", `color=${color}:size=${size}:rate=${FPS},format=yuv420p`, "-vf", filter, ...output, out]);
    return out;
  };
  const video = ["-c:v", "libx264", "-preset", "veryfast", "-crf", "18", "-pix_fmt", "yuv420p"], picture1 = ["-frames:v", "1"];
  const inARow = (files: Array<[string, string, number]>) => {
    let at = 0;
    const manifest = film(files.map(([id, file, frames]) => ({ id, file, startFrame: at, endFrame: at += frames })));
    for (const [id, file] of files) if (/\.(png|jpg)$/.test(file)) manifest.assets[`asset-${id}`].kind = "image";
    return manifest;
  };

  it("画面里有一点东西就不算空：2 秒和 3 秒的淡入淡出、压得很暗的夜景、一扇亮窗、月亮、星空、深灰底色、白底小字、4K 线框、透明底的黑标白标", async () => {
    // 线框的边都落在 12 的倍数上：4K 缩到 320 宽时跳着取点，会一条边都取不到。
    const frame4k = (name: string, paper: string, ink: string) => drawn(name, paper, `drawbox=x=960:y=600:w=1920:h=960:color=${ink}:t=2`, picture1, "3840x2160");
    const smallText = [0, 1, 2, 3].map((index) => `drawbox=x=${584 + index * 28}:y=350:w=20:h=2:color=black:t=fill,drawbox=x=${593 + index * 28}:y=342:w=2:h=24:color=black:t=fill`).join(",");
    const logo = (ink: string) => drawn(`logo-${ink}.png`, ink, `format=rgba,colorchannelmixer=aa=0,drawbox=x=320:y=260:w=640:h=200:color=${ink}@1:t=fill:replace=1`, picture1);
    const sheet = await look({ manifest: inARow([
      ["fade-2s", realShot("canvas-follow-hand-1080p15.mp4", "fade-2s", "fade=in:st=0:d=2,fade=out:st=6:d=2", 8), 240],
      ["fade-3s", realShot("canvas-follow-hand-1080p15.mp4", "fade-3s", "fade=in:st=0:d=3,fade=out:st=5:d=3", 8), 240],
      ["dark-night", realShot("real-shot-640x360.mp4", "dark-night", "lutyuv=y='16+(val-16)*0.12':u='128+(val-128)*0.12':v='128+(val-128)*0.12'", 2), 60],
      ["window", drawn("window.mp4", "0x060810", "drawbox=x=900:y=120:w=105:h=105:color=0xf0e8c0:t=fill", video), 30],
      ["moon", drawn("moon.mp4", "black", "geq=lum='if(lte(hypot(X-900,Y-160),12),215,16)':cb=128:cr=128", video), 30],
      ["stars", drawn("stars.mp4", "black", "geq=lum='if(lt(random(0),0.0006),180,16)':cb=128:cr=128", video), 30],
      ["charcoal", drawn("charcoal.mp4", "0x101010", "null", video), 30],
      ["small-text", drawn("small-text.mp4", "white", smallText, video), 30],
      ["frame-on-white", frame4k("frame-on-white.png", "white", "black"), 30],
      ["frame-on-black", frame4k("frame-on-black.png", "black", "white"), 30],
      ["logo-black", logo("black"), 30],
      ["logo-white", logo("white"), 30],
    ]) });
    expect(broken(sheet)).toEqual([]);
    expect(sheet.findings.filter((row) => row.verdict === "unchecked")).toEqual([]);
  }, 60_000);

  it("4K 画面上稀疏的单像素亮点和暗点都算内容", async () => {
    // 每 40 × 40 仅一个点，密度接近上面的星空。固定位置，避免多个亮点碰巧落进同一缩略像素。
    const dots = (name: string, paper: number, ink: number) => drawn(name, "black",
      `geq=lum='if(eq(mod(X,40)+mod(Y,40),0),${ink},${paper})':cb=128:cr=128`, picture1, "3840x2160");
    const sheet = await look({ manifest: inARow([
      ["stars", dots("stars.png", 16, 180), 30],
      ["ink", dots("ink.png", 235, 71), 30],
    ]) });
    expect(broken(sheet)).toEqual([]);
    expect(sheet.findings.filter((row) => row.verdict === "unchecked")).toEqual([]);
  }, 60_000);

  it("真的什么都没有照报：带噪点的全黑全白、噪点很重的全黑、黑了一截又回来、供应商拦下内容后回的全黑全白图片", async () => {
    const noise = "noise=alls=8:allf=t:all_seed=7";
    const sheet = await look({ manifest: inARow([
      ["noisy-black", drawn("noisy-black.mp4", "black", noise, video), 30],
      ["noisy-white", drawn("noisy-white.mp4", "white", noise, video), 30],
      ["heavy-grain", drawn("heavy-grain.mp4", "black", "noise=alls=22:allf=t:all_seed=7", ["-c:v", "libx264", "-preset", "veryfast", "-crf", "30", "-pix_fmt", "yuv420p"]), 30],
      ["black-inside", realShot("real-shot-640x360.mp4", "black-inside", "drawbox=t=fill:color=black:enable='between(n,30,50)'", 3), 90],
      ["black-image", drawn("black.jpg", "black", noise, picture1), 30],
      ["white-image", drawn("white.png", "white", "null", picture1), 45],
    ]) });
    expect(broken(sheet).map((row) => [...span(row), row.why?.split(";")[0]])).toEqual([
      ["noisy-black", 0, 30, "black picture for 1.0s"], ["noisy-white", 30, 60, "white picture for 1.0s"], ["heavy-grain", 60, 90, "black picture for 1.0s"],
      ["black-inside", 120, 141, "black picture for 0.7s"], ["black-image", 180, 210, "black picture for 1.0s"], ["white-image", 210, 255, "white picture for 1.5s"],
    ]);
  }, 60_000);

  it("主动定格不报素材损坏，慢放时黑画面起止按成片帧号报", async () => {
    const manifest = inARow([
      ["held", source("held", { frames: 60 }), 120],
      ["stretched", source("stretched", { frames: 108, lum: `if(between(N,27,53),0,${numbered})` }), 120],
    ]);
    const [held, stretched] = manifest.timeline.tracks[0].clips;
    held.sourceEndFrame = 60;
    stretched.sourceEndFrame = 108;
    const sheet = await look({ manifest });
    expect(broken(sheet).map(span)).toEqual([["stretched", 150, 180]]);
  });

  it("画面 4 秒、声音 8 秒：后 4 秒停在最后一张，报坏；声音只长几帧的好视频不报", async () => {
    const withSound = (name: string, frames: number, seconds: number) => {
      const out = path.join(root, `${name}.mp4`);
      ffmpeg(["-i", source(`picture-${frames}`, { frames }), "-f", "lavfi", "-t", String(seconds), "-i", "sine=440:sample_rate=48000", "-c:v", "copy", "-c:a", "aac", out]);
      return out;
    };
    const sheet = await look({ manifest: inARow([["long-sound", withSound("long-sound", 120, 8), 240], ["few-frames", withSound("few-frames", 60, 2.2), 66]]) });
    expect(sheet.findings.map((row) => [...span(row), row.verdict, row.why])).toEqual([
      ["long-sound", 0, 120, "usable", undefined], ["long-sound", 120, 240, "broken", "source ends 4.0s early, its last picture is held"], ["few-frames", 240, 306, "usable", undefined],
    ]);
  }, 60_000);

  it("没来得及查的写「没看过」，说清还差几段；再看一次就补完，量过的不重量", async () => {
    const manifest = film(["hurried-one", "hurried-two"].map((id, index) => ({ id, file: source(id), startFrame: index * 60, endFrame: index * 60 + 60 })));
    const hurried = await look({ manifest, measureBudgetMs: 0 });
    expect(hurried.findings.map((row) => row.verdict)).toEqual(["unchecked", "unchecked"]);
    expect(hurried.unfinished).toMatch(/^Clips not fully measured yet: 2\. .*do not call them fine\. Nothing more got measured this time.*do not keep looking again, tell the user/);
    expect(picture(hurried).cells).toEqual(hurried.cells);
    const finished = await look({ manifest });
    expect(finished.findings.map((row) => row.verdict)).toEqual(["usable", "usable"]);
    expect(finished).not.toHaveProperty("unfinished");
    // 一点时间都不给，结果还在：量过的没有重量。
    const again = await look({ manifest, measureBudgetMs: 0 });
    expect(again.findings).toEqual(finished.findings);
    expect(again).not.toHaveProperty("unfinished");
  }, 60_000);

  it.skipIf(process.platform === "win32")("量素材到点了，格子照样给全；打不开的先认出来，不弄丢整张图", async () => {
    // 这个 FFmpeg 只在查黑查白时卡住，打开素材和画图都正常。
    const stuck = path.join(root, "stuck-ffmpeg"), junk = path.join(root, "junk.mp4");
    fs.writeFileSync(stuck, `#!/bin/sh\ncase "$*" in *blackdetect*) exec sleep 60;; esac\nexec "${resolveFfmpegPath()}" "$@"\n`, { mode: 0o755 });
    fs.writeFileSync(junk, "not a video");
    const pieces = ["long-one", "long-two", "long-three", "junk"].map((id, index) => ({ id, file: id === "junk" ? junk : source(id), startFrame: index * 60, endFrame: index * 60 + 60 }));
    vi.stubEnv("NOMI_FFMPEG_PATH", stuck);
    try {
      const sheet = await look({ manifest: film(pieces), measureBudgetMs: 4_000 });
      expect(sheet.findings.map((row) => row.verdict)).toEqual(["unchecked", "unchecked", "unchecked", "broken"]);
      expect(sheet.unfinished).toMatch(/not fully measured yet: 3\. .*do not call them fine\. Look at the same range again to finish/);
      expect(sheet.cells.length).toBeGreaterThanOrEqual(6);
      expect(picture(sheet).cells).toEqual(sheet.cells.map((cell) => cell.clipId === "junk" ? { ...cell, notSeen: expect.stringContaining("it needs junk,") } : cell));
      // 又看一次还是一点没多量出来（慢电脑上的 4K）：不许再叫它一直重看。
      const stillStuck = await look({ manifest: film(pieces), measureBudgetMs: 1_000 });
      expect(stillStuck.unfinished).toMatch(/not fully measured yet: 3\. .*do not keep looking again, tell the user they were not checked\.$/);
    } finally { vi.unstubAllEnvs(); }
  }, 60_000);

  it.skipIf(process.platform === "win32")("画到一半点停：正在画的那个 FFmpeg 收到停止，临时文件也清掉", async () => {
    // 这个 FFmpeg 只在画格子时卡住，并记下自己是哪个进程。
    const stuck = path.join(root, "stuck-drawing"), drawing = path.join(root, "drawing.pid"), temporary = fs.mkdtempSync(path.join(root, "tmp-"));
    fs.writeFileSync(stuck, `#!/bin/sh\ncase "$*" in *filter_complex_threads*) echo $$ > "${drawing}"; exec sleep 600;; esac\nexec "${resolveFfmpegPath()}" "$@"\n`, { mode: 0o755 });
    const manifest = film([{ id: "shot", file: source("one"), startFrame: 0, endFrame: 60 }]);
    const pid = () => Number(fs.readFileSync(drawing, "utf8"));
    const running = () => { try { return pid() > 0 && process.kill(pid(), 0); } catch { return false; } };
    vi.stubEnv("NOMI_FFMPEG_PATH", stuck);
    vi.stubEnv("TMPDIR", temporary);
    // 进程自带的超时不走：除了点停，没有别的能结束它。
    vi.useFakeTimers({ toFake: ["setTimeout"] });
    const stop = new AbortController();
    let watcher: fs.FSWatcher | undefined;
    const started = new Promise<void>((resolve) => { watcher = fs.watch(root, () => { if (running()) resolve(); }); });
    onTestFinished(() => {
      watcher?.close();
      if (running()) process.kill(pid());
      vi.useRealTimers();
      vi.unstubAllEnvs();
    });
    const looking = look({ manifest, signal: stop.signal, drawBudgetMs: 600_000 }).then(() => "看完了", () => "停了");
    await Promise.race([started, looking]);
    expect(running()).toBe(true);
    stop.abort();
    expect(await looking).toBe("停了");
    // 回来的时候那个进程就该已经没了，不用再等。
    expect(running()).toBe(false);
    expect(fs.readdirSync(temporary)).toEqual([]);
  }, 60_000);

  it("画不完也要按时回来：没给图说清楚，量出来的坏处照样给", async () => {
    const sheet = await look({ manifest: film([{ id: "shot", file: tail(), startFrame: 0, endFrame: 150 }]), drawBudgetMs: 0 });
    expect(sheet.findings.map((row) => row.verdict)).toEqual(["usable", "broken"]);
    // 没给图、为什么、下一步、这次不算看过：四句一句都不能少。
    expect(sheet.picture).toEqual({ given: false, why: expect.stringMatching(/^No picture this time: .*too busy.*look again with a narrower startFrame and endFrame\. Nobody has seen how the film looks, so do not say you looked at it/) });
  }, 60_000);

  it("还是网页链接的素材写「没看过」：碰到它的每一格都留空并点名，不给黑帧也不给缺一层的画面，别的段照样画", async () => {
    const web = { id: "web", file: "/nomi-not-on-this-computer/clip.mp4" }, webLinks = new Set(["asset-web"]);
    const manifest = film([{ ...web, startFrame: 0, endFrame: 60 }, { id: "good", file: source("one", { base: 25 }), startFrame: 60, endFrame: 120 }], { transitions: [{ fromClipId: "web", toClipId: "good", type: "dissolve", durationFrames: 5 }] });
    const blankCells = (sheet: Sheet) => {
      const jpeg = jpegOf(sheet), { cellWidth, cellHeight, at } = sheet.layout;
      return picture(sheet).cells.filter((cell, index) => {
        const pixels = ffmpeg(["-i", jpeg, "-vf", `crop=${cellWidth}:${cellHeight}:${at(index).left}:${at(index).top},format=gray`, "-f", "rawvideo", "-"]);
        const blank = pixels.every((value) => Math.abs(value - 128) < 12);
        expect(cell.notSeen ?? "", `第 ${cell.frame} 帧`).toMatch(blank ? /nobody has seen this frame: it needs web,/ : /^$/);
        return blank;
      }).map((cell) => cell.frame);
    };
    const whole = await look({ manifest, webLinks });
    expect(whole.findings.map((row) => [...span(row), row.verdict])).toEqual([["web", 0, 60, "unchecked"], ["good", 60, 120, "usable"]]);
    expect(whole.findings[0].why).toMatch(/web link/);
    expect(blankCells(whole)).toEqual([19, 39, 59]);
    // 转场里它还在退场，那几帧同样缺它；转场一完就看得到了。
    expect(blankCells(await look({ manifest, webLinks, range: { startFrame: 58, endFrame: 70 } }))).toEqual([58, 59, 61, 64]);
    // 压在别的画面上面，只画得出下面那层，也不给看。
    const layered = film([{ id: "good", file: source("one", { base: 25 }), startFrame: 0, endFrame: 120 }, { ...web, startFrame: 40, endFrame: 80 }]);
    layered.timeline.tracks = layered.timeline.tracks[0].clips.map((clip) => ({ id: `on-${clip.id}`, kind: "visual", clips: [clip] }));
    expect(blankCells(await look({ manifest: layered, webLinks, range: { startFrame: 38, endFrame: 44 } }))).toEqual(expect.arrayContaining([41, 43]));
    // 要看的全是它：没有图，直说。
    expect((await look({ manifest, webLinks, range: { startFrame: 10, endFrame: 20 } })).picture).toEqual({ given: false, why: expect.stringMatching(/cannot be drawn \(web\)\. Nobody has seen how the film looks/) });
  }, 60_000);

  it("坏图片、没有画面的视频：点名是哪一段，好图片和别的段照样画", async () => {
    const picture = path.join(root, "good.png"), half = path.join(root, "half.png"), soundOnly = path.join(root, "sound-only.mp4");
    ffmpeg(["-i", source("one"), "-frames:v", "1", picture]);
    fs.writeFileSync(half, fs.readFileSync(picture).subarray(0, 60));
    ffmpeg(["-f", "lavfi", "-i", "aevalsrc='0.3*sin(440*2*PI*t)':s=16000:d=2", soundOnly]);
    const manifest = film([picture, half, soundOnly, source("one")].map((file, index) => ({ id: path.basename(file), file, startFrame: index * 30, endFrame: index * 30 + 30 })));
    for (const id of ["good.png", "half.png"]) manifest.assets[`asset-${id}`].kind = "image";
    const sheet = await look({ manifest });
    expect(sheet.findings.map((row) => [row.clipId, row.verdict, row.why])).toEqual([
      ["good.png", "usable", undefined], ["half.png", "broken", "source file cannot be decoded"],
      ["sound-only.mp4", "broken", "source file has no picture"], ["one.mp4", "usable", undefined],
    ]);
    expect(sheet.picture.given).toBe(true);
  }, 60_000);

  it("图片读得出、只是查不了尺寸（AVIF）：写「看不了」，不说坏；别的镜头照样给看", async () => {
    const still = path.join(root, "no-size.png");
    ffmpeg(["-i", source("one"), "-frames:v", "1", still]);
    const shot = { id: "shot", file: source("one"), startFrame: 0, endFrame: 30 }, manifest = film([shot, { id: "no-size", file: still, startFrame: 30, endFrame: 60 }]);
    manifest.assets["asset-no-size"].kind = "image";
    // 镜头先打开过、记着；接着让查尺寸那一步认不得新来的图片。各平台带的 ffprobe 不一样新，不拿真 AVIF 试。
    await look({ manifest: film([shot]) });
    vi.stubEnv("NOMI_FFPROBE_PATH", resolveFfmpegPath());
    try {
      const sheet = await look({ manifest });
      expect(sheet.findings.map((row) => [row.clipId, row.verdict, row.why])).toEqual([["shot", "usable", undefined], ["no-size", "unchecked", expect.stringMatching(/could not be looked at this time/)]]);
      expect(picture(sheet).cells.every((cell) => Boolean(cell.notSeen) === cell.frame >= 30)).toBe(true);
    } finally { vi.unstubAllEnvs(); }
  }, 60_000);

  it("下载到一半的文件：前面能看的算能用，解不开的那一截报坏", async () => {
    const whole = path.join(root, "whole.mp4"), cut = path.join(root, "cut.mp4");
    ffmpeg(["-i", source("one"), "-c", "copy", "-movflags", "+faststart", whole]);
    fs.writeFileSync(cut, fs.readFileSync(whole).subarray(0, Math.floor(fs.statSync(whole).size * 0.5)));
    const sheet = await look({ manifest: film([{ id: "cut", file: cut, startFrame: 0, endFrame: 240 }]) });
    expect(sheet.findings.map((row) => row.verdict)).toEqual(["usable", "broken"]);
    expect(sheet.findings[1].why).toMatch(/cannot be decoded/);
    expect(sheet.findings[1].startFrame).toBeGreaterThan(60);
    expect(sheet.findings[1].startFrame).toBeLessThan(180);
  }, 60_000);

  it("声音：整段没声、读不出、没有声音流的报坏；有声的、故意静音的不报", async () => {
    const sound = (name: string, expression: string) => { const file = path.join(root, `${name}.wav`); ffmpeg(["-f", "lavfi", "-i", `aevalsrc=${expression}:s=16000:d=8`, file]); return file; };
    const manifest = film([{ id: "shot", file: source("one"), startFrame: 0, endFrame: 200 }]);
    const pieces: Array<[string, string, boolean?]> = [["voice", sound("voice", "'0.3*sin(440*2*PI*t)*lt(mod(t,2),1.2)'")], ["hush", sound("hush", "0")], ["mute", sound("hush", "0"), true], ["picture-only", source("one")], ["gone", path.join(root, "gone.wav")]];
    manifest.timeline.tracks.push({ id: "audio", kind: "audio", clips: pieces.map(([id, , muted], index) => ({ id, assetId: `asset-${id}`, startFrame: index * 40, endFrame: index * 40 + 40, sourceStartFrame: 0, sourceEndFrame: 40, ...(muted ? { audio: { gainDb: 0, muted, fadeInFrames: 0, fadeOutFrames: 0 } } : {}) })) });
    for (const [id, file] of pieces) manifest.assets[`asset-${id}`] = { id: `asset-${id}`, kind: "audio", absolutePath: file };
    const rows = (await look({ manifest })).findings.filter((row) => row.clipId !== "shot");
    expect(rows.map((row) => [row.clipId, row.verdict, row.why])).toEqual([
      ["voice", "usable", undefined], ["hush", "broken", "no sound for the whole clip"], ["mute", "usable", "muted"],
      ["picture-only", "broken", "source file has no sound"], ["gone", "broken", "source file is missing"],
    ]);
  }, 60_000);

  it("配乐比画面长，片尾一段黑：说出黑几秒、是哪段配乐撑着；配乐没那么长的不乱点名", async () => {
    const voice = path.join(root, "long-voice.wav");
    ffmpeg(["-f", "lavfi", "-i", "aevalsrc='0.3*sin(440*2*PI*t)':s=16000:d=8", voice]);
    const sound = (id: string, startFrame: number, endFrame: number) => ({ id, assetId: "asset-voice", startFrame, endFrame, sourceStartFrame: 0, sourceEndFrame: endFrame - startFrame });
    const manifest = film([{ id: "one", file: source("one"), startFrame: 0, endFrame: 60 }, { id: "last", file: source("one"), startFrame: 90, endFrame: 120 }], { endFrame: 210 });
    manifest.timeline.tracks.push({ id: "audio", kind: "audio", clips: [sound("line", 0, 40), sound("music", 0, 210)] });
    manifest.assets["asset-voice"] = { id: "asset-voice", kind: "audio", absolutePath: voice };
    const whole = await look({ manifest });
    expect(broken(whole).map((row) => [...span(row), row.why])).toEqual([
      ["缺口", 60, 90, "no picture for 1.0s, after one, before last"],
      ["缺口", 120, 210, "no picture for 3.0s, after last: the film ends in black because of music, still running after the last picture"],
    ]);
    // 配乐收得早、拖到片尾的是字幕：点名字幕，不许只说后面没画面。
    manifest.timeline.tracks[1].clips = [sound("line", 0, 40)];
    const byCaption = await look({ manifest, textOverlays: [caption("closing", { startFrame: 100, endFrame: 210 }, inside)] });
    expect(whyOf(byCaption, undefined)).toContain("the film ends in black because of closing, still running after the last picture");
    manifest.timeline.tracks[1].clips.push(sound("music", 0, 210));
    // 只看中间一截时，这一截的结尾不是片尾，不许说成片尾。
    expect(whyOf(await look({ manifest, range: { startFrame: 100, endFrame: 150 } }), undefined)).toBe("no picture for 1.0s, after last");
  }, 60_000);

  it("只有标题卡、没有画面段的片子也看得到", async () => {
    const manifest = { ...film([]), assets: {} };
    manifest.timeline.durationFrames = manifest.timeline.range.endFrame = 60;
    const sheet = await look({ manifest, range: { startFrame: 0, endFrame: 60 }, textOverlays: [caption("only", { startFrame: 0, endFrame: 60 }, { left: 40, top: 70, width: 240, height: 40 }, true)] });
    expect(broken(sheet)).toEqual([]);
    expect(sheet.picture.given).toBe(true);
  }, 60_000);

  it("FFmpeg 起不来：不说素材坏，写明没给图、没人看过画面", async () => {
    const manifest = film([{ id: "shot", file: source("never-looked-at"), startFrame: 0, endFrame: 60 }]);
    vi.stubEnv("NOMI_FFMPEG_PATH", path.join(root, "no-such-ffmpeg"));
    try {
      const sheet = await makeFilmSheet({ manifest, range: { startFrame: 0, endFrame: 60 }, cells: [{ frame: 59, clipId: "shot" }], textOverlays: [], textBoxes: [], labelsPath: "" });
      expect(sheet.findings.map((row) => row.verdict)).toEqual(["unchecked"]);
      expect(sheet.picture).toEqual({ given: false, why: expect.stringMatching(/reinstall Nomi.*Nobody has seen/) });
      // 再看一次也没用，就不能叫它再看。
      expect(sheet).not.toHaveProperty("unfinished");
    } finally { vi.unstubAllEnvs(); }
  }, 60_000);
});
