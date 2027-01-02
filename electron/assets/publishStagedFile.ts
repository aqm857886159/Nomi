// 把私有暂存件落到正式路径的唯一实现（不依赖硬链接，兼容 exFAT 移动硬盘）。
//
// 为什么不用硬链接：exFAT 不支持硬链接（fs.link / fs.linkSync 报 ENOTSUP），但 open('wx') /
// rename / chmod / fsync 在 exFAT 上都支持。
// 两条硬约束靠这里一起守住：
// 1. 「名字被占就不许盖掉别人的文件」：先 open(target, 'wx') 原子独占占位（已存在直接 EEXIST，不动外人文件），
//    记录占位的句柄身份，关闭后每次改名前再确认。改名或核验失败，只回收本次持有的原件。
// 2. 「验过的字节就是落下的字节」：普通路径直接把已校验的同卷暂存件 rename 过去（支持 beforePublish / verifyTarget）；
//    keepStaged 路径先独占复制到同暂存目录下的 publish-copy，再走同一套 wx 占名 + rename 落到 target——
//    既保住暂存件不动，又保证 target 永不出现半个文件或 EBUSY 重试撞 EEXIST。
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import { renameOnce, retryOnSharingViolationAsync } from "../jsonFile";
import { logWarn } from "../logging/logger";
import { openAssetSource } from "./assetBytes";
import { closedWriteSnapshot, sameScratchFile, type VerifyStagedFile } from "./scratchCleanup";

export const STAGED_PUBLISH_COPY = "publish-copy";

export type StagedPublishPhase = "beforeClaim" | "beforeRename";

export class StagedPublishChangedError extends Error {}

export type PublishStagedFileOptions = Readonly<{
  /** 每次尝试发布前（含共享冲突重试）复核：项目身份、取消信号、暂存件身份。 */
  beforePublish?: () => void;
  /** 需要异步核验的事务可区分占位前和替换前；两阶段之间的占位身份仍由本模块核实。 */
  beforePublishAsync?: (phase: StagedPublishPhase) => Promise<void>;
  /** 改名落盘后复核目标仍是同一份已校验文件（仅非 keepStaged 路径）。 */
  verifyTarget?: VerifyStagedFile;
  /** Receipt-backed migration retains a published destination. Only the primary carries claim hooks. */
  reservation?: {
    existing?: fs.BigIntStats;
    /** Returns false only when no receipt was written for this reservation. */
    record?: (reserved: fs.BigIntStats) => Promise<boolean>;
    /** After a recording error, only affirmative on-disk evidence permits cleanup. */
    confirmUnrecorded?: () => Promise<boolean>;
  };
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

function eexistError(target: string): NodeJS.ErrnoException {
  return Object.assign(new Error(`EEXIST: file already exists, '${target}'`), { code: "EEXIST" });
}

function sameReservationMetadata(expected: fs.BigIntStats, observed: fs.BigIntStats | undefined) {
  return observed?.ctimeNs === expected.ctimeNs && observed.nlink === expected.nlink;
}

export async function safeUnlink(file: string, owned: fs.BigIntStats, data?: string | Buffer): Promise<void> {
  await unlinkOwnedFile(file, owned, data);
}

async function unlinkOwnedFile(file: string, owned: fs.BigIntStats, data?: string | Buffer, reservation = false): Promise<void> {
  try {
    // A short write owns only the prefix that reached the file.
    const bytes = typeof data === "string" ? Buffer.from(data) : data;
    const expected = bytes && crypto.createHash("sha256").update(bytes.subarray(0, Number(owned.size))).digest("hex");
    await retryOnSharingViolationAsync(async () => {
      // A different writer can reuse the same size and timestamp during the backoff.
      const current = expected ? await closedWriteSnapshot(file, owned, expected) : owned;
      if (!current) return;
      const observed = await lstatOrUndefined(file);
      if (!sameScratchFile(current, observed)) return;
      if (reservation && (!owned.ino || !owned.dev || observed?.dev !== owned.dev || owned.nlink !== 1n
        || !sameReservationMetadata(owned, observed))) return;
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
  verifyTarget?: VerifyStagedFile,
  beforePublishAsync?: PublishStagedFileOptions["beforePublishAsync"],
  reservation?: PublishStagedFileOptions["reservation"],
): Promise<fs.BigIntStats> {
  beforePublish?.();
  if (beforePublishAsync) await beforePublishAsync("beforeClaim");
  const reserved = reservation?.existing ?? await fs.promises.open(target, "wx").then(claim =>
    claim.stat({ bigint: true }).finally(() => claim.close()));
  if (!reserved || (reservation?.existing && (reserved.size !== 0n || !sameScratchFile(reserved, await lstatOrUndefined(target))))) {
    throw eexistError(target);
  }
  const tracksClaim = Boolean(reservation?.record || reservation?.existing);
  let owned: fs.BigIntStats | undefined = reservation?.existing ? undefined : reserved;
  let expectedReservation = reserved;
  let unrecorded = true;
  try {
    if (!reservation?.existing && reservation?.record) {
      const observed = await lstatOrUndefined(target);
      if (!observed || reserved.size !== 0n || !sameScratchFile(reserved, observed)) throw eexistError(target);
      expectedReservation = observed;
      unrecorded = false;
      try {
        unrecorded = !await reservation.record(observed);
      } catch (error) {
        unrecorded = await reservation.confirmUnrecorded?.().catch(() => false) === true;
        throw error;
      }
    }
    // exFAT 跨目录改名时文件编号可能改变。始终拿住同一个源句柄，
    // 改名前后分别拿它核对所在路径，不用相同字节或相同时间猜测身份。
    const { file: held, stat: before } = await retryOnSharingViolationAsync(() => openAssetSource(sourcePath));
    try {
      await retryOnSharingViolationAsync(async () => {
        beforePublish?.();
        if (beforePublishAsync) await beforePublishAsync("beforeRename");
        if (!sameScratchFile(before, await lstatOrUndefined(sourcePath))) throw new StagedPublishChangedError("Staged file changed");
        const observed = await lstatOrUndefined(target);
        if (expectedReservation.size !== 0n || !sameScratchFile(expectedReservation, observed)
          || (tracksClaim && !sameReservationMetadata(expectedReservation, observed))) {
          throw eexistError(target);
        }
        await renameOnce(sourcePath, target);
      });
      // 改名已成，不能把随后的读取失败当成改名失败重做，也不能再用占位的编号清理。
      owned = undefined;
      const after = await held.stat({ bigint: true });
      // Windows 快速重建同名文件时，新文件可继承目标的创建时间。只接受这一个已占有的名字。
      const inheritedBirth = process.platform === "win32" && reserved.birthtimeNs === after.birthtimeNs;
      if (before.size !== after.size || (!inheritedBirth && before.birthtimeNs !== after.birthtimeNs) || before.mtimeNs !== after.mtimeNs
        || !sameScratchFile(after, await lstatOrUndefined(target))) throw new StagedPublishChangedError("Published file changed");
      // A migration only cleans an unrecorded empty slot, never the published manifest.
      if (!reservation) owned = after;
      verifyTarget?.(target, { before, after });
      return after;
    } finally {
      await held.close();
    }
  } catch (error) {
    if (tracksClaim) {
      if (owned === reserved && unrecorded) await unlinkOwnedFile(target, expectedReservation, undefined, true);
    } else if (owned) await safeUnlink(target, owned);
    throw error;
  }
}

/** 把同卷暂存件独占发布到 target。中途失败时自行清理占位/副本，绝不动外人文件。 */
export async function publishStagedFile(
  stagedPath: string,
  target: string,
  options: PublishStagedFileOptions = {},
): Promise<fs.BigIntStats> {
  const { beforePublish, beforePublishAsync, verifyTarget, keepStaged, reservation } = options;
  if (!keepStaged) {
    return claimAndRename(stagedPath, target, beforePublish, verifyTarget, beforePublishAsync, reservation);
  }
  beforePublish?.();
  if (beforePublishAsync) await beforePublishAsync("beforeClaim");
  if (await lstatOrUndefined(target)) throw eexistError(target);
  const copyPath = path.join(path.dirname(stagedPath), STAGED_PUBLISH_COPY);
  // COPYFILE_EXCL 失败时从未取得这个名字。不能把早已存在的同名文件当作自己的残片。
  await retryOnSharingViolationAsync(async () => {
    beforePublish?.();
    if (beforePublishAsync) await beforePublishAsync("beforeClaim");
    await fs.promises.copyFile(stagedPath, copyPath, fs.constants.COPYFILE_EXCL);
  });
  const copy = await fs.promises.lstat(copyPath, { bigint: true });
  let moved = false;
  try {
    const published = await claimAndRename(copyPath, target, beforePublish, undefined, beforePublishAsync);
    moved = true;
    return published;
  } finally {
    if (!moved) await safeUnlink(copyPath, copy);
  }
}
