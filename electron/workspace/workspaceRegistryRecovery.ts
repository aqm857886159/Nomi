import fsp from "node:fs/promises";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { sameFileIdentity } from "../fileIdentity";
import { workspaceFolderCopyError } from "../shared/contracts/projectLocation";
import { readWorkspaceManifestSnapshotAsync } from "./workspaceManifest";
import { nativeDirectoryInstanceAsync, nativeOrigins, type WorkspaceRelocation } from "./workspaceSyncBaseline";
import { verifiedWorkspaceSnapshot } from "./workspaceRegistryOrigins";
import { registeredLocationPath } from "./workspaceRegistryFile";
import { inspectRegistryForRecovery, type WorkspaceLocationBinding } from "./workspaceRegistry";

export type RecoveryDeps = { settingsRoot: string; defaultProjectsRoot: string };
export type RecoveryItem = {
  id: string; name: string; rootPath: string; previousRoot?: string;
  source: "native" | "folder" | "unknown";
  state: "add" | "keep" | "missing" | "blocked";
};
export type RecoveryResult = { status: "committed"; ids: string[] } |
  { status: "changed" | "unavailable" | "backup-failed" | "unverified" | "blocked" };
type Confirmation = { confirmed: true; isSafe: () => boolean };
export type RecoveryPreview = {
  items: RecoveryItem[];
  canCommit: boolean;
  commit: (options: Confirmation & { backupPath: string; startEmpty?: boolean }) => Promise<RecoveryResult>;
};
export type RecoveryInspection = { status: "healthy" | "unknown" | "unavailable" } |
  { status: "damaged"; preview: (selectedRoots: readonly string[]) => Promise<RecoveryPreview> };
export type RegistrationInspection = { status: "uninitialized" | "blocked" | "unavailable"; copyError?: Error } |
  { status: "existing"; id: string; registeredRoot: string; readOnly?: boolean; proof: Exclude<Awaited<ReturnType<typeof inspectFolder>>, string> } |
  { status: "candidate"; item: RecoveryItem; relocation?: WorkspaceRelocation; commit: (options: Confirmation) => Promise<RecoveryResult> };

type Snapshot = NonNullable<Awaited<ReturnType<typeof inspectRegistryForRecovery>>>;
const blocked = (): RecoveryResult => ({ status: "blocked" });
async function stat(file: string) {
  try {
    return await fsp.lstat(file, { bigint: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === "ENOENT") return null;
    throw error;
  }
}
const samePath = (a: string, b: string) => path.relative(a, b) === "";

type DirectoryEntry = NonNullable<Awaited<ReturnType<typeof stat>>>;

async function directoryIdentity(root: string, observed?: DirectoryEntry) {
  const dir = observed ?? await stat(root);
  if (!dir?.isDirectory()) throw new Error("Directory unavailable");
  return { canonical: await fsp.realpath(root), dev: dir.dev, ino: dir.ino, birth: dir.birthtimeNs };
}

// lstat 检查各项本身，拒绝链接。实际读取走 resolveWorkspaceReadFile 的异步真实路径边界。
async function inspectFolder(root: string, observed?: DirectoryEntry, explicit = false) {
  if (!path.isAbsolute(root) || root.trim() !== root) throw new Error("Invalid selection");
  const directory = await directoryIdentity(root, observed);
  const metadata = path.join(root, ".nomi");
  const meta = await stat(metadata);
  if (meta && !meta.isDirectory()) throw new Error("Invalid metadata directory");
  const removed = await stat(path.join(metadata, "removed-from-library"));
  if (removed && (!explicit || !removed.isFile())) return "removed";
  const lock = path.join(metadata, "manifest-transaction.lock");
  const [main, backup] = await Promise.all([stat(path.join(metadata, "project.json")), stat(path.join(metadata, "project.backup.json"))]);
  if (!main && !backup && !await stat(path.join(root, "project.json"))) return "empty";
  if (!main?.isFile() || !backup?.isFile() || await stat(lock)) throw new Error("Project unavailable");
  const record = await readWorkspaceManifestSnapshotAsync(root, { requireSettledIdentity: true });
  if (!record || !record.id.trim() || record.id !== record.id.trim() || !record.immutableProjectUuid
    || record.projectGeneration === undefined || await stat(lock)) throw new Error("Unverified project");
  const { id, immutableProjectUuid, projectGeneration } = record;
  return {
    directory, identity: { id, immutableProjectUuid, projectGeneration }, name: record.name, revision: record.revision,
    files: [main, backup, ...(removed ? [removed] : [])].map(file => [file.dev, file.ino, file.size, file.mtimeNs, file.ctimeNs]),
  };
}

/** 原址还原可读已确认字节，不能据此认领新目录、迁移元数据、处理旧写入或取得删除权。 */
export async function restoredWorkspaceSnapshot(settingsRoot: string, id: string, rootPath: string) {
  try {
    if (!await nativeDirectoryInstanceAsync(rootPath)) return null;
    const prior = (await nativeOrigins(settingsRoot)).settled(id);
    if (!prior || prior.rootPath !== rootPath) return null;
    const selected = await inspectFolder(rootPath, undefined, true);
    if (typeof selected === "string" || selected.identity.id !== id) return null;
    return await verifiedWorkspaceSnapshot(id, prior, rootPath);
  } catch { return null; }
}

/** 只有用户亲手选回时才允许变更位置。原址父目录也读不到时不能把断开的盘当作已迁走。 */
async function relocation(snapshot: Snapshot, settingsRoot: string, id: string, rootPath: string) {
  const prior = (await nativeOrigins(settingsRoot)).confirmed(id);
  if (!prior || snapshot.damaged || snapshot.readOnly) return;
  const registered = snapshot.entries.find(row => row.id === id);
  for (const old of new Set([prior.rootPath, registered?.rootPath])) {
    if (!old || samePath(old, rootPath)) continue;
    if (await stat(old) || !(await stat(path.dirname(old)))?.isDirectory()) return;
  }
  const instance = await nativeDirectoryInstanceAsync(rootPath);
  if (!instance || !await verifiedWorkspaceSnapshot(id, prior, rootPath)) return;
  return { id, prior, rootPath, instance };
}

async function collect(snapshot: Snapshot, defaults: string, selected: readonly string[], settingsRoot: string, move?: WorkspaceRelocation) {
  const origins = await nativeOrigins(settingsRoot);
  const items: RecoveryItem[] = [];
  const bindings: WorkspaceLocationBinding[] = [];
  const proof: unknown[] = [];
  const ids = new Set<string>();
  const realRoots = new Set<string>();
  const identities = new Set<string>();
  const seen: string[] = [];
  const block = (rootPath: string) => items.push({ id: "", name: "", rootPath, state: "blocked", source: "unknown" });
  async function visit(rootPath: string, requested: boolean, previous?: Snapshot["entries"][number]) {
    try {
      if (!path.isAbsolute(rootPath)) throw new Error("Invalid location");
      if (seen.some(other => samePath(other, rootPath))) {
        if (previous || (requested && items.some(item => item.state === "missing" && samePath(item.rootPath, rootPath)))) block(rootPath);
        return;
      }
      seen.push(rootPath);
      const unnamed = snapshot.missingNames.find(row => samePath(row.rootPath, rootPath));
      if (unnamed && (!requested || registeredLocationPath(unnamed.rootPath) !== rootPath || (unnamed.source === "native"
        && (!unnamed.nativeRootPath || registeredLocationPath(unnamed.nativeRootPath) !== defaults || path.dirname(rootPath) !== defaults)))) {
        block(rootPath);
        return;
      }
      const observed = previous ? await stat(rootPath) : undefined;
      if (previous && !observed) {
        items.push({ id: previous.id, name: previous.name, rootPath, state: "missing", source: previous.source ?? "unknown" });
        ids.add(previous.id);
        return;
      }
      const reselect = !!move && requested && rootPath === move.rootPath;
      const candidate = await inspectFolder(rootPath, observed ?? undefined, reselect);
      if (typeof candidate === "string") {
        if (requested || previous) block(rootPath);
        return;
      }
      const { id, immutableProjectUuid } = candidate.identity;
      const { canonical } = candidate.directory;
      const accepted = reselect
        ? isDeepStrictEqual(move, await relocation(snapshot, settingsRoot, id, rootPath))
        : await origins.accepts(id, rootPath, !previous);
      const conflict = !accepted || ids.has(id) || realRoots.has(canonical) || identities.has(immutableProjectUuid)
        || (previous && previous.id !== id) || (unnamed && unnamed.id !== id)
        || snapshot.missingNames.some(row => row.id === id && row !== unnamed)
        || snapshot.rejected.some(row => row.id === id || (row.rootPath && path.isAbsolute(row.rootPath) && samePath(row.rootPath, rootPath)));
      // 重新指定的副本没有原目录的删除授权，即便用户把它放在默认目录下。
      const existing = previous ?? unnamed;
      const source = existing ? existing.source ?? "unknown" : !reselect && samePath(path.dirname(rootPath), defaults) ? "native" : "folder";
      items.push({ id, name: candidate.name, rootPath, source, state: conflict ? "blocked" : previous ? "keep" : "add" });
      ids.add(id);
      identities.add(immutableProjectUuid);
      realRoots.add(canonical);
      proof.push(candidate);
      if (!previous && !conflict) bindings.push({
        id, name: candidate.name, rootPath,
        origin: source === "native" ? { source, nativeRootPath: defaults } : { source: "folder" },
      });
    } catch { block(rootPath); }
  }
  for (const row of snapshot.entries) {
    if (row.id !== move?.id) await visit(row.rootPath, false, row);
  }
  for (const root of selected) await visit(root, true);
  const parent = await stat(defaults);
  if (parent) {
    proof.push(await directoryIdentity(defaults, parent));
    for (const dir of (await fsp.readdir(defaults, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
      if (dir.isDirectory()) await visit(path.join(defaults, dir.name), false);
    }
  } else if (snapshot.damaged && !items.length) {
    // 默认根离线时不能当作已核实的空库。
    block(defaults);
  }
  for (const row of snapshot.missingNames) {
    if (!seen.some(root => samePath(root, row.rootPath))) block(row.rootPath);
  }
  // 补选只可加入此次选定的一个，不能顺便接管启动发现尚未核准的同号项目。
  if (!snapshot.damaged && bindings.length !== 1) block(defaults);
  return { items, bindings, proof, canCommit: items.every(item => item.state !== "blocked") };
}

async function archiveAllowed(target: string, deps: RecoveryDeps, items: RecoveryItem[]) {
  if (!path.isAbsolute(target) || target.trim() !== target || /^(?:\\\\|\/\/)/.test(target)
    || (process.platform === "win32" && target.slice(2).includes(":"))) return false;
  const parent = await fsp.realpath(path.dirname(target));
  const roots = [deps.settingsRoot, deps.defaultProjectsRoot, ...items.map(item => item.rootPath)];
  for (const root of roots) {
    if (samePath(root, target)) return false;
    const relative = path.relative(await stat(root) ? await fsp.realpath(root) : root, parent);
    if (!path.isAbsolute(relative) && relative !== ".." && !relative.startsWith(".." + path.sep)) return false;
  }
  for (let current = parent; ; current = path.dirname(current)) {
    // 用户目录本身也可能有 .nomi/capability-core。只有项目标记才能判定其它祖先为工作区。
    if (path.basename(current).toLowerCase() === ".nomi" || await stat(path.join(current, "project.json"))) return false;
    const metadata = path.join(current, ".nomi");
    const folder = await stat(metadata);
    if (folder && (!folder.isDirectory() || await stat(path.join(metadata, "project.json"))
      || await stat(path.join(metadata, "project.backup.json")) || await stat(path.join(metadata, "removed-from-library")))) return false;
    if (path.dirname(current) === current) break;
  }
  return true;
}

async function plan(snapshot: Snapshot, deps: RecoveryDeps, roots: readonly string[], move?: WorkspaceRelocation): Promise<RecoveryPreview> {
  const selected = [...roots];
  const scan = () => collect(snapshot, deps.defaultProjectsRoot, selected, deps.settingsRoot, move);
  const original = await scan();
  let used = false;
  return {
    items: original.items.map(item => ({ ...item })), canCommit: original.canCommit,
    async commit(options) {
      if (used || !original.canCommit || options?.confirmed !== true || typeof options.isSafe !== "function") return blocked();
      used = true;
      const { backupPath, isSafe } = options;
      if (snapshot.damaged && (!backupPath || (!original.items.length && options.startEmpty !== true))) return blocked();
      try {
        if (isSafe() !== true) return blocked();
        if (snapshot.damaged && !await archiveAllowed(backupPath, deps, original.items)) return { status: "backup-failed" };
        const verify = async () => isSafe() === true && (!snapshot.damaged || await archiveAllowed(backupPath, deps, original.items))
          && isDeepStrictEqual(original, await scan()) && isSafe() === true;
        const status = await snapshot.publish(original.bindings, snapshot.damaged ? backupPath : null, verify, isSafe, move);
        if (status !== "committed") return { status };
        return { status, ids: original.items.map(item => item.id) };
      } catch { return { status: "unavailable" }; }
    },
  };
}

export async function inspectWorkspaceRecovery(input: RecoveryDeps): Promise<RecoveryInspection> {
  const deps = { ...input };
  try {
    const snapshot = await inspectRegistryForRecovery(deps.settingsRoot);
    if (!snapshot) return { status: "unknown" };
    if (!snapshot.damaged) return { status: "healthy" };
    return {
      status: "damaged",
      async preview(roots) {
        try { return await plan(snapshot, deps, roots); }
        catch { return { items: [], canCommit: false, commit: async () => blocked() }; }
      },
    };
  } catch { return { status: "unavailable" }; }
}

// 仅在确认过的原目录仍在、所选为另一实体且两份都匹配同一已确认版本时，给出原件位置。
async function isConfirmedFolderCopy(
  snapshot: Snapshot, prior: WorkspaceRelocation["prior"] | null,
  registeredRoot: string, same: DirectoryEntry | null | undefined,
  selected: string, candidate: Extract<RegistrationInspection, { status: "existing" }>["proof"],
): Promise<boolean> {
  const { id } = candidate.identity;
  return Boolean(!snapshot.readOnly && prior?.nativeInstance && prior.rootPath === registeredRoot
    && same?.isDirectory() && same.ino && candidate.directory.ino
    && !sameFileIdentity(same, candidate.directory)
    && await verifiedWorkspaceSnapshot(id, prior, selected)
    && await verifiedWorkspaceSnapshot(id, prior, registeredRoot));
}

function isRegisteredRelocation(
  registered: Snapshot["entries"][number] | undefined, current: DirectoryEntry | null | undefined,
  move: WorkspaceRelocation, selected: string,
): boolean {
  return Boolean(registered && !current && registered.rootPath === move.prior.rootPath && !samePath(registered.rootPath, selected));
}

export async function prepareWorkspaceRegistration(input: RecoveryDeps, selectedRoot: string): Promise<RegistrationInspection> {
  const deps = { ...input };
  try {
    const snapshot = await inspectRegistryForRecovery(deps.settingsRoot, true);
    if (!snapshot || snapshot.damaged) return { status: "unavailable" };
    const candidate = await inspectFolder(selectedRoot, undefined, true);
    const selected = path.resolve(selectedRoot);
    const named = snapshot.entries.filter(row => samePath(row.rootPath, selected));
    if (snapshot.readOnly && (!named.length || typeof candidate === "string")) return { status: "unavailable" };
    if (candidate === "empty" && !named.length) return { status: "uninitialized" };
    if (typeof candidate === "string") return { status: "blocked" };
    const { id } = candidate.identity;
    const registered = snapshot.entries.find(row => row.id === id);
    if (named.some(row => row !== registered)) return { status: "blocked" };
    const origins = await nativeOrigins(deps.settingsRoot);
    const prior = origins.confirmed(id);
    const same = registered && await stat(registered.rootPath);
    const incomplete = registered && prior && !prior.nativeInstance && !samePath(prior.rootPath, registered.rootPath);
    const needsConsent = registered ? incomplete || !same || !await origins.accepts(id, registered.rootPath)
      : candidate.files.length > 2 || (prior && !samePath(prior.rootPath, selected)) || !await origins.accepts(id, selected, true);
    if (needsConsent) {
      if (snapshot.readOnly) return { status: "unavailable" };
      if (registered && !registered.source && !same) return { status: "blocked" };
      const move = await relocation(snapshot, deps.settingsRoot, id, selected);
      if (!move) return { status: "blocked" };
      const preview = await plan(snapshot, deps, [selected], move);
      const item = preview.items.find(row => row.state === "add" && row.id === id && row.rootPath === selected);
      if (!preview.canCommit || !item) return { status: "blocked" };
      const previousRoot = registered?.rootPath ?? move.prior.rootPath;
      // 只有通过旧址、父目录、已确认原件和全库冲突复核的明确换址，才可在新位置查制作任务。
      const moving = isRegisteredRelocation(registered, same, move, selected);
      return { status: "candidate", item: { ...item, previousRoot }, ...(moving ? { relocation: move } : {}),
        commit: options => preview.commit({ ...options, backupPath: "" }) };
    }
    if (registered) {
      const registeredRoot = path.resolve(registered.rootPath);
      if (registeredRoot !== selected) {
        if (await isConfirmedFolderCopy(snapshot, prior, registeredRoot, same, selected, candidate)) {
          return { status: "blocked", copyError: workspaceFolderCopyError({ projectName: registered.name, originalRootPath: registeredRoot }) };
        }
        // 大小写只筛候选。原登记和所选路径必须同时可读，且目录实例、主备和项目身份均相同。
        if (path.dirname(registeredRoot) !== path.dirname(selected)
          || path.basename(registeredRoot).toLowerCase() !== path.basename(selected).toLowerCase()
          || snapshot.entries.some(row => row !== registered && path.resolve(row.rootPath).toLowerCase() === selected.toLowerCase())
          || !candidate.directory.dev || !candidate.directory.ino || !candidate.directory.birth) return { status: "blocked" };
        const observed = await stat(registeredRoot);
        if (!observed) return { status: "blocked" };
        const registeredFolder = await inspectFolder(registeredRoot, observed);
        if (typeof registeredFolder === "string" || registeredFolder.directory.canonical.toLowerCase() !== candidate.directory.canonical.toLowerCase()
          || !isDeepStrictEqual(candidate, { ...registeredFolder, directory: { ...registeredFolder.directory, canonical: candidate.directory.canonical } })) {
          return { status: "blocked" };
        }
      }
      return { status: "existing", id, registeredRoot, proof: candidate, ...(snapshot.readOnly ? { readOnly: true } : {}) };
    }
    const preview = await plan(snapshot, deps, [selectedRoot]);
    const item = preview.items.find(row => row.state === "add" && samePath(row.rootPath, selectedRoot));
    if (!preview.canCommit || !item || item.id !== candidate.identity.id) return { status: "blocked" };
    return { status: "candidate", item, commit: options => preview.commit({ ...options, backupPath: "" }) };
  } catch { return { status: "unavailable" }; }
}
