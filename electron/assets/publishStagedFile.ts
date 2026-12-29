// 把私有暂存件落到正式路径的唯一实现（不依赖硬链接，兼容 exFAT 移动硬盘）。
//
// 为什么不用硬链接：exFAT 不支持硬链接（fs.link / fs.linkSync 报 ENOTSUP），但 open('wx') /
// rename / chmod / fsync 在 exFAT 上都支持。
// 两条硬约束靠这里一起守住：
// 1. 「名字被占就不许盖掉别人的文件」：先 open(target, 'wx') 原子独占占位（已存在直接 EEXIST，不动外人文件），
//    关句柄后（Windows 改名需要目标关闭）在每次改名前复核 target 仍是自己刚建的 0 字节占位，再 rename 覆盖占位。
// 2. 「验过的字节就是落下的字节」：普通路径直接把已校验的同卷暂存件 rename 过去（支持 beforePublish / verifyTarget）；
//    keepStaged 路径先独占复制到同暂存目录下的 publish-copy，再走同一套 wx 占名 + rename 落到 target——
//    既保住暂存件不动，又保证 target 永不出现半个文件或 EBUSY 重试撞 EEXIST。
import fs from "node:fs";
import path from "node:path";

import { sameFileIdentity } from "../fileIdentity";
import { renameOnce, retryOnSharingViolationAsync } from "../jsonFile";
import { logWarn } from "../logging/logger";

export const STAGED_PUBLISH_COPY = "publish-copy";

export type PublishStagedFileOptions = Readonly<{
  /** 每次尝试发布前（含共享冲突重试）复核：项目身份、取消信号、暂存件身份。 */
  beforePublish?: () => void;
  /** 改名落盘后复核目标仍是同一份已校验文件（仅非 keepStaged 路径）。 */
  verifyTarget?: (target: string) => void;
  /** 暂存件仍需留在原位（如外部子进程清理失败可能重开它）：先拷出同目录副本再原子发布。 */
  keepStaged?: boolean;
}>;

async function lstatOrUndefined(file: string): Promise<fs.BigIntStats | undefined> {
  try {
    return await fs.promises.lstat(file, { bigint: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
}

function isOwnedPlaceholder(current: fs.BigIntStats | undefined, claimed: fs.BigIntStats): boolean {
  return !!current && !current.isSymbolicLink() && current.isFile()
    && sameFileIdentity(claimed, current) && current.size === 0n;
}

function eexistError(target: string): NodeJS.ErrnoException {
  return Object.assign(new Error(`EEXIST: file already exists, '${target}'`), { code: "EEXIST" });
}

async function safeUnlink(file: string, claimedPlaceholder?: fs.BigIntStats): Promise<void> {
  try {
    await retryOnSharingViolationAsync(async () => {
      if (claimedPlaceholder) {
        const current = await lstatOrUndefined(file);
        if (!isOwnedPlaceholder(current, claimedPlaceholder)) return;
      }
      await fs.promises.unlink(file);
    });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
      logWarn("assets", "staged-publish-cleanup-failed", { file }, error);
    }
  }
}

async function claimAndRename(
  sourcePath: string,
  target: string,
  beforePublish?: () => void,
  verifyTarget?: (target: string) => void,
): Promise<void> {
  beforePublish?.();
  const handle = await fs.promises.open(target, "wx");
  let claimed: fs.BigIntStats;
  try {
    claimed = await handle.stat({ bigint: true });
  } catch (error) {
    await handle.close().catch(() => undefined);
    await safeUnlink(target);
    throw error;
  }
  try {
    await handle.close();
  } catch (error) {
    await safeUnlink(target, claimed);
    throw error;
  }

  let renamed = false;
  try {
    await retryOnSharingViolationAsync(async () => {
      beforePublish?.();
      const current = await lstatOrUndefined(target);
      if (!isOwnedPlaceholder(current, claimed)) throw eexistError(target);
      await renameOnce(sourcePath, target);
    });
    renamed = true;
    verifyTarget?.(target);
  } catch (error) {
    await safeUnlink(target, renamed ? undefined : claimed);
    throw error;
  }
}

/** 把同卷暂存件独占发布到 target。中途失败时自行清理占位/副本，绝不动外人文件。 */
export async function publishStagedFile(
  stagedPath: string,
  target: string,
  options: PublishStagedFileOptions = {},
): Promise<void> {
  const { beforePublish, verifyTarget, keepStaged } = options;
  if (!keepStaged) {
    await claimAndRename(stagedPath, target, beforePublish, verifyTarget);
    return;
  }
  beforePublish?.();
  if (await lstatOrUndefined(target)) throw eexistError(target);
  const copyPath = path.join(path.dirname(stagedPath), STAGED_PUBLISH_COPY);
  let moved = false;
  try {
    await retryOnSharingViolationAsync(async () => {
      beforePublish?.();
      try {
        await fs.promises.copyFile(stagedPath, copyPath, fs.constants.COPYFILE_EXCL);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EEXIST") await safeUnlink(copyPath);
        throw error;
      }
    });
    beforePublish?.();
    await claimAndRename(copyPath, target, beforePublish);
    moved = true;
  } finally {
    if (!moved) await safeUnlink(copyPath);
  }
}
