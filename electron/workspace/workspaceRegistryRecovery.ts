import fsp from "node:fs/promises";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { sameFileIdentity } from "../fileIdentity";
import { retryOnSharingViolationAsync } from "../jsonFile";
import { workspaceFolderCopyError } from "../shared/contracts/projectLocation";
import { legacyProjectFile, readLegacyProjectSnapshot } from "./legacyProjectSnapshot";
import { inspectManifestPair, readWorkspaceManifestSnapshotAsync, type WorkspaceManifestProblem } from "./workspaceManifest";
import { resolveWorkspaceReadFile } from "./workspacePaths";
import type { WorkspaceProjectRecordV2 } from "./workspaceTypes";
import { inspectWorkspaceSync, workspaceFingerprint } from "./workspaceSync";
import { nativeDirectoryInstanceAsync, nativeOrigins, writeWorkspaceSyncBaselineAsync, type WorkspaceRelocation } from "./workspaceSyncBaseline";
import { verifiedWorkspaceSnapshot } from "./workspaceRegistryOrigins";
import { registeredLocationPath } from "./workspaceRegistryFile";
import { inspectRegistryForRecovery, type WorkspaceLocationBinding } from "./workspaceRegistry";

export type RecoveryDeps = { settingsRoot: string; defaultProjectsRoot: string };
export type RecoveryItem = {
  id: string; name: string; rootPath: string; previousRoot?: string;
  source: "native" | "folder" | "unknown";
  state: "add" | "keep" | "missing" | "blocked";
  /** 只在加入时向用户指出差异。保留这次比较的两端，确认不能延伸到后来换进来的版本。 */
  changedVersion?: { previous: { revision: number; contentHash: string }; selectedHash: string };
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
/** 为什么没加进来。same-* 是和库里哪个撞、它在哪；其余是所选文件夹自己缺什么、坏了什么。 */
export type RegistrationRefusal = {
  reason: "same-project" | "same-project-offline" | "same-project-gone" | "folder-unreadable" | WorkspaceManifestProblem;
  name: string; rootPath: string;
};
export type RegistrationInspection = { status: "uninitialized" | "blocked" | "unavailable"; copyError?: Error; refusal?: RegistrationRefusal } |
  { status: "existing"; id: string; registeredRoot: string; readOnly?: boolean; proof: IdentifiedFolder } |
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
async function folderEntries(root: string, observed?: DirectoryEntry) {
  if (!path.isAbsolute(root) || root.trim() !== root) throw new Error("Invalid selection");
  const directory = await directoryIdentity(root, observed);
  const metadata = path.join(root, ".nomi");
  const meta = await stat(metadata);
  if (meta && !meta.isDirectory()) throw new Error("Invalid metadata directory");
  const [removed, main, backup] = await Promise.all(
    ["removed-from-library", "project.json", "project.backup.json"].map(name => stat(path.join(metadata, name))));
  const draft = !main && !backup ? await stat(legacyProjectFile(root)) : null;
  return { directory, removed, main, backup, draft, empty: !main && !backup && !draft, lock: path.join(metadata, "manifest-transaction.lock") };
}
const stamps = (files: Array<DirectoryEntry | null>) =>
  files.map(file => file && [file.dev, file.ino, file.size, file.mtimeNs, file.ctimeNs]);

/** 整份重建和认回原件用：主备都在、身份已落定、没人在写，缺一样就不认。 */
async function inspectFolder(root: string, observed?: DirectoryEntry, explicit = false) {
  const { directory, removed, main, backup, empty, lock } = await folderEntries(root, observed);
  if (removed && (!explicit || !removed.isFile())) return "removed";
  if (empty) return "empty";
  if (!main?.isFile() || !backup?.isFile() || await stat(lock)) throw new Error("Project unavailable");
  const record = await readWorkspaceManifestSnapshotAsync(root, { requireSettledIdentity: true });
  if (!record || !record.id.trim() || record.id !== record.id.trim() || !record.immutableProjectUuid
    || record.projectGeneration === undefined || await stat(lock)) throw new Error("Unverified project");
  const { id, immutableProjectUuid, projectGeneration } = record;
  return {
    directory, identity: { id, immutableProjectUuid, projectGeneration }, name: record.name, revision: record.revision,
    files: stamps([main, backup]),
  };
}

type ManifestOwner = Pick<WorkspaceProjectRecordV2, "id" | "name" | "immutableProjectUuid" | "projectGeneration">;

/**
 * 只认这个文件夹是哪个工程：不拿锁、不写盘，内嵌图片和旧地址留给打开时处理。
 * owner 是「它是谁」，正本认不出时看备份；problem 是「现在打不开它」的原因，两件事分开给。
 */
async function identifyManifest(root: string): Promise<{ owner: ManifestOwner | null; problem: WorkspaceManifestProblem | null; contentHash: string }> {
  const read = async (file: "manifest" | "backup") => {
    const seen = { raw: null as Record<string, unknown> | null, contentHash: "" };
    try {
      const target = await resolveWorkspaceReadFile(root, file);
      if (!target) return null;
      const bytes = await retryOnSharingViolationAsync(() => fsp.readFile(target));
      seen.contentHash = workspaceFingerprint(bytes);
      seen.raw = JSON.parse(bytes.toString("utf8"));
    } catch {
      // 读不出就是认不出，不用另报：留空交回去，problem 会说清是哪个文件缺了、坏了。
      seen.raw = null;
    }
    return seen;
  };
  const [main, backup] = await Promise.all([read("manifest"), read("backup")]);
  const named = [main, backup].map(file => file?.raw).find(raw => typeof raw?.id === "string" && raw.id.trim());
  const pair = inspectManifestPair(main?.raw ?? null, backup);
  const { id, name } = (named ?? {}) as Partial<WorkspaceProjectRecordV2>;
  const { immutableProjectUuid, projectGeneration } = pair.identity?.state === "complete"
    ? pair.identity : (named ?? {}) as Partial<WorkspaceProjectRecordV2>;
  return {
    owner: id ? { id, name: String(name ?? ""), ...(immutableProjectUuid ? { immutableProjectUuid, projectGeneration } : {}) } : null,
    problem: !main ? "main-missing" : pair.problem ?? (id === main.raw?.id && id === id?.trim() ? null : "main-damaged"),
    contentHash: main?.contentHash ?? "",
  };
}

/** 加一个用：只认这个文件夹是哪个工程。缺备份、缺身份不算坏，打开那一步会补；这里一个字节都不写。 */
async function identifyFolder(root: string) {
  const { directory, removed, main, backup, draft, empty } = await folderEntries(root);
  if (removed && !removed.isFile()) throw new Error("Invalid removal marker");
  if (empty) return null;
  const proof = { directory, removed: Boolean(removed), files: stamps([main, backup, draft]) };
  if (!draft) return { ...proof, ...await identifyManifest(root), legacy: false };
  const record = await readLegacyProjectSnapshot(root);
  const owner: ManifestOwner | null = record && { id: record.id, name: record.name };
  return { ...proof, legacy: true, owner, problem: owner ? null : "main-damaged" as const, contentHash: null };
}
type IdentifiedFolder = NonNullable<Awaited<ReturnType<typeof identifyFolder>>>;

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

/**
 * 只有用户亲手选回时才允许变更位置。库里还登记着的，原址父目录也读不到时不能把断开的盘当作已迁走，内容也得是确认过的那份。
 * 他已经把那一条移出库的，旧位置不再代表这个工程。这里仅迁移位置凭据，内容确认由「仅加入」在登记成功后交给同步检查。
 */
async function relocation(snapshot: Snapshot, settingsRoot: string, id: string, rootPath: string) {
  const prior = (await nativeOrigins(settingsRoot)).confirmed(id);
  if (!prior || snapshot.damaged || snapshot.readOnly) return;
  const registered = snapshot.entries.find(row => row.id === id);
  if (registered) {
    for (const old of new Set([prior.rootPath, registered.rootPath])) {
      if (samePath(old, rootPath)) continue;
      if (await stat(old) || !(await stat(path.dirname(old)))?.isDirectory()) return;
    }
    if (typeof await inspectFolder(rootPath, undefined, true) === "string" || !await verifiedWorkspaceSnapshot(id, prior, rootPath)) return;
  }
  const instance = await nativeDirectoryInstanceAsync(rootPath);
  return instance ? { id, prior, rootPath, instance } : undefined;
}

async function collect(snapshot: Snapshot, defaults: string, selected: readonly string[], settingsRoot: string) {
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
      const candidate = await inspectFolder(rootPath, observed ?? undefined);
      if (typeof candidate === "string") {
        if (requested || previous) block(rootPath);
        return;
      }
      const { id, immutableProjectUuid } = candidate.identity;
      const { canonical } = candidate.directory;
      const conflict = !await origins.accepts(id, rootPath, !previous) || ids.has(id) || realRoots.has(canonical) || identities.has(immutableProjectUuid)
        || (previous && previous.id !== id) || (unnamed && unnamed.id !== id)
        || snapshot.missingNames.some(row => row.id === id && row !== unnamed)
        || snapshot.rejected.some(row => row.id === id || (row.rootPath && path.isAbsolute(row.rootPath) && samePath(row.rootPath, rootPath)));
      const existing = previous ?? unnamed;
      const source = existing ? existing.source ?? "unknown" : samePath(path.dirname(rootPath), defaults) ? "native" : "folder";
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
  for (const row of snapshot.entries) await visit(row.rootPath, false, row);
  for (const root of selected) await visit(root, true);
  const parent = await stat(defaults);
  if (parent) {
    proof.push(await directoryIdentity(defaults, parent));
    for (const dir of (await fsp.readdir(defaults, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
      if (dir.isDirectory()) await visit(path.join(defaults, dir.name), false);
    }
  } else if (!items.length) {
    // 默认根离线时不能当作已核实的空库。
    block(defaults);
  }
  for (const row of snapshot.missingNames) {
    if (!seen.some(root => samePath(root, row.rootPath))) block(row.rootPath);
  }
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

async function plan(snapshot: Snapshot, deps: RecoveryDeps, roots: readonly string[]): Promise<RecoveryPreview> {
  const selected = [...roots];
  const scan = () => collect(snapshot, deps.defaultProjectsRoot, selected, deps.settingsRoot);
  const original = await scan();
  let used = false;
  return {
    items: original.items.map(item => ({ ...item })), canCommit: original.canCommit,
    async commit(options) {
      if (used || !original.canCommit || options?.confirmed !== true || typeof options.isSafe !== "function") return blocked();
      used = true;
      const { backupPath, isSafe } = options;
      if (!backupPath || (!original.items.length && options.startEmpty !== true)) return blocked();
      try {
        if (isSafe() !== true) return blocked();
        if (!await archiveAllowed(backupPath, deps, original.items)) return { status: "backup-failed" };
        const verify = async () => isSafe() === true && await archiveAllowed(backupPath, deps, original.items)
          && isDeepStrictEqual(original, await scan()) && isSafe() === true;
        const status = await snapshot.publish(original.bindings, backupPath, verify, isSafe);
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
  snapshot: Snapshot, id: string, prior: WorkspaceRelocation["prior"] | null,
  registeredRoot: string, same: DirectoryEntry | null | undefined,
  selected: string, chosen: IdentifiedFolder,
): Promise<boolean> {
  return Boolean(!snapshot.readOnly && prior?.nativeInstance && prior.rootPath === registeredRoot
    && same?.isDirectory() && same.ino && chosen.directory.ino
    && !sameFileIdentity(same, chosen.directory)
    && await verifiedWorkspaceSnapshot(id, prior, selected)
    && await verifiedWorkspaceSnapshot(id, prior, registeredRoot));
}

function isRegisteredRelocation(
  registered: Snapshot["entries"][number] | undefined, current: DirectoryEntry | null | undefined,
  move: WorkspaceRelocation, selected: string,
): boolean {
  return Boolean(registered && !current && registered.rootPath === move.prior.rootPath && !samePath(registered.rootPath, selected));
}

/** 库里登记着的，哪一个和所选的是同一个工程。没接上的、认不出的都不拦这一次；默认目录里没登记的不算在库里。 */
async function sameProject(snapshot: Snapshot, chosen: IdentifiedFolder, owner: ManifestOwner) {
  for (const row of snapshot.entries) {
    if (row.id === owner.id) continue;
    const other = await identifyFolder(row.rootPath).catch(() => null);
    if (other && (other.directory.canonical === chosen.directory.canonical || other.owner?.id === owner.id
      || (owner.immutableProjectUuid && other.owner?.immutableProjectUuid === owner.immutableProjectUuid))) return row;
  }
  return null;
}

/** 选文件夹加一个：只认所选的是谁、库里有没有同一个工程。别的工程好不好、在不在盘上，与这一次无关。 */
export async function prepareWorkspaceRegistration(input: RecoveryDeps, selectedRoot: string): Promise<RegistrationInspection> {
  const deps = { ...input };
  const selected = path.resolve(selectedRoot);
  const refuse = (reason: RegistrationRefusal["reason"], place: { name: string; rootPath: string } = { name: "", rootPath: selected }): RegistrationInspection =>
    ({ status: "blocked", refusal: { reason, name: place.name, rootPath: place.rootPath } });
  try {
    const snapshot = await inspectRegistryForRecovery(deps.settingsRoot, true);
    if (!snapshot || snapshot.damaged) return { status: "unavailable" };
    const chosen = await identifyFolder(selectedRoot).catch(() => "unreadable" as const);
    const named = snapshot.entries.filter(row => samePath(row.rootPath, selected));
    if (snapshot.readOnly && (!named.length || !chosen)) return { status: "unavailable" };
    if (chosen === "unreadable") return refuse("folder-unreadable");
    if (!chosen) return named.length ? refuse("main-missing") : { status: "uninitialized" };
    if (chosen.problem || !chosen.owner) return refuse(chosen.problem ?? "main-damaged");
    const { owner } = chosen;
    const { id } = owner;
    const registered = snapshot.entries.find(row => row.id === id);
    const renamed = named.find(row => row !== registered);
    if (renamed) return refuse("same-project", renamed);
    const origins = await nativeOrigins(deps.settingsRoot);
    const prior = origins.confirmed(id);
    // 这台电脑已经见过它的新版清单，不能把遗留在根目录的旧稿当成当前版本。
    if (chosen.legacy && prior && (!registered || samePath(registered.rootPath, selected))) return refuse("main-missing");

    const candidate = async (source: "native" | "folder", move?: WorkspaceRelocation, moving = false): Promise<RegistrationInspection> => {
      const clash = await sameProject(snapshot, chosen, owner);
      if (clash) return refuse("same-project", clash);
      const item: RecoveryItem = { id, name: owner.name, rootPath: selected, source, state: "add",
        // 只有库里还登记着的才是换位置；移出过的已经没有那一行，算加一个。
        ...(move && registered ? { previousRoot: registered.rootPath } : {}),
        ...(prior && chosen.contentHash && prior.contentHash !== chosen.contentHash ? { changedVersion: {
          previous: { revision: prior.revision, contentHash: prior.contentHash }, selectedHash: chosen.contentHash,
        } } : {}) };
      let used = false;
      return { status: "candidate", item, ...(moving ? { relocation: move } : {}), async commit(options) {
        if (used || options?.confirmed !== true || typeof options.isSafe !== "function") return blocked();
        used = true;
        const { isSafe } = options;
        try {
          if (isSafe() !== true) return blocked();
          // 只复核所选的还是刚才那个。库里多出一条由登记表自己比出来；别的工程这时保存了、拔盘了，都不作废这一次。
          const verify = async () => isSafe() === true && isDeepStrictEqual(chosen, await identifyFolder(selected))
            && (!move || isDeepStrictEqual(move, await relocation(snapshot, deps.settingsRoot, id, selected))) && isSafe() === true;
          // 未在库里的新加项：把同步基线（含换址和已确认的新版本）在写登记表之前一次性落完，避免两笔之间被后台查成「有新版本」。
          const beforeRegister = !registered && prior && (move || item.changedVersion) ? async () => {
            let revision = prior.revision;
            let contentHash = prior.contentHash;
            if (item.changedVersion) {
              const check = await inspectWorkspaceSync(selected, id, { revision: prior.revision, contentHash: prior.contentHash });
              if (check.status === "external-change" && check.observedRevision !== null
                && check.contentHash === item.changedVersion.selectedHash && !check.syncConflictIds?.length) {
                revision = check.observedRevision;
                contentHash = check.contentHash;
              } else if (!move) {
                return true;
              }
            }
            if (!await verify()) return false;
            return await writeWorkspaceSyncBaselineAsync(
              deps.settingsRoot,
              id,
              { rootPath: selected, revision, contentHash },
              { relocated: { prior, ...(move ? { instance: move.instance } : {}) } },
            );
          } : undefined;
          const status = await snapshot.publish([{ id, name: owner.name, rootPath: selected,
            origin: source === "native" ? { source, nativeRootPath: deps.defaultProjectsRoot } : { source } }],
          null, verify, isSafe, registered ? move : undefined, beforeRegister);
          return status === "committed"
            ? { status, ids: [...snapshot.entries.map(row => row.id).filter(other => other !== id), id] } : { status };
        } catch { return { status: "unavailable" }; }
      } };
    };

    if (!registered) {
      const placed = (!prior || samePath(prior.rootPath, selected)) && await origins.accepts(id, selected, true);
      const move = placed ? undefined : await relocation(snapshot, deps.settingsRoot, id, selected);
      if (!placed && !move) return { status: "blocked" };
      // 重新指定的副本没有原目录的删除授权，即便用户把它放在默认目录下。
      const native = placed && !chosen.removed && samePath(path.dirname(selected), deps.defaultProjectsRoot);
      return await candidate(native ? "native" : "folder", move);
    }

    const registeredRoot = path.resolve(registered.rootPath);
    const same = await stat(registeredRoot).catch(() => null);
    const accepted = Boolean(same) && await origins.accepts(id, registered.rootPath);
    const already = async () => {
      if ((await identifyFolder(registeredRoot).catch(() => null))?.owner?.id === id) return refuse("same-project", registered);
      const parent = await stat(path.dirname(registeredRoot)).catch(() => null);
      return refuse(parent?.isDirectory() ? "same-project-gone" : "same-project-offline", registered);
    };
    if (!accepted || (prior && !prior.nativeInstance && !samePath(prior.rootPath, registered.rootPath))) {
      if (snapshot.readOnly) return { status: "unavailable" };
      if (!registered.source && !same) return await already();
      const move = await relocation(snapshot, deps.settingsRoot, id, selected).catch(() => undefined);
      // 只有通过旧址、父目录、已确认原件和同一工程复核的明确换址，才可在新位置查制作任务。
      return move ? await candidate("folder", move, isRegisteredRelocation(registered, same, move, selected)) : await already();
    }
    if (registeredRoot !== selected) {
      if (await isConfirmedFolderCopy(snapshot, id, prior, registeredRoot, same, selected, chosen)) {
        return { status: "blocked", copyError: workspaceFolderCopyError({ projectName: registered.name, originalRootPath: registeredRoot }) };
      }
      // 大小写只筛候选。原登记和所选路径必须同时可读，且目录实例、清单和项目身份均相同。
      if (path.dirname(registeredRoot) !== path.dirname(selected)
        || path.basename(registeredRoot).toLowerCase() !== path.basename(selected).toLowerCase()
        || snapshot.entries.some(row => row !== registered && path.resolve(row.rootPath).toLowerCase() === selected.toLowerCase())
        || !chosen.directory.dev || !chosen.directory.ino || !chosen.directory.birth) return await already();
      const folder = await identifyFolder(registeredRoot).catch(() => null);
      if (!folder || folder.removed || folder.directory.canonical.toLowerCase() !== chosen.directory.canonical.toLowerCase()
        || !isDeepStrictEqual(chosen, { ...folder, directory: { ...folder.directory, canonical: chosen.directory.canonical } })) return await already();
    }
    return { status: "existing", id, registeredRoot, proof: chosen, ...(snapshot.readOnly ? { readOnly: true } : {}) };
  } catch { return { status: "unavailable" }; }
}
