// 按切镜检测：找出视频里的画面切点（一条爆款片子是怎么分镜的）。
//
// 通用基建，和 extractVideoFrame 同层：只认「视频 → 切点秒数 + 每个切点长什么样」，不知道任何 vendor。
// 注意别和 LLM 的「拆镜头」（canvasTools 的 propose_storyboard_plan）搞混——那是把**剧本文本**拆成分镜方案，
// 这里是对**已有视频**做画面级切分。
//
// 两趟 ffmpeg，就两趟（不随切点数量增长）：
//   ① 检测：单趟 rawvideo 管道把 `0:V:0` 缩到不超过 96px 宽的 RGB24 小图，在主进程流式算 HSV 颜色直方图距离、
//     亮度像素差与局部中位数基线（见 shotTrack / shotBoundaryDetect / shotTransitions），
//     压住快摇、闪光、频闪，同时检出硬切、跳切、黑/白场淡入淡出、叠化与划像。
//   ② 缩略图：select='<平衡树 eq(n\,frame)>' + tile → 按①定下来的**整数帧号**点名选帧拼成联系表。
//
// 「第 i 格 = 第 i 刀」怎么保证：两趟都走 `-map 0:V:0 -fps_mode passthrough`，第二趟按整数帧号 `n`
// 点名选帧，没有浮点舍入缝隙；平衡树把 120 刀的表达式嵌套深度压到 7 层，不撞 ffmpeg 的 100 层上限。
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import pLimit from "p-limit";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { app } from "electron";
import { resolveFfmpegPath } from "../export/ffmpegRunner";
import { ensureExecutable } from "../export/ensureExecutable";
import { probeMediaMetadata, type MediaProbeMetadata } from "../export/mediaProbe";
import { projectCacheFile } from "../assets/projectCacheFile";
import { resolveVideoLocalPath } from "./extractVideoFrame";
import { logInfo } from "../logging/logger";
import { createFrameTrackBuilder, planShotTrack } from "./shotTrack";
import { DEFAULT_CUT_THRESHOLD } from "./shotBoundaryDetect";
import { analyzeShotBoundaries } from "./shotBoundaryThread";
// 「给全了没有」这份状态的 owner 在 shared（三个跨进程读侧共用同一份类型与 schema）。
import type { ShotCutCoverage } from "../shared/canvas/shotTable";

/** 联系表列数（行数由主进程按采用的刀数算好，随结果下发——渲染层不再自己推）。 */
export const SHOT_SHEET_COLUMNS = 8;
/** 每格高度（px）。宽度由源视频比例决定，前端按 sheet 实际宽 / 列数算。 */
export const SHOT_SHEET_TILE_HEIGHT = 90;
/**
 * 单次最多认多少个切点——极碎的长片（快剪 MV）能检出几百个，全铺出来既慢又没法选。
 * 按**分数**压（`capShotCutsByScore`）：留下最强的那些刀，全片覆盖不变。
 */
export const MAX_CUTS = 120;
/** 检测默认基准阈值（压上限未触发时记进 coverage.appliedThreshold）。 */
export const SHOT_CUT_DEFAULT_THRESHOLD = DEFAULT_CUT_THRESHOLD;

/** 一个切点。第 i 刀恒是联系表第 i 格——见文件头与 `buildSheetFilter`（按帧号点名，由构造保证）。 */
export type ShotCut = {
  /** 切点在源视频里的秒数。 */
  seconds: number;
  /** 该切点的画面变化强度（0-1）。前端灵敏度滑杆按它过滤。 */
  score: number;
};

type DetectShotCutsPayload = { videoUrl: string; projectId: string };

type DetectShotCutsResult = {
  cuts: ShotCut[];
  durationSeconds: number;
  /** 联系表图（nomi-local URL）；切点为 0 时为 null。落项目缓存区，**不进素材库**。 */
  sheetUrl: string | null;
  sheetColumns: number;
  /**
   * 联系表有几行。**由主进程算好下发，渲染层不许自己推**（2026-09-22 第二条阻断）：
   * 两侧各算一份时，只要末帧被并掉，两边就差一行——而 `background-size` 的高度按行数算，
   * 少一行就把整张联系表竖向压扁，所有格子一起错位。行数只许有一个 owner，就是这里。
   */
  sheetRows: number;
  sheetTileHeight: number;
  /** 这次给全了没有。**必填**：少给了就必须说，不能假装「就这么多」。 */
  coverage: ShotCutCoverage;
};

class ShotCutError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ShotCutError";
  }
}

/**
 * 内部原始切点：`frame` 是 0-based 解码帧号（对应 ffmpeg `select` 里的整数 `n`），
 * 联系表靠它精确点名选帧，不存在小数或浮点阈值对齐缝隙。
 */
export type RawShotCut = { seconds: number; score: number; frame: number };

/** 联系表行数的**唯一** owner；语义与它防的那个 bug 见 `DetectShotCutsResult.sheetRows`。 */
export function shotSheetRowsFor(cutCount: number, columns: number): number {
  return Math.max(1, Math.ceil(cutCount / columns));
}

/**
 * 从并列的那一档里按**时间**均匀挑 `need` 条。
 * 极端情形（200 刀分数全同）下「严格大于阈值」会丢掉整组，按时间均匀补齐保证铺满全片。
 */
export function pickEvenlyByTime(cuts: readonly RawShotCut[], need: number): RawShotCut[] {
  return Array.from({ length: need }, (_, i) => cuts[Math.floor((i * cuts.length) / need)]);
}

/**
 * 压到上限——**按分数压，不按时间砍**。
 * 阈值只作为对内选取判据与 UI 提示，联系表按整数帧号点名选帧。
 */
export function capShotCutsByScore(
  cuts: readonly RawShotCut[],
  cap: number,
  detectThreshold: number,
): { kept: RawShotCut[]; appliedThreshold: number; capped: boolean } {
  if (cuts.length <= cap) return { kept: [...cuts], appliedThreshold: detectThreshold, capped: false };
  const appliedThreshold = cuts.map((cut) => cut.score).sort((a, b) => b - a)[cap];
  const strong = cuts.filter((cut) => cut.score > appliedThreshold);
  const tied = cuts.filter((cut) => cut.score === appliedThreshold);
  const filled = new Set(pickEvenlyByTime(tied, cap - strong.length));
  const kept = cuts.filter((cut) => cut.score > appliedThreshold || filled.has(cut));
  return { kept, appliedThreshold, capped: true };
}

/**
 * 把帧号列表拼成平衡树加法表达式 `(eq(n\,a)+eq(n\,b))`：
 * ffmpeg 拒绝嵌套超过 100 层的表达式，平铺 120 项 `a+b+c+...` 左结合会到 120 层，平衡树只有 7 层。
 */
export function buildFrameSelectExpr(frames: readonly number[]): string {
  if (frames.length === 0) return "0";
  if (frames.length === 1) return `eq(n\\,${frames[0]})`;
  const mid = frames.length >> 1;
  return `(${buildFrameSelectExpr(frames.slice(0, mid))}+${buildFrameSelectExpr(frames.slice(mid))})`;
}

/**
 * 联系表的 filtergraph：按**整数帧号 `n` 点名选帧**。
 * 逗号要转义成 `\,`，否则会被 filtergraph 当成 filter 分隔符。
 */
export function buildSheetFilter(frameList: readonly number[], columns: number, rows: number, tileHeight: number): string {
  return `select='${buildFrameSelectExpr(frameList)}',scale=-2:${tileHeight},tile=${columns}x${rows}`;
}

/**
 * Pass 1 解码小图管道的参数。`-noautorotate` 让输出宽高与 `probeMediaMetadata` 严格一致，
 * 且不改变帧序号 `n`（颜色直方图、像素差、叠化残差与旋转无关）。
 */
export function buildThumbDecodeArgs(filePath: string, width: number, height: number): string[] {
  return [
    "-hide_banner", "-nostats", "-v", "info", "-nostdin", "-noautorotate",
    "-i", filePath,
    "-map", "0:V:0", "-an", "-sn",
    "-vf", `scale=${width}:${height}:flags=area,showinfo=checksum=0`,
    "-fps_mode", "passthrough",
    "-f", "rawvideo", "-pix_fmt", "rgb24", "-",
  ];
}

function runFfmpegCapture(ffmpegPath: string, args: string[], signal?: AbortSignal): Promise<{ code: number; stderr: string }> {
  return new Promise((resolve, reject) => {
    ensureExecutable(ffmpegPath);
    const child = spawn(ffmpegPath, args, { windowsHide: true, ...(signal ? { signal } : {}) });
    let stderr = "";
    child.stderr?.on("data", (chunk) => {
      stderr = (stderr + String(chunk)).slice(-4000);
    });
    child.on("error", reject);
    child.on("close", (code) => resolve({ code: code ?? -1, stderr }));
  });
}

// 主进程同一时间只保留一份帧轨。轮到时再查取消，已撤回的任务不启动新进程。
const analyzeOneTrack = pLimit(1);
type TrackMetadata = Pick<MediaProbeMetadata, "width" | "height" | "fps" | "durationSeconds" | "pictureSeconds">;

/**
 * 从本地视频文件流式解码小图并检测切点（供 `detectShotCuts` 与实测/测试共用）。
 */
export async function detectShotCutsFromFile(
  filePath: string,
  meta: TrackMetadata,
  ffmpegPath: string,
  signal?: AbortSignal,
): Promise<RawShotCut[]> {
  signal?.throwIfAborted();
  return analyzeOneTrack(() => analyzeVideoTrack(filePath, meta, ffmpegPath, signal));
}

async function analyzeVideoTrack(filePath: string, meta: TrackMetadata, ffmpegPath: string, signal?: AbortSignal): Promise<RawShotCut[]> {
  signal?.throwIfAborted();
  // 画面时长只决定小图尺寸。总时长可能含音频尾巴，真正的上限按收到的完整帧执行。
  const expectedFrames = (meta.pictureSeconds ?? 0) * (meta.fps ?? 0);
  const { width, height, maxFrames } = planShotTrack(meta.width, meta.height, expectedFrames);
  const tooLong = () => new ShotCutError("视频太长，先剪短再拆。");
  if (!(maxFrames > 0)) throw tooLong();
  const fps = typeof meta.fps === "number" && Number.isFinite(meta.fps) && meta.fps > 0 ? meta.fps : 30;
  const duration = typeof meta.durationSeconds === "number" && Number.isFinite(meta.durationSeconds) ? meta.durationSeconds : 0;
  const frameBytes = width * height * 3;
  const builder = createFrameTrackBuilder(width, height, fps, duration);
  // 联系表按帧号取图。变帧率视频的秒数也必须来自这一趟解码的同一帧。
  const frameTimes: number[] = [];

  await new Promise<void>((resolve, reject) => {
    ensureExecutable(ffmpegPath);
    const child = spawn(ffmpegPath, buildThumbDecodeArgs(filePath, width, height), {
      windowsHide: true,
      ...(signal ? { signal } : {}),
    });
    let stderr = "";
    let carry = Buffer.alloc(0);
    let received = 0;
    let failure: Error | undefined;
    const stop = (error: Error) => {
      if (failure) return;
      failure = error;
      child.kill();
    };
    child.stdout?.on("data", (raw: Buffer | string) => {
      if (failure) return;
      const chunk = Buffer.isBuffer(raw) ? raw : Buffer.from(raw);
      const combined = carry.length > 0 ? Buffer.concat([carry, chunk]) : chunk;
      let offset = 0;
      while (offset + frameBytes <= combined.length) {
        if (++received > maxFrames) return stop(tooLong());
        builder.pushRgbFrame(combined.subarray(offset, offset + frameBytes));
        offset += frameBytes;
      }
      carry = offset < combined.length ? Buffer.from(combined.subarray(offset)) : Buffer.alloc(0);
    });
    createInterface({ input: child.stderr, crlfDelay: Infinity }).on("line", (line) => {
      if (failure) return;
      const stamp = /\[Parsed_showinfo_\d+ .*?\]\s+n:\s*(\d+).*?\bpts_time:\s*(\S+)/.exec(line);
      if (stamp && Number(stamp[1]) === frameTimes.length && Number.isFinite(Number(stamp[2]))) {
        if (frameTimes.length >= maxFrames) return stop(tooLong());
        frameTimes.push(Number(stamp[2]));
      } else if (!line.includes("Parsed_showinfo_")) {
        stderr = (stderr + line + "\n").slice(-4000);
      }
    });
    child.on("error", (error) => { failure ??= error; });
    child.on("close", (code) => {
      if (failure) return reject(failure);
      if ((code ?? -1) !== 0) {
        reject(new ShotCutError(`镜头切点检测失败（code ${code ?? -1}）：${stderr.trim().slice(-300) || "(无 stderr)"}`));
        return;
      }
      resolve();
    });
  });

  signal?.throwIfAborted();
  const track = builder.finish();
  if (frameTimes.length !== track.n) throw new ShotCutError("镜头切点与视频时间戳未能对齐");
  const cuts = await analyzeShotBoundaries(track, signal);
  signal?.throwIfAborted();
  return cuts.map((b) => ({
    seconds: Math.round(frameTimes[b.frame]! * 1000) / 1000,
    score: b.score,
    frame: b.frame,
  }));
}

export async function detectShotCuts(
  payload: DetectShotCutsPayload,
  /** 拆解的停止信号：abort 后下载 / 探测 / ffmpeg 子进程一起停，联系表也不写缓存。不传 = 跑完为止。 */
  options: { signal?: AbortSignal } = {},
): Promise<DetectShotCutsResult> {
  const videoUrl = String(payload?.videoUrl || "").trim();
  const projectId = String(payload?.projectId || "").trim();
  const { signal } = options;
  if (!videoUrl) throw new ShotCutError("缺少视频地址");
  if (!projectId) throw new ShotCutError("缺少项目 id");
  const ffmpegPath = resolveFfmpegPath();
  if (!ffmpegPath) throw new ShotCutError("没找到 ffmpeg，无法检测镜头切点");
  signal?.throwIfAborted();

  const { filePath, cleanup } = await resolveVideoLocalPath(videoUrl, projectId, signal);
  try {
    const meta = await probeMediaMetadata(filePath, signal ? { signal } : {});
    const durationSeconds = typeof meta.durationSeconds === "number" && Number.isFinite(meta.durationSeconds)
      ? meta.durationSeconds
      : 0;

    // ① 检测：单趟小图管道 + 自适应切点算法（快摇/闪光不误切，淡入淡出/叠化/划像不漏切）
    // 同一条片子数过一次就记在项目缓存里：继续拆之前要先数还剩几镜，不该每次都等一遍。算法跟着版本走，所以换了版本重数一次。
    const list = await projectCacheFile({
      projectId,
      bucket: "shot-cut-list",
      sourceUrl: videoUrl,
      recipe: [app.getVersion()],
      produce: async () => Buffer.from(JSON.stringify(await detectShotCutsFromFile(filePath, meta, ffmpegPath, signal))),
    });
    const detected = JSON.parse(await fs.promises.readFile(list!.absolutePath, "utf8")) as RawShotCut[];
    signal?.throwIfAborted();
    const { kept, appliedThreshold, capped } = capShotCutsByScore(detected, MAX_CUTS, SHOT_CUT_DEFAULT_THRESHOLD);
    const cuts: ShotCut[] = kept.map((cut) => ({ seconds: cut.seconds, score: cut.score }));
    // 行数在这里算一次，既喂给 tile 也随结果下发——渲染层不许再推一遍（B 那条阻断）。
    const sheetRows = shotSheetRowsFor(cuts.length, SHOT_SHEET_COLUMNS);
    const coverage: ShotCutCoverage = {
      detectedCuts: detected.length,
      keptCuts: cuts.length,
      appliedThreshold,
      capped,
      coveredSeconds: cuts.at(-1)?.seconds ?? 0,
      durationSeconds,
    };
    if (capped) {
      logInfo("tasks", "shotCuts.capped", {
        projectId,
        detected: String(detected.length),
        kept: String(cuts.length),
        cap: String(MAX_CUTS),
        appliedThreshold: String(appliedThreshold),
        coveredSeconds: String(coverage.coveredSeconds),
        durationSeconds: String(durationSeconds),
      });
    }
    const base = { cuts, durationSeconds, sheetColumns: SHOT_SHEET_COLUMNS, sheetRows, sheetTileHeight: SHOT_SHEET_TILE_HEIGHT, coverage };
    if (!cuts.length) return { ...base, sheetUrl: null };

    // ② 联系表：按**这份清单的整数帧号**点名选帧，故第 i 格恒是 cuts[i]——由构造保证。
    signal?.throwIfAborted();
    const sheetFilter = buildSheetFilter(kept.map((cut) => cut.frame), SHOT_SHEET_COLUMNS, sheetRows, SHOT_SHEET_TILE_HEIGHT);
    const sheetArgs = (input: string, output: string) => [
      "-y", "-hide_banner", "-nostats",
      "-i", input,
      "-map", "0:V:0",
      "-vf", sheetFilter,
      "-fps_mode", "passthrough",
      "-frames:v", "1", "-q:v", "4", "-an",
      output,
    ];
    // 落项目缓存区而非素材库：这是可再生的中间产物，写进素材库会把用户的库刷屏。
    const sheet = await projectCacheFile({
      projectId,
      bucket: "shot-cuts",
      sourceUrl: videoUrl,
      recipe: sheetArgs("", ""),
      produce: async () => {
        const outPath = path.join(os.tmpdir(), `nomi-shotsheet-${crypto.randomUUID()}.jpg`);
        try {
          const run = await runFfmpegCapture(ffmpegPath, sheetArgs(filePath, outPath), signal);
          // 缩略图挂了不该拖垮整件事：切点数据仍然有用（用户照样能按时间点选）。
          if (run.code !== 0 || !fs.existsSync(outPath) || fs.statSync(outPath).size === 0) return null;
          // 子进程恰好写完、信号才到：不写缓存、不交出去。
          signal?.throwIfAborted();
          return fs.readFileSync(outPath);
        } finally {
          try { fs.unlinkSync(outPath); } catch { /* non-fatal */ }
        }
      },
    });
    return { ...base, sheetUrl: sheet?.url ?? null };
  } finally {
    cleanup();
  }
}
