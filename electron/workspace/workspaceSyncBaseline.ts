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

function normalizeStore(raw: Partial<BaselineStore> | null | undefined): BaselineStore {
  if (!raw || raw.schemaVersion !== SCHEMA_VERSION || !raw.projects || typeof raw.projects !== "object") {
    return { schemaVersion: SCHEMA_VERSION, projects: {} };
  }
  const projects: Record<string, WorkspaceSyncBaseline> = {};
  for (const [projectId, value] of Object.entries(raw.projects)) {
    if (!value || typeof value !== "object") continue;
    const item = value as Partial<WorkspaceSyncBaseline>;
    const revision = item.revision;
    if (
      typeof item.rootPath === "string" &&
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
      projects[projectId] = baseline;
    }
  }
  return { schemaVersion: SCHEMA_VERSION, projects };
}

function readStore(settingsRoot: string): BaselineStore {
  try {
    return normalizeStore(readJsonFile(baselinePath(settingsRoot)) as Partial<BaselineStore>);
  } catch {
    return { schemaVersion: SCHEMA_VERSION, projects: {} };
  }
}

async function readStoreAsync(settingsRoot: string): Promise<BaselineStore> {
  try {
    return normalizeStore((await readJsonFileAsync(baselinePath(settingsRoot))) as Partial<BaselineStore>);
  } catch (error) {
    // 写前必须拿到整表。只有文件尚不存在，才能从空表开始登记。
    if ((error as NodeJS.ErrnoException)?.code !== "ENOENT") throw error;
    return { schemaVersion: SCHEMA_VERSION, projects: {} };
  }
}

export function readWorkspaceSyncBaseline(settingsRoot: string, projectId: string, rootPath: string): WorkspaceSyncBaseline | null {
  const baseline = readStore(settingsRoot).projects[String(projectId || "").trim()];
  if (!baseline || baseline.rootPath !== path.resolve(rootPath)) return null;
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
  const store = readStore(settingsRoot);
  const prior = store.projects[id];
  const updated = { rootPath: path.resolve(baseline.rootPath), revision: baseline.revision, contentHash: baseline.contentHash };
  if (beforeHash && (prior?.rootPath !== updated.rootPath || prior.contentHash !== beforeHash
    || prior.pending?.contentHash !== updated.contentHash || prior.pending.revision !== updated.revision)) return false;
  store.projects[id] = updated;
  writeJsonFileAtomic(target, store);
  active?.changes.set(id, updated);
  return true;
}

export async function writeWorkspaceSyncBaselineAsync(
  settingsRoot: string,
  projectId: string,
  baseline: WorkspaceSyncBaseline,
  operation?: { beforeHash: string; beforeRevision?: number; publish: () => Promise<void>; registerIfMissing?: boolean }
    | { inspected: WorkspaceSyncBaseline | null },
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
          const store = await readStoreAsync(settingsRoot);
          const registered = concurrentSync.get(id) ?? store.projects[id];
          const rootPath = path.resolve(baseline.rootPath);
          const { revision, contentHash } = baseline;
          if (inspection && !isDeepStrictEqual(inspection.inspected, registered?.rootPath === rootPath ? registered : null)) return false;
          const persist = async (entry: WorkspaceSyncBaseline) => {
            store.projects[id] = entry;
            const mergeSync = () => {
              for (const [syncId, syncBaseline] of concurrentSync) store.projects[syncId] = syncBaseline;
              concurrentSync.clear();
            };
            mergeSync();
            for (;;) {
              await writeJsonFileAtomicAsync(target, store);
              if (concurrentSync.size === 0) break;
              // 同步登记可能在异步替换前或后发生。只有前者需要补写，后者已经保留了两份。
              // 这里只核实能否省掉补写。核实失败仍要把同期登记合回已读到的完整快照。
              const disk = await readStoreAsync(settingsRoot).catch(() => null);
              mergeSync();
              if (isDeepStrictEqual(disk, store)) break;
            }
          };
          if (publication) {
            // 上次正本已落盘但确认没写完，编辑器可能不经过项目库就直接重试。
            const prior = registered?.pending?.contentHash === publication.beforeHash
              && registered.pending.revision === publication.beforeRevision
              ? { rootPath: registered.rootPath, ...registered.pending } : registered;
            if (!prior || prior.rootPath !== rootPath || prior.contentHash !== publication.beforeHash) {
              await publication.publish();
              if (prior || !publication.registerIfMissing) return false;
              await persist({ rootPath, revision, contentHash });
              return true;
            }
            // 旧登记保留到正本替换成功。中途退出时，只有这次计划写下的确切字节可被本机认领。
            const prepared = { ...prior, pending: { revision, contentHash } };
            concurrentSync.delete(id);
            await persist(prepared);
            try {
              await publication.publish();
            } catch (error) {
              if (store.projects[id] === prepared) await persist(prior).catch(() => undefined);
              throw error;
            }
            if (store.projects[id] !== prepared) return false;
          }
          const confirmed = { rootPath, revision, contentHash };
          await persist(confirmed);
          return store.projects[id] === confirmed;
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
