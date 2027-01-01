import { stat } from "node:fs/promises";
import path from "node:path";
import { canonicalAssetFileName } from "./assetPaths";
import { readAssetHeader } from "./assetBytes";
import { contentTypeFromMagicBytes } from "./mediaTypes";
import { admitMediaImport, importDiskBytes, mediaImportSizeRejection, mediaKindForImport, MediaImportRejectedError, type MediaImportSurfaceId, type StorageCapacity } from "../shared/contracts/mediaImportPolicy";
import { readStorageCapacity, type LocalImportCapacity } from "./storageCapacity";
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
  reservation?: { capacity: LocalImportCapacity; part?: "derivative" | "photo-staging" },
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
  const admit = (read: StorageCapacity | null, extra = writeBytes) => {
    const admission = admitMediaImport(surface, { kind, sizeBytes, writeBytes: extra }, read);
    if (admission.ok) return;
    if (admission.reason === "no-disk-space" && reservation?.part === "derivative" && !admission.waitingForImports) {
      // 转码输出在写完前没有准确长度。用预计占用保护本机，但不能把预计差额当事实。
      throw new MediaImportRejectedError({ reason: "no-disk-space" }, fileName);
    }
    throw new MediaImportRejectedError(admission, fileName);
  };
  if (reservation && kind) {
    reservation.capacity.reserve(importDiskBytes(kind, { sizeBytes, writeBytes }), admit, reservation.part);
  } else {
    admit(capacity);
  }
}

export function assertAdmitted(projectId: string | null, name: string, type: string, size: number, surface: MediaImportSurfaceId,
  header?: Uint8Array, reservation?: { capacity: LocalImportCapacity; writeBytes: number; part?: "derivative" | "photo-staging" }): void {
  checkImport(!reservation && projectId ? readStorageCapacity(projectId) : null, name, type, size, surface,
    header, reservation?.writeBytes, reservation);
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

/** 原件和可播副本分开预占。复用失败退成复制时，写端再预占原件。 */
export async function assertNativeImportAdmitted(input: {
  projectRoot: string; fileName: string; contentType: string;
  sizeBytes: number; surface: MediaImportSurfaceId; header?: Uint8Array; signal?: AbortSignal;
  sourceDev: bigint; capacity: LocalImportCapacity;
}): Promise<void> {
  const { fileName, contentType, sizeBytes, surface, header } = input;
  const canClone = surface !== "agent-composer" && await canReuseOriginal(input.sourceDev, input.projectRoot, input.signal);
  checkImport(null, fileName, contentType, sizeBytes, surface, header, canClone ? 0 : sizeBytes, { capacity: input.capacity });
}

// 同一次复制只量一次余量。录音增长后仍受磁盘预留限制，最后也不重复扣掉刚写入的快照。
export function captureAgentAdmission(projectId: string | null) {
  const capacity = projectId ? readStorageCapacity(projectId) : null;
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
