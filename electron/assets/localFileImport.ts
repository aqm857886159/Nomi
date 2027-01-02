// 本地文件 → 项目素材的导入（从 runtime.ts 抽出：它是素材 IO，不是任务执行，放这更内聚，
// 也给 runtime 这个已知巨壳腾出空间）。writeAsset 仍在 runtime（单向依赖，无循环）。
import fs from "node:fs";
import path from "node:path";

import { sameFileIdentity } from "../fileIdentity";
import { copyAssetFile, writeAsset } from "../runtime";
import { readAssetSource, withAssetSource } from "./assetBytes";
import { assetBucketFromMeta, canonicalAssetFileName, extensionFromMime } from "./assetPaths";
import { assertAdmitted, assertNativeImportAdmitted, captureAgentAdmission, MediaImportRejectedError } from "./assetImportAdmission";
import type { MediaImportSurfaceId } from "../shared/contracts/mediaImportPolicy";
import { parseLocalAssetUrl } from "../protocol/localProtocol";
import {
  playableMp4FileName,
  transcodeFileToPlayableMp4IfNeeded,
} from "./videoImportNormalize";
import { isJsonRecord, type JsonRecord } from "../jsonUtils";
import { contentHashForFile, persistUploadFileSet, storedAssetRecord } from "./uploadContentStore";
import { logWarn } from "../logging/logger";
import { providerMediaSaveFailure } from "./providerMediaFetch";
import { isPhonePhoto, phonePhotoToJpeg, readPhonePhotoDimensions } from "./phonePhoto";
import { projectDirById } from "../projects/repository";
import { createUploadStagingDir, removeScratchAfterUse, writePhotoScratch } from "./scratchCleanup";
import { contentTypeFromStoredFile, effectiveContentType } from "./storedAssetFile";
import { readAssetSidecarMeta } from "./assetSidecar";
import type { AssetSourceFact } from "./assetSourceEvidence";
import { attachPublishedImportPreview, attachStoredAssetPreview, boundedPngSize, createStoredAssetPreview, type AssetPreviewOptions, type StoredAssetPreview } from "./assetPreview";
import { createAssetImportProgressReporter, type AssetCopyProgress, type NativeImportProgress } from "./assetImportProgress";
import type { CanvasPreviewFields } from "../shared/canvas/canvasMediaPreview";
import type { ProjectBinding } from "../shared/projectBinding";
import { captureAssetWriteContext, type AssetWriteContext } from "./assetWriteContext";
import { withLocalImportCapacity, type LocalImportCapacity } from "./storageCapacity";
import { checkedUserAssetKind, type CheckedUserAssetKind, type NotGeneratedKind } from "./generatedAssetStaging";
import { AssetImportError } from "../shared/contracts/assetImportResult";
import { surfacePortFailure } from "../shared/surfacePortBinding";

/** 本机导入（画布 / 素材库 / 分镜上传 / 助手附件 / 访达复制粘贴 / 外部助手导入）交的来源事实。 */
const USER_SOURCE: AssetSourceFact = { source: "user" };

function bytesFromPayload(value: unknown): Buffer {
  if (value instanceof ArrayBuffer) return Buffer.from(value);
  if (ArrayBuffer.isView(value)) return Buffer.from(value.buffer, value.byteOffset, value.byteLength);
  if (Array.isArray(value)) return Buffer.from(value);
  throw new Error("bytes must be an ArrayBuffer");
}

type LocalWriteContext = AssetWriteContext & { importCapacity: LocalImportCapacity };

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

/** 卡片和具名请求先见字节进度，封面和时长来自本次已核验的项目快照。 */
function prepareNativeImportFeedback(
  raw: JsonRecord,
  projectId: string,
  contentType: string,
  projectRoot: string,
  totalBytes: number,
  requestProgress?: NativeImportProgress,
): NativeImportFeedback {
  const nodeId = String(raw.ownerNodeId || "").trim();
  if (!nodeId && !requestProgress) return {};
  const reporter = createAssetImportProgressReporter({ projectId, nodeId, totalBytes, requestProgress });
  reporter.announce();
  const onCopyProgress: AssetCopyProgress = (copiedBytes, streamTotalBytes) => {
    reporter.report(copiedBytes, streamTotalBytes);
    if (copiedBytes >= streamTotalBytes) reporter.finalize();
  };
  // 拷贝边界只交私有路径，收尾等待探测完成。预览存到独立小目录，原快照发布后仍可认领。
  let stagingDirectory: string | undefined;
  let emptyPng = false;
  let finish!: (preview: StoredAssetPreview | undefined) => void;
  const preparedPreview = new Promise<StoredAssetPreview | undefined>(resolve => { finish = resolve; });
  onCopyProgress.snapshotReady = async (snapshot, signal) => {
    let preview: StoredAssetPreview | undefined;
    try {
      stagingDirectory = await createUploadStagingDir(projectRoot);
      preview = await createStoredAssetPreview(snapshot, contentType, {
        previewOwnerPath: path.join(stagingDirectory, "frame"),
        localImport: true,
        onEmptyPng: () => { emptyPng = true; },
        onMetadata: facts => { if (!signal?.aborted) reporter.setMetadata(facts); },
        signal,
      });
      if (preview.previewPath && !signal?.aborted) {
        const bytes = await fs.promises.readFile(preview.previewPath, { signal });
        if (!signal?.aborted) reporter.setPreviewUrl(`data:${contentTypeFromStoredFile(preview.previewPath)};base64,${bytes.toString("base64")}`);
      }
    } catch (error) {
      // 缩略图回传失败不影响认领已生成的一帧。取消由拷贝边界在发布前检查。
      if (!signal?.aborted) logWarn("assets", "import-progress-preview-unavailable", { nodeId, projectId }, error);
    } finally {
      finish(preview);
    }
  };
  return {
    onCopyProgress,
    onConversionProgress: reporter.convert,
    preparedPreview,
    emptyPng: nodeId && contentType === "image/png" ? preparedPreview.then(preview => !preview || emptyPng) : undefined,
    releasePreview: async () => {
      // 拷贝失败时没有快照，不能等一次永远不会发生的回调。
      finish(undefined);
      if (stagingDirectory) await removeScratchAfterUse(stagingDirectory);
    },
  };
}

/** 仅画布本机导入携带归属。进度收件人或同名文件本身不能证明是哪一次导入。 */
function localUploadMeta(raw: JsonRecord, kind: CheckedUserAssetKind) {
  const ownerNodeId = typeof raw.ownerNodeId === "string" ? raw.ownerNodeId.trim() : "";
  const importAttemptId = typeof raw.importAttemptId === "string" ? raw.importAttemptId.trim() : "";
  return {
    kind, originalName: raw.fileName || null, sourceEvidence: USER_SOURCE,
    ...(ownerNodeId && importAttemptId ? { ownerNodeId, importAttemptId } : {}),
  };
}

async function importNativeSourcePath(
  raw: JsonRecord,
  kind: CheckedUserAssetKind,
  sourcePath: string,
  projectId: string,
  fileName: string,
  hintedContentType: string,
  context: LocalWriteContext & { nativeSource: NonNullable<AssetWriteContext["nativeSource"]> },
  requestProgress?: NativeImportProgress,
): Promise<unknown> {
  const { stat, header } = context.nativeSource;
  const contentType = effectiveContentType(fileName, hintedContentType, header);
  const sizeBytes = Number(stat.size) || 0;
  await assertNativeImportAdmitted({ projectRoot: context.root, fileName, contentType, sizeBytes,
    surface: surfaceFromPayload(raw), header, signal: context.signal, sourceDev: stat.dev, capacity: context.importCapacity });
  // 扩展名必须补回来再往下走：调用方传进来的常常是**节点标签**（画布导入用的就是去掉扩展名的
  // 文件名）。而「要不要转码」第一步就看容器扩展名——名字里没有 `.mov`，`videoNeedsPlayabilityTranscode`
  // 只能判 `container:unknown` 一律转码，本机能不能原生播就白探了（实测：同一段 10s HEVC，
  // 粘贴进来 <2s 原样落盘，走文件选择器却要转十几秒）。
  const storedName = canonicalAssetFileName(fileName, contentType);
  // 本机导入只交来源事实「用户自己的文件」；落盘形状（usageStatus、时间）由素材库定。
  const baseMeta = localUploadMeta(raw, kind);
  context.signal?.throwIfAborted();
  context.assertCurrent();
  const feedback = prepareNativeImportFeedback(raw, projectId, contentType, context.root, sizeBytes, requestProgress);
  try {
    return await copyAssetFile(projectId, sourcePath, storedName, contentType, baseMeta, null, context, {
      ...feedback,
      ...(contentType.startsWith("video/") ? { videoImport: { onProgress: feedback.onConversionProgress } } : {}),
    });
  } finally {
    // 缓存命中、失败或撤回时，仍由本次请求收走自己的暂存目录。
    await feedback.releasePreview?.();
  }
}

/** 手机拍的 HEIC 先换成 JPG，再走和别的照片同一条路；打不开就点名挡下这一张。 */
async function importPhonePhoto<K extends string>(
  payload: LocalFileImportPayload<K>, photo: { path: string; stat: fs.BigIntStats } | Buffer,
  context: LocalWriteContext, options: ImportLocalFileOptions,
): Promise<unknown> {
  const name = String(payload.fileName || (Buffer.isBuffer(photo) ? "photo.heic" : path.basename(photo.path)));
  const sizeBytes = Buffer.isBuffer(photo) ? photo.length : Number(photo.stat.size);
  const checkSize = (bytes: number) => assertAdmitted(context.projectId, name, "image/heic", bytes, surfaceFromPayload(payload),
    undefined, { capacity: context.importCapacity, writeBytes: bytes, part: "photo-staging" });
  await checkSize(sizeBytes);
  const { signal } = options;
  signal?.throwIfAborted();
  if (!sizeBytes) throw new MediaImportRejectedError({ reason: "unreadable-photo" }, name);
  context.assertCurrent();
  const directory = await createUploadStagingDir(context.root);
  context.importCapacity.track("photo-staging", path.join(directory, "photo.heic"));
  try {
    // 只读已准入的区间，避免追着仍在追加的文件读。开读或读完发现大小变化时按实际容量拒绝。
    const { file: source } = await writePhotoScratch(directory, "photo.heic", (_, handle) =>
      Buffer.isBuffer(photo) ? handle.writeFile(photo, { signal })
        : withAssetSource(photo.path, signal, photo.stat, file =>
          fs.promises.writeFile(handle, file.createReadStream({ start: 0, end: sizeBytes - 1 }), { signal }), checkSize));
    signal?.throwIfAborted();
    context.assertCurrent();
    // HEIF dimensions are metadata. Reserve the decoded RGBA file before starting the native pipeline.
    const dimensions = await withAssetSource(source, signal, undefined, async (file, stat) => {
      const header = Buffer.alloc(Math.min(Number(stat.size), 512 * 1024));
      const { bytesRead } = await file.read(header, 0, header.length, 0);
      return readPhonePhotoDimensions(header.subarray(0, bytesRead));
    });
    if (dimensions) {
      context.importCapacity.track("photo-pixels", path.join(directory, "pixels.rgba"));
      await assertAdmitted(context.projectId, name, "image/heic", sizeBytes, surfaceFromPayload(payload), undefined, {
        capacity: context.importCapacity, writeBytes: dimensions.width * dimensions.height * 4, part: "photo-pixels",
      });
    }
    const jpeg = await phonePhotoToJpeg(source, directory, signal).catch((error: unknown) => {
      if (signal?.aborted || providerMediaSaveFailure(error) === "no-disk-space") throw error;
      logWarn("assets", "phone-photo-unreadable", { projectId: payload.projectId }, error);
      throw new MediaImportRejectedError({ reason: "unreadable-photo" }, name);
    });
    const converted = { ...payload, bytes: undefined, sourcePath: jpeg, fileName: canonicalAssetFileName(name, "image/jpeg"), contentType: "image/jpeg" };
    return await importToCapturedProject(converted, { ...options, allowSourcePath: true }, context,
      checkedUserAssetKind(payload.kind, "upload", "local_file_import_refuses_generated_output"));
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
  const context = await captureAssetWriteContext(projectId, raw.projectBinding as ProjectBinding | undefined, options.assertCurrent, options.signal);
  return withLocalImportCapacity(context.root, importCapacity => {
    context.assertCurrent();
    context.signal?.throwIfAborted();
    const destination = { ...context, importCapacity,
      ...(surfaceFromPayload(raw) === "agent-composer" ? { checkUpload: captureAgentAdmission(null) } : {}) };
    return importToCapturedProject(payload, options, destination, kind);
  });
}

type LocalImageSetFile = { path: string; fileName: string; contentType: string; sha256: string };

export async function importLocalImageSet(binding: ProjectBinding, files: readonly LocalImageSetFile[],
  options: { assertCurrent: () => void; signal: AbortSignal }) {
  const context = await captureAssetWriteContext(binding.projectId, binding, options.assertCurrent, options.signal);
  const kind = checkedUserAssetKind(undefined, 'upload', 'local_file_import_refuses_generated_output');
  const sources = await Promise.all(files.map(async file => {
    const nativeSource = await readAssetSource(file.path, options.signal);
    const contentType = effectiveContentType(file.fileName, file.contentType, nativeSource.header);
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(contentType)) {
      throw new AssetImportError({ code: 'capability_execution_failed', reason: 'source-unreadable' });
    }
    const fileName = canonicalAssetFileName(file.fileName, contentType);
    return { ...file, fileName, contentType, nativeSource, meta: localUploadMeta({ fileName }, kind) };
  }));
  return withLocalImportCapacity(context.root, importCapacity => persistUploadFileSet({ ...context, importCapacity }, sources));
}

async function importToCapturedProject<K extends string>(payload: LocalFileImportPayload<K>, options: ImportLocalFileOptions,
  context: LocalWriteContext, kind: CheckedUserAssetKind): Promise<unknown> {
  const raw = payload as JsonRecord;
  const { projectId } = context;
  const hintedContentType = String(raw.contentType || "application/octet-stream");
  const sourcePath = options.allowSourcePath ? String(raw.sourcePath || "").trim() : "";
  const { signal } = options;
  if (sourcePath) {
    const nativeSource = await readAssetSource(sourcePath, signal).catch((cause: unknown) => {
      signal?.throwIfAborted();
      context.assertCurrent();
      if (cause instanceof MediaImportRejectedError || cause instanceof AssetImportError || cause instanceof AssetImportCancelledError ||
          surfacePortFailure(cause).code !== "capability_execution_failed" || providerMediaSaveFailure(cause) === "no-disk-space") throw cause;
      throw new AssetImportError({ code: "capability_execution_failed", reason: "source-unreadable" }, { cause });
    });
    if (isPhonePhoto(nativeSource.header)) {
      return importPhonePhoto(payload, { path: sourcePath, stat: nativeSource.stat }, context, options);
    }
    const rawName = String(raw.fileName || path.basename(sourcePath) || `asset-${Date.now()}.bin`);
    return importNativeSourcePath(raw, kind, sourcePath, projectId, rawName, hintedContentType,
      { ...context, nativeSource }, options.requestProgress);
  }
  const bytes = bytesFromPayload(raw.bytes);
  if (isPhonePhoto(bytes)) return importPhonePhoto(payload, bytes, context, options);
  const rawFileName = String(raw.fileName || "").trim();
  const contentType = effectiveContentType(rawFileName, hintedContentType, bytes);
  const ext = extensionFromMime(contentType, "bin");
  const fileName = rawFileName || `asset-${Date.now()}.${ext}`;
  await assertAdmitted(projectId, fileName, contentType, bytes.length, surfaceFromPayload(raw), bytes,
    { capacity: context.importCapacity, writeBytes: bytes.length });
  const nodeId = String(raw.ownerNodeId || "").trim();
  const reporter = contentType.startsWith("video/") && nodeId
    ? createAssetImportProgressReporter({ projectId, nodeId, totalBytes: bytes.length })
    : undefined;
  reporter?.announce();
  context.assertCurrent();
  const image = contentType === "image/png" ? boundedPngSize(bytes) : undefined;
  const size = image === "empty" ? undefined : image;
  const stored = await writeAsset(projectId, bytes, fileName, contentType, {
    ...localUploadMeta(raw, kind), ...size,
  }, context, contentType.startsWith("video/") ? { onProgress: reporter?.convert } : undefined, image === "empty");
  reporter?.report(bytes.length, bytes.length);
  reporter?.finalize();
  return attachPublishedImportPreview(stored, size, { signal, localImport: Boolean(size) });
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
