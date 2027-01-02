import type fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import pLimit from "p-limit";
import { sameFileIdentity } from "../fileIdentity";
import { readJsonFileAsync, retryOnSharingViolationAsync } from "../jsonFile";
import { logWarn } from "../logging/logger";
import { createDirectoryLeaseLock, DIRECTORY_LEASE_SCHEMA_VERSION, type DirectoryLease } from "../shared/fileLeaseLock";
import { workspaceEntryStatSync } from "./workspacePaths";
import type { RecentWorkspaceEntry } from "./workspaceTypes";

export type ActiveAsyncRegistryLock = {
  entries: RecentWorkspaceEntry[] | null;
  syncEpoch: number;
  owner: fs.BigIntStats;
};

export const activeAsyncRegistryLocks = new Map<string, ActiveAsyncRegistryLock>();
export const transitioningRegistryLocks = new Set<string>();
export const registryAsyncQueues = new Map<string, ReturnType<typeof pLimit>>();

export function recentWorkspacesPath(settingsRoot: string): string {
  return path.join(path.resolve(settingsRoot), "recent-workspaces.json");
}

export function registryLockDir(settingsRoot: string): string {
  return `${recentWorkspacesPath(settingsRoot)}.lock`;
}

export function registryBusy() {
  return Object.assign(new Error("Workspace registry busy"), { code: "workspace_registry_busy" });
}

// The lease serializes new writers and owns crash recovery. The old mkdir path
// also has to exclude older clients. Publish a complete record with link, never
// rename over a possibly live, empty directory on POSIX.
export const registryLockOptions = { ownerId: "nomi-workspace-registry", initializationGraceMs: Infinity };
export const registryWriter = createDirectoryLeaseLock({
  stem: "recent-workspaces.json.writer",
  ownerPrefix: registryLockOptions.ownerId,
  label: "Workspace registry",
  errors: {
    busy: registryBusy,
    lost: () => new Error("Workspace registry lock changed"),
    publish: cause => new Error("Workspace registry lock unavailable", { cause }),
  },
});
export type HeldRegistryLock = { lease: DirectoryLease; owner: fs.BigIntStats };

export function checkLock(owner: fs.BigIntStats, current: fs.BigIntStats) {
  if (!current.isFile() || !sameFileIdentity(owner, current) || owner.birthtimeNs !== current.birthtimeNs) {
    throw new Error("Workspace registry lock changed");
  }
}

export function checkOrphan(previous: fs.BigIntStats, remaining: fs.BigIntStats) {
  checkLock(previous, remaining);
  // A live writer also has its lease's owner.json name. Its compatibility
  // marker must be the only remaining name after the lease is reclaimed.
  if (remaining.nlink !== 1n || remaining.size > 4096n) throw registryBusy();
}

export function retryLock(error: unknown, deadline: number) {
  const code = (error as NodeJS.ErrnoException)?.code;
  if (error instanceof SyntaxError) throw registryBusy();
  if (code !== "EEXIST" && code !== "workspace_registry_busy") throw error;
  if (process.uptime() >= deadline) throw registryBusy();
}

// Only the writer lease holder can reach this point. Its predecessor was either
// released or verified dead by fileLeaseLock. Never adopt a legacy or foreign lock.
export function assertPreviousWriter(record: unknown, lease: DirectoryLease) {
  const prior = record as Partial<DirectoryLease["owner"]> | null;
  if (prior?.schemaVersion !== DIRECTORY_LEASE_SCHEMA_VERSION || prior.ownerId !== registryLockOptions.ownerId ||
      prior.host !== lease.owner.host || !Number.isSafeInteger(prior.pid) || !(Number(prior.pid) > 0) ||
      !Number.isFinite(prior.createdAtMs) || !Number.isFinite(prior.processStartedAtMs) ||
      typeof prior.nonce !== "string" || !/^[a-f0-9-]{36}$/.test(prior.nonce)) throw registryBusy();
}

async function removeMarkerAsync(lock: string, owner: fs.BigIntStats) {
  await retryOnSharingViolationAsync(async () => {
    checkLock(owner, await fsp.lstat(lock, { bigint: true }));
    await fsp.unlink(lock);
  });
}

export function currentMarker(lock: string) {
  try { return workspaceEntryStatSync(lock); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    return undefined;
  }
}

async function markerState(lock: string) {
  try { return await fsp.lstat(lock, { bigint: true }); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    return undefined;
  }
}

export async function acquireRegistryLockAsync(lock: string, wait = true): Promise<HeldRegistryLock> {
  const root = path.dirname(lock);
  const deadline = process.uptime() + (wait ? 3 : 0);
  await fsp.mkdir(root, { recursive: true });
  for (;;) {
    try {
      const previous = await markerState(lock);
      if (previous && !previous.isFile()) throw registryBusy();
      const lease = await registryWriter.acquireAsync(root, registryLockOptions);
      try {
        if (previous) {
          const remaining = await markerState(lock);
          if (remaining) {
            checkOrphan(previous, remaining);
            assertPreviousWriter(await readJsonFileAsync(lock), lease);
            await removeMarkerAsync(lock, previous);
          }
        }
        const from = path.join(lease.lockDir, "owner.json");
        const owner = await fsp.lstat(from, { bigint: true });
        await retryOnSharingViolationAsync(() => fsp.link(from, lock));
        checkLock(owner, await fsp.lstat(lock, { bigint: true }));
        return { lease, owner };
      } catch (error) {
        await registryWriter.releaseAsync(lease);
        throw error;
      }
    } catch (error) {
      retryLock(error, deadline);
      await new Promise<void>(resolve => setTimeout(resolve, 10));
    }
  }
}

export async function releaseRegistryLockAsync(lock: string, { lease, owner }: HeldRegistryLock) {
  try {
    await registryWriter.assertOwnedAsync(lease);
    await removeMarkerAsync(lock, owner);
  } finally { await registryWriter.releaseAsync(lease); }
}

export type RegistryOutcome<T> = { value: T } | { error: unknown };

// 正文失败优先。正文已完成后，释放失败必须交给调用方，不能据此重放写入。
export function registryResult<T>(outcome: RegistryOutcome<T>, releaseFailure?: { error: unknown }): T {
  if ("error" in outcome) {
    if (releaseFailure) logWarn("workspace", "registry-lock-release-failed", undefined, releaseFailure.error);
    throw outcome.error;
  }
  if (releaseFailure) throw releaseFailure.error;
  return outcome.value;
}

export async function withRegistryLockAsync<T>(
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
