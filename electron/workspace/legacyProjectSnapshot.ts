import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { lstatIfPresent } from "../fileIdentity";
import { readJsonFile } from "../jsonFile";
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

/** 迁移期间只认目录实体与源稿，不受本次刚发布备份的影响。 */
export function legacyDraftSourceInstance(rootPath: string): string | undefined {
  // 旧登记可指向整目录链接。用目标目录的身份识别改指，目录里的旧稿仍须是普通文件。
  // 同步目录查询和清单替换前的同步身份核验共用这份 stat，不读取正文。
  const root = fs.statSync(rootPath, { bigint: true, throwIfNoEntry: false });
  const draft = lstatIfPresent(legacyProjectFile(rootPath));
  if (!root?.isDirectory() || !draft?.isFile()) return;
  return crypto.createHash("sha256").update([root.dev, root.ino, root.birthtimeNs, workspaceFileStamp(draft)].join(":")).digest("hex");
}

/** 还未出现新版清单时，才用根目录旧稿认定卡片。 */
export function legacyDraftInstance(rootPath: string): string | undefined {
  return hasEverHadManifest(rootPath) ? undefined : legacyDraftSourceInstance(rootPath);
}

function legacySnapshot(rootPath: string, raw: unknown, instance: string, projectId?: string) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw) || !("id" in raw) || typeof raw.id !== "string"
    || !raw.id || raw.id.trim() !== raw.id || legacyDraftInstance(rootPath) !== instance) return null;
  if (projectId === undefined ? !("version" in raw && raw.version === 1 && "payload" in raw) : raw.id !== projectId) return null;
  const { payload: _payload, ...summary } = toWorkspaceRecord(rootPath, raw);
  return { ...summary, nativeDirectoryInstance: instance };
}

/** 手选文件夹或检查已登记项目的只读快照。移出标记只阻后台发现，不阻用户手选过的旧稿。 */
export async function readLegacyProjectSnapshot(rootPath: string, projectId?: string) {
  try {
    const instance = legacyDraftInstance(rootPath);
    if (!instance) return null;
    const bytes = await fs.promises.readFile(legacyProjectFile(rootPath));
    return legacySnapshot(rootPath, JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)), instance, projectId);
  } catch {
    return null;
  }
}

/** 仅旧同步目录查询入口用；读时遵循和异步快照一样的身份及边界。 */
export function readLegacyProjectSnapshotSync(rootPath: string, projectId: string) {
  try {
    const instance = legacyDraftInstance(rootPath);
    return instance ? legacySnapshot(rootPath, readJsonFile(legacyProjectFile(rootPath)), instance, projectId) : null;
  } catch {
    return null;
  }
}
