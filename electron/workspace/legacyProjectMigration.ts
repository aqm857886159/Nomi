import crypto from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { ensureWorkspaceFoldersAsync } from "./workspaceManifestInit";
import { ensureWorkspaceFolders, hasWorkspaceManifest, readProjectJsonTopLevelFields, readWorkspaceManifestSnapshot, readWorkspaceManifestSnapshotAsync, readWorkspaceManifestSummary, withWorkspaceManifestStagedMutation, type WorkspaceManifestMutationContext } from "./workspaceManifest";
import { logWarn } from "../logging/logger";
import { findRegisteredWorkspaceRootAsync, listRegisteredRootPaths } from "./workspaceRegistry";
import { nativeDirectoryInstance, nativeDirectoryInstanceAsync, nativeOrigins, openedWorkspaceDirectoryInstance, writeWorkspaceSyncBaselineAsync,
  type WorkspaceSyncBaseline } from "./workspaceSyncBaseline";
import type { RecentWorkspaceEntry, WorkspaceProjectRecordV2 } from "./workspaceTypes";
import {
  legacyReservationStamp,
  readLegacyMigrationReceipt,
  writeLegacyMigrationReceipt,
  type LegacyDraftProof,
  type LegacyMigrationReceipt,
} from "./legacyManifestPublication";
import { lstatIfPresentAsync } from "../fileIdentity";
import { isDeepStrictEqual } from "node:util";
import { workspaceProjectBackupFile, workspaceProjectFile } from "./workspacePaths";
import { isWorkspaceConflictFile } from "./workspaceSync";
import { hasEverHadManifest, isLegacyProjectSuppressed, legacyDraftInstanceAsync, legacyDraftSourceInstance, legacyDraftSourceInstanceAsync, legacyProjectFile, readLegacyMigrationSource, removedFromLibraryMarkerPath, toWorkspaceRecord } from "./legacyProjectSnapshot";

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

export async function suppressLegacyProjectRediscovery(rootPath: string, instance?: string, draftInstance?: string): Promise<void> {
  const sameFolder = async () => (!instance || await nativeDirectoryInstanceAsync(rootPath) === instance)
    && (!draftInstance || await legacyDraftInstanceAsync(rootPath) === draftInstance);
  if (isLegacyProjectSuppressed(rootPath) || !await sameFolder()) return;
  const marker = removedFromLibraryMarkerPath(rootPath);
  try {
    await fsp.mkdir(path.dirname(marker));
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOENT") return; // 目录已经不在，不建回旧项目。
    if (code !== "EEXIST") throw error;
  }
  if (!await sameFolder()) return; // 摘登记会等锁，认过的目录或旧稿被换过就收手。
  try {
    await fsp.writeFile(marker, `${Date.now()}\n`, { flag: "wx" });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
  }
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

/** 旧稿变成清单只有这一处。锁内判断其他写者是否已放好清单。首次迁移以完整正本发表为提交点，随后同事务补备；提交前不能留下会挡住较新根稿的旧备份。 */
function applyLegacyMigration(rootPath: string, context: WorkspaceManifestMutationContext, proof: Omit<LegacyDraftProof, "sourcePath" | "contentHash">, projectId?: string, sourceHash?: string): WorkspaceProjectRecordV2 | null {
  if (context.current) return context.current;
  if (!proof.existingClaim && hasEverHadManifest(context.canonicalRootPath)) return null;
  const raw = context.readLegacyDraft(legacyProjectFile(context.canonicalRootPath), proof, sourceHash);
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  // 先认登记里的编号，再准许发布暂存的旧稿和内嵌媒体。
  if (projectId !== undefined && (!("id" in raw) || raw.id !== projectId)) throw new Error("project_binding_stale");
  const record = toWorkspaceRecord(rootPath, raw as Record<string, unknown>);
  const staged = context.replace(record);
  context.replaceBackup(record);
  return staged;
}

/** 取锁会建 `.nomi`，没有旧稿的文件夹在这里就停，不往里建东西。升没升级过只在锁内判。 */
function hasDraftToMigrate(rootPath: string, registered = false): boolean {
  return (registered || !isLegacyProjectSuppressed(rootPath))
    && Boolean(fs.lstatSync(legacyProjectFile(rootPath), { throwIfNoEntry: false })?.isFile());
}

function unreadableDraftIsNoDraft(error: unknown): null {
  if (error instanceof SyntaxError) return null;
  throw error;
}

type LegacyOpenTarget = { settingsRoot: string; projectId: string; instance?: string };

type LegacyRenameTarget = LegacyOpenTarget & { expectedName: string; expectedInstance: string };

async function hasOtherModernCopy(main: string) {
  const names = await fsp.readdir(path.dirname(main)).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "ENOENT") throw error;
    return [] as string[];
  });
  return names.some(name => isWorkspaceConflictFile(name) || /^project\.(?:original|corrupt)-.+\.json$/i.test(name));
}

function staleMigration(): never {
  throw new Error("project_binding_stale");
}

async function prepareRegisteredMigration(rootPath: string, target: LegacyOpenTarget | LegacyRenameTarget) {
  const canonical = await fsp.realpath(rootPath);
  const main = workspaceProjectFile(canonical);
  const backup = workspaceProjectBackupFile(canonical);
  const existingClaim = await lstatIfPresentAsync(main);
  const stamp = legacyReservationStamp(existingClaim);
  if ((existingClaim && !stamp) || await lstatIfPresentAsync(backup)) return null;
  const prior = await readLegacyMigrationReceipt(target.settingsRoot, target.projectId);
  // A recorded slot that vanished can also mean a published pair was moved before finish was recorded.
  if (prior === undefined || prior?.claim?.stamp !== stamp) return null;
  const source = await readLegacyMigrationSource(rootPath, target.projectId);
  if (!source) return null;
  const expected = "expectedInstance" in target ? target.expectedInstance : source.nativeDirectoryInstance;
  if (expected !== source.nativeDirectoryInstance) return null;

  let receipt: LegacyMigrationReceipt = { rootPath, draftInstance: expected, draftHash: source.sourceHash, attempt: crypto.randomUUID() };
  if (existingClaim) {
    if (!prior?.claim || prior.rootPath !== rootPath || prior.draftInstance !== expected || prior.draftHash !== source.sourceHash
      || prior.claim.directory !== await openedWorkspaceDirectoryInstance(rootPath) || await hasOtherModernCopy(main)) return null;
    receipt = prior;
  }

  const verifySource = () => {
    if (legacyDraftSourceInstance(rootPath) !== expected
      || (target.instance && nativeDirectoryInstance(rootPath) !== target.instance)) staleMigration();
  };
  const verifySourceAsync = async () => {
    if (await legacyDraftSourceInstanceAsync(rootPath) !== expected
      || (target.instance && await nativeDirectoryInstanceAsync(rootPath) !== target.instance)) staleMigration();
  };
  const verifyLocation = async () => {
    if (await findRegisteredWorkspaceRootAsync(target.settingsRoot, target.projectId, target.instance) !== rootPath
      || await fsp.realpath(rootPath) !== canonical) staleMigration();
  };
  const verifyRegistration = async () => {
    await verifyLocation();
    if (!isDeepStrictEqual(await readLegacyMigrationReceipt(target.settingsRoot, target.projectId), receipt)) staleMigration();
    if (existingClaim && receipt.claim?.directory !== await openedWorkspaceDirectoryInstance(rootPath)) staleMigration();
    if (await hasOtherModernCopy(main)) staleMigration();
  };
  const verifyUnpublished = async () => {
    if (await lstatIfPresentAsync(backup)) staleMigration();
    const mainEntry = await lstatIfPresentAsync(main);
    if (existingClaim ? legacyReservationStamp(mainEntry) !== receipt.claim?.stamp : mainEntry) staleMigration();
  };

  if (!existingClaim) {
    await verifyLocation();
    await verifySourceAsync();
    if (await lstatIfPresentAsync(main) || await lstatIfPresentAsync(backup) || await hasOtherModernCopy(main)) return null;
    // The manifest lock itself may create .nomi. Persist the start before taking it.
    if (!await writeLegacyMigrationReceipt(target.settingsRoot, target.projectId, prior, { receipt })) staleMigration();
  }
  return {
    expected,
    proof: {
      existingClaim,
      verifySource,
      verifySourceAsync,
      verifyRegistration,
      async recordClaim(reserved: fs.BigIntStats) {
        await verifyRegistration();
        await verifySourceAsync();
        const stamp = legacyReservationStamp(reserved);
        const directory = await openedWorkspaceDirectoryInstance(rootPath);
        // If the filesystem cannot identify the reservation, keep ordinary migration available.
        if (!stamp || !directory) return false;
        const updated = { ...receipt, claim: { stamp, directory } };
        if (!await writeLegacyMigrationReceipt(target.settingsRoot, target.projectId, receipt, { receipt: updated })) staleMigration();
        receipt = updated;
        return true;
      },
      async confirmUnrecordedClaim() {
        // An atomic write can succeed before its caller detects a bookkeeping failure.
        const onDisk = await readLegacyMigrationReceipt(target.settingsRoot, target.projectId);
        return !receipt.claim && isDeepStrictEqual(onDisk, receipt);
      },
    } satisfies Omit<LegacyDraftProof, "sourcePath" | "contentHash">,
    async beforeRead(lockedRoot: string) {
      await verifyRegistration();
      await verifySourceAsync();
      if (lockedRoot !== canonical) staleMigration();
      await verifyUnpublished();
      return existingClaim && receipt.claim ? { legacyClaim: receipt.claim.stamp } : undefined;
    },
    async beforeCommit() {
      await verifyRegistration();
      await verifySourceAsync();
      await verifyUnpublished();
      await ensureWorkspaceFoldersAsync(canonical);
      await verifySourceAsync();
    },
    async finish(baseline: WorkspaceSyncBaseline) {
      await verifyRegistration();
      // 先写同步基线，再删独立凭据；两步之间强退时，下次读到项目已有基线即视作凭据作废。
      const confirmed = await writeWorkspaceSyncBaselineAsync(target.settingsRoot, target.projectId, baseline, { created: true });
      if (confirmed) await writeLegacyMigrationReceipt(target.settingsRoot, target.projectId, receipt, { clear: true });
    },
    async abortIfUnclaimed() {
      // 尚未占名且盘上没有正本时（如旧稿读不了、半路被换、取锁失败），清掉本次刚记的开始凭据，不留垃圾。
      if (existingClaim || receipt.claim) return;
      if (await lstatIfPresentAsync(main).catch(() => true)) return;
      await writeLegacyMigrationReceipt(target.settingsRoot, target.projectId, receipt, { clear: true }).catch(() => undefined);
    },
    sourceHash: source.sourceHash,
  };
}

export async function migrateLegacyProjectFolderAsync(rootPath: string, target?: LegacyOpenTarget | LegacyRenameTarget): Promise<(WorkspaceProjectRecordV2 & { nativeDirectoryInstance?: string }) | null> {
  if (!hasDraftToMigrate(rootPath, !!target)) return null;
  const rename = target && "expectedName" in target ? target : undefined;
  const registered = target ? await prepareRegisteredMigration(rootPath, target) : undefined;
  if (target && !registered) return null;
  const expected = registered?.expected ?? await legacyDraftInstanceAsync(rootPath);
  const verifySource = () => {
    if (!expected || legacyDraftSourceInstance(rootPath) !== expected) staleMigration();
  };
  const verifySourceAsync = async () => {
    if (!expected || await legacyDraftSourceInstanceAsync(rootPath) !== expected) staleMigration();
  };
  let completed = false;
  try {
    return await withWorkspaceManifestStagedMutation(rootPath, (context) => {
      const proof: Omit<LegacyDraftProof, "sourcePath" | "contentHash"> = registered
        ? { ...registered.proof } : { verifySource, verifySourceAsync };
      let completedBaseline: WorkspaceSyncBaseline | undefined;
      if (registered) {
        registered.proof.verifySource();
        proof.complete = async () => {
          if (!completedBaseline) staleMigration();
          await registered.finish(completedBaseline);
          completed = true;
        };
      }
      const record = applyLegacyMigration(rootPath, context, proof, target?.projectId, registered?.sourceHash);
      if (!record || context.current) return record;
      if (!target) ensureWorkspaceFolders(context.canonicalRootPath);
      const nativeInstance = nativeDirectoryInstance(rootPath);
      const contentHash = context.manifestContentHash();
      if (rename && (!contentHash || !nativeInstance || record.id !== rename.projectId || record.name !== rename.expectedName)) {
        staleMigration();
      }
      if (registered && contentHash) {
        completedBaseline = { rootPath, revision: record.revision, contentHash, ...(nativeInstance && { nativeInstance }) };
      }
      return { ...record, nativeDirectoryInstance: nativeInstance ?? nativeDirectoryInstance(context.canonicalRootPath) };
    }, {},
    target && registered ? { sync: { settingsRoot: target.settingsRoot, rootPath, kind: "media", beforeCommit: registered.beforeCommit } } : {},
    registered?.beforeRead).catch(unreadableDraftIsNoDraft);
  } finally {
    if (!completed) await registered?.abortIfUnclaimed();
  }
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
