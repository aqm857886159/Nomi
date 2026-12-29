// 「打开项目」读盘这一步：计时、读盘、顺手收上一个进程留下的暂存和旧版缓存。只有打开项目走这里
// （nomi:surface:readProjectForOpening，见 canvasReadSurfaceIpc）；素材删除、后台投递那些读盘走 nomi:projects:read-async。
import { sweepLegacyProjectCacheFiles } from "../assets/projectCacheFile";
import { sweepAbandonedUploadStaging } from "../assets/scratchCleanup";
import { measureProjectOpenMainStage } from "./projectOpenTimeline";
import { projectDirById, readProjectAsync, type ProjectRecord } from "./repository";

/**
 * 打开项目时顺手收上一个进程留下的生成 / 上传暂存（`.nomi-upload-*`，V-1208-6）：放到下一轮事件循环、异步做，
 * 不挡打开；扫的判据（主人进程已不在才收）在 scratchCleanup。旧版随机名缓存晚几秒再清，让画面先出来。
 */
function sweepProjectLeftoversSoon(projectId: string): void {
  setImmediate(() => {
    try {
      const root = projectDirById(projectId);
      if (!root) return;
      void sweepAbandonedUploadStaging(root);
      setTimeout(() => void sweepLegacyProjectCacheFiles(root), 3_000).unref();
    } catch {
      // 打开项目不因收尾失败；下次打开 / 导入再收。
    }
  });
}

/** readProjectAsync 先等写盘队列清空：调用方在此之前登记了「正在打开」，所以登记前排进去的写都读得到。 */
export function readProjectForOpening(projectId: string): Promise<ProjectRecord | null> {
  return measureProjectOpenMainStage("read-project", () => readProjectAsync(projectId, "before-replay")).finally(() => {
    sweepProjectLeftoversSoon(projectId);
  });
}
