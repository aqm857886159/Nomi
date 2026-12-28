// 本地文件 → 项目素材的导入（从 runtime.ts 抽出：它是素材 IO，不是任务执行，放这更内聚，
// 也给 runtime 这个已知巨壳腾出空间）。writeAsset 仍在 runtime（单向依赖，无循环）。
import fs from "node:fs";
import path from "node:path";

import { sameFileIdentity } from "../fileIdentity";
import { copyAssetFile, writeAsset } from "../runtime";
import { assetSourceStat, readAssetSource, withAssetSource } from "./assetBytes";
import { assetBucketFromMeta, canonicalAssetFileName, extensionFromMime } from "./assetPaths";
import { resolveContentType } from "./mediaTypes";
import { assertAdmitted, captureAgentAdmission, MediaImportRejectedError } from "./assetImportAdmission";
import type { MediaImportSurfaceId } from "../shared/contracts/mediaImportPolicy";
import { parseLocalAssetUrl } from "../protocol/localProtocol";
import {
  playableMp4FileName,
  transcodeFileToPlayableMp4IfNeeded,
} from "./videoImportNormalize";
import { isJsonRecord, type JsonRecord } from "../jsonUtils";
import { contentHashForFile, storedAssetRecord } from "./uploadContentStore";
import { logWarn } from "../logging/logger";
import { isPhonePhoto, phonePhotoToJpeg } from "./phonePhoto";
import { projectDirById } from "../projects/repository";
import { createUploadStagingDir, removeScratchAfterUse, writePhotoScratch } from "./scratchCleanup";
import { contentTypeFromStoredFile } from "./storedAssetFile";
import { readAssetSidecarMeta } from "./assetSidecar";
import type { AssetSourceFact } from "./assetSourceEvidence";
import { attachStoredAssetPreview, boundedPngSize, createStoredAssetPreview, type AssetPreviewOptions, type StoredAssetPreview } from "./assetPreview";
import { createAssetImportProgressReporter, type AssetCopyProgress, type NativeImportProgress } from "./assetImportProgress";
import type { CanvasPreviewFields } from "../shared/canvas/canvasMediaPreview";
import type { ProjectBinding } from "../shared/projectBinding";
import { captureAssetWriteContext, type AssetWriteContext } from "./assetWriteContext";
import { checkedUserAssetKind, type CheckedUserAssetKind, type NotGeneratedKind } from "./generatedAssetStaging";

/** 本机导入（画布 / 素材库 / 分镜上传 / 助手附件 / 访达复制粘贴 / 外部助手导入）交的来源事实。 */
const USER_SOURCE: AssetSourceFact = { source: "user" };

function bytesFromPayload(value: unknown): Buffer {
  if (value instanceof ArrayBuffer) return Buffer.from(value);
  if (ArrayBuffer.isView(value)) return Buffer.from(value.buffer, value.byteOffset, value.byteLength);
  if (Array.isArray(value)) return Buffer.from(value);
  throw new Error("bytes must be an ArrayBuffer");
}

type ImportLocalFileOptions = {
  allowSourcePath?: boolean;
  assertCurrent?: () => void;
  signal?: AbortSignal;
  requestProgress?: NativeImportProgress;
};

/**
 * 用户的文件进项目（上传 / 导入 / 粘贴拖入 / MCP import_asset）。**不收生成产物**：生成产物要说清「该是哪一类」、
 * 走 generatedAssetStaging 的校验门（projectAssetStore.writeGeneratedAsset），这扇门既不问也不该问。
 * kind 写出 "generated"、或随手一个 string 编译不过；渲染层经 IPC 来的载荷不过类型系统，importLocalFile 入口
 * 用 checkedUserAssetKind 在运行时再拒一次。kind 不写即 upload，所以这里 kind 可选：载荷是带索引签名的 JsonRecord
 * 展开时类型挡不住，只剩入口那道运行时拒（见根因合同 residual_risks）。
 */
export type LocalFileImportPayload<K extends string = string> = JsonRecord & { projectId: string; kind?: NotGeneratedKind<K>; expectedKind?: never };

export { MediaImportRejectedError };

/**
 * 导入被停下（发起窗口没了 / 项目会话失效 / 应用退出）：既不是成功也不是失败，不发布资产、不写 missing。
 * 在途请求登记（electron/ipcRequestRegistry.ts）里停下回 null；IPC 层据此以取消收场——
 * 界面导入回「已取消」的失败回执，拷贝文件 / 懒自愈让 invoke 被拒。
 */
export class AssetImportCancelledError extends Error {
  constructor() {
    super("asset import cancelled");
    this.name = "AssetImportCancelledError";
  }
}

function surfaceFromPayload(raw: JsonRecord): MediaImportSurfaceId {
  const value = String(raw.surface || "").trim();
  // 存储也承载产物文档；素材库展示集合不是存储全集。
  // 显式入口仍执行该入口约束，无入口的通用存储只验证格式和磁盘。
  return value === "agent-composer" || value === "director-3d" || value === "panorama"
    ? value
    : value === "asset-library" || value === "generation-canvas" ? value : "project-storage";
}

type NativeImportFeedback = {
  onCopyProgress?: AssetCopyProgress;
  onConversionProgress?: (ratio: number) => void;
  preparedPreview?: Promise<StoredAssetPreview | undefined>;
  emptyPng?: Promise<boolean>;
  releasePreview?: () => Promise<void>;
};

/**
 * 准入后与拷贝并行派生一帧。已有节点继续按节点广播，具名无节点请求只回发起方。
 * 匿名调用（例如 MCP）不启动这条反馈。
 */
function prepareNativeImportFeedback(
  raw: JsonRecord,
  sourcePath: string,
  projectId: string,
  contentType: string,
  projectRoot: string,
  sourceStat: fs.BigIntStats,
  parentSignal?: AbortSignal,
  requestProgress?: NativeImportProgress,
): NativeImportFeedback {
  const nodeId = String(raw.ownerNodeId || "").trim();
  if (!nodeId && !requestProgress) return {};
  const stopPreview = new AbortController();
  const signal = parentSignal ? AbortSignal.any([parentSignal, stopPreview.signal]) : stopPreview.signal;
  const reporter = createAssetImportProgressReporter({ projectId, nodeId, totalBytes: Number(sourceStat.size), requestProgress });
  // 先说话再干活：卡片立刻有「导入中 · 0% · 1.38 GB」，不等 ffprobe。
  reporter.announce();
  // Stage alongside the project's other imports. Its existing owner/sweeper also recovers an interrupted process.
  let stagingDirectory: string | undefined;
  let emptyPng = false;
  const preparedPreview = (async () => {
    stagingDirectory = await createUploadStagingDir(projectRoot);
    await assetSourceStat(sourcePath, signal, sourceStat);
    let metadata: Promise<void> | undefined;
    const preview = await createStoredAssetPreview(sourcePath, contentType, {
      previewOwnerPath: path.join(stagingDirectory, "frame"),
      localImport: true,
      onEmptyPng: () => { emptyPng = true; },
      onMetadata: nodeId ? undefined : facts => {
        metadata = assetSourceStat(sourcePath, signal, sourceStat).then(
          () => { if (!signal.aborted) reporter.setMetadata(facts); },
          () => undefined,
        );
      },
      signal,
    });
    await metadata;
    await assetSourceStat(sourcePath, signal, sourceStat);
    if (preview.previewPath && !signal?.aborted) {
      // The renderer can start decoding after adoption. Only the bounded derivative crosses IPC, once.
      try {
        const bytes = await fs.promises.readFile(preview.previewPath, { signal });
        if (!signal?.aborted) reporter.setPreviewUrl(`data:${contentTypeFromStoredFile(preview.previewPath)};base64,${bytes.toString("base64")}`);
      } catch (error) {
        // 回传失败仍交给落盘层认领同一帧。
        if (!signal?.aborted) logWarn("assets", "import-progress-preview-read-failed", { nodeId, projectId }, error);
      }
    }
    return preview;
  })().catch((error: unknown) => {
    if (!signal?.aborted) logWarn("assets", "import-progress-preview-unavailable", { nodeId, projectId }, error);
    return undefined;
  });
  return {
    preparedPreview,
    // 未取得同一原件的预览时，交给实际暂存件的解码确认，不能把未知当成有效。
    emptyPng: nodeId && contentType === "image/png" ? preparedPreview.then(preview => !preview || emptyPng) : undefined,
    releasePreview: async () => {
      stopPreview.abort();
      await preparedPreview;
      if (stagingDirectory) await removeScratchAfterUse(stagingDirectory);
    },
    onConversionProgress: reporter.convert,
    onCopyProgress: (copiedBytes, streamTotalBytes) => {
      reporter.report(copiedBytes, streamTotalBytes);
      if (copiedBytes < streamTotalBytes) return;
      // 最后一个字节落地 = 收尾段开始（哈希重读整份文件、落库、认领预览）。这一段
      // 在 1.3 GB 的真素材上实测约 5 秒，此前它长得和「卡在 100%」一模一样（W-08）。
      reporter.finalize();
    },
  };
}

async function importNativeSourcePath(
  raw: JsonRecord,
  kind: CheckedUserAssetKind,
  sourcePath: string,
  projectId: string,
  fileName: string,
  contentType: string,
  context: AssetWriteContext & { nativeSource: NonNullable<AssetWriteContext["nativeSource"]> },
  requestProgress?: NativeImportProgress,
): Promise<unknown> {
  const { stat, header } = context.nativeSource;
  let effectiveContentType = contentType;
  const sizeBytes = Number(stat.size) || 0;
  if (contentType.toLowerCase().split(";")[0] === "application/octet-stream" && (!path.extname(fileName) || path.extname(fileName).toLowerCase() === ".bin")) {
    effectiveContentType = resolveContentType(fileName, header);
  }
  assertAdmitted(projectId, fileName, effectiveContentType, sizeBytes, surfaceFromPayload(raw), header);
  // 扩展名必须补回来再往下走：调用方传进来的常常是**节点标签**（画布导入用的就是去掉扩展名的
  // 文件名）。而「要不要转码」第一步就看容器扩展名——名字里没有 `.mov`，`videoNeedsPlayabilityTranscode`
  // 只能判 `container:unknown` 一律转码，本机能不能原生播就白探了（实测：同一段 10s HEVC，
  // 粘贴进来 <2s 原样落盘，走文件选择器却要转十几秒）。
  const storedName = canonicalAssetFileName(fileName, effectiveContentType);
  // 本机导入只交来源事实「用户自己的文件」；落盘形状（usageStatus、时间）由素材库定。
  const baseMeta = { kind, originalName: raw.fileName || null, sourceEvidence: USER_SOURCE };
  context.signal?.throwIfAborted();
  context.assertCurrent();
  const previewType = effectiveContentType.toLowerCase().split(";")[0] === "application/octet-stream"
    ? resolveContentType(storedName) : effectiveContentType;
  const feedback = prepareNativeImportFeedback(raw, sourcePath, projectId, previewType, context.root, stat, context.signal, requestProgress);
  try {
    return await copyAssetFile(projectId, sourcePath, storedName, effectiveContentType, baseMeta, null, context, {
      ...feedback,
      ...(effectiveContentType.startsWith("video/") ? { videoImport: { onProgress: feedback.onConversionProgress } } : {}),
    });
  } finally {
    // 缓存命中、失败或撤回时，仍由本次请求收走自己的暂存目录。
    await feedback.releasePreview?.();
  }
}

/** 手机拍的 HEIC 先换成 JPG，再走和别的照片同一条路；打不开就点名挡下这一张。 */
async function importPhonePhoto<K extends string>(
  payload: LocalFileImportPayload<K>, photo: { path: string; stat: fs.BigIntStats } | Buffer,
  context: AssetWriteContext, options: ImportLocalFileOptions,
): Promise<unknown> {
  const name = String(payload.fileName || (Buffer.isBuffer(photo) ? "photo.heic" : path.basename(photo.path)));
  const sizeBytes = Buffer.isBuffer(photo) ? photo.length : Number(photo.stat.size);
  assertAdmitted(payload.projectId, name, "image/heic", sizeBytes, surfaceFromPayload(payload));
  const { signal } = options;
  signal?.throwIfAborted();
  const directory = await createUploadStagingDir(context.root);
  try {
    // 解码线程只看本次私有的普通文件，不再按用户路径重新打开。
    const { file: source } = await writePhotoScratch(directory, "photo.heic", (_, handle) =>
      Buffer.isBuffer(photo) ? handle.writeFile(photo, { signal })
        : withAssetSource(photo.path, signal, photo.stat, file =>
          fs.promises.writeFile(handle, file.createReadStream(), { signal })));
    signal?.throwIfAborted();
    const jpeg = await phonePhotoToJpeg(source, directory, options.signal).catch((error: unknown) => {
      if (options.signal?.aborted) throw error;
      logWarn("assets", "phone-photo-unreadable", { projectId: payload.projectId }, error);
      throw new MediaImportRejectedError({ reason: "unreadable-photo" }, name);
    });
    return await importLocalFile(
      { ...payload, bytes: undefined, sourcePath: jpeg, fileName: canonicalAssetFileName(name, "image/jpeg"), contentType: "image/jpeg" },
      { ...options, allowSourcePath: true },
    );
  } finally {
    await removeScratchAfterUse(directory);
  }
}

export async function importLocalFile<K extends string = string>(payload: LocalFileImportPayload<K>, options: ImportLocalFileOptions = {}): Promise<unknown> {
  const raw = payload as JsonRecord;
  const projectId = String(raw.projectId || "").trim();
  if (!projectId) throw new Error("projectId is required");
  // 渲染层载荷不过类型系统：kind 在这里解析一次，是生成产物就当场拒；往下只用解析出来的值。
  const kind = checkedUserAssetKind(raw.kind, "upload", "local_file_import_refuses_generated_output");
  const context = await captureAssetWriteContext(projectId, raw.projectBinding as ProjectBinding | undefined, options.assertCurrent, options.signal,
    surfaceFromPayload(raw) === "agent-composer" ? captureAgentAdmission(projectId) : undefined);
  const hintedContentType = String(raw.contentType || "application/octet-stream");
  const sourcePath = options.allowSourcePath ? String(raw.sourcePath || "").trim() : "";
  const { signal } = options;
  if (sourcePath) {
    const nativeSource = await readAssetSource(sourcePath, signal);
    if (isPhonePhoto(nativeSource.header)) {
      return importPhonePhoto(payload, { path: sourcePath, stat: nativeSource.stat }, context, options);
    }
    const rawName = String(raw.fileName || path.basename(sourcePath) || `asset-${Date.now()}.bin`);
    const stored = await importNativeSourcePath(raw, kind, sourcePath, projectId, rawName, hintedContentType,
      { ...context, nativeSource }, options.requestProgress);
    return attachStoredAssetPreview(stored, undefined, { signal, localImport: true });
  }
  const bytes = bytesFromPayload(raw.bytes);
  if (isPhonePhoto(bytes)) return importPhonePhoto(payload, bytes, context, options);
  const rawFileName = String(raw.fileName || "").trim();
  const contentType = hintedContentType.toLowerCase().split(";")[0] === "application/octet-stream" && (!path.extname(rawFileName) || path.extname(rawFileName).toLowerCase() === ".bin")
    ? resolveContentType(rawFileName, bytes)
    : hintedContentType;
  const ext = extensionFromMime(contentType, "bin");
  const fileName = rawFileName || `asset-${Date.now()}.${ext}`;
  assertAdmitted(projectId, fileName, contentType, bytes.length, surfaceFromPayload(raw), bytes);
  const nodeId = String(raw.ownerNodeId || "").trim();
  const reporter = contentType.startsWith("video/") && nodeId
    ? createAssetImportProgressReporter({ projectId, nodeId, totalBytes: bytes.length })
    : undefined;
  reporter?.announce();
  context.assertCurrent();
  const image = contentType === "image/png" ? boundedPngSize(bytes) : undefined;
  const size = image === "empty" ? undefined : image;
  const stored = await writeAsset(projectId, bytes, fileName, contentType, {
    kind, originalName: raw.fileName || null, sourceEvidence: USER_SOURCE, ...size,
  }, context, contentType.startsWith("video/") ? { onProgress: reporter?.convert } : undefined, image === "empty");
  reporter?.report(bytes.length, bytes.length);
  reporter?.finalize();
  return attachStoredAssetPreview(stored, size, { signal, localImport: Boolean(size) });
}

/** 兼容旧项目的只读标记。新副本从正式入库时保存的原件关系找回。 */
function readHealedAsset(sourcePath: string): unknown | null {
  try {
    const marker = JSON.parse(fs.readFileSync(sourcePath + ".playable", "utf8")) as {
      data?: { url?: unknown };
    };
    const url = typeof marker?.data?.url === "string" ? marker.data.url.trim() : "";
    // 按 nomi-local URL 反查磁盘路径（而非存 absolutePath）：项目整体被搬走后仍然对得上。
    const resolved = url ? parseLocalAssetUrl(url) : null;
    if (!resolved || !fs.existsSync(resolved.filePath)) return null;
    return marker;
  } catch {
    return null;
  }
}

/** 只读项目的播放副本侧车，原件目录不再承担缓存写入。 */
async function publishedPlayback(context: AssetWriteContext, relative: string, sourceTime: bigint) {
  const bucket = path.join(context.root, "assets", assetBucketFromMeta({ kind: "upload" }));
  const entries = await fs.promises.readdir(bucket, { recursive: true, withFileTypes: true }).catch(() => []);
  for (const item of entries) {
    if (!item.isFile() || !item.name.endsWith(".mp4.meta")) continue;
    context.signal?.throwIfAborted();
    const sidecar = path.join(item.parentPath, item.name);
    const meta: unknown = await fs.promises.readFile(sidecar, "utf8").then(JSON.parse).catch(() => null);
    if (!isJsonRecord(meta) || meta.originalRelativePath !== relative || typeof meta.playbackNormalizedFrom !== "string"
      || typeof meta.contentHash !== "string" || meta.kind !== "upload") continue;
    const file = sidecar.slice(0, -".meta".length);
    const bucketHash = path.basename(path.dirname(file));
    if (/^[a-f0-9]{64}$/.test(bucketHash) && bucketHash !== meta.contentHash) continue;
    const stat = await fs.promises.lstat(file, { bigint: true }).catch(() => null);
    if (!stat?.isFile() || !stat.size || stat.mtimeNs < sourceTime) continue;
    // The sidecar survives a truncated or replaced copy. Only reuse the bytes originally published.
    const hash = await contentHashForFile(file, context.signal).catch(() => null);
    context.signal?.throwIfAborted();
    if (hash !== meta.contentHash) continue;
    const current = await fs.promises.lstat(file, { bigint: true }).catch(() => null);
    if (!current?.isFile() || !sameFileIdentity(stat, current) || current.size !== stat.size
      || current.mtimeNs !== stat.mtimeNs || current.ctimeNs !== stat.ctimeNs) continue;
    context.signal?.throwIfAborted();
    context.assertCurrent();
    return storedAssetRecord(context.projectId, file, path.basename(file), "video/mp4", meta, meta.contentHash, context);
  }
  return null;
}

/**
 * 补预览（打开项目后的后台补齐，resultMediaBackfillBridge 唯一调用）：结果早于「落盘回执带预览事实」、
 * 经旧导入路径进来、或某个入口只交了 URL 的 nomi-local 图片 / 视频，没有已知的预览事实。这里按 URL 找回源文件，
 * 交给 attachStoredAssetPreview——预览派生的唯一 owner：已有 sidecar 直接使用，旧源缺小图时只生成内存预览。
 * 声音没有预览，要的是时长（老项目里没存过）。
 * 返回 { thumbnailUrl?, previewState, durationSeconds? }（图和视频的 previewState 恒有：ready / source / missing）；
 * 不是本项目落盘文件 → null（调用方照旧画原片，不写事实，下次打开再试）。
 */
export async function ensureLocalAssetPreview(payload: unknown, options: AssetPreviewOptions = {}): Promise<CanvasPreviewFields | null> {
  const parsed = parseLocalAssetUrl(String((payload as JsonRecord | undefined)?.url || "").trim());
  if (!parsed) return null;
  const { projectId, filePath } = parsed;
  const projectDir = projectDirById(projectId);
  if (!projectDir || !fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) return null;
  const relativePath = path.relative(projectDir, filePath).replace(/\\/g, "/");
  const contentType = contentTypeFromStoredFile(filePath);
  // 取消信号一路传到 ffprobe / ffmpeg：项目关了 / 换了 / 窗口没了就杀进程、删产物、抛 AssetPreviewCancelledError。
  const record = await attachStoredAssetPreview({ projectId, data: { absolutePath: filePath, relativePath, contentType } }, undefined, { ...options, readOnly: true });
  const { thumbnailUrl, previewState, durationSeconds } = record.data;
  return { ...(thumbnailUrl ? { thumbnailUrl } : {}), ...(previewState ? { previewState } : {}), ...(durationSeconds ? { durationSeconds } : {}) };
}

/**
 * 懒自愈（渲染侧播放守卫在 decode 失败时调）：已落盘的 nomi-local 视频资产播不了 →
 * 只读探测，在独占暂存里生成新 MP4 资产，返回新资产 DTO；本就可播/无法处理 → null。
 * 覆盖两类存量：① 归一化上线前导入的 HEVC ② 供应商直接回 HEVC 的生成产物（生成落地不做前置转码，
 * 不为没坏的 4K 输出白付转码——坏了才修）。原文件保留（导出/上游引用不受影响）。
 * 转码跟导入同一个生命周期：发起窗口没了 / 应用退出 → signal 中止，杀进程、删半成品，不发布资产。
 */
export async function ensurePlayableAsset(payload: unknown, options: { signal?: AbortSignal } = {}): Promise<unknown> {
  const raw = payload as JsonRecord;
  const parsed = parseLocalAssetUrl(String(raw.url || "").trim());
  if (!parsed) return null;
  const { projectId, filePath } = parsed;
  const source = await fs.promises.stat(filePath, { bigint: true }).catch(() => null);
  if (!source?.isFile()) return null;
  const reused = readHealedAsset(filePath);
  if (reused) return reused;
  const sourceName = path.basename(filePath);
  const context = await captureAssetWriteContext(projectId, undefined, undefined, options.signal);
  const relative = path.relative(context.root, filePath).replace(/\\/g, "/");
  const existing = await publishedPlayback(context, relative, source.mtimeNs);
  if (existing) return existing;
  return transcodeFileToPlayableMp4IfNeeded(filePath, sourceName, {
    projectRoot: context.root, signal: context.signal,
  }, async ({ outputPath, reason, verify }, signal) => {
    verify();
    const bytes = await fs.promises.readFile(outputPath, { signal });
    verify();
    const originalSource = readAssetSidecarMeta(filePath).sourceEvidence;
    signal.throwIfAborted();
    context.assertCurrent();
    return writeAsset(projectId, bytes, playableMp4FileName(sourceName), "video/mp4", {
      kind: "upload", originalName: sourceName, playbackNormalizedFrom: reason, originalRelativePath: relative,
      ...(originalSource ? { sourceEvidence: originalSource } : {}),
    }, { ...context, signal });
  });
}
