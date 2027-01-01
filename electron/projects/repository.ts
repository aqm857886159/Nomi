// 项目存储 —— 从 runtime.ts 拆出（见
// docs/plan/2026-06-04-runtime-split-execution.md 第 6 步）。
// 依赖底层 runtimePaths / jsonFile / workspace，不反向依赖 runtime（无循环）。
// 删除了原 runtime 里的死代码 uniqueDir / toSummary（全仓零调用，规则 1）。
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {
  isProjectRenameNoop, projectSaveRequestSchema,
  type ProjectContentCommand, type ProjectRenameCommand, type ProjectRenameReceipt,
  type ProjectSaveCommand, type ProjectViewportsCommand,
} from "../shared/contracts/projectSave";
import { withSavedViewports } from "../shared/canvas/canvasViewports";
import { ensureExportDirs } from "../export/exportPaths";
import { readJsonFileAsync, writeJsonBytesAtomicAsync } from "../jsonFile";
import { isJsonRecord, type JsonRecord } from "../jsonUtils";
import { PROJECT_FILE, ensureDir, getProjectLocationState, getProjectsRoot, getSettingsRoot, getWorkspaceRepositoryDeps, readJson } from "../runtimePaths";
import { logWarn } from "../logging/logger";
import {
  discoverLegacyProjectsOnce,
  hasEverHadManifest,
  isLegacyProjectSuppressed,
  legacyProjectFile,
  renamedNativeForRemoval,
  suppressLegacyProjectRediscovery,
} from "../workspace/legacyProjectMigration";
import {
  bindWorkspaceLocations,
  listRegisteredProjectIds,
  findRecentWorkspace,
  findWorkspaceForEdit,
  findRegisteredWorkspaceRootAsync,
  registeredProjectNames,
  removeWorkspaceReference,
} from "../workspace/workspaceRegistry";
import { hasTrashReceipt, pendingTrashReceipts, returnedNativeProjects } from "../workspace/workspaceTrashReceipt";
import { assertUserOwnedLocation } from "../workspace/workspaceLocationPolicy";
import type { RecentWorkspaceEntry } from "../workspace/workspaceTypes";
import { createAssetProbe, resolveWorkspaceRelativePath, workspaceFileStamp, workspaceNomiDir, workspaceProjectFile } from "../workspace/workspacePaths";
import { availableProjectName, projectNameAfterSave } from "../shared/projectNaming";
import { prepareWorkspaceConflict, workspaceAssetReferences } from "../workspace/workspaceSync";
import { hasWorkspaceReadTarget } from "../workspace/workspaceSyncBaseline";
import { localAssetUrl, stableAssetId } from "../assets/assetPaths";
import { readAssetSidecarMeta, writeAssetSidecarMeta } from "../assets/assetSidecar";
import type { WorkspaceConflictNotice } from "../shared/workspaceSyncContracts";
import { WorkspaceManifestLockBusyError } from "../workspace/workspaceManifestLock";
import { logCanvasChange } from "./canvasChangeLog";
import { moveProjectFolderToTrash } from "./projectTrash";
import {
  PROJECT_DELETE_INTENTS,
  PROJECT_DELETE_STATE_CHANGED_ERROR_NAME,
  isProjectDeleteIntent,
} from "../shared/projectDeleteIntent";
import {
  createWorkspaceProject,
  createWorkspaceProjectAsync,
  deleteWorkspaceProject,
  diagnoseWorkspaceProject,
  drainWorkspacePersistenceWrites,
  enqueueProjectWrite,
  listWorkspaceProjects,
  readWorkspaceProject,
  readWorkspaceProjectAsync,
  recoverWorkspaceProject,
  resolveWorkspaceProjectDir,
  saveWorkspaceProject,
  updateWorkspaceProject,
} from "../workspace/workspaceRepository";

export type ProjectRecord = {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  revision?: number;
  savedAt?: number;
  autoName?: boolean;
  nativeDirectoryInstance?: string;
  thumbnail?: string;
  thumbnailUrls?: string[];
  seedKey?: string;
  /** 草稿态标记：新建空白零编辑项目。首次 save 即清除。列表照常返回它（读面不做展示上的取舍）。 */
  draft?: boolean;
  /** 列表摘要专用：这一项的数据读不出来（见 WorkspaceProjectSummary.unreadableReason）。 */
  unreadableReason?: "outside-workspace" | "unreadable";
  version: number;
  payload?: unknown;
  rootPath?: string;
  missing?: boolean;
};

/** sanitizeName 的长度上限。落盘文件名按它给「主干 + 扩展名」分预算（assets/storedAssetFile 的 storedAssetFileParts）。 */
export const SANITIZED_NAME_MAX_LENGTH = 90;

/**
 * 名字的非法字符清洗 + 截断。**它不认识扩展名**：一个带扩展名的长文件名整段截到 90 字，扩展名会被截掉。
 * 落盘素材文件名别直接用它，走 assets/storedAssetFile 的 storedAssetFileParts（只截主干）。
 */
export function sanitizeName(value: unknown, fallback = "Untitled"): string {
  const text = String(value || "").trim() || fallback;
  return text
    // eslint-disable-next-line no-control-regex -- 文件名里不许留 U+0000–U+001F 这些控制字符（Windows 保留），这里就是要匹配它们
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_")
    .replace(/\s+/g, " ")
    .slice(0, SANITIZED_NAME_MAX_LENGTH)
    .trim() || fallback;
}

export function normalizeProjectRecord(input: unknown): ProjectRecord {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new Error("Project record must be an object");
  }
  const raw = input as JsonRecord;
  const id = typeof raw.id === "string" && raw.id.trim() ? raw.id.trim() : `project-${Date.now()}-${crypto.randomUUID().slice(0, 8)}`;
  const time = Date.now();
  return {
    ...(raw as ProjectRecord),
    id,
    name: sanitizeName(raw.name, "Untitled Project"),
    createdAt: typeof raw.createdAt === "number" ? raw.createdAt : time,
    updatedAt: typeof raw.updatedAt === "number" ? raw.updatedAt : time,
    revision: typeof raw.revision === "number" ? raw.revision : 0,
    savedAt: typeof raw.savedAt === "number" ? raw.savedAt : time,
    version: typeof raw.version === "number" ? raw.version : 1,
  };
}

function unregisteredProjectById(projectId: string) {
  const root = getProjectsRoot();
  // 只找、不建：默认根不在就是找不到（「项目在哪」收敛单第 3 条）。以前这里先 ensureDir(默认根)，升级清掉安装目录后
  // 素材库、媒体解析、readProject 任何一次查找都把空的默认根建回来，列表随后把整库灰卡当成「用户删了」摘掉。
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(root, { withFileTypes: true });
  } catch {
    return null;
  }
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const projectDir = path.join(root, entry.name);
    if (isLegacyProjectSuppressed(projectDir)) continue;
    // 现代清单只定位素材，正文交给登记后的工作区读取。有过清单的文件夹不再读根目录旧稿。读不出的只跳过它自己。
    let modern: boolean;
    let file: string;
    try {
      modern = hasEverHadManifest(projectDir);
      file = modern ? workspaceProjectFile(projectDir) : legacyProjectFile(projectDir);
    } catch {
      continue;
    }
    const record = readJson<ProjectRecord | null>(file, null);
    if (record?.id !== projectId) continue;
    // 同一路径也可能已经换了目录。已登记项目的旧格式迁移只能走工作区入口。
    if (findRecentWorkspace(getWorkspaceRepositoryDeps().settingsRoot, projectId)) return null;
    return { projectDir, legacy: modern ? null : record };
  }
  return null;
}

export function legacyProjectDirById(projectId: string): string | null {
  return unregisteredProjectById(projectId)?.projectDir ?? null;
}

function readUnregisteredProject(projectId: string): ProjectRecord | null {
  const record = unregisteredProjectById(projectId)?.legacy;
  return record ? normalizeProjectRecord(record) : null;
}

export function projectDirById(projectId: string): string | null {
  return resolveWorkspaceProjectDir(projectId, getWorkspaceRepositoryDeps()) || legacyProjectDirById(projectId);
}

export function ensureProjectFolders(projectDir: string): void {
  ensureDir(projectDir);
  ensureDir(path.join(projectDir, "assets"));
  ensureExportDirs(projectDir);
}

function getInputRootPath(input: unknown): string | null {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const rootPath = (input as JsonRecord).rootPath;
  return typeof rootPath === "string" && rootPath.trim() ? rootPath.trim() : null;
}

/**
 * 项目列表摘要的**唯一读面**（异步）。渲染层、MCP / 外部 Agent 的项目列表都走它，没有同步版：
 * 同步版会让渲染层 sendSync 干等主进程扫完全库（41 个项目 ≈340ms，2026-10-16 追踪），
 * 也会让主进程在扫描期间不响应别的 IPC。读盘的重活在 listWorkspaceProjects（线程池 + 限并发）。
 */
export async function listProjects(): Promise<Array<Omit<ProjectRecord, "payload">>> {
  const deps = getWorkspaceRepositoryDeps();
  // 存量 registry 的来源字段冻结由下游 listWorkspaceProjects 统一负责（同参数同进程重复调用
  // 是纯浪费的一次取锁+读表，2026-09-03 去重）。
  // 「发现」legacy 项目是对 registry **缺失项**的增量对账，不是每次启动把全库重读重注册：
  // discoverLegacyProjectsOnce 拿 settingsRoot 先跳过所有已注册目录（0 次 manifest 读），
  // 只对真正的新项目走无锁快照读；随后一次批量写 registry（而不是 N 次全量重写）。
  // 扫描和登记均成功才完成首次发现，失败后同一进程应能重试。
  const observed = new Map<string, RecentWorkspaceEntry>();
  await discoverLegacyProjectsOnce(deps.defaultProjectsRoot, { settingsRoot: deps.settingsRoot, observed }, async discovered => {
    const pending = await pendingTrashReceipts(deps.settingsRoot);
    const registered = pending.length ? new Set(listRegisteredProjectIds(deps.settingsRoot)) : null;
    const returned = registered ? await returnedNativeProjects(
      pending.filter(item => !registered.has(item.id)), assertUserOwnedLocation) : [];
    const { conflicts } = await bindWorkspaceLocations(
      deps.settingsRoot,
      discovered.map((found) => ({ ...found, origin: { source: "native", nativeRootPath: deps.defaultProjectsRoot } as const })),
      returned,
      observed,
    );
    for (const conflict of conflicts) logWarn("workspace", "discovery-copy-skipped", { projectId: conflict.binding.id });
  });
  // 列举只读项目、不删项目（N1，2026-10-22）：空白草稿回收曾挂在首次列举上，列举是异步的，
  // 期间排队等锁的保存会被它删掉。列表返回所有登记过的项目，不藏也不删（读面不做展示上的取舍）；
  // 删项目只有用户点删除这一扇门（check:read-path-writes 把 deleteWorkspaceProject 列为销毁门，读路径可达即红）。
  // 列表不摘登记（「项目在哪」收敛单第 1 条，用户 2026-10-29 批准）：文件夹找不到的项目照出 missing 卡、一直留在库里，
  // 直到用户自己移除或重新打开那个文件夹。「文件夹不在 = 用户删了」是错的前提——改名、挪走、升级清掉安装目录、
  // 同步盘晚挂载都是文件夹不在；06-14 起按这个前提在这里摘登记，升级后关掉再开整库项目就没了。
  const projects = await listWorkspaceProjects(deps);
  return projects.sort((a, b) => b.updatedAt - a.updatedAt);
}

// 「新建项目」走这里：不让渲染层指定路径，由主进程在默认根（getProjectsRoot，
// ~/Documents/Nomi Projects）下自动生成一个项目文件夹，再复用 workspace 那套
// 初始化/注册/资源落盘逻辑。这样用户「新建项目」无需每次选文件夹也能立刻开工，
// 而「打开文件夹」仍是显式选目录（见 NomiStudioApp 的两个入口）。
function prepareDefaultProjectTarget(input: unknown): { root: string; rootPath: string } {
  const location = getProjectLocationState();
  // 默认位置在 Nomi 自己的目录里（0.24.0 允许这样设）就拒绝新建，不静默改设置、不换目录：渲染层说清为什么、去设置换。
  // 环境变量托管的位置不判（见 workspaceLocationPolicy 文件头）。
  if (location.source !== "environment") assertUserOwnedLocation(location.path);
  const root = location.path;
  const rawName =
    input && typeof input === "object" && !Array.isArray(input) ? (input as JsonRecord).name : undefined;
  const folderBase = sanitizeName(rawName, "project");
  const unique = `${folderBase}-${Date.now().toString(36)}-${crypto.randomUUID().slice(0, 8)}`;
  return { root, rootPath: path.join(root, unique) };
}

function createDefaultProject(input: unknown): ProjectRecord {
  const { root, rootPath } = prepareDefaultProjectTarget(input);
  ensureDir(root);
  return createWorkspaceProject(
    {
      rootPath,
      record: input,
      origin: { source: "native", nativeRootPath: root },
    },
    { settingsRoot: getSettingsRoot(), defaultProjectsRoot: root },
  );
}

async function createDefaultProjectAsync(input: unknown): Promise<ProjectRecord> {
  const { root, rootPath } = prepareDefaultProjectTarget(input);
  await fs.promises.mkdir(root, { recursive: true });
  return createWorkspaceProjectAsync(
    {
      rootPath,
      record: input,
      origin: { source: "native", nativeRootPath: root },
    },
    getWorkspaceRepositoryDeps(),
  );
}

/** 恢复时才拷素材并创建普通项目。只接登记过的项目号和原件摘要，不接受客户端指定文件、路径或新项目号。 */
export async function openWorkspaceConflict(projectId: string, conflictId: string): Promise<{ id: string }> {
  const deps = getWorkspaceRepositoryDeps();
  if (!projectId || !/^[a-f0-9]{64}$/.test(conflictId)) throw new Error("Invalid workspace conflict");
  const id = "workspace-" + conflictId;
  return enqueueProjectWrite(id, deps, async () => {
    const root = await findRegisteredWorkspaceRootAsync(deps.settingsRoot, projectId);
    if (!root || !await hasWorkspaceReadTarget(deps.settingsRoot, projectId, root)) throw new Error("Workspace unavailable");
    const source = await prepareWorkspaceConflict(root, projectId, conflictId);
    const key = "workspace-conflict-" + conflictId;
    return copyAsNewProject({ id, key, sourceRoot: root, sourceProjectId: projectId, name: source.name, payload: source.payload });
  });
}

/** 没存上的那份另存成一个新项目（「另存一份」）。原项目一个字节不动；原文件夹没了就只带内容。 */
export async function saveProjectCopy(projectId: string, name: string, payload: unknown): Promise<{ id: string }> {
  const deps = getWorkspaceRepositoryDeps();
  if (!projectId || !isJsonRecord(payload)) throw new Error("Invalid project copy");
  const hash = crypto.createHash("sha256").update(projectId + "\n" + JSON.stringify(payload)).digest("hex");
  const id = "workspace-" + hash;
  return enqueueProjectWrite(id, deps, async () => copyAsNewProject({
    id, key: "unsaved-copy-" + hash, sourceRoot: await findRegisteredWorkspaceRootAsync(deps.settingsRoot, projectId),
    sourceProjectId: projectId, name, payload,
  }));
}

/**
 * 一份内容连同它引用的素材，落成默认位置下一个新的普通项目（地址改到新项目号、登记好）。
 * 盘上的冲突原件和没存上的内容共用这一段。放不下就先说差多少，一个文件都不写。
 */
async function copyAsNewProject(copy: {
  id: string; key: string; sourceRoot: string | null; sourceProjectId: string; name: string; payload: unknown;
}): Promise<{ id: string }> {
  const deps = getWorkspaceRepositoryDeps();
  const { id, key, sourceRoot, sourceProjectId } = copy;
  const existing = await readWorkspaceProjectAsync(id, deps);
  if (existing) {
    if (existing.seedKey !== key) throw new Error("Workspace copy changed");
    return { id };
  }
  const name = availableProjectName(copy.name, registeredProjectNames(deps.settingsRoot));
  const target = prepareDefaultProjectTarget({ name });
  await fs.promises.mkdir(target.root, { recursive: true });
  // 只搬清单引用、归原项目所有的素材。缺件、跨项目引用继续指向原来的位置。
  const files: Array<{ relative: string; from: string }> = [];
  const replacements = new Map<string, string>();
  const probe = sourceRoot ? await createAssetProbe(sourceRoot) : null;
  let bytes = Buffer.byteLength(JSON.stringify(copy.payload) ?? "") * 2;
  const seen = new Set<string>();
  for (const [url, relative] of workspaceAssetReferences(JSON.stringify(copy.payload) ?? "", sourceProjectId)) {
    if (!relative.startsWith("assets/") && !relative.startsWith("exports/")) continue;
    if (!seen.has(relative)) {
      const file = await probe?.(relative);
      if (file?.state !== "present") continue;
      seen.add(relative);
      files.push({ relative, from: file.absolutePath });
      bytes += (await fs.promises.stat(file.absolutePath)).size;
      replacements.set(stableAssetId(sourceProjectId, relative), stableAssetId(id, relative));
    }
    replacements.set(url, localAssetUrl(id, relative));
  }
  const disk = await fs.promises.statfs(target.root);
  const missingBytes = bytes - disk.bavail * disk.bsize;
  const noSpace = { code: "ENOSPC", neededBytes: bytes, ...(missingBytes > 0 ? { missingBytes } : {}) };
  if (missingBytes > 0) throw Object.assign(new Error("Not enough space for the project copy"), noSpace);
  // 系统也可能在建目录、写清单时才说满：同样带上这份要多大。
  try {
    await fs.promises.mkdir(target.rootPath);
    for (const { relative, from } of files) {
      const destination = resolveWorkspaceRelativePath(target.rootPath, relative);
      await fs.promises.mkdir(path.dirname(destination), { recursive: true });
      await fs.promises.copyFile(from, destination, fs.constants.COPYFILE_EXCL | fs.constants.COPYFILE_FICLONE);
      if ((await probe!(relative + ".meta")).state === "present") writeAssetSidecarMeta(destination, readAssetSidecarMeta(from));
    }
    const payload: unknown = copy.payload === undefined ? undefined : JSON.parse(JSON.stringify(copy.payload),
      (field, value: unknown) => {
        if (typeof value === "string") return replacements.get(value) ?? value;
        if (field === "asset" && isJsonRecord(value) && value.projectId === sourceProjectId && isJsonRecord(value.data)
          && typeof value.data.relativePath === "string" && seen.has(value.data.relativePath)) return { ...value, projectId: id };
        return value;
      });
    // 新身份没有原项目的事件日志和派发顺序。保留整张已存画布，从副本的首次编辑重新记。
    if (isJsonRecord(payload)) {
      delete payload.generationCanvasLastSeq;
      delete payload.generationCanvasScopeStamp;
    }
    if (sourceRoot && await findRegisteredWorkspaceRootAsync(deps.settingsRoot, sourceProjectId) !== sourceRoot) throw new Error("project_binding_stale");
    const restored = await createWorkspaceProjectAsync({
      rootPath: target.rootPath, origin: { source: "native", nativeRootPath: target.root },
      record: { id, name, seedKey: key, payload },
    }, deps);
    if (restored.id !== id || restored.seedKey !== key) throw new Error("Workspace copy changed");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOSPC") Object.assign(error as Error, noSpace);
    throw error;
  }
  return { id };
}

export function createProject(input: unknown): ProjectRecord {
  const rootPath = getInputRootPath(input);
  if (rootPath) {
    assertUserOwnedLocation(rootPath);
    return createWorkspaceProject(
      { rootPath, record: input, origin: { source: "folder" } },
      getWorkspaceRepositoryDeps(),
    );
  }

  // 无 rootPath ＝「新建项目」：落到默认根的自动文件夹，而不是报错。
  return createDefaultProject(input);
}

export async function createProjectAsync(input: unknown): Promise<ProjectRecord> {
  const rootPath = getInputRootPath(input);
  if (rootPath) {
    assertUserOwnedLocation(rootPath);
    return createWorkspaceProjectAsync(
      { rootPath, record: input, origin: { source: "folder" } },
      getWorkspaceRepositoryDeps(),
    );
  }

  return createDefaultProjectAsync(input);
}

export function readProject(projectId: string): ProjectRecord | null {
  const id = String(projectId || "").trim();
  const workspaceRecord = readWorkspaceProject(id, getWorkspaceRepositoryDeps());
  return workspaceRecord ?? readUnregisteredProject(id);
}

export async function readProjectAsync(projectId: string, phase?: "before-replay"): Promise<ProjectRecord | null> {
  await drainWorkspacePersistenceWrites();
  const id = String(projectId || "").trim();
  const workspaceRecord = await readWorkspaceProjectAsync(id, { settingsRoot: getSettingsRoot() }, phase);
  return workspaceRecord ?? readUnregisteredProject(id);
}

export function diagnoseProject(projectId: string) {
  return diagnoseWorkspaceProject(String(projectId || "").trim(), getWorkspaceRepositoryDeps());
}

export function recoverProject(projectId: string): ProjectRecord {
  return recoverWorkspaceProject(String(projectId || "").trim(), getWorkspaceRepositoryDeps());
}

export { drainWorkspacePersistenceWrites };

type SavedProject = ProjectRecord & WorkspaceConflictNotice;

export function saveProject(projectId: string, input: ProjectRenameCommand): Promise<ProjectRenameReceipt | null>;
export function saveProject(projectId: string, input: ProjectContentCommand | ProjectViewportsCommand): Promise<SavedProject>;
export function saveProject(projectId: string, input: ProjectSaveCommand): Promise<SavedProject | ProjectRenameReceipt | null>;
export async function saveProject(projectId: string, input: ProjectSaveCommand): Promise<SavedProject | ProjectRenameReceipt | null> {
  const deps = getWorkspaceRepositoryDeps();
  const target = findWorkspaceForEdit(deps.settingsRoot, projectId);
  if (target) return saveWorkspaceProject(projectId, input, deps, target);

  const [id, command] = projectSaveRequestSchema.parse([projectId, input]);
  if (command.kind === "rename" && isProjectRenameNoop(command)) return null;
  // 根目录的旧文件要先走原来的发现、登记和打开路径。不能把改名当作正文保存。
  if (command.kind === "rename" || command.expectedBinding || command.expectedRootInstance || command.keepOriginal?.length) throw new Error("project_binding_stale");
  return enqueueProjectWrite(id, deps, async () => {
    const projectDir = legacyProjectDirById(id);
    if (!projectDir) throw new Error("Cannot save unknown workspace project");
    return writeUnregisteredProject(id, projectDir, deps.settingsRoot, command);
  });
}

// 未登记旧目录没有清单事务。前台和后台只在同一项目队列中改原件已有字段，不能凭标题另找一份。
async function writeUnregisteredProject(
  id: string, projectDir: string, settingsRoot: string,
  input: ProjectContentCommand | ProjectViewportsCommand | ((current: ProjectRecord) => ProjectRecord | null),
): Promise<ProjectRecord> {
  const file = path.join(projectDir, PROJECT_FILE);
  const stamp = async () => {
    if (findRecentWorkspace(settingsRoot, id) || hasEverHadManifest(projectDir)) throw new Error("project_binding_stale");
    const stat = await fs.promises.lstat(file, { bigint: true });
    if (!stat.isFile()) throw new Error("project_binding_stale");
    return workspaceFileStamp(stat);
  };
  if (typeof input !== "function" && input.expectedRootPath !== undefined && input.expectedRootPath !== projectDir) {
    throw new Error("project_binding_stale");
  }
  const before = await stamp();
  const raw = await readJsonFileAsync(file, { retrySharingViolation: true });
  if (!isJsonRecord(raw) || raw.id !== id || typeof raw.name !== "string" || !raw.name.trim()) throw new Error("project_binding_stale");
  const current = raw as ProjectRecord;
  let next: ProjectRecord;
  if (typeof input !== "function" && input.kind === "viewports") {
    next = withSavedViewports(current, input.payload);
  } else {
    const revision = current.revision ?? 0;
    if (!Number.isSafeInteger(revision) || revision < 0 || (typeof input !== "function" && input.baseRevision !== revision)) {
      throw new Error("project_binding_stale");
    }
    const patch = typeof input === "function" ? input({ ...current }) : input;
    if (!patch) return current;
    const { payload } = patch;
    const naming = projectNameAfterSave(current, payload);
    const now = Date.now();
    next = {
      ...current, name: naming.name, autoName: naming.autoName, draft: undefined, payload,
      revision: revision + 1, updatedAt: now, savedAt: now,
    };
  }
  // 同名文件在等待异步落盘或 Windows 重试时被换掉，保留新到的原件。
  const beforeReplace = async () => {
    if (before !== await stamp()) throw new Error("project_binding_stale");
  };
  await beforeReplace();
  ensureProjectFolders(projectDir);
  await writeJsonBytesAtomicAsync(file, Buffer.from(`${JSON.stringify(next, null, 2)}\n`, "utf8"), { beforeReplace });
  return next;
}

/**
 * 在盘上现值的基础上改项目（锁内读、锁内写）。`change` 必须同步：拿到现值，返回要写的记录；返回 null = 不用改。
 * 从调用到排进写盘队列之间没有 await。项目不在返回 null。
 * 画布上改了什么一并记进日志（canvasChangeLog）：只有登记过的项目有日志。没登记的老项目在列项目库时才登记，之前没有日志可记。
 */
export async function updateProject(
  projectId: string,
  change: (current: ProjectRecord) => ProjectRecord | null,
): Promise<ProjectRecord | null> {
  const id = String(projectId || "").trim();
  const deps = getWorkspaceRepositoryDeps();
  const target = findWorkspaceForEdit(deps.settingsRoot, id);
  if (target) {
    return updateWorkspaceProject(id, change, deps, "content", undefined, target, (before, after) => {
      logCanvasChange(id, before, after);
    });
  }
  return enqueueProjectWrite(id, deps, async () => {
    const projectDir = legacyProjectDirById(id);
    if (!projectDir) return null;
    return writeUnregisteredProject(id, projectDir, deps.settingsRoot, change);
  });
}

/**
 * 移除时已登记的在位目录，或无登记的旧项目。改名后的原件另凭目录身份认定。
 * 清单丢了但备份认得出是它的目录也算：根目录的旧稿会让下次启动的发现又把它找回来。
 * 目录在但读不出来（损坏）、或 `.nomi` 指到根外（越界）= null：不往里面写东西，下次启动的发现也只坏它自己。
 */
function folderToSuppress(id: string, deps: ReturnType<typeof getWorkspaceRepositoryDeps>): string | null {
  try {
    const dir = resolveWorkspaceProjectDir(id, deps) ?? legacyProjectDirById(id);
    if (dir) {
      workspaceNomiDir(dir);
      return dir;
    }
    const lost = diagnoseWorkspaceProject(id, deps);
    return lost.status === "missing-manifest" && lost.recoverable ? lost.rootPath ?? null : null;
  } catch {
    return null;
  }
}

/**
 * 只从项目库解除登记，不碰项目内容（「从项目库移除」）。
 * 要抑制下次启动的 legacy 重发现，否则它会自己回到库里：默认根内的项目（启动发现会扫默认根，改名了不抑制的话对账会把它接回来），
 * 以及根目录还有旧版 project.json 的外部文件夹。
 */
async function unbindProject(id: string): Promise<{ id: string; deleted: false }> {
  const deps = getWorkspaceRepositoryDeps();
  const registered = findRecentWorkspace(deps.settingsRoot, id);
  const pending = !registered && await hasTrashReceipt(deps.settingsRoot, id);
  if (!registered && !pending && findRecentWorkspace(deps.settingsRoot, id)) {
    throw Object.assign(new Error(`${PROJECT_DELETE_STATE_CHANGED_ERROR_NAME}: project reopened; refresh and confirm again`),
      { name: PROJECT_DELETE_STATE_CHANGED_ERROR_NAME });
  }
  const renamed = registered?.missing ? await renamedNativeForRemoval(registered, deps.settingsRoot, deps.defaultProjectsRoot) : undefined;
  const workspaceDir = pending || registered?.missing ? null : folderToSuppress(id, deps);
  if (registered || pending) await removeWorkspaceReference(deps.settingsRoot, id, undefined, { observed: registered });
  if (renamed && !findRecentWorkspace(deps.settingsRoot, id)) suppressLegacyProjectRediscovery(renamed.rootPath, renamed.instance);
  const insideDefaultRoot = workspaceDir !== null && path.resolve(workspaceDir).startsWith(`${path.resolve(deps.defaultProjectsRoot)}${path.sep}`);
  if (workspaceDir && (insideDefaultRoot || fs.existsSync(path.join(workspaceDir, PROJECT_FILE)))) suppressLegacyProjectRediscovery(workspaceDir);
  return { id, deleted: false };
}

/**
 * 删除项目：严格照用户在确认框里确认过的意图执行（electron/shared/projectDeleteIntent.ts）。
 * 确认框按列表那一刻的卡片说话，这里在删除这一刻执行；两刻之间状态可能变了，所以这里**不自己判断该删多少**：
 *   · unbind：只解除登记，绝不删盘——哪怕此刻项目又读得出来了（V-plibrary2：灰卡确认「只解绑」后 .nomi 被挪回，
 *     旧写法在删除这一刻重读、读得出来就整目录删了）；
 *   · delete-files：清单此刻读不出来（读的时候抛错）= 和确认时对不上，拒绝，让界面刷新后重新确认；锁忙照常报忙。
 *     读得出来：项目文件夹进系统回收站（moveProjectFolderToTrash，⑭），进不了就原样报错、什么都不删。
 *     文件夹此刻已经不在（删了、改名、盘没插，库页还没刷新）：没有东西可进回收站，只解除登记，回 deleted:false，界面如实说「只从项目库移除了」。
 */
export async function deleteProject(projectId: string, intent: unknown): Promise<{ id: string; deleted: boolean }> {
  const id = String(projectId || "").trim();
  if (!id) throw new Error("projectId is required");
  if (!isProjectDeleteIntent(intent)) throw new Error(`Project delete intent is required (${PROJECT_DELETE_INTENTS.join(" / ")})`);
  const deps = getWorkspaceRepositoryDeps();
  if (intent === "unbind") return unbindProject(id);
  let readable: ReturnType<typeof readWorkspaceProject>;
  try {
    readable = readWorkspaceProject(id, deps);
  } catch (error) {
    if (error instanceof WorkspaceManifestLockBusyError || !findRecentWorkspace(deps.settingsRoot, id)) throw error;
    const changed = new Error(`${PROJECT_DELETE_STATE_CHANGED_ERROR_NAME}: project data is no longer readable; refresh and confirm again`);
    changed.name = PROJECT_DELETE_STATE_CHANGED_ERROR_NAME;
    Object.defineProperty(changed, "cause", { configurable: true, value: error });
    throw changed;
  }
  if (readable) {
    const workspaceDir = resolveWorkspaceProjectDir(id, deps);
    // native 项目整个文件夹进系统回收站（能还原）；外部「打开文件夹」绑定只解绑、绝不碰用户内容。
    const result = await deleteWorkspaceProject(id, deps, moveProjectFolderToTrash);
    // 仅外部文件夹(未真删、目录仍在)需抑制下次 list 的 legacy 重发现;native 已真删无需抑制。
    if (!result.deleted && workspaceDir && fs.existsSync(path.join(workspaceDir, PROJECT_FILE))) {
      suppressLegacyProjectRediscovery(workspaceDir);
    }
    return result;
  }

  // 回 false 就一定摘了登记（projectDeleteFlow 按这个说话）。下面进回收站的只剩没有登记、根上只有旧版 project.json 的老格式项目。
  const projectDir = findRecentWorkspace(deps.settingsRoot, id) ? null : legacyProjectDirById(id);
  if (!projectDir || fs.existsSync(workspaceProjectFile(projectDir))) return unbindProject(id);
  const root = path.resolve(getProjectsRoot());
  const resolvedProjectDir = path.resolve(projectDir);
  const rootWithSep = `${root}${path.sep}`;
  if (resolvedProjectDir === root || !resolvedProjectDir.startsWith(rootWithSep)) {
    throw new Error("Refusing to delete a path outside the projects root");
  }
  await moveProjectFolderToTrash(resolvedProjectDir); // 老格式项目同样进回收站；进不了就原样报错，绝不永久删除
  return { id, deleted: true };
}

export function resolveProjectRelativePath(projectId: string, relativePath: string): string {
  const projectDir = projectDirById(String(projectId || "").trim());
  if (!projectDir) throw new Error("Project not found");
  const value = String(relativePath || "");
  if (!value.trim()) return path.resolve(projectDir);
  return resolveWorkspaceRelativePath(projectDir, value);
}
