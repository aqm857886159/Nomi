import { stat } from "node:fs/promises";
import path from "node:path";
import { canonicalAssetFileName } from "./assetPaths";
import { readAssetHeader } from "./assetBytes";
import { contentTypeFromMagicBytes } from "./mediaTypes";
import { admitMediaImport, mediaImportSizeRejection, mediaKindForImport, MediaImportRejectedError, type MediaImportSurfaceId, type StorageCapacity } from "../shared/contracts/mediaImportPolicy";
import { readStorageCapacity } from "./storageCapacity";
import { projectDirById } from "../projects/repository";
import { canReuseOriginal } from "./assetImportProgress";
import { videoNeedsPlayabilityTranscode } from "./videoImportNormalize";
import { probeMediaMetadata } from "../export/mediaProbe";
import { effectiveContentType } from "./storedAssetFile";
import { isPhonePhoto } from "./phonePhoto";
import { ignoreExpectedError } from "../shared/expectedError";

export { MediaImportRejectedError };

/**
 * 落盘前的**权威准入闸**（R28：防线建在最早同时握有磁盘事实与真实字节的那层）。
 * 渲染层会先用同一个 admitMediaImport 做预检以免白建节点——同一个函数两个调用者是派生，不是并行版。
 */
function checkImport(
  capacity: StorageCapacity | null,
  fileName: string,
  contentType: string,
  sizeBytes: number,
  surface: MediaImportSurfaceId,
  header?: Uint8Array,
  writeBytes?: number,
): void {
  // 助手引用的画布标题、剪贴板文件名和声明类型都可能与字节不符。
  // 音频与视频可能共用容器（如 WebM），保留原有音频声明；GLB 则有独立的二进制标记。
  if (surface === "agent-composer" && header) {
    const detected = contentTypeFromMagicBytes(header);
    if (detected === "model/gltf-binary") contentType = detected;
    fileName = canonicalAssetFileName(fileName, contentType);
  }
  const kind = mediaKindForImport(fileName, contentType);
  // 已入库的引用没有第二次写入，仍要验证格式和大小。
  const admission = admitMediaImport(surface, { kind, sizeBytes, writeBytes }, capacity);
  if (!admission.ok) throw new MediaImportRejectedError(admission, fileName);
}

export function assertAdmitted(projectId: string | null, name: string, type: string, size: number, surface: MediaImportSurfaceId, header?: Uint8Array): void {
  checkImport(projectId ? readStorageCapacity(projectId) : null, name, type, size, surface, header);
}

/** 本机原件进项目要新写多少：能直接复用的原件记 0；放不了、要转格式的视频另写一份副本。手机照片要换成 JPG，按整份算。 */
export async function measureImportWriteBytes(input: {
  projectRoot: string; sourcePath: string; fileName: string; contentType?: string; signal?: AbortSignal;
}): Promise<number> {
  const { projectRoot, sourcePath, signal } = input;
  const source = await stat(sourcePath, { bigint: true });
  const size = Number(source.size);
  const header = await readAssetHeader(sourcePath, signal);
  if (isPhonePhoto(header)) return size;
  const contentType = effectiveContentType(input.fileName, input.contentType || "application/octet-stream", header);
  const original = (await canReuseOriginal(source.dev, projectRoot, signal)) ? 0 : size;
  if (mediaKindForImport(input.fileName, contentType) !== "video") return original;
  const needsCopy = await probeMediaMetadata(sourcePath, { signal })
    .then(probe => videoNeedsPlayabilityTranscode(canonicalAssetFileName(input.fileName, contentType), probe) !== null)
    .catch((error: unknown) => {
      signal?.throwIfAborted();
      ignoreExpectedError("import-write-bytes-probe", error);
      return true; // 看不出格式就按要转算。
    });
  return original + (needsCopy ? size : 0);
}

export async function measureImportWriteBytesBatch(payload: unknown): Promise<(number | null)[]> {
  const { projectId, sourcePaths } = (payload ?? {}) as { projectId?: unknown; sourcePaths?: unknown };
  const projectRoot = projectDirById(String(projectId || ""));
  const paths = Array.isArray(sourcePaths) ? sourcePaths : [];
  const out: (number | null)[] = [];
  for (const value of paths) {
    const sourcePath = typeof value === "string" ? value : "";
    out.push(!projectRoot || !sourcePath ? null
      : await measureImportWriteBytes({ projectRoot, sourcePath, fileName: path.basename(sourcePath) })
        .catch((error: unknown) => { ignoreExpectedError("import-write-bytes", error); return null; }));
  }
  return out;
}

/** 本机原件的权威准入：按整份算放不下时，才去量实际要写多少再判一次。 */
export async function assertNativeImportAdmitted(input: {
  projectId: string; projectRoot: string; sourcePath: string; fileName: string; contentType: string;
  sizeBytes: number; surface: MediaImportSurfaceId; header?: Uint8Array; signal?: AbortSignal;
}): Promise<void> {
  const { projectId, fileName, contentType, sizeBytes, surface, header } = input;
  const capacity = readStorageCapacity(projectId);
  try {
    checkImport(capacity, fileName, contentType, sizeBytes, surface, header);
  } catch (error) {
    // 助手附件逐块读进来验收，不走复用。
    if (surface === "agent-composer" || !(error instanceof MediaImportRejectedError) || error.rejection.reason !== "no-disk-space") throw error;
    checkImport(capacity, fileName, contentType, sizeBytes, surface, header, await measureImportWriteBytes(input));
  }
}

// 同一次复制只量一次余量。录音增长后仍受磁盘预留限制，最后也不重复扣掉刚写入的快照。
export function captureAgentAdmission(projectId: string) {
  const capacity = readStorageCapacity(projectId);
  return (name: string, type: string, size: number, header?: Uint8Array) =>
    checkImport(capacity, name, type, size, "agent-composer", header);
}

export function assertAgentSize(fileName: string, sizeBytes: number): void {
  const oversized = mediaImportSizeRejection("agent-composer", sizeBytes);
  if (oversized) throw new MediaImportRejectedError(oversized, fileName);
}

// 已入库的 @ 引用直接返回；待复制的原件还会在暂存时检查真实大小和类型。
export async function assertAgentFile(projectId: string | null, source: string, contentType: string): Promise<void> {
  const { size } = await stat(source);
  assertAdmitted(projectId, path.basename(source), contentType, size, "agent-composer", await readAssetHeader(source));
}
