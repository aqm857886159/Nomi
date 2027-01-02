import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { contentHashForFile } from "./assetBytes";

export async function assetIdentityOf(
  asset: { data: { absolutePath?: unknown } },
  signal?: AbortSignal,
): Promise<Readonly<{ contentHash: string; version: 1 }> | undefined> {
  const absolutePath = asset.data.absolutePath;
  if (typeof absolutePath !== "string") return undefined;
  try {
    const contentHash = await contentHashForFile(absolutePath, signal);
    return Object.freeze({ contentHash, version: 1 as const });
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === "ENOENT") return undefined;
    throw error;
  }
}

/** 「盘上这份文件是哪一版」的唯一写法：大小 + 修改/状态时间 + inode，不读内容。所有缓存共用。 */
export function fileVersionFingerprint(
  stat: { size: bigint; mtimeNs: bigint; ctimeNs?: bigint; ino?: bigint },
  locator: string,
): string {
  const extra = stat.ctimeNs !== undefined || stat.ino !== undefined
    ? `:${stat.ctimeNs ?? 0n}:${stat.ino ?? 0n}`
    : "";
  return `file:${stat.size}:${stat.mtimeNs}${extra}:${locator}`;
}

/** 把 file:// / 绝对路径（或调用方给的本地解析器）转成磁盘可读路径；远端网址返回 null。 */
export function resolveLocalFilePathForLocator(
  locator: string,
  resolveCustomLocal?: (locator: string) => string | null,
): string | null {
  const raw = String(locator || "").trim();
  if (!raw) return null;
  if (resolveCustomLocal) {
    const custom = resolveCustomLocal(raw);
    if (custom) return custom;
  }
  if (raw.startsWith("file://")) {
    try {
      return fileURLToPath(raw);
    } catch {
      return null;
    }
  }
  return path.isAbsolute(raw) ? raw : null;
}

function localCandidates(
  locator: string,
  options?: { resolveLocal?: (locator: string) => string | null; extraCandidates?: readonly string[] },
): string[] {
  const candidates: string[] = [];
  for (const item of options?.extraCandidates ?? []) {
    if (item && !candidates.includes(item)) candidates.push(item);
  }
  const resolved = resolveLocalFilePathForLocator(locator, options?.resolveLocal);
  if (resolved && !candidates.includes(resolved)) candidates.push(resolved);
  return candidates;
}

/** 异步源版本指纹：能落到盘上文件就按 stat 出版本，远端地址退回 URL 本身。 */
export async function sourceVersionFingerprint(
  locator: string,
  options?: { resolveLocal?: (locator: string) => string | null; extraCandidates?: readonly string[] },
): Promise<string> {
  for (const localPath of localCandidates(locator, options)) {
    const stat = await fs.promises.stat(localPath, { bigint: true }).catch(() => null);
    if (stat) return fileVersionFingerprint(stat, locator);
  }
  return `url:${locator}`;
}

/** 同步源版本指纹（供同步读取缓存时复核源文件版本）。 */
export function sourceVersionFingerprintSync(
  locator: string,
  options?: { resolveLocal?: (locator: string) => string | null; extraCandidates?: readonly string[] },
): string {
  for (const localPath of localCandidates(locator, options)) {
    try {
      return fileVersionFingerprint(fs.statSync(localPath, { bigint: true }), locator);
    } catch {
      // Try next candidate or fall back to URL identity.
    }
  }
  return `url:${locator}`;
}

/** 仅限旧版同步保存事务比对内嵌图字节：与异步路径 `readFile().equals(data)` 同口径，不算内容哈希。 */
export function sameFileBytesSync(absolutePath: string, expected: Uint8Array): boolean {
  try {
    return fs.readFileSync(absolutePath).equals(expected);
  } catch {
    return false;
  }
}

/** Traverse existing pages without materializing another index. A broken cursor fails closed. */
export function* iterateProjectAssets<T>(readPage: (cursor: string | null) => { items: T[]; cursor: string | null }): Generator<T> {
  let cursor: string | null = null;
  const seen = new Set<string>();
  do {
    const page = readPage(cursor);
    yield* page.items;
    cursor = page.cursor;
    if (cursor && seen.has(cursor)) throw new Error("project_asset_cursor_stalled");
    if (cursor) seen.add(cursor);
  } while (cursor);
}

export function findProjectAssetById<T extends { id: string }>(assetId: string, readPage: (cursor: string | null) => { items: T[]; cursor: string | null }): T | undefined {
  for (const asset of iterateProjectAssets(readPage)) if (asset.id === assetId) return asset;
  return undefined;
}
