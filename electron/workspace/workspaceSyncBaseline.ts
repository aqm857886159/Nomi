import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import pLimit from "p-limit";
import { workspaceEntryStatSync } from "./workspacePaths";
import { readJsonFile, readJsonFileAsync, writeJsonFileAtomic, writeJsonFileAtomicAsync } from "../jsonFile";

const SCHEMA_VERSION = 1;
const BASELINE_FILE = "workspace-sync-baseline.json";
const baselineAsyncQueues = new Map<string, ReturnType<typeof pLimit>>();
const activeAsyncBaselineWrites = new Map<string, { id: string; changes: Map<string, WorkspaceSyncBaseline> }>();
const pendingAsyncBaselineWrites = new Set<Promise<void>>();

function trackBaselineWrite<T>(promise: Promise<T>): Promise<T> {
  const settled = promise.then(() => undefined, () => undefined);
  pendingAsyncBaselineWrites.add(settled);
  void settled.finally(() => {
    pendingAsyncBaselineWrites.delete(settled);
  });
  return promise;
}

/** Waits for every in-flight async sync-baseline write to finish settling on disk. */
export async function drainWorkspaceSyncBaselines(): Promise<void> {
  while (pendingAsyncBaselineWrites.size > 0) {
    await Promise.allSettled([...pendingAsyncBaselineWrites]);
  }
}

export type WorkspaceSyncBaseline = {
  rootPath: string;
  revision: number;
  contentHash: string;
  pending?: { revision: number; contentHash: string; preserved?: { revision: number; contentHash: string } };
  /** 目录身份只用于本机位置核对，不能替代内容确认。 */
  nativeInstance?: string;
};

function directories(root: string) {
  return [path.dirname(root), root, path.join(root, ".nomi")];
}

function instanceKey(root: string, stats: fs.BigIntStats[]): string | undefined {
  const parent = path.dirname(root);
  if (!path.isAbsolute(root) || root !== path.resolve(root) || parent === root || /^(?:\\\\|\/\/)/.test(root)
    || stats.some(s => !s.isDirectory() || !s.ino || !s.dev || s.birthtimeNs <= 0n || s.dev !== stats[0].dev)) return;
  // 父目录、项目目录和 .nomi 均不能是链接。保留 bigint 精度，不包含会因改名变化的目录名和 ctime。
  const stamps = stats.map(s => [s.dev, s.ino, s.birthtimeNs].map(String));
  return crypto.createHash("sha256").update(JSON.stringify([parent, stamps])).digest("hex");
}

export function nativeDirectoryInstance(root: string) {
  try { return instanceKey(root, directories(root).map(workspaceEntryStatSync)); }
  catch { return undefined; }
}

export async function nativeDirectoryInstanceAsync(root: string) {
  try { return instanceKey(root, await Promise.all(directories(root).map(dir => fs.promises.lstat(dir, { bigint: true })))); }
  catch { return undefined; }
}

type BaselineStore = {
  schemaVersion: typeof SCHEMA_VERSION;
  projects: Record<string, WorkspaceSyncBaseline>;
};

function baselinePath(settingsRoot: string): string {
  return path.join(path.resolve(settingsRoot), BASELINE_FILE);
}

// 能读出某个项目，不等于能用读出的部分替换原件。
function normalizeStore(raw: Partial<BaselineStore> | null | undefined) {
  const projects: Record<string, WorkspaceSyncBaseline> = {};
  const store: BaselineStore = { schemaVersion: SCHEMA_VERSION, projects };
  if (!raw || raw.schemaVersion !== SCHEMA_VERSION || !raw.projects || typeof raw.projects !== "object" || Array.isArray(raw.projects)) {
    return { store, writable: false };
  }
  for (const [projectId, value] of Object.entries(raw.projects)) {
    if (!projectId.trim() || projectId !== projectId.trim() || !value || typeof value !== "object") continue;
    const item = value as Partial<WorkspaceSyncBaseline>;
    const revision = item.revision;
    if (
      typeof item.rootPath === "string" && path.isAbsolute(item.rootPath) &&
      typeof revision === "number" &&
      Number.isInteger(revision) &&
      revision >= 0 &&
      typeof item.contentHash === "string" &&
      item.contentHash.length > 0
    ) {
      const { pending, nativeInstance } = item;
      const baseline: WorkspaceSyncBaseline = { rootPath: path.resolve(item.rootPath), revision, contentHash: item.contentHash };
      if (typeof nativeInstance === "string" && /^[a-f0-9]{64}$/.test(nativeInstance)) baseline.nativeInstance = nativeInstance;
      // 留存的外来版本可能跨过多次编辑。只用它核对本次预记的步长，不能把外来正本当作已采纳。
      const copy = pending?.preserved;
      const preserved = copy && Number.isInteger(copy.revision) && copy.revision >= 0
        && typeof copy.contentHash === "string" && /^[a-f0-9]{64}$/.test(copy.contentHash)
        ? { revision: copy.revision, contentHash: copy.contentHash } : undefined;
      const from = preserved?.revision ?? revision;
      if (pending && (pending.revision === from || pending.revision === from + 1)
        && typeof pending.contentHash === "string" && /^[a-f0-9]{64}$/.test(pending.contentHash)) {
        baseline.pending = { revision: pending.revision, contentHash: pending.contentHash, ...(preserved ? { preserved } : {}) };
      }
      Object.defineProperty(projects, projectId, { value: baseline, writable: true, enumerable: true, configurable: true });
    }
  }
  return { store, writable: isDeepStrictEqual(raw, store) };
}

function missingStore(error: unknown) {
  return { store: { schemaVersion: SCHEMA_VERSION, projects: {} } as BaselineStore,
    writable: (error as NodeJS.ErrnoException)?.code === "ENOENT" };
}

function readStore(settingsRoot: string) {
  try {
    return normalizeStore(readJsonFile(baselinePath(settingsRoot)) as Partial<BaselineStore>);
  } catch (error) {
    return missingStore(error);
  }
}

async function readStoreAsync(settingsRoot: string) {
  try {
    return normalizeStore((await readJsonFileAsync(baselinePath(settingsRoot))) as Partial<BaselineStore>);
  } catch (error) {
    // 写前必须拿到整表。只有文件尚不存在，才能从空表开始登记。
    if ((error as NodeJS.ErrnoException)?.code !== "ENOENT") throw error;
    return missingStore(error);
  }
}

// 预记无法落盘时，仅在本进程内接续已发布的确切字节。原登记变了就不能再用这条依据。
type LocalPublication = { from: WorkspaceSyncBaseline; to: WorkspaceSyncBaseline };
const unrecorded = new Map<string, LocalPublication>();
const publicationKey = (target: string, id: string) => JSON.stringify([target, id]);

function matches(entry: WorkspaceSyncBaseline, value: WorkspaceSyncBaseline) {
  return entry.rootPath === value.rootPath && (
    (entry.contentHash === value.contentHash && entry.revision === value.revision)
    || (entry.pending?.contentHash === value.contentHash && entry.pending.revision === value.revision)
  );
}

function registeredProject(store: BaselineStore, id: string, local: LocalPublication | undefined) {
  const entry = Object.prototype.hasOwnProperty.call(store.projects, id) ? store.projects[id] : undefined;
  if (!local || !entry || !matches(entry, local.from)) return entry;
  return entry.nativeInstance ? { ...local.to, nativeInstance: entry.nativeInstance } : local.to;
}

/** 仅供本机删除凭据核对地址摘要。基线自身不证明来源、身份或授权。 */
export async function recordedWorkspaceSyncRoots(settingsRoot: string, ids: readonly string[]) {
  const roots = new Map<string, string>();
  const { store, writable } = await readStoreAsync(settingsRoot);
  if (!writable) return roots;
  const file = baselinePath(settingsRoot);
  for (const id of ids) {
    if (!Object.prototype.hasOwnProperty.call(store.projects, id) || activeAsyncBaselineWrites.get(file)?.id === id
      || unrecorded.has(publicationKey(file, id))) continue;
    const baseline = store.projects[id];
    if (!baseline.pending) roots.set(id, baseline.rootPath);
  }
  return roots;
}

// 批量读取一次。损坏的表不能为自动找回作证，不用本进程内尚未落盘的推定。
export async function nativeOrigins(settingsRoot: string) {
  const { store, writable } = await readStoreAsync(settingsRoot).catch(missingStore);
  const file = baselinePath(settingsRoot);
  function confirmed(id: string) {
    const entry = registeredProject(store, id, undefined);
    return writable && entry && !entry.pending && activeAsyncBaselineWrites.get(file)?.id !== id
      && !unrecorded.has(publicationKey(file, id)) ? entry : null;
  }
  return {
    confirmed,
    async presence(id: string, root: string) {
      const proof = registeredProject(store, id, undefined)?.nativeInstance;
      if (!proof) return { missing: !await fs.promises.access(root).then(() => true, () => false), verifiedInstance: undefined };
      return proof === await nativeDirectoryInstanceAsync(root)
        ? { missing: false, verifiedInstance: proof } : { missing: true, verifiedInstance: undefined };
    },
    async accepts(id: string, root: string, adding = false) {
      const entry = registeredProject(store, id, undefined);
      // 旧版重写后没有凭据：不妨碍原登记重开，也不能据此在不同地址自动新增同号项目。
      if (entry && root !== entry.rootPath && (entry.pending || (adding && !entry.nativeInstance))) return false;
      return !entry?.nativeInstance || entry.nativeInstance === await nativeDirectoryInstanceAsync(root);
    },
    settled(id: string) {
      const entry = confirmed(id);
      return entry?.nativeInstance ? entry : null;
    },
  };
}

export type WorkspaceRelocation = { id: string; prior: WorkspaceSyncBaseline; rootPath: string; instance: string };

/** 用户确认换址或老项目同级改名时，只迁移位置凭据，绝不把新读到的正文当作已经确认。 */
export function relocateWorkspaceBaselines(settingsRoot: string, moves: WorkspaceRelocation[]): boolean {
  const file = baselinePath(settingsRoot);
  if (!moves.length || activeAsyncBaselineWrites.has(file)) return false;
  const { store, writable } = readStore(settingsRoot);
  if (!writable) return false;
  for (const { id, prior, rootPath, instance } of moves) {
    if (!instance || prior.pending || unrecorded.has(publicationKey(file, id))
      || !isDeepStrictEqual(registeredProject(store, id, undefined), prior)
      || nativeDirectoryInstance(rootPath) !== instance) return false;
    store.projects[id] = { ...prior, rootPath, nativeInstance: instance };
  }
  writeJsonFileAtomic(file, store);
  return true;
}

// 自动找回只投影已核对的同一实体。不能靠一次读取把旧位置或未确认的正文改掉。
function located(entry: WorkspaceSyncBaseline | undefined, root: string, observed: string | undefined) {
  // 登记写完、位置凭据写失败时，旧外部目录没有实例字段。异址拒绝首登，
  // 否则「重新检查」会把用户从未确认的外部改动记成基线。
  if (entry && root !== entry.rootPath && (entry.pending || !entry.nativeInstance)) throw new Error("Workspace folder changed");
  if (!entry?.nativeInstance) return entry;
  if (observed !== entry.nativeInstance) throw Object.assign(new Error("Workspace folder changed"), { code: "workspace_folder_changed" });
  return { ...entry, rootPath: root };
}

function content(entry: WorkspaceSyncBaseline): WorkspaceSyncBaseline {
  const { nativeInstance: _instance, ...value } = entry;
  return value;
}

export function readWorkspaceSyncBaseline(settingsRoot: string, projectId: string, rootPath: string, use: "lookup" | "registered" = "lookup", onVerified?: (instance: string) => void) {
  const state = readStore(settingsRoot);
  const id = String(projectId || "").trim();
  const prior = registeredProject(state.store, id, unrecorded.get(publicationKey(baselinePath(settingsRoot), id)));
  // 登记前查询不同位置，旧表不能拿来复用。登记后的检查必须拦住只写成了一半的位置变更。
  if (use === "lookup" && prior && !prior.nativeInstance && !prior.pending && prior.rootPath !== path.resolve(rootPath)) return null;
  const observed = prior?.nativeInstance ? nativeDirectoryInstance(rootPath) : undefined;
  const baseline = baselineForRoot(settingsRoot, id, rootPath, state, observed);
  if (observed) onVerified?.(observed);
  return baseline;
}

function observeRoot(state: ReturnType<typeof readStore>, id: string, rootPath: string) {
  return registeredProject(state.store, id, undefined)?.nativeInstance ? nativeDirectoryInstanceAsync(rootPath) : undefined;
}

async function readAtRoot(settingsRoot: string, projectId: string, rootPath: string, state: ReturnType<typeof readStore>) {
  const id = String(projectId || "").trim();
  return baselineForRoot(settingsRoot, id, rootPath, state, await observeRoot(state, id, rootPath));
}

export async function readWorkspaceSyncBaselineAsync(settingsRoot: string, projectId: string, rootPath: string) {
  return readAtRoot(settingsRoot, projectId, rootPath, await readStoreAsync(settingsRoot).catch(missingStore));
}

/** 旧项目迁入媒体仅跟随可写的真实登记。重开提示或内存中的临时凭据都不是改写授权。 */
export async function canMigrateWorkspaceMedia(settingsRoot: string, id: string, rootPath: string) {
  const state = await readStoreAsync(settingsRoot).catch(missingStore);
  const root = path.resolve(rootPath);
  const entry = located(registeredProject(state.store, id, undefined), root, await observeRoot(state, id, rootPath));
  return (contentHash: string, revision: number) =>
    state.writable && (!entry || matches(entry, { rootPath: root, revision, contentHash }));
}

/** 仅同一批同时起步的卡片共读磁盘。启动读盘时就丢掉共享引用，排队或复核不能复用旧表。 */
export function batchWorkspaceSyncReader(settingsRoot: string) {
  let pending: ReturnType<typeof readStoreAsync> | undefined;
  return async (id: string, rootPath: string) => {
    pending ??= Promise.resolve().then(() => {
      pending = undefined;
      return readStoreAsync(settingsRoot).catch(missingStore);
    });
    return readAtRoot(settingsRoot, id, rootPath, await pending);
  };
}

/** 打开时有目录身份就已确认根存在。旧表和探测失败仍区分“找不到”与“已换入”。 */
export async function hasWorkspaceReadTarget(settingsRoot: string, id: string, rootPath: string, onVerified?: (instance: string) => void) {
  const state = await readStoreAsync(settingsRoot).catch(missingStore);
  const observed = await observeRoot(state, id, rootPath);
  if (!observed && !await fs.promises.access(rootPath).then(() => true, () => false)) return false;
  baselineForRoot(settingsRoot, id, rootPath, state, observed);
  if (observed) onVerified?.(observed);
  return true;
}

function baselineForRoot(settingsRoot: string, id: string, rootPath: string, { store, writable }: ReturnType<typeof readStore>, observed?: string) {
  const root = path.resolve(rootPath);
  const baseline = located(registeredProject(store, id, unrecorded.get(publicationKey(baselinePath(settingsRoot), id))), root, observed);
  if (!baseline || baseline.rootPath !== root) return writable ? null : undefined;
  return content(baseline);
}

/** 重新检查落后于另一次保存时，不能拿旧检查结果盖掉新的登记或准备写入的指纹。 */
export function writeWorkspaceSyncBaseline(
  settingsRoot: string, projectId: string, baseline: WorkspaceSyncBaseline, beforeHash?: string,
): boolean {
  const id = String(projectId || "").trim();
  if (!id) throw new Error("projectId is required");
  const target = baselinePath(settingsRoot);
  const active = activeAsyncBaselineWrites.get(target);
  // 保存已接手这一项。此时盘上的旧预记仍可能匹配，不能让项目库补记它而覆盖即将落盘的后继。
  if (beforeHash && active?.id === id) return false;
  const { store, writable } = readStore(settingsRoot);
  if (!writable) return false;
  const prior = registeredProject(store, id, undefined);
  if (!beforeHash && prior && (prior.pending || prior.nativeInstance || baseline.nativeInstance)) return false;
  const nativeInstance = prior?.nativeInstance ?? baseline.nativeInstance;
  if (nativeInstance && nativeDirectoryInstance(baseline.rootPath) !== nativeInstance) return false;
  const updated = { rootPath: path.resolve(baseline.rootPath), revision: baseline.revision, contentHash: baseline.contentHash,
    ...(nativeInstance ? { nativeInstance } : {}) };
  if (beforeHash && (prior?.rootPath !== updated.rootPath || prior.contentHash !== beforeHash
    || prior.pending?.contentHash !== updated.contentHash || prior.pending.revision !== updated.revision)) return false;
  store.projects[id] = updated;
  try {
    writeJsonFileAtomic(target, store);
  } catch {
    // 项目和位置已写成。登记的临时写入、刷盘或改名失败，只能说明没有完成登记。
    return false;
  }
  unrecorded.delete(publicationKey(target, id));
  active?.changes.set(id, updated);
  return true;
}

export type WorkspacePublicationKind = "content" | "viewports" | "identity" | "rename" | "media";

type WorkspacePublication = {
  beforeHash: string;
  beforeRevision?: number;
  publish: () => Promise<void>;
  verifyOwnership?: () => Promise<void>;
  preserve?: () => Promise<void>;
  kind?: WorkspacePublicationKind;
};

/** 只规划本次可认领的字节。先保全，再预记，发布失败时仍能还原旧登记。 */
function planPublication(
  registered: WorkspaceSyncBaseline | undefined,
  confirmed: WorkspaceSyncBaseline,
  writable: boolean,
  publication: WorkspacePublication,
  recorded: WorkspaceSyncBaseline | undefined,
) {
  const { rootPath, revision, contentHash, nativeInstance } = confirmed;
  const { beforeHash, beforeRevision } = publication;
  // 上次正本已落盘但确认没写完，编辑器可能不经过项目库就直接重试。
  const prior = registered?.pending?.contentHash === beforeHash && registered.pending.revision === beforeRevision
    ? { rootPath: registered.rootPath, revision: registered.pending.revision, contentHash: beforeHash,
        ...(nativeInstance ? { nativeInstance } : {}) } : registered;
  const divergent = prior && (prior.rootPath !== rootPath || prior.contentHash !== beforeHash
    || (beforeRevision !== undefined && prior.revision !== beforeRevision));
  // 同摘要却不同版号属于坏登记，不能借留档认领。混合版本表保持只读。
  // 更新视角或补身份都不能替用户确认外来正文。
  const preserved = prior && divergent && publication.kind === "content" && publication.preserve && writable && beforeRevision !== undefined
    && prior.rootPath === rootPath && prior.contentHash !== beforeHash && prior.pending?.contentHash !== beforeHash
    ? { revision: beforeRevision, contentHash: beforeHash } : undefined;
  const prepared = prior && (!divergent || preserved)
    ? { ...prior, pending: { revision, contentHash, ...(preserved ? { preserved } : {}) } } : undefined;
  // 改名不能顺带采纳外改，未落盘的进程记忆也不是用户确认。
  if (publication.kind === "rename" && (!writable || divergent || !prepared || !recorded || beforeRevision === undefined
    || !matches(recorded, { rootPath, revision: beforeRevision, contentHash: beforeHash }))) {
    throw new Error("project_binding_stale");
  }
  // 预读到正式提交之间可能等过锁。不能在另一端刚推进的登记上迁移本机旧稿。
  if (publication.kind === "media" && (!writable || divergent || beforeRevision === undefined
    || (recorded && !matches(recorded, { rootPath, revision: beforeRevision, contentHash: beforeHash })))) {
    throw new Error("project_binding_stale");
  }
  return { prior, divergent, preserved, prepared };
}

export async function writeWorkspaceSyncBaselineAsync(
  settingsRoot: string,
  projectId: string,
  baseline: WorkspaceSyncBaseline,
  operation?: WorkspacePublication
    | { inspected: WorkspaceSyncBaseline | null } | { created: true },
): Promise<boolean> {
  const id = String(projectId || "").trim();
  if (!id) throw new Error("projectId is required");
  const target = baselinePath(settingsRoot);
  // 同一项目正在发布时，查库不能排在自己等待的发布之后，也不能按旧登记写回。
  const inspection = operation && "inspected" in operation ? operation : null;
  if (inspection && activeAsyncBaselineWrites.get(target)?.id === id) return false;
  const publication = operation && "publish" in operation ? operation : null;
  const limit = baselineAsyncQueues.get(target) ?? pLimit(1);
  baselineAsyncQueues.set(target, limit);
  return trackBaselineWrite((async () => {
    try {
      return await limit(async () => {
        const concurrentSync = new Map<string, WorkspaceSyncBaseline>();
        activeAsyncBaselineWrites.set(target, { id, changes: concurrentSync });
        try {
          const { store, writable } = await readStoreAsync(settingsRoot).catch((error: unknown) => {
            if (!operation || inspection) throw error;
            return missingStore(error);
          });
          const key = publicationKey(target, id);
          const rootPath = path.resolve(baseline.rootPath);
          const observed = registeredProject(store, id, undefined)?.nativeInstance || baseline.nativeInstance
            ? await nativeDirectoryInstanceAsync(rootPath) : undefined;
          const local = unrecorded.get(key);
          const registered = located(concurrentSync.get(id) ?? registeredProject(store, id, local), rootPath, observed);
          if (operation && "created" in operation && registered
            && (registered.pending || registered.nativeInstance || baseline.nativeInstance)) return false;
          const nativeInstance = registered?.nativeInstance ?? baseline.nativeInstance;
          if (nativeInstance && observed !== nativeInstance) throw new Error("Workspace folder changed");
          const { revision, contentHash } = baseline;
          if (inspection && !writable && !registered) throw new Error("Workspace sync registration unavailable");
          if (inspection && !isDeepStrictEqual(inspection.inspected, registered?.rootPath === rootPath ? content(registered) : null)) return false;
          const persist = async (entry: WorkspaceSyncBaseline): Promise<boolean> => {
            if (!writable) return false;
            store.projects[id] = entry;
            const mergeSync = () => {
              for (const [syncId, syncBaseline] of concurrentSync) store.projects[syncId] = syncBaseline;
              concurrentSync.clear();
            };
            mergeSync();
            for (;;) {
              try {
                await writeJsonFileAtomicAsync(target, store);
              } catch (error) {
                if (publication?.kind === "rename" && entry.pending) throw error;
                if (publication || (inspection && registered) || (operation && "created" in operation)) return false;
                throw error;
              }
              if (concurrentSync.size === 0) break;
              // 同步登记可能在异步替换前或后发生。只有前者需要补写，后者已经保留了两份。
              const disk = await readStoreAsync(settingsRoot).catch(() => null);
              if (!disk?.writable) return false;
              mergeSync();
              if (isDeepStrictEqual(disk.store, store)) break;
            }
            unrecorded.delete(key);
            return store.projects[id] === entry;
          };
          const proof = nativeInstance ? { nativeInstance } : {};
          const confirmed = { rootPath, revision, contentHash, ...proof };
          if (publication) {
            const { beforeHash, beforeRevision } = publication;
            const { prior, divergent, preserved, prepared } = planPublication(
              registered, confirmed, writable, publication,
              publication.kind === "rename" || publication.kind === "media" ? registeredProject(store, id, undefined) : undefined,
            );
            concurrentSync.delete(id);
            if (divergent) await publication.preserve?.();
            const staged = prepared && await persist(prepared);
            if ((publication.kind === "rename" || (publication.kind === "media" && prior)) && !staged) throw new Error("project_binding_stale");
            const finish = async (entry: WorkspaceSyncBaseline) => {
              // 发布过程中若整表已损坏、升级或被别处更新，不用过时的副本作确认或回滚。
              const latest = await readStoreAsync(settingsRoot).catch(() => null);
              if (!latest?.writable || !isDeepStrictEqual(latest.store.projects[id], prepared)) return false;
              store.projects = latest.store.projects;
              return persist(entry);
            };
            try {
              await publication.publish();
            } catch (error) {
              if (staged && prior) await finish(prior).catch(() => undefined);
              throw error;
            }
            // 正本已经替换。此时读锁失败要报错并留下预记，不能把登记退回旧稿。
            // 重试会用盘上的版号和摘要核对预记，核不上的外来稿仍要保全。
            await publication.verifyOwnership?.();
            if ((divergent && !preserved) || concurrentSync.has(id)) return false;
            if (staged) return await finish(confirmed);
            if (!prior && writable) return publication.kind === "content" ? await persist(confirmed) : false;
            if (beforeRevision !== undefined) {
              const before = { rootPath, revision: beforeRevision, contentHash: beforeHash };
              const from = preserved && prior ? prior : local && matches(local.to, before) ? local.from : before;
              unrecorded.set(key, { from, to: confirmed });
            }
            return false;
          }
          return await persist(confirmed);
        } finally {
          activeAsyncBaselineWrites.delete(target);
        }
      });
    } finally {
      if (baselineAsyncQueues.get(target) === limit && limit.activeCount === 0 && limit.pendingCount === 0) {
        baselineAsyncQueues.delete(target);
      }
    }
  })());
}
