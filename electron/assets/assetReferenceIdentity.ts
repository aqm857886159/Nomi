import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { fileVersionStamp } from "../fileIdentity";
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

/**
 * 存盘、跨次打开或作为报价/扣钱依据的缓存指纹（`transcriptCache` 字幕缓存、`deconstructSpend` 拆片报价 `basis`、
 * `projectCacheFile` 胶片条/切点/音轨/抽帧盘缓存专用）：只认大小 + 修改时间，不含 `dev`/`ino`/`ctimeNs`，
 * 与主线格式逐字节一致——升级、同步盘碰元数据或换盘不失效、不让老用户重付转写。
 */
export function persistedFileVersionFingerprint(
  stat: { size: bigint; mtimeNs: bigint },
  locator: string,
): string {
  return `file:${stat.size}:${stat.mtimeNs}:${locator}`;
}

/**
 * 仅限当前进程内存缓存（`assetPreview` 的 `memoryPreviews`、`extractVideoFrame` 的 `frameCache`）的源版本指纹：
 * 复用 `fileIdentity.fileVersionStamp`（含 `dev`/`ino`/`ctimeNs`）在同会话内抓得更严；绝不写盘、不参与跨次打开或报价依据。
 */
export function sessionFileVersionFingerprint(stat: fs.BigIntStats, locator: string): string {
  return `file:${fileVersionStamp(stat)}:${locator}`;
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

/**
 * 存盘字幕缓存与拆片报价专用（同步）：沿用主线 `file:${size}:${mtimeNs}:${localPath}`（无本地文件时 `url:${locator}`），
 * 升级、改 `ctime` 或换盘后仍命中既有字幕缓存与已点过头的报价依据。
 */
export function persistedLocalFileVersionFingerprintSync(
  locator: string,
  options?: { resolveLocal?: (locator: string) => string | null; extraCandidates?: readonly string[] },
): string {
  for (const localPath of localCandidates(locator, options)) {
    try {
      return persistedFileVersionFingerprint(fs.statSync(localPath, { bigint: true }), localPath);
    } catch {
      // Try next candidate or fall back to URL identity.
    }
  }
  return `url:${locator}`;
}

/**
 * 存盘项目缓存文件名专用（`projectCacheFile` 胶片条/切点/音轨/抽帧，异步）：沿用主线
 * `file:${size}:${mtimeNs}:${sourceUrl}`（远端地址原样回 `sourceUrl`），避免升级或改 `ctime` 导致整批缓存文件重建。
 */
export async function persistedCacheSourceVersionFingerprint(
  locator: string,
  options?: { resolveLocal?: (locator: string) => string | null; extraCandidates?: readonly string[] },
): Promise<string> {
  for (const localPath of localCandidates(locator, options)) {
    const stat = await fs.promises.stat(localPath, { bigint: true }).catch(() => null);
    if (stat) return persistedFileVersionFingerprint(stat, locator);
  }
  return locator;
}

/** 当前会话内存缓存专用异步源版本指纹（`extractVideoFrame` 内存表用）：带 `fileVersionStamp`，不写盘。 */
export async function sessionSourceVersionFingerprint(
  locator: string,
  options?: { resolveLocal?: (locator: string) => string | null; extraCandidates?: readonly string[] },
): Promise<string> {
  for (const localPath of localCandidates(locator, options)) {
    const stat = await fs.promises.stat(localPath, { bigint: true }).catch(() => null);
    if (stat) return sessionFileVersionFingerprint(stat, locator);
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
