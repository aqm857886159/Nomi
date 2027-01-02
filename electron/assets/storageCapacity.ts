// 项目盘剩余空间 —— 「这个文件收不收得下」的**事实来源**。
//
// 为什么存在（2026-09-14）：导入上限此前是五个散落的 hardcode 常量（30MB / 600MB / 200MB / 80MB / 64MB），
// 和用户磁盘上真实的余量毫无关系——600MB 的片子在一台还剩 2TB 的机器上被拒，
// 而 500MB 的片子在一台只剩 300MB 的机器上会被放行然后写到一半 ENOSPC。
// 上限该由磁盘说话（见 mediaImportPolicy.admitMediaImport），这里负责去问磁盘。
import fs from "node:fs";
import pLimit from "p-limit";

import { projectDirById } from "../projects/repository";
import { type StorageCapacity } from "../shared/contracts/mediaImportPolicy";

/** 量到的余量缓存这么久——磁盘余量变化远慢于一次导入批次，每个文件都 statfs 是白花 syscall。 */
const CAPACITY_TTL_MS = 5_000;

const cache = new Map<string, { at: number; capacity: StorageCapacity | null }>();

function statfsFreeBytes(dirPath: string): number | null {
  // statfs 在 Node 18.15+ 才有；拿不到就返回 null（= 容量未知 → 不设限，让落盘自己报 ENOSPC）。
  const statfsSync = (fs as unknown as { statfsSync?: (p: string) => { bavail: number; bsize: number } }).statfsSync;
  if (typeof statfsSync !== "function") return null;
  try {
    const stats = statfsSync(dirPath);
    const free = Number(stats.bavail) * Number(stats.bsize);
    return Number.isFinite(free) && free >= 0 ? free : null;
  } catch {
    return null;
  }
}

/** 项目所在盘还剩多少。项目不存在或量不到 → null（未知，不当拒绝理由）。 */
export function readStorageCapacity(projectId: string, refresh = false): StorageCapacity | null {
  const id = String(projectId || "").trim();
  if (!id) return null;
  const cached = cache.get(id);
  if (!refresh && cached && Date.now() - cached.at < CAPACITY_TTL_MS) return cached.capacity;
  let capacity: StorageCapacity | null = null;
  let projectDir: string | null;
  try { projectDir = projectDirById(id); }
  catch { return null; }
  if (projectDir) {
    const freeBytes = statfsFreeBytes(projectDir);
    capacity = freeBytes === null ? null : { freeBytes };
  }
  cache.set(id, { at: Date.now(), capacity });
  return capacity;
}

export type ImportPart = "original" | "photo-staging" | "photo-pixels" | "retained-copy";
const IMPORT_DISK_LOW_SPACE_BYTES = 2 * 1024 ** 3;
type ImportClaim = { bytes: number; stagedPath?: string };
const volumeClaims = new Map<bigint, { active: number; claims: Set<ImportClaim>; admit: ReturnType<typeof pLimit> }>();
const warnedProjects = new Set<string>();

export type LocalImportCapacity = {
  /** 同卷只串行量盘和预占。写盘和转码在锁外进行。 */
  reserve(bytes: number, admit: (capacity: StorageCapacity | null, extraBytes: number) => void, part?: ImportPart): Promise<void>;
  track(part: ImportPart, file: string): void;
  /** The complete file is on disk. A rename will not write the reserved bytes again. */
  written(file: string): void;
};

async function unwrittenBytes(claim: ImportClaim): Promise<number> {
  if (!claim.stagedPath) return claim.bytes;
  try {
    const staged = await fs.promises.lstat(claim.stagedPath);
    const written = staged?.isFile() ? staged.size : 0;
    return Math.max(0, claim.bytes - written);
  } catch { return claim.bytes; }
}

export async function withLocalImportCapacity<T>(root: string, work: (capacity: LocalImportCapacity) => Promise<T>): Promise<T> {
  const device = await fs.promises.stat(root, { bigint: true }).then(stat => stat.dev, () => 0n);
  const volume = volumeClaims.get(device) ?? { active: 0, claims: new Set<ImportClaim>(), admit: pLimit(1) };
  volumeClaims.set(device, volume);
  volume.active++;
  const claims = new Map<ImportPart, ImportClaim>();
  try {
    return await work({
      reserve(bytes, admit, part = "original") {
        return volume.admit(async () => {
          const claim = claims.get(part) ?? { bytes: 0 };
          claims.set(part, claim);
          const extra = Math.max(0, bytes - claim.bytes);
          if (!extra) { admit(null, 0); return; }
          // 保守地先量尚未落盘的预占，再量盘。并发写入只会让这次预占估计偏大。
          const ownUnwritten = await unwrittenBytes(claim);
          let reservedBytes = 0;
          for (const pending of volume.claims) if (pending !== claim) reservedBytes += await unwrittenBytes(pending);
          const freeBytes = await fs.promises.statfs(root).then(stats => stats.bavail * stats.bsize, () => null);
          admit(freeBytes === null ? null : { freeBytes, reservedBytes }, ownUnwritten + extra);
          claim.bytes += extra;
          volume.claims.add(claim);
        });
      },
      track(part, file) {
        const claim = claims.get(part) ?? { bytes: 0 };
        claim.stagedPath = file;
        claims.set(part, claim);
      },
      written(file) {
        for (const claim of claims.values()) {
          if (claim.stagedPath !== file) continue;
          volume.claims.delete(claim);
          claim.bytes = 0;
          delete claim.stagedPath;
        }
      },
    });
  } finally {
    for (const claim of claims.values()) volume.claims.delete(claim);
    if (--volume.active === 0) volumeClaims.delete(device);
    cache.clear();
  }
}

/** 只在已发出成功回执的项目判断提醒，和失败提示各用自己的出口。 */
export function takeLowImportStorageNotice(projectId: string): number | undefined {
  if (warnedProjects.has(projectId)) return undefined;
  const capacity = readStorageCapacity(projectId);
  if (!capacity || capacity.freeBytes >= IMPORT_DISK_LOW_SPACE_BYTES) return undefined;
  warnedProjects.add(projectId);
  return capacity.freeBytes;
}

/** 测试用：清掉缓存，免得上一条用例量到的余量泄进下一条。 @internal 只给测试用 */
export function clearStorageCapacityCache(): void {
  cache.clear();
}
