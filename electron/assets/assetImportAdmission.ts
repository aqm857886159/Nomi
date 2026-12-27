import { admitMediaImport, type MediaImportRejection, type MediaImportSurfaceId } from "../shared/contracts/mediaImportPolicy";
import { mediaKindFromContentType, mediaKindFromExtension } from "./mediaTypes";
import { readStorageCapacity } from "./storageCapacity";

/** 准入闸挡下时抛这个：调用方要把 rejection 里的数字讲给用户听，不许退化成一句「过大」。 */
export class MediaImportRejectedError extends Error {
  constructor(public readonly rejection: MediaImportRejection, public readonly fileName: string) {
    super(`media import rejected: ${rejection.reason}`);
    this.name = "MediaImportRejectedError";
  }
}

/**
 * 落盘前的**权威准入闸**（R28：防线建在最早同时握有磁盘事实与真实字节的那层）。
 * 渲染层会先用同一个 admitMediaImport 做预检以免白建节点——同一个函数两个调用者是派生，不是并行版。
 */
export function assertAdmitted(
  projectId: string | null,
  fileName: string,
  contentType: string,
  sizeBytes: number,
  surface: MediaImportSurfaceId,
): void {
  // 扩展名是第一事实（落盘前已按魔数补正），认不出才问 contentType——两问都只有 mediaTypes 一份答案。
  const kind = mediaKindFromExtension(fileName) ?? mediaKindFromContentType(contentType);
  // 已入库的引用没有第二次写入，仍要验证格式和大小。
  const admission = admitMediaImport(surface, { kind, sizeBytes }, projectId ? readStorageCapacity(projectId) : null);
  if (!admission.ok) throw new MediaImportRejectedError(admission, fileName);
}
