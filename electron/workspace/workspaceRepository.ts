import { PROJECT_DELETE_STATE_CHANGED_ERROR_NAME } from "../shared/projectDeleteIntent";
import {
  isProjectRenameNoop, projectSaveRequestSchema,
  type ProjectContentCommand, type ProjectRenameCommand, type ProjectRenameReceipt,
  type ProjectSaveCommand, type ProjectViewportsCommand,
} from "../shared/contracts/projectSave";
import { keepOriginalProjectFile, stageWorkspaceWrite, type RenameTicket, type WorkspaceWrite, type WorkspaceWriteResult } from "./workspaceProjectWrite";
import { withShotDialogueInPrompt } from "../shared/canvas/shotDialogueInPrompt";
import { availableProjectName } from "../shared/projectNaming";
import { openedInDirectory, readRegisteredManifestFallback, readWorkspaceProjectSummary, type WorkspaceProjectSummary, type WorkspaceReadRecord } from "./workspaceProjectSummary";
import { sameProjectAgentBinding, type ProjectBinding } from "../shared/projectBinding";
import fs from "node:fs";
import crypto from "node:crypto";
import path from "node:path";
import pLimit from "p-limit";
import { readJsonFile } from "../jsonFile";
import { inputPayload, workspaceCreateInitInput } from "./workspaceManifestInit";
import { legacyProjectFile, hasLegacyProjectFileAsync, migrateLegacyProjectFolder, migrateLegacyProjectFolderAsync } from "./legacyProjectMigration";
import {
  hasWorkspaceManifest,
  initializeWorkspace,
  initializeWorkspaceAsync,
  readWorkspaceManifest,
  readWorkspaceManifestSnapshot,
  readWorkspaceManifestSnapshotAsync,
  recoverWorkspaceManifest,
  recoveryProjectIdDiffers,
  withWorkspaceManifestStagedMutation,
} from "./workspaceManifest";
import {
  assertWorkspaceFolderBindable,
  assertWorkspaceFolderBindableAsync,
  backfillWorkspaceOrigins,
  bindWorkspaceLocation,
  bindWorkspaceLocationAsync,
  findRecentWorkspace,
  findWorkspaceForEdit,
  findRegisteredWorkspaceRootAsync,
  registeredProjectNames,
  listRecentWorkspacesAsync,
  readWorkspaceFolderProjectId,
  removeWorkspaceReference,
} from "./workspaceRegistry";
import {
  normalizeWorkspaceProjectRecord,
  workspaceProjectRecordSchema,
  type WorkspaceOrigin,
  type WorkspaceProjectRecordV2,
} from "./workspaceTypes";
import { workspaceFileStamp, workspaceProjectBackupFile, workspaceProjectFile } from "./workspacePaths";
import { repairCanvasLogDamage } from "./canvasLogDamageRepair";
import {
  drainWorkspaceSyncBaselines, hasWorkspaceReadTarget, nativeDirectoryInstance, nativeDirectoryInstanceAsync, readWorkspaceSyncBaseline,
  readWorkspaceSyncBaselineAsync, WorkspaceFolderChangedError, writeWorkspaceSyncBaseline, writeWorkspaceSyncBaselineAsync,
} from "./workspaceSyncBaseline";
import { WorkspaceManifestLockBusyError, releaseWorkspaceManifestLock, tryAcquireWorkspaceManifestLock } from "./workspaceManifestLock";
import { nativeTrashReceipt } from "./workspaceTrashReceipt";
import { restoredWorkspaceSnapshot } from "./workspaceRegistryRecovery";
import type { WorkspaceConflictNotice } from "../shared/workspaceSyncContracts";

export type WorkspaceRepositoryDeps = {
  settingsRoot: string;
  defaultProjectsRoot: string;
};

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

export function diagnoseWorkspaceProject(projectId: string, deps: WorkspaceRepositoryDeps): WorkspaceProjectDiagnostic {
  const id = String(projectId || "").trim();
  const entry = findRecentEntry(id, deps);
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

export function recoverWorkspaceProject(projectId: string, deps: WorkspaceRepositoryDeps): WorkspaceProjectRecordV2 {
  const diagnostic = diagnoseWorkspaceProject(projectId, deps);
  if (!diagnostic.rootPath || !diagnostic.recoverable) {
    throw new Error(`Workspace project is not recoverable: ${projectId}`);
  }
  const recovered = recoverWorkspaceManifest(diagnostic.rootPath, projectId, Date.now());
  bindWorkspaceLocation(deps.settingsRoot, { id: recovered.id, name: recovered.name, rootPath: diagnostic.rootPath });
  return normalizeWorkspaceProjectRecord({ ...recovered, lastKnownRootPath: diagnostic.rootPath });
}



export type { WorkspaceProjectSummary };

function hasLegacyProjectFile(rootPath: string): boolean {
  try {
    const filePath = legacyProjectFile(rootPath);
    return fs.existsSync(filePath) && fs.statSync(filePath).isFile();
  } catch {
    return false;
  }
}

function findRecentEntry(projectId: string, deps: WorkspaceRepositoryDeps) {
  // 先按 id 找，再只探测目标目录。单项目读写不应同步等待库里其他盘，仍要求原 id 严格相等。
  const entry = findWorkspaceForEdit(deps.settingsRoot, projectId)?.entry;
  return entry?.id === projectId ? entry : null;
}

function readManifestOrMigrateLegacy(rootPath: string): WorkspaceProjectRecordV2 | null {
  // 同步查询没有发布授权。已有清单的媒体迁移只走异步打开的登记核验与提交。
  const manifest = readWorkspaceManifestSnapshot(rootPath) ?? readWorkspaceManifest(rootPath, { localizeEmbeddedMedia: false });
  if (manifest) return manifest;
  if (!hasLegacyProjectFile(rootPath)) return null;
  return migrateLegacyProjectFolder(rootPath);
}

async function readManifestOrMigrateLegacyAsync(
  rootPath: string, registered: { settingsRoot: string; projectId: string; instance?: string },
): Promise<WorkspaceProjectRecordV2 | null> {
  const manifest = (await readWorkspaceManifestSnapshotAsync(rootPath))
    ?? await readRegisteredManifestFallback(rootPath, registered.settingsRoot, registered.projectId, registered.instance);
  if (manifest) return manifest;
  if (!(await hasLegacyProjectFileAsync(rootPath))) return null;
  return migrateLegacyProjectFolderAsync(rootPath);
}

function resolveFallbackOrigin(rootPath: string, defaultProjectsRoot: string): WorkspaceOrigin {
  const defaultRoot = path.resolve(defaultProjectsRoot);
  return rootPath !== defaultRoot && rootPath.startsWith(`${defaultRoot}${path.sep}`)
    ? { source: "native", nativeRootPath: defaultRoot }
    : { source: "folder" };
}

export function createWorkspaceProject(
  input: { rootPath: string; record: unknown; origin?: WorkspaceOrigin },
  deps: WorkspaceRepositoryDeps,
): WorkspaceReadRecord {
  const selectedRoot = path.resolve(input.rootPath);
  // 已经是项目的文件夹（改名 / 挪走后重开、或复制出来的副本）：往里写任何东西之前先核，撞上还在的原件就拒绝，
  // 两个文件夹都不碰（收敛单不变量 ⑤）。
  const existingId = readWorkspaceFolderProjectId(selectedRoot);
  const initial = workspaceCreateInitInput(input.record);
  if (initial.autoName && initial.name) initial.name = availableProjectName(initial.name, registeredProjectNames(deps.settingsRoot));
  const rootPath = assertWorkspaceFolderBindable(deps.settingsRoot, existingId
    ? { id: existingId, name: "", rootPath: selectedRoot }
    : { id: null, requestedId: initial.id }) ?? selectedRoot;
  const claim = existingId ?? initial.id;
  const prior = claim ? readWorkspaceSyncBaseline(deps.settingsRoot, claim, rootPath) : null;
  if (!existingId && prior) throw new Error("Workspace id is already registered");
  const observed = existingId ? nativeDirectoryInstance(rootPath) : undefined;
  let nativeInstance: string | undefined;
  const initialized = initializeWorkspace(rootPath, { ...initial, onFresh: () => {
    if (input.origin?.source === "folder" || (input.origin?.source === "native" && path.dirname(rootPath) === input.origin.nativeRootPath)) {
      nativeInstance = nativeDirectoryInstance(rootPath);
    }
  } });
  const record = normalizeWorkspaceProjectRecord(initialized);
  const opened = observed ?? nativeInstance;
  const fallbackOrigin = resolveFallbackOrigin(rootPath, deps.defaultProjectsRoot);
  // 登记的是用户这次打开 / 新建的目录，不是清单里创建时写下的 lastKnownRootPath（改名 / 挪走后它就是旧路径）。
  bindWorkspaceLocation(deps.settingsRoot, { id: record.id, name: record.name, rootPath, origin: input.origin ?? fallbackOrigin });
  const manifestPath = workspaceProjectFile(rootPath);
  if (!prior && fs.existsSync(manifestPath)) {
    const contentHash = crypto.createHash("sha256").update(fs.readFileSync(manifestPath)).digest("hex");
    writeWorkspaceSyncBaseline(deps.settingsRoot, record.id, { rootPath, revision: record.revision, contentHash, nativeInstance: opened });
  }
  return openedInDirectory(normalizeWorkspaceProjectRecord({ ...record, lastKnownRootPath: rootPath }), opened, opened && nativeDirectoryInstance(rootPath));
}

export async function createWorkspaceProjectAsync(
  input: { rootPath: string; record: unknown; origin?: WorkspaceOrigin },
  deps: WorkspaceRepositoryDeps,
): Promise<WorkspaceReadRecord> {
  return trackWorkspaceWrite((async () => {
    const selectedRoot = path.resolve(input.rootPath);
    // 桌面默认新建的随机目录通常还不存在。只有确实不存在才跳过三处旧清单探测。
    const target = await fs.promises.lstat(selectedRoot).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "ENOENT") throw error;
      return null;
    });
    const existingId = target ? readWorkspaceFolderProjectId(selectedRoot) : null;
    const initial = workspaceCreateInitInput(input.record);
    const { names, registeredRoot } = await assertWorkspaceFolderBindableAsync(deps.settingsRoot, existingId
      ? { id: existingId, name: "", rootPath: selectedRoot }
      : { id: null, requestedId: initial.id });
    const rootPath = registeredRoot ?? selectedRoot;
    if (initial.autoName && initial.name) initial.name = availableProjectName(initial.name, names);
    const claim = existingId ?? initial.id;
    const prior = claim ? await readWorkspaceSyncBaselineAsync(deps.settingsRoot, claim, rootPath) : null;
    if (!existingId && prior) throw new Error("Workspace id is already registered");
    const observed = existingId ? await nativeDirectoryInstanceAsync(rootPath) : undefined;
    let instance: Promise<string | undefined> | undefined;
    const initialized = await initializeWorkspaceAsync(rootPath, { ...initial, onFresh: () => {
      if (input.origin?.source === "folder" || (input.origin?.source === "native" && path.dirname(rootPath) === input.origin.nativeRootPath)) {
        instance = nativeDirectoryInstanceAsync(rootPath);
      }
    } });
    const record = normalizeWorkspaceProjectRecord(initialized);
    const opened = observed ?? await instance;
    const fallbackOrigin = resolveFallbackOrigin(rootPath, deps.defaultProjectsRoot);
    await bindWorkspaceLocationAsync(deps.settingsRoot, { id: record.id, name: record.name, rootPath, origin: input.origin ?? fallbackOrigin });
    const manifestPath = workspaceProjectFile(rootPath);
    const bytes = await fs.promises.readFile(manifestPath).catch((error: NodeJS.ErrnoException) => {
      if (error?.code !== "ENOENT") throw error;
      return null;
    });
    if (bytes !== null) {
      const contentHash = crypto.createHash("sha256").update(bytes).digest("hex");
      const createdStamp = manifestStamp(rootPath);
      rememberResolvedProjectDir(resolvedProjectDirKey(record.id, deps), rootPath, createdStamp, record);
      if (!prior) await writeWorkspaceSyncBaselineAsync(deps.settingsRoot, record.id, {
        rootPath, revision: record.revision, contentHash, nativeInstance: opened,
      }, { created: true });
    }
    return openedInDirectory(normalizeWorkspaceProjectRecord({ ...record, lastKnownRootPath: rootPath }), opened, opened && await nativeDirectoryInstanceAsync(rootPath));
  })());
}

/** 项目库一次列举里，同时在飞的盘读个数上限（线程池默认 4 个线程，再多只是排队、还会和别的读盘抢）。 */
export const WORKSPACE_LIST_IO_CONCURRENCY = 6;

/**
 * 列出全部已登记项目的摘要（项目库的唯一读面，**异步**：清单快照、文件夹在不在都走线程池，
 * 限并发读，列举期间主进程事件循环照常转——此前是同步一口气扫完，41 个项目约占主进程 340–480ms，
 * 保存 / 生成事件 / 别的 IPC 全在后面排队）。
 * 例外：快照读不出来（含内嵌 data URL 需要加锁瘦身、构建产物地址需要迁移）的那一个项目仍走加锁异步读，
 * 它是项目自己的一次性修复，不是每次列表的常态成本。
 */
export async function listWorkspaceProjects(deps: WorkspaceRepositoryDeps): Promise<WorkspaceProjectSummary[]> {
  backfillWorkspaceOrigins(deps.settingsRoot, deps.defaultProjectsRoot);
  const limit = pLimit(WORKSPACE_LIST_IO_CONCURRENCY);
  const entries = await listRecentWorkspacesAsync(deps.settingsRoot, limit);
  const summaries = await Promise.all(
    entries.map((entry) => limit(() => readWorkspaceProjectSummary(entry, deps.settingsRoot))),
  );
  // 读面只给事实、不做展示上的取舍：所有登记过的项目都在（V-plibrary2 r3，用户 2026-10-22 拍板 B）。
  // 项目库页面、全部项目素材、MCP 项目列表、工作流来源名、走查都读这一份，都默认「列表 = 所有登记过的项目」；
  // 曾在这里藏「零编辑空白草稿」，刚新建、还没保存的项目就从 MCP 与走查的列表里消失了。
  // 列表也不删任何东西（N1：回收挂在列举上会和排队中的保存并发，删掉用户刚保存的草稿）。
  return summaries;
}

/** 只有打开项目这一条会继续重放日志，其他读取拿合并了台词的成品。读取不写盘。 */
const openedRecord = (manifest: WorkspaceProjectRecordV2, rootPath: string, phase?: "before-replay"): WorkspaceProjectRecordV2 =>
  normalizeWorkspaceProjectRecord({ ...withShotDialogueInPrompt(repairCanvasLogDamage(manifest, rootPath), phase), lastKnownRootPath: rootPath });

export function readWorkspaceProject(
  projectId: string,
  deps: WorkspaceRepositoryDeps,
): WorkspaceReadRecord | null {
  const entry = findRecentEntry(projectId, deps);
  if (!entry || entry.missing) {
    return null;
  }
  let instance: string | undefined;
  try {
    readWorkspaceSyncBaseline(deps.settingsRoot, projectId, entry.rootPath, "registered", value => { instance = value; });
  } catch (error) {
    // 只有只读快照证实登记指向另一项目，才是查无此项。同号副本或身份不明都不能降级为缺失。
    if (error instanceof WorkspaceFolderChangedError) {
      const other = readWorkspaceManifestSnapshot(entry.rootPath);
      if (other && other.id !== projectId) return null;
    }
    throw error;
  }
  instance ??= nativeDirectoryInstance(entry.rootPath);
  const manifest = readManifestOrMigrateLegacy(entry.rootPath);
  if (!manifest || manifest.id !== projectId) {
    return null;
  }
  const record = openedRecord(manifest, entry.rootPath);
  return openedInDirectory(record, instance, instance && nativeDirectoryInstance(entry.rootPath));
}

export async function readWorkspaceProjectAsync(
  projectId: string,
  deps: Pick<WorkspaceRepositoryDeps, "settingsRoot">,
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
  const manifest = await readManifestOrMigrateLegacyAsync(rootPath, { settingsRoot: deps.settingsRoot, projectId, instance });
  if (!manifest || manifest.id !== projectId) {
    return null;
  }
  const record = openedRecord(manifest, rootPath, phase);
  return openedInDirectory(record, instance, instance && await nativeDirectoryInstanceAsync(rootPath));
}

const projectSaveLimits = new Map<string, ReturnType<typeof pLimit>>();
const pendingWorkspaceWrites = new Set<Promise<void>>();
// A copy can survive a failed publish. Only retry its notice if the next save
// verifies the same bytes in the same project and folder. Reopens use the library.
const pendingConflictNotices = new Set<string>();

function trackWorkspaceWrite<T>(promise: Promise<T>): Promise<T> {
  const settled = promise.then(() => undefined, () => undefined);
  pendingWorkspaceWrites.add(settled);
  void settled.finally(() => {
    pendingWorkspaceWrites.delete(settled);
  });
  return promise;
}

/**
 * 一个项目的写盘队列。排进去和登记「有写盘没完」都在调用这一拍里同步完成，中间没有 await：
 * drainWorkspacePersistenceWrites 因此等得到每一笔已经排队的写（打开项目的读盘靠它）。
 */
export function enqueueProjectWrite<T>(projectId: string, deps: WorkspaceRepositoryDeps, operation: () => Promise<T>): Promise<T> {
  const key = resolvedProjectDirKey(projectId, deps);
  const limit = projectSaveLimits.get(key) ?? pLimit(1);
  projectSaveLimits.set(key, limit);
  return trackWorkspaceWrite(limit(operation).finally(() => {
    if (projectSaveLimits.get(key) === limit && limit.activeCount === 0 && limit.pendingCount === 0) {
      projectSaveLimits.delete(key);
    }
  }));
}

/**
 * Waits for every in-flight workspace project save/create and sync-baseline update
 * to settle on disk before process teardown exits, preventing a committed manifest
 * revision from outrunning its baseline record across cold restarts.
 */
export async function drainWorkspacePersistenceWrites(): Promise<void> {
  while (pendingWorkspaceWrites.size > 0) {
    await Promise.allSettled([...pendingWorkspaceWrites]);
  }
  await drainWorkspaceSyncBaselines();
}

type WorkspaceSaveRecord = WorkspaceProjectRecordV2 & WorkspaceConflictNotice;

export function saveWorkspaceProject(
  projectId: string, command: ProjectRenameCommand, deps: WorkspaceRepositoryDeps, submitted?: ReturnType<typeof findWorkspaceForEdit>,
): Promise<ProjectRenameReceipt | null>;
export function saveWorkspaceProject(
  projectId: string, command: ProjectContentCommand | ProjectViewportsCommand, deps: WorkspaceRepositoryDeps, submitted?: ReturnType<typeof findWorkspaceForEdit>,
): Promise<WorkspaceSaveRecord>;
export function saveWorkspaceProject(
  projectId: string, command: ProjectSaveCommand, deps: WorkspaceRepositoryDeps, submitted?: ReturnType<typeof findWorkspaceForEdit>,
): Promise<WorkspaceSaveRecord | ProjectRenameReceipt | null>;
export async function saveWorkspaceProject(
  projectId: string, input: ProjectSaveCommand, deps: WorkspaceRepositoryDeps,
  submitted = findWorkspaceForEdit(deps.settingsRoot, projectId),
): Promise<WorkspaceSaveRecord | ProjectRenameReceipt | null> {
  const [, command] = projectSaveRequestSchema.parse([projectId, input]);
  if (command.kind === "rename" && isProjectRenameNoop(command)) return null;
  if (command.expectedRootPath !== undefined && command.expectedRootPath !== submitted?.entry.rootPath) throw new Error("project_binding_stale");
  const saved = await writeWorkspaceProject(projectId, command, deps, submitted);
  if (!saved) throw new Error("project_binding_stale");
  if (command.kind === "rename") return saved.receipt ?? null;
  return saved.record;
}

/** 内部写者只给锁内变化，保留节点交回、视角和不改时的原有返回值。 */
export async function updateWorkspaceProject(
  projectId: string,
  change: (existing: WorkspaceProjectRecordV2) => unknown,
  deps: WorkspaceRepositoryDeps,
  kind: "content" | "viewports" = "content",
  beforeWrite?: (rootPath: string) => Promise<void>,
  submitted = findWorkspaceForEdit(deps.settingsRoot, projectId),
  onCommitted?: (before: WorkspaceProjectRecordV2, after: WorkspaceProjectRecordV2) => void,
): Promise<(WorkspaceProjectRecordV2 & WorkspaceConflictNotice) | null> {
  const saved = await writeWorkspaceProject(projectId, {
    kind: "update", intent: kind, beforeWrite,
    change: (current) => {
      const result = change(current);
      return result === null ? null : { payload: inputPayload(result) };
    },
  }, deps, submitted);
  if (saved?.committed) onCommitted?.(saved.committed.before, saved.committed.after);
  return saved?.record ?? null;
}

function writeWorkspaceProject(
  projectId: string, command: WorkspaceWrite, deps: WorkspaceRepositoryDeps, submitted: ReturnType<typeof findWorkspaceForEdit>,
): Promise<{
  record: WorkspaceSaveRecord;
  receipt?: ProjectRenameReceipt;
  committed?: { before: WorkspaceProjectRecordV2; after: WorkspaceProjectRecordV2 };
} | null> {
  // 同项目已有写入时，旧库可能尚无持久化目录凭据。交给队列前锁定这一次看见的目录。
  const submittedRoot = submitted?.entry.rootPath;
  // 入队时看到的目录不能覆盖窗口打开或卡片列出时的凭据。锁内还会再验同一实体。
  const opened = command.kind === "update" ? undefined : command.expectedRootInstance;
  if (opened && submitted?.instance && opened !== submitted.instance) throw new Error("project_binding_stale");
  let instance = opened ?? submitted?.instance;
  if (submitted && !submitted.entry.missing && !instance && projectSaveLimits.has(resolvedProjectDirKey(projectId, deps))) {
    instance = nativeDirectoryInstance(submitted.entry.rootPath);
    if (!instance) throw new Error("project_binding_stale");
  }
  return enqueueProjectWrite(projectId, deps, async () => {
    const copies = new Set<string>();
    const entry = findRecentEntry(projectId, deps);
    if (!entry) return null;
    if (submittedRoot !== entry.rootPath || (submitted?.entry.missing && !entry.missing)) throw new Error("project_binding_stale");
    if (entry.missing) {
      if (command.kind === "content" || command.kind === "viewports") {
        await fs.promises.access(entry.rootPath).catch((error: NodeJS.ErrnoException) => {
          if (error.code === "ENOENT") throw Object.assign(new Error("Workspace project not found"), { code: error.code });
          throw error;
        });
      }
      return null;
    }
    const { rootPath } = entry;
    const key = resolvedProjectDirKey(projectId, deps);
    const noticeKey = (hash: string) => `${key}\u0000${rootPath}\u0000${hash}`;
    const kind = command.kind === "update" ? command.intent : command.kind;
    const checkInstance = () => readWorkspaceSyncBaselineAsync(deps.settingsRoot, projectId, rootPath);
    await checkInstance();
    if (opened && await findRegisteredWorkspaceRootAsync(deps.settingsRoot, projectId, opened) !== rootPath) {
      throw new Error("project_binding_stale");
    }
    // 改名不是打开，不能借它把根目录旧稿迁移成新版。
    if (!hasWorkspaceManifest(rootPath)) {
      if (kind === "rename") throw new Error("project_binding_stale");
      // 迁移本身会建目录、写清单。排队时看见的原件必须在迁移前就核对，不能等到正文提交。
      if (!opened && await findRegisteredWorkspaceRootAsync(deps.settingsRoot, projectId, instance) !== rootPath) {
        throw new Error("project_binding_stale");
      }
      await readManifestOrMigrateLegacyAsync(rootPath, { settingsRoot: deps.settingsRoot, projectId, instance });
    }
    let registrationPending = false;
    let publishedStamp: string | null = null;
    const outcome = await withWorkspaceManifestStagedMutation<WorkspaceWriteResult | null>(
      rootPath, context => stageWorkspaceWrite(context, projectId, rootPath, command, resolvedProjectDirs.get(key)?.ticket), {}, {
        localizeEmbeddedMedia: kind === "content",
        sync: {
          settingsRoot: deps.settingsRoot, rootPath, kind,
          expectedFingerprint: command.kind === "rename" ? command.undoOf?.fingerprint : undefined,
          registered: (confirmed) => {
            registrationPending = !confirmed;
            if (kind === "rename") publishedStamp = manifestStamp(rootPath);
          },
          retained: kind === "rename" ? undefined : (hash, created) => {
            const notice = noticeKey(hash);
            if (created) pendingConflictNotices.add(notice);
            if (pendingConflictNotices.has(notice)) copies.add(hash);
          },
          beforeCommit: async () => {
            const [root] = await Promise.all([findRegisteredWorkspaceRootAsync(deps.settingsRoot, projectId, instance), checkInstance()]);
            if (root !== rootPath) throw new Error("project_binding_stale");
            if (command.kind === "rename" && command.expectedInstance !== undefined
              && await nativeDirectoryInstanceAsync(rootPath) !== command.expectedInstance) throw new Error("project_binding_stale");
            if (command.kind === "content") await keepOriginalProjectFile(rootPath, command.keepOriginal);
            if (command.kind === "update") await command.beforeWrite?.(rootPath);
          },
        },
      },
    );
    if (!outcome) return null;
    if (!outcome.written) {
      return { record: normalizeWorkspaceProjectRecord({ ...outcome.existing, lastKnownRootPath: rootPath }) };
    }
    const { written, receipt } = outcome;
    const savedStamp = receipt ? publishedStamp : manifestStamp(rootPath);
    if (receipt && (!savedStamp || savedStamp !== manifestStamp(rootPath))) registrationPending = true;
    if ((!receipt || !registrationPending) && (entry.name !== written.name || path.resolve(rootPath) !== rootPath)) {
      try {
        const entries = await bindWorkspaceLocationAsync(deps.settingsRoot, { id: written.id, name: written.name, rootPath }, entry);
        if (receipt && !entries.some(row => row.id === written.id && row.rootPath === rootPath && row.name === written.name)) {
          registrationPending = true;
        }
      } catch (error) {
        if (!receipt) throw error;
        registrationPending = true;
      }
    }
    for (const hash of copies) pendingConflictNotices.delete(noticeKey(hash));
    if (receipt && savedStamp !== manifestStamp(rootPath)) registrationPending = true;
    const verified = receipt && registrationPending ? { ...receipt, registrationPending: true as const } : receipt;
    const ticket = receipt && !registrationPending && command.kind === "rename" && !command.undoOf ? {
      operationId: receipt.operationId, revision: receipt.revision, previousName: receipt.previousName, fingerprint: receipt.fingerprint,
    } : undefined;
    rememberResolvedProjectDir(key, rootPath, savedStamp, written, ticket);
    const record = outcome.keptDialogue ? withShotDialogueInPrompt(written) : written;
    return {
      record: copies.size ? { ...record, syncConflictIds: [...copies] } : record,
      receipt: verified,
      committed: { before: outcome.existing, after: written },
    };
  });
}

/**
 * 删除一个 workspace 项目（⑭，用户 2026-10-22 拍板：进系统回收站、可以恢复，绝不永久删除）。
 * - native（创建时默认根内的 Nomi 原生项目）→ 整个文件夹交给 `moveToTrash`（electron/projects/projectTrash.ts 的系统回收站），
 *   **成功并核过原路径不在了才解绑登记**；进不了回收站就原样抛出，登记和文件都不动。
 * - folder（用户用「打开文件夹」绑定的外部目录）→ **绝不碰用户的文件**，只解绑库引用，deleted:false。
 * 双重边界防误删用户目录：必须解析出真实目录、source 判 native、且严格位于默认根之下（非根本身）。
 * workspace 层不 import electron：回收站由调用方注入（主进程传 shell.trashItem 的那一份）。
 */
export async function deleteWorkspaceProject(
  projectId: string,
  deps: WorkspaceRepositoryDeps,
  moveToTrash: (folder: string) => Promise<void>,
): Promise<{ id: string; deleted: boolean }> {
  backfillWorkspaceOrigins(deps.settingsRoot, deps.defaultProjectsRoot);
  const entry = findRecentWorkspace(deps.settingsRoot, projectId);
  const dir = resolveWorkspaceProjectDir(projectId, deps); // 解析必须在解绑引用之前
  const resolved = dir ? path.resolve(dir) : null;
  const nativeRoot = entry?.source === "native" && entry.nativeRootPath ? path.resolve(entry.nativeRootPath) : null;
  const isNative = Boolean(resolved && nativeRoot && resolved !== nativeRoot && resolved.startsWith(`${nativeRoot}${path.sep}`));
  if (!resolved || !isNative) {
    await removeWorkspaceReference(deps.settingsRoot, projectId, undefined, { observed: entry }); // 外部文件夹 / 解析不出：只解绑，不碰用户内容
    return { id: projectId, deleted: false };
  }
  // Capturing recovery evidence yields to other opens and file replacements. Reuse the manifest
  // identity already checked by resolveWorkspaceProjectDir before handing a path to the OS.
  const selected = resolvedProjectDirs.get(resolvedProjectDirKey(projectId, deps))?.manifestStamp;
  const receipt = entry && entry.rootPath === resolved
    ? await nativeTrashReceipt(deps.settingsRoot, entry, deps.defaultProjectsRoot) : undefined;
  const live = findRecentWorkspace(deps.settingsRoot, projectId);
  if (!selected || selected !== manifestStamp(resolved) || !live || live.rootPath !== resolved
    || live.source !== "native" || live.nativeRootPath !== entry?.nativeRootPath) {
    throw Object.assign(new Error(`${PROJECT_DELETE_STATE_CHANGED_ERROR_NAME}: project changed before trash; refresh and confirm again`),
      { name: PROJECT_DELETE_STATE_CHANGED_ERROR_NAME });
  }
  // 别的写者此刻正锁着这个项目（另一个 Nomi 窗口 / 另一台电脑经同步盘）：照常报「正被别处占用」，不删。
  // 这一步只拿来探「别处占用」，所以**只把 WorkspaceManifestLockBusyError 往外抛**：取锁 / 放锁碰到别的错（只读卷、没权限写
  // .nomi：EROFS / EACCES / EPERM…）不是占用，往外抛会绕过回收站那一步的分类，界面把真原因说成「可能有别的程序正占用它的
  // 文件夹」（V-library-trash 建议 1，真只读卷实测）。这里吞掉，让 moveToTrash 去试、去报真原因（进不了就抛，登记不摘、文件不动）。
  try {
    releaseWorkspaceManifestLock(tryAcquireWorkspaceManifestLock(resolved));
  } catch (error) {
    if (error instanceof WorkspaceManifestLockBusyError) throw error;
  }
  await moveToTrash(resolved); // 失败就抛：登记不摘、文件不动
  await removeWorkspaceReference(deps.settingsRoot, projectId, receipt, { observed: entry, movedToTrash: true });
  return { id: projectId, deleted: true };
}

/**
 * 「这个编号的项目在哪个目录」认过一次就记住，之后不再整读、解析项目文件（生成落地时每张图要问十几次，60 图的项目文件
 * 每次 0.2MB+，8 张同时落地主进程停住近 1 秒，2026-11-12）。记住的是凭据，不是结论：每次照旧读登记，
 * 再 stat 一次项目文件，两样都对得上才直接回登记里现在的目录——
 *   · 登记删了 → 回 null；改指别的目录 → 回的就是登记里现在的目录，凭据里不存目录；
 *   · 目录不在了 → stat 失败 → 重认 → 回 null；
 *   · 目录还在、里面的项目文件被换了（复制、同步盘、别的程序改写）→ stat（含设备号和 inode）对不上，重认，编号不对照旧回 null。
 * 本进程自己保存项目（`saveWorkspaceProject`）写完就地换凭据，所以保存不会让下一次解析重读。
 */
type ResolvedProjectDir = { manifestStamp: string; label?: ProjectBinding & { name: string }; ticket?: RenameTicket };
const resolvedProjectDirs = new Map<string, ResolvedProjectDir>();
/** 找目录时真去读项目文件的次数（测试看它涨没涨；按 fd 读的 fs spy 会恒空，不能拿它数）。 */
let projectDirManifestReads = 0;
/** @internal 只给测试用 */
export function __projectDirManifestReadsForTests(): number {
  return projectDirManifestReads;
}

function resolvedProjectDirKey(projectId: string, deps: Pick<WorkspaceRepositoryDeps, "settingsRoot">): string {
  return `${path.resolve(deps.settingsRoot)}\u0000${projectId}`;
}

function manifestStamp(rootPath: string): string | null {
  try {
    const stat = fs.statSync(workspaceProjectFile(rootPath), { bigint: true });
    return workspaceFileStamp(stat);
  } catch {
    return null;
  }
}

/** 认过编号之后记凭据：读之前和读之后 stat 一致才记（读的当口文件被换了就不记，下次再认）。 */
function rememberResolvedProjectDir(key: string, rootPath: string, stampBeforeRead: string | null, record: WorkspaceProjectRecordV2, ticket?: RenameTicket): void {
  const stamp = manifestStamp(rootPath);
  if (!stamp || stamp !== stampBeforeRead) {
    resolvedProjectDirs.delete(key);
    return;
  }
  const { id: projectId, immutableProjectUuid, projectGeneration, name } = record;
  const label = immutableProjectUuid && projectGeneration ? { projectId, immutableProjectUuid, projectGeneration, name } : undefined;
  resolvedProjectDirs.set(key, { manifestStamp: stamp, label, ticket });
}

/** 只给刚完成目录核验的回执取当时的清单名；不查盘、不以名称或编号推断身份，不能用来授权。 */
export function resolvedWorkspaceProjectName(binding: ProjectBinding, deps: Pick<WorkspaceRepositoryDeps, "settingsRoot">): string | null {
  const label = resolvedProjectDirs.get(resolvedProjectDirKey(binding.projectId, deps))?.label;
  return label && sameProjectAgentBinding(label, binding) ? label.name.trim() || null : null;
}

export function resolveWorkspaceProjectDir(projectId: string, deps: WorkspaceRepositoryDeps): string | null {
  const key = resolvedProjectDirKey(projectId, deps);
  const entry = findRecentEntry(projectId, deps);
  if (!entry || entry.missing) {
    resolvedProjectDirs.delete(key);
    return null;
  }
  const stamp = manifestStamp(entry.rootPath);
  const known = resolvedProjectDirs.get(key);
  if (known && stamp && known.manifestStamp === stamp) return entry.rootPath;
  projectDirManifestReads += 1;
  const manifest = readManifestOrMigrateLegacy(entry.rootPath);
  if (!manifest || manifest.id !== projectId) {
    resolvedProjectDirs.delete(key);
    return null;
  }
  // 旧格式迁移会新写项目文件：迁移前没有凭据，这一次不记，下一次按迁移后的文件认一次再记。
  rememberResolvedProjectDir(key, entry.rootPath, stamp, manifest);
  return entry.rootPath;
}
