import crypto from "node:crypto";
import fsp from "node:fs/promises";
import pLimit from "p-limit";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { logWarn } from "../logging/logger";
import { readWorkspaceManifestSnapshotAsync } from "./workspaceManifest";
import { workspaceEntryStatSync, workspaceFileStamp, workspaceProjectFile } from "./workspacePaths";
import { registeredLocationPath } from "./workspaceRegistryFile";
import { nativeDirectoryInstance, nativeDirectoryInstanceAsync, nativeOrigins, type WorkspaceRelocation } from "./workspaceSyncBaseline";
import { normalizeRecentWorkspaceEntry, type RecentWorkspaceEntry, type WorkspaceOrigin, type WorkspaceProjectRecordV2 } from "./workspaceTypes";

export type WorkspaceLocationBinding = {
  id: string;
  name: string;
  rootPath: string;
  origin?: WorkspaceOrigin;
};

export function editLocation(entry: RecentWorkspaceEntry): RecentWorkspaceEntry {
  const rootPath = registeredLocationPath(entry.rootPath);
  return rootPath === entry.rootPath ? entry : { ...entry, rootPath };
}

export function verifiedEditLocation(stored: RecentWorkspaceEntry): { entry: RecentWorkspaceEntry; instance?: string } {
  const entry = editLocation(stored);
  // 本次操作的目录身份不并入登记，也不给后续提交或其它窗口复用。
  if (entry === stored || entry.missing) return { entry };
  const instance = nativeDirectoryInstance(entry.rootPath);
  if (!instance) throw new Error("project_binding_stale");
  return { entry, instance };
}

export async function verifiedEditRoot(entry: RecentWorkspaceEntry, expectedInstance?: string): Promise<string | null> {
  const projected = editLocation(entry);
  if (entry !== projected || expectedInstance) {
    const instance = await nativeDirectoryInstanceAsync(projected.rootPath);
    if (!instance || (expectedInstance && instance !== expectedInstance)) return null;
  }
  return path.resolve(projected.rootPath);
}

export function sortRecentWorkspaces(entries: RecentWorkspaceEntry[]): RecentWorkspaceEntry[] {
  return [...entries].sort((a, b) => b.lastOpenedAt - a.lastOpenedAt || a.name.localeCompare(b.name));
}

export function storedOrigin(entry: RecentWorkspaceEntry | undefined): WorkspaceOrigin | undefined {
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

type PreparedWorkspace = { record: WorkspaceProjectRecordV2; contentHash: string; nativeInstance: string };
export type WorkspaceCreation = {
  rootPath: string;
  record: unknown;
  origin?: WorkspaceOrigin;
  /** 仅主进程提供。只允许在未占用的库内目录发布完整新副本。 */
  prepareFresh?: (names: string[]) => Promise<PreparedWorkspace>;
};

export async function creationSnapshot(
  rootPath: string, requestedId: string | undefined, prepared: PreparedWorkspace | undefined,
  manifestStamp: (root: string) => string | null,
) {
  const before = prepared && manifestStamp(rootPath);
  if (prepared) {
    const { record, nativeInstance } = prepared;
    if (record.id !== requestedId || record.lastKnownRootPath !== rootPath || record.revision !== 0 ||
      !nativeInstance || nativeInstance !== await nativeDirectoryInstanceAsync(rootPath)) throw new Error("project_binding_stale");
  }
  const bytes = await fsp.readFile(workspaceProjectFile(rootPath)).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "ENOENT" || prepared) throw error;
    return null;
  });
  if (bytes === null) return null;
  const contentHash = crypto.createHash("sha256").update(bytes).digest("hex");
  const stamp = manifestStamp(rootPath);
  if (prepared && (!before || before !== stamp || contentHash !== prepared.contentHash)) throw new Error("project_binding_stale");
  return { contentHash, stamp };
}

export type FreshBinding = { instance: string; stamp: string };

/** 登记锁内复核。等待时若目录、正本或登记归属变了，禁止借「重新打开」改绑。 */
export function assertFreshBinding(entries: RecentWorkspaceEntry[], binding: WorkspaceLocationBinding, fresh: FreshBinding) {
  const conflict = entries.some(item => item.id === binding.id
    ? item.rootPath !== binding.rootPath : path.relative(item.rootPath, binding.rootPath) === "");
  if (conflict || nativeDirectoryInstance(binding.rootPath) !== fresh.instance) throw new Error("project_binding_stale");
  const file = workspaceEntryStatSync(workspaceProjectFile(binding.rootPath));
  if (!file.isFile() || file.nlink !== 1n || workspaceFileStamp(file) !== fresh.stamp) throw new Error("project_binding_stale");
}

export function computeBackfilledOrigins(entries: RecentWorkspaceEntry[], nativeRootPath: string): RecentWorkspaceEntry[] | null {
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

export function entryForBinding(binding: WorkspaceLocationBinding, origin: WorkspaceOrigin | undefined): RecentWorkspaceEntry {
  return normalizeRecentWorkspaceEntry({
    id: binding.id,
    name: binding.name,
    rootPath: path.resolve(binding.rootPath),
    lastOpenedAt: Date.now(),
    missing: false,
    ...origin,
  });
}

// missing is probed on read. Compare only the registration that authorized the action.
export function sameRegistration(current: RecentWorkspaceEntry | undefined, observed: RecentWorkspaceEntry | null) {
  return current && observed
    ? isDeepStrictEqual({ ...current, missing: false }, { ...observed, missing: false })
    : !current && !observed;
}

// 内容哈希包含身份字段。核对整份原始正本，并要求主备已有同一个确定的身份，不能补写或修复。
export async function verifiedWorkspaceSnapshot(id: string, prior: WorkspaceRelocation["prior"], rootPath: string) {
  const record = await readWorkspaceManifestSnapshotAsync(rootPath, { requireSettledIdentity: true, expectedHash: prior.contentHash });
  return record?.id === id && record.revision === prior.revision ? record : null;
}

// 旧版会删掉登记里的目录实例。首次对账仅在原位置留一份本机旁证；
// 新位置的同号、同内容清单不能自己给自己提供「之前就是它」的证据。
function originProof(settingsRoot: string, id: string, root: string) {
  const key = crypto.createHash("sha256").update(JSON.stringify([id, root])).digest("hex");
  return path.join(settingsRoot, "workspace-folder-origins", key);
}

async function previousInstance(file: string) {
  const dir = await fsp.lstat(path.dirname(file));
  if (!dir.isDirectory()) return;
  const stat = await fsp.lstat(file);
  if (!stat.isFile() || stat.size !== 64) return;
  return fsp.readFile(file, "utf8");
}

export async function rememberLegacyOrigins(settingsRoot: string, observed: ReadonlyMap<string, RecentWorkspaceEntry>) {
  const origins = await nativeOrigins(settingsRoot);
  const limit = pLimit(3);
  await Promise.all([...observed.values()].map(row => limit(async () => {
    const { id, rootPath } = row;
    if (row.source !== "native" || row.nativeRootPath !== path.dirname(rootPath)) return;
    const prior = origins.confirmed(id);
    if (!prior || prior.nativeInstance || prior.rootPath !== rootPath) return;
    try {
      const instance = await nativeDirectoryInstanceAsync(rootPath);
      if (!instance) return;
      const file = originProof(settingsRoot, id, rootPath);
      const directory = path.dirname(file);
      await fsp.mkdir(directory, { recursive: true });
      if (!(await fsp.lstat(directory)).isDirectory()) return;
      const exists = await fsp.lstat(file).then(() => true, (error: NodeJS.ErrnoException) => error.code !== "ENOENT");
      if (exists || !await verifiedWorkspaceSnapshot(id, prior, rootPath)
        || instance !== await nativeDirectoryInstanceAsync(rootPath)) return;
      await fsp.writeFile(file, instance, { flag: "wx", mode: 0o600 });
    } catch (error) {
      // 无法补证不影响列出旧项目。此后改名只能由用户选回。
      if ((error as NodeJS.ErrnoException)?.code !== "EEXIST") logWarn("workspace", "legacy-origin-unavailable", { projectId: id });
    }
  })));
}

// 扫描只增不改。原件接续与普通新增分开裁决，旧名称、来源、排序和最近打开时间均不从扫描结果回填。
export async function reconnectNativeFolders(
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
  const counts = new Map<string, number>();
  for (const { id } of bindings) counts.set(id, (counts.get(id) ?? 0) + 1);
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
        // 不能仅凭字节认领副本。原址留过凭据且同一实例才接回，不继承整目录删除权。
        const instance = await nativeDirectoryInstanceAsync(rootPath);
        if (!instance || baseline.rootPath !== old.rootPath || counts.get(id) !== 1
          || instance !== await previousInstance(originProof(settingsRoot, id, old.rootPath))) continue;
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
      const priorMove = legacy.get(id);
      if (!root || (priorMove && priorMove.instance !== await nativeDirectoryInstanceAsync(root))
        || !await absent(observed.get(id)!.rootPath) || !await latest.accepts(id, root)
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
