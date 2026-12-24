// 看成片：用导出那一份滤镜图只画要看的几帧，拼成一张联系表；同时量每段素材，说出哪几秒能用、哪里坏。
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { NomiRenderManifestV1 } from "./exportManifest";
import { compileFfmpegFiltergraph } from "./ffmpegFiltergraph";
import type { FfmpegTextOverlayInput } from "./ffmpegTextOverlayGraph";
import { filmFindings } from "./filmFindings";
import { measureClips, runQuietly } from "./filmMeasure";
import { BoundedProcessError } from "./mediaProbe";
import { readRenderManifest } from "./renderManifestInput";
import { FILM_IMAGE_MAX_BASE64, FILM_LABEL_HEIGHT, filmSheetLayout, isSoundTrack, noPicture, type DrawnCell, type DrawnPicture, type FilmCell, type FilmSheetReply, type FilmSheetRequest, type FilmTextBox, type FrameRange } from "../shared/agentCapabilities/filmSheet";
import { logError } from "../logging/logger";

export type FilmSheetInput = {
  manifest: NomiRenderManifestV1;
  /** 还没存到本机的网页素材，只写「没看过」。 */
  webLinks?: ReadonlySet<string>;
  range: FrameRange;
  cells: readonly FilmCell[];
  textOverlays: readonly FfmpegTextOverlayInput[];
  textBoxes: readonly FilmTextBox[];
  /** 帧号层：整张联系表大小的透明 PNG。 */
  labelsPath: string;
  signal?: AbortSignal;
  /** 量素材最多花多久；到点没量完的写「没看过」，下次接着量。 */
  measureBudgetMs?: number;
  /** 画图最多花多久；到点就停，逐段结果照给。 */
  drawBudgetMs?: number;
};

/** 每批画几格：一起开的输入越多内存越高，一格一批又慢。 */
const BATCH = 3;

async function drawSheet(input: Omit<FilmSheetInput, "cells"> & { cells: readonly DrawnCell[] }, signal: AbortSignal): Promise<DrawnPicture> {
  const { cells, manifest } = input;
  const layout = filmSheetLayout(manifest.profile, cells.length);
  const { cellWidth, cellHeight, columns, rows, gutter, width, height } = layout;
  const blanks = cells.flatMap((cell, index) => cell.notSeen ? [`,drawbox=x=${layout.at(index).left}:y=${layout.at(index).top}:w=${cellWidth}:h=${cellHeight}:color=0x808080:t=fill`] : []).join("");
  const ffmpeg = async (args: string[]) => { const { code, stderr } = await runQuietly(args, signal); if (code !== 0) throw new Error(stderr.slice(-400)); };
  const dir = await mkdtemp(path.join(os.tmpdir(), "nomi-film-sheet-"));
  const cellFiles = path.join(dir, "cell-%02d.png");
  try {
    for (let first = 0; first < cells.length; first += BATCH) {
      const graph = compileFfmpegFiltergraph({ manifest, textOverlays: [...input.textOverlays], frames: cells.slice(first, first + BATCH).map((cell) => cell.frame) });
      // 默认的缩放取整会让整格暗 2 级，加上后两个标志就不会。
      await ffmpeg(["-filter_complex_threads", "2", "-copyts", "-start_at_zero", ...graph.inputs.flatMap((each) => ["-threads", "2", ...each.inputArgs, "-i", each.path]),
        "-filter_complex", `${graph.filterComplex};${graph.videoOutputLabel}scale=${cellWidth}:${cellHeight}:flags=area+accurate_rnd+full_chroma_int[cell]`, "-map", "[cell]", "-fps_mode", "passthrough", "-start_number", String(first), cellFiles]);
    }
    const file = path.join(dir, "sheet.jpg");
    for (const quality of [4, 8, 16, 31]) {
      await ffmpeg(["-start_number", "0", "-i", cellFiles, "-i", input.labelsPath, "-filter_complex",
        `[0:v]pad=iw:ih+${FILM_LABEL_HEIGHT}:color=0x808080,tile=${columns}x${rows}:nb_frames=${cells.length}:margin=${gutter}:padding=${gutter}:color=0x808080${blanks}[sheet];[sheet][1:v]overlay=0:0`,
        "-frames:v", "1", "-q:v", String(quality), file]);
      const data = await readFile(file, "base64");
      if (data.length <= FILM_IMAGE_MAX_BASE64) return { given: true, width, height, cells: [...cells], image: { type: "image", mimeType: "image/jpeg", data } };
    }
    throw new Error("film sheet is larger than the image limit");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

export async function makeFilmSheet(input: FilmSheetInput): Promise<FilmSheetReply> {
  const { manifest, range, signal } = input;
  const { facts, progress } = await measureClips({ manifest, webLinks: input.webLinks, range, budgetMs: input.measureBudgetMs ?? 8_000, signal });
  const findings = filmFindings({ manifest, textBoxes: input.textBoxes, range, facts });
  const unfinished = [...facts.values()].filter((clip) => clip.unmeasured).length;
  const next = progress ? "Look at the same range again to finish: what is already measured is kept."
    : "Nothing more got measured this time, this computer is too busy or too slow for them: do not keep looking again, tell the user they were not checked.";
  const seen = { findings, ...(unfinished ? { unfinished: `Clips not fully measured yet: ${unfinished}. Their unchecked stretches may hold anything, so do not call them fine. ${next}` } : {}) };
  const visual = manifest.timeline.tracks.filter((track) => !isSoundTrack(track)).flatMap((track) => track.clips);
  const undrawable = visual.filter((clip) => facts.get(clip.id)?.lost || facts.get(clip.id)?.unseen || input.webLinks?.has(clip.assetId ?? ""));
  // 这一帧要用哪几份素材，问滤镜图：转场里正在退场的前一段也算。
  const cells = input.cells.map((cell): DrawnCell => {
    const needs = new Set(compileFfmpegFiltergraph({ manifest, frames: [cell.frame] }).inputs.map((each) => each.assetId));
    const missing = undrawable.filter((clip) => needs.has(clip.assetId ?? "")).map((clip) => clip.id);
    return missing.length ? { ...cell, notSeen: `left blank, nobody has seen this frame: it needs ${missing.join(" and ")}, which cannot be drawn` } : cell;
  });
  if (cells.every((cell) => cell.notSeen)) return { ...seen, picture: noPicture(`Nothing could be drawn: every frame picked needs a clip that cannot be drawn (${undrawable.map((clip) => clip.id).join(", ")}).`) };
  const drawn: NomiRenderManifestV1 = { ...manifest, timeline: { ...manifest.timeline, tracks: manifest.timeline.tracks.map((track) => ({ ...track, clips: track.clips.filter((clip) => !undrawable.includes(clip)) })) } };
  // 读工具最多等 30 秒：量 8 秒、画 18 秒，剩下的留给渲染层出字幕图。
  const limit = AbortSignal.timeout(input.drawBudgetMs ?? 18_000);
  try {
    return { picture: await drawSheet({ ...input, manifest: drawn, cells }, signal ? AbortSignal.any([signal, limit]) : limit), ...seen };
  } catch (error) {
    signal?.throwIfAborted();
    if (limit.aborted) return { ...seen, picture: noPicture("No picture this time: this computer was too busy to draw the sheet in time. To get one, look again with a narrower startFrame and endFrame.") };
    logError("export", "film_sheet_draw_failed", error, { projectId: manifest.projectId });
    // FFmpeg 起不来时再看一次也没用，不说「再看就能补完」。
    if (error instanceof BoundedProcessError && error.code === "spawn_failed") return { findings, picture: noPicture("The FFmpeg that ships with Nomi did not start, so nothing could be measured or drawn. Calling again will not help: ask the user to reinstall Nomi.") };
    return { ...seen, picture: noPicture("The sheet could not be drawn this time.") };
  }
}

/** 渲染层的一次请求：落临时文件、画、清掉。 */
export async function readFilmSheet(request: FilmSheetRequest, signal: AbortSignal): Promise<FilmSheetReply> {
  const { manifest, textImages, webLinks } = await readRenderManifest(request.manifest, request.projectId);
  const dir = await mkdtemp(path.join(os.tmpdir(), "nomi-film-look-"));
  try {
    const labelsPath = path.join(dir, "labels.png");
    await writeFile(labelsPath, Buffer.from(request.labelsPngBase64, "base64"));
    const textOverlays = textImages.map((image) => ({ ...image, path: path.join(dir, image.path) }));
    for (const image of textOverlays) await writeFile(image.path, image.png);
    const { cells, textBoxes, startFrame, endFrame } = request;
    return await makeFilmSheet({ manifest, webLinks, range: { startFrame, endFrame }, cells, textBoxes, textOverlays, labelsPath, signal });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
