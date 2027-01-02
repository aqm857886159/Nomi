// 视频抽帧（首/尾帧/指定秒）→ 项目素材 nomi-local:// URL。
//
// 通用基建：只认「视频 + 取哪一帧 → 图片 URL」，不知道 Seedance / storyboard / 任何 vendor。
// 用途：① 视频接力（前一镜尾帧当后一镜首帧）；② 喂任何需要首尾帧图的模型。
// ffmpeg/ffprobe 复用 export 那套（resolveFfmpegPath + ensureExecutable + probeMediaMetadata），
// 执行位陷阱（memory ffprobe-exec-bit-packaging-trap）由 ensureExecutable 兜。
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { spawn } from "node:child_process";
import { resolveFfmpegPath } from "../export/ffmpegRunner";
import { ensureExecutable } from "../export/ensureExecutable";
import { probeMediaMetadata } from "../export/mediaProbe";
import { absolutePathFromLocalAssetUrl } from "../assets/localAssetFile";
import { sessionSourceVersionFingerprint } from "../assets/assetReferenceIdentity";
import { savedLinkUrl } from "../assets/projectAssetSavedLinks";
import { hardenedFetch } from "../hardenedFetch";
import { writeGeneratedAsset } from "../runtime";
import { captureAssetWriteContext } from "../assets/assetWriteContext";
import type { ProjectBinding } from "../shared/projectBinding";
import { projectCacheFile } from "../assets/projectCacheFile";

type VideoFrameWhich = "first" | "last" | number;

type ExtractVideoFramePayload = {
  videoUrl: string;
  which: VideoFrameWhich;
  projectId: string;
  /** 交互动作签发的原项目完整绑定（renderer 抽帧/切镜落画布带上）；主进程据此拒绝发布到被替换的项目。 */
  projectBinding?: ProjectBinding;
  /** 跳过缓存强制重抽（参考 fingerprintCache 的 forceRerun 语义）。 */
  forceRerun?: boolean;
};

type ExtractVideoFrameResult = { url: string; assetId?: string };

type ExtractVideoFrameOptions = {
  /** 可信主进程交互断言（IPC 按 sender 会话签发）；后台调用方不传，只固定磁盘身份。 */
  assertCurrent?: () => void;
  /** 停止信号：abort 后下载 / 探测 / ffmpeg 子进程一起停，抽出来的帧也不发布。不传 = 跑完为止。 */
  signal?: AbortSignal;
};

class VideoFrameError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "VideoFrameError";
  }
}

/** (projectId, videoUrl, which) → { sourceVersion, result }。命中前核对源文件版本且确认帧图文件仍在盘上。 */
const frameCache = new Map<string, { sourceVersion: string; result: ExtractVideoFrameResult }>();
const cacheKey = (p: ExtractVideoFramePayload) => `${p.projectId}::${p.videoUrl}::${String(p.which)}`;

/**
 * 把源视频 URL 解析成磁盘可读的绝对路径；https 下载到 temp（返回 cleanup 删临时文件）。
 * 导出给 detectShotCuts 共用——同一套 nomi-local 反解 / 有上限的下载 / 绝对路径判定只此一份（P1）。
 */
export async function resolveVideoLocalPath(
  sourceUrl: string,
  projectId: string,
  signal?: AbortSignal,
): Promise<{ filePath: string; cleanup: () => void }> {
  const noop = () => {};
  const videoUrl = await savedLinkUrl(projectId, sourceUrl, "video");
  if (videoUrl.startsWith("nomi-local://")) {
    const abs = absolutePathFromLocalAssetUrl(videoUrl, projectId);
    if (!abs) throw new VideoFrameError("源视频不在当前项目素材里（nomi-local 反解失败）");
    return { filePath: abs, cleanup: noop };
  }
  if (/^https?:\/\//i.test(videoUrl)) {
    // DoS 加固：走 hardenedFetch（跨域跳转剥凭据头 + 大小/超时上限；不按地址拦），
    // 与 importRemoteAsset / readAudioBytes 同源。不限 content-type——relay 常以
    // application/octet-stream 发视频，真伪交给随后的 ffmpeg 解码兜底。
    let result;
    try {
      result = await hardenedFetch(videoUrl, { maxBytes: 300 * 1024 * 1024, timeoutMs: 60_000, ...(signal ? { signal } : {}) });
    } catch (error) {
      throw new VideoFrameError(`源视频下载失败：${error instanceof Error ? error.message : String(error)}`);
    }
    const tmp = path.join(os.tmpdir(), `nomi-relay-src-${crypto.randomUUID()}.mp4`);
    fs.writeFileSync(tmp, result.bytes);
    return { filePath: tmp, cleanup: () => { try { fs.unlinkSync(tmp); } catch { /* non-fatal */ } } };
  }
  if (path.isAbsolute(videoUrl) && fs.existsSync(videoUrl)) {
    return { filePath: videoUrl, cleanup: noop };
  }
  throw new VideoFrameError(`无法识别的视频地址：${videoUrl.slice(0, 80)}`);
}

/** ffmpeg 的 `-q:v`：jpg 看不出压过。 */
const FRAME_QUALITY = "3";

/** 末尾留出的余量：避开 EOF 黑帧 / 解码边界（尾帧与「截帧 → 当前帧」播到最后一刻共用）。 */
const END_MARGIN_SECONDS = 0.1;

/**
 * 夹到「最后一帧还在的位置」：超出时长（播放头停在片尾、浮点误差）的秒数不能直接喂给 ffmpeg——
 * `-ss` 落在 EOF 之后一帧都出不来，用户看到的是「截帧失败」。时长未知（<= 0 / 非有限）原样放行，交给 ffmpeg 判。
 */
export function clampSeekSeconds(seconds: number, durationSeconds: number): number {
  const wanted = Math.max(0, seconds);
  if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) return wanted;
  return Math.min(wanted, Math.max(0, durationSeconds - END_MARGIN_SECONDS));
}

async function probeDurationSeconds(filePath: string, signal?: AbortSignal): Promise<number> {
  const meta = await probeMediaMetadata(filePath, signal ? { signal } : {});
  return typeof meta.durationSeconds === "number" ? meta.durationSeconds : 0;
}

/** 算出抽哪一秒。last 需先 probe 时长，取末尾 0.1s 处；指定秒数超出时长时夹到同一个位置。 */
async function resolveSeekSeconds(filePath: string, which: VideoFrameWhich, signal?: AbortSignal): Promise<number> {
  if (which === "first") return 0;
  if (typeof which === "number") return clampSeekSeconds(which, await probeDurationSeconds(filePath, signal).catch(() => 0));
  // which === 'last'
  const duration = await probeDurationSeconds(filePath, signal);
  if (!Number.isFinite(duration) || duration <= 0) {
    throw new VideoFrameError("无法读取源视频时长，取不到尾帧");
  }
  return clampSeekSeconds(duration, duration);
}

/** `signal` 交给 spawn：abort 即杀子进程，`error`（AbortError）先到、Promise 只认这一次落定。 */
function runFfmpeg(ffmpegPath: string, args: string[], signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    ensureExecutable(ffmpegPath);
    const child = spawn(ffmpegPath, args, { windowsHide: true, ...(signal ? { signal } : {}) });
    let stderr = "";
    child.stderr?.on("data", (chunk) => { stderr += String(chunk); });
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0) resolve();
      else reject(new VideoFrameError(`ffmpeg 抽帧失败（code ${code}）：${stderr.trim().slice(-300) || "(无 stderr)"}`));
    });
  });
}

/** 从视频里切出一帧的字节。失败一律抛 VideoFrameError —— **绝不返回视频/封面冒充**。 */
async function cutFrame(
  { videoUrl, which, projectId }: ExtractVideoFramePayload,
  extension: "png" | "jpg",
  signal?: AbortSignal,
): Promise<Buffer> {
  const ffmpegPath = resolveFfmpegPath();
  if (!ffmpegPath) throw new VideoFrameError("找不到 ffmpeg 可执行文件");
  const { filePath, cleanup } = await resolveVideoLocalPath(videoUrl, projectId, signal);
  const outPath = path.join(os.tmpdir(), `nomi-frame-${crypto.randomUUID()}.${extension}`);
  try {
    const ss = await resolveSeekSeconds(filePath, which, signal);
    // 输入端粗 seek（快速跳过）+ 输出端精 seek（解码精确到目标帧）—— 又快又准，
    // 避开 -sseof 在部分封装上的不稳（handoff §5 坑）。
    const inputSeek = Math.max(0, ss - 2);
    signal?.throwIfAborted();
    await runFfmpeg(ffmpegPath, [
      "-y",
      "-ss", String(inputSeek),
      "-i", filePath,
      "-ss", String(ss - inputSeek),
      "-frames:v", "1",
      "-q:v", FRAME_QUALITY,
      "-update", "1",
      outPath,
    ], signal);
    if (!fs.existsSync(outPath) || fs.statSync(outPath).size === 0) {
      throw new VideoFrameError("ffmpeg 未产出有效帧图");
    }
    // 子进程恰好写完、信号才到：这一帧也不发布、不进缓存。
    signal?.throwIfAborted();
    return fs.readFileSync(outPath);
  } finally {
    cleanup();
    try { if (fs.existsSync(outPath)) fs.unlinkSync(outPath); } catch { /* non-fatal */ }
  }
}

function assertFramePayload({ videoUrl, projectId }: ExtractVideoFramePayload): void {
  if (!videoUrl || typeof videoUrl !== "string") throw new VideoFrameError("缺少源视频地址");
  if (!projectId || typeof projectId !== "string") throw new VideoFrameError("缺少 projectId");
}

/** 用户自己要的一帧（截帧、镜头接力）：落成项目素材，进素材库。 */
export async function extractVideoFrameToAsset(
  payload: ExtractVideoFramePayload,
  options: ExtractVideoFrameOptions = {},
): Promise<ExtractVideoFrameResult> {
  assertFramePayload(payload);
  const { which, projectId } = payload;
  const { signal } = options;
  signal?.throwIfAborted();
  // 动作起点固定项目身份（根目录 + 完整绑定 + 交互断言），ffmpeg 之后的发布只认这一份，不再按 projectId 现查目录。
  const context = await captureAssetWriteContext(projectId, payload.projectBinding, options.assertCurrent);

  const key = cacheKey(payload);
  const resolvedSourceUrl = await savedLinkUrl(projectId, payload.videoUrl, "video");
  const sourceVersion = await sessionSourceVersionFingerprint(resolvedSourceUrl, {
    resolveLocal: (url) => (url.startsWith("nomi-local://") ? absolutePathFromLocalAssetUrl(url, projectId) : null),
  });
  if (!payload.forceRerun) {
    const cached = frameCache.get(key);
    if (cached) {
      const cachedPath = cached.sourceVersion === sourceVersion
        ? absolutePathFromLocalAssetUrl(cached.result.url, projectId)
        : null;
      if (cachedPath && await fs.promises.access(cachedPath).then(() => true, () => false)) {
        return { ...cached.result };
      }
      frameCache.delete(key);
    }
  }

  const bytes = await cutFrame(payload, "png", signal);
  const label = which === "first" ? "first" : which === "last" ? "last" : `at-${which}s`;
  const record = await writeGeneratedAsset(projectId, bytes, `frame-${label}-${crypto.randomUUID().slice(0, 8)}.png`, "image/png", {
    kind: "generated",
    source: "video-frame",
  }, "image", context) as { id?: string; data?: { url?: string } };
  const url = record?.data?.url;
  if (!url) throw new VideoFrameError("抽出的帧图写盘失败");
  const result = { url, ...(record.id ? { assetId: record.id } : {}) };
  frameCache.set(key, { sourceVersion, result });
  return { ...result };
}

/**
 * 拆解一条片子时切的一帧：给读图模型看、给拆解表左边那一格对照，不是用户的素材。
 * 落项目缓存区，**不进素材库**——一条 60 镜的片子要切近两百张，进了库会把他自己的产品图挤得找不到。
 * 每一帧各有各的名字、互不清掉；重开项目再拆直接用盘上那张。
 */
export async function extractFilmFrame(
  payload: Pick<ExtractVideoFramePayload, "videoUrl" | "projectId"> & { seconds: number },
  { signal }: { signal?: AbortSignal } = {},
): Promise<ExtractVideoFrameResult> {
  const request: ExtractVideoFramePayload = { videoUrl: payload.videoUrl, projectId: payload.projectId, which: payload.seconds };
  assertFramePayload(request);
  signal?.throwIfAborted();
  const file = await projectCacheFile({
    projectId: payload.projectId,
    bucket: "film-frames",
    sourceUrl: payload.videoUrl,
    recipe: ["frame", String(payload.seconds), FRAME_QUALITY],
    produce: () => cutFrame(request, "jpg", signal),
  });
  if (!file) throw new VideoFrameError("抽出的帧图写盘失败");
  return { url: file.url };
}

// ---------- 胶片缩略图条（时间轴 clip 全员真帧的基建） ----------

type ExtractFilmstripPayload = { videoUrl: string; projectId: string };

type ExtractFilmstripResult = {
  url: string;
  /** 横向平铺帧数（固定 16）。渲染层据此把条图映射回源时长。 */
  tiles: number;
  tileHeight: number;
};

export const FILMSTRIP_TILES = 16;
export const FILMSTRIP_TILE_HEIGHT = 54;

/** 纯函数：拼 ffmpeg 参数（fps 轻微过采样保证凑满 tiles 帧，tile 只吃前 tiles 帧）。 */
export function buildFilmstripArgs(params: {
  inputPath: string;
  outPath: string;
  durationSeconds: number;
  tiles?: number;
  tileHeight?: number;
}): string[] {
  const tiles = Math.max(2, Math.floor(params.tiles ?? FILMSTRIP_TILES));
  const tileHeight = Math.max(16, Math.floor(params.tileHeight ?? FILMSTRIP_TILE_HEIGHT));
  const duration = Math.max(0.2, params.durationSeconds);
  const fps = (tiles / duration) * 1.02;
  return [
    "-y",
    "-i", params.inputPath,
    "-an", "-sn",
    "-vf", `fps=${fps.toFixed(6)},scale=-2:${tileHeight},tile=${tiles}x1`,
    "-frames:v", "1",
    "-q:v", "5",
    params.outPath,
  ];
}

/**
 * 抽 16 帧横向拼条（jpg）落项目缓存区，**不进素材库**（曾写成素材 → 长条把真素材挤成细线）。
 * 同一素材只抽一次（跨重开）。失败抛 VideoFrameError，渲染层回退占位色块——绝不拿别的图冒充。
 */
export async function extractVideoFilmstripToAsset(payload: ExtractFilmstripPayload): Promise<ExtractFilmstripResult> {
  const { videoUrl, projectId } = payload;
  if (!videoUrl || typeof videoUrl !== "string") throw new VideoFrameError("缺少源视频地址");
  if (!projectId || typeof projectId !== "string") throw new VideoFrameError("缺少 projectId");

  const file = await projectCacheFile({
    projectId,
    bucket: "filmstrip",
    sourceUrl: videoUrl,
    recipe: buildFilmstripArgs({ inputPath: "", outPath: "", durationSeconds: 1 }),
    produce: async () => {
      const ffmpegPath = resolveFfmpegPath();
      if (!ffmpegPath) throw new VideoFrameError("找不到 ffmpeg 可执行文件");
      const { filePath, cleanup } = await resolveVideoLocalPath(videoUrl, projectId);
      const outPath = path.join(os.tmpdir(), `nomi-filmstrip-${crypto.randomUUID()}.jpg`);
      try {
        const meta = await probeMediaMetadata(filePath);
        const duration = typeof meta.durationSeconds === "number" ? meta.durationSeconds : 0;
        if (!Number.isFinite(duration) || duration <= 0) throw new VideoFrameError("无法读取源视频时长，抽不了胶片条");
        await runFfmpeg(ffmpegPath, buildFilmstripArgs({ inputPath: filePath, outPath, durationSeconds: duration }));
        if (!fs.existsSync(outPath) || fs.statSync(outPath).size === 0) throw new VideoFrameError("ffmpeg 未产出胶片条");
        return fs.readFileSync(outPath);
      } finally {
        cleanup();
        try { if (fs.existsSync(outPath)) fs.unlinkSync(outPath); } catch { /* non-fatal */ }
      }
    },
  });
  if (!file) throw new VideoFrameError("胶片条写盘失败");
  return { url: file.url, tiles: FILMSTRIP_TILES, tileHeight: FILMSTRIP_TILE_HEIGHT };
}
