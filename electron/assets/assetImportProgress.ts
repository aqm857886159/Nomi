import childProcess from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { pipeline } from "node:stream/promises";

import { assetSourceStat, withAssetSource } from "./assetBytes";
import { matchNomiErrorCode, tagNomiError } from "../shared/nomiErrorCodes";
import { broadcastAssetImportProgress } from "./assetEvents";
import { ignoreExpectedError } from "../shared/expectedError";
import type { AssetLocalizationEvent, AssetRequestProgress } from "../shared/assets/assetLocalizationEvent";

const apfsDeviceCache = new Map<bigint, boolean>();
let cloneSequence = 0;

function runExecFile(file: string, args: readonly string[], signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    childProcess.execFile(file, args, signal ? { signal } : {}, (error) => {
      if (error) reject(error);
      else resolve();
    });
  });
}

export type NativeImportProgress = {
  requestId: string;
  send: (event: AssetRequestProgress) => void;
};

type ImportMetadata = Pick<AssetRequestProgress, "width" | "height" | "durationSeconds">;

/** 拷贝流每几十 KB 就回调一次；广播按这个间隔节流（末帧无条件发，保证一定收到 100%）。 */
const PROGRESS_BROADCAST_INTERVAL_MS = 80;

export type AssetCopyProgress = ((copiedBytes: number, totalBytes: number) => void) & {
  /** 私有快照已完整写入且原件身份仍一致。发布或释放临时名之前，先让预览读完。 */
  snapshotReady?: (snapshot: string, signal?: AbortSignal) => Promise<void>;
};

const CLONE_UNSUPPORTED_CODES = new Set(["EXDEV", "ENOSYS", "ENOTSUP", "EOPNOTSUPP", "ENOTTY", "EINVAL", "EPERM"]);

async function isApfsVolume(dir: string, dev: bigint, signal?: AbortSignal): Promise<boolean> {
  const cached = apfsDeviceCache.get(dev);
  if (cached !== undefined) return cached;
  try {
    await runExecFile("/bin/df", ["-T", "apfs", path.resolve(dir)], signal);
    apfsDeviceCache.set(dev, true);
    return true;
  } catch {
    signal?.throwIfAborted();
    apfsDeviceCache.set(dev, false);
    return false;
  }
}

async function clearDarwinImmutableFlags(filePath: string, signal?: AbortSignal): Promise<void> {
  await runExecFile("/usr/bin/chflags", ["-h", "--", "nouchg,noschg,nouappnd,nosappnd", filePath], signal);
}

/**
 * 原件能不能直接复用进项目（不新占空间）：mac 上同一卷的 APFS 克隆。别的系统没有事先能问的办法，按要整份抄算。
 * 导入时的克隆和导入前的空间估算问的是同一个它。
 */
export async function canReuseOriginal(sourceDev: bigint, targetDir: string, signal?: AbortSignal): Promise<boolean> {
  if (process.platform !== "darwin") return false;
  const dirStat = await fs.promises.stat(targetDir, { bigint: true });
  return sourceDev === dirStat.dev && await isApfsVolume(targetDir, dirStat.dev, signal);
}

/**
 * macOS 上 Node/Electron 自带的 libuv 对 COPYFILE_FICLONE_FORCE 直接报 ENOSYS，
 * 对 COPYFILE_FICLONE 也会退回整份字节复制（200 MB 实测多占 200 MB 磁盘）。
 * 同卷 APFS 改走系统自带 /bin/cp -cP（底层调 clonefile(2)，不引入原生模块）：
 * 先克隆到同目录临时名，去掉访达锁定和「只许追加」标志再 chmod 和原子 link 到目标，
 * 保住原件锁不动、EEXIST、可取消、无半份/临时残留、跨盘/非 APFS 退回带进度的流式复制。
 */
async function cloneAssetOnDarwin(
  sourcePath: string, target: string, sourceStat: fs.BigIntStats, signal?: AbortSignal, expected?: fs.BigIntStats,
): Promise<boolean> {
  const targetDir = path.dirname(target);
  if (!(await canReuseOriginal(sourceStat.dev, targetDir, signal))) return false;
  try {
    await fs.promises.lstat(target);
    throw Object.assign(new Error(`EEXIST: file already exists, copyfile '${target}'`), { code: "EEXIST" });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  const tempTarget = path.join(targetDir, `.nomi-clone-${process.pid}-${++cloneSequence}-${path.basename(target)}`);
  try {
    await runExecFile("/bin/cp", ["-cP", "--", sourcePath, tempTarget], signal);
    signal?.throwIfAborted();
    await clearDarwinImmutableFlags(tempTarget, signal);
    signal?.throwIfAborted();
    if (expected) await assetSourceStat(sourcePath, signal, sourceStat);
    // 克隆那一刻原件被换成了软链：-P 拷到的是链子本身，改权限会改到它指着的那个文件。
    if (!(await fs.promises.lstat(tempTarget)).isFile()) throw new Error(tagNomiError("asset-invalid", "source file is unavailable"));
    await fs.promises.chmod(tempTarget, 0o600);
    signal?.throwIfAborted();
    await fs.promises.link(tempTarget, target);
    return true;
  } catch (error) {
    signal?.throwIfAborted();
    if (error instanceof Error && matchNomiErrorCode(error.message) === "asset-invalid") throw error;
    const code = (error as NodeJS.ErrnoException).code;
    if (typeof code === "string" && !CLONE_UNSUPPORTED_CODES.has(code)) throw error;
    return false;
  } finally {
    await fs.promises.unlink(tempTarget).catch(async (unlinkError: NodeJS.ErrnoException) => {
      if (unlinkError.code === "ENOENT") return;
      await clearDarwinImmutableFlags(tempTarget).catch((error) => ignoreExpectedError("darwin-clone-temp-unlock", error));
      await fs.promises.unlink(tempTarget).catch((error) => ignoreExpectedError("darwin-clone-temp-unlink", error));
    });
  }
}

async function cloneAsset(
  sourcePath: string, target: string, fd: number, sourceStat: fs.BigIntStats, signal?: AbortSignal, expected?: fs.BigIntStats,
): Promise<boolean> {
  if (process.platform === "darwin") {
    return cloneAssetOnDarwin(sourcePath, target, sourceStat, signal, expected);
  }
  const { COPYFILE_EXCL, COPYFILE_FICLONE_FORCE } = fs.constants;
  // 本机选中的 POSIX 原件不再按用户路径打开，避免它在进度回调期间变成管道。
  const source = expected && process.platform !== "win32" ? `/dev/fd/${fd}` : sourcePath;
  try {
    await fs.promises.copyFile(source, target, COPYFILE_EXCL | COPYFILE_FICLONE_FORCE);
    return true;
  } catch (error) {
    signal?.throwIfAborted();
    const code = (error as NodeJS.ErrnoException).code;
    // 系统可能未提供 /dev/fd。只有已核验的原件仍在原址，才允许从手上的句柄继续。
    if (code === "ENOENT" && expected) {
      await assetSourceStat(sourcePath, signal, expected);
      return false;
    }
    // 外置盘和云盘可能只拒绝克隆。流仍然独占创建，已有目标、缺件、无空间按原错失败。
    if (!code || !CLONE_UNSUPPORTED_CODES.has(code)) throw error;
    return false;
  }
}

/** 目标是调用方私有暂存目录中的新文件。失败也只由目录的主人收尾。 */
export async function copyFileWithProgress(
  sourcePath: string, destinationPath: string, onProgress?: AssetCopyProgress, signal?: AbortSignal,
  checkSize?: (bytes: number) => void, expected?: fs.BigIntStats, beforeFullCopy?: (bytes: number) => void | Promise<void>,
): Promise<void> {
  // For streamed attachments, a changed source has to pass both size and disk admission
  // before the identity check reports it stale. The ordinary per-chunk check stays size-only.
  const checkChangedSize = checkSize && beforeFullCopy ? async (size: number) => {
    checkSize(size);
    await beforeFullCopy(size);
  } : checkSize;
  const completed = await withAssetSource(sourcePath, signal, expected, async (file, stat) => {
    const total = Number(stat.size);
    if (!expected && !onProgress && !signal && !checkSize && !beforeFullCopy) {
      if (await cloneAsset(sourcePath, destinationPath, file.fd, stat, signal, expected)) return total;
      const { COPYFILE_EXCL, COPYFILE_FICLONE } = fs.constants;
      await fs.promises.copyFile(sourcePath, destinationPath, COPYFILE_EXCL | COPYFILE_FICLONE);
      return total;
    }
    checkSize?.(total);
    signal?.throwIfAborted();
    if (total > 0) onProgress?.(0, total);
    signal?.throwIfAborted();

    // 助手附件必须在交给写端之前逐块验收，整文件复制没有这一道回调。
    if (!checkSize && await cloneAsset(sourcePath, destinationPath, file.fd, stat, signal, expected)) return total;

    signal?.throwIfAborted();
    await beforeFullCopy?.(total);
    signal?.throwIfAborted();
    const target = fs.createWriteStream(destinationPath, { flags: "wx", mode: 0o600 });
    if (onProgress) target.on("drain", () => {
      const written = target.bytesWritten;
      if (!signal?.aborted && written > 0 && written < total) onProgress(written, total);
    });
    const source = file.createReadStream({ start: 0 });
    if (checkSize) {
      const check = checkSize;
      await pipeline(source, async function* (chunks: AsyncIterable<Buffer>) {
        let received = 0;
        for await (const chunk of chunks) {
          received += chunk.length;
          check(received);
          yield chunk;
        }
      }, target, { signal });
    } else {
      await pipeline(source, target, { signal });
    }
    return target.bytesWritten;
  }, checkChangedSize);
  signal?.throwIfAborted();
  // 读到最后一块时写端还可能失败，完成只在复制成功、原件仍匹配后报一次。
  onProgress?.(completed, completed);
  if (onProgress?.snapshotReady) {
    signal?.throwIfAborted();
    await onProgress.snapshotReady(destinationPath, signal);
    signal?.throwIfAborted();
  }
}

/**
 * 一次导入的进度上报器。节点广播与单次请求回传共用阶段和节流。
 *
 * 为什么先广播一次 0：**在派生预览之前**就要让卡片有话说（4K 源 ffprobe + 缩放要好几秒，
 * 挡在前面就是一张五秒钟的空卡）。拷贝时按字节上报，收尾时从私有快照补一条带 URL 的预览。
 */
export function createAssetImportProgressReporter(input: {
  projectId: string
  nodeId: string
  totalBytes: number
  previewUrl?: string
  requestProgress?: NativeImportProgress
}) {
  const request = input.nodeId ? undefined : input.requestProgress;
  let sentPoster = false;
  let lastSentAt = 0;
  // 显示给用户的永远是**他选的那个文件**的大小。视频先归一化再拷贝时，拷的是转码产物
  // （325.7 MB 的源会变成 68.1 MB 的中间件），让那个数字跳到标签上等于换了个文件在讲。
  const sourceBytes = input.totalBytes;
  let lastRatio = 0;
  // 阶段词表的唯一 owner 是事件契约（`AssetLocalizationEvent["phase"]`）——
  // 在这里抄一份同样的联合，就是等着两边哪天不一样。
  type Phase = NonNullable<AssetLocalizationEvent["phase"]>;
  let phase: Phase = request ? "preparing" : "copying";
  const send = (ratio: number, previewUrl?: string, eventPhase: Phase = phase, facts?: ImportMetadata) => {
    lastSentAt = Date.now();
    lastRatio = ratio;
    if (request) {
      const { width, height, durationSeconds } = facts ?? {};
      request.send({
        projectId: input.projectId, nodeId: "", requestId: request.requestId, totalBytes: sourceBytes, phase: eventPhase,
        ...(eventPhase === "copying" || eventPhase === "converting" ? { ratio } : {}),
        ...(width && height && width > 0 && height > 0 && Number.isFinite(width) && Number.isFinite(height) ? { width, height } : {}),
        ...(durationSeconds && durationSeconds > 0 && Number.isFinite(durationSeconds) ? { durationSeconds } : {}),
        ...(previewUrl ? { previewUrl } : {}),
      });
      return;
    }
    void broadcastAssetImportProgress({
      projectId: input.projectId,
      nodeId: input.nodeId,
      copiedBytes: Math.round(ratio * sourceBytes),
      totalBytes: sourceBytes,
      phase: eventPhase,
      ...(previewUrl ? { previewUrl } : {}),
    });
  };
  return {
    // preparing 唯一标识一轮的开始。迟到的预览与转换进度都不能重新开场。
    announce: () => send(0, request ? undefined : input.previewUrl, "preparing"),
    report: (copiedBytes: number, totalBytes: number) => {
      const entering = request && phase !== "copying";
      phase = "copying";
      const ratio = totalBytes > 0 ? Math.min(1, copiedBytes / totalBytes) : 0;
      const now = Date.now();
      if (!entering && ratio < 1 && now - lastSentAt < PROGRESS_BROADCAST_INTERVAL_MS) return;
      send(ratio);
    },
    convert: (ratio: number) => {
      const clamped = Math.max(0, Math.min(1, Number.isFinite(ratio) ? ratio : 0));
      if (phase === "converting" && clamped < lastRatio) return;
      phase = "converting";
      send(clamped);
    },
    // 收尾段（W-08）：比例满了但事情没完，那 ~5 秒此前对用户是「100% 还在转」。
    // 它没有可测的分母（哈希要重读一遍整个文件、落库和预览认领时长各不相同），
    // 所以给的是**阶段**不是百分比——诚实说「在收尾」，而不是编一个走到 99% 就停的假进度条。
    finalize: () => { phase = "finalizing"; send(1); },
    // 首帧还在生成时先显示已测得的尺寸和时长。
    setMetadata: (facts: ImportMetadata) => {
      if (request) send(lastRatio, undefined, phase, facts);
    },
    setPreviewUrl: (url: string) => {
      if (!url) return;
      if (request) {
        if (sentPoster || !/^data:image\/(?:jpeg|png);base64,[A-Za-z0-9+/]+=*$/.test(url)) return;
        sentPoster = true;
      }
      send(lastRatio, url);
    },
  };
}
