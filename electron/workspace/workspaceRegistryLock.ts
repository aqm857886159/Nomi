import type fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { sameFileIdentity } from "../fileIdentity";
import { readJsonFileAsync, retryOnSharingViolationAsync } from "../jsonFile";
import { createDirectoryLeaseLock, DIRECTORY_LEASE_SCHEMA_VERSION, type DirectoryLease } from "../shared/fileLeaseLock";
import { workspaceEntryStatSync } from "./workspacePaths";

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
