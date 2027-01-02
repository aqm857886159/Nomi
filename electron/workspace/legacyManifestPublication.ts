import crypto from "node:crypto";
import type fs from "node:fs";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import pLimit from "p-limit";
import { lstatIfPresentAsync } from "../fileIdentity";
import { readJsonFileAsync, writeJsonFileAtomicAsync } from "../jsonFile";
import { workspaceFileStamp } from "./workspacePaths";
import { hasActiveWorkspaceSyncBaselineAsync, trackWorkspaceBaselineWrite } from "./workspaceSyncBaseline";

const LEGACY_MIGRATIONS_SCHEMA_VERSION = 1;
const LEGACY_MIGRATIONS_FILE = "workspace-legacy-migrations.json";
const HEX_64 = /^[a-f0-9]{64}$/;
const receiptAsyncQueues = new Map<string, ReturnType<typeof pLimit>>();

export type LegacyMigrationReceipt = {
  rootPath: string;
  draftInstance: string;
  draftHash: string;
  attempt: string;
  claim?: { stamp: string; directory: string };
};

type LegacyMigrationStore = {
  schemaVersion: typeof LEGACY_MIGRATIONS_SCHEMA_VERSION;
  migrations: Record<string, LegacyMigrationReceipt>;
};

function legacyMigrationsPath(settingsRoot: string): string {
  return path.join(path.resolve(settingsRoot), LEGACY_MIGRATIONS_FILE);
}

function normalizeLegacyMigrationStore(raw: Partial<LegacyMigrationStore> | null | undefined) {
  const migrations: Record<string, LegacyMigrationReceipt> = {};
  const store: LegacyMigrationStore = { schemaVersion: LEGACY_MIGRATIONS_SCHEMA_VERSION, migrations };
  if (!raw || raw.schemaVersion !== LEGACY_MIGRATIONS_SCHEMA_VERSION || !raw.migrations || typeof raw.migrations !== "object" || Array.isArray(raw.migrations)) {
    return { store, writable: false };
  }
  const digest = (value: unknown): value is string => typeof value === "string" && HEX_64.test(value);
  for (const [id, row] of Object.entries(raw.migrations)) {
    if (!id || id !== id.trim() || !row || typeof row !== "object") continue;
    const { rootPath, draftInstance, draftHash, attempt, claim } = row as Partial<LegacyMigrationReceipt>;
    if (typeof rootPath !== "string" || !path.isAbsolute(rootPath) || rootPath !== path.resolve(rootPath)
      || !digest(draftInstance) || !digest(draftHash) || typeof attempt !== "string" || !/^[a-f0-9-]{36}$/.test(attempt)) continue;
    if (claim && (typeof claim.stamp !== "string" || !/^\d+(?::\d+){5}$/.test(claim.stamp) || !digest(claim.directory))) continue;
    Object.defineProperty(migrations, id, {
      value: {
        rootPath, draftInstance, draftHash, attempt,
        ...(claim && { claim: { stamp: claim.stamp, directory: claim.directory } }),
      },
      writable: true, enumerable: true, configurable: true,
    });
  }
  return { store, writable: isDeepStrictEqual(raw, store) };
}

function missingLegacyStore(error: unknown) {
  return {
    store: { schemaVersion: LEGACY_MIGRATIONS_SCHEMA_VERSION, migrations: {} } as LegacyMigrationStore,
    writable: (error as NodeJS.ErrnoException)?.code === "ENOENT",
  };
}

async function readLegacyMigrationStoreAsync(settingsRoot: string) {
  try {
    return normalizeLegacyMigrationStore((await readJsonFileAsync(legacyMigrationsPath(settingsRoot))) as Partial<LegacyMigrationStore>);
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code !== "ENOENT") throw error;
    return missingLegacyStore(error);
  }
}

/** 旧稿首迁凭据单独存放在 workspace-legacy-migrations.json，不向同步基线表加键；项目已有基线即视作凭据作废。 */
export async function readLegacyMigrationReceipt(settingsRoot: string, id: string) {
  if (await hasActiveWorkspaceSyncBaselineAsync(settingsRoot, id)) return undefined;
  const { store, writable } = await readLegacyMigrationStoreAsync(settingsRoot).catch(missingLegacyStore);
  if (!writable) return undefined;
  return Object.prototype.hasOwnProperty.call(store.migrations, id) ? store.migrations[id] ?? null : null;
}

export async function writeLegacyMigrationReceipt(
  settingsRoot: string, id: string, expected: LegacyMigrationReceipt | null,
  next: { receipt: LegacyMigrationReceipt } | { clear: true },
): Promise<boolean> {
  const target = legacyMigrationsPath(settingsRoot);
  const limit = receiptAsyncQueues.get(target) ?? pLimit(1);
  receiptAsyncQueues.set(target, limit);
  return trackWorkspaceBaselineWrite(limit(async () => {
    try {
      if ("receipt" in next && await hasActiveWorkspaceSyncBaselineAsync(settingsRoot, id)) return false;
      const { store, writable } = await readLegacyMigrationStoreAsync(settingsRoot);
      const prior = Object.prototype.hasOwnProperty.call(store.migrations, id) ? store.migrations[id] ?? null : null;
      if (!writable || !isDeepStrictEqual(prior, expected)) return false;
      const migrations = { ...store.migrations };
      if ("receipt" in next) {
        Object.defineProperty(migrations, id, { value: next.receipt, writable: true, enumerable: true, configurable: true });
      } else {
        delete migrations[id];
      }
      const staged: LegacyMigrationStore = { schemaVersion: LEGACY_MIGRATIONS_SCHEMA_VERSION, migrations };
      await writeJsonFileAtomicAsync(target, staged, {
        beforeReplace: async () => {
          const disk = await readLegacyMigrationStoreAsync(settingsRoot);
          if (!disk.writable || !isDeepStrictEqual(disk.store, store)) {
            throw new Error("Legacy migration receipts changed concurrently");
          }
        },
      });
      return true;
    } catch {
      return false;
    }
  }).finally(() => {
    if (receiptAsyncQueues.get(target) === limit && limit.activeCount === 0 && limit.pendingCount === 0) {
      receiptAsyncQueues.delete(target);
    }
  }));
}

export type LegacyDraftProof = {
  sourcePath: string;
  contentHash: string;
  verifySource: () => void;
  verifySourceAsync: () => Promise<void>;
  verifyRegistration?: () => Promise<void>;
  existingClaim?: fs.BigIntStats;
  recordClaim?: (reserved: fs.BigIntStats) => Promise<boolean>;
  confirmUnrecordedClaim?: () => Promise<boolean>;
  complete?: () => Promise<void>;
};

/** Only an empty regular file with a usable, single directory entry can prove a claim. */
export function legacyReservationStamp(stat: fs.BigIntStats | undefined) {
  if (!stat?.isFile() || stat.size !== 0n || stat.nlink !== 1n || !stat.ino || !stat.dev || stat.birthtimeNs <= 0n) return;
  return `${workspaceFileStamp(stat)}:${stat.birthtimeNs}`;
}

export function legacyJsonFingerprint(value: unknown): string {
  return crypto.createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

/** 首次迁移以完整正本为提交点。先保留根稿的决定权，提交后才补备份；已有项目的保存顺序不变。 */
export function createLegacyManifestPublication(proof: LegacyDraftProof, main: string, backup: string) {
  let publishedMain: { stamp: string; contentHash: string } | undefined;
  const stale = (): never => { throw new Error("project_binding_stale"); };
  const stamp = (entry: fs.BigIntStats | undefined) => entry?.isFile() ? workspaceFileStamp(entry) : undefined;
  const verifyContent = (raw: unknown, expected: string) => {
    if (legacyJsonFingerprint(raw) !== expected) stale();
  };
  const before = (target: string, mainEntry: fs.BigIntStats | undefined, backupEntry: fs.BigIntStats | undefined, claimed = false) => {
    if (target === main && !publishedMain && !backupEntry) {
      if (proof.existingClaim
        ? legacyReservationStamp(mainEntry) === legacyReservationStamp(proof.existingClaim)
        : claimed || !mainEntry) return;
    }
    if (target !== backup || !publishedMain || (!claimed && backupEntry) || stamp(mainEntry) !== publishedMain.stamp) stale();
  };
  const verifyMain = (raw: unknown, observed: string | undefined) => {
    if (!publishedMain || observed !== publishedMain.stamp) throw new Error("project_binding_stale");
    verifyContent(raw, publishedMain.contentHash);
  };
  const record = (target: string, raw: unknown, bytes: Buffer, observed: string | undefined, confirmed: string | undefined) => {
    const contentHash = legacyJsonFingerprint(JSON.parse(bytes.toString("utf8")));
    verifyContent(raw, contentHash);
    if (!observed || confirmed !== observed) throw new Error("project_binding_stale");
    if (target === main) publishedMain = { stamp: observed, contentHash };
  };
  return {
    async beforeAsync(target: string, claimed = false) {
      const verifySource = proof.verifySourceAsync;
      await proof.verifyRegistration?.();
      await verifySource();
      verifyContent(await readJsonFileAsync(proof.sourcePath), proof.contentHash);
      if (target === backup && publishedMain) verifyContent(await readJsonFileAsync(main), publishedMain.contentHash);
      await verifySource();
      const [mainEntry, backupEntry] = await Promise.all([lstatIfPresentAsync(main), lstatIfPresentAsync(backup)]);
      // 已占位的本次目标由 publishStagedFile 单独核对句柄身份。
      before(target, mainEntry, backupEntry, claimed);
    },
    async recordAsync(target: string, bytes: Buffer) {
      const observed = stamp(await lstatIfPresentAsync(target));
      const raw = await readJsonFileAsync(target);
      record(target, raw, bytes, observed, stamp(await lstatIfPresentAsync(target)));
      if (target === backup) verifyMain(await readJsonFileAsync(main), stamp(await lstatIfPresentAsync(main)));
    },
  };
}
