import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { lstatIfPresent, lstatIfPresentAsync } from "../fileIdentity";
import { readJsonFile } from "../jsonFile";
import { legacyJsonFingerprint } from "./legacyManifestPublication";
import { workspaceFileStamp, workspaceNomiDir, workspaceProjectBackupFile, workspaceProjectFile } from "./workspacePaths";
import { normalizeWorkspaceProjectRecord, type WorkspaceProjectRecordV2 } from "./workspaceTypes";

const LEGACY_PROJECT_FILE = "project.json";
const REMOVED_FROM_LIBRARY_MARKER = "removed-from-library";

type LegacyProjectRecord = Record<string, unknown>;

export function legacyProjectFile(rootPath: string): string {
  return path.join(path.resolve(rootPath), LEGACY_PROJECT_FILE);
}

/**
 * 这个文件夹有没有过新版清单。根目录的旧 project.json 只在答案是「没有」时才是项目内容：
 * 升级后它一直留着没人改，清单丢了也轮不到它，最后的稿子在备份里，由创作者点头恢复。
 * 看正本和备份两个文件：新建和升级都在同一次事务里写下两份，单丢一份仍认得出。
 * `.nomi` 文件夹不算数，锁、日志、移除标记都会在没升级过的项目里先建它。读不出时照抛，不把「不知道」当「没有」。
 */
export function hasEverHadManifest(rootPath: string): boolean {
  return [workspaceProjectFile(rootPath), workspaceProjectBackupFile(rootPath)]
    .some((file) => lstatIfPresent(file) !== undefined);
}

export function removedFromLibraryMarkerPath(rootPath: string): string {
  return path.join(workspaceNomiDir(rootPath), REMOVED_FROM_LIBRARY_MARKER);
}

export function isLegacyProjectSuppressed(rootPath: string): boolean {
  try {
    return lstatIfPresent(removedFromLibraryMarkerPath(rootPath)) !== undefined;
  } catch {
    return false;
  }
}

function stringOrFallback(value: unknown, fallback: string): string {
  return typeof value === "string" && value.trim() ? value.trim() : fallback;
}

function numberOrFallback(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

export function toWorkspaceRecord(rootPath: string, raw: LegacyProjectRecord): WorkspaceProjectRecordV2 {
  const now = Date.now();
  return normalizeWorkspaceProjectRecord({
    id: stringOrFallback(raw.id, `workspace-${now}`),
    name: stringOrFallback(raw.name, path.basename(path.resolve(rootPath)) || "Untitled Project"),
    version: 2,
    createdAt: numberOrFallback(raw.createdAt, now),
    updatedAt: numberOrFallback(raw.updatedAt, now),
    savedAt: numberOrFallback(raw.savedAt, numberOrFallback(raw.updatedAt, now)),
    revision: numberOrFallback(raw.revision, 0),
    lastKnownRootPath: path.resolve(rootPath),
    payload: raw.payload,
  });
}

function draftStamp(root: fs.BigIntStats | undefined, draft: fs.BigIntStats | undefined): string | undefined {
  if (!root?.isDirectory() || !draft?.isFile()) return;
  return crypto.createHash("sha256").update([root.dev, root.ino, root.birthtimeNs, workspaceFileStamp(draft)].join(":")).digest("hex");
}

/** 迁移期间只认目录实体与源稿，不受本次刚发布备份的影响。 */
export function legacyDraftSourceInstance(rootPath: string): string | undefined {
  try {
    // 与异步读取使用同一种 stat；整目录链接认目标实体，旧稿文件自身仍不能是链接。
    const root = fs.statSync(rootPath, { bigint: true });
    return draftStamp(root, lstatIfPresent(legacyProjectFile(rootPath)));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
}

export async function legacyDraftSourceInstanceAsync(rootPath: string): Promise<string | undefined> {
  try {
    const [root, draft] = await Promise.all([
      fs.promises.stat(rootPath, { bigint: true }),
      lstatIfPresentAsync(legacyProjectFile(rootPath)),
    ]);
    return draftStamp(root, draft);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
}

/** 还未出现新版清单时，才用根目录旧稿认定卡片。 */
export function legacyDraftInstance(rootPath: string): string | undefined {
  const instance = legacyDraftSourceInstance(rootPath);
  return !instance || hasEverHadManifest(rootPath) ? undefined : instance;
}

export async function legacyDraftInstanceAsync(rootPath: string): Promise<string | undefined> {
  const instance = await legacyDraftSourceInstanceAsync(rootPath);
  return !instance || hasEverHadManifest(rootPath) ? undefined : instance;
}

function legacyRecord(rootPath: string, raw: unknown, instance: string, projectId?: string) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw) || !("id" in raw) || typeof raw.id !== "string"
    || !raw.id || raw.id.trim() !== raw.id) return null;
  if (projectId === undefined ? !("version" in raw && raw.version === 1 && "payload" in raw) : raw.id !== projectId) return null;
  return { ...toWorkspaceRecord(rootPath, raw), nativeDirectoryInstance: instance };
}

/** 手选文件夹或检查已登记项目的只读快照。移出标记只阻后台发现，不阻用户手选过的旧稿。 */
export async function readLegacyProjectSnapshot(rootPath: string, projectId?: string) {
  return (await readDraftSnapshot(rootPath, projectId, legacyDraftInstanceAsync))?.summary ?? null;
}

/** The source is read-only even when a modern path exists; only the migration owner can authorize using it. */
export async function readLegacyMigrationSource(rootPath: string, projectId: string) {
  const snapshot = await readDraftSnapshot(rootPath, projectId, legacyDraftSourceInstanceAsync);
  return snapshot && { ...snapshot.summary, sourceHash: legacyJsonFingerprint(snapshot.raw) };
}

async function readDraftSnapshot(rootPath: string, projectId: string | undefined, instanceOf: typeof legacyDraftInstanceAsync) {
  try {
    const instance = await instanceOf(rootPath);
    if (!instance) return null;
    const bytes = await fs.promises.readFile(legacyProjectFile(rootPath));
    if (await instanceOf(rootPath) !== instance) return null;
    const raw = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
    const record = legacyRecord(rootPath, raw, instance, projectId);
    if (!record) return null;
    const { payload: _payload, ...summary } = record;
    return { summary, raw };
  } catch {
    return null;
  }
}

/** 同步旧稿只在内存里升级结构。不取写锁，也不将嵌入媒体迁入磁盘。 */
export function readLegacyProjectRecordSync(rootPath: string, projectId: string) {
  try {
    const instance = legacyDraftInstance(rootPath);
    if (!instance) return null;
    const raw = readJsonFile(legacyProjectFile(rootPath));
    return legacyDraftInstance(rootPath) === instance ? legacyRecord(rootPath, raw, instance, projectId) : null;
  } catch {
    return null;
  }
}


/** 同步目录查询不消费旧稿正文，只用同一份核验结果。 */
export function readLegacyProjectSnapshotSync(rootPath: string, projectId: string) {
  const record = readLegacyProjectRecordSync(rootPath, projectId);
  if (!record) return null;
  const { payload: _payload, ...summary } = record;
  return summary;
}
