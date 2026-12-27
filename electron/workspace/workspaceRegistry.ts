import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { isDeepStrictEqual, TextDecoder } from "node:util";
import pLimit from "p-limit";
import { readJsonFile, retryOnSharingViolation, retryOnSharingViolationAsync, writeJsonFileAtomic, writeJsonFileAtomicAsync } from "../jsonFile";
import { PROJECT_DELETE_STATE_CHANGED_ERROR_NAME } from "../shared/projectDeleteIntent";
import { workspaceFolderCopyError } from "../shared/contracts/projectLocation";
import { logWarn } from "../logging/logger";
import { hasTrashReceipt, pendingTrashReceipts, reservedTrashTargets, updateTrashReceipts, type returnedNativeProjects, type TrashReceipt } from "./workspaceTrashReceipt";
import { readWorkspaceManifestSnapshotAsync } from "./workspaceManifest";
import { nativeDirectoryInstanceAsync, nativeOrigins, relocateWorkspaceBaselines, type WorkspaceRelocation } from "./workspaceSyncBaseline";
import {
  acquireRegistryLockAsync, assertPreviousWriter, checkLock, checkOrphan, currentMarker, registryBusy, registryLockOptions,
  registryWriter, releaseRegistryLockAsync, retryLock, type HeldRegistryLock,
} from "./workspaceRegistryLock";
import { workspaceEntryStatSync, workspaceProjectBackupFile, workspaceProjectFile } from "./workspacePaths";
import {
  normalizeRecentWorkspaceEntry,
  type RecentWorkspaceEntry,
  type WorkspaceOrigin,
} from "./workspaceTypes";

type ActiveAsyncRegistryLock = {
  entries: RecentWorkspaceEntry[] | null;
  syncEpoch: number;
  owner: fs.BigIntStats;
};

const activeAsyncRegistryLocks = new Map<string, ActiveAsyncRegistryLock>();
const transitioningRegistryLocks = new Set<string>();
const registryAsyncQueues = new Map<string, ReturnType<typeof pLimit>>();

function registryLockDir(settingsRoot: string): string {
  return `${recentWorkspacesPath(settingsRoot)}.lock`;
}

// 位置表只认识本机的裸数组。坏行和未来字段不得经 normalize 后无声消失。
function validateRegistry(raw: unknown): RecentWorkspaceEntry[] {
  if (!Array.isArray(raw)) throw new Error("Invalid workspace registry");
  const ids = new Set<string>();
  return raw.map((row: unknown) => {
    if (!row || typeof row !== "object" || Array.isArray(row)) throw new Error("Invalid workspace registry");
    const entry = normalizeRecentWorkspaceEntry(row);
    const lossy = Object.entries(row).some(([key, value]) =>
      !Object.prototype.hasOwnProperty.call(entry, key) || Reflect.get(entry, key) !== value,
    );
    if (
      lossy || !entry.id.trim() || entry.id !== entry.id.trim() || ids.has(entry.id)
      || !path.isAbsolute(entry.rootPath) || entry.rootPath.includes("\0")
      || (entry.nativeRootPath && (!path.isAbsolute(entry.nativeRootPath) || entry.nativeRootPath.includes("\0")))
    ) throw new Error("Invalid workspace registry");
    ids.add(entry.id);
    return entry;
  });
}

function decodeRegistry(bytes: Buffer): RecentWorkspaceEntry[] {
  try {
    const text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
    return validateRegistry(JSON.parse(text));
  } catch {
    // 不把 JSON 片段或带路径的字段值传给界面。文件系统错误仍由读取层原样上抛。
    throw new Error("Invalid workspace registry");
  }
}

// 只记本进程见过的表，不能据此恢复目录或项目。原件消失时禁止把重试当作首次启动。
const observedRegistries = new Set<string>();

function handleRegistryReadError(file: string, error: unknown): RecentWorkspaceEntry[] {
  if ((error as NodeJS.ErrnoException)?.code === "ENOENT") {
    if (!observedRegistries.has(file)) return [];
    throw new Error("Workspace registry missing");
  }
  observedRegistries.add(file);
  throw error;
}

function readRegistryDisk(settingsRoot: string): RecentWorkspaceEntry[] {
  const registryPath = recentWorkspacesPath(settingsRoot);
  let bytes: Buffer;
  try {
    bytes = retryOnSharingViolation(() => fs.readFileSync(registryPath));
  } catch (error) {
    return handleRegistryReadError(registryPath, error);
  }
  observedRegistries.add(registryPath);
  return decodeRegistry(bytes);
}

async function readRegistryDiskAsync(settingsRoot: string): Promise<RecentWorkspaceEntry[]> {
  const registryPath = recentWorkspacesPath(settingsRoot);
  let bytes: Buffer;
  try {
    bytes = await retryOnSharingViolationAsync(() => fsp.readFile(registryPath));
  } catch (error) {
    return handleRegistryReadError(registryPath, error);
  }
  observedRegistries.add(registryPath);
  return decodeRegistry(bytes);
}

function readRecentWorkspaceEntries(settingsRoot: string): RecentWorkspaceEntry[] {
  const active = activeAsyncRegistryLocks.get(registryLockDir(settingsRoot));
  return active?.entries ? active.entries.map(normalizeRecentWorkspaceEntry) : readRegistryDisk(settingsRoot);
}

function writeRecentWorkspaces(settingsRoot: string, entries: RecentWorkspaceEntry[], owner: fs.BigIntStats): void {
  validateRegistry(entries);
  checkLock(owner, workspaceEntryStatSync(registryLockDir(settingsRoot)));
  const file = recentWorkspacesPath(settingsRoot);
  writeJsonFileAtomic(file, entries);
  observedRegistries.add(file);
  const active = activeAsyncRegistryLocks.get(registryLockDir(settingsRoot));
  if (active) {
    active.entries = entries;
    active.syncEpoch += 1;
  }
}

async function writeRecentWorkspacesAsync(settingsRoot: string, entries: RecentWorkspaceEntry[]): Promise<void> {
  validateRegistry(entries);
  const file = recentWorkspacesPath(settingsRoot);
  await writeJsonFileAtomicAsync(file, entries);
  observedRegistries.add(file);
}

// Legacy synchronous entry points keep their original wait budget. Interactive
// saves, background discovery and recovery all use the async writer.
function removeMarker(lock: string, owner: fs.BigIntStats) {
  retryOnSharingViolation(() => {
    checkLock(owner, workspaceEntryStatSync(lock));
    fs.unlinkSync(lock);
  });
}

function acquireRegistryLock(lock: string): HeldRegistryLock {
  const root = path.dirname(lock);
  const spin = new Int32Array(new SharedArrayBuffer(4));
  const deadline = process.uptime() + 3;
  fs.mkdirSync(root, { recursive: true });
  for (;;) {
    try {
      const previous = currentMarker(lock);
      if (previous && !previous.isFile()) throw registryBusy();
      const lease = registryWriter.acquire(root, registryLockOptions);
      try {
        if (previous) {
          const remaining = currentMarker(lock);
          if (remaining) {
            checkOrphan(previous, remaining);
            assertPreviousWriter(readJsonFile(lock), lease);
            removeMarker(lock, previous);
          }
        }
        const from = path.join(lease.lockDir, "owner.json");
        const owner = workspaceEntryStatSync(from);
        retryOnSharingViolation(() => fs.linkSync(from, lock));
        checkLock(owner, workspaceEntryStatSync(lock));
        return { lease, owner };
      } catch (error) {
        registryWriter.release(lease);
        throw error;
      }
    } catch (error) {
      retryLock(error, deadline);
      Atomics.wait(spin, 0, 0, 10);
    }
  }
}

function releaseRegistryLock(lock: string, { lease, owner }: HeldRegistryLock) {
  try {
    registryWriter.assertOwned(lease);
    removeMarker(lock, owner);
  } finally { registryWriter.release(lease); }
}

type RegistryOutcome<T> = { value: T } | { error: unknown };

// 正文失败优先。正文已完成后，释放失败必须交给调用方，不能据此重放写入。
function registryResult<T>(outcome: RegistryOutcome<T>, releaseFailure?: { error: unknown }): T {
  if ("error" in outcome) {
    if (releaseFailure) logWarn("workspace", "registry-lock-release-failed", undefined, releaseFailure.error);
    throw outcome.error;
  }
  if (releaseFailure) throw releaseFailure.error;
  return outcome.value;
}

function withRegistryLock<T>(settingsRoot: string, fn: (owner: fs.BigIntStats) => T): T {
  const lockDir = registryLockDir(settingsRoot);
  const active = activeAsyncRegistryLocks.get(lockDir);
  if (active) {
    checkLock(active.owner, retryOnSharingViolation(() => workspaceEntryStatSync(lockDir)));
    return fn(active.owner);
  }
  if (transitioningRegistryLocks.has(lockDir)) throw registryBusy();
  const held = acquireRegistryLock(lockDir);
  let outcome: RegistryOutcome<T>;
  try {
    outcome = { value: fn(held.owner) };
  } catch (error) {
    outcome = { error };
  }
  try {
    releaseRegistryLock(lockDir, held);
  } catch (error) {
    return registryResult(outcome, { error });
  }
  return registryResult(outcome);
}

async function withRegistryLockAsync<T>(
  settingsRoot: string,
  run: (owner: fs.BigIntStats) => Promise<T>,
): Promise<T> {
  const lockDir = registryLockDir(settingsRoot);
  const limit = registryAsyncQueues.get(lockDir) ?? pLimit(1);
  registryAsyncQueues.set(lockDir, limit);
  try {
    return await limit(async () => {
      transitioningRegistryLocks.add(lockDir);
      try {
        const held = await acquireRegistryLockAsync(lockDir);
        let outcome: RegistryOutcome<T>;
        try {
          outcome = { value: await run(held.owner) };
        } catch (error) {
          outcome = { error };
        }
        try {
          await releaseRegistryLockAsync(lockDir, held);
        } catch (error) {
          return registryResult(outcome, { error });
        }
        return registryResult(outcome);
      } finally {
        transitioningRegistryLocks.delete(lockDir);
      }
    });
  } finally {
    if (registryAsyncQueues.get(lockDir) === limit && limit.activeCount === 0 && limit.pendingCount === 0) {
      registryAsyncQueues.delete(lockDir);
    }
  }
}

function mutateRegistryAsync<T>(
  settingsRoot: string,
  mutate: (entries: RecentWorkspaceEntry[]) => { result: T; nextEntries: RecentWorkspaceEntry[] | null },
): Promise<T> {
  const lockDir = registryLockDir(settingsRoot);
  return withRegistryLockAsync(settingsRoot, async owner => {
    // 只有普通登记可合入同进程同步写。恢复绝不把待核准的内容作为活动快照。
    const active: ActiveAsyncRegistryLock = { entries: null, syncEpoch: 0, owner };
    activeAsyncRegistryLocks.set(lockDir, active);
    try {
      const epochBeforeRead = active.syncEpoch;
      const diskEntries = await readRegistryDiskAsync(settingsRoot);
      const baseEntries = active.syncEpoch !== epochBeforeRead && active.entries ? active.entries : diskEntries;
      const { result, nextEntries } = mutate(baseEntries);
      if (nextEntries !== null) {
        active.entries = nextEntries;
        for (;;) {
          checkLock(owner, await fsp.lstat(lockDir, { bigint: true }));
          const target = active.entries!;
          const epochAtWrite = active.syncEpoch;
          await writeRecentWorkspacesAsync(settingsRoot, target);
          if (active.syncEpoch === epochAtWrite) break;
        }
      }
      return result;
    } finally {
      activeAsyncRegistryLocks.delete(lockDir);
    }
  });
}

function sortRecentWorkspaces(entries: RecentWorkspaceEntry[]): RecentWorkspaceEntry[] {
  return [...entries].sort((a, b) => b.lastOpenedAt - a.lastOpenedAt || a.name.localeCompare(b.name));
}

function withMissingState(entry: RecentWorkspaceEntry): RecentWorkspaceEntry {
  return {
    ...entry,
    missing: !fs.existsSync(entry.rootPath),
  };
}

export function recentWorkspacesPath(settingsRoot: string): string {
  return path.join(path.resolve(settingsRoot), "recent-workspaces.json");
}

export function listRecentWorkspaces(settingsRoot: string): RecentWorkspaceEntry[] {
  return sortRecentWorkspaces(readRecentWorkspaceEntries(settingsRoot).map((entry) => withMissingState(entry)));
}

/**
 * 项目库列表用的异步读：注册表本身是一个小 JSON（一次同步读），「文件夹还在不在」这一项
 * 逐个项目一次 stat——几十个项目就是几十次系统调用，放线程池里并发做（上限由调用方给），不占主进程事件循环。
 */
export async function listRecentWorkspacesAsync(
  settingsRoot: string,
  limit: <T>(task: () => Promise<T>) => Promise<T>,
): Promise<RecentWorkspaceEntry[]> {
  const entries = readRecentWorkspaceEntries(settingsRoot);
  const origins = await nativeOrigins(settingsRoot);
  const withState = await Promise.all(
    entries.map((entry) =>
      limit(async () => ({
        ...entry,
        missing: !(await origins.available(entry.id, entry.rootPath)),
      })),
    ),
  );
  return sortRecentWorkspaces(withState);
}

// 内容哈希包含身份字段。核对整份原始正本，并要求主备已有同一个确定的身份，不能补写或修复。
export async function verifiedWorkspaceSnapshot(id: string, prior: WorkspaceRelocation["prior"], rootPath: string) {
  const record = await readWorkspaceManifestSnapshotAsync(rootPath, { requireSettledIdentity: true, expectedHash: prior.contentHash });
  return record?.id === id && record.revision === prior.revision ? record : null;
}

/** 新建项目只核对登记名，不逐个访问项目目录。 */
export function registeredProjectNames(settingsRoot: string): string[] {
  return readRecentWorkspaceEntries(settingsRoot).map(entry => entry.name);
}

/** 只要已登记项目的 id（不查盘）：「有没有在跑的任务」这类只按 id 找别处记录的读法用它，不必拿全库摘要。 */
export function listRegisteredProjectIds(settingsRoot: string): string[] {
  return readRecentWorkspaceEntries(settingsRoot).map((entry) => entry.id);
}

/** id → 项目文件夹路径（只读注册表，不查盘）：批量状态检查按 id 找文件夹用，不必每个项目都读一遍清单。 */
export function listRegisteredWorkspaceRoots(settingsRoot: string): Map<string, string> {
  return new Map(readRecentWorkspaceEntries(settingsRoot).map((entry) => [entry.id, path.resolve(entry.rootPath)]));
}

/** 批量检查、点卡与正文读取共用。与同步读一样优先看同进程正在发布的条目。 */
async function registeredEntriesAsync(settingsRoot: string) {
  const key = registryLockDir(settingsRoot);
  const active = () => activeAsyncRegistryLocks.get(key)?.entries;
  const entries = active() ?? await readRegistryDiskAsync(settingsRoot);
  return active() ?? entries;
}

export async function listRegisteredWorkspaceRootsAsync(settingsRoot: string): Promise<Map<string, string>> {
  const entries = await registeredEntriesAsync(settingsRoot);
  return new Map(entries.map(entry => [entry.id, path.resolve(entry.rootPath)]));
}

export async function findRegisteredWorkspaceRootAsync(settingsRoot: string, projectId: string): Promise<string | null> {
  if (!projectId || projectId !== projectId.trim()) return null;
  const entry = (await registeredEntriesAsync(settingsRoot)).find(item => item.id === projectId);
  return entry ? path.resolve(entry.rootPath) : null;
}

export function findRecentWorkspace(
  settingsRoot: string,
  projectId: string,
): RecentWorkspaceEntry | null {
  const id = String(projectId || "").trim();
  if (!id) return null;
  const entry = readRecentWorkspaceEntries(settingsRoot).find((item) => item.id === id);
  return entry ? withMissingState(entry) : null;
}

function storedOrigin(entry: RecentWorkspaceEntry | undefined): WorkspaceOrigin | undefined {
  if (entry?.source === "native" && entry.nativeRootPath) {
    return { source: "native", nativeRootPath: path.resolve(entry.nativeRootPath) };
  }
  return entry?.source === "folder" ? { source: "folder" } : undefined;
}

function strictDescendantOf(rootPath: string, candidatePath: string): boolean {
  const root = path.resolve(rootPath);
  const candidate = path.resolve(candidatePath);
  return candidate !== root && candidate.startsWith(`${root}${path.sep}`);
}

function computeBackfilledOrigins(entries: RecentWorkspaceEntry[], nativeRootPath: string): RecentWorkspaceEntry[] | null {
  let changed = false;
  const next = entries.map((entry) => {
    if (storedOrigin(entry)) return entry;
    changed = true;
    return normalizeRecentWorkspaceEntry({
      ...entry,
      ...(strictDescendantOf(nativeRootPath, entry.rootPath)
        ? { source: "native", nativeRootPath }
        : { source: "folder" }),
    });
  });
  return changed ? sortRecentWorkspaces(next) : null;
}

/**
 * 老 registry 没有来源字段。切换默认位置前，必须用“旧默认根”冻结一次来源；之后永不重算。
 */
export function backfillWorkspaceOrigins(
  settingsRoot: string,
  defaultProjectsRoot: string,
): void {
  if (readRecentWorkspaceEntries(settingsRoot).every((entry) => Boolean(storedOrigin(entry)))) return;
  const nativeRootPath = path.resolve(defaultProjectsRoot);
  return withRegistryLock(settingsRoot, (owner) => {
    const sorted = computeBackfilledOrigins(readRecentWorkspaceEntries(settingsRoot), nativeRootPath);
    if (sorted) writeRecentWorkspaces(settingsRoot, sorted, owner);
  });
}

/**
 * 「项目 id → 项目文件夹」的一条登记（概念 project.location 的唯一写入口，收敛单 2026-10-29）。
 * rootPath 必须由调用方显式给出：用户这次打开 / 新建的目录、保存与恢复时登记里的同一路径、启动对账扫到的目录。
 * 这里不收清单 record：清单里的 lastKnownRootPath 是创建时写下的旧提示，改名 / 挪走 / 复制之后就是错的
 * （05-31 起登记抄它，选文件夹打开改名后的目录却登记成旧路径——用户报的「提示文件夹不存在」）。
 */
export type WorkspaceLocationBinding = {
  id: string;
  name: string;
  rootPath: string;
  origin?: WorkspaceOrigin;
};

/** 同一个 id 已经绑在另一个还装着它的文件夹上：要绑的是副本（或原件被复制后的另一份）。 */
export type WorkspaceLocationConflict = {
  binding: WorkspaceLocationBinding;
  boundRootPath: string;
  boundName: string;
};

/**
 * 这个文件夹现在装的是哪个项目：依次读 .nomi/project.json、.nomi 里的备份（只剩备份时打开会从它恢复）、老格式根上
 * project.json 的 id 字段。只读文件、不取清单锁、不写。
 */
export function readWorkspaceFolderProjectId(rootPath: string): string | null {
  const candidates = [
    () => workspaceProjectFile(rootPath),
    () => workspaceProjectBackupFile(rootPath),
    () => path.join(path.resolve(rootPath), "project.json"),
  ];
  for (const candidate of candidates) {
    try {
      const raw = JSON.parse(fs.readFileSync(candidate(), "utf8")) as { id?: unknown } | null;
      if (raw && typeof raw === "object" && typeof raw.id === "string" && raw.id.trim()) return raw.id.trim();
    } catch {
      // 不在 / 读不出 / 越界：看下一个
    }
  }
  return null;
}

function sameFolder(left: string, right: string): boolean {
  const a = path.resolve(left);
  const b = path.resolve(right);
  if (path.relative(a, b) === "") return true;
  try {
    return path.relative(fs.realpathSync(a), fs.realpathSync(b)) === "";
  } catch {
    return false;
  }
}

/**
 * 不变量 ⑤：同一个 id 已经登记在另一个文件夹上、那个文件夹还在而且还装着这个 id → 不改绑（协调 2026-10-29：先拒绝，
 * 「改用哪个」的确认框走设计流程后再做）。原登记的文件夹不在了、或已经不是这个项目 → 可以改绑（改名 / 挪走后重开）。
 */
function liveBindingConflict(entries: RecentWorkspaceEntry[], binding: WorkspaceLocationBinding): WorkspaceLocationConflict | null {
  const existing = entries.find((entry) => entry.id === binding.id);
  if (!existing || sameFolder(existing.rootPath, binding.rootPath)) return null;
  if (readWorkspaceFolderProjectId(existing.rootPath) !== binding.id) return null;
  return { binding, boundRootPath: existing.rootPath, boundName: existing.name };
}

function assertExplicitBinding(binding: WorkspaceLocationBinding): void {
  if (!binding || typeof binding.id !== "string" || !binding.id.trim()) throw new Error("bindWorkspaceLocation requires a project id");
  if (typeof binding.rootPath !== "string" || !binding.rootPath.trim()) {
    throw new Error("bindWorkspaceLocation requires the rootPath the user opened or created");
  }
}

function entryForBinding(binding: WorkspaceLocationBinding, origin: WorkspaceOrigin | undefined): RecentWorkspaceEntry {
  return normalizeRecentWorkspaceEntry({
    id: binding.id,
    name: binding.name,
    rootPath: path.resolve(binding.rootPath),
    lastOpenedAt: Date.now(),
    missing: false,
    ...origin,
  });
}

/** 单条与批量共用的合并（唯一实现，P1）。 */
function mergeWorkspaceBinding(entries: RecentWorkspaceEntry[], binding: WorkspaceLocationBinding): RecentWorkspaceEntry[] {
  const existing = entries.find((entry) => entry.id === binding.id);
  const rootPath = path.resolve(binding.rootPath);
  // 位置没变：已冻结的来源优先（保存 / 恢复 / 再发现都不能把外部项目改成 native）。
  // 位置变了（改名 / 挪走后重开、启动对账接回）：来源描述的是新位置，由调用方说。
  const samePlace = existing ? sameFolder(existing.rootPath, rootPath) : false;
  const effectiveOrigin = samePlace ? (storedOrigin(existing) ?? binding.origin) : (binding.origin ?? storedOrigin(existing));
  const nextEntry = withMissingState(entryForBinding(binding, effectiveOrigin));
  return [nextEntry, ...entries.filter((entry) => entry.id !== binding.id)];
}

type WorkspaceFolderCandidate =
  | Pick<WorkspaceLocationBinding, "id" | "rootPath" | "name">
  | { id: null; requestedId: string | undefined };

function assertFolderCandidate(entries: RecentWorkspaceEntry[], candidate: WorkspaceFolderCandidate): void {
  if (candidate.id === null) {
    // 新目录没有清单，输入 id 只能用来拒绝冲突，不能证明是原项目或重试。
    if (candidate.requestedId && entries.some((entry) => entry.id === candidate.requestedId)) {
      throw new Error("Workspace id is already registered");
    }
    return;
  }
  const conflict = liveBindingConflict(entries, candidate);
  if (conflict) throw workspaceFolderCopyError({ projectName: conflict.boundName, originalRootPath: conflict.boundRootPath });
}

// 检查实际文件，也保留同进程进行中的冲突提示。这里只能提前拒绝，不能代替登记时重查。
function checkBeforeInitialization(settingsRoot: string, disk: RecentWorkspaceEntry[], candidate: WorkspaceFolderCandidate): RecentWorkspaceEntry[] {
  assertFolderCandidate(disk, candidate);
  const pending = activeAsyncRegistryLocks.get(registryLockDir(settingsRoot))?.entries;
  if (pending) assertFolderCandidate(pending, candidate);
  return pending ?? disk;
}

export function assertWorkspaceFolderBindable(settingsRoot: string, candidate: WorkspaceFolderCandidate): void {
  checkBeforeInitialization(settingsRoot, readRegistryDisk(settingsRoot), candidate);
}

export async function assertWorkspaceFolderBindableAsync(settingsRoot: string, candidate: WorkspaceFolderCandidate): Promise<string[]> {
  // 自动命名复用刚核过的登记，避免在主线程再读一遍整表。
  const entries = checkBeforeInitialization(settingsRoot, await readRegistryDiskAsync(settingsRoot), candidate);
  return entries.map(entry => entry.name);
}

/** 单条登记：新建 / 打开 / 保存 / 恢复。撞上还在的原件抛 WorkspaceFolderCopyError，登记不动。 */
export function bindWorkspaceLocation(settingsRoot: string, binding: WorkspaceLocationBinding): RecentWorkspaceEntry[] {
  assertExplicitBinding(binding);
  // 锁内重读→改→写：与并发的 host/app 串行，杜绝「后写覆盖先写丢条目」。
  return withRegistryLock(settingsRoot, (owner) => {
    const entries = readRecentWorkspaceEntries(settingsRoot);
    const conflict = liveBindingConflict(entries, binding);
    if (conflict) throw workspaceFolderCopyError({ projectName: conflict.boundName, originalRootPath: conflict.boundRootPath });
    const next = sortRecentWorkspaces(mergeWorkspaceBinding(entries, binding));
    writeRecentWorkspaces(settingsRoot, next, owner);
    return next;
  });
}

// missing is probed on read. Compare only the registration that authorized the action.
function sameRegistration(current: RecentWorkspaceEntry | undefined, observed: RecentWorkspaceEntry | null) {
  return current && observed
    ? isDeepStrictEqual({ ...current, missing: false }, { ...observed, missing: false })
    : !current && !observed;
}

/** 异步保存 / 新建热路径用的单条登记：同一份合并与冲突判据，锁等待与原子写均走异步定时器，不占主线程。 */
export function bindWorkspaceLocationAsync(
  settingsRoot: string,
  binding: WorkspaceLocationBinding,
  observed?: RecentWorkspaceEntry,
): Promise<RecentWorkspaceEntry[]> {
  assertExplicitBinding(binding);
  return mutateRegistryAsync(settingsRoot, (entries) => {
    // A completed save may refresh the registration it started from, never create or replace one.
    if (observed && !sameRegistration(entries.find(item => item.id === binding.id), observed)) {
      return { result: entries, nextEntries: null };
    }
    const conflict = liveBindingConflict(entries, binding);
    if (conflict) throw workspaceFolderCopyError({ projectName: conflict.boundName, originalRootPath: conflict.boundRootPath });
    const next = sortRecentWorkspaces(mergeWorkspaceBinding(entries, binding));
    return { result: next, nextEntries: next };
  });
}

// 扫描只增不改。原件接续与普通新增分开裁决，旧名称、来源、排序和最近打开时间均不从扫描结果回填。
async function reconnectNativeFolders(
  settingsRoot: string,
  entries: RecentWorkspaceEntry[],
  bindings: WorkspaceLocationBinding[],
  observed: ReadonlyMap<string, RecentWorkspaceEntry>,
) {
  const origins = await nativeOrigins(settingsRoot);
  const current = new Map(entries.map(entry => [entry.id, entry]));
  const additions: WorkspaceLocationBinding[] = [];
  const moves = new Map<string, string | null>();
  const legacy = new Map<string, WorkspaceRelocation>();
  const absent = (file: string) => fsp.lstat(file).then(() => false, (error: NodeJS.ErrnoException) => error.code === "ENOENT");
  for (const binding of bindings) {
    const { id, rootPath, origin } = binding;
    const old = observed.get(id);
    if (!old) {
      if (current.has(id) || await origins.accepts(id, rootPath, true)) additions.push(binding);
      continue;
    }
    // 用户已解绑、另开或保存：不准把过期候选当作新项目，也不覆盖新登记。
    if (!sameRegistration(current.get(id), old)) continue;
    additions.push(binding);
    const parent = old.nativeRootPath;
    if (old.source !== "native" || origin?.source !== "native" || parent !== origin.nativeRootPath
      || parent !== path.dirname(old.rootPath) || parent !== path.dirname(rootPath)
      || entries.some(row => path.relative(row.rootPath, rootPath) === "")) continue;
    const baseline = origins.confirmed(id);
    if (!baseline || path.dirname(baseline.rootPath) !== parent || !await absent(old.rootPath)
      || !await origins.accepts(id, rootPath)) continue;
    try {
      const meta = path.join(rootPath, ".nomi");
      const quiet = async () => await absent(path.join(meta, "manifest-transaction.lock"))
        && await absent(path.join(meta, "removed-from-library"));
      if (!await quiet() || !(await fsp.lstat(path.join(meta, "project.json"))).isFile()
        || !(await fsp.lstat(path.join(meta, "project.backup.json"))).isFile()) continue;
      if (!await verifiedWorkspaceSnapshot(id, baseline, rootPath) || !await quiet()) continue;
      if (!baseline.nativeInstance) {
        // 老版未记目录实例。只在原父目录里有唯一候选、确认字节和身份均吻合时接回，不继承删除权。
        const instance = await nativeDirectoryInstanceAsync(rootPath);
        if (!instance || baseline.rootPath !== old.rootPath || bindings.filter(row => row.id === id).length !== 1) continue;
        legacy.set(id, { id, prior: baseline, rootPath, instance });
      }
      moves.set(id, moves.has(id) ? null : rootPath);
    } catch {
      logWarn("workspace", "native-reconnect-unreadable", { projectId: id });
    }
  }
  if (moves.size) {
    const latest = await nativeOrigins(settingsRoot);
    for (const [id, root] of moves) {
      if (!root || !await absent(observed.get(id)!.rootPath) || !await latest.accepts(id, root)
        || !latest.confirmed(id) || !isDeepStrictEqual(latest.confirmed(id), origins.confirmed(id))) moves.delete(id);
    }
  }
  return {
    additions,
    upgrades: [...legacy.values()].filter(move => moves.get(move.id) === move.rootPath),
    entries: moves.size ? entries.map(entry => {
      const rootPath = moves.get(entry.id);
      if (rootPath && legacy.has(entry.id)) {
        return { ...entry, rootPath, source: "folder" as const, nativeRootPath: undefined, missing: false };
      }
      return rootPath ? { ...entry, rootPath, missing: false } : entry;
    }) : entries,
  };
}

function applyWorkspaceBindingsBatch(
  initialEntries: RecentWorkspaceEntry[],
  bindings: WorkspaceLocationBinding[],
): { entries: RecentWorkspaceEntry[]; conflicts: WorkspaceLocationConflict[]; changed: boolean } {
  let entries = initialEntries;
  const conflicts: WorkspaceLocationConflict[] = [];
  let changed = false;
  for (const binding of bindings) {
    // Discovery can only add. An explicit open or save may have won while the scan waited.
    const existing = entries.find(row => row.id === binding.id || path.relative(row.rootPath, binding.rootPath) === "");
    if (existing) {
      if (existing.id !== binding.id || path.resolve(existing.rootPath) !== path.resolve(binding.rootPath)) {
        conflicts.push({ binding, boundRootPath: existing.rootPath, boundName: existing.name });
      }
      continue;
    }
    entries = mergeWorkspaceBinding(entries, binding);
    changed = true;
  }
  return { entries: sortRecentWorkspaces(entries), conflicts, changed };
}

/**
 * 首次发现批量登记，一次取锁、一次读表、最多一次写入。已有位置（包括离线位置）不因同号候选改绑。
 * 还原只接受持有本机删除凭据、先前登记在旧默认位置的原生项目。显式选回仍需独立确认。
 */
export async function bindWorkspaceLocations(
  settingsRoot: string,
  bindings: WorkspaceLocationBinding[],
  restored: Awaited<ReturnType<typeof returnedNativeProjects>> = [],
  observed?: ReadonlyMap<string, RecentWorkspaceEntry>,
): Promise<{ entries: RecentWorkspaceEntry[]; conflicts: WorkspaceLocationConflict[] }> {
  for (const binding of bindings) assertExplicitBinding(binding);
  if (!bindings.length && !restored.length) {
    return { entries: sortRecentWorkspaces(await readRegistryDiskAsync(settingsRoot)), conflicts: [] };
  }

  return withRegistryLockAsync(settingsRoot, async owner => {
    const entries = await readRegistryDiskAsync(settingsRoot);
    const pending = restored.length ? await pendingTrashReceipts(settingsRoot) : [];
    // 线索只限制自动发现。显式打开仍走原来的用户确认。
    const reserved = await reservedTrashTargets(settingsRoot);
    const candidates = reserved ? bindings.filter(binding => !reserved(binding.id, binding.rootPath)) : [...bindings];
    const scan = observed && candidates.length
      ? await reconnectNativeFolders(settingsRoot, entries, candidates, observed)
      : { entries, additions: candidates, upgrades: [] };
    const accepted = scan.additions;
    const restoredIds = new Set<string>();
    for (const { binding, verify } of restored) {
      if (entries.some(entry => entry.id === binding.id || path.relative(entry.rootPath, binding.rootPath) === "")) continue;
      if (await verify(pending)) {
        accepted.push(binding);
        restoredIds.add(binding.id);
      }
    }
    const { entries: next, conflicts, changed } = applyWorkspaceBindingsBatch(scan.entries, accepted);
    if (changed || scan.entries !== entries) {
      checkLock(owner, await fsp.lstat(registryLockDir(settingsRoot), { bigint: true }));
      await writeRecentWorkspacesAsync(settingsRoot, next);
      if (scan.upgrades.length && !relocateWorkspaceBaselines(settingsRoot, scan.upgrades)) throw new Error("Workspace folder changed");
      // 写入登记成功后才消费线索。若两步间退出，下次发现跳过已经登记的项目。
      if (restoredIds.size) {
        try { await updateTrashReceipts(settingsRoot, restoredIds); }
        catch { logWarn("workspace", "trash-receipt-unavailable", {}); }
      }
    }
    return { entries: next, conflicts };
  });
}

/**
 * 发现阶段的对账输入（性能根因边界一）：registry 里已知的 rootPath 集合，已 `path.resolve`
 * 归一化。发现阶段据此跳过已注册目录——不读它们的 manifest、也不重注册它们。
 */
export function listRegisteredRootPaths(settingsRoot: string, observed?: Map<string, RecentWorkspaceEntry>): Set<string> {
  const known = new Set<string>();
  for (const entry of readRecentWorkspaceEntries(settingsRoot)) {
    observed?.set(entry.id, entry);
    if (!entry.rootPath) continue;
    known.add(path.resolve(entry.rootPath));
    // registry 存的是 path.resolve 过的路径，而扫盘拿到的目录可能经由符号链接
    // （macOS 的 /tmp → /private/tmp）。两侧都登记 realpath，保证能对上。
    try {
      known.add(fs.realpathSync(entry.rootPath));
    } catch {
      /* 目录已不存在：resolve 版本已登记，足够跳过 */
    }
  }
  return known;
}

export async function removeWorkspaceReference(
  settingsRoot: string, projectId: string, receipt?: TrashReceipt,
  intent?: { observed: RecentWorkspaceEntry | null; movedToTrash?: true },
): Promise<RecentWorkspaceEntry[]> {
  return withRegistryLockAsync(settingsRoot, async owner => {
    const entries = await readRegistryDiskAsync(settingsRoot);
    const entry = entries.find(item => item.id === projectId);
    if (intent && !sameRegistration(entry, intent.observed)) {
      // The original folder was moved. Do not undo a new open or attach the old receipt to it.
      if (intent.movedToTrash) return entries;
      throw Object.assign(new Error(`${PROJECT_DELETE_STATE_CHANGED_ERROR_NAME}: project location changed; refresh and confirm again`),
        { name: PROJECT_DELETE_STATE_CHANGED_ERROR_NAME });
    }
    if (intent?.movedToTrash && entry) {
      // Same name and clock tick can produce identical registry rows even for two different directories.
      try { await fsp.lstat(entry.rootPath); return entries; }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") return entries; }
    }
    if (receipt && (receipt.id !== projectId || entry?.rootPath !== receipt.rootPath || entry.source !== "native"
      || entry.nativeRootPath !== path.dirname(receipt.rootPath))) return entries;
    const forget = new Set([projectId]);
    if (!receipt && await hasTrashReceipt(settingsRoot, projectId)) await updateTrashReceipts(settingsRoot, forget);
    if (!entry) return entries;
    const next = entries.filter(item => item.id !== projectId);
    checkLock(owner, await fsp.lstat(registryLockDir(settingsRoot), { bigint: true }));
    await writeRecentWorkspacesAsync(settingsRoot, next);
    if (receipt) {
      try { await updateTrashReceipts(settingsRoot, forget, receipt); }
      catch { logWarn("workspace", "trash-receipt-unavailable", { projectId }); }
    }
    return next;
  });
}

// 仅用于桌面明确找回位置。只有能证明是旧格式的损坏才可提议替换。
function recoveryRows(bytes: Buffer) {
  if (bytes.every(byte => byte === 0)) return { damaged: true, entries: [], rejected: [] };
  const text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
  if (/^\s*\{\s*\}\s*$/.test(text)) return { damaged: true, entries: [], rejected: [] };
  let rows: unknown;
  try {
    rows = JSON.parse(text);
  } catch {
    // 只补本程序实际序列化的尾部结构符用于核验，不猜字段内容，不修复未识别的残段。
    for (const suffix of ["}\n]\n", "]\n", "}]", "]"]) {
      try {
        const candidate: unknown = JSON.parse(text + suffix);
        const entries = validateRegistry(candidate);
        if (entries.length && (JSON.stringify(candidate, null, 2) + "\n" === text + suffix
          || JSON.stringify(candidate) === text + suffix)) return { damaged: true, entries, rejected: [] };
      } catch { /* 下一个旧版结尾 */ }
    }
    return null;
  }
  if (!Array.isArray(rows)) return null;
  const entries: RecentWorkspaceEntry[] = [];
  const rejected: { id?: string; rootPath?: string }[] = [];
  const known = new Set(["id", "name", "rootPath", "lastOpenedAt", "missing", "source", "nativeRootPath"]);
  for (const row of rows) {
    if (row === null) { rejected.push({}); continue; }
    if (typeof row !== "object" || Array.isArray(row) || Object.keys(row).some(key => !known.has(key))
      || ("source" in row && row.source !== "native" && row.source !== "folder")) return null;
    try {
      entries.push(...validateRegistry([row]));
    } catch {
      // 残行可用于拒绝冲突，不能把其中的字符串当成可访问的路径。
      if (Object.values(row).some(value => value !== null && typeof value === "object")) return null;
      if (typeof row.id === "string" && row.id.trim() && typeof row.rootPath === "string" && path.isAbsolute(row.rootPath)) {
        // 这条登记仍可能指向一个项目，不把它作为无位置的坏行丢弃。
        return null;
      }
      rejected.push({
        id: typeof row.id === "string" ? row.id.trim() : undefined,
        rootPath: typeof row.rootPath === "string" ? row.rootPath : undefined,
      });
    }
  }
  if ((!entries.length && rows.length) || new Set(entries.map(row => row.id)).size !== entries.length) return null;
  if (rejected.some(row => entries.some(entry => row.id === entry.id
    || (row.rootPath && path.isAbsolute(row.rootPath) && path.relative(row.rootPath, entry.rootPath) === "")))) return null;
  return { damaged: rejected.length > 0, entries, rejected };
}

async function recoveryBytes(file: string): Promise<Buffer | null> {
  let stat: fs.Stats;
  try {
    stat = await fsp.lstat(file);
  } catch (error) {
    handleRegistryReadError(file, error);
    return null;
  }
  observedRegistries.add(file);
  if (!stat.isFile() || stat.nlink !== 1) throw new Error("Workspace registry unavailable");
  return fsp.readFile(file);
}

async function archiveMatches(target: string, bytes: Buffer) {
  const copy = await fsp.lstat(target);
  return copy.isFile() && copy.nlink === 1 && (await fsp.readFile(target)).equals(bytes);
}

async function keepRegistryBytes(target: string, bytes: Buffer): Promise<void> {
  const handle = await fsp.open(target, "wx", 0o600);
  try {
    await handle.writeFile(bytes);
    await handle.sync();
  } finally {
    await handle.close();
  }
  if (!await archiveMatches(target, bytes)) throw new Error("Workspace registry copy mismatch");
}

/** 仅供位置恢复流程使用。原字节留在闭包内，与实际提交前的磁盘内容比对。 */
export async function inspectRegistryForRecovery(settingsRoot: string, allowExisting = false) {
  const file = recentWorkspacesPath(settingsRoot);
  const lockDir = registryLockDir(settingsRoot);
  async function busy() {
    if (registryAsyncQueues.has(lockDir)) return true;
    try {
      await fsp.lstat(lockDir);
      return true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException)?.code !== "ENOENT") throw error;
      return registryAsyncQueues.has(lockDir);
    }
  }
  const readOnly = await busy();
  if (readOnly && !allowExisting) throw registryBusy();
  const bytes = await recoveryBytes(file);
  let parsed: ReturnType<typeof recoveryRows>;
  try { parsed = bytes ? recoveryRows(bytes) : { damaged: false, entries: [], rejected: [] }; }
  catch { return null; }
  if (!parsed) return null;
  const { entries, damaged, rejected } = parsed;
  const unchanged = async () => {
    const current = await recoveryBytes(file);
    return bytes ? current?.equals(bytes) === true : current === null;
  };
  return {
    entries: entries.map(entry => ({ ...entry })), damaged, rejected, readOnly,
    async publish(bindings: WorkspaceLocationBinding[], backupPath: string | null, verify: () => Promise<boolean>, isSafe: () => boolean, move?: WorkspaceRelocation) {
      let next: RecentWorkspaceEntry[] | undefined;
      let attempted = false;
      try {
        if (readOnly || await busy()) return "unavailable" as const;
        const result = await withRegistryLockAsync(settingsRoot, async owner => {
          if (!await unchanged() || !await verify()) return "changed" as const;
          if (damaged !== Boolean(backupPath)) return "blocked" as const;
          if (move && (damaged || bindings.length !== 1 || bindings[0].id !== move.id || bindings[0].rootPath !== move.rootPath)) {
            return "blocked" as const;
          }
          const keep = move ? entries.filter(row => row.id !== move.id) : entries;
          const ids = new Set(keep.map(entry => entry.id));
          for (const binding of bindings) {
            if (ids.has(binding.id)) return "blocked" as const;
            ids.add(binding.id);
          }
          // 健康登记只替换用户刚选回的那一行。修复损坏表时不得替换任何已有行。
          const merged = sortRecentWorkspaces([...keep, ...bindings.map(binding => entryForBinding(binding, binding.origin))]);
          validateRegistry(merged);
          checkLock(owner, await fsp.lstat(lockDir, { bigint: true }));
          if (!isSafe()) return "changed" as const;
          if (backupPath && bytes) {
            try { await keepRegistryBytes(backupPath, bytes); }
            catch { return "backup-failed" as const; }
          }
          if (!await verify() || !await unchanged()) return "changed" as const;
          if (backupPath && bytes && !await archiveMatches(backupPath, bytes)) return "backup-failed" as const;
          // 异步复核后最后一次问授权，再由旧写口验锁、原子发布。两者之间不能交还事件循环。
          if (!isSafe()) return "changed" as const;
          attempted = true;
          writeRecentWorkspaces(settingsRoot, merged, owner);
          // 位置写成后才迁移凭据。失败时旧凭据仍拦住写入，再选同一个目录可以重试。
          if (move && !relocateWorkspaceBaselines(settingsRoot, [move])) return "unverified" as const;
          next = merged;
          return "committed" as const;
        });
        if (result !== "committed") return result;
        return isDeepStrictEqual(await readRegistryDiskAsync(settingsRoot), next) ? "committed" as const : "unverified" as const;
      } catch {
        return attempted ? "unverified" as const : "unavailable" as const;
      }
    },
  };
}
