import type { TaskLastFrame } from "../shared/videoCapabilities/lastFrameSources";
import type { Vendor } from "../catalog/types";
import { localizeTaskAsset } from "./localizeTaskAsset";

/**
 * 把附带的尾帧落进项目。它是顺手给的一张图：取不回来只算「这次没给」，绝不让已经做成的视频变失败
 * （下载失败那条日志由落盘门自己记）。
 */
export async function landTaskLastFrame(
  projectId: string,
  vendor: Pick<Vendor, "key" | "baseUrlHint" | "network"> | undefined,
  lastFrame: TaskLastFrame | undefined,
): Promise<TaskLastFrame | undefined> {
  if (!lastFrame?.url) return lastFrame;
  try {
    return { url: (await localizeTaskAsset(projectId, lastFrame.url, "image", undefined, vendor)).url };
  } catch {
    return { url: null };
  }
}
