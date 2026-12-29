import fs from "node:fs";
import { projectCardCover, type ProjectCardCover } from "../shared/canvas/projectCoverDerive";
import { readJsonFile } from "../jsonFile";
import { logWarn } from "../logging/logger";
import { coverWithoutDamage } from "./canvasLogDamageRepair";
import { isWorkspaceBoundaryError, readWorkspaceManifestAsync, readWorkspaceManifestSnapshotAsync, recoverWorkspaceManifest, recoveryProjectIdDiffers } from "./workspaceManifest";
import { WorkspaceManifestLockBusyError } from "./workspaceManifestLock";
import { canMigrateWorkspaceMedia, nativeDirectoryInstanceAsync } from "./workspaceSyncBaseline";
import { bindWorkspaceLocation, findRegisteredWorkspaceRootAsync, findWorkspaceForEdit } from "./workspaceRegistry";
import { workspaceNomiDirAsync, workspaceProjectBackupFile, workspaceProjectFile } from "./workspacePaths";
import { restoredWorkspaceSnapshot } from "./workspaceRegistryRecovery";
import {
  normalizeWorkspaceProjectRecord,
  workspaceProjectRecordSchema,
  WorkspaceProjectIdentityUnavailableError,
  type RecentWorkspaceEntry,
  type WorkspaceProjectSource,
  type WorkspaceProjectRecordV2,
} from "./workspaceTypes";

type WorkspaceProjectDiagnosticStatus =
  | "ok"
  | "not-registered"
  | "missing-folder"
  | "missing-manifest"
  | "corrupt-manifest"
  | "id-mismatch";

export type WorkspaceProjectDiagnostic = {
  projectId: string;
  rootPath?: string;
  status: WorkspaceProjectDiagnosticStatus;
  recoverable: boolean;
  backupAvailable: boolean;
};

function readValidProjectRecord(filePath: string, projectId: string): WorkspaceProjectRecordV2 | null {
  if (!fs.existsSync(filePath)) return null;
  try {
    const parsed = workspaceProjectRecordSchema.safeParse(readJsonFile(filePath));
    if (!parsed.success || parsed.data.id !== projectId) return null;
    return normalizeWorkspaceProjectRecord(parsed.data);
  } catch {
    return null;
  }
}

export function diagnoseWorkspaceProject(projectId: string, deps: { settingsRoot: string }): WorkspaceProjectDiagnostic {
  const id = String(projectId || "").trim();
  const found = findWorkspaceForEdit(deps.settingsRoot, id)?.entry;
  const entry = found?.id === id ? found : null;
  if (!entry) return { projectId: id, status: "not-registered", recoverable: false, backupAvailable: false };
  const rootPath = entry.rootPath;
  if (entry.missing || !fs.existsSync(rootPath)) {
    return { projectId: id, rootPath, status: "missing-folder", recoverable: false, backupAvailable: false };
  }
  const backupAvailable = Boolean(readValidProjectRecord(workspaceProjectBackupFile(rootPath), id));
  const manifestPath = workspaceProjectFile(rootPath);
  if (!fs.existsSync(manifestPath)) {
    return { projectId: id, rootPath, status: "missing-manifest", recoverable: backupAvailable, backupAvailable };
  }
  try {
    const raw = readJsonFile(manifestPath);
    if (recoveryProjectIdDiffers(raw, id)) {
      return { projectId: id, rootPath, status: "id-mismatch", recoverable: false, backupAvailable };
    }
    if (!workspaceProjectRecordSchema.safeParse(raw).success) {
      return { projectId: id, rootPath, status: "corrupt-manifest", recoverable: backupAvailable, backupAvailable };
    }
    return { projectId: id, rootPath, status: "ok", recoverable: false, backupAvailable };
  } catch {
    return { projectId: id, rootPath, status: "corrupt-manifest", recoverable: backupAvailable, backupAvailable };
  }
}

export function recoverWorkspaceProject(projectId: string, deps: { settingsRoot: string }): WorkspaceProjectRecordV2 {
  const diagnostic = diagnoseWorkspaceProject(projectId, deps);
  if (!diagnostic.rootPath || !diagnostic.recoverable) {
    throw new Error(`Workspace project is not recoverable: ${projectId}`);
  }
  const recovered = recoverWorkspaceManifest(diagnostic.rootPath, projectId, Date.now());
  bindWorkspaceLocation(deps.settingsRoot, { id: recovered.id, name: recovered.name, rootPath: diagnostic.rootPath });
  return normalizeWorkspaceProjectRecord({ ...recovered, lastKnownRootPath: diagnostic.rootPath });
}

// 仅本次展示的目录凭据，不进入清单、备份或位置表。
export type WorkspaceReadRecord = WorkspaceProjectRecordV2 & { nativeDirectoryInstance?: string };

// 目录凭据只交给本机读者。项目归一化后再附加，避免写进随项目同步的清单。
export function openedInDirectory(record: WorkspaceProjectRecordV2, instance: string | undefined, current: string | undefined): WorkspaceReadRecord {
  if (instance && instance !== current) throw new Error("project_binding_stale");
  return instance ? { ...record, nativeDirectoryInstance: instance } : record;
}

export type WorkspaceProjectSummary = Omit<WorkspaceReadRecord, "payload"> & ProjectCardCover & {
  rootPath: string;
  missing: boolean;
  source: WorkspaceProjectSource;
  /**
   * 这一项的数据读不出来（不是暂时忙）：卡片置灰、不能打开，删除只解绑登记、不删盘。
   * outside-workspace = 项目数据经链接指向了项目文件夹外，按边界规则拒读；unreadable = 其余读不出来的情况。
   */
  unreadableReason?: WorkspaceProjectUnreadableReason;
};

type WorkspaceProjectUnreadableReason = "outside-workspace" | "unreadable";

function persistedProjectSource(entry: RecentWorkspaceEntry): WorkspaceProjectSource {
  return entry.source === "native" && entry.nativeRootPath ? "native" : "folder";
}

function withoutPayload(
  record: WorkspaceProjectRecordV2,
  rootPath: string,
  missing: boolean,
  source: WorkspaceProjectSource,
): WorkspaceProjectSummary {
  const { payload: _payload, ...summary } = record;
  return {
    ...summary,
    rootPath,
    missing,
    source,
  };
}

/** 仅快照不能直接使用时走这里。外来稿保持只读，媒体迁移只跟随本机已经确认的原始字节。 */
export async function readRegisteredManifestFallback(
  rootPath: string, settingsRoot: string, projectId: string, instance?: string,
) {
  const accepts = await canMigrateWorkspaceMedia(settingsRoot, projectId, rootPath);
  return readWorkspaceManifestAsync(rootPath, {
    projectId, settingsRoot,
    accepts,
    beforeCommit: async () => {
      if (await findRegisteredWorkspaceRootAsync(settingsRoot, projectId) !== rootPath
        || (instance && await nativeDirectoryInstanceAsync(rootPath) !== instance)) {
        throw new WorkspaceProjectIdentityUnavailableError("Workspace directory changed during media migration");
      }
    },
  });
}

export async function readWorkspaceProjectSummary(
  entry: RecentWorkspaceEntry & { verifiedInstance?: string },
  settingsRoot: string,
): Promise<WorkspaceProjectSummary> {
  const source = persistedProjectSource(entry);
  // 注册表里有、但清单读不出来 / 文件夹不在：用注册表里记的名字和最近打开时间兜一张卡，坏项目不从列表里消失。
  const registryCard = (missing: boolean): WorkspaceProjectSummary =>
    withoutPayload(
      normalizeWorkspaceProjectRecord({
        id: entry.id,
        name: entry.name,
        version: 2,
        createdAt: entry.lastOpenedAt,
        updatedAt: entry.lastOpenedAt,
        savedAt: entry.lastOpenedAt,
        revision: 0,
        lastKnownRootPath: entry.rootPath,
      }),
      entry.rootPath,
      missing,
      source,
    );
  // 每一项的读取错误只落在这一张卡上，绝不让一项拖垮整页（V-plibrary N2）：
  // 别的写者正锁着清单 = 暂时的，退回普通登记卡、下次刷新就好；其余读不出来 = 置灰卡，说清原因。
  let manifest: WorkspaceProjectRecordV2 | null;
  let instance: string | undefined;
  try {
    if (entry.missing) {
      // 目录身份失配也会标 missing。先只查 .nomi 本身的边界，不能把越界当成文件夹丢失。
      if (!(await workspaceNomiDirAsync(entry.rootPath))) return registryCard(true);
      const preview = await restoredWorkspaceSnapshot(settingsRoot, entry.id, entry.rootPath);
      return preview
        ? withoutPayload({ ...preview, lastKnownRootPath: entry.rootPath }, entry.rootPath, false, "folder")
        : registryCard(true);
    }
    // 列库时已验证过的目录实例只在这次读取中复用，绝不落进位置表。
    instance = entry.verifiedInstance ?? await nativeDirectoryInstanceAsync(entry.rootPath);
    manifest = (await readWorkspaceManifestSnapshotAsync(entry.rootPath))
      ?? await readRegisteredManifestFallback(entry.rootPath, settingsRoot, entry.id, instance);
  } catch (error) {
    if (error instanceof WorkspaceManifestLockBusyError) return registryCard(false);
    const unreadableReason: WorkspaceProjectUnreadableReason = isWorkspaceBoundaryError(error) ? "outside-workspace" : "unreadable";
    logWarn("workspace", "list-item-unreadable", { reason: unreadableReason }, error);
    return { ...registryCard(false), unreadableReason };
  }
  if (!manifest || manifest.id !== entry.id) return registryCard(false);
  const summary = withoutPayload({ ...manifest, lastKnownRootPath: entry.rootPath }, entry.rootPath, false, source);
  if (instance) {
    if (instance !== await nativeDirectoryInstanceAsync(entry.rootPath)) return registryCard(true);
    summary.nativeDirectoryInstance = instance;
  }
  return { ...summary, ...projectCardCover(manifest, coverWithoutDamage(manifest, entry.rootPath)) };
}
