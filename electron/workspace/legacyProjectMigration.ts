import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { ensureWorkspaceFolders, hasWorkspaceManifest, readProjectJsonTopLevelFields, readWorkspaceManifestSnapshot, readWorkspaceManifestSnapshotAsync, readWorkspaceManifestSummary, withWorkspaceManifestMutationSync, withWorkspaceManifestStagedMutation, type WorkspaceManifestMutationContext } from "./workspaceManifest";
import { logWarn } from "../logging/logger";
import { listRegisteredRootPaths } from "./workspaceRegistry";
import { nativeDirectoryInstance, nativeDirectoryInstanceAsync, nativeOrigins, writeWorkspaceSyncBaseline, writeWorkspaceSyncBaselineAsync, type WorkspaceSyncBaseline } from "./workspaceSyncBaseline";
import type { RecentWorkspaceEntry, WorkspaceProjectRecordV2 } from "./workspaceTypes";
import { hasEverHadManifest, isLegacyProjectSuppressed, legacyDraftInstance, legacyProjectFile, removedFromLibraryMarkerPath, toWorkspaceRecord } from "./legacyProjectSnapshot";

export { hasEverHadManifest, isLegacyProjectSuppressed, legacyProjectFile } from "./legacyProjectSnapshot";

/** 移除时旧登记仍在。只认默认根里同一原生目录的改名，不能按项目 id 猜副本。 */
export async function renamedNativeForRemoval(entry: RecentWorkspaceEntry, settingsRoot: string, defaultRoot: string) {
  const parent = entry.nativeRootPath;
  if (!entry.missing || entry.source !== "native" || !parent || parent !== path.resolve(defaultRoot)
    || parent !== path.dirname(entry.rootPath)) return;
  const instance = (await nativeOrigins(settingsRoot)).settled(entry.id)?.nativeInstance;
  if (!instance) return;
  try {
    for (const child of await fsp.readdir(parent, { withFileTypes: true })) {
      if (!child.isDirectory()) continue;
      const rootPath = path.join(parent, child.name);
      if (await nativeDirectoryInstanceAsync(rootPath) !== instance) continue;
      const record = await readWorkspaceManifestSnapshotAsync(rootPath, { requireSettledIdentity: true });
      if (record?.id === entry.id) return { rootPath, instance };
    }
  } catch {
    // 默认根离线或项目身份无法确认时仍可摘登记，但不向未知目录写标记。
    return;
  }
}

export function suppressLegacyProjectRediscovery(rootPath: string, instance?: string): void {
  if (instance) {
    // 摘登记会等锁。目录被换过就收手，不建文件夹，也不覆写已有的文件或链接。
    if (nativeDirectoryInstance(rootPath) !== instance || isLegacyProjectSuppressed(rootPath)) return;
  } else {
    ensureWorkspaceFolders(rootPath);
  }
  fs.writeFileSync(removedFromLibraryMarkerPath(rootPath), `${Date.now()}\n`, { flag: instance ? "wx" : "w" });
}

function readLegacyProjectSummary(rootPath: string): Omit<WorkspaceProjectRecordV2, "payload"> | null {
  const filePath = legacyProjectFile(rootPath);
  if (!fs.existsSync(filePath)) {
    return null;
  }
  try {
    const fields = readProjectJsonTopLevelFields(filePath, {
      keys: ["id", "name", "createdAt", "updatedAt", "savedAt", "revision"],
      stopBeforeKeys: ["payload"],
    });
    if (!fields) {
      return null;
    }
    const { payload: _payload, ...summary } = toWorkspaceRecord(rootPath, fields);
    return summary;
  } catch {
    return null;
  }
}

/** 旧稿变成清单只有这一处。锁内判断：等锁时别的写者可能已经放好了清单。备份和正本同一次事务落盘，从此单丢一份也认得出升级过。 */
function applyLegacyMigration(rootPath: string, context: WorkspaceManifestMutationContext): WorkspaceProjectRecordV2 | null {
  if (context.current) return context.current;
  if (hasEverHadManifest(context.canonicalRootPath)) return null;
  const raw = context.readProjectJsonWithEmbeddedMediaSlimming(legacyProjectFile(context.canonicalRootPath));
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  ensureWorkspaceFolders(context.canonicalRootPath);
  const record = toWorkspaceRecord(rootPath, raw as Record<string, unknown>);
  context.replaceBackup(record);
  return context.replace(record);
}

/** 取锁会建 `.nomi`，没有旧稿的文件夹在这里就停，不往里建东西。升没升级过只在锁内判。 */
function hasDraftToMigrate(rootPath: string): boolean {
  return !isLegacyProjectSuppressed(rootPath)
    && Boolean(fs.lstatSync(legacyProjectFile(rootPath), { throwIfNoEntry: false })?.isFile());
}

class LegacyProjectIdMismatchError extends Error {}

function unreadableDraftIsNoDraft(error: unknown): null {
  if (error instanceof SyntaxError || error instanceof LegacyProjectIdMismatchError) return null;
  throw error;
}

type LegacyMigrationTarget = {
  settingsRoot: string;
  projectId: string;
  expectedName?: string;
  expectedInstance?: string;
};

/** 升级旧稿和认目录放进同一次清单锁事务，避免迁移前 `.nomi` 还不存在导致认不出目录。 */
function stageLegacyMigration(
  rootPath: string,
  context: WorkspaceManifestMutationContext,
  target?: LegacyMigrationTarget,
): { record: WorkspaceProjectRecordV2 | null; nativeInstance?: string; baseline?: WorkspaceSyncBaseline } {
  if (target?.expectedInstance && legacyDraftInstance(rootPath) !== target.expectedInstance) {
    throw new Error("project_binding_stale");
  }
  const record = applyLegacyMigration(rootPath, context);
  if (!record) return { record: null };
  const nativeInstance = nativeDirectoryInstance(rootPath);
  const contentHash = context.manifestContentHash();
  if (target?.expectedInstance) {
    if (!contentHash || !nativeInstance || record.id !== target.projectId || record.name !== target.expectedName) {
      throw new Error("project_binding_stale");
    }
    return { record, nativeInstance, baseline: { rootPath, revision: record.revision, contentHash, nativeInstance } };
  }
  if (target && record.id !== target.projectId) {
    throw new LegacyProjectIdMismatchError();
  }
  const baseline = target && contentHash
    ? { rootPath, revision: record.revision, contentHash, ...(nativeInstance ? { nativeInstance } : {}) }
    : undefined;
  return { record, nativeInstance, baseline };
}

export function migrateLegacyProjectFolder(
  rootPath: string,
  target?: Pick<LegacyMigrationTarget, "settingsRoot" | "projectId">,
): (WorkspaceProjectRecordV2 & { nativeDirectoryInstance?: string }) | null {
  if (!hasDraftToMigrate(rootPath)) return null;
  let migrated: ReturnType<typeof stageLegacyMigration> | null;
  try {
    migrated = withWorkspaceManifestMutationSync(rootPath, (context) => stageLegacyMigration(rootPath, context, target));
  } catch (error) {
    return unreadableDraftIsNoDraft(error);
  }
  if (!migrated?.record) return null;
  if (target && migrated.baseline) {
    writeWorkspaceSyncBaseline(target.settingsRoot, target.projectId, migrated.baseline);
  }
  return migrated.nativeInstance
    ? { ...migrated.record, nativeDirectoryInstance: migrated.nativeInstance }
    : migrated.record;
}

export async function migrateLegacyProjectFolderAsync(
  rootPath: string,
  target?: LegacyMigrationTarget,
): Promise<(WorkspaceProjectRecordV2 & { nativeDirectoryInstance?: string }) | null> {
  if (!hasDraftToMigrate(rootPath)) return null;
  // 改名只能接手列卡时那份旧稿。排队或等锁时已有现代清单，不能顺手认领它。
  if (target?.expectedInstance && legacyDraftInstance(rootPath) !== target.expectedInstance) {
    throw new Error("project_binding_stale");
  }
  const migrated = await withWorkspaceManifestStagedMutation(rootPath, (context) =>
    stageLegacyMigration(rootPath, context, target),
  ).catch(unreadableDraftIsNoDraft);
  if (!migrated?.record) return null;
  // 只登记本次事务实际发布的字节。随后改名照常在清单锁里核对原文、登记和目录身份。
  if (target && migrated.baseline) {
    await writeWorkspaceSyncBaselineAsync(target.settingsRoot, target.projectId, migrated.baseline, { created: true });
  }
  return migrated.nativeInstance
    ? { ...migrated.record, nativeDirectoryInstance: migrated.nativeInstance }
    : migrated.record;
}

export type LegacyDiscoveryOptions = {
  /** 与跳过已知目录共用同一次读取，供登记锁内判断扫描结果是否已经过期。 */
  observed?: Map<string, RecentWorkspaceEntry>;
  /**
   * 设置根：用它读出 registry 已知的 rootPath 集合，做增量对账。
   * 省略时退化为「registry 全空」= 全盘发现（仅用于没有 registry 语境的直接调用/测试）。
   */
  settingsRoot?: string;
};

/**
 * 发现阶段的清单读取（性能根因边界二）：先走无锁快照读，只有它返回 null 才回落到带写事务
 * 锁的读取器。实测同一批 346 个项目：快照 0.7ms/项目 vs 加锁读 29.5ms/项目（45 倍）。
 *
 * 回落条件由 `readWorkspaceManifestSnapshot` 自己把关（backup 身份冲突、data: URL 需要
 * slimming、partial identity 都会返回 null）——那些安全检查一条都没削弱，只是把「快照够用」
 * 的绝大多数项目从锁路径上摘下来。
 */
function readDiscoveredManifestSummary(projectRoot: string): Omit<WorkspaceProjectRecordV2, "payload"> | null {
  const snapshot = readWorkspaceManifestSnapshot(projectRoot);
  if (snapshot) {
    const { payload: _payload, ...summary } = snapshot;
    return summary;
  }
  return readWorkspaceManifestSummary(projectRoot);
}

/** 启动对账扫到的一个项目文件夹。登记用扫到的目录本身，不用清单里的 lastKnownRootPath 提示（「项目在哪」收敛单）。 */
export type DiscoveredWorkspace = { id: string; name: string; rootPath: string };

/**
 * 发现 = 对 registry 缺失项的增量对账（性能根因边界一）。
 *
 * 不变量：**发现阶段只触碰 registry 里还没有的项目**。已注册目录在任何 manifest 读之前
 * 就被跳过 → 读次数 0、注册次数 0。成本正比于「新增项目数」而不是「磁盘项目数」。
 * 扫到的 id 已经绑在另一个还在的文件夹上（副本）由登记那一步拒绝：原登记不动、副本不登记。
 */
export function discoverLegacyProjects(
  defaultProjectsRoot: string,
  options: LegacyDiscoveryOptions = {},
): DiscoveredWorkspace[] {
  const root = path.resolve(defaultProjectsRoot);
  if (!fs.existsSync(root)) {
    return [];
  }

  // 先拿已知集合（一次 registry 读），再扫目录：任何 manifest 读之前就完成对账。
  const known = options.settingsRoot ? listRegisteredRootPaths(options.settingsRoot, options.observed) : new Set<string>();

  const projects: DiscoveredWorkspace[] = [];
  for (const entry of fs.readdirSync(root, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    if (!entry.isDirectory()) continue;
    const projectRoot = path.join(root, entry.name);
    if (isRegisteredRoot(known, projectRoot)) continue;
    // 每个目录的读取错误只跳过这一个（V-plibrary2 r2：从库里移除一张读不出的灰卡后，目录还在默认根里，
    // 下次启动发现它、读它抛边界 / 身份错，整次 listProjects 跟着 reject，所有项目都打不开——N2 从这扇门回来）。
    // 读不出的目录不进列表、不往里写任何东西；修好后下次启动自然会被发现回来。
    try {
      if (isLegacyProjectSuppressed(projectRoot)) continue;
      if (hasWorkspaceManifest(projectRoot)) {
        const manifest = readDiscoveredManifestSummary(projectRoot);
        if (manifest) {
          projects.push({ id: manifest.id, name: manifest.name, rootPath: path.resolve(projectRoot) });
        }
        continue;
      }
      const summary = readLegacyProjectSummary(projectRoot);
      if (summary) {
        projects.push({ id: summary.id, name: summary.name, rootPath: path.resolve(projectRoot) });
      }
    } catch (error) {
      logWarn("workspace", "legacy-discovery-item-unreadable", { name: entry.name }, error);
    }
  }
  return projects;
}

/** 路径归一化比较：registry 存 `path.resolve` 版本，扫盘目录可能经符号链接（macOS /tmp）。 */
function isRegisteredRoot(known: Set<string>, projectRoot: string): boolean {
  if (!known.size) return false;
  if (known.has(path.resolve(projectRoot))) return true;
  try {
    return known.has(fs.realpathSync(projectRoot));
  } catch {
    return false;
  }
}

// 进程内一次性 guard：同一进程内每个 defaultProjectsRoot 只在首次列举真正扫盘，之后返回
// 空数组，避免同一次运行里反复扫盘。需要在新建/打开文件夹等可能改变磁盘项目集合时显式重新
// 发现，调用 resetLegacyDiscoveryGuard()。
//
// 它**不**负责首次列举本身的成本——那由 discoverLegacyProjects 的 registry 增量对账负责
// （只触碰未注册目录 + 无锁快照读）。2026-06-14 的 4acbcd3d 只装了这个 guard 就宣称
// 「列举只走 registry」，结果每次冷启动的首次列举仍然 O(磁盘项目数) 全量重读重注册
// （346 项目 = 9.1s 冻屏）。两层缺一不可，别再把 guard 当成完整答案。
const discoveredRoots = new Map<string, Promise<void>>();

/**
 * 一次性发现：每个默认根每进程只真正扫盘一次；后续调用返回空（不重复 O(N) fs 读+重注册）。
 *
 * 注意这个 guard 只管「同一进程内重复列举」。**每次启动的首次列举**的成本由
 * `discoverLegacyProjects` 的 registry 增量对账负责压到 O(新增项目数)——两者是不同层面的
 * 保护，缺了后者时 guard 挡不住「每次冷启动把全库重读重注册一遍」（2026-09-03 性能根因）。
 */
export async function discoverLegacyProjectsOnce(
  defaultProjectsRoot: string,
  options: LegacyDiscoveryOptions = {},
  register?: (projects: DiscoveredWorkspace[]) => Promise<void>,
): Promise<DiscoveredWorkspace[]> {
  const root = path.resolve(defaultProjectsRoot);
  const previous = discoveredRoots.get(root);
  if (previous) {
    await previous;
    return [];
  }
  const projects = discoverLegacyProjects(root, options);
  const ready = register?.(projects) ?? Promise.resolve();
  discoveredRoots.set(root, ready);
  try {
    await ready;
    return projects;
  } catch (error) {
    if (discoveredRoots.get(root) === ready) discoveredRoots.delete(root);
    throw error;
  }
}

/** 显式同步入口：清掉一次性 guard，让下一次 discoverLegacyProjectsOnce 重新扫盘（首次启动/显式刷新/新建后）。 @internal 只给测试用 */
export function resetLegacyDiscoveryGuard(): void {
  discoveredRoots.clear();
}
