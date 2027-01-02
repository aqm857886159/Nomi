import { projectCardCover, type ProjectCardCover } from "../shared/canvas/projectCoverDerive";
import { classifyBuildArtifactUrl } from "../shared/buildArtifactUrl";
import { readOnboardingDemoPreview } from "../onboarding/demoAssetSource";
import { withShotDialogueInPrompt } from "../shared/canvas/shotDialogueInPrompt";
import { logWarn } from "../logging/logger";
import { coverWithoutDamage, repairCanvasLogDamage } from "./canvasLogDamageRepair";
import { hasEverHadManifest, readLegacyProjectRecordSync, readLegacyProjectSnapshot } from "./legacyProjectSnapshot";
import { migrateLegacyProjectFolderAsync } from "./legacyProjectMigration";
import {
  isWorkspaceBoundaryError,
  readWorkspaceManifest,
  readWorkspaceManifestAsync,
  readWorkspaceManifestSnapshot,
  readWorkspaceManifestSnapshotAsync,
} from "./workspaceManifest";
import {
  canMigrateWorkspaceMedia,
  hasWorkspaceReadTarget,
  nativeDirectoryInstance,
  nativeDirectoryInstanceAsync,
  openedWorkspaceDirectoryInstance,
  readWorkspaceSyncBaseline,
  readWorkspaceSyncBaselineAsync,
  WorkspaceFolderChangedError,
} from "./workspaceSyncBaseline";
import {
  findRegisteredWorkspaceRootAsync,
  findWorkspaceForEdit,
} from "./workspaceRegistry";
import { workspaceNomiDirAsync } from "./workspacePaths";
import { restoredWorkspaceSnapshot } from "./workspaceRegistryRecovery";
import {
  normalizeWorkspaceProjectRecord,
  WorkspaceProjectIdentityUnavailableError,
  type RecentWorkspaceEntry,
  type WorkspaceProjectSource,
  type WorkspaceProjectRecordV2,
} from "./workspaceTypes";

export type WorkspaceRepositoryDeps = {
  settingsRoot: string;
  defaultProjectsRoot: string;
};

function findRecentEntry(projectId: string, deps: WorkspaceRepositoryDeps) {
  // 先按 id 找，再只探测目标目录。单项目读写不应同步等待库里其他盘，仍要求原 id 严格相等。
  const entry = findWorkspaceForEdit(deps.settingsRoot, projectId)?.entry;
  return entry?.id === projectId ? entry : null;
}

export function readManifestByPath(rootPath: string): WorkspaceProjectRecordV2 | null {
  // 同步查询没有发布授权。已有清单的媒体迁移只走异步打开的登记核验与提交。
  return readWorkspaceManifestSnapshot(rootPath)
    ?? (hasEverHadManifest(rootPath) ? readWorkspaceManifest(rootPath, { localizeEmbeddedMedia: false }) : null);
}

export function readWorkspaceProject(
  projectId: string,
  deps: WorkspaceRepositoryDeps,
): WorkspaceReadRecord | null {
  const entry = findRecentEntry(projectId, deps);
  if (!entry || entry.missing) {
    return null;
  }
  let instance: string | undefined;
  let baseline: ReturnType<typeof readWorkspaceSyncBaseline>;
  try {
    baseline = readWorkspaceSyncBaseline(deps.settingsRoot, projectId, entry.rootPath, "registered", value => { instance = value; });
  } catch (error) {
    // 只有只读快照证实登记指向另一项目，才是查无此项。同号副本或身份不明都不能降级为缺失。
    if (error instanceof WorkspaceFolderChangedError) {
      const other = readWorkspaceManifestSnapshot(entry.rootPath);
      if (other && other.id !== projectId) return null;
    }
    throw error;
  }
  instance ??= nativeDirectoryInstance(entry.rootPath);
  const manifest = readManifestByPath(entry.rootPath);
  if (!manifest) {
    if (baseline !== null) return null;
    const draft = readLegacyProjectRecordSync(entry.rootPath, projectId);
    if (!draft || findRecentEntry(projectId, deps)?.rootPath !== entry.rootPath
      || readWorkspaceSyncBaseline(deps.settingsRoot, projectId, entry.rootPath, "registered") !== null) return null;
    return openedRecord(draft, entry.rootPath);
  }
  if (manifest.id !== projectId) return null;
  const record = openedRecord(manifest, entry.rootPath);
  return openedInDirectory(record, instance, instance && nativeDirectoryInstance(entry.rootPath));
}

/** 只有打开项目这一条会继续重放日志，其他读取拿合并了台词的成品。读取不写盘。 */
export const openedRecord = (manifest: WorkspaceProjectRecordV2, rootPath: string, phase?: "before-replay"): WorkspaceProjectRecordV2 =>
  normalizeWorkspaceProjectRecord({ ...withShotDialogueInPrompt(repairCanvasLogDamage(manifest, rootPath), phase), lastKnownRootPath: rootPath });

async function readManifestOrMigrateLegacyAsync(
  rootPath: string, registered: { settingsRoot: string; projectId: string; instance?: string },
): Promise<WorkspaceReadRecord | null> {
  const manifest = await readWorkspaceManifestSnapshotAsync(rootPath);
  if (manifest) return manifest;
  if (hasEverHadManifest(rootPath)) {
    return await migrateLegacyProjectFolderAsync(rootPath, registered)
      ?? readRegisteredManifestFallback(rootPath, registered.settingsRoot, registered.projectId, registered.instance);
  }
  return migrateLegacyProjectFolderAsync(rootPath, registered);
}

export async function readWorkspaceProjectAsync(
  projectId: string,
  deps: { settingsRoot: string },
  phase?: "before-replay",
): Promise<WorkspaceReadRecord | null> {
  const rootPath = await findRegisteredWorkspaceRootAsync(deps.settingsRoot, projectId);
  if (!rootPath) return null;
  let instance: string | undefined;
  try {
    if (!await hasWorkspaceReadTarget(deps.settingsRoot, projectId, rootPath, value => { instance = value; })) return null;
  } catch (error) {
    if (!(error instanceof WorkspaceFolderChangedError)) throw error;
    const other = await readWorkspaceManifestSnapshotAsync(rootPath);
    if (other && other.id !== projectId) return null;
    if (error.code === "workspace_folder_changed") {
      const preview = await restoredWorkspaceSnapshot(deps.settingsRoot, projectId, rootPath);
      if (preview) return { ...withShotDialogueInPrompt(preview, phase), lastKnownRootPath: rootPath };
    }
    throw error;
  }
  instance ??= await nativeDirectoryInstanceAsync(rootPath);
  const openedBefore = instance ?? await openedWorkspaceDirectoryInstance(rootPath);
  const manifest = await readManifestOrMigrateLegacyAsync(rootPath, { settingsRoot: deps.settingsRoot, projectId, instance });
  if (!manifest || manifest.id !== projectId) {
    return null;
  }
  const opened = verifiedOpenedInstance(openedBefore, manifest.nativeDirectoryInstance);
  const record = openedRecord(manifest, rootPath, phase);
  return openedInDirectory(record, opened, opened && await openedWorkspaceDirectoryInstance(rootPath));
}

// 仅本次展示的目录凭据，不进入清单、备份或位置表。
export type WorkspaceReadRecord = WorkspaceProjectRecordV2 & { nativeDirectoryInstance?: string };

export function verifiedOpenedInstance(before: string | undefined, migrated: string | undefined): string | undefined {
  if (before && migrated !== undefined && before !== migrated) throw new Error("project_binding_stale");
  return before ?? migrated;
}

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
async function readRegisteredManifestFallback(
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

/** 老示例的封面直接用随包原图，只有真正打开时才把图片拷进项目。 */
async function previewImage(url: string): Promise<string> {
  const artifact = classifyBuildArtifactUrl(url);
  if (artifact?.kind !== "onboarding-demo") return url;
  return await readOnboardingDemoPreview(artifact.fileName) ?? url;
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
  // 只取快照，刷新列表不拿项目写锁，也不触发打开时的迁移。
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
    manifest = await readWorkspaceManifestSnapshotAsync(entry.rootPath, "library");
    if (!manifest && !hasEverHadManifest(entry.rootPath)
      && await readWorkspaceSyncBaselineAsync(settingsRoot, entry.id, entry.rootPath) === null) {
      const draft = await readLegacyProjectSnapshot(entry.rootPath, entry.id);
      return draft ? { ...draft, rootPath: entry.rootPath, missing: false, source } : registryCard(false);
    }
  } catch (error) {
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
  const cover = coverWithoutDamage(manifest, entry.rootPath);
  const imageUrls = await Promise.all(cover.imageUrls.map(previewImage));
  return { ...summary, ...projectCardCover(manifest, { ...cover, imageUrls }) };
}
