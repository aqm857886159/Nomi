import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import pLimit from "p-limit";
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
  pending?: { revision: number; contentHash: string };
};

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
      const { pending } = item;
      const baseline: WorkspaceSyncBaseline = { rootPath: path.resolve(item.rootPath), revision, contentHash: item.contentHash };
      if (pending && (pending.revision === revision || pending.revision === revision + 1)
        && typeof pending.contentHash === "string" && /^[a-f0-9]{64}$/.test(pending.contentHash)) {
        baseline.pending = { revision: pending.revision, contentHash: pending.contentHash };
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
  return local && entry && matches(entry, local.from) ? local.to : entry;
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

export function readWorkspaceSyncBaseline(settingsRoot: string, projectId: string, rootPath: string) {
  return baselineForRoot(settingsRoot, projectId, rootPath, readStore(settingsRoot));
}

export async function readWorkspaceSyncBaselineAsync(settingsRoot: string, projectId: string, rootPath: string) {
  const state = await readStoreAsync(settingsRoot).catch(missingStore);
  return baselineForRoot(settingsRoot, projectId, rootPath, state);
}

function baselineForRoot(settingsRoot: string, projectId: string, rootPath: string, { store, writable }: ReturnType<typeof readStore>) {
  const id = String(projectId || "").trim();
  const baseline = registeredProject(store, id, unrecorded.get(publicationKey(baselinePath(settingsRoot), id)));
  if (!baseline || baseline.rootPath !== path.resolve(rootPath)) return writable ? null : undefined;
  return baseline;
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
  const prior = store.projects[id];
  const updated = { rootPath: path.resolve(baseline.rootPath), revision: baseline.revision, contentHash: baseline.contentHash };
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

export async function writeWorkspaceSyncBaselineAsync(
  settingsRoot: string,
  projectId: string,
  baseline: WorkspaceSyncBaseline,
  operation?: { beforeHash: string; beforeRevision?: number; publish: () => Promise<void>; registerIfMissing?: boolean }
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
          const local = unrecorded.get(key);
          const registered = concurrentSync.get(id) ?? registeredProject(store, id, local);
          const rootPath = path.resolve(baseline.rootPath);
          const { revision, contentHash } = baseline;
          if (inspection && !writable && !registered) throw new Error("Workspace sync registration unavailable");
          if (inspection && !isDeepStrictEqual(inspection.inspected, registered?.rootPath === rootPath ? registered : null)) return false;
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
          const confirmed = { rootPath, revision, contentHash };
          if (publication) {
            // 上次正本已落盘但确认没写完，编辑器可能不经过项目库就直接重试。
            const prior = registered?.pending?.contentHash === publication.beforeHash
              && registered.pending.revision === publication.beforeRevision
              ? { rootPath: registered.rootPath, ...registered.pending } : registered;
            const { beforeHash, beforeRevision } = publication;
            const divergent = prior && (prior.rootPath !== rootPath || prior.contentHash !== beforeHash
              || (beforeRevision !== undefined && prior.revision !== beforeRevision));
            // 旧登记保留到正本替换成功。中途退出时，只有这次计划写下的确切字节可被本机认领。
            const prepared = !divergent && prior && { ...prior, pending: { revision, contentHash } };
            concurrentSync.delete(id);
            const staged = prepared && await persist(prepared);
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
            if (divergent || concurrentSync.has(id)) return false;
            if (staged) return await finish(confirmed);
            if (!prior && writable) return publication.registerIfMissing ? await persist(confirmed) : false;
            if (beforeRevision !== undefined) {
              const before = { rootPath, revision: beforeRevision, contentHash: beforeHash };
              const from = local && matches(local.to, before) ? local.from : before;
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
